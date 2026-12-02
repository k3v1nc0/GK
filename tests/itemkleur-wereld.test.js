// Kevin 2-12 (U4 vervolg): de kleur van een item (🎨 Kleuren) ook op het Model op de grond en op het plaatje in de tas
// en de Werkbank. Het asset zelf en zijn thumbnail blijven gelijk.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { metalWeight, tintPixels } from "../apps/web/public/shared/tint-icon.js";

test("plaatje: hele stuk kleurt alles, alleen metaal kleurt alleen grijs", () => {
  const grey = [200, 200, 200, 255];
  const leather = [120, 80, 50, 255];
  const empty = [10, 10, 10, 0];
  const gold = { color: "#ffc845", pct: 100, on: "metal" };
  const px = tintPixels(new Uint8ClampedArray(grey.concat(leather, empty)), gold);
  assert.deepEqual(Array.from(px.slice(0, 3)), [200, Math.round(200 * 0xc8 / 255), Math.round(200 * 0x45 / 255)], "grijs metaal wordt goud");
  assert.deepEqual(Array.from(px.slice(4, 8)), leather, "bruin leer blijft bruin");
  assert.deepEqual(Array.from(px.slice(8, 12)), empty, "doorzichtig blijft doorzichtig");
  const all = tintPixels(new Uint8ClampedArray(leather), { color: "#000000", pct: 50, on: "all" });
  assert.deepEqual(Array.from(all.slice(0, 3)), [60, 40, 25], "hele stuk 50 % = half de kleur, ook op leer");
  assert.equal(metalWeight(100, 100, 100), 1);
  assert.equal(metalWeight(200, 100, 50), 0);
});

test("wereld: item op de grond krijgt de kleur (server, editor, interactie, model opnieuw bij andere kleur)", () => {
  const server = fs.readFileSync("src/server/node03-runtime-service.js", "utf8");
  assert.match(server, /modelTint: kind === "item" \? tintOfItem\(item\) : null,/);
  assert.match(server, /modelTint: entity\.modelTint \|\| null,/);
  assert.match(server, /tint: tintOfItem\(item\),/, "tas-catalogus");
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /modelTint: pickupKind === "item" \? tintOfItem\(item\) : null,/);
  assert.match(runtime, /if \(target\?\.modelTint && clone\) tintGear\(clone, target\.modelTint\);/);
  assert.equal((runtime.match(/modelTint: target\.modelTint \|\| null,/g) || []).length, 2, "signatuur en model-signatuur");
});

test("plaatje: tas en Werkbank kleuren het model-plaatje, een eigen icoon niet", () => {
  const hud = fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8");
  assert.match(hud, /assetImg\(def\?\.iconAssetId, false\) \|\| modelImg\(def\)/);
  assert.match(hud, /if \(img && def\?\.tint\) tintImage\(img, img\.getAttribute\("src"\), def\.tint\);/);
  const docs = fs.readFileSync("apps/web/public/editor/werkbank-docs.js", "utf8");
  assert.match(docs, /asset\.id !== body\.worldModelAssetId/);
  assert.equal((docs.match(/thumbPath: docThumbPath\(target\)/g) || []).length, 3);
  const tags = ["apps/web/public/game/hud/gk-hud.js", "apps/web/public/editor/werkbank-docs.js"]
    .map((file) => fs.readFileSync(file, "utf8").match(/tint-icon\.js\?v=([\w-]+)/)[1]);
  assert.equal(new Set(tags).size, 1);
});
