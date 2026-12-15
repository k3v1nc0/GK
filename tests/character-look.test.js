// U2b (Kevin 2-12): character maken. Eén kaart Instellingen > ✂️ Character maken voor alle klassen; per character
// bewaart de server alleen keuzes uit die lijsten (migratie 035) en stuurt ze mee. Gezicht, kapsel en baard worden
// gedragen zoals harnas (rijen in de uitrustingslijst), huidkleur en lengte zijn rijen zonder model.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { validateDocument } from "../src/shared/authoring/kinds.js";
import { compileCanonical } from "../src/server/authoring/build-service.js";
import { compileGameSection } from "../src/server/authoring/game-compiler.js";
import { buildRuntimeWorld } from "../src/server/authoring/world-builder.js";
import { characterLookFor, characterStageFor } from "../src/server/mmo-service.js";
import { bodyForModel, lookGear, lookHasChoices, lookKey, lookOptions, normalizeLook, randomLook, withLookGear } from "../apps/web/public/shared/character-look.js";
import { isSkinMaterial } from "../apps/web/public/shared/equipment-attach.js";

const doc = (kind, key, body) => {
  const check = validateDocument(kind, body);
  assert.equal(check.ok, true, kind + " " + key + ": " + JSON.stringify(check.issues || check));
  return { docKey: key, kind, body, archived: false, revision: 1 };
};

const LOOK = { faces: ["asset.hoofd_2"], hair: ["asset.haar_1", "asset.haar_2"], beards: ["asset.baard_1"],
  skinColors: ["#f1c9a5", "#7a4e30"], hairColors: ["#e8d08a", "#2a2018"], heightMinPct: 90, heightMaxPct: 110 };

test("kaart Character maken: kleurenlijst en lengte worden gecontroleerd", () => {
  assert.equal(validateDocument("character_look_settings", LOOK).ok, true);
  const bad = validateDocument("character_look_settings", Object.assign({}, LOOK, { skinColors: ["rood"] }));
  assert.ok(bad.issues.some((entry) => entry.code === "FIELD_COLOR"));
  const twice = validateDocument("character_look_settings", Object.assign({}, LOOK, { hairColors: ["#aaaaaa", "#AAAAAA"] }));
  assert.ok(twice.issues.some((entry) => entry.code === "FIELD_DUPLICATE"));
  const order = validateDocument("character_look_settings", Object.assign({}, LOOK, { heightMinPct: 120, heightMaxPct: 100 }));
  assert.ok(order.issues.some((entry) => entry.code === "LOOK_HEIGHT_ORDER"));
});

test("build: de keuzes staan in gameProject.characterLook en de modellen gaan mee als asset", () => {
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("player_class", "player_class:class.dps", { classId: "class.dps", displayName: "DPS", models: ["asset.man"] }),
    doc("character_look_settings", "character_look_settings", LOOK)
  ];
  const compiled = compileCanonical(docs, {});
  assert.deepEqual(compiled.errors, []);
  const world = buildRuntimeWorld(JSON.parse(compiled.files["server.json"].text));
  assert.deepEqual(world.gameProject.characterLook, LOOK);
  // Zonder kaart: geen keuzes (het maakvenster toont dan alleen het lichaam).
  const none = compileCanonical(docs.slice(0, 2), {});
  assert.equal(buildRuntimeWorld(JSON.parse(none.files["server.json"].text)).gameProject.characterLook, undefined);
  assert.equal(lookHasChoices(lookOptions(null)), false);
});

test("normalizeLook: alleen wat in de lijsten staat, lengte binnen van/tot", () => {
  const opts = lookOptions({ characterLook: LOOK });
  assert.deepEqual(normalizeLook({ face: "asset.hoofd_2", hair: "asset.vreemd", beard: "asset.baard_1", skin: "#7A4E30", hairColor: "#123456", height: 140 }, opts),
    { face: "asset.hoofd_2", beard: "asset.baard_1", skin: "#7a4e30", height: 110 });
  assert.equal(normalizeLook({ height: 100 }, opts), null);
  assert.equal(normalizeLook("rommel", opts), null);
  // Lijst daarna kleiner gemaakt in de editor: het oude kapsel valt weg.
  assert.deepEqual(normalizeLook({ hair: "asset.haar_2" }, lookOptions({ characterLook: Object.assign({}, LOOK, { hair: ["asset.haar_1"] }) })), null);
  for (let i = 0; i < 30; i += 1) {
    const look = randomLook(opts) || {};
    assert.deepEqual(normalizeLook(look, opts) || {}, look);
  }
  assert.equal(lookKey({ hair: "a", height: 104 }), "|a||||104");
});

