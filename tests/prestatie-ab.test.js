// Kevin 2-12: onder 60 draws en 70.000 tris (mobiel en laptop). Stap A: schaduw alleen dichtbij (Spelbeeld > Schaduw tot).
// Stap B: bomen en objecten per soort in 1 bundel voor alle vakken, tot "Bomen en objecten tot" (Spelbeeld).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
const hud = fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8");
const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");

test("A: schaduwgebied = Schaduw tot (nooit groter dan de wereld), 0 = geen schaduw", () => {
  assert.match(runtime, /enabled: false \}\)\n {8}: Object\.assign\(\{\}, shadowPolicy, \{ cameraSize: Math\.min\(Math\.max\(1, num\(shadowPolicy\.cameraSize, 70\)\), shadowRangeOverride\) \}\);/);
  assert.match(runtime, /if \(mode !== "game" \|\| shadowRangeOverride === null \|\| !shadowPolicy\) return shadowPolicy;/, "editor blijft zoals de wereld");
  assert.match(hud, /shadow: 20,/);
  assert.match(game, /state\.runtime\.setShadowRange\(gkHudShadow\);/);
});

test("B: 1 bundel per soort voor alle vakken, tot Bomen en objecten tot; de vak-bundels op een eigen laag", () => {
  assert.match(runtime, /group\.userData\.poolKey = batchKind \+ "\|" \+ String\(options\.poolKey \|\| group\.name\);\n {4}registerInstanceBatch\(group\);/);
  assert.equal((runtime.match(/poolKey: asset\.id,/g) || []).length, 2, "bomen (scatter) en vaste objecten (staticProp)");
  assert.match(runtime, /mesh\.layers\.set\(TREE_POOL_LAYER\);/);
  assert.match(runtime, /if \(d > treePool\.range\) continue;\n {10}const target = casts && d <= shadow \+ 4 \? list\.near : list\.far;/, "alleen dichtbij werpt schaduw");
  assert.match(runtime, /for \(const group of treePool\.batches\) for \(const child of group\.children\) if \(child\.isInstancedMesh\) child\.layers\.set\(0\);/, "0 = alles terug zoals vroeger");
  assert.match(runtime, /if \(mode === "game"\) updateTreePools\(time\);/);
  assert.match(runtime, /if \(!object\.layers\.test\(camera\.layers\)\) return;/, "meten telt wat de camera echt tekent");
  assert.match(hud, /trees: 60,/);
  assert.match(game, /state\.runtime\.setTreeRange\(gkHudTrees\);/);
});
