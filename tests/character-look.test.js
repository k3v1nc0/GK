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
import { assetNameIndex, assetSets, bodyForModel, bodyModelsFor, lookGear, setItemBody, setOfItem, setVersionItemBody, setVersions, splitSetArmor, wearFromFields, wearVariantSeed, pickPerSlot, seededRandom, lookHasChoices, lookKey, lookOptions, normalizeLook, randomLook, withLookGear } from "../apps/web/public/shared/character-look.js";
import { gearFromItems, isSkinMaterial } from "../apps/web/public/shared/equipment-attach.js";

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

test("M2 kleding per lichaam: Man_IJzer_Borst heeft bij de Vrouw Vrouw_IJzer_Borst; ontbreekt = niet tonen", () => {
  const bodies = [{ displayName: "Man", modelAssetId: "asset.man" }, { displayName: "Vrouw", modelAssetId: "asset.vrouw" }];
  const assets = [
    { id: "a.mb", name: "Man_IJzer_Borst", assetType: "model" }, { id: "a.vb", name: "vrouw_ijzer_borst", assetType: "model" },
    { id: "a.mh", name: "Man_IJzer_Helm", assetType: "model" }, { id: "a.zw", name: "Zwaard", assetType: "model" }
  ];
  const { nameOf, findAssetId } = assetNameIndex(assets);
  assert.deepEqual(bodyModelsFor("a.mb", nameOf("a.mb"), bodies, findAssetId), { "asset.man": "a.mb", "asset.vrouw": "a.vb" }, "hoofdletters maken niet uit");
  assert.deepEqual(bodyModelsFor("a.vb", nameOf("a.vb"), bodies, findAssetId), { "asset.man": "a.mb", "asset.vrouw": "a.vb" }, "ook vanaf de Vrouw-versie");
  assert.deepEqual(bodyModelsFor("a.mh", nameOf("a.mh"), bodies, findAssetId), { "asset.man": "a.mh", "asset.vrouw": null });
  assert.equal(bodyModelsFor("a.zw", "Zwaard", bodies, findAssetId), null, "een zwaard is voor iedereen hetzelfde");
  assert.equal(bodyModelsFor("a.mb", "Mannetje_Borst", bodies, findAssetId), null, "naamdeel moet gevolgd worden door _");
  assert.deepEqual(bodyModelsFor("a.x", "M_Borst", [{ displayName: "Man", namePart: "M", modelAssetId: "asset.man" }, { displayName: "Vrouw", namePart: "F", modelAssetId: "asset.vrouw" }],
    (name) => (name === "F_Borst" ? "a.fb" : null)), { "asset.man": "a.x", "asset.vrouw": "a.fb" }, "eigen Naamdeel");
  // De build zet item.bodyModels (op naam in de bibliotheek) en de vrouwversie bij de modellen van de wereld.
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("player_class", "player_class:class.dps", { classId: "class.dps", displayName: "DPS", models: ["asset.man", "asset.vrouw"] }),
    doc("body_type", "body_type:man", { bodyTypeId: "man", displayName: "Man", modelAssetId: "asset.man" }),
    doc("body_type", "body_type:vrouw", { bodyTypeId: "vrouw", displayName: "Vrouw", modelAssetId: "asset.vrouw" }),
    doc("item_definition", "item_definition:item.borst", { itemId: "item.borst", displayName: "IJzeren borst", category: "equipment", rarity: "common", stackable: false, stackLimit: 1, equipSlot: "chest", worldModelAssetId: "a.grond", bodyModelAssetId: "a.mb" }),
    doc("item_definition", "item_definition:item.helm", { itemId: "item.helm", displayName: "IJzeren helm", category: "equipment", rarity: "common", stackable: false, stackLimit: 1, equipSlot: "head", bodyModelAssetId: "a.mh" })
  ];
  const compiled = compileCanonical(docs, {});
  assert.deepEqual(compiled.errors, []);
  const library = assets.concat([{ id: "asset.man", name: "Man", assetType: "model" }, { id: "asset.vrouw", name: "Vrouw", assetType: "model" }, { id: "a.grond", name: "Man_IJzer_Borst_Grond", assetType: "model" }]);
  const assetService = { list: () => library, manifestForIds: (ids) => library.filter((asset) => ids.includes(asset.id)) };
  const world = buildRuntimeWorld(JSON.parse(compiled.files["server.json"].text), { assetService });
  const items = world.gameProject.catalogs.items;
  assert.deepEqual(items["item.borst"].bodyModels, { "asset.man": "a.mb", "asset.vrouw": "a.vb" });
  assert.deepEqual(items["item.helm"].bodyModels, { "asset.man": "a.mh", "asset.vrouw": null });
  assert.equal(world.gameProject.characterBodies[1].namePart, "Vrouw", "leeg Naamdeel = de Naam");
  assert.ok((world.assets || []).some((asset) => asset.id === "a.vb"), "de vrouwversie gaat mee als model van de wereld");
  // De game: de Vrouw draagt de vrouwversie, de helm ontbreekt (niet tonen); de Man en een lijf zonder kaart: het gewone model.
  const ids = ["item.borst", "item.helm"];
  assert.deepEqual(gearFromItems(ids, items, null, "asset.vrouw").map((row) => row.assetId), ["a.vb"]);
  assert.deepEqual(gearFromItems(ids, items, null, "asset.man").map((row) => row.assetId).sort(), ["a.mb", "a.mh"]);
  assert.deepEqual(gearFromItems(ids, items, null, "asset.ork").map((row) => row.assetId).sort(), ["a.mb", "a.mh"]);
  assert.deepEqual(gearFromItems(ids, items).map((row) => row.assetId).sort(), ["a.mb", "a.mh"]);
});

