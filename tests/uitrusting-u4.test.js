// U4 (Kevin 1-12): kleur op het lichaam. Eén model voor ijzer, staal en goud: het item kleurt het model als je het
// draagt (alleen metaal of het hele stuk). De gekleurde kopie van het materiaal wordt gedeeld; het origineel blijft.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as THREE from "three";
import { CANONICAL_KINDS } from "../src/shared/authoring/kinds.js";
import { runtimeItemFromCanonical } from "../src/server/authoring/runtime-overlay.js";
import { gearFromItems, tintObject, tintOfItem, tintedMaterial } from "../apps/web/public/shared/equipment-attach.js";

const CHEST = { itemId: "item.staal_borst", displayName: "Stalen borst", equipSlot: "equipment_slot.chest", bodyModelAssetId: "asset.borst" };
const SWORD = { itemId: "item.gouden_zwaard", displayName: "Gouden zwaard", equipSlot: "equipment_slot.main_hand", worldModelAssetId: "asset.zwaard" };

test("editor: blok 👕 Aan het lichaam heeft Kleuren, Kleur op het lichaam en Sterkte", () => {
  const fields = CANONICAL_KINDS.item_definition.fields;
  assert.deepEqual(fields.bodyTintOn.options, ["none", "metal", "all"]);
  assert.equal(fields.bodyTintOn.default, "none", "standaard niets kleuren (oude items blijven gelijk)");
  for (const key of ["bodyTintOn", "bodyTint", "bodyTintPct"]) assert.equal(fields[key].ui.group, fields.bodyHides.ui.group, key);
  assert.deepEqual(fields.bodyTint.ui.when, { key: "bodyTintOn", is: ["metal", "all"] });
  assert.equal(fields.bodyTintPct.ui.more, true);
});

test("build: kleur alleen mee als hij aan staat; 100 % sturen we niet mee", () => {
  const steel = runtimeItemFromCanonical(Object.assign({}, CHEST, { bodyTintOn: "metal", bodyTint: "#C8D2DC" }));
  assert.equal(steel.bodyTintOn, "metal");
  assert.equal(steel.bodyTint, "#c8d2dc");
  assert.ok(!("bodyTintPct" in steel));
  const half = runtimeItemFromCanonical(Object.assign({}, CHEST, { bodyTintOn: "all", bodyTintPct: 50 }));
  assert.equal(half.bodyTint, "#c8d2dc", "geen kleur gekozen = de beginkleur uit de editor");
  assert.equal(half.bodyTintPct, 50);
  const off = runtimeItemFromCanonical(Object.assign({}, CHEST, { bodyTintOn: "none", bodyTint: "#ff0000" }), steel);
  for (const key of ["bodyTintOn", "bodyTint", "bodyTintPct"]) assert.ok(!(key in off), "uit = weg, ook als het er eerst was: " + key);
});

test("game: gear-regel draagt de kleur mee (harnas en wapen)", () => {
  const items = {
    "item.staal_borst": runtimeItemFromCanonical(Object.assign({}, CHEST, { bodyTintOn: "metal", bodyTint: "#c8d2dc" })),
    "item.gouden_zwaard": runtimeItemFromCanonical(Object.assign({}, SWORD, { bodyTintOn: "all", bodyTint: "#ffc845", bodyTintPct: 80 })),
    "item.ijzer_borst": runtimeItemFromCanonical(CHEST)
  };
  const rows = gearFromItems(["item.staal_borst", "item.gouden_zwaard", "item.ijzer_borst"], items);
  const byId = Object.fromEntries(rows.map((row) => [row.itemId, row]));
  assert.deepEqual(byId["item.staal_borst"].tint, { color: "#c8d2dc", pct: 100, on: "metal" });
  assert.deepEqual(byId["item.gouden_zwaard"].tint, { color: "#ffc845", pct: 80, on: "all" });
  assert.ok(!("tint" in byId["item.ijzer_borst"]), "zonder kleur geen tint (en dus geen extra materiaal)");
  assert.equal(tintOfItem({ bodyTintOn: "metal", bodyTint: "#ffffff", bodyTintPct: 0 }), null, "0 % = niet kleuren");
});

