// Kevin 1-12 (mobiel): weglopen tijdens gevecht, lopen + aanvallen tegelijk, tas niet tussen de aanvallen.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("mobiel: aanvalsknoppen werken bij aanraken (ook met tweede vinger), klik daarna telt niet dubbel", () => {
  const hud = fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8");
  assert.match(hud, /function onPointerDown\(event\) \{\n\s+if \(pressAction\(event\)\) return;/);
  assert.match(hud, /if \(!event\.pointerType \|\| event\.pointerType === "mouse"\) return false;/);
  assert.match(hud, /event\.target\.closest\("\.gkActions \[data-act\]"\)/);
  assert.match(hud, /if \(ui\.pressedAct\?\.el === el && performance\.now\(\) - ui\.pressedAct\.at < 5000\) \{ ui\.pressedAct = null; return; \}/);
});

test("mobiel: tikken op de vijand waar je al tegen vecht = weglopen", () => {
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /const fightingPicked = event\.pointerType === "touch" && Boolean\(pickedNode03Target\?\.instanceId\) && String\(pickedNode03Target\.instanceId\) === String\(state\.node03\.autoAttack\.targetId \|\| ""\);/);
  assert.match(game, /if \(pickedNode03Target\?\.instanceId && pickedNode03Target\?\.action && !fightingPicked\) \{/);
});

test("mobiel: tas bovenaan de knoppenkolom, niet tussen de aanvallen", () => {
  const css = fs.readFileSync("apps/web/public/game/hud/gk-hud.css", "utf8");
  // U3b: tas bovenaan; schild en rol in een kolom links van Doen en Aanval.
  assert.match(css, /grid-template-areas: "\. bag" "\. s3" "\. s2" "rol do" "blk atk";/);
  assert.match(css, /\[data-actionbag="1"\] \.gkActions \{ grid-template-areas: "\. \. bag" "rol s3 s2" "do blk atk"; \}/);
});
