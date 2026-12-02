// U3b (Kevin 1-12): blokken, rollen en verdoofd zoals ESO, zonder extra balk (alleen een wachttijd op rollen).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PlayerMoves, moveRulesOf } from "../src/server/runtime/player-moves.js";
import { ActorRuntime } from "../src/server/runtime/actor-runtime.js";
import { CANONICAL_KINDS } from "../src/shared/authoring/kinds.js";

function movesAt(clock, combat = null) {
  return new PlayerMoves({ rules: () => combat, now: () => clock.t });
}

test("regels: standaard 60 % minder, halve snelheid, 3 m in 400 ms, 3 s wachttijd; editor-velden bestaan", () => {
  assert.deepEqual(moveRulesOf(null), { blockPct: 60, blockSpeedPct: 50, rollDistanceM: 3, rollMs: 400, rollCooldownMs: 3000 });
  assert.equal(moveRulesOf({ rollCooldownS: 99 }).rollCooldownMs, 30000);
  const combat = CANONICAL_KINDS.combat_settings.fields;
  assert.deepEqual([combat.blockPct.default, combat.blockSpeedPct.default, combat.rollDistanceM.default, combat.rollMs.default, combat.rollCooldownS.default], [60, 50, 3, 400, 3]);
  const actor = CANONICAL_KINDS.actor_archetype.fields;
  assert.deepEqual([actor.stunChancePct.default, actor.stunMs.default], [0, 1500]);
});

test("blokken: minder schade en langzamer; rollen: mis en snel, daarna wachttijd; verdoofd: stilstaan", () => {
  const clock = { t: 1000 };
  const moves = movesAt(clock);
  assert.deepEqual(moves.setBlock("p1", true), { on: true, speedPct: 50 });
  assert.equal(moves.guard("p1").damagePct, 40);
  assert.deepEqual(moves.movement("p1"), { speedFactor: 0.5 });
  assert.equal(moves.stun("p1", 1500), 0, "blokkend word je niet verdoofd");
  const roll = moves.startRoll("p1", 0, 2);
  assert.equal(roll.ok, true);
  assert.equal(roll.speed, 7.5);
  assert.deepEqual([roll.dx, roll.dz], [0, 1]);
  assert.equal(moves.guard("p1").rolling, true);
  assert.equal(moves.guard("p1").damagePct, 0);
  assert.equal(moves.guard("p1").blocking, false, "rollen stopt het blokken");
  assert.deepEqual(moves.movement("p1").roll, { x: 0, z: 1, speed: 7.5 });
  clock.t += 500;
  assert.equal(moves.movement("p1"), null);
  assert.equal(moves.startRoll("p1", 1, 0).reason, "cooldown");
  clock.t += 3000;
  assert.equal(moves.startRoll("p1", 1, 0).ok, true);
  clock.t += 500;
  assert.equal(moves.stun("p1", 1200), 1200);
  assert.deepEqual(moves.movement("p1"), { stunned: true });
  assert.equal(moves.startRoll("p1", 1, 0).reason, "stunned");
  assert.equal(moves.setBlock("p1", true), null, "verdoofd = niet blokken");
});

test("vijand op speler: rollend mis, blokkend minder kracht, anders kans op verdoven", () => {
  const clock = { t: 1000 };
  const moves = movesAt(clock);
  const seen = [];
  const self = { worldId: "w", host: { moves: () => moves }, levelOf: () => 1,
    bridge: { applyActorHit: (input) => { seen.push(input.attackPower); return { damage: input.attackPower, remainingHealth: 50, defeated: false }; } } };
  const actor = { id: "actor:a", def: { displayName: "Draak", attackPower: 100, stunChancePct: 100, stunMs: 900 }, strength: 1 };
  moves.startRoll("p1", 1, 0);
  assert.equal(ActorRuntime.prototype.hitPlayer.call(self, actor, "p1", {}, 100).dodged, true);
  assert.equal(seen.length, 0);
  clock.t += 5000;
  moves.setBlock("p1", true);
  const blocked = ActorRuntime.prototype.hitPlayer.call(self, actor, "p1", {}, 100);
  assert.equal(seen.pop(), 40);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.stunMs, undefined);
  moves.setBlock("p1", false);
  const stunned = ActorRuntime.prototype.hitPlayer.call(self, actor, "p1", {}, 100);
  assert.equal(seen.pop(), 100);
  assert.equal(stunned.stunMs, 900);
  const runtime = fs.readFileSync("src/server/runtime/actor-runtime.js", "utf8");
  assert.match(runtime, /if \(outcome\.dodged\) return \{ dg: 1 \};/);
});

test("server: berichten player:block/roll, looptik gebruikt rol/verdoofd/blok; game: Q, Spatie, knoppen", () => {
  const mmo = fs.readFileSync("src/server/mmo-service.js", "utf8");
  assert.match(mmo, /if \(message\.type === "player:block" \|\| message\.type === "player:roll"\) \{/);
  assert.match(mmo, /const moveRule = this\.playerMoves \? this\.playerMoves\.movement\(state\.player_id\) : null;/);
  assert.match(mmo, /const pathMode = !moveRule\?\.roll && !moveRule\?\.stunned && Boolean/);
  const builder = fs.readFileSync("src/server/authoring/world-builder.js", "utf8");
  assert.match(builder, /moves: moveRulesOf\(combat\) \}\],/);
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /if \(event\.code === "KeyQ"\) \{ event\.preventDefault\(\); if \(!event\.repeat\) setBlocking\(true\); return; \}/);
  assert.match(game, /if \(event\.code === "Space"\) \{ event\.preventDefault\(\); if \(!event\.repeat\) startRoll\(\); return; \}/);
  assert.match(game, /if \(rollActive\(\)\) return playerMoveState\.rollSpeed;/);
  assert.match(game, /if \(message\.e === "pmove"\) \{ handlePlayerMoveFx\(message\); return true; \}/);
  const hud = fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8");
  assert.match(hud, /"data-act": "block", title: "Blokken: vasthouden \(Q\)"/);
  assert.match(hud, /roll: function \(\) \{ if \(typeof api\.roll === "function"\) api\.roll\(\); \},/);
});

test("protocol: server laat player:block en player:roll toe (anders sloot hij de verbinding)", async () => {
  const { validateClientMessage } = await import("../apps/web/public/shared/protocol-v1.js");
  const check = (message) => validateClientMessage(JSON.stringify(message));
  assert.equal(check({ type: "player:block", payload: { on: true } }).ok, true);
  assert.equal(check({ type: "player:roll", payload: { dx: 0.6, dz: -0.8 } }).ok, true);
  assert.equal(check({ type: "player:roll", payload: { dx: 5, dz: 0 } }).ok, false);
  assert.equal(check({ type: "player:block", payload: {} }).ok, false);
});

test("U3b herstel (Kevin 2-12): altijd rollen (stil = naar voren) en blokken + lopen = benen lopen, bovenlijf blokt", () => {
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /dir = \{ x: Math\.sin\(facing\), z: Math\.cos\(facing\) \};/);
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /if \(normalizedState === "idle" \|\| record\.currentState === "roll"\) return record\.currentClipName;/);
  assert.match(runtime, /if \(lockedUntil === Infinity\) \{ updateBlockWalk\(root, record\); return record\.currentClipName; \}/);
  assert.match(runtime, /if \(stateKey === "block"\) updateBlockWalk\(root, record\);/);
  assert.match(runtime, /endBlockWalk\(record, fadeSeconds, false\);/);
});