test("M3 sets: Man_/Vrouw_IJzer_* worden 1 set; items maken, verdelen en de hele set later opnieuw aanpassen", () => {
  const bodies = [{ displayName: "Man", modelAssetId: "asset.man" }, { displayName: "Vrouw", modelAssetId: "asset.vrouw" }];
  const names = ["Man_IJzer_Borst", "Man_Ijzer_Hoofd", "Man_IJzer_Handen", "Man_IJzer_Benen", "Man_IJzer_Voeten", "Vrouw_IJzer_Borst", "Vrouw_IJzer_Benen",
    "IJzer_Borst", "Man_Hoofd_02", "Vrouw_Haar_Lang", "Man_Borst", "Zwaard"];
  const assets = names.map((name) => ({ id: "a." + name.toLowerCase(), name, assetType: "model" }));
  const sets = assetSets(assets, bodies);
  assert.deepEqual(sets.map((set) => set.name), ["IJzer"], "gezichten, kapsels, lijfstukken en een zwaard zijn geen set");
  const set = sets[0];
  assert.deepEqual(set.pieces.map((piece) => [piece.word, piece.slot]), [["Hoofd", "head"], ["Borst", "chest"], ["Handen", "hands"], ["Benen", "legs"], ["Voeten", "feet"]]);
  assert.deepEqual(set.pieces[1].byBody, { "asset.man": "a.man_ijzer_borst", "asset.vrouw": "a.vrouw_ijzer_borst" });
  assert.equal(set.pieces[1].ground, "a.ijzer_borst", "IJzer_Borst = het model op de grond");
  assert.equal(set.assetIds.length, 8);
  assert.deepEqual(set.cover, { bodyModel: "asset.man", assetIds: ["a.man_ijzer_hoofd", "a.man_ijzer_borst", "a.man_ijzer_handen", "a.man_ijzer_benen", "a.man_ijzer_voeten"] });
  // Bescherming voor de hele set: verdeeld, samen precies het totaal.
  const armor = splitSetArmor(set.pieces, 100);
  assert.deepEqual(armor, { hoofd: 15, borst: 35, handen: 12, benen: 25, voeten: 13 });
  assert.equal(Object.values(splitSetArmor(set.pieces, 7)).reduce((a, b) => a + b, 0), 7);
  // Items maken: geldige kaarten met vak, model van de Man, Verbergt en de waarden van het paneel.
  const values = { label: "IJzeren", armor: 100, level: 5, rarity: "rare", value: 12, tintOn: "none" };
  const made = set.pieces.map((piece, index, all) => setItemBody(set, piece, values.label, bodies, all.slice(0, index).map((p) => "item.ijzeren_" + p.word.toLowerCase()), values));
  for (const body of made) doc("item_definition", "item_definition:" + body.itemId, body);
  const borst = made[1];
  assert.deepEqual([borst.itemId, borst.displayName, borst.equipSlot, borst.bodyModelAssetId, borst.worldModelAssetId, borst.bodyHides, borst.armorBonus, borst.requiredLevel, borst.rarity, borst.vendorValue],
    ["item.ijzeren_borst", "IJzeren borst", "equipment_slot.chest", "a.man_ijzer_borst", "a.ijzer_borst", ["borst"], 35, 5, "rare", 12]);
  assert.deepEqual(made[0].bodyHides, ["haar"], "Kevin 16-12: een helm verbergt standaard het haar");
  assert.equal(made[0].worldModelAssetId, "a.man_ijzer_hoofd", "zonder grondmodel: het stuk van de Man");
  const docs = made.map((body) => ({ docKey: "item_definition:" + body.itemId, body }));
  assert.equal(setOfItem(borst, sets), set);
  // Kleurversie: zelfde modellen, eigen versie. Het paneel leest de huidige waarden steeds opnieuw uit de items.
  const staal = setItemBody(set, set.pieces[1], "Stalen", bodies, made.map((body) => body.itemId), { label: "Stalen", armor: 200, tintOn: "metal", tint: "#9AA6B2" });
  assert.deepEqual([staal.itemId, staal.bodyTintOn, staal.bodyTint, staal.armorBonus], ["item.stalen_borst", "metal", "#9aa6b2", 70]);
  const versions = setVersions(set, docs.concat([{ docKey: "item_definition:item.stalen_borst", body: staal }]));
  assert.deepEqual(versions.map((version) => [version.label, version.items.length]), [["IJzeren", 5], ["Stalen", 1]]);
  assert.deepEqual(versions[0].values, { label: "IJzeren", armor: 100, level: 5, rarity: "rare", value: 12, tintOn: "none", tint: "#c8d2dc" });
  // Kevin 16-12: Man_IJzer_Item_Borst (model voor in de wereld) is geen eigen set maar het grondmodel van set IJzer.
  const withItems = assets.concat(["Man_IJzer_Item_Benen", "Man_Leer_Item_Borst"].map((name) => ({ id: "a." + name.toLowerCase(), name, assetType: "model" })));
  const again = assetSets(withItems, bodies);
  assert.deepEqual(again.map((entry) => entry.name), ["IJzer"], "geen set IJzer_Item; een _Item zonder set telt niet als set van 1");
  assert.equal(again[0].pieces.find((piece) => piece.word === "Benen").ground, "a.man_ijzer_item_benen");
  // Later opnieuw: meer bescherming, level terug naar 1, andere naam; een los hernoemd item houdt zijn naam als het naamdeel gelijk blijft.
  const next = Object.assign({}, versions[0].values, { armor: 50, level: 1 });
  const updated = setVersionItemBody(set, versions[0], versions[0].items[1], next);
  assert.deepEqual([updated.armorBonus, updated.requiredLevel, updated.displayName], [18, undefined, "IJzeren borst"]);
  assert.equal(setVersionItemBody(set, versions[0], versions[0].items[1], Object.assign({}, next, { label: "Roestige" })).displayName, "Roestige borst");
  // Kevin 16-12: een item dat eerder gemaakt is (Model = stuk van de Man) krijgt bij Opslaan het item-model van de set.
  const benen = again[0].pieces.find((piece) => piece.word === "Benen");
  const oud = { docKey: "item_definition:item.oud_benen", body: Object.assign({}, made[3], { worldModelAssetId: "a.man_ijzer_benen" }) };
  const oudVersie = setVersions(again[0], [oud])[0];
  const fixed = setVersionItemBody(again[0], oudVersie, oudVersie.items[0], oudVersie.values);
  assert.deepEqual([fixed.worldModelAssetId, fixed.bodyModelAssetId], ["a.man_ijzer_item_benen", "a.man_ijzer_benen"], "wereld = item-model, lijf = stuk van de Man");
  assert.equal(setItemBody(again[0], benen, "Nieuw", bodies, [], {}).worldModelAssetId, "a.man_ijzer_item_benen", "nieuwe items krijgen meteen het item-model");
});