test("kleuren: alleen metaal, gedeelde kopie, origineel blijft, opnieuw kleuren gaat vanaf het origineel", () => {
  const metal = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.4 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x804020, metalness: 0 });
  const gold = { color: "#ffc845", pct: 100, on: "metal" };
  const cache = new Map();
  const tinted = tintedMaterial(THREE, metal, gold, cache);
  assert.notEqual(tinted, metal);
  assert.equal(metal.color.getHex(), 0xffffff, "het origineel in de cache blijft wit");
  assert.equal(tinted.color.getHexString(), "ffc845");
  assert.equal(tintedMaterial(THREE, leather, gold, cache), leather, "leer kleurt niet mee bij Alleen metaal");
  assert.equal(tintedMaterial(THREE, metal, gold, cache), tinted, "zelfde item = zelfde kopie (20 spelers, 1 materiaal)");
  assert.equal(tintedMaterial(THREE, tinted, gold, cache), tinted, "nog eens kleuren = niet dubbel");
  assert.equal(tintedMaterial(THREE, tinted, null, cache), metal, "kleur eraf = origineel terug");
  const steel = tintedMaterial(THREE, tinted, { color: "#c8d2dc", pct: 100, on: "metal" }, cache);
  assert.equal(steel.color.getHexString(), "c8d2dc", "andere kleur vanaf het origineel, niet over goud heen");
  const half = tintedMaterial(THREE, leather, { color: "#000000", pct: 50, on: "all" }, cache);
  assert.equal(half.color.r.toFixed(4), (leather.color.r * 0.5).toFixed(4), "50 % = half de kleur");

  const group = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.BoxGeometry(), metal);
  const strap = new THREE.Mesh(new THREE.BoxGeometry(), leather);
  group.add(plate, strap);
  tintObject(THREE, group, gold, cache);
  assert.equal(plate.material, tinted);
  assert.equal(strap.material, leather);
  tintObject(THREE, [plate], null, cache);
  assert.equal(plate.material, metal);
});

test("runtime: kleur bij aantrekken, portret en 🧍 Passen; gedeelde kopieën weg bij afsluiten", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /const worn = wearOnBody\(THREE, clone, gltf\.scene, entry\.hides \|\| \[\], castShadow === true\);\n {10}if \(entry\.tint\) tintGear\(worn\.meshes, entry\.tint\);/);
  assert.match(runtime, /if \(entry\.tint\) tintGear\(model, entry\.tint\);\n {8}const bone = findAttachBone\(clone/);
  assert.match(runtime, /if \(entry\.tint\) tintGear\(item, entry\.tint\);/, "portret");
  assert.match(runtime, /if \(state\.worn\) tintGear\(state\.worn\.meshes, state\.spec\.tint\);/, "Passen: harnas");
  assert.match(runtime, /if \(patch\.tint !== undefined\) \{/, "Passen: meteen zien");
  assert.match(runtime, /for \(const material of gearTintCache\.values\(\)\) material\.dispose\(\);/);
  assert.match(fs.readFileSync("apps/web/public/editor/body-fit-editor.js", "utf8"), /hides: hidesOf\(doc\.body\), tint: tintOfItem\(doc\.body\) \}\);/);
  const tags = ["apps/web/public/shared/world-runtime.js", "apps/web/public/editor/body-fit-editor.js", "apps/web/public/editor/werkbank-docs.js", "apps/web/public/game/game.js"]
    .map((file) => fs.readFileSync(file, "utf8").match(/equipment-attach\.js\?v=([\w-]+)/)[1]);
  assert.equal(new Set(tags).size, 1, "overal dezelfde versie (anders twee kopieën van het bestand in de browser)");
});
