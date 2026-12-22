// Audio A4 (22-12): knopgeluiden, vier volumes, Hoorbaar tot bij lopen/vliegen, volume via WebAudio (iPhone).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { compileCanonical } from "../src/server/authoring/build-service.js";
import { compileActorSection } from "../src/server/authoring/actor-compiler.js";
import { compileGameSection } from "../src/server/authoring/game-compiler.js";
import { buildRuntimeWorld, sfxWithUrls } from "../src/server/authoring/world-builder.js";
import { createGameSfx, sfxUrls } from "../apps/web/public/game/game-sfx.js";
import { createWorldMusic, MUSIC_STATES } from "../apps/web/public/game/world-audio.js";
import { createWorldSounds } from "../apps/web/public/game/world-sounds.js";

const doc = (kind, docKey, body) => ({ docKey, kind, body, archived: false, revision: 1 });
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

function fakeContext(state = "running") {
  const ctx = {
    state, currentTime: 0, destination: { name: "uit" }, gains: [], sources: [], media: [], resumes: 0,
    createGain() { const node = { gain: { value: 1 }, to: null, connect(next) { node.to = next; }, disconnect() { node.to = null; } }; ctx.gains.push(node); return node; },
    createBufferSource() {
      const source = { buffer: null, loop: false, playbackRate: { value: 1 }, onended: null, to: null, stopped: false,
        connect(next) { source.to = next; }, start() { ctx.sources.push(source); }, stop() { source.stopped = true; } };
      return source;
    },
    createMediaElementSource(audio) { const node = { audio, to: null, connect(next) { node.to = next; }, disconnect() { node.to = null; } }; ctx.media.push(node); return node; },
    decodeAudioData: (bytes, ok) => ok({ duration: 1 }),
    resume() { ctx.resumes += 1; if (ctx.allowed !== false) ctx.state = "running"; return Promise.resolve(); }
  };
  return ctx;
}

test("knopgeluiden: van de kaart naar world.sfx.ui met paden; lege rijen vallen weg", () => {
  const compiled = compileCanonical([
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("ui_sounds", "ui_sounds", { clickSounds: ["a.klik1", "a.klik2"], denySounds: ["a.nee"], volumePct: 60 })
  ], {});
  assert.deepEqual(compiled.errors, []);
  const sfx = JSON.parse(compiled.files["server.json"].text).game.sfx;
  assert.deepEqual(sfx.ui, { volumePct: 60, variationPct: 4, rows: { click: ["a.klik1", "a.klik2"], deny: ["a.nee"] } });
  const known = new Map([["a.klik1", { sourcePath: "/k1.ogg" }], ["a.klik2", { sourcePath: "/k2.ogg" }]]);
  const urls = sfxWithUrls(sfx, known);
  assert.deepEqual(urls.ui.rows, { click: ["/k1.ogg", "/k2.ogg"] }, "een weggehaald bestand telt niet mee");
  assert.deepEqual(sfxUrls(urls), ["/k1.ogg", "/k2.ogg"]);
});

test("Hoorbaar tot: NPC, vijand-plek en vlieger geven hun afstand door aan de game", () => {
  const assetInfo = new Map([["a.stap", { assetType: "audio", sourcePath: "/stap.ogg" }]]);
  const { client } = compileActorSection([
    doc("npc", "npc:npc.w", { npcId: "npc.w", displayName: "Wachter", x: 0, z: 0, walkMode: "wander", walkRadius: 5, walkSound: "a.stap", walkSoundRange: 12 }),
    doc("actor_archetype", "actor_archetype:wolf", { actorId: "wolf", displayName: "Wolf", abilityRef: "ability:bite" }),
    doc("ability", "ability:bite", { abilityId: "bite", displayName: "Beet" }),
    doc("actor_spawn", "actor_spawn:s.wolf", { spawnId: "s.wolf", archetypeRef: "actor_archetype:wolf", xMm: 0, zMm: 0, walkMode: "wander", wanderRadiusMm: 4000, walkSound: "a.stap", walkSoundRange: 40 })
  ], { assetInfo });
  assert.equal(client.npcs["npc.w"].walkSoundRange, 12);
  assert.deepEqual(client.spawnSoundRanges, { "s.wolf": 40 });

  const section = compileGameSection([doc("placed_model", "placed_model:pm.draak", { placedModelId: "pm.draak", displayName: "Draak", modelAssetId: "asset.draak", x: 0, y: 0, z: 0,
    fly: true, flySound: "a.brul", flySoundRange: 90 })], {});
  assert.equal(buildRuntimeWorld({ game: section.server }).flyers[0].soundRange, 90);
  const presentation = fs.readFileSync(new URL("../apps/web/public/game/actor-presentation.js", import.meta.url), "utf8");
  assert.match(presentation, /walkSoundRange : defs\?\.spawnSoundRanges\?\.\[spawnId\]/);

  const made = [];
  const sounds = createWorldSounds({ range: 25, createAudio: (url) => { const audio = { url, paused: true, volume: 0, play() { this.paused = false; }, pause() { this.paused = true; } }; made.push(audio); return audio; } });
  sounds.update([{ key: "ver", url: "/a.ogg", x: 15, y: 0, z: 0, range: 12 }, { key: "draak", url: "/b.ogg", x: 60, y: 0, z: 0, range: 90 }], { x: 0, y: 0, z: 0 });
  assert.deepEqual(made.map((audio) => audio.url), ["/b.ogg"], "15 m bij Hoorbaar tot 12 = stil, 60 m bij 90 = te horen");
});

