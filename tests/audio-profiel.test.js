// Audio ronde 1 (Kevin 20-12): geluidsprofielen (alles van een character onder 1 kap) en geluiden voor vaardigheden.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { validateDocument } from "../src/shared/authoring/kinds.js";
import { compileCanonical } from "../src/server/authoring/build-service.js";
import { buildRuntimeWorld, sfxWithUrls } from "../src/server/authoring/world-builder.js";
import { createGameSfx, distanceGain, pickVariant, sfxProfileFor, sfxUrls } from "../apps/web/public/game/game-sfx.js";

const doc = (kind, key, body) => {
  const check = validateDocument(kind, body);
  assert.equal(check.ok, true, kind + " " + key + ": " + JSON.stringify(check.issues || check));
  return { docKey: key, kind, body, archived: false, revision: 1 };
};

const ARCHETYPE = { healthMax: 50, attackPower: 5, armor: 0, level: 1, abilityRef: "ability:ability.slaan", xpReward: 10, respawnMs: 60000,
  behavior: "aggressive", aggroRangeMm: 8000, leashRangeMm: 20000, moveSpeedMmPerS: 3000, radiusMm: 600 };

test("profiel en geluid: lichaam, NPC, vijand en vaardigheid kiezen hun geluiden", () => {
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("sound_profile", "sound_profile:man", { soundProfileId: "man", displayName: "Man", volumePct: 80, rangeMeters: 18, variationPct: 6,
      stepSounds: ["a.stap1", "a.stap2", "a.stap3"], hitSounds: ["a.au1"], deathSounds: ["a.dood"], rollSounds: ["a.rol"] }),
    doc("sound_profile", "sound_profile:wolf", { soundProfileId: "wolf", displayName: "Wolf", attackSounds: ["a.grom"] }),
    doc("sound", "sound:zwaard_raak", { soundId: "zwaard_raak", displayName: "Zwaard raak", files: ["a.raak1", "a.raak2"], rangeMeters: 30 }),
    doc("body_type", "body_type:man", { bodyTypeId: "man", displayName: "Man", modelAssetId: "asset.man", soundProfileRef: "sound_profile:man" }),
    doc("npc", "npc:npc.bakker", { npcId: "npc.bakker", displayName: "Bakker", modelAssetId: "asset.man", x: 1, z: 1 }),
    doc("npc", "npc:npc.hond", { npcId: "npc.hond", displayName: "Hond", modelAssetId: "asset.hond", x: 2, z: 2, soundProfileRef: "sound_profile:wolf" }),
    doc("ability", "ability:ability.slaan", { abilityId: "ability.slaan", displayName: "Slaan", abilityKind: "damage", baseDamage: 10, powerScalingBp: 10000,
      armorFactorBp: 10000, cooldownMs: 1000, rangeMm: 2500, unlockLevel: 1, releaseMs: 300, soundHitRef: "sound:zwaard_raak" }),
    doc("actor_archetype", "actor_archetype:actor.wolf", Object.assign({ actorId: "actor.wolf", displayName: "Wolf", modelAssetId: "asset.wolf",
      soundProfileRef: "sound_profile:wolf" }, ARCHETYPE))
  ];
  const compiled = compileCanonical(docs, {});
  assert.deepEqual(compiled.errors, []);
  const server = JSON.parse(compiled.files["server.json"].text);
  const sfx = server.game.sfx;
  assert.deepEqual(sfx.profiles["sound_profile:man"], { name: "Man", volumePct: 80, rangeMeters: 18, variationPct: 6,
    rows: { step: ["a.stap1", "a.stap2", "a.stap3"], hit: ["a.au1"], death: ["a.dood"], roll: ["a.rol"] } });
  assert.deepEqual(sfx.bodies, { "asset.man": "sound_profile:man" });
  assert.deepEqual(sfx.npcs, { "npc.hond": "sound_profile:wolf" }, "de bakker volgt zijn lichaam (geen eigen profiel)");
  assert.deepEqual(sfx.actors, { "actor.wolf": "sound_profile:wolf" });
  assert.deepEqual(sfx.abilities, { "ability.slaan": { hit: "sound:zwaard_raak" } });
  // De game krijgt paden; onbekende bestanden vallen weg.
  const known = new Map([["a.stap1", { sourcePath: "/assets/stap1.ogg" }], ["a.raak1", { sourcePath: "/assets/raak1.ogg" }]]);
  const withUrls = sfxWithUrls(sfx, known);
  assert.deepEqual(withUrls.profiles["sound_profile:man"].rows, { step: ["/assets/stap1.ogg"] });
  assert.deepEqual(withUrls.sounds["sound:zwaard_raak"].files, ["/assets/raak1.ogg"]);
  assert.ok("sfx" in buildRuntimeWorld(server), "de wereld voor de game heeft sfx");
  // Wie welk profiel: NPC/vijand eerst, dan het lichaam (model).
  assert.equal(sfxProfileFor(withUrls, { npcId: "npc.bakker", modelAssetId: "asset.man" }).name, "Man");
  assert.equal(sfxProfileFor(withUrls, { npcId: "npc.hond", modelAssetId: "asset.man" }).name, "Wolf");
  assert.equal(sfxProfileFor(withUrls, { actorId: "actor.wolf", modelAssetId: "asset.wolf" }).name, "Wolf");
  assert.equal(sfxProfileFor(withUrls, { modelAssetId: "asset.onbekend", fallbackModelAssetId: "asset.man" }).name, "Man");
  assert.equal(sfxProfileFor(withUrls, { modelAssetId: "asset.onbekend" }), null);
  assert.deepEqual(sfxUrls(withUrls).sort(), ["/assets/raak1.ogg", "/assets/stap1.ogg"]);
});