test("M4 NPC: lichaam, uiterlijk en Draagt gaan mee naar de wereld en naar een NPC die rondloopt", () => {
  assert.equal(wearFromFields({}), null, "niets ingevuld = zoals vroeger");
  assert.deepEqual(wearFromFields({ wears: [{ ref: "item_definition:item.borst" }, { ref: "item_definition:item.borst" }, { ref: "npc:npc.x" }],
    lookFace: "asset.vhoofd", lookSkin: "#7A4E30", lookHairColor: "rood", lookHeightPct: 100 }),
  { itemIds: ["item.borst"], look: { face: "asset.vhoofd", skin: "#7a4e30" } });
  assert.deepEqual(wearFromFields({ lookHeightPct: 300 }), { itemIds: [], look: { height: 150 } });
  assert.equal(wearFromFields({ lookFace: "asset.mhoofd" }, { faces: ["asset.vhoofd"] }), null, "een gezicht dat niet bij dit lichaam hoort valt weg");
  // Kevin 16-12: 🧢 Hoofddeksel tonen uit = geen helm (zelfde merkje als de knop in C).
  const zonderHelm = wearFromFields({ showHeadwear: false, wears: [{ ref: "item_definition:item.helm" }] });
  assert.equal(zonderHelm.headwearOff, true);
  const helmItems = { "item.helm": { equipSlot: "head", bodyModelAssetId: "a.helm" } };
  assert.deepEqual(gearFromItems(zonderHelm.itemIds.concat(["gk.headwear.off"]), helmItems).length, 0, "helm niet te zien");
  assert.equal(gearFromItems(zonderHelm.itemIds, helmItems).length, 1);
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("body_type", "body_type:vrouw", { bodyTypeId: "vrouw", displayName: "Vrouw", modelAssetId: "asset.vrouw", faces: ["asset.vhoofd"] }),
    doc("item_definition", "item_definition:item.borst", { itemId: "item.borst", displayName: "IJzeren borst", category: "equipment", rarity: "common", stackable: false, stackLimit: 1, equipSlot: "chest", bodyModelAssetId: "a.mb", bodyHides: ["borst"] }),
    doc("npc", "npc:npc.bakker", { npcId: "npc.bakker", displayName: "Bakker", modelAssetId: "asset.vrouw", x: 1, z: 2, walkMode: "wander",
      wears: [{ ref: "item_definition:item.borst" }], lookFace: "asset.vhoofd", lookSkin: "#7a4e30" })
  ];
  const compiled = compileCanonical(docs, {});
  assert.deepEqual(compiled.errors, []);
  const wear = { itemIds: ["item.borst"], look: { face: "asset.vhoofd", skin: "#7a4e30" } };
  assert.deepEqual(JSON.parse(compiled.files["client.json"].text).actors.npcs["npc.bakker"].wear, wear, "ook als hij rondloopt");
  const library = [{ id: "asset.vrouw", name: "Vrouw", assetType: "model" }, { id: "a.mb", name: "Man_IJzer_Borst", assetType: "model" }, { id: "asset.vhoofd", name: "Vrouw_Hoofd_2", assetType: "model" }];
  const world = buildRuntimeWorld(JSON.parse(compiled.files["server.json"].text), { assetService: { list: () => library, manifestForIds: (ids) => library.filter((asset) => ids.includes(asset.id)) } });
  const entity = world.entities.find((entry) => entry.id === "npc_entity.npc.bakker");
  assert.deepEqual(entity.wear, wear);
  assert.ok(["asset.vhoofd", "a.mb"].every((id) => (world.assets || []).some((asset) => asset.id === id)), "gezicht en kleding gaan mee als model");
  // Zo rekent de runtime het uit: gezicht (verbergt het hoofd), huidkleur en het harnas.
  const rows = withLookGear(lookGear(entity.wear.look), gearFromItems(entity.wear.itemIds, world.gameProject.catalogs.items, null, entity.modelAssetId));
  assert.deepEqual(rows.map((row) => row.itemId), ["look.face", "look.skin", "item.borst"]);
  assert.deepEqual(rows[2].hides, ["borst"]);
});

