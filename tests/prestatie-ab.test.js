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
  assert.match(runtime, /if \(d > range\) continue;\n {10}const target = casts && d <= shadow \+ 4 \? list\.near : list\.far;/, "alleen dichtbij werpt schaduw");
  assert.match(runtime, /for \(const group of treePool\.batches\) for \(const child of group\.children\) if \(child\.isInstancedMesh\) child\.layers\.set\(0\);/, "0 = alles terug zoals vroeger");
  assert.match(runtime, /if \(mode === "game"\) \{ updateTreePools\(time\); updateFarCull\(time\); \}/);
  assert.match(runtime, /if \(!object\.layers\.test\(camera\.layers\)\) return;/, "meten telt wat de camera echt tekent");
  assert.match(hud, /trees: 60,/);
  assert.match(game, /state\.runtime\.setTreeRange\(gkHudTrees\);/);
});

test("C: verder dan Objecten laden tot is alles weg (ook namen); schuiven 0-500 en Schaduw tot vanaf 0", async () => {
  assert.match(runtime, /farCull\.base = Number\.isFinite\(objectDistance\) \? Math\.max\(1, objectDistance\) : 0;/);
  assert.match(runtime, /if \(mode === "game"\) \{ updateTreePools\(time\); updateFarCull\(time\); \}/);
  assert.match(runtime, /get: function \(\) \{ return false; \},\n {8}set: function \(value\) \{ data\.gkFarWant = value; \}/, "eigen .visible: wat de rest erin zet komt terug");
  assert.match(runtime, /if \(node\.parent\?\.userData\?\.poolKey\) \{ pooled = true; return; \}/, "wortels met bomen-bundels blijven staan");
  assert.match(runtime, /root\.visible === false \|\| root\.userData\?\.gkFarCulled === true\) continue;/, "geen naam van een NPC of vijand ver weg");
  assert.match(runtime, /record\.root\.userData\?\.gkFarCulled === true\) continue;/, "geen naam van een speler ver weg");
  assert.match(runtime, /if \(d > range\) continue;/, "bomen ook tot die grens");
  const { CANONICAL_KINDS } = await import("../src/shared/authoring/kinds.js");
  const camera = CANONICAL_KINDS.project_settings.fields;
  assert.deepEqual(camera.cameraTpViewDistance.ui.range, [0, 500]);
  assert.deepEqual(camera.cameraTpObjectDistance.ui.range, [0, 500]);
  assert.equal(CANONICAL_KINDS.world_settings.fields.shadowDistance.min, 0);
  const { baseRuntimeWorld } = await import("../src/server/authoring/world-builder.js");
  const off = baseRuntimeWorld({ worldSettings: { shadowDistance: 0 } });
  assert.equal(off.world.performance.game.shadow.enabled, false, "Schaduw tot 0 = geen schaduw");
});