test("profiel wijst naar een niet-bestaand profiel: duidelijke fout", () => {
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("sound_profile", "sound_profile:man", { soundProfileId: "man", displayName: "Man" }),
    doc("body_type", "body_type:man", { bodyTypeId: "man", displayName: "Man", modelAssetId: "asset.man", soundProfileRef: "sound_profile:weg" })
  ];
  const compiled = compileCanonical(docs, {});
  assert.ok(compiled.errors.some((error) => error.code === "REF_UNRESOLVED" && /geluidsprofiel/.test(error.message)), JSON.stringify(compiled.errors));
});

test("varianten: nooit twee keer dezelfde na elkaar; afstand maakt zachter", () => {
  const list = ["a", "b", "c"];
  let last = -1;
  for (let i = 0; i < 200; i += 1) {
    const next = pickVariant(list, last);
    assert.notEqual(next, last);
    assert.ok(next >= 0 && next < 3);
    last = next;
  }
  assert.equal(pickVariant(["x"], 0), 0);
  assert.equal(pickVariant([], -1), -1);
  assert.equal(distanceGain({ x: 0, z: 0 }, { x: 0, z: 0 }, 20), 1);
  assert.ok(distanceGain({ x: 5, z: 0 }, { x: 0, z: 0 }, 20) > distanceGain({ x: 15, z: 0 }, { x: 0, z: 0 }, 20));
  assert.equal(distanceGain({ x: 25, z: 0 }, { x: 0, z: 0 }, 20), 0, "voorbij Hoorbaar tot = stil");
});

test("geluidsspeler: pas na klik, alleen geladen bestanden, binnen bereik, stil als uit", async () => {
  const started = [];
  const fakeContext = () => ({
    state: "running",
    destination: {},
    createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }),
    createBufferSource: () => {
      const source = { buffer: null, playbackRate: { value: 1 }, connect() {}, start() { started.push(source); }, onended: null };
      return source;
    },
    decodeAudioData: (bytes, ok) => ok({ duration: 0.3 })
  });
  const sfx = createGameSfx({ createContext: fakeContext, fetchBytes: async () => new ArrayBuffer(8), volume: 0.5 });
  const list = ["/s1.ogg", "/s2.ogg"];
  const settings = { volumePct: 100, rangeMeters: 20, variationPct: 10 };
  assert.equal(sfx.play(list, settings, null), false, "voor de eerste klik: niets");
  sfx.preload(list);
  sfx.unlock();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sfx.play(list, settings, { at: { x: 30, z: 0 }, listener: { x: 0, z: 0 } }), false, "te ver weg");
  assert.equal(sfx.play(list, settings, { at: { x: 2, z: 0 }, listener: { x: 0, z: 0 } }), true);
  const rate = started[0].playbackRate.value;
  assert.ok(rate >= 0.9 && rate <= 1.1, "variatie binnen 10 %");
  sfx.setMuted(true);
  assert.equal(sfx.play(list, settings, null), false, "uit = stil");
});