test("M5 vijand: uiterlijk en Draagt zoals een NPC, 🎲 elke keer anders (vast per vijand) en ⚧️ man of vrouw", () => {
  const docs = [
    doc("project_settings", "project_settings", { gameName: "GK" }),
    doc("ability", "ability:ability.slaan", { abilityId: "ability.slaan", displayName: "Slaan", abilityKind: "damage", baseDamage: 10, powerScalingBp: 10000, armorFactorBp: 10000, cooldownMs: 1000, rangeMm: 2500, unlockLevel: 1 }),
    doc("item_definition", "item_definition:item.jas", { itemId: "item.jas", displayName: "Jas", category: "equipment", rarity: "common", stackable: false, stackLimit: 1, equipSlot: "chest", bodyModelAssetId: "a.jas" }),
    doc("item_definition", "item_definition:item.hemd", { itemId: "item.hemd", displayName: "Hemd", category: "equipment", rarity: "common", stackable: false, stackLimit: 1, equipSlot: "chest", bodyModelAssetId: "a.hemd" }),
    doc("item_definition", "item_definition:item.muts", { itemId: "item.muts", displayName: "Muts", category: "equipment", rarity: "common", stackable: false, stackLimit: 1, equipSlot: "head", bodyModelAssetId: "a.muts" }),
    doc("actor_archetype", "actor_archetype:actor.bandiet", { actorId: "actor.bandiet", displayName: "Bandiet", healthMax: 50, attackPower: 5, armor: 0, level: 1, abilityRef: "ability:ability.slaan",
      xpReward: 10, respawnMs: 60000, behavior: "aggressive", aggroRangeMm: 8000, leashRangeMm: 20000, moveSpeedMmPerS: 3000, radiusMm: 600, modelAssetId: "asset.man",
      wears: [{ ref: "item_definition:item.jas" }, { ref: "item_definition:item.hemd" }, { ref: "item_definition:item.muts" }], randomLook: true, randomBody: true }),
    doc("actor_spawn", "actor_spawn:spawn.bandiet", { spawnId: "spawn.bandiet", archetypeRef: "actor_archetype:actor.bandiet", xMm: 1000, zMm: 1000 })
  ];
  const compiled = compileCanonical(docs, {});
  assert.deepEqual(compiled.errors, []);
  const wear = { itemIds: ["item.jas", "item.hemd", "item.muts"], random: true, randomBody: true, variants: 4 };
  const client = JSON.parse(compiled.files["client.json"].text).actors.archetypes["actor.bandiet"];
  assert.deepEqual(client.wear, wear);
  assert.equal(client.wears, undefined, "de losse velden gaan niet mee");
  const server = JSON.parse(compiled.files["server.json"].text);
  const editorWorld = buildRuntimeWorld(server, { editor: true });
  assert.deepEqual(editorWorld.entities.find((entity) => String(entity.id).endsWith("actor_spawn:spawn.bandiet")).wear, wear, "de editor toont de vijand-plek met kleding");
  // Per vak 1 stuk, vast per vijand (zelfde ID = zelfde bandiet), en verschillende vijanden verschillen.
  const items = { "item.jas": { equipSlot: "chest" }, "item.hemd": { equipSlot: "chest" }, "item.muts": { equipSlot: "head" } };
  const pick = (seed) => pickPerSlot(wear.itemIds, items, seededRandom(seed));
  assert.equal(pick("spawn.bandiet:1").length, 2, "1 borststuk en de muts");
  assert.ok(pick("spawn.bandiet:1").includes("item.muts"));
  assert.deepEqual(pick("spawn.bandiet:1"), pick("spawn.bandiet:1"));
  const chests = new Set(Array.from({ length: 20 }, (_, i) => pick("spawn.bandiet:" + i).find((id) => id !== "item.muts")));
  assert.equal(chests.size, 2, "over 20 keer verschijnen komen beide borststukken voor");
});