test("volumes apart: Effecten op 0 laat knoppen horen, en een vol gevecht slokt een klik niet op", async () => {
  const ctx = fakeContext();
  const sfx = createGameSfx({ createContext: () => ctx, fetchBytes: async () => new ArrayBuffer(8), volume: 0, uiVolume: 0.4, maxVoices: 1 });
  sfx.preload(["/k.ogg"]);
  sfx.unlock();
  await flush();
  assert.equal(sfx.play(["/k.ogg"], {}, null), false, "Effecten 0 % = stil");
  assert.equal(sfx.play(["/k.ogg"], { bus: "ui" }, null), true);
  assert.equal(ctx.sources[0].to.to.gain.value, 0.4, "loopt door het volume van Knoppen");
  sfx.setVolume(0.8);
  assert.equal(sfx.play(["/k.ogg"], {}, null), true);
  assert.equal(sfx.play(["/k.ogg"], {}, null), false, "maximum bereikt");
  assert.equal(sfx.play(["/k.ogg"], { bus: "ui" }, null), true, "een klik klinkt altijd");
  sfx.setVolume(0, "ui");
  assert.equal(sfx.play(["/k.ogg"], { bus: "ui" }, null), false);
});

test("omgeving: clip doet als een <audio>-element, wacht op laden, loopt rond en stopt", async () => {
  const ctx = fakeContext("suspended");
  const sfx = createGameSfx({ createContext: () => ctx, fetchBytes: async (url) => { if (url === "/kapot.ogg") throw new Error("404"); return new ArrayBuffer(8); } });
  const clip = sfx.clip("/vogel.ogg");
  clip.loop = true;
  clip.volume = 0.25;
  await assert.rejects(clip.play(), /klik/);
  assert.equal(clip.paused, true, "voor de eerste klik: volgende ronde opnieuw proberen");
  sfx.unlock();
  const playing = clip.play();
  assert.equal(clip.paused, false, "bezig met laden telt als spelen");
  await playing;
  assert.equal(ctx.sources.length, 1);
  assert.equal(ctx.sources[0].loop, true);
  assert.equal(ctx.sources[0].to.gain.value, 0.25);
  clip.volume = 0.1;
  assert.equal(ctx.sources[0].to.gain.value, 0.1, "volume werkt via WebAudio (ook iPhone)");
  clip.pause();
  assert.equal(ctx.sources[0].stopped, true);
  assert.equal(clip.paused, true);
  const broken = sfx.clip("/kapot.ogg");
  await assert.rejects(broken.play(), /niet geladen/);
  assert.equal(broken.paused, true);
  const stopped = sfx.clip("/later.ogg");
  const pending = stopped.play();
  stopped.pause();
  await pending;
  assert.equal(ctx.sources.length, 1, "gestopt tijdens het laden = hij begint niet meer");
});

