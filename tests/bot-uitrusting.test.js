// Kevin 21-12: bots pakken uitrusting wel op, maar deden die niet aan.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync("scripts/game-bots.js", "utf8");
const start = source.indexOf("function pickGear(");
const pickGear = new Function(source.slice(start, source.indexOf("// Kevin 21-12: ook wat hij opraapt", start)) + "; return pickGear;")();
const HEAD = "equipment_slot.head";
const HAND = "equipment_slot.weapon";
const catalog = { items: [
  { itemId: "pet", armorBonus: 1 }, { itemId: "helm", armorBonus: 5 }, { itemId: "drakenhelm", armorBonus: 50, requiredLevel: 10 },
  { itemId: "bijl", attackPowerBonus: 4 }, { itemId: "zwaard", attackPowerBonus: 9 },
  { itemId: "kroon", armorBonus: 90, questItem: true }
] };
const bag = (...rows) => ({ items: rows.map(([itemId, equipSlot]) => ({ kind: "stack", itemId, equipSlot })) });
const none = new Set();
const ids = (state, want = none, keep = none, skip) => pickGear(Object.assign({ catalog, progression: { level: 3 }, equipment: [] }, state), want, keep, skip).map((entry) => entry.itemId).sort();

test("leeg vak: het beste stuk uit de tas, per vak 1; hout, quest-items en te hoog level niet", () => {
  assert.deepEqual(ids({ inventory: bag(["hout", null], ["pet", HEAD], ["drakenhelm", HEAD], ["kroon", HEAD], ["helm", HEAD], ["bijl", HAND]) }), ["bijl", "helm"]);
});

test("bezet vak: alleen iets beters, niet hetzelfde of minder", () => {
  const equipment = [{ slotId: HEAD, itemId: "helm" }, { slotId: HAND, itemId: "bijl" }];
  assert.deepEqual(ids({ equipment, inventory: bag(["pet", HEAD], ["helm", HEAD], ["zwaard", HAND]) }), ["zwaard"]);
});

test("ruil: wat jij geeft gaat altijd aan, en blijft aan", () => {
  const equipment = [{ slotId: HAND, itemId: "zwaard" }];
  assert.deepEqual(ids({ equipment, inventory: bag(["bijl", HAND]) }, new Set(["bijl"])), ["bijl"]);
  assert.deepEqual(ids({ equipment: [{ slotId: HAND, itemId: "bijl" }], inventory: bag(["zwaard", HAND]) }, none, new Set(["bijl"])), []);
});

test("lukt aantrekken niet, dan even overslaan", () => {
  assert.deepEqual(ids({ inventory: bag(["helm", HEAD], ["pet", HEAD]) }, none, none, (itemId) => itemId === "helm"), ["pet"]);
});