test("M5 herstel 1: hele outfits (Man + Vrouw) zijn 1 set van 1 stuk en worden 1 item in vak Outfit", () => {
  const bodies = [{ displayName: "Man", modelAssetId: "asset.man" }, { displayName: "Vrouw", modelAssetId: "asset.vrouw" }];
  const names = ["Man_Bakker_Outfit", "Vrouw_Bakker_Outfit", "Man_Bakker_Item_Outfit", "Man_Outfit_Visser", "Vrouw_Outfit_Visser", "Man_Smid_Gewaad", "Vrouw_Smid_Gewaad",
    "Man_IJzer_Borst", "Vrouw_IJzer_Borst", "Man_Hoofd_02"];
  const assets = names.map((name) => ({ id: "a." + name.toLowerCase(), name, assetType: "model" }));
  const sets = assetSets(assets, bodies);
  assert.deepEqual(sets.map((set) => [set.name, set.outfit]), [["Bakker", true], ["IJzer", false], ["Smid", true], ["Visser", true]]);
  const bakker = sets[0];
  assert.deepEqual(bakker.pieces.map((piece) => [piece.word, piece.slot, piece.byBody, piece.ground]),
    [["Outfit", "outfit", { "asset.man": "a.man_bakker_outfit", "asset.vrouw": "a.vrouw_bakker_outfit" }, "a.man_bakker_item_outfit"]]);
  assert.deepEqual(sets[3].pieces[0].byBody, { "asset.man": "a.man_outfit_visser", "asset.vrouw": "a.vrouw_outfit_visser" }, "outfit-woord vooraan mag ook");
  // Kevin 16-12: alleen een naam (Man_Dark-elf + Vrouw_Dark-elf) = ook een heel outfit; gezichten, kapsels en losse namen niet.
  const loose = ["Man_Dark-elf", "Vrouw_Dark-elf", "Man_Dark-elf_Item", "Vrouw_Haar_Lang", "Man_Haar_Lang", "Man_Oud", "Vrouw_Krul", "Man_Krul"];
  const lookBodies = bodies.map((body) => Object.assign({}, body, { hair: body.modelAssetId === "asset.man" ? ["a.man_krul"] : ["a.vrouw_krul"] }));
  const named = assetSets(loose.map((name) => ({ id: "a." + name.toLowerCase(), name, assetType: "model" })), lookBodies);
  assert.deepEqual(named.map((set) => [set.name, set.outfit, set.pieces[0].byBody, set.pieces[0].ground]),
    [["Dark-elf", true, { "asset.man": "a.man_dark-elf", "asset.vrouw": "a.vrouw_dark-elf" }, "a.man_dark-elf_item"]]);
  const item = setItemBody(bakker, bakker.pieces[0], "Bakker", bodies, [], { label: "Bakker", armor: 100 });
  assert.deepEqual([item.itemId, item.displayName, item.equipSlot, item.bodyModelAssetId, item.worldModelAssetId, item.bodyHides, item.armorBonus],
    ["item.bakker_outfit", "Bakker outfit", "equipment_slot.outfit", "a.man_bakker_outfit", "a.man_bakker_item_outfit", ["borst", "handen", "benen", "voeten"], undefined]);
});

