// Kevin 1-12: portret linksboven = je character met uitrusting in de rust-houding, alleen opnieuw bij inladen/omkleden.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("portret: eigen kloon uit de cache met uitrusting, Idle, 1 plaatje per verandering", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /if \(playerGearApplied !== before\) schedulePlayerPortrait\(\);/, "niets veranderd = geen nieuw portret (Kevin 21-12, laptop)");
  assert.match(runtime, /if \(current && current\.clone === clone && current\.sig === sig\) return current;/);
  assert.match(runtime, /if \(clone === player\.root\?\.userData\?\.gkModelClone\) schedulePlayerPortrait\(\);/);
  assert.match(runtime, /portraitTimer = window\.setTimeout\(capturePlayerPortrait, 400\);/);
  assert.match(runtime, /resolveClipNameForState\(player\.root, clips, "idle", built\.metadata\)/);
  assert.match(runtime, /if \(entry\.wear \|\| entry\.pointKey === WEAR_POINT\) \{\n {8}const worn = wearOnBody\(THREE, model, gltf\.scene, entry\.hides \|\| \[\], false\);/);
  assert.match(runtime, /renderer\.setRenderTarget\(previousTarget\);/);
  assert.match(runtime, /if \(child\.isSkinnedMesh\) child\.skeleton\?\.dispose\(\);/);
});

test("portret: game geeft het plaatje aan de HUD, anders de bibliotheek-thumbnail", () => {
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /onPlayerPortrait: function \(url\) \{/);
  assert.match(game, /playerPortrait: function \(\) \{ return gkPlayerPortrait; \},/);
  const hud = fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8");
  assert.equal((hud.match(/api\.playerPortrait\(\)\) \|\| api\.assetUrl\(d\.player\?\.modelAssetId, true\)/g) || []).length, 2);
});

test("portret teamgenoten/bots: zelfde tekening, 1 per uiterlijk+uitrusting, HUD-rij gebruikt het", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  // U2b: met een kant (graden) voor het maakvenster; 0 = dezelfde sleutel als vroeger.
  assert.match(runtime, /function lookPortrait\(assetId, entries, sig, angle = 0\) \{/);
  assert.match(runtime, /const key = String\(assetId\) \+ "\|" \+ String\(sig \|\| ""\) \+ \(turn \? "\|@" \+ turn : ""\);/);
  assert.match(runtime, /const built = buildPortraitModel\(player\.root\?\.userData\?\.gkModelAssetId, playerGear\.entries\);/);
  assert.match(runtime, /lookPortrait: lookPortrait,/);
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /onLookPortrait: function \(\) \{ if \(gkHud\) gkHud\.render\(\); \},/);
  assert.match(game, /url = state\.runtime\.lookPortrait\(entry\.modelAssetId \|\| base \|\| mate\.modelAssetId, entry\.gear\.entries, entry\.gear\.sig\);/);
  assert.match(game, /return asset\.thumbnailPath \+ \(version \? "\?v=" \+ version : ""\);/);
  const hud = fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8");
  assert.match(hud, /const url = mateFace\(mate\);/);
  assert.match(hud, /mates, faces, ui\.healTarget/);
});