test("runtime meldt stappen en acties, de editor-kaart heeft ▶", () => {
  const runtime = fs.readFileSync(new URL("../apps/web/public/shared/world-runtime.js", import.meta.url), "utf8");
  assert.match(runtime, /setCharacterSoundHook: function/);
  assert.match(runtime, /if \(playOnce\) emitCharacterSound\(record, normalizedState\)/);
  assert.match(runtime, /emitCharacterSound\(record, "step"\)/);
  const game = fs.readFileSync(new URL("../apps/web/public/game/game.js", import.meta.url), "utf8");
  assert.match(game, /setCharacterSoundHook\(onCharacterSound, 80\)/);
  assert.match(game, /playAbilitySounds\(abilityId, from \|\| targetKey, targetKey/);
  const editor = fs.readFileSync(new URL("../apps/web/public/editor/werkbank-docs.js", import.meta.url), "utf8");
  assert.match(editor, /field\.assetType === "audio"\) return soundListControl/);
});

// Kevin 21-12 (herstel 2): zwaai, mappen, .wav -> .ogg vervangen, Bibliotheek in Instellingen, blokgeluid pas bij een blok.
test("audio herstel 2: zwaai, map-veld, meerdere assets slepen, Bibliotheek in Instellingen, blok bij echte blok", async () => {
  const { CANONICAL_KINDS } = await import("../src/shared/authoring/kinds.js");
  assert.equal(CANONICAL_KINDS.ability.fields.soundReleaseRef.label, "Geluid bij de zwaai");
  assert.equal(CANONICAL_KINDS.sound.fields.folder.ui.folderOf, "sound");
  assert.equal(CANONICAL_KINDS.sound_profile.fields.folder.ui.folderOf, "sound_profile");
  const docs = fs.readFileSync("apps/web/public/editor/werkbank-docs.js", "utf8");
  assert.match(docs, /if \(hasFolders\(kind\)\) \{\n\s+host\.append\(folderList\(host, kind, docs, selected, add\)\);/);
  assert.match(docs, /const many = \(transfer\) => Array\.from\(transfer\?\.types \|\| \[\]\)\.includes\(ASSETS_MIME\);/);
  const editor = fs.readFileSync("apps/web/public/editor/editor.js", "utf8");
  assert.match(editor, /const SETTINGS_PANE_VIEWS = \["settingsMenu", "settingsCard", "viewport", "library", "game"\];/);
  assert.match(editor, /event\.dataTransfer\.setData\(ASSETS_MIME, JSON\.stringify\(pickedAssetsInOrder\(\)\)\);/);
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /if \(event\.state === "block" && !event\.fromEvent\) return;/);
  assert.match(game, /if \(message\.bl === 1 && typeof state\.runtime\.characterSound === "function"\)/);
});