test("vijanden zuinig: 🧬 Aantal varianten (standaard 4) begrenst hoeveel looks er zijn", () => {
  const wears = [{ ref: "item_definition:item.jas" }];
  assert.equal(wearFromFields({ wears, randomLook: true }).variants, 4, "zonder veld: 4");
  assert.equal(wearFromFields({ wears, randomLook: true, lookVariants: 2 }).variants, 2);
  assert.equal(wearFromFields({ wears, randomLook: true, lookVariants: 99 }).variants, 20);
  assert.equal(wearFromFields({ wears, lookVariants: 2 }).variants, undefined, "zonder 🎲 geen varianten");
  const wear = wearFromFields({ wears, randomLook: true, lookVariants: 3 });
  const seeds = new Set(Array.from({ length: 60 }, (_, i) => wearVariantSeed(wear, "spawn.bandiet:" + i)));
  assert.equal(seeds.size, 3, "60 bandieten = 3 looks");
  assert.equal(wearVariantSeed(wear, "spawn.a:1"), wearVariantSeed(wear, "spawn.a:1"), "zelfde bandiet = zelfde look");
  assert.equal(wearVariantSeed({ itemIds: [] }, "npc.1"), "npc.1", "een NPC zonder 🎲 houdt zijn eigen seed");
});
