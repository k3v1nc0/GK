// Kostuum K1 (Kevin 11-12): vak Outfit. Een outfit is alleen uiterlijk (zoals ESO): het harnas op borst, handen,
// benen en voeten blijft gedragen en telt mee, maar je ziet het niet. Het vak Hoofd blijft zichtbaar (kap, muts),
// tenzij "Verbergt ook het vak Hoofd" aan staat. Welke lijfstukken weg moeten zegt de outfit zelf (handen mogen blijven).
import test from "node:test";
import assert from "node:assert/strict";
import { CANONICAL_KINDS } from "../src/shared/authoring/kinds.js";
import { equipmentSlotsFrom } from "../src/shared/authoring/kinds/balance.js";
import { runtimeItemFromCanonical } from "../src/server/authoring/runtime-overlay.js";
import { HEADWEAR_OFF, WEAR_POINT, attachPointForItem, gearFromItems, outfitCoveredSlots } from "../apps/web/public/shared/equipment-attach.js";

const items = {
  "item.bakker": { equipmentSlotRef: "equipment_slot.outfit", bodyModelAssetId: "asset.bakker", bodyHides: ["borst", "benen", "voeten"] },
  "item.borst": { equipmentSlotRef: "equipment_slot.chest", bodyModelAssetId: "asset.ijzer_borst", bodyHides: ["borst", "handen"] },
  "item.handen": { equipmentSlotRef: "equipment_slot.hands", bodyModelAssetId: "asset.ijzer_handen", bodyHides: ["handen"] },
  "item.muts": { equipmentSlotRef: "equipment_slot.head", bodyModelAssetId: "asset.muts", bodyHides: ["haar"] },
  "item.zwaard": { equipmentSlotRef: "equipment_slot.main_hand", worldModelAssetId: "asset.zwaard" },
  "item.kap_outfit": { equipmentSlotRef: "equipment_slot.outfit", bodyModelAssetId: "asset.monnik", outfitHidesHead: true },
  "item.leeg_outfit": { equipmentSlotRef: "equipment_slot.outfit" }
};
const ids = (rows) => rows.map((row) => row.itemId).sort();

test("K1: vak Outfit bestaat, staat standaard aan en de naam is aan te passen", () => {
  const slots = equipmentSlotsFrom(null);
  assert.ok(slots.some((slot) => slot.id === "equipment_slot.outfit" && slot.displayName === "Outfit"));
  assert.equal(equipmentSlotsFrom({ name_outfit: "Costume" }).find((slot) => slot.id === "equipment_slot.outfit").displayName, "Costume");
  assert.equal(equipmentSlotsFrom({ on_outfit: false }).some((slot) => slot.id === "equipment_slot.outfit"), false);
  assert.equal(attachPointForItem({ equipSlot: "equipment_slot.outfit" }), WEAR_POINT, "outfit buigt mee met het lijf");
});

test("K1: outfit verbergt het harnas op borst/handen/benen/voeten, niet de muts en niet het wapen", () => {
  const rows = gearFromItems(["item.borst", "item.handen", "item.muts", "item.zwaard", "item.bakker"], items);
  assert.deepEqual(ids(rows), ["item.bakker", "item.muts", "item.zwaard"]);
  const outfit = rows.find((row) => row.itemId === "item.bakker");
  assert.deepEqual(outfit.hides, ["borst", "benen", "voeten"], "handen van het lijf blijven (outfit verbergt ze niet)");
  // Zonder outfit: alles weer zichtbaar.
  assert.deepEqual(ids(gearFromItems(["item.borst", "item.handen", "item.muts"], items)), ["item.borst", "item.handen", "item.muts"]);
});

test("K1b: outfit met kap verbergt het vak Hoofd; outfit zonder model verbergt niets", () => {
  assert.deepEqual(ids(gearFromItems(["item.muts", "item.borst", "item.kap_outfit"], items)), ["item.kap_outfit"]);
  assert.deepEqual([...outfitCoveredSlots(["item.leeg_outfit"], items)], []);
  assert.deepEqual(ids(gearFromItems(["item.borst", "item.leeg_outfit"], items)), ["item.borst"]);
});

test("K1b: veld Heeft een kap gaat mee naar de game (alleen als het aan staat)", () => {
  const fields = CANONICAL_KINDS.item_definition.fields;
  assert.equal(fields.outfitHidesHead.type, "boolean");
  assert.deepEqual(fields.outfitHidesHead.ui.when, { key: "equipSlot", is: ["equipment_slot.outfit"] });
  const base = { itemId: "item.x", displayName: "X", equipSlot: "equipment_slot.outfit", bodyModelAssetId: "asset.x" };
  assert.equal(runtimeItemFromCanonical(Object.assign({ outfitHidesHead: true }, base)).outfitHidesHead, true);
  assert.equal("outfitHidesHead" in runtimeItemFromCanonical(Object.assign({ outfitHidesHead: false }, base)), false);
  assert.equal("outfitHidesHead" in runtimeItemFromCanonical(base, { outfitHidesHead: true }), false, "oude waarde blijft niet hangen");
});

test("K1b: kap op = haar weg; Hoofddeksel tonen uit = kap-object weg, haar terug, geen helm of muts", () => {
  const on = gearFromItems(["item.muts", "item.kap_outfit"], items).find((row) => row.itemId === "item.kap_outfit");
  assert.ok(on.hides.includes("haar"), "kap op verbergt het haar");
  assert.equal(on.hideMeshes, undefined);
  const off = gearFromItems(["item.muts", "item.kap_outfit", HEADWEAR_OFF], items);
  assert.deepEqual(ids(off), ["item.kap_outfit"], "muts blijft weg");
  const row = off[0];
  assert.deepEqual(row.hideMeshes, ["kap", "hood"]);
  assert.equal(row.hides.includes("haar"), false, "haar is terug");
  // Zonder outfit: Hoofddeksel tonen uit laat alleen de helm/muts weg; harnas en wapen blijven.
  assert.deepEqual(ids(gearFromItems(["item.muts", "item.borst", "item.zwaard", HEADWEAR_OFF], items)), ["item.borst", "item.zwaard"]);
  // Outfit zonder kap (bakker): muts blijft bij Hoofddeksel tonen aan.
  assert.deepEqual(ids(gearFromItems(["item.muts", "item.bakker"], items)), ["item.bakker", "item.muts"]);
});
