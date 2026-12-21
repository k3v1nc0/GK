// Kevin 21-12: de game was op de laptop niet speelbaar. Een opname van de processor wees drie plekken aan die elk beeld
// werk deden dat niets veranderde: de vakken, de lijst met doelen en de netwerk-instellingen.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
function piece(source, from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return source.slice(start, end);
}

test("vakken: tijdens de 750 ms wachten is er geen werk, daarna wel", () => {
  const source = piece(runtime, "function hasPendingObjectResidencyWork(", "function cloneResidencySummary(");
  const records = new Map([["boom", { pendingUnload: true, holdUntilAt: 1750 }], ["huis", { pendingUnload: false, holdUntilAt: 0 }]]);
  const pending = new Function("objectResidencyState", "performance", source + "; return hasPendingObjectResidencyWork;")({ recordsById: records }, { now: () => 1000 });
  assert.equal(pending(), false);
  assert.equal(pending(1749), false);
  assert.equal(pending(1750), true);
  records.get("boom").pendingUnload = false;
  assert.equal(pending(9999), false);
  assert.match(runtime, /for \(const record of objectRecords\.values\(\)\) \{\n {6}if \(record\.pendingUnload !== true \|\| now < \(Number\(record\.holdUntilAt \|\| 0\) \|\| 0\)\) continue;/,
    "een object van een opgeruimd vak blijft niet eeuwig wachten");
});

test("doelen: alleen afstand of plek van een wezen anders = gegevens bijwerken, niet het hele model nalopen", () => {
  const source = piece(runtime, "function sameRuntimeTargetValue(", "function setRuntimeTargets(");
  const make = (mode, now) => new Function("mode", "num", "performance", source + "; return keepRuntimeTargetRoot;")(mode,
    (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback, { now: () => now });
  const target = { instanceId: "actor:1", healthCurrent: 5, distance: 3, x: 1, y: 0, z: 1, actorTarget: true, actorClips: { idle: "Idle", walk: "Walk" }, selected: false };
  const root = { userData: { runtimeTargetFullAt: 4500, runtimeTargetPayload: { ...target } } };
  const next = { ...target, x: 2, distance: 4, actorClips: { idle: "Idle", walk: "Walk" } };
  const keep = make("game", 5000);
  assert.equal(keep(root, next), true);
  assert.equal(root.userData.runtimeTargetPayload.x, 2);
  assert.equal(root.userData.runtimeTargetPayload.distance, 4);
  assert.equal(keep(root, { ...next, healthCurrent: 4 }), false, "geraakt");
  assert.equal(keep(root, { ...next, selected: true }), false, "aangeklikt");
  assert.equal(keep(root, { ...next, actorClips: { idle: "Rust", walk: "Walk" } }), false, "andere animatie");
  assert.equal(keep(root, { ...next, shield: true }), false, "veld erbij");
  const { healthCurrent, ...less } = next;
  assert.equal(keep(root, less), false, "veld weg");
  assert.equal(make("game", 5600)(root, next), false, "eens per seconde alles");
  assert.equal(make("editor", 5000)(root, next), false, "editor altijd alles");
});

test("doelen: 1 klok van 250 ms, en de HUD gebruikt dezelfde lijst", () => {
  const source = piece(game, "let gameplayRangesAt", "// Werkbank Fase 10: een NPC zegt soms");
  assert.match(source, /if \(now - gameplayRangesAt >= 250\) \{/);
  assert.match(piece(game, "function syncRuntimeTargets()", "function collectRuntimeTargets()"), /gkHudCache\.targets = list;/);
});

test("netwerk-instellingen: 1x uitrekenen per wereld of voorbeeld", () => {
  const source = piece(game, "let mmoNetworkSettingsCache", "function readMmoNetworkSettings(");
  let count = 0;
  const state = { gameWorld: { mmo: { network: { a: 1 } } }, networkPreview: null };
  const read = new Function("state", "readMmoNetworkSettings", source + "; return mmoNetworkSettings;")(state, (from) => { count += 1; return { from }; });
  assert.equal(read(), read());
  assert.equal(count, 1);
  state.networkPreview = { b: 2 };
  assert.equal(read().from, state.networkPreview);
  assert.equal(count, 2);
});