test("lookGear: gezicht/kapsel/baard als harnasrij, huid en lengte zonder model; helm verbergt haar", () => {
  const rows = lookGear({ face: "asset.hoofd_2", hair: "asset.haar_1", beard: "asset.baard_1", skin: "#7a4e30", hairColor: "#2a2018", height: 104 });
  assert.deepEqual(rows.map((row) => row.itemId), ["look.face", "look.hair", "look.beard", "look.skin", "look.height"]);
  assert.deepEqual(rows[0].hides, ["hoofd", "head"]);
  assert.equal(rows[0].tint.on, "skin");
  assert.equal(rows[1].tint.color, "#2a2018");
  assert.equal(rows[4].scale, 1.04);
  const helmHaar = [{ itemId: "item.helm", assetId: "asset.helm", pointKey: "body", wear: true, hides: ["haar"] }];
  assert.deepEqual(withLookGear(rows, helmHaar).map((row) => row.itemId), ["look.face", "look.beard", "look.skin", "look.height", "item.helm"]);
  const helmHoofd = [{ itemId: "item.helm", assetId: "asset.helm", pointKey: "body", wear: true, hides: ["hoofd"] }];
  assert.deepEqual(withLookGear(rows, helmHoofd).map((row) => row.itemId), ["look.skin", "look.height", "item.helm"]);
  assert.equal(isSkinMaterial({ name: "Man Huid" }), true);
  assert.equal(isSkinMaterial({ name: "Man body" }), false);
});

test("migratie 035: look per character bewaard; de server stuurt alleen geldige keuzes", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE player_profiles (id TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, selected_character_id TEXT, current_world_id TEXT, created_at TEXT, updated_at TEXT, current_zone_id TEXT, model_asset_id TEXT)");
  db.exec(fs.readFileSync("db/migrations/035_character_look.sql", "utf8"));
  db.prepare("INSERT INTO player_profiles (id, user_id, display_name, selected_character_id, current_world_id, created_at, updated_at, look_json) VALUES ('p1', 'u1', 'Kevin', 'class.dps', 'w', 'x', 'x', ?)")
    .run(JSON.stringify({ hair: "asset.haar_1", skin: "#f1c9a5", height: 200, extra: "weg" }));
  const profile = db.prepare("SELECT * FROM player_profiles WHERE id = 'p1'").get();
  const world = { gameProject: { characterLook: LOOK } };
  assert.deepEqual(characterLookFor(world, profile), { hair: "asset.haar_1", skin: "#f1c9a5", height: 110 });
  assert.equal(characterLookFor({ gameProject: {} }, profile), null);
  db.close();
});