test("D: anderen een schaduwvlekje (1 draw), wapens van anderen per soort samen, verre landvakken per blok", () => {
  assert.match(runtime, /mesh\.name = "gk-vlekjes";/);
  assert.match(runtime, /const cast = !far && !blobsActive\(\);/, "met vlekjes geen echte schaduw voor andere spelers");
  assert.match(runtime, /scene\.onBeforeRender = function \(\) \{ updateCharacterPools\(\); \};/, "vlak voor het tekenen op hun plek");
  assert.match(runtime, /source\.layers\.set\(TREE_POOL_LAYER\);/, "het wapen zelf tekent de camera niet");
  assert.match(runtime, /terrainLayer\.setViewDistance\(camViewDistance\);/);
  assert.match(hud, /"data-act": "blobs", "data-id": "on" \}, \["Vlekje"\]/);
  assert.match(game, /state\.runtime\.setBlobShadows\(gkHudBlobs\);/);
  const terrain = fs.readFileSync("apps/web/public/shared/terrain-render.js", "utf8");
  assert.match(terrain, /return mode === "game" && !bakeAll && record\.lod === 1 && !paint\.chunks\.has\(record\.key\)/, "alleen verre vakken zonder verf");
  assert.match(terrain, /block = \{ key: "blok:" \+ key,/, "een blok heet nooit als een vak");
  assert.match(terrain, /if \(built >= 1\) \{/, "hooguit 1 blok per frame");
});

test("E: rijtje rechtsboven: CPU mob op elk apparaat, de accu en de echte tijd bij volledig scherm", () => {
  assert.match(hud, /const connMob = connectionMetric\("CPU mob"\);/);
  assert.match(hud, /\(id === "healthGpu" && !gpuMeasurable && mobMeasurable\) \|\| \(id === "healthMob" && !mobMeasurable\)/);
  assert.match(hud, /navigator\.getBattery\(\)\.then\(/);
  assert.match(hud, /\(id === "healthClock" && !fullScreenNow\(\)\)/);
  assert.match(game, /deviceCpuPercent: gpuLoad \? gpuLoad\.cpuPercent : null,/);
  assert.match(runtime, /const inFrame = cpuMs === null \|\| frameMs === null \? null : Math\.max\(0, Math\.min\(100, cpuMs \/ frameMs \* 100\)\);/);
  assert.match(runtime, /const cpuPercent = busy\.percent === null \? inFrame : Math\.max\(inFrame \|\| 0, busy\.percent\);/, "lange beelden buiten het tekenen tellen mee");
  for (const part of ["animaties", "speler", "vakken", "grond", "tekenen"]) assert.match(runtime, new RegExp('noteCpuPart\\("' + part + '", '));
  for (const part of ["lopen", "wezens", "hud", "namen"]) assert.match(game, new RegExp('note\\("' + part + '", '));
});

test("F: Bomen en objecten tot (Spelbeeld) gaat voor de editor, ook verder: dan laadt de game meer vakken", () => {
  assert.match(runtime, /return objectRangeOverride \|\| farCull\.base;/);
  assert.match(runtime, /policy\.gameViewRadiusChunks = radius;\n {6}policy\.maxLoadedChunks = Math\.max\(81, \(2 \* radius \+ 3\) \*\* 2\);/);
  assert.match(runtime, /policy\.gameViewRadiusChunks = policy\.gkOwn\.radius;/, "0 = weer precies de editor");
  assert.match(hud, /h\("input", \{ type: "range", min: 0, max: 500, step: 10, value, "data-tree-range": ""/);
  assert.match(hud, /objects: 0,/);
});

test("G: knoppen schakelen meteen om, Mist en zicht tot gaat voor de editor, uitleg achter i, Spelbeeld Laag/Midden/Hoog/Eigen", () => {
  assert.match(hud, /store\.merge, store\.blobs, store\.autoLoot, store\.quality, ui\.tipOpen,/, "het blad tekent opnieuw na een klik op Aan/Uit of Vlekje/Echt");
  assert.match(runtime, /camViewDistance = camViewBase > 0 \? \(viewRangeOverride \|\| camViewBase\) : 0;/);
  assert.match(runtime, /setViewRange: setViewRange,/);
  assert.match(game, /state\.runtime\.setViewRange\(gkHudView\);/);
  assert.match(hud, /"data-view-range": ""/);
  assert.match(hud, /class: "gkInfo" \+ \(open \? " gkOn" : ""\), title: note,/);
  assert.doesNotMatch(hud.slice(hud.indexOf("function sheetSettings()"), hud.indexOf("function botRows()")), /h\("small"/, "geen losse uitleg-tekst meer in Instellingen");
  assert.match(hud, /const customRows = quality !== "custom" \? \[\] : \[/, "schuifjes alleen bij Eigen");
  assert.match(hud, /if \(QUALITY\[store\.quality\]\) Object\.assign\(store, QUALITY\[store\.quality\]\);/);
  assert.match(hud, /min: \{ pixels: 0\.7, lamps: 1, [^\n]*objects: 20, download: 30, view: 60,/, "Laagst (Kevin 21-12, oude laptop)");
  assert.match(hud, /QUALITY_STEPS = \[\["min", "Laagst"\], \["low", "Laag"\]/);
});

test("H: verre spelers als plaatje van zichzelf (8 kanten, 1 tekenbeurt); Project > Spelers volledig, Spelbeeld gaat voor", async () => {
  const { CAMERA_FIELDS } = await import("../src/shared/authoring/kinds/camera.js");
  assert.equal(CAMERA_FIELDS.cameraFullPlayers.default, 6);
  const builder = fs.readFileSync("src/server/authoring/world-builder.js", "utf8");
  assert.match(builder, /fullPlayers: Math\.max\(0, Math\.round\(n\("cameraFullPlayers"\) \|\| 0\)\),/);
  assert.match(builder, /touch: cameraConfig\.touch, fullPlayers: cameraConfig\.fullPlayers \}/);
  assert.match(runtime, /return mode === "game" \? \(impostors\.override \?\? impostors\.base\) : 0;/);
  assert.match(runtime, /const look = index >= limit \? impostorLook\(item\.record\) : null;/, "alleen wie verder staat dan de N dichtstbijzijnde");
  assert.match(runtime, /vMapUv = gkCell\.xy \+ uv \* gkCell\.zw;/, "elk plaatje zijn eigen vakje in 1 groot plaatje");
  assert.match(runtime, /if \(root\?\.userData\?\.gkImpostor === true\) continue;/, "een plaatje beweegt niet");
  assert.match(runtime, /if \(clone\.userData\?\.gkImpostor === true\) \{ clone\.userData\.gkMergeLater = true; continue; \}/);
  assert.match(runtime, /setFullPlayers: setFullPlayers,/);
  assert.match(runtime, /root\.userData\.gkModelAssetId = modelAssetId;\n {6}loadModelInto\(root, modelAssetId, worldData,/, "andere spelers weten hun model (anders nooit een plaatje)");
  assert.match(game, /state\.runtime\.setFullPlayers\(gkHudFull\);/);
  assert.match(hud, /"data-full-players": ""/);
  assert.match(hud, /fullPlayers: 4 \}/, "Midden = 4 spelers helemaal");
});
