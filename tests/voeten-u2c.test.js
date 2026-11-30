// U2c (Kevin 30-11): voeten op hellingen. Elke voet op zijn eigen grondhoogte (heup zakt, knie buigt), alleen dichtbij.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");

test("U2c: na de animatie de benen op de grond, en voor de volgende animatie terug", () => {
  assert.match(runtime, /if \(record\.legs\?\.saved\) restoreLegs\(record\.legs\);\n {8}record\.mixer\.update\(animationDelta\);/);
  assert.match(runtime, /if \(record\.legs !== null && mode === "game"\) footIkFor\(record, animationDelta\);/);
  assert.match(runtime, /const base = num\(groundHeightAt\(null, center\.x, center\.z, center\.y\), center\.y\);/, "zelfde hoogtekaart als lopen");
  assert.match(runtime, /const FOOT_IK_STEP_M = 0\.35;/);
  assert.match(runtime, /const FOOT_IK_SKIP = new Set\(\["run", "roll", "death", "stunned"\]\);/);
});

test("U2c: alleen Mixamo-benen, hooguit 8 dichtbij, jezelf altijd; uit bij software-tekenen", () => {
  assert.match(runtime, /\{ up: find\(side \+ "UpLeg"\), low: find\(side \+ "Leg"\), foot: find\(side \+ "Foot"\) \}/);
  assert.match(runtime, /const FOOT_IK_MAX = 8;/);
  assert.match(runtime, /if \(record\.owner === player\.root\) \{ footIk\.picked\.add\(record\); continue; \}/);
  assert.match(runtime, /footIk\.range = rendererProfile\?\.software === true \? 0 : clamp\(Math\.round\(num\(value, 15\)\), 0, 30\);/);
  assert.match(runtime, /setFootIkRange: setFootIkRange,/);
});

test("U2c: Instellingen > Spelbeeld > Voeten op de grond (0-30 m, standaard 15)", () => {
  const hud = fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8");
  assert.match(hud, /feet: 15,/);
  assert.match(hud, /"data-foot-ik": ""/);
  assert.match(hud, /if \(typeof api\.setFootIk === "function"\) api\.setFootIk\(footIkValue\(\)\);/);
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /state\.runtime\.setFootIkRange\(gkHudFeet\)/);
});