test("audio herstel 2: een .wav vervangen door een .ogg met dezelfde naam (zelfde id, nieuw pad, oude weg, wereld bijgewerkt)", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const os = await import("node:os");
  const path = await import("node:path");
  const { AssetService } = await import("../src/server/asset-service.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gk-ogg-"));
  try {
    const db = new DatabaseSync(":memory:");
    const sql = fs.readFileSync("db/migrations/001_initial_schema.sql", "utf8");
    db.exec(sql.match(/CREATE TABLE IF NOT EXISTS asset_library \([^;]+;/)[0]);
    db.exec(sql.match(/CREATE TABLE IF NOT EXISTS draft_world_state \([^;]+;/)[0]);
    db.exec(sql.match(/CREATE TABLE IF NOT EXISTS published_world_state \([^;]+;/)[0]);
    const service = new AssetService(db, dir, { skipModelThumbnails: true });
    const first = await service.importUpload({ name: "Man_Stap_1", assetType: "audio", file: { filename: "Man_Stap_1.wav", data: Buffer.from("RIFF0000WAVEfmt ") } });
    const oldPath = first.asset.sourcePath;
    db.prepare("INSERT INTO published_world_state (id, world_json, published_at) VALUES (1, ?, 'x')").run(JSON.stringify({ assets: [{ id: first.asset.id, sourcePath: oldPath }],
      sfx: { profiles: { p: { rows: { step: [oldPath] } } } } }));
    const again = await service.importUpload({ name: "Man_Stap_1", assetType: "audio", replace: true, file: { filename: "Man_Stap_1.ogg", data: Buffer.from("OggS00000000vorbis") } });
    assert.equal(again.asset.id, first.asset.id);
    assert.ok(again.asset.sourcePath.endsWith(".ogg"));
    assert.ok(!fs.existsSync(path.join(dir, "assets", oldPath.slice("/assets/".length))), "oude .wav weg");
    assert.ok(fs.existsSync(path.join(dir, "assets", again.asset.sourcePath.slice("/assets/".length))));
    const world = JSON.parse(db.prepare("SELECT world_json FROM published_world_state WHERE id = 1").get().world_json);
    assert.equal(world.assets[0].sourcePath, again.asset.sourcePath);
    assert.deepEqual(world.sfx.profiles.p.rows.step, [again.asset.sourcePath]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("audio herstel 4: tijdlijn (animatie + geluid), archiveren in Instellingen, terugslaan met marge", () => {
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("sound", "sound:bijl_start", { soundId: "bijl_start", displayName: "Bijl start", files: ["a.start"] }),
    doc("sound", "sound:bijl_raak", { soundId: "bijl_raak", displayName: "Bijl raak", files: ["a.raak"] }),
    doc("ability", "ability:ability.bijl", { abilityId: "ability.bijl", displayName: "Bijl", abilityKind: "damage", baseDamage: 10, powerScalingBp: 10000,
      armorFactorBp: 10000, cooldownMs: 1000, rangeMm: 2500, unlockLevel: 1, releaseMs: 300,
      soundStartRef: "sound:bijl_start", soundStartAtMs: 120, soundHitRef: "sound:bijl_raak", soundHitAtMs: 340, soundReleaseAtMs: 250 })
  ];
  const compiled = compileCanonical(docs, {});
  assert.deepEqual(compiled.errors, []);
  const sfx = JSON.parse(compiled.files["server.json"].text).game.sfx;
  // Alleen momenten met een geluid krijgen een tijd (zwaai heeft geen geluid).
  assert.deepEqual(sfx.abilities["ability.bijl"], { start: "sound:bijl_start", hit: "sound:bijl_raak", at: { start: 120, hit: 340 } });
  assert.deepEqual(sfxWithUrls(sfx, new Map()).abilities["ability.bijl"].at, { start: 120, hit: 340 });
  const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
  const docsJs = read("../apps/web/public/editor/werkbank-docs.js");
  assert.match(docsJs, /function timelineRow\(doc, body\)/);
  assert.match(docsJs, /bench\.clipPreview\?\.set\?\./);
  assert.match(docsJs, /field\.ui\?\.retired \|\| field\.ui\?\.timeline/, "de tijd-velden staan alleen op de tijdlijn");
  assert.match(docsJs, /weggehaald\. Ctrl\+Z zet hem terug\.[\s\S]{0,80}onDone\(null\)/, "archiveren in Instellingen haalt hem meteen uit de lijst");
  const editorJs = read("../apps/web/public/editor/editor.js");
  assert.match(editorJs, /docBench\.clipPreview = \{/);
  const runtimeJs = read("../apps/web/public/shared/world-runtime.js");
  assert.match(runtimeJs, /setClipPreview: setClipPreview/);
  assert.match(runtimeJs, /clearClipPreview: clearClipPreview/);
  const gameJs = read("../apps/web/public/game/game.js");
  assert.match(gameJs, /const at = entry\.at \|\| \{\}/);
  assert.match(gameJs, /target\.actorTarget === true && target\.entityKind === "enemy" \? 0\.5 : 0/, "client meet met dezelfde marge als de server");
  assert.match(gameJs, /function retaliateAgainst\(actorId, retry = false\)/);
});

test("audio A2: stappen per ondergrond (textuur, grond, water, loopvlak) en de game kiest de rij onder de voet", async () => {
  const { stepSurfaceAt } = await import("../apps/web/public/game/game-sfx.js");
  const { AREA_SETTING_SPECS, areaSettingsIssues } = await import("../src/shared/authoring/kinds/area.js");
  const { areaShapeReadModels } = await import("../src/server/publish-service.js");
  const { pointInPolygon2D } = await import("../apps/web/public/shared/movement-kernel.js");
  const { waterContains } = await import("../apps/web/public/shared/terrain.js");
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("world_settings", "world_settings", { groundStepSurfaceRef: "step_surface:zand" }),
    doc("step_surface", "step_surface:gras", { stepSurfaceId: "gras", displayName: "Gras" }),
    doc("step_surface", "step_surface:hout", { stepSurfaceId: "hout", displayName: "Hout" }),
    doc("step_surface", "step_surface:zand", { stepSurfaceId: "zand", displayName: "Zand" }),
    doc("step_surface", "step_surface:water", { stepSurfaceId: "water", displayName: "Water" }),
    doc("terrain_texture", "terrain_texture:licht_gras", { textureId: "licht_gras", displayName: "Licht gras", color: "#33aa33", stepSurfaceRef: "step_surface:gras" }),
    doc("terrain_water", "terrain_water:beek", { waterId: "beek", displayName: "Beek", behavior: "wade", height: 0.5, x: 50, z: 0, width: 10, depth: 10,
      stepSurfaceRef: "step_surface:water" }),
    doc("sound_profile", "sound_profile:man", { soundProfileId: "man", displayName: "Man", stepSounds: ["a.stap"],
      surfaceSteps: { "step_surface:gras": ["a.gras1", "a.gras2"], "step_surface:hout": ["a.hout"], "step_surface:weg": ["a.oud"] } })
  ];
  const compiled = compileCanonical(docs, {});
  assert.deepEqual(compiled.errors, []);
  const sfx = JSON.parse(compiled.files["server.json"].text).game.sfx;
  assert.deepEqual(sfx.profiles["sound_profile:man"].surfaces, { "step_surface:gras": ["a.gras1", "a.gras2"], "step_surface:hout": ["a.hout"] },
    "een rij van een ondergrond die er niet (meer) is valt weg");
  assert.deepEqual(sfx.ground, { textures: { "terrain_texture:licht_gras": "step_surface:gras" }, base: "step_surface:zand", waters: { beek: "step_surface:water" } });
  const urls = sfxWithUrls(sfx, new Map([["a.gras1", { sourcePath: "/g1.ogg" }], ["a.hout", { sourcePath: "/h.ogg" }]]));
  assert.deepEqual(urls.profiles["sound_profile:man"].surfaces, { "step_surface:gras": ["/g1.ogg"], "step_surface:hout": ["/h.ogg"] });
  assert.deepEqual(urls.ground, sfx.ground);
  // Validatie: alleen ondergronden als sleutel.
  assert.equal(validateDocument("sound_profile", { soundProfileId: "x", displayName: "X", surfaceSteps: { "sound:x": ["a.1"] } }).ok, false);
  // Loopvlak: keuze 👣 Ondergrond in Vlakken, gaat mee in de wereld.
  assert.equal(AREA_SETTING_SPECS.loopvlak.fields.stepSurface.refKind, "step_surface");
  assert.deepEqual(areaSettingsIssues("loopvlak", { stepSurface: "step_surface:hout" }), []);
  assert.equal(areaSettingsIssues("loopvlak", { stepSurface: "sound:x" }).length, 1);
  const bridgePoints = [{ x: 0, y: 2, z: 0 }, { x: 4, y: 2, z: 0 }, { x: 4, y: 2, z: 2 }, { x: 0, y: 2, z: 2 }];
  const walk = areaShapeReadModels([{ id: "area.brug", nodeType: "walkable_surface",
    values: { surfaceId: "area.brug", label: "Brug", x: 2, y: 2, z: 1, width: 4, depth: 2, rotationY: 0, priority: 10, points: bridgePoints, stepSurface: "step_surface:hout" } }]).walkableSurfaces[0];
  assert.equal(walk.stepSurface, "step_surface:hout");
  // De game: loopvlak wint, onder de brug door niet; water; verf; anders de grond.
  const paint = { "": 0.2, "terrain_texture:licht_gras": 0.8 };
  const opts = { walks: [walk], waters: [{ id: "beek", x: 50, z: 0, width: 10, depth: 10, height: 0.5, rotation: 0 }],
    paintAt: (x) => (x < 20 ? paint : { "": 1 }), inPolygon: pointInPolygon2D, inWater: waterContains };
  assert.equal(stepSurfaceAt(sfx.ground, { x: 1, y: 2, z: 1 }, opts), "step_surface:hout", "op de brug");
  assert.equal(stepSurfaceAt(sfx.ground, { x: 1, y: 0, z: 1 }, opts), "step_surface:gras", "onder de brug door = gras eronder");
  assert.equal(stepSurfaceAt(sfx.ground, { x: 50, y: 0.2, z: 0 }, opts), "step_surface:water", "in de beek");
  assert.equal(stepSurfaceAt(sfx.ground, { x: 30, y: 0, z: 0 }, opts), "step_surface:zand", "geen verf = de grond");
  assert.equal(stepSurfaceAt(null, { x: 30, y: 0, z: 0 }, opts), null);
  const gameJs = fs.readFileSync(new URL("../apps/web/public/game/game.js", import.meta.url), "utf8");
  assert.match(gameJs, /event\.state === "step" && profile\?\.surfaces/);
});