test("muziek: volume via WebAudio; slaapt WebAudio nog, dan pas geluid na een klik", async () => {
  const ctx = fakeContext("suspended");
  ctx.allowed = false;
  const sfx = createGameSfx({ createContext: () => ctx, fetchBytes: async () => new ArrayBuffer(8) });
  const tracks = [];
  let step = null;
  const music = createWorldMusic({ volume: 0.5, fadeMs: 200, route: (audio) => sfx.mediaOutput(audio),
    createAudio: (url) => { const audio = { url, volume: 1, paused: true, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; } }; tracks.push(audio); return audio; },
    setInterval: (fn) => { step = fn; return 1; }, clearInterval: () => { step = null; } });
  music.setTrack("/a.mp3");
  await flush();
  assert.equal(music.state(), MUSIC_STATES.LOCKED);
  ctx.allowed = true;
  music.unlock();
  await flush();
  assert.equal(music.state(), MUSIC_STATES.PLAYING);
  for (let i = 0; i < 10 && step; i += 1) step();
  const gainOf = (index) => ctx.media[index].to.gain.value;
  assert.equal(tracks[0].volume, 1, "het element zelf blijft op 1");
  assert.equal(gainOf(0), 0.5);
  music.setVolume(0.2);
  assert.equal(gainOf(0), 0.2);
  const first = ctx.media[0];
  music.setTrack("/b.mp3");
  await flush();
  for (let i = 0; i < 20 && step; i += 1) step();
  assert.equal(tracks[0].paused, true, "de oude muziek is uitgefaad");
  assert.equal(first.to, null, "en losgemaakt");
  assert.equal(gainOf(1), 0.2);
  music.destroy();
});

test("HUD: vier schuifjes, 1 geluid per klik, venster open wint van klik, aanvalsknoppen klikken niet", () => {
  const hud = fs.readFileSync(new URL("../apps/web/public/game/hud/gk-hud.js", import.meta.url), "utf8");
  for (const key of ["musicVolumePct", "soundVolumePct", "ambientVolumePct", "uiVolumePct"]) assert.ok(hud.includes('["' + key + '", "'), key);
  assert.match(hud, /UI_SOUND_RANK = \{ click: 1, close: 2, open: 3, deny: 4 \}/);
  assert.match(hud, /if \(!PRESS_ACTS\[act\]\) uiSound\("click"\)/);
  const game = fs.readFileSync(new URL("../apps/web/public/game/game.js", import.meta.url), "utf8");
  assert.match(game, /uiSound: playUiSound/);
  assert.match(game, /route: function \(audio\) \{ return gameSfx\(\)\.mediaOutput\(audio\); \}/);
});

// Kevin 22-12: geluid bij oppakken (algemeen en per item), level omhoog en quest klaar.
test("oppakken: rij in Knopgeluiden, eigen geluid per item, fout bij een weggehaald geluid", () => {
  const docs = (soundRef) => [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("ui_sounds", "ui_sounds", { pickupSounds: ["a.plof"], levelSounds: ["a.level"], questSounds: ["a.quest"] }),
    doc("sound", "sound:zwaard", { soundId: "zwaard", displayName: "Zwaard", files: ["a.rinkel"] }),
    doc("item_definition", "item_definition:item.zwaard", { itemId: "item.zwaard", displayName: "Zwaard", category: "equipment", rarity: "common", stackable: false, stackLimit: 1, pickupSoundRef: soundRef })
  ];
  const compiled = compileCanonical(docs("sound:zwaard"), {});
  assert.deepEqual(compiled.errors, []);
  const sfx = JSON.parse(compiled.files["server.json"].text).game.sfx;
  assert.deepEqual(sfx.ui.rows, { pickup: ["a.plof"], level: ["a.level"], quest: ["a.quest"] });
  assert.deepEqual(sfx.items, { "item.zwaard": "sound:zwaard" });
  assert.deepEqual(sfxWithUrls(sfx, new Map()).items, { "item.zwaard": "sound:zwaard" });
  assert.ok(compileCanonical(docs("sound:weg"), {}).errors.some((error) => error.code === "REF_UNRESOLVED" && /oppakken/.test(error.message)));
});

test("oppakken klinkt via Effecten, ook als het maximum in een gevecht bereikt is", async () => {
  const ctx = fakeContext();
  const sfx = createGameSfx({ createContext: () => ctx, fetchBytes: async () => new ArrayBuffer(8), volume: 0.7, maxVoices: 1 });
  sfx.preload(["/p.ogg"]);
  sfx.unlock();
  await flush();
  assert.equal(sfx.play(["/p.ogg"], {}, null), true);
  assert.equal(sfx.play(["/p.ogg"], {}, null), false, "vol");
  assert.equal(sfx.play(["/p.ogg"], { always: true }, null), true);
  assert.equal(ctx.sources[1].to.to.gain.value, 0.7, "schuifje Effecten");
  ctx.sources[1].onended();
  assert.equal(sfx.stats().voices, 1, "het telt niet mee");
  const hud = fs.readFileSync(new URL("../apps/web/public/game/hud/gk-hud.js", import.meta.url), "utf8");
  assert.match(hud, /if \(gained\.length\) pickupSound\(/);
  assert.match(hud, /momentSound\("level"\)/);
  assert.match(hud, /momentSound\("quest"\)/);
});
