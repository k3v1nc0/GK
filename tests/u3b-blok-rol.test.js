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
  assert.deepEqual(moveRulesOf(null), { blockPct: 60, blockSpeedPct: 50, lastBlockMs: 400, lastBlockPct: 100, rollDistanceM: 3, rollMs: 400, rollCooldownMs: 3000 });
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
  clock.t += 500; // Kevin 21-12: langer dan 400 ms geleden gaan blokken = gewoon 60 % minder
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
  clock.t += 500;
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

// Kevin 21-12: een vijand haalt eerst uit (Moment van de klap); de klap, het blok en het blokgeluid vallen pas dan.
// Wie pas vlak voor de klap gaat blokken, houdt meer tegen.
test("blokken op het laatste moment: hoe later, hoe minder schade; editor-velden", () => {
  const clock = { t: 1000 };
  const moves = movesAt(clock);
  moves.setBlock("p1", true);
  clock.t += 100; // 100 van 400 ms: 60 + 40 * 0,75 = 90 % tegengehouden
  const guard = moves.guard("p1");
  assert.equal(guard.damagePct, 10);
  assert.equal(guard.lastMoment, 90);
  clock.t += 400;
  assert.equal(moves.guard("p1").damagePct, 40);
  assert.equal(moves.guard("p1").lastMoment, 0);
  assert.equal(movesAt(clock, { lastBlockMs: 0 }).guard("p1").damagePct, 100, "niet blokkend");
  const combat = CANONICAL_KINDS.combat_settings.fields;
  assert.deepEqual([combat.lastBlockMs.default, combat.lastBlockPct.default], [400, 100]);
});

test("vijand haalt uit: eerst swing, de klap pas na Moment van de klap (met sw), weg = mis", () => {
  const clock = { t: 1000 };
  const moves = movesAt(clock);
  const events = [];
  const hits = [];
  const self = Object.create(ActorRuntime.prototype);
  Object.assign(self, { worldId: "w", host: { moves: () => moves }, levelOf: () => 1, emitEvent: (event) => events.push(event),
    eligibleTarget: () => true, retarget: () => true,
    bridge: { applyActorHit: (input) => { hits.push(input.attackPower); return { damage: input.attackPower, remainingHealth: 50, defeated: false }; } } });
  const actor = { id: "actor:a:1", x: 0, z: 0, rev: 0, contributors: new Set(), def: { displayName: "Bijl", attackPower: 100, radiusMm: 500 }, strength: 1 };
  const ability = { abilityId: "bijl", rangeMm: 2000, cooldownMs: 1500, releaseMs: 300 };
  const player = { id: "p1", x: 1, z: 0 };
  self.attackPlayer(actor, player, ability, 5000, [player]);
  assert.deepEqual(events.shift(), { e: "swing", id: "actor:a:1", target: "p1", ms: 300, ab: "bijl" });
  assert.equal(hits.length, 0, "nog geen schade tijdens het uithalen");
  assert.equal(actor.pendingHit.atMs, 5300);
  moves.setBlock("p1", true); // net op tijd
  self.landPendingHit(actor, ability, new Map([["p1", player]]), [player]);
  const hit = events.shift();
  assert.equal(hit.e, "attack");
  assert.equal(hit.sw, 1);
  assert.equal(hit.bl, 1);
  assert.equal(hit.pb, 100);
  assert.equal(hits.pop(), 0);
  // Uit bereik gestapt tijdens het uithalen = mis.
  self.attackPlayer(actor, player, ability, 9000, [player]);
  events.length = 0;
  self.landPendingHit(actor, ability, new Map([["p1", { id: "p1", x: 9, z: 0 }]]), []);
  assert.equal(events.length, 0);
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /if \(message\.e === "swing"\) \{/);
  assert.match(game, /animateFrom: message\.sw === 1 \? false : undefined/);
  // Kevin 21-12: na een ander tabblad geeft een klik in de wereld het toetsenbord terug aan de game.
  assert.match(game, /if \(active && active !== document\.body && isEditableTarget\(active\)\) active\.blur\(\);/);
});