test("U2b-2 kiesscherm: de 🎬-dummy wordt de plek van je character en staat niet in de game", () => {
  const dummy = { placedModelId: "pm.dummy", displayName: "Dummy", modelAssetId: "asset.man", x: 12, y: 1, z: -4, rotationY: 90,
    characterStage: true, stageCamDistance: 4, stageCamHeight: 1.2 };
  const section = compileGameSection([doc("placed_model", "placed_model:pm.dummy", dummy)], {});
  assert.deepEqual(section.server.placedModels[0].characterStage, { camDistance: 4, camHeight: 1.2 });
  const world = buildRuntimeWorld({ game: section.server });
  assert.deepEqual(world.characterStage, { x: 12, y: 1, z: -4, rotationY: 90, camDistance: 4, camHeight: 1.2 });
  assert.ok(!world.entities.some((entity) => String(entity.id || "").includes("pm.dummy")), "in de game staat de dummy er niet");
  assert.deepEqual(characterStageFor(world), { x: 12, y: 1, z: -4, rotationY: 90, camDistance: 4, camHeight: 1.2, source: "dummy" });
  // Zonder dummy: de startplek.
  assert.equal(characterStageFor({ spawn: { x: 3, z: 5, facing: 180 } }).source, "spawn");
  // Het kiesscherm maakt geen profiel aan en pollVersion laadt er niets (anders start het spel met het standaardmodel).
  const mmo = fs.readFileSync("src/server/mmo-service.js", "utf8");
  const stageFn = mmo.slice(mmo.indexOf("getStageJson(req) {"), mmo.indexOf("\n  publicPositionForPlayer(position"));
  assert.ok(stageFn.length > 0 && !stageFn.includes("ensurePlayerProfile") && !stageFn.includes("ensurePlayerPosition"));
  assert.match(fs.readFileSync("apps/web/public/game/game.js", "utf8"), /if \(stage\.on \|\| stage\.choosing\) return;/);
  // Kevin 2-12: het HUD bewaart de keuzes van de kaart (anders: "nog niets te kiezen"); nieuw tabblad = eerst het kiesscherm.
  assert.match(fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8"), /look: result\?\.look \|\| null/);
  assert.match(fs.readFileSync("apps/web/public/game/game.js", "utf8"), /has\("kies"\) \|\| !inWorldThisTab\(\)/);
});

test("M1 lichamen: gezichten en kapsels per lichaam; een vrouwenhoofd valt weg op de Man", () => {
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("player_class", "player_class:class.dps", { classId: "class.dps", displayName: "DPS", models: ["asset.man", "asset.vrouw"] }),
    doc("character_look_settings", "character_look_settings", LOOK),
    doc("body_type", "body_type:man", { bodyTypeId: "man", displayName: "Man", modelAssetId: "asset.man", faces: ["asset.man_hoofd_2"], hair: ["asset.man_haar"], beards: ["asset.snor"] }),
    doc("body_type", "body_type:vrouw", { bodyTypeId: "vrouw", displayName: "Vrouw", modelAssetId: "asset.vrouw", faces: ["asset.vrouw_hoofd"], hair: ["asset.vrouw_haar"] })
  ];
  const compiled = compileCanonical(docs, {});
  assert.deepEqual(compiled.errors, []);
  const world = buildRuntimeWorld(JSON.parse(compiled.files["server.json"].text));
  assert.deepEqual(world.gameProject.characterBodies.map((body) => [body.displayName, body.modelAssetId]), [["Man", "asset.man"], ["Vrouw", "asset.vrouw"]]);
  assert.equal(bodyForModel(world.gameProject, "asset.vrouw").displayName, "Vrouw");
  const vrouw = lookOptions(world.gameProject, "asset.vrouw");
  assert.deepEqual([vrouw.faces, vrouw.hair, vrouw.beards], [["asset.vrouw_hoofd"], ["asset.vrouw_haar"], []]);
  assert.deepEqual(vrouw.skinColors, LOOK.skinColors, "kleuren gelden voor iedereen");
  // Lichaam zonder kaart: de lijsten van Character maken.
  assert.deepEqual(lookOptions(world.gameProject, "asset.ork").hair, LOOK.hair);
  // Server: dezelfde look op de Man houdt het mannenkapsel; als vrouw valt het weg (geen vrouwenhoofd op de Man en andersom).
  const profile = { selected_character_id: "class.dps", model_asset_id: "asset.vrouw", look_json: JSON.stringify({ face: "asset.man_hoofd_2", hair: "asset.vrouw_haar", skin: "#7a4e30" }) };
  const runtime = { gameProject: Object.assign({}, world.gameProject, { catalogs: { playableCharacters: { "class.dps": { modelAssetIds: ["asset.man", "asset.vrouw"] } } } }) };
  assert.deepEqual(characterLookFor(runtime, profile), { hair: "asset.vrouw_haar", skin: "#7a4e30" });
  assert.deepEqual(characterLookFor(runtime, Object.assign({}, profile, { model_asset_id: "asset.man" })), { face: "asset.man_hoofd_2", skin: "#7a4e30" });
  // De bots kiezen eerst een lichaam en dan pas gezicht en kapsel van dat lichaam.
  assert.match(fs.readFileSync("scripts/game-bots.js", "utf8"), /looksFor\(body\.modelAssetId/);
});
