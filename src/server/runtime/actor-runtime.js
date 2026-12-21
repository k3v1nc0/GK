// Fase 05 (F5-E1-T03 + F5-E2-T02/T03/T05): vijanden en grondstoffen uit de actieve build, server-authoritative.
// - AI op 10 Hz: stil / patrouille / aanvallen / terug naar huis / dood. Slaapt als er geen speler in de buurt is.
// - Beweging via dezelfde botsingsfunctie als spelers (resolveMovement); routes via navigation.js met een budget.
// - Spelersaanval en verzamelen: plan (puur) -> node03 schrijft in één transactie -> pas daarna in het geheugen.
// - Naar de game: actor:snapshot (alleen wat in de buurt is en veranderde) en actor:event.
// - Quest Builder stap 5: vijanden die een quest laat verschijnen (groepen voor speler, groep of iedereen). Eén servercheck
//   (canSeeGroup) in snapshots, gebeurtenissen, AI en aanvallen: wie ze niet mag zien, kan ze ook niet raken en wordt niet aangevallen.
//   Ze komen niet terug na de dood en worden nooit gekopieerd. De quest-motor (node04) zegt wie ze nog nodig heeft (questKeeper).
// - Quest Builder stap 8: begeleiden. Een NPC gaat mee (volgt of loopt zelf en wacht) als quest-groep met één vriendelijke "actor"
//   (escort). Vijanden vallen hem aan, spelers niet. Aangekomen of dood: de quest-motor hoort het (questEscortArrived / questEscortDown).
import { pointInArea } from "../../../apps/web/public/shared/quest-graph.js";
import { computeDamage, lootSeed, rollLoot, withinRangeMm } from "../../../apps/web/public/shared/combat-math.js";
import { metersToMm, resolveMembership } from "../../../apps/web/public/shared/spatial.js";
import { groundHeightAt, resolveMovement } from "../../../apps/web/public/shared/movement-kernel.js";
import { computeHeal, regenStep } from "../../../apps/web/public/shared/effect-math.js";
import { createNavigator } from "./navigation.js";
import { playerAbilityFromSection } from "../authoring/actor-compiler.js";
import { lineOfSightBlocked } from "./line-of-sight.js";
import { scaledRespawnMs } from "./player-effects.js";
import { buildRoadGraph, nearestRoadPoints } from "../../../apps/web/public/shared/road-network.js";
import { setNpcLivePositions } from "./npc-live-positions.js";

export const ACTOR_INSTANCE_PREFIX = "actor:";
export const RESOURCE_INSTANCE_PREFIX = "res:";
const AI_STEP_MS = 100;
const SNAPSHOT_MS = 100;
// 100 spelers (Kevin 20-11): alleen wat veranderde gaat elke 100 ms mee; alles opnieuw (vangnet) eens per 10 s
// in plaats van elke 2 s. Stilstaande grondstoffen gingen zo 5x vaker over de lijn dan nodig.
const FULL_SNAPSHOT_MS = 10000;
const AOI_M = 64;
const WAKE_M = 80;
const PATH_QUERIES_PER_STEP = 4;
const PATH_MAX_EXPANDED = 4000;
const PATH_CHECKS_PER_STEP = 24000;
const PATH_CHECKS_PER_QUERY = 12000;
const REPATH_INTERVAL_MS = 600;
const PATH_RETRY_MS = 1000;
const REPATH_DISTANCE_M = 1.5;
const PATH_FAILS_BEFORE_RETURN = 3;
const WALL_GIVE_UP_MS = 3000; // Kevin 24-11: zo lang zoekt een vijand een weg om de muur heen naar zijn doelwit
const PATROL_PAUSE_MS = 2000;
// Werkbank Fase 10 (Kevin 15-11): rondwandelen, wilde dieren (rennen weg) en NPC's die rondlopen.
const WANDER_PAUSE_MIN_MS = 2500;
const WANDER_PAUSE_MAX_MS = 7000;
const WANDER_GIVE_UP_MS = 30000;  // niet aangekomen (vast): even wachten en een andere plek kiezen
const FLEE_SPEED = 1.6;           // een wild dier rent harder weg dan hij loopt
const FLEE_MS = 5000;             // zo lang blijft hij bang voor wie hem sloeg
const FLEE_REPICK_MS = 1500;
const WALKER_PREFIX = "npcw:";
const LAND_M_PER_STEP = 1.5; // zo snel landt een vliegende vijand als hij gaat vechten (15 m/s)
const NPC_TALK_MS = 5000; // zo lang blijft een NPC staan na de laatste "ik praat met je" van de client
const NPC_TALK_RANGE_M = 40; // wie verder weg is (bijv. nog op weg naar hem), laat hem niet wachten
// Werkbank Fase 10 (plan 10a): hooguit zoveel lopende NPC's per vak van 64 m; de rest blijft staan (dan blijft de server licht).
const WALKER_CELL_M = 64;
const MAX_WALKERS_PER_CELL = 16;
const HOME_REACHED_M = 0.6;
const PLAYER_RADIUS_MM = 500;
const RANGE_SLACK_MM = 300;
// Kevin 10-11: een aanval die iedereen binnen bereik raakt, raakt er hooguit zoveel extra (licht voor de server).
const SPLASH_MAX = 8;
// Kevin 10-11: vechtende vijanden houden zoveel ruimte tussen hun botsrand, en schuiven per stap hooguit zoveel opzij.
const SEPARATION_GAP_M = 0.25;
const SEPARATION_STEP_M = 0.12;

// Vaste richting voor twee vijanden die precies op elkaar staan (altijd dezelfde, geen toeval).
function hashText(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  // Kevin 16-11: goed door elkaar husselen. Bijna dezelfde namen (boer_1, boer_2) gaven bijna dezelfde toevalsgetallen,
  // waardoor alle NPC's tegelijk liepen en stonden.
  hash ^= hash >>> 16; hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13; hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return hash >>> 0;
}
// Werkbank Fase 10: elke vijand of NPC heeft zijn eigen reeks "toevalsgetallen" (vast per plek: herhaalbaar in tests).
function nextRandom(entry) {
  // Een vijand zonder eigen reeks krijgt er een uit zijn plek (anders liepen alle vijanden precies gelijk op).
  if (entry.seed === undefined || entry.seed === null) entry.seed = hashText(String(entry.spawnKey || entry.id || ""));
  let x = (entry.seed >>> 0) || 0x9e3779b9;
  x ^= x << 13; x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5; x >>>= 0;
  entry.seed = x;
  return x / 4294967296;
}
const ATTACK_ANIM_MS = 600;
const REGEN_STEP_MS = 1000;
const HEAL_BELOW = 0.75; // een vijand-healer geneest pas onder 75 % levens
const QUEST_PREFIX = "qs.";
const QUEST_CORPSE_MS = 5000; // een verslagen quest-vijand blijft nog even liggen en is dan weg
const QUEST_KEEP_MS = 2000;
const QUEST_LOGOUT_GRACE_MS = 60000; // "Weg na uitloggen": even opnieuw verbinden houdt ze
// Stap 8: begeleiden.
const ESCORT_FOLLOW_M = 2.5;      // zo dichtbij blijft hij achter je staan
const ESCORT_RUN_M = 5;           // verder achter: hij rent (zo snel als jij sprint)
const ESCORT_LOST_M = 40;         // nog verder weg: hij komt naast je staan (laatste redmiddel)
const ESCORT_STUCK_MS = 3000;     // zo lang geen stap vooruit: naast je zetten
const ESCORT_WAIT_M = 12;         // Loopt zelf: is niemand zo dichtbij, dan wacht hij
const ESCORT_LEAVE_MS = 4000;     // klaar: hij blijft nog even staan en is dan weg
const ESCORT_REGEN_AFTER_MS = 8000; // niet geraakt: hij krijgt langzaam levens terug
const ESCORT_REGEN_PART = 0.02;   // per seconde 2 % van zijn levens
const ESCORT_PERSIST_MS = 10000;
// Loopt zelf: één hele route naar het gebied zoeken (ruimer dan een vijand per stap), en zonder route even later opnieuw.
const ESCORT_ROUTE_EXPANDED = 16000; const ESCORT_ROUTE_CHECKS = 60000; const ESCORT_ROUTE_RETRY_MS = 3000;  // zijn plek gaat zo vaak naar de database (herstart)
const ESCORT_RADIUS_MM = 500;     // zelfde maat als de meeste vijanden: dezelfde routekaart
const ESCORT_FIGHT_M = 10;        // Vecht mee: vijanden zo dicht bij hem of bij jullie
const ESCORT_HIT_MS = 1200;       // Vecht mee: een klap per 1,2 s
const ESCORT_REACH_M = 2.2;       // Vecht mee: zo dichtbij moet hij staan

const mm = (meters) => Math.round(Number(meters) * 1000);
const meters = (millimeters) => Number(millimeters) / 1000;
const r2 = (value) => Math.round(Number(value) * 100) / 100;
// Kevin 10-11: draaiing van een plek (graden in de kaart) als hoek voor het model (radialen).
const homeAngle = (degrees) => (Number(degrees) || 0) * Math.PI / 180;

function httpError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

export function isActorInstanceId(id) {
  return String(id || "").startsWith(ACTOR_INSTANCE_PREFIX);
}

export function isResourceInstanceId(id) {
  return String(id || "").startsWith(RESOURCE_INSTANCE_PREFIX);
}

// host: { db, canonicalBuild(), worldContext(), spatial(), playerStates(worldId), isOnline(pid, wid), isDefeated(pid),
//         connections(worldId) -> [{ id, player: { id }, ws }], send(connection, payload), partyOf(playerId)? }
// U3b: wat de speler deed tegen de klap (voor het getal en de animatie in de game).
function moveMarks(outcome) {
  if (!outcome) return null;
  if (outcome.dodged) return { dg: 1 };
  const marks = {};
  if (outcome.blocked) marks.bl = 1;
  if (outcome.lastMoment) marks.pb = outcome.lastMoment; // % geblokt, als je pas vlak voor de klap ging blokken
  if (outcome.stunMs) marks.st = outcome.stunMs;
  return marks;
}

export class ActorRuntime {
  constructor(host) {
    this.host = host;
    this.bridge = null;
    this.buildId = null;
    this.section = null;
    this.worldId = null;
    this.worldContextRef = null;
    this.navigationRevision = null;
    this.actors = new Map(); // instance-id zonder occurrence (spawnKey) -> actor
    this.resources = new Map();
    this.walkers = new Map(); // Werkbank Fase 10: NPC's die rondlopen ("npcw:<npcId>")
    this.roadGraph = null;
    this.navigators = new Map();
    this.pending = new Map();
    this.playerAttackAtMs = new Map();
    this.sentByConnection = new Map();
    this.accumulatorMs = 0;
    this.lastSnapshotAtMs = 0;
    this.lastStepAtMs = 0;
    this.regenAtMs = 0;
    // Stap 5: quest-groepen (id -> groep). questKeeper(groep) -> { open: [spelers met de quest open], need: [wie ze nog nodig heeft] };
    // questReleased(groep) = de regels mogen opnieuw (na uitloggen weg). Beide zet de quest-motor.
    this.questGroups = new Map();
    this.questGroupsWorld = null;
    this.questSeq = 0;
    this.questKeepAtMs = 0;
    this.questKeeper = null;
    this.questReleased = null;
    // Stap 8: de quest-motor hoort het als een begeleide NPC aankomt of doodgaat (na de AI-stap, niet midden erin).
    this.questEscortArrived = null;
    this.questEscortDown = null;
    this.escortNews = [];
    // Fase 5: zichtlijn-controle bij elke aanval of vaardigheid (gemeten, zodat hij licht blijft).
    this.perf = { steps: 0, maxStepMs: 0, avgStepMs: 0, pathQueries: 0, pathBudgetHits: 0, snapshotsSent: 0, losChecks: 0, losBlocked: 0, losMaxMs: 0, losAvgMs: 0, separations: 0 };
    this.combatSettings = null;
  }

  // node03: applyActorHit({ worldId, playerId, actorId, label, ability, attackPower }) -> { damage, remainingHealth, defeated } | null
  setCombatBridge(bridge) {
    this.bridge = bridge || null;
  }

  // ---- build laden ----------------------------------------------------------------------------------------

  ensureBuild(nowMs) {
    const canonical = this.host.canonicalBuild();
    const buildId = canonical?.buildId || null;
    let worldContext = null;
    try { worldContext = this.host.worldContext(); } catch { worldContext = null; }
    const navigationRevision = (worldContext?.collisionRevision || 0) + ":" + (worldContext?.walkabilityIndex?.heightfield?.revision || 0);
    if (worldContext !== this.worldContextRef || navigationRevision !== this.navigationRevision) {
      this.worldContextRef = worldContext;
      this.navigationRevision = navigationRevision;
      this.navigators.clear();
      this.roadGraph = null;
      for (const actor of this.actors.values()) {
        actor.path = []; actor.pathGoal = null; actor.nextPathAtMs = 0;
      }
      for (const walker of this.walkers.values()) {
        walker.path = []; walker.pathGoal = null; walker.nextPathAtMs = 0;
      }
    }
    if (buildId === this.buildId && this.worldId === (worldContext?.worldId || null)) return this.section;
    this.buildId = buildId;
    this.worldId = worldContext?.worldId || null;
    this.section = canonical?.data?.actors || null;
    // Fase 5: schild-regels (Instellingen > Genezen en effecten).
    this.combatSettings = canonical?.data?.game?.combat || null;
    // Fase 7: de knop Terugkomen (Instellingen > Balans).
    this.respawnRatePct = canonical?.data?.game?.balance?.respawnRatePct ?? 100;
    this.loadSpawns(nowMs);
    return this.section;
  }

  groundYAt(x, z) {
    const index = this.worldContextRef?.walkabilityIndex || null;
    const fallback = Number(index?.ground?.y) || 0;
    try {
      // Wereld tekenen: loopvlak (brug) of anders de hoogte van het terrein.
      const y = index ? groundHeightAt(index, x, z, fallback, 0) : null;
      return Number.isFinite(y) ? y : fallback;
    } catch {
      return fallback;
    }
  }

  persistedStates() {
    if (!this.worldId) return new Map();
    try {
      return new Map(this.host.db.prepare("SELECT * FROM actor_spawn_state WHERE world_id = ?").all(this.worldId).map((row) => [row.spawn_key, row]));
    } catch {
      return new Map(); // migratie 015 nog niet gedraaid (bijv. oude testdatabase)
    }
  }

  loadSpawns(nowMs) {
    const section = this.section;
    const previousActors = this.actors;
    const previousResources = this.resources;
    const previousWalkers = this.walkers;
    this.actors = new Map();
    this.resources = new Map();
    this.walkers = new Map();
    if (!section || !this.worldId) { if (this.worldId) setNpcLivePositions(this.worldId, null); return; }
    const persisted = this.persistedStates();
    for (const spawn of section.spawns || []) {
      const def = section.archetypes?.[spawn.actorId];
      if (!def) continue;
      const spawnKey = ACTOR_INSTANCE_PREFIX + spawn.spawnId;
      const old = previousActors.get(spawnKey);
      const actor = old && old.def.actorId === def.actorId ? old : this.newActor(spawn, def, persisted.get(spawnKey), nowMs);
      // Kevin 16-11: een vijand met een route (ook door de lucht); een andere route = opnieuw bij punt 1.
      const route = Array.isArray(spawn.route) && spawn.route.length ? spawn.route : null;
      if (actor === old && JSON.stringify(old.route || null) !== JSON.stringify(route)) {
        actor.routeIndex = null; actor.segFrom = null; actor.waitClip = null; actor.pauseUntilMs = 0; actor.rev += 1;
      }
      actor.route = route;
      actor.routeLoop = spawn.routeLoop !== false;
      actor.routeSpeedMmPerS = Number(spawn.routeSpeedMmPerS) > 0 ? Number(spawn.routeSpeedMmPerS) : 2000;
      // Kevin 16-11: een groepje rond een vijand. packKey = de leider; een volger loopt op zijn eigen plekje naast hem.
      actor.leaderKey = spawn.leaderSpawnId ? ACTOR_INSTANCE_PREFIX + spawn.leaderSpawnId : null;
      actor.followOffset = Array.isArray(spawn.followMm) ? { x: meters(spawn.followMm[0]), z: meters(spawn.followMm[1]) } : null;
      actor.packKey = actor.leaderKey || (spawn.packLeader === true ? spawnKey : null);
      actor.def = def;
      actor.spawn = spawn;
      actor.spawnHome = { x: meters(spawn.xMm), z: meters(spawn.zMm) };
      actor.home = { x: actor.spawnHome.x, z: actor.spawnHome.z };
      this.setStrength(actor);
      actor.hp = Math.min(actor.hp, actor.hpMax);
      if (actor !== old) actor.y = this.groundYAt(actor.x, actor.z);
      actor.patrol = Array.isArray(spawn.patrolPointsMm) ? spawn.patrolPointsMm.map(([x, z]) => ({ x: meters(x), z: meters(z) })) : [];
      const homeRy = homeAngle(spawn.rotationY);
      if (actor.homeRy !== homeRy) {
        actor.homeRy = homeRy;
        if (actor.state === "idle" && !actor.patrol.length) { actor.ry = homeRy; actor.rev += 1; }
      }
      this.actors.set(spawnKey, actor);
    }
    for (const spawn of section.resourceSpawns || []) {
      const def = section.resources?.[spawn.resourceId];
      if (!def) continue;
      const spawnKey = RESOURCE_INSTANCE_PREFIX + spawn.resourceSpawnId;
      const old = previousResources.get(spawnKey);
      const resource = old && old.def.resourceId === def.resourceId ? old : this.newResource(spawn, def, persisted.get(spawnKey), nowMs);
      resource.def = def;
      resource.x = meters(spawn.xMm);
      resource.z = meters(spawn.zMm);
      resource.y = this.groundYAt(resource.x, resource.z);
      const turn = [homeAngle(spawn.rotationY), Number(spawn.rotationX) || 0, Number(spawn.rotationZ) || 0];
      if (resource.ry !== turn[0] || resource.tx !== turn[1] || resource.tz !== turn[2]) {
        [resource.ry, resource.tx, resource.tz] = turn;
        resource.rev = (resource.rev || 0) + 1;
      }
      this.resources.set(spawnKey, resource);
    }
    // Werkbank Fase 10: NPC's die rondlopen. Winkel en quest-gesprek rekenen vanaf waar ze nu staan.
    const live = new Map();
    for (const spec of section.npcWalkers || []) {
      if (!spec?.npcId || !Number.isFinite(spec.x) || !Number.isFinite(spec.z)) continue;
      const key = WALKER_PREFIX + spec.npcId;
      const old = previousWalkers.get(key);
      const walker = old || {
        kind: "npc", spawnKey: key, id: key, npcId: spec.npcId, x: spec.x, z: spec.z, y: 0, ry: homeAngle(spec.rotationY),
        state: "idle", anim: "idle", path: [], pathGoal: null, pathFails: 0, pauseUntilMs: 0, stuck: 0, rev: 1, seed: hashText(key)
      };
      // Werkbank Fase 10 (Kevin 16-11): een andere route = opnieuw beginnen bij punt 1.
      if (old && JSON.stringify(old.spec?.route || null) !== JSON.stringify(spec.route || null)) {
        walker.routeIndex = null; walker.segFrom = null; walker.waitClip = null; walker.pauseUntilMs = 0; walker.rev += 1;
      }
      walker.spec = spec;
      walker.home = { x: spec.x, z: spec.z };
      walker.def = { radiusMm: 500, moveSpeedMmPerS: Number(spec.speedMmPerS) || 1200 };
      if (walker !== old) {
        walker.y = this.groundYAt(walker.x, walker.z);
        // Niet allemaal tegelijk beginnen: elke NPC wacht eerst 0-5 s (eigen toeval).
        walker.pauseUntilMs = nowMs + nextRandom(walker) * 5000;
      }
      this.walkers.set(key, walker);
      live.set("npc_entity." + spec.npcId, walker);
    }
    setNpcLivePositions(this.worldId, live);
    // Stap 5: quest-vijanden blijven bij een nieuwe build; na een herstart komen ze uit de database.
    if (this.questGroupsWorld !== this.worldId) {
      this.questGroupsWorld = this.worldId;
      this.questGroups = new Map();
      this.loadQuestGroups();
    }
    this.restoreQuestActors(previousActors, nowMs);
  }

  newActor(spawn, def, row, nowMs) {
    const occurrence = Math.max(1, Number(row?.occurrence) || 1);
    const deadUntil = row && row.state === "dead" ? Number(row.respawn_at_ms) || 0 : 0;
    const actor = {
      kind: "actor", spawnKey: ACTOR_INSTANCE_PREFIX + spawn.spawnId, occurrence, def, spawn,
      x: meters(spawn.xMm), z: meters(spawn.zMm), y: 0, ry: homeAngle(spawn.rotationY), homeRy: homeAngle(spawn.rotationY),
      hp: def.healthMax, hpMax: def.healthMax, state: "idle", anim: "idle", animUntilMs: 0,
      targetPlayerId: null, path: [], pathGoal: null, pathFails: 0, patrolIndex: 0, pauseUntilMs: 0, stuck: 0,
      nextAttackAtMs: 0, contributors: new Set(), respawnAtMs: 0, rev: 1
    };
    this.rollElite(actor);
    actor.hp = actor.hpMax;
    if (deadUntil > nowMs) {
      actor.state = "dead";
      actor.anim = "dead";
      actor.hp = 0;
      actor.respawnAtMs = deadUntil;
    } else if (row && row.state === "dead") {
      actor.occurrence = occurrence + 1; // tijdens de herstart al teruggekomen
      this.persistState(actor.spawnKey, actor.occurrence, "alive", null);
    }
    actor.id = actor.spawnKey + ":" + actor.occurrence;
    return actor;
  }

  newResource(spawn, def, row, nowMs) {
    const occurrence = Math.max(1, Number(row?.occurrence) || 1);
    const until = row && row.state === "depleted" ? Number(row.respawn_at_ms) || 0 : 0;
    const resource = {
      kind: "resource", spawnKey: RESOURCE_INSTANCE_PREFIX + spawn.resourceSpawnId, occurrence, def, spawn,
      x: meters(spawn.xMm), z: meters(spawn.zMm), y: 0, available: true, respawnAtMs: 0, rev: 1
    };
    if (until > nowMs) {
      resource.available = false;
      resource.respawnAtMs = until;
    } else if (row && row.state === "depleted") {
      resource.occurrence = occurrence + 1;
      this.persistState(resource.spawnKey, resource.occurrence, "alive", null);
    }
    resource.id = resource.spawnKey + ":" + resource.occurrence;
    return resource;
  }

  persistState(spawnKey, occurrence, state, respawnAtMs) {
    if (!this.worldId) return;
    try {
      this.host.db.prepare(`
        INSERT INTO actor_spawn_state (world_id, spawn_key, occurrence, state, respawn_at_ms, build_id, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(world_id, spawn_key) DO UPDATE SET occurrence = excluded.occurrence, state = excluded.state,
          respawn_at_ms = excluded.respawn_at_ms, build_id = excluded.build_id, updated_at = excluded.updated_at
      `).run(this.worldId, spawnKey, occurrence, state, respawnAtMs, this.buildId, new Date().toISOString());
    } catch (error) {
      console.error("[actors] spawnstate niet opgeslagen:", error.message);
    }
  }

  navigatorFor(radiusMm) {
    const radiusClass = Math.max(250, Math.ceil(Number(radiusMm || 500) / 250) * 250);
    let nav = this.navigators.get(radiusClass);
    if (!nav) {
      const context = this.worldContextRef;
      nav = createNavigator({ index: context?.walkabilityIndex || null, solids: context?.solidColliders || [], radius: radiusClass / 1000 });
      this.navigators.set(radiusClass, nav);
    }
    return nav;
  }

  // ---- lookup ---------------------------------------------------------------------------------------------

  findByInstanceId(instanceId) {
    const id = String(instanceId || "");
    const cut = id.lastIndexOf(":");
    const spawnKey = cut > 0 ? id.slice(0, cut) : id;
    const occurrence = Number(id.slice(cut + 1));
    const entry = isActorInstanceId(id) ? this.actors.get(spawnKey) : isResourceInstanceId(id) ? this.resources.get(spawnKey) : null;
    if (!entry) return { entry: null, stale: false };
    return { entry, stale: entry.occurrence !== occurrence };
  }

  areaIsSafe(areaId) {
    if (!areaId) return false;
    try {
      const area = this.host.spatial()?.index?.areas?.get(areaId);
      return area?.safe === true;
    } catch {
      return false;
    }
  }

  pointIsSafe(x, z) {
    try {
      const index = this.host.spatial()?.index;
      if (!index) return false;
      const membership = resolveMembership(index, metersToMm(x), metersToMm(z), null);
      return this.areaIsSafe(membership.areaId);
    } catch {
      return false;
    }
  }

  // ---- tick ----------------------------------------------------------------------------------------------

  tick(worldId, nowMs, deltaMs) {
    const section = this.ensureBuild(nowMs);
    if (!section || worldId !== this.worldId) return;
    this.accumulatorMs = Math.min(AI_STEP_MS * 3, this.accumulatorMs + Math.max(0, Number(deltaMs) || 0));
    if (this.accumulatorMs >= AI_STEP_MS) {
      this.accumulatorMs -= AI_STEP_MS;
      const startedAt = performance.now();
      this.step(nowMs);
      const ms = performance.now() - startedAt;
      this.perf.steps += 1;
      this.perf.maxStepMs = Math.max(this.perf.maxStepMs, ms);
      this.perf.avgStepMs = this.perf.avgStepMs ? this.perf.avgStepMs * 0.95 + ms * 0.05 : ms;
    }
    if (nowMs - this.lastSnapshotAtMs >= SNAPSHOT_MS) {
      this.lastSnapshotAtMs = nowMs;
      this.sendSnapshots(nowMs);
    }
  }

  playersForStep() {
    const players = new Map();
    for (const state of this.host.playerStates(this.worldId)) {
      const id = state?.player_id;
      if (!id || !this.host.isOnline(id, this.worldId)) continue;
      const x = Number(state.x); const z = Number(state.z);
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      players.set(id, { id, x, z, safe: this.areaIsSafe(state.current_area_id), defeated: this.host.isDefeated(id) });
    }
    return players;
  }

  step(nowMs) {
    this.lastStepAtMs = nowMs;
    if (nowMs - this.regenAtMs >= REGEN_STEP_MS) {
      this.regenAtMs = nowMs;
      this.regenActors();
    }
    const players = this.playersForStep();
    const playerList = Array.from(players.values());
    const near = (x, z, range) => playerList.some((p) => Math.hypot(p.x - x, p.z - z) <= range);
    const budget = { left: PATH_QUERIES_PER_STEP, checks: PATH_CHECKS_PER_STEP };
    for (const resource of this.resources.values()) {
      if (!resource.available && nowMs >= resource.respawnAtMs) this.respawnResource(resource);
    }
    if (nowMs - this.questKeepAtMs >= QUEST_KEEP_MS) {
      this.questKeepAtMs = nowMs;
      this.keepQuestGroups(nowMs);
    }
    // Stap 8: de levende begeleide NPC's (meestal geen: dan kost het niets).
    const escorts = [];
    for (const actor of this.actors.values()) if (actor.escort && actor.state !== "dead") escorts.push(actor);
    for (const actor of this.actors.values()) {
      if (actor.state === "dead") {
        // Een quest-vijand komt niet terug: na even liggen is hij weg.
        if (nowMs >= actor.respawnAtMs) { if (actor.group) this.actors.delete(actor.spawnKey); else this.respawnActor(actor, nowMs); }
        continue;
      }
      if (actor.escort) { this.stepEscort(actor, nowMs, players, budget); continue; }
      // Fase 5: het gebroken schild komt terug.
      if (actor.shieldDownUntilMs && !actor.shieldGone && nowMs >= actor.shieldDownUntilMs) {
        actor.shieldDownUntilMs = 0;
        actor.shieldHp = null;
        actor.rev += 1;
        this.emitEvent({ e: "shield", id: actor.id, up: true }, actor.x, actor.z, actor);
      }
      if (actor.state !== "return" && actor.state !== "engage" && !near(actor.x, actor.z, WAKE_M) && !near(actor.home.x, actor.home.z, WAKE_M)) continue;
      this.stepActor(actor, nowMs, players, playerList, budget, escorts);
    }
    // Werkbank Fase 10: NPC's die rondlopen (alleen als er iemand in de buurt is: anders kost het niets).
    const walkersPerCell = new Map();
    for (const walker of this.walkers.values()) {
      if (!near(walker.x, walker.z, WAKE_M) && !near(walker.home.x, walker.home.z, WAKE_M)) continue;
      const cell = Math.floor(walker.home.x / WALKER_CELL_M) + ":" + Math.floor(walker.home.z / WALKER_CELL_M);
      const count = (walkersPerCell.get(cell) || 0) + 1;
      walkersPerCell.set(cell, count);
      if (count > MAX_WALKERS_PER_CELL) continue;
      this.stepWalker(walker, nowMs, playerList, budget);
    }
    this.separateActors(players);
    this.flushEscortNews();
  }

  // Kevin 10-11: vijanden die vechten lopen niet door elkaar heen. Wie te dicht op een ander staat, schuift een stukje opzij
  // (rond zijn doel, niet van hem weg), zodat ze in een kring om je heen staan en je de sterke ertussenuit kunt kiezen.
  separateActors(players) {
    const list = [];
    for (const actor of this.actors.values()) if (!actor.escort && actor.state === "engage") list.push(actor);
    if (list.length < 2) return;
    const context = this.worldContextRef;
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j];
        const minD = meters(a.def.radiusMm + b.def.radiusMm) + SEPARATION_GAP_M;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        if (Math.abs(dx) >= minD || Math.abs(dz) >= minD) continue;
        let d = Math.hypot(dx, dz);
        if (d >= minD) continue;
        if (d < 0.001) {
          const angle = (hashText(a.id + "|" + b.id) % 628) / 100;
          dx = Math.cos(angle); dz = Math.sin(angle); d = 1;
        }
        const push = Math.min(SEPARATION_STEP_M, (minD - Math.min(d, minD)) / 2);
        this.nudgeActor(a, -dx / d * push, -dz / d * push, players, context, -1);
        this.nudgeActor(b, dx / d * push, dz / d * push, players, context, 1);
      }
    }
  }

  nudgeActor(actor, px, pz, players, context, side) {
    // Staat hij al binnen bereik van zijn doel, dan alleen opzij schuiven langs de kring (niet verder weg of erop),
    // anders loopt hij steeds heen en weer. side (-1/+1) kiest de kant als ze precies achter elkaar staan.
    const target = this.targetOf(actor, players);
    const ability = this.section?.abilities?.[actor.def.abilityId];
    if (target && ability) {
      const rx = actor.x - target.x;
      const rz = actor.z - target.z;
      const rl = Math.hypot(rx, rz);
      const reach = meters(ability.rangeMm + actor.def.radiusMm + PLAYER_RADIUS_MM);
      if (rl > 0.001 && rl <= reach) {
        const tx = -rz / rl;
        const tz = rx / rl;
        const size = Math.hypot(px, pz);
        let along = px * tx + pz * tz;
        if (Math.abs(along) < size * 0.3) along = size * side;
        px = tx * along; pz = tz * along;
      }
    }
    if (Math.hypot(px, pz) < 0.005) return;
    const result = resolveMovement({ x: actor.x, y: actor.y, z: actor.z }, { x: actor.x + px, y: actor.y, z: actor.z + pz },
      { radius: meters(actor.def.radiusMm), index: context?.walkabilityIndex || null, solids: context?.solidColliders || [] });
    if (Math.hypot(result.x - actor.x, result.z - actor.z) < 0.005) return;
    actor.x = result.x; actor.z = result.z;
    if (Number.isFinite(result.y)) actor.y = result.y;
    actor.rev += 1;
    this.perf.separations += 1;
  }

  // Healing (2-11): vijanden met Regeneratie aan krijgen elke seconde levens terug, ook tijdens het gevecht.
  regenActors() {
    const nowMs = this.lastStepAtMs;
    for (const resource of this.resources.values()) {
      if (!resource.takenBy?.size) continue;
      for (const [playerId, until] of resource.takenBy) if (until <= nowMs) resource.takenBy.delete(playerId);
    }
    for (const actor of this.actors.values()) {
      const def = actor.def;
      // Stap 8: een begeleide NPC die even niet geraakt is, krijgt langzaam levens terug.
      if (actor.escort) {
        if (actor.state === "dead" || actor.hp >= actor.hpMax || nowMs - (actor.hitAtMs || 0) < ESCORT_REGEN_AFTER_MS) continue;
        actor.hp = Math.min(actor.hpMax, actor.hp + Math.max(1, Math.round(actor.hpMax * ESCORT_REGEN_PART)));
        actor.rev += 1;
        continue;
      }
      if (actor.state === "dead" || !def.regenEnabled || !(def.regenBp > 0) || actor.hp >= actor.hpMax) { actor.regenCarry = 0; continue; }
      const step = regenStep(actor.hpMax, def.regenBp, actor.regenCarry || 0, 1);
      actor.regenCarry = step.carry;
      if (step.amount <= 0) continue;
      actor.hp = Math.min(actor.hpMax, actor.hp + step.amount);
      actor.rev += 1;
    }
  }

  // Healing (2-11): een vijand-healer geneest zichzelf of de zwakste vechtende vijand binnen het bereik van zijn spreuk.
  tryHeal(actor, nowMs) {
    const def = actor.def;
    if (!def.healAbilityId || nowMs < (actor.nextHealAtMs || 0)) return false;
    const ability = this.section?.abilities?.[def.healAbilityId];
    if (!ability || ability.abilityKind !== "heal") return false;
    const reach = meters(ability.rangeMm) + meters(def.radiusMm);
    let best = null;
    let bestPct = HEAL_BELOW;
    for (const other of this.actors.values()) {
      if (other.state === "dead" || other.hpMax <= 0) continue;
      if (other !== actor && (other.state !== "engage" || other.group !== actor.group)) continue;
      const pct = other.hp / other.hpMax;
      if (pct >= bestPct) continue;
      if (other !== actor && Math.hypot(other.x - actor.x, other.z - actor.z) > reach + meters(other.def.radiusMm)) continue;
      best = other;
      bestPct = pct;
    }
    if (!best) return false;
    const before = best.hp;
    best.hp = Math.min(best.hpMax, best.hp + computeHeal(ability, 0));
    best.rev += 1;
    actor.nextHealAtMs = nowMs + Math.max(100, ability.cooldownMs);
    actor.nextAttackAtMs = Math.max(actor.nextAttackAtMs, nowMs + ATTACK_ANIM_MS);
    if (best !== actor) actor.ry = Math.atan2(best.x - actor.x, best.z - actor.z);
    actor.path = [];
    actor.anim = "attack";
    actor.animUntilMs = nowMs + ATTACK_ANIM_MS;
    actor.rev += 1;
    this.emitEvent({ e: "heal", id: best.id, by: actor.id, amount: best.hp - before, hp: best.hp }, best.x, best.z, best);
    return true;
  }

  eligibleTarget(actor, player) {
    if (!player || player.defeated || player.safe) return false;
    // Stap 5: een quest-vijand jaagt alleen op wie hem mag zien.
    if (actor.group && !this.canSeeGroup(actor.group, player.id)) return false;
    return Math.hypot(player.x - actor.home.x, player.z - actor.home.z) <= meters(actor.def.leashRangeMm) + 2;
  }

  // Stap 8: mag deze vijand deze begeleide NPC aanvallen? Niet als hij al aangekomen of klaar is, niet in een veilig gebied;
  // een quest-vijand alleen als iemand van die begeleiding hem mag zien.
  eligibleEscort(actor, escort) {
    if (!escort || escort.state === "dead" || !escort.group?.escort) return false;
    const info = escort.group.escort;
    if (info.arrived || info.leaveAtMs || this.pointIsSafe(escort.x, escort.z)) return false;
    if (actor.group && !Array.from(escort.group.members).some((id) => this.canSeeGroup(actor.group, id))) return false;
    return Math.hypot(escort.x - actor.home.x, escort.z - actor.home.z) <= meters(actor.def.leashRangeMm) + 2;
  }

  // Het doelwit van een vijand: een speler, of (stap 8) een begeleide NPC.
  targetOf(actor, players) {
    if (!actor.targetEscort) return players.get(actor.targetPlayerId) || null;
    const escort = this.actors.get(actor.targetPlayerId);
    return escort && escort.escort ? { id: escort.id, x: escort.x, z: escort.z, escort } : null;
  }

  stepActor(actor, nowMs, players, playerList, budget, escorts = []) {
    const def = actor.def;
    if (actor.anim === "attack" && nowMs >= actor.animUntilMs) this.setAnim(actor, "idle");
    // Werkbank Fase 10: een wild dier valt nooit aan; het rent weg.
    if (def.behavior === "flee") { this.stepAnimal(actor, nowMs, players, playerList, budget); return; }
    if (actor.state !== "return" && this.tryHeal(actor, nowMs)) return;
    if (actor.state === "idle" || actor.state === "patrol") {
      if (def.behavior === "aggressive" && def.aggroRangeMm > 0) {
        let best = null;
        let bestDistance = Infinity;
        let bestEscort = false;
        // Stap 8: een begeleide NPC binnen bereik gaat voor (jullie moeten hem beschermen).
        for (const escort of escorts) {
          if (!this.eligibleEscort(actor, escort)) continue;
          const distance = Math.hypot(escort.x - actor.x, escort.z - actor.z);
          if (distance <= meters(def.aggroRangeMm) && distance < bestDistance) { best = escort; bestDistance = distance; bestEscort = true; }
        }
        if (!best) {
          for (const player of playerList) {
            if (!this.eligibleTarget(actor, player)) continue;
            const distance = Math.hypot(player.x - actor.x, player.z - actor.z);
            // Kevin 24-11: niet door een muur heen op je af komen (kamer ernaast).
            if (distance <= meters(def.aggroRangeMm) && distance < bestDistance && !this.lineBlocked(actor.x, actor.z, player.x, player.z)) { best = player; bestDistance = distance; }
          }
        }
        if (best) this.engage(actor, bestEscort ? best.spawnKey : best.id, bestEscort);
      }
      if (actor.state !== "engage") {
        this.stepCalm(actor, nowMs, budget);
        return;
      }
    }
    if (actor.state === "engage") {
      // Kevin 16-11: een vijand die in de lucht is (route met hoogte, bijv. een draak) landt eerst, dan vecht hij.
      if (actor.route || actor.leaderKey) {
        const ground = this.groundYAt(actor.x, actor.z);
        if (actor.y > ground + 0.3) { actor.y = Math.max(ground, actor.y - LAND_M_PER_STEP); actor.rev += 1; this.setAnim(actor, "walk"); return; }
      }
      const target = this.targetOf(actor, players);
      const fromHome = Math.hypot(actor.x - actor.home.x, actor.z - actor.home.z);
      const eligible = target?.escort ? this.eligibleEscort(actor, target.escort) : this.eligibleTarget(actor, target);
      if (fromHome > meters(def.leashRangeMm)) { this.startReturn(actor); return; }
      // Fase 6: valt zijn doelwit weg, dan pakt hij een ander die meevocht (pas als er niemand meer is, loopt hij terug).
      if (!eligible) { if (!this.retarget(actor, playerList)) this.startReturn(actor); return; }
      const ability = this.section.abilities?.[def.abilityId];
      if (!ability) { this.startReturn(actor); return; }
      // Kevin 21-12: hij is aan het uithalen; hij blijft staan tot de klap valt.
      if (actor.pendingHit) {
        if (nowMs >= actor.pendingHit.atMs) this.landPendingHit(actor, ability, players, playerList);
        return;
      }
      // Fase 6: de grote klap van een groepsbaas (rode cirkel); zolang de waarschuwing loopt staat hij stil.
      if (def.groupBoss === true && !target.escort && this.stepSlam(actor, target, ability, nowMs, playerList)) return;
      const reachMm = ability.rangeMm + def.radiusMm + PLAYER_RADIUS_MM;
      if (withinRangeMm(mm(actor.x), mm(actor.z), mm(target.x), mm(target.z), reachMm)) {
        // Kevin 24-11: niet door een muur heen slaan (bijv. jij ging door een deur naar de kamer ernaast). Hij zoekt een
        // weg om de muur heen; lukt dat niet binnen een paar seconden, dan een ander doelwit of terug naar zijn plek.
        if (nowMs >= actor.nextAttackAtMs && this.lineBlocked(actor.x, actor.z, target.x, target.z)) {
          actor.wallBlockedMs = (actor.wallBlockedMs || 0) + AI_STEP_MS;
          if (actor.wallBlockedMs >= WALL_GIVE_UP_MS || !this.moveTowards(actor, target, budget, true)) {
            actor.wallBlockedMs = 0;
            if (!this.retarget(actor, playerList)) this.startReturn(actor);
          }
          return;
        }
        actor.wallBlockedMs = 0;
        actor.path = [];
        const facing = Math.atan2(target.x - actor.x, target.z - actor.z);
        if (Math.abs(facing - actor.ry) > 0.05) { actor.ry = facing; actor.rev += 1; }
        if (nowMs >= actor.nextAttackAtMs) { if (target.escort) this.attackEscort(actor, target.escort, ability, nowMs); else this.attackPlayer(actor, target, ability, nowMs, playerList); }
        else if (actor.anim !== "attack") this.setAnim(actor, "idle");
        return;
      }
      if (!this.moveTowards(actor, target, budget, true)) {
        actor.pathFails += 1;
        if (actor.pathFails >= PATH_FAILS_BEFORE_RETURN) this.startReturn(actor);
      }
      return;
    }
    if (actor.state === "return") {
      if (Math.hypot(actor.x - actor.home.x, actor.z - actor.home.z) <= HOME_REACHED_M) {
        actor.state = "idle";
        actor.hp = actor.hpMax; // terug thuis = weer heel (geen "aan de lijn trekken"-exploit)
        // Kevin 30-11: niet afgemaakt en teruggelopen = ook het schild weer vol (ook als het anders niet terugkomt).
        const shieldWasDown = actor.shieldGone === true || Boolean(actor.shieldDownUntilMs);
        actor.shieldGone = false;
        actor.shieldDownUntilMs = 0;
        actor.shieldHp = null;
        actor.rev += 1;
        if (shieldWasDown && this.shielded(actor)) this.emitEvent({ e: "shield", id: actor.id, up: true }, actor.x, actor.z, actor);
        actor.contributors.clear();
        actor.path = [];
        if (!actor.patrol.length && Number.isFinite(actor.homeRy)) { actor.ry = actor.homeRy; actor.rev += 1; }
        this.setAnim(actor, "idle");
        return;
      }
      if (!this.moveTowards(actor, actor.home, budget, false)) {
        actor.pathFails += 1;
        if (actor.pathFails > 20) { // echt vast: zet terug op de plek zelf
          actor.x = actor.home.x; actor.z = actor.home.z; actor.path = []; actor.rev += 1;
        }
      }
    }
  }

  // Niet aan het vechten: de looproute, rondwandelen rond zijn plek, of (weggelopen) terug naar zijn plek.
  stepCalm(actor, nowMs, budget) {
    // Kevin 16-11: een volger loopt op zijn plekje naast zijn leider (die staat, rondloopt of een route loopt).
    if (actor.leaderKey) { this.stepFollow(actor, nowMs); return; }
    // Kevin 16-11: een route (ook door de lucht). Zijn "thuis" loopt mee: na een gevecht loopt hij terug naar waar hij was.
    if (actor.route) {
      actor.state = "patrol";
      this.stepRoute(actor, nowMs, actor.route, actor.routeLoop, actor.routeSpeedMmPerS);
      actor.home = { x: actor.x, z: actor.z };
      return;
    }
    const wander = meters(actor.spawn?.wanderRadiusMm || 0);
    if (actor.patrol.length >= 2) this.stepPatrol(actor, nowMs, budget);
    else if (wander > 0) { actor.state = "patrol"; this.stepWander(actor, nowMs, budget, wander, false); }
    else if (Math.hypot(actor.x - actor.home.x, actor.z - actor.home.z) > HOME_REACHED_M) this.moveTowards(actor, actor.home, budget, false);
    else this.setAnim(actor, "idle");
  }

  // Kevin 16-11: een volger van een groepje. Recht naar zijn plekje naast de leider (iets sneller dan de leider, zodat hij bijblijft),
  // op dezelfde hoogte boven de grond (een vlucht draken vliegt samen). Leider dood: hij blijft waar hij is.
  stepFollow(actor, nowMs) {
    const leader = this.actors.get(actor.leaderKey);
    actor.state = "patrol";
    if (!leader || leader.state === "dead" || !actor.followOffset) { actor.home = { x: actor.x, z: actor.z }; this.setAnim(actor, "idle"); return; }
    const goal = { x: leader.x + actor.followOffset.x, z: leader.z + actor.followOffset.z };
    actor.home = goal;
    const dx = goal.x - actor.x; const dz = goal.z - actor.z;
    const distance = Math.hypot(dx, dz);
    const leaderSpeed = leader.route ? leader.routeSpeedMmPerS : leader.def.moveSpeedMmPerS;
    const step = (Math.max(actor.def.moveSpeedMmPerS, (leaderSpeed || 0) * 1.3) / 1000) * (AI_STEP_MS / 1000);
    const leaderH = Math.max(0, leader.y - this.groundYAt(leader.x, leader.z));
    if (distance <= HOME_REACHED_M) {
      const facing = leader.ry;
      if (leader.anim !== "walk" && Math.abs(facing - actor.ry) > 0.05) { actor.ry = facing; actor.rev += 1; }
      const y = this.groundYAt(actor.x, actor.z) + leaderH;
      if (Math.abs(y - actor.y) > 0.01) { actor.y = y; actor.rev += 1; }
      this.setAnim(actor, leader.anim === "walk" ? "walk" : "idle");
      return;
    }
    const move = Math.min(distance, step);
    actor.x += (dx / distance) * move;
    actor.z += (dz / distance) * move;
    actor.y = this.groundYAt(actor.x, actor.z) + leaderH;
    actor.ry = Math.atan2(dx, dz);
    this.setAnim(actor, "walk");
    actor.rev += 1;
  }

  // Werkbank Fase 10: een plek om naartoe te wandelen, binnen de straal rond zijn plek. roads: liever een plek op de 🛣️ Weg.
  pickWanderPoint(entry, radiusM, roads) {
    if (roads) {
      const graph = this.roadGraphFor();
      if (graph && graph.nodes.length) {
        const options = graph.nodes.filter((node) => Math.hypot(node.x - entry.home.x, node.z - entry.home.z) <= radiusM)
          .concat(nearestRoadPoints(graph, entry.home.x, entry.home.z, radiusM, 8));
        if (options.length) {
          const pick = options[Math.floor(nextRandom(entry) * options.length) % options.length];
          return { x: pick.x, z: pick.z };
        }
      }
    }
    const angle = nextRandom(entry) * Math.PI * 2;
    const distance = Math.sqrt(nextRandom(entry)) * radiusM;
    return { x: entry.home.x + Math.cos(angle) * distance, z: entry.home.z + Math.sin(angle) * distance };
  }

  stepWander(entry, nowMs, budget, radiusM, roads) {
    if (nowMs < entry.pauseUntilMs) { this.setAnim(entry, "idle"); return; }
    if (!entry.wanderGoal) {
      entry.wanderGoal = this.pickWanderPoint(entry, radiusM, roads);
      entry.wanderUntilMs = nowMs + WANDER_GIVE_UP_MS;
      entry.path = []; entry.pathGoal = null;
    }
    const goal = entry.wanderGoal;
    if (Math.hypot(entry.x - goal.x, entry.z - goal.z) <= HOME_REACHED_M || nowMs >= entry.wanderUntilMs) {
      entry.wanderGoal = null;
      entry.path = []; entry.pathGoal = null;
      entry.pauseUntilMs = nowMs + WANDER_PAUSE_MIN_MS + nextRandom(entry) * (WANDER_PAUSE_MAX_MS - WANDER_PAUSE_MIN_MS);
      this.setAnim(entry, "idle");
      return;
    }
    if (!this.moveTowards(entry, goal, budget, false, roads)) { entry.wanderGoal = null; entry.pauseUntilMs = nowMs + 1500; }
  }

  // Werkbank Fase 10: een wild dier. Komt een speler dichterbij dan "Ziet je op", of slaat iemand hem: wegrennen.
  stepAnimal(actor, nowMs, players, playerList, budget) {
    const sight = meters(actor.def.aggroRangeMm || 0);
    let threat = null;
    if (actor.fleeFromId && nowMs < (actor.fleeUntilMs || 0)) threat = players.get(actor.fleeFromId) || null;
    if (!threat && sight > 0) {
      let best = Infinity;
      for (const player of playerList) {
        if (!player || player.defeated) continue;
        const distance = Math.hypot(player.x - actor.x, player.z - actor.z);
        if (distance <= sight && distance < best) { best = distance; threat = player; }
      }
    }
    if (threat) {
      const goal = actor.fleeGoal;
      if (actor.state !== "flee" || !goal || nowMs >= (actor.fleeRepickAtMs || 0) || Math.hypot(actor.x - goal.x, actor.z - goal.z) <= HOME_REACHED_M) {
        actor.state = "flee";
        actor.fleeGoal = this.fleePoint(actor, threat);
        actor.fleeRepickAtMs = nowMs + FLEE_REPICK_MS;
        actor.path = []; actor.pathGoal = null; actor.nextPathAtMs = 0;
        actor.rev += 1;
      }
      if (!this.moveTowards(actor, actor.fleeGoal, budget, false)) actor.fleeGoal = null;
      return;
    }
    if (actor.state === "flee" || actor.state === "engage" || actor.state === "return") {
      actor.state = "idle";
      actor.fleeGoal = null; actor.wanderGoal = null; actor.path = []; actor.pathGoal = null;
      actor.pauseUntilMs = nowMs + WANDER_PAUSE_MIN_MS;
      actor.rev += 1;
    }
    this.stepCalm(actor, nowMs, budget);
  }

  // Weg van de speler (6-10 m, niet altijd precies recht weg), maar niet verder dan "Max. van huis".
  fleePoint(actor, threat) {
    const away = Math.atan2(actor.z - threat.z, actor.x - threat.x) + (nextRandom(actor) - 0.5) * 1.2;
    const distance = 6 + nextRandom(actor) * 4;
    let x = actor.x + Math.cos(away) * distance;
    let z = actor.z + Math.sin(away) * distance;
    const leash = Math.max(2, meters(actor.def.leashRangeMm || 20000) * 0.9);
    const fromHome = Math.hypot(x - actor.home.x, z - actor.home.z);
    if (fromHome > leash) {
      x = actor.home.x + ((x - actor.home.x) / fromHome) * leash;
      z = actor.home.z + ((z - actor.home.z) / fromHome) * leash;
    }
    return { x, z };
  }

  // Kevin 16-11: de speler praat met deze NPC (gesprek, winkel of werkplek open). De client meldt dat om de 2 s.
  setNpcTalk(playerId, npcId, nowMs) {
    const walker = this.walkers.get(WALKER_PREFIX + String(npcId || ""));
    if (!walker || !playerId) return false;
    if (!walker.talk) walker.talk = new Map();
    walker.talk.set(String(playerId), nowMs + NPC_TALK_MS);
    return true;
  }

  // Werkbank Fase 10: een NPC die rondloopt. Praat een speler met hem (Kevin 16-11: alleen dan, niet als je langsloopt),
  // dan blijft hij staan en kijkt hem aan; anders wandelt hij rond zijn plek of loopt zijn route.
  stepWalker(walker, nowMs, playerList, budget) {
    let close = null;
    let best = Infinity;
    if (walker.talk?.size) {
      for (const [playerId, untilMs] of walker.talk) if (untilMs <= nowMs) walker.talk.delete(playerId);
      for (const player of playerList) {
        if (!player || player.defeated || !walker.talk.has(player.id)) continue;
        const distance = Math.hypot(player.x - walker.x, player.z - walker.z);
        if (distance <= NPC_TALK_RANGE_M && distance < best) { best = distance; close = player; }
      }
    }
    if (close) {
      walker.path = []; walker.pathGoal = null; walker.wanderGoal = null;
      walker.pauseUntilMs = Math.max(walker.pauseUntilMs || 0, nowMs + WANDER_PAUSE_MIN_MS);
      const facing = Math.atan2(close.x - walker.x, close.z - walker.z);
      if (Math.abs(facing - walker.ry) > 0.05) { walker.ry = facing; walker.rev += 1; }
      if (walker.waitClip) { walker.waitClip = null; walker.rev += 1; }
      this.setAnim(walker, "idle");
      return;
    }
    if (Array.isArray(walker.spec.route) && walker.spec.route.length) this.stepRoute(walker, nowMs, walker.spec.route, walker.spec.routeLoop !== false);
    else this.stepWander(walker, nowMs, budget, walker.spec.radiusM, true);
  }

  // Werkbank Fase 10 (Kevin 16-11): een getekende route, punt voor punt in een rechte lijn (de maker tekent om muren heen).
  // Per punt: hoogte boven de grond (h), wachten (waitS) met een animatie (clip), een zin (say) en een geluid (sound).
  // Aan het eind: rondje (loop) of omkeren. Voor een lopende NPC en (Kevin 16-11) ook voor een vijand.
  stepRoute(walker, nowMs, route, loop = true, speedMmPerS = walker.def.moveSpeedMmPerS) {
    if (nowMs < (walker.pauseUntilMs || 0)) { this.setAnim(walker, "idle"); return; }
    if (walker.waitClip) { walker.waitClip = null; walker.rev += 1; }
    if (!Number.isInteger(walker.routeIndex) || walker.routeIndex >= route.length) { walker.routeIndex = 0; walker.routeDir = 1; walker.segFrom = null; }
    const point = route[walker.routeIndex];
    if (!walker.segFrom) walker.segFrom = { x: walker.x, z: walker.z, h: Math.max(0, walker.y - this.groundYAt(walker.x, walker.z)) };
    const dx = point.x - walker.x; const dz = point.z - walker.z;
    const distance = Math.hypot(dx, dz);
    const step = (Math.max(0, speedMmPerS) / 1000) * (AI_STEP_MS / 1000);
    const toH = Number(point.h) || 0;
    if (distance <= Math.max(step, 0.01)) {
      walker.x = point.x; walker.z = point.z;
      walker.y = this.groundYAt(point.x, point.z) + toH;
      walker.segFrom = { x: point.x, z: point.z, h: toH };
      if (route.length > 1) {
        if (loop) walker.routeIndex = (walker.routeIndex + 1) % route.length;
        else {
          if (walker.routeIndex + walker.routeDir < 0 || walker.routeIndex + walker.routeDir >= route.length) walker.routeDir = -walker.routeDir;
          walker.routeIndex += walker.routeDir;
        }
      }
      if (Number(point.waitS) > 0 || route.length === 1) {
        walker.pauseUntilMs = nowMs + (Number(point.waitS) > 0 ? Number(point.waitS) * 1000 : WANDER_PAUSE_MAX_MS);
        walker.waitClip = point.clip || null;
        this.setAnim(walker, "idle");
      }
      if (point.say) this.emitEvent({ e: "say", id: walker.id, text: String(point.say).slice(0, 200), rt: 1, x: point.x, z: point.z }, point.x, point.z, walker);
      if (point.sound) this.emitEvent({ e: "sound", id: walker.id, snd: point.sound, x: point.x, y: walker.y, z: point.z }, point.x, point.z, walker);
      walker.rev += 1;
      return;
    }
    walker.x += (dx / distance) * step;
    walker.z += (dz / distance) * step;
    const from = walker.segFrom;
    const length = Math.hypot(point.x - from.x, point.z - from.z);
    const t = length > 0 ? Math.max(0, Math.min(1, 1 - (distance - step) / length)) : 1;
    walker.y = this.groundYAt(walker.x, walker.z) + from.h + (toH - from.h) * t;
    walker.ry = Math.atan2(dx, dz);
    this.setAnim(walker, "walk");
    walker.rev += 1;
  }

  roadGraphFor() {
    if (this.roadGraph) return this.roadGraph;
    const roads = this.worldContextRef?.walkabilityIndex?.roads;
    this.roadGraph = buildRoadGraph(Array.isArray(roads) ? roads : []);
    return this.roadGraph;
  }

  // Waar een lopende NPC nu staat (null = hij loopt niet).
  npcLivePosition(npcId) {
    const walker = this.walkers.get(WALKER_PREFIX + npcId);
    return walker ? { x: walker.x, z: walker.z } : null;
  }

  stepPatrol(actor, nowMs, budget) {
    actor.state = "patrol";
    if (nowMs < actor.pauseUntilMs) { this.setAnim(actor, "idle"); return; }
    const point = actor.patrol[actor.patrolIndex % actor.patrol.length];
    if (Math.hypot(actor.x - point.x, actor.z - point.z) <= HOME_REACHED_M) {
      actor.patrolIndex = (actor.patrolIndex + 1) % actor.patrol.length;
      actor.pauseUntilMs = nowMs + PATROL_PAUSE_MS;
      actor.path = [];
      this.setAnim(actor, "idle");
      return;
    }
    this.moveTowards(actor, point, budget, false);
  }

  // escort = true: het doelwit is een begeleide NPC (targetPlayerId is dan zijn spawnKey).
  engage(actor, playerId, escort = false) {
    actor.state = "engage";
    actor.targetPlayerId = playerId;
    actor.targetEscort = escort === true;
    actor.path = [];
    actor.pathGoal = null;
    actor.pathFails = 0;
    actor.nextPathAtMs = 0;
    // Kevin 16-11: na het vechten gaat hij verder op zijn route vanaf waar hij dan staat.
    actor.segFrom = null;
    actor.waitClip = null;
    actor.rev += 1;
    // Kevin 16-11: een groepje vecht samen. Raak je er één (of komt er één op je af), dan komen ze allemaal.
    if (actor.packKey && !this.packEngaging) {
      this.packEngaging = true;
      try {
        for (const other of this.actors.values()) {
          if (other === actor || other.packKey !== actor.packKey || (other.state !== "idle" && other.state !== "patrol")) continue;
          other.home = { x: other.x, z: other.z };
          this.engage(other, playerId, escort);
        }
      } finally { this.packEngaging = false; }
    }
  }

  // Fase 6: zijn doelwit is weg (verslagen of in veilig gebied): de dichtstbijzijnde ander die meevocht en nog meedoet.
  retarget(actor, playerList) {
    let best = null;
    let bestDistance = Infinity;
    for (const player of playerList || []) {
      if (player.id === actor.targetPlayerId || !actor.contributors.has(player.id) || !this.eligibleTarget(actor, player)) continue;
      const distance = Math.hypot(player.x - actor.x, player.z - actor.z);
      if (distance < bestDistance) { best = player; bestDistance = distance; }
    }
    if (!best) return false;
    this.engage(actor, best.id);
    return true;
  }

  startReturn(actor) {
    this.cancelSlam(actor);
    actor.pendingHit = null;
    actor.nextSlamAtMs = 0;
    actor.state = "return";
    actor.targetPlayerId = null;
    actor.targetEscort = false;
    actor.path = [];
    actor.pathGoal = null;
    actor.pathFails = 0;
    actor.nextPathAtMs = 0;
    actor.rev += 1;
  }

  setAnim(actor, anim) {
    if (actor.anim === anim) return;
    actor.anim = anim;
    actor.rev += 1;
  }

  // Loopt een stap richting goal. Alleen een mislukte zoekopdracht telt als routefout.
  moveTowards(actor, goal, budget, chasing, roads = false) {
    const now = this.lastStepAtMs;
    const needPath = !actor.path.length || !actor.pathGoal || Math.hypot(actor.pathGoal.x - goal.x, actor.pathGoal.z - goal.z) > (chasing ? REPATH_DISTANCE_M : 0.1);
    if (needPath && now >= (actor.nextPathAtMs || 0)) {
      if (budget.left > 0 && (budget.checks ?? PATH_CHECKS_PER_QUERY) > 0) {
        budget.left -= 1;
        this.perf.pathQueries += 1;
        const result = this.navigatorFor(actor.def.radiusMm).findPath({ x: actor.x, y: actor.y, z: actor.z }, { x: goal.x, z: goal.z }, {
          maxExpanded: PATH_MAX_EXPANDED, maxChecks: Math.min(PATH_CHECKS_PER_QUERY, budget.checks ?? PATH_CHECKS_PER_QUERY), ...(roads ? { roads: true } : {})
        });
        budget.checks = Math.max(0, (budget.checks ?? PATH_CHECKS_PER_QUERY) - result.checks);
        actor.nextPathAtMs = now + (result.ok ? REPATH_INTERVAL_MS : PATH_RETRY_MS);
        if (result.ok) {
          actor.path = result.points.slice();
          actor.pathGoal = { x: goal.x, z: goal.z };
        } else if (!actor.path.length) {
          this.setAnim(actor, "idle");
          return false;
        }
      } else {
        this.perf.pathBudgetHits += 1;
      }
    }
    // Wachten op zoekbudget is geen mislukte route; nooit blind naar het eindpunt lopen.
    if (!actor.path.length) {
      this.setAnim(actor, "idle");
      return true;
    }
    const moved = this.followPath(actor);
    if (moved) actor.pathFails = 0;
    else {
      actor.path = []; actor.pathGoal = null;
      actor.nextPathAtMs = Math.max(actor.nextPathAtMs || 0, now + REPATH_INTERVAL_MS);
    }
    return true;
  }

  followPath(actor) {
    const context = this.worldContextRef;
    let remaining = (Math.max(0, actor.def.moveSpeedMmPerS) / 1000) * (AI_STEP_MS / 1000) * (actor.state === "flee" ? FLEE_SPEED : 1);
    if (remaining <= 0) return false;
    const radius = meters(actor.def.radiusMm);
    let movedAny = false;
    let guard = 0;
    while (remaining > 1e-6 && actor.path.length && guard < 16) {
      guard += 1;
      const target = actor.path[0];
      const dx = target.x - actor.x; const dz = target.z - actor.z;
      const distance = Math.hypot(dx, dz);
      if (distance <= 0.001) { actor.path.shift(); continue; }
      const step = Math.min(distance, remaining);
      const desired = { x: actor.x + (dx / distance) * step, y: actor.y, z: actor.z + (dz / distance) * step };
      const result = resolveMovement({ x: actor.x, y: actor.y, z: actor.z }, desired, { radius, index: context?.walkabilityIndex || null, solids: context?.solidColliders || [] });
      const moved = Math.hypot(result.x - actor.x, result.z - actor.z);
      actor.ry = Math.atan2(result.x - actor.x, result.z - actor.z);
      actor.x = result.x; actor.y = Number.isFinite(result.y) ? result.y : actor.y; actor.z = result.z;
      remaining -= step;
      if (moved < step * 0.1) {
        actor.stuck += 1;
        if (actor.stuck >= 5) { actor.path = []; actor.stuck = 0; }
        break;
      }
      actor.stuck = 0;
      movedAny = true;
    }
    this.setAnim(actor, movedAny ? "walk" : actor.anim === "attack" ? "attack" : "idle");
    if (movedAny) actor.rev += 1;
    return movedAny || !actor.path.length;
  }

  // Kevin 21-12: een vijand haalt eerst uit (Moment van de klap van zijn vaardigheid); pas dan valt de klap. Zo heb je
  // tijd om te blokken of te rollen, en telt wat je doet op het moment dat de bijl valt. 0 ms = meteen, zoals vroeger.
  attackPlayer(actor, target, ability, nowMs, playerList = []) {
    const windupMs = Math.max(0, Math.min(2000, Math.round(Number(ability.releaseMs) || 0)));
    actor.nextAttackAtMs = nowMs + windupMs + Math.max(100, ability.cooldownMs);
    actor.anim = "attack";
    actor.animUntilMs = nowMs + windupMs + ATTACK_ANIM_MS;
    actor.rev += 1;
    if (windupMs > 0) {
      actor.pendingHit = { targetId: target.id, atMs: nowMs + windupMs, abilityId: ability.abilityId || null };
      this.emitEvent({ e: "swing", id: actor.id, target: target.id, ms: windupMs, ab: ability.abilityId || null }, actor.x, actor.z, actor);
      return;
    }
    this.landPlayerHit(actor, target, ability, playerList, false);
  }

  // Het moment van de klap: nog in de buurt (1 m speling) en nog te raken? Dan pas schade, blok of rol.
  landPendingHit(actor, ability, players, playerList) {
    const pending = actor.pendingHit;
    actor.pendingHit = null;
    const target = pending ? players.get(pending.targetId) || null : null;
    if (!target || !ability || !this.eligibleTarget(actor, target)) return;
    const reachMm = ability.rangeMm + actor.def.radiusMm + PLAYER_RADIUS_MM + 1000;
    if (!withinRangeMm(mm(actor.x), mm(actor.z), mm(target.x), mm(target.z), reachMm)) return;
    this.landPlayerHit(actor, target, ability, playerList, true);
  }

  landPlayerHit(actor, target, ability, playerList, afterSwing) {
    const outcome = this.hitPlayer(actor, target.id, ability, 100);
    // Fase 6: wie de klappen opvangt, doet mee (ook zonder zelf te slaan).
    if (outcome) actor.contributors.add(target.id);
    this.emitEvent(Object.assign({ e: "attack", id: actor.id, target: target.id, amount: outcome?.damage ?? null, remainingHealth: outcome?.remainingHealth ?? null, defeated: outcome?.defeated === true },
      afterSwing ? { sw: 1 } : {}, moveMarks(outcome)), actor.x, actor.z, actor);
    if (outcome?.defeated && !this.retarget(actor, playerList)) this.startReturn(actor);
  }

  // Eén klap van een vijand op een speler (powerPct = deel van zijn gewone kracht). node03 rekent de schade uit en schrijft hem weg.
  // U3b (Kevin 1-12): rollend = mis (geen schade), blokkend = minder schade en nooit verdoofd; anders kan de vijand
  // (Verdooft: kans per klap) je even verdoven. Het event krijgt dg (dodge), bl (geblokt) of st (verdoofd ms) mee.
  hitPlayer(actor, playerId, ability, powerPct) {
    if (!this.bridge || typeof this.bridge.applyActorHit !== "function") return null;
    const moves = typeof this.host.moves === "function" ? this.host.moves() : null;
    const guard = moves ? moves.guard(playerId) : null;
    if (guard?.rolling) return { damage: 0, dodged: true, remainingHealth: null, defeated: false };
    const pct = powerPct * (guard ? guard.damagePct : 100) / 100;
    try {
      const outcome = this.bridge.applyActorHit({ worldId: this.worldId, playerId, actorId: actor.id, label: actor.def.displayName, ability,
        attackPower: Math.round((Number(actor.def.attackPower) || 0) * (actor.strength || 1) * pct / 100), level: this.levelOf(actor) });
      if (!outcome) return outcome;
      if (guard?.blocking) outcome.blocked = true;
      if (guard?.blocking && guard.lastMoment) outcome.lastMoment = guard.lastMoment;
      const chance = Number(actor.def.stunChancePct) || 0;
      if (moves && chance > 0 && !outcome.defeated && !guard?.blocking && Math.random() * 100 < chance) {
        outcome.stunMs = moves.stun(playerId, Number(actor.def.stunMs) || 1500);
      }
      return outcome;
    } catch (error) {
      console.error("[actors] aanval op speler mislukt:", error.message);
      return null;
    }
  }

  // ---- Fase 6: groepsbaas ----------------------------------------------------------------------------------

  slamRules(def) {
    const number = (value, fallback, min, max) => (Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback);
    return { everyMs: number(def.slamEveryS, 12, 3, 600) * 1000, warnMs: Math.round(number(def.slamWarnS, 2.5, 0.5, 10) * 1000),
      radiusM: number(def.slamRadiusMm, 4000, 1000, 20000) / 1000, powerPct: number(def.slamPowerPct, 300, 100, 2000) };
  }

  // Geeft true terug zolang de baas met zijn grote klap bezig is (waarschuwing loopt of de klap valt nu).
  stepSlam(actor, target, ability, nowMs, playerList) {
    const rules = this.slamRules(actor.def);
    if (actor.slam) {
      if (nowMs < actor.slam.atMs) { if (actor.anim !== "attack") this.setAnim(actor, "idle"); return true; }
      this.landSlam(actor, ability, rules, nowMs, playerList);
      return true;
    }
    if (!actor.nextSlamAtMs) { actor.nextSlamAtMs = nowMs + rules.everyMs; return false; }
    if (nowMs < actor.nextSlamAtMs) return false;
    // De cirkel komt op de plek van wie hij nu aanvalt; daarna beweegt de cirkel niet meer (wegstappen kan).
    actor.slam = { x: r2(target.x), z: r2(target.z), r: rules.radiusM, atMs: nowMs + rules.warnMs };
    actor.nextSlamAtMs = nowMs + rules.warnMs + rules.everyMs;
    actor.path = [];
    actor.rev += 1;
    this.emitEvent({ e: "slam", id: actor.id, x: actor.slam.x, z: actor.slam.z, r: actor.slam.r, ms: rules.warnMs }, actor.x, actor.z, actor);
    return true;
  }

  // Het raakmoment: de server kijkt wie er nu in de cirkel staat. Wie eruit stapte, krijgt niets.
  landSlam(actor, ability, rules, nowMs, playerList) {
    const slam = actor.slam;
    actor.slam = null;
    actor.anim = "attack";
    actor.animUntilMs = nowMs + ATTACK_ANIM_MS;
    actor.nextAttackAtMs = nowMs + Math.max(100, ability.cooldownMs);
    actor.rev += 1;
    this.perf.slams = (this.perf.slams || 0) + 1;
    this.emitEvent({ e: "slamhit", id: actor.id, x: slam.x, z: slam.z, r: slam.r }, actor.x, actor.z, actor);
    for (const player of playerList || []) {
      if (player.defeated || player.safe) continue;
      if (actor.group && !this.canSeeGroup(actor.group, player.id)) continue;
      if (Math.hypot(player.x - slam.x, player.z - slam.z) > slam.r) continue;
      const outcome = this.hitPlayer(actor, player.id, ability, rules.powerPct);
      if (!outcome) continue;
      actor.contributors.add(player.id);
      this.emitEvent(Object.assign({ e: "attack", id: actor.id, target: player.id, amount: outcome.damage, remainingHealth: outcome.remainingHealth, defeated: outcome.defeated === true, sl: 1 }, moveMarks(outcome)), actor.x, actor.z, actor);
    }
  }

  // De waarschuwing stopt (baas loopt terug of is verslagen): de rode cirkel moet bij iedereen weg.
  cancelSlam(actor) {
    if (!actor.slam) return;
    actor.slam = null;
    actor.rev += 1;
    this.emitEvent({ e: "slam", id: actor.id, off: 1 }, actor.x, actor.z, actor);
  }

  // Fase 6: wie een speler geneest die met een vijand vecht, doet zelf ook mee (beloning en quest-telling).
  creditHelper(helperId, playerId) {
    if (!helperId || !playerId || helperId === playerId) return 0;
    let count = 0;
    for (const actor of this.actors.values()) {
      if (actor.escort || actor.state !== "engage") continue;
      if (actor.targetPlayerId !== playerId && !actor.contributors.has(playerId)) continue;
      if (actor.group && !this.canSeeGroup(actor.group, helperId)) continue;
      if (!actor.contributors.has(helperId)) { actor.contributors.add(helperId); count += 1; }
    }
    return count;
  }

  // Fase 5: af en toe een sterkere (meer levens, harder, meer XP en een schild). Elke keer dat hij terugkomt opnieuw gegooid.
  rollElite(actor) {
    const spawn = actor.spawn || {};
    const chance = Number(spawn.eliteChancePct) || 0;
    actor.elite = !actor.group && !actor.escort && chance > 0 && Math.random() * 100 < chance;
    actor.shieldDownUntilMs = 0;
    actor.shieldHp = null;
    actor.shieldGone = false;
    actor.slam = null;
    actor.nextSlamAtMs = 0;
    this.setStrength(actor);
  }

  // Fase 6 (Kevin 11-11): level = sterkte. Level 1 = de kaart zoals hij is (100 %), level 2 = 200 %, ... level 10 = 1000 %:
  // zoveel keer de levens, de kracht en de XP. Een sterkere van een plek telt er bovenop (level 2 x 200 % = 4).
  // Een groepsbaas heeft daarnaast extra leven. Gooit niet opnieuw (ook goed na een nieuwe build).
  setStrength(actor) {
    const def = actor.def || {};
    const cardLevel = actor.escort ? 1 : Math.max(1, Math.min(10, Math.round(Number(def.level) || 1)));
    actor.strength = cardLevel * (actor.elite ? Math.max(1, (Number(actor.spawn?.eliteStrengthPct) || 200) / 100) : 1);
    const boss = def.groupBoss === true ? Math.max(100, Number(def.bossHealthPct) || 300) / 100 : 1;
    actor.hpMax = Math.max(1, Math.round((Number(def.healthMax) || 1) * actor.strength * boss));
  }

  // Het level dat voor zijn naam staat en waar iedereen bij schaling als telt.
  levelOf(actor) {
    return Math.max(1, Math.round(actor.strength || 1));
  }

  // Een sterkere vijand of een baas (Altijd een schild) heeft een schild; vak 2 of 3 breekt het even.
  shielded(actor) {
    return actor.kind === "actor" && !actor.escort && (actor.elite === true || actor.def?.shieldAlways === true);
  }

  shieldUp(actor, nowMs = this.lastStepAtMs) {
    return this.shielded(actor) && !actor.shieldGone && nowMs >= (actor.shieldDownUntilMs || 0);
  }

  shieldRules() {
    const combat = this.combatSettings || {};
    const autoPct = Number.isFinite(Number(combat.shieldAutoPct)) ? Math.max(0, Math.min(100, Number(combat.shieldAutoPct))) : 25;
    // Kevin 30-11: hoeveel vak 2/3 van zijn schade aan het blauwe schild doet. Grootte en terugkomen staan per vijand.
    const skillPct = Number.isFinite(Number(combat.shieldSkillPct)) ? Math.max(0, Math.min(100, Number(combat.shieldSkillPct))) : 100;
    return { autoPct, skillPct };
  }

  // Kevin 30-11: per vijand: grootte (% van zijn levens) en na hoeveel ms het terugkomt (0 = niet, pas na respawn).
  shieldMaxOf(actor) {
    const pct = Number.isFinite(Number(actor.def?.shieldPct)) ? Math.max(1, Math.min(500, Number(actor.def.shieldPct))) : 30;
    return Math.max(1, Math.round((actor.hpMax || 1) * pct / 100));
  }

  shieldBackMsOf(actor) {
    const seconds = Number(actor.def?.shieldBackS);
    return Number.isFinite(seconds) ? Math.max(0, Math.min(600, seconds)) * 1000 : 15000;
  }

  shieldPoints(actor, nowMs = this.lastStepAtMs) {
    if (!this.shieldUp(actor, nowMs)) return 0;
    const max = this.shieldMaxOf(actor);
    return actor.shieldHp === null || actor.shieldHp === undefined ? max : Math.max(0, Math.min(max, actor.shieldHp));
  }

  // Fase 5: zit er een muur of obstakel tussen aanvaller en doel? Alleen op het moment van gebruik (gemeten).
  lineBlocked(ax, az, bx, bz, ay = null) {
    const startedAt = performance.now();
    const blocked = lineOfSightBlocked(this.worldContextRef, ax, az, bx, bz, ay);
    const ms = performance.now() - startedAt;
    this.perf.losChecks += 1;
    if (blocked) this.perf.losBlocked += 1;
    this.perf.losMaxMs = Math.max(this.perf.losMaxMs, ms);
    this.perf.losAvgMs = this.perf.losAvgMs ? this.perf.losAvgMs * 0.95 + ms * 0.05 : ms;
    return blocked;
  }

  respawnActor(actor, nowMs) {
    actor.pendingHit = null;
    actor.occurrence += 1;
    actor.id = actor.spawnKey + ":" + actor.occurrence;
    actor.state = "idle";
    this.rollElite(actor);
    actor.hp = actor.hpMax;
    // Kevin 16-11: terug op zijn plek (een route begint weer bij punt 1); een volger naast zijn leider als die leeft.
    if (actor.spawnHome) actor.home = { x: actor.spawnHome.x, z: actor.spawnHome.z };
    const leader = actor.leaderKey ? this.actors.get(actor.leaderKey) : null;
    if (leader && leader.state !== "dead" && actor.followOffset) actor.home = { x: leader.x + actor.followOffset.x, z: leader.z + actor.followOffset.z };
    actor.routeIndex = null; actor.segFrom = null; actor.waitClip = null;
    actor.x = actor.home.x; actor.z = actor.home.z; actor.y = this.groundYAt(actor.x, actor.z);
    if (Number.isFinite(actor.homeRy)) actor.ry = actor.homeRy;
    actor.path = []; actor.pathGoal = null; actor.targetPlayerId = null; actor.patrolIndex = 0; actor.pauseUntilMs = 0;
    actor.nextPathAtMs = 0;
    actor.contributors = new Set();
    actor.anim = "idle";
    actor.nextAttackAtMs = nowMs + 1000;
    actor.rev += 1;
    this.persistState(actor.spawnKey, actor.occurrence, "alive", null);
    this.emitEvent({ e: "respawn", id: actor.id }, actor.x, actor.z, actor);
  }

  respawnResource(resource) {
    resource.occurrence += 1;
    resource.id = resource.spawnKey + ":" + resource.occurrence;
    resource.available = true;
    resource.respawnAtMs = 0;
    resource.rev += 1;
    this.persistState(resource.spawnKey, resource.occurrence, "alive", null);
  }

  // ---- spelersacties (aangeroepen door node03 binnen runOperation) ------------------------------------------

  // ctx: { playerId, classId, x, z (m), y?, safe, attackPower, nowMs, operationId, ability?, auto? }. Puur: verandert het geheugen niet.
  // Fase 5: zonder ability = de auto-aanval van de klasse (vak 1, eigen wachttijd hier). Met ability = een vaardigheid van vak 2/3
  // (wachttijd per vaardigheid regelt node03); die breekt het schild van een sterkere vijand.
  planPlayerAttack(ctx) {
    const section = this.ensureBuild(ctx.nowMs);
    const { entry: actor, stale } = this.findByInstanceId(ctx.targetId);
    if (!section || !actor || actor.kind !== "actor") throw httpError(404, "Vijand niet gevonden.");
    // Stap 8: een begeleide NPC is een vriend.
    if (actor.escort) throw httpError(409, "Dit is geen vijand.", "NOT_AN_ENEMY");
    // Stap 5: wie een quest-vijand niet mag zien, kan hem ook niet raken.
    if (actor.group && !this.canSeeGroup(actor.group, ctx.playerId)) throw httpError(404, "Vijand niet gevonden.");
    const label = this.labelOf(actor);
    if (stale || actor.state === "dead") return { plan: null, result: { action: "attack", targetId: ctx.targetId, message: label + " is al verslagen.", events: [], stop: true } };
    if (ctx.safe || this.pointIsSafe(actor.x, actor.z)) throw httpError(409, "Hier kun je niet vechten (veilig gebied).", "SAFE_AREA");
    const auto = !ctx.ability;
    const ability = ctx.ability || playerAbilityFromSection(section, ctx.classId || null);
    // Het bereik loopt van botsrand tot botsrand. De vijand-AI telt de
    // spelersradius ook mee; doe dat hier eveneens zodat beide kanten elkaar
    // kunnen raken wanneer een vijand op zijn maximale aanvalsafstand staat.
    const reachMm = ability.rangeMm + PLAYER_RADIUS_MM + actor.def.radiusMm + RANGE_SLACK_MM;
    if (!withinRangeMm(mm(ctx.x), mm(ctx.z), mm(actor.x), mm(actor.z), reachMm)) {
      const error = httpError(400, "Target is te ver weg voor attack.", "TARGET_OUT_OF_RANGE");
      error.details = { range: meters(ability.rangeMm), radius: meters(actor.def.radiusMm) };
      throw error;
    }
    if (auto) {
      const lastAt = this.playerAttackAtMs.get(ctx.playerId) || 0;
      const waitMs = lastAt + ability.cooldownMs - ctx.nowMs;
      if (waitMs > 0) return { plan: null, result: { action: "attack", targetId: actor.id, message: "Nog even wachten.", cooldownMs: waitMs, events: [] } };
    }
    if (this.lineBlocked(ctx.x, ctx.z, actor.x, actor.z, Number.isFinite(Number(ctx.y)) ? Number(ctx.y) : null)) {
      throw httpError(409, "Er zit iets tussen jou en " + label + ".", "NO_LINE_OF_SIGHT");
    }
    const plan = this.hitPlan(ctx, section, actor, ability, auto, 100);
    // Kevin 10-11: een vaardigheid met "Raakt iedereen binnen bereik" raakt ook de rest in de ring om je heen (minder schade).
    if (ability.hitsAll === true) plan.splash = this.splashPlans(ctx, section, actor, ability, auto);
    this.pending.set(ctx.operationId, plan);
    return { plan, result: null };
  }

  // Eén geraakte vijand: schade (factorPct van de volle schade), schild, buit en XP. Puur: verandert het geheugen niet.
  hitPlan(ctx, section, actor, ability, auto, factorPct) {
    // Fase 6: met schaling telt de speler als het level van deze vijand (ctx.fight geeft zijn kracht op dat level en
    // het voordeel of nadeel van het levelverschil). Zonder ctx.fight: de kracht die is meegegeven.
    const fight = typeof ctx.fight === "function" ? ctx.fight(this.levelOf(actor)) : null;
    let damage = computeDamage(ability, fight ? fight.attackPower : ctx.attackPower, actor.def.armor);
    if (fight && fight.edgePct) damage = Math.max(1, Math.round(damage * (100 + fight.edgePct) / 100));
    if (factorPct !== 100) damage = Math.max(1, Math.round(damage * factorPct / 100));
    const shieldUp = this.shieldUp(actor, ctx.nowMs);
    const rules = this.shieldRules();
    // Kevin 30-11: schild = blauwe balk die eerst leeg moet. Vak 1 doet autoPct van zijn schade aan het schild, vak 2/3
    // skillPct. Gaat het schild kapot, dan gaat wat er over is naar de levens. Daarna komt het na een tijd vol terug.
    const shieldMax = shieldUp ? this.shieldMaxOf(actor) : 0;
    let shieldAfter = shieldUp ? this.shieldPoints(actor, ctx.nowMs) : 0;
    let shieldDamage = 0;
    let shieldBreak = false;
    if (shieldAfter > 0) {
      const onShield = Math.round(damage * (auto ? rules.autoPct : rules.skillPct) / 100);
      if (onShield < shieldAfter) {
        shieldDamage = onShield;
        shieldAfter -= onShield;
        damage = 0;
      } else {
        shieldDamage = shieldAfter;
        damage = Math.round(damage * (1 - shieldAfter / onShield));
        shieldAfter = 0;
        shieldBreak = true;
      }
    }
    const hpAfter = Math.max(0, actor.hp - damage);
    const killed = hpAfter === 0;
    const rewards = [];
    if (killed) {
      const playerIds = Array.from(new Set(Array.from(actor.contributors).concat(ctx.playerId))).sort();
      for (const playerId of playerIds) {
        rewards.push({
          playerId,
          claimKey: actor.id + "|" + playerId,
          items: actor.def.lootTableId ? rollLoot(section.lootTables, actor.def.lootTableId, lootSeed(this.buildId, actor.id, playerId)) : [],
          xp: Math.max(0, Math.round((Number(actor.def.xpReward) || 0) * (actor.strength || 1)))
        });
      }
    }
    return {
      kind: "attack", instanceId: actor.id, actorId: actor.def.actorId, x: actor.x, z: actor.z, spawnKey: actor.spawnKey, occurrence: actor.occurrence, playerId: ctx.playerId,
      damage, hpAfter, killed, respawnAtMs: killed ? ctx.nowMs + (actor.group ? QUEST_CORPSE_MS : scaledRespawnMs(actor.def.respawnMs, this.respawnRatePct)) : null, rewards, buildId: this.buildId, label: this.labelOf(actor),
      auto, abilityId: ability.abilityId || null, shieldUp, shieldBreak, shieldBackMs: this.shieldBackMsOf(actor), shieldAfter, shieldMax, shieldDamage,
      questSpawn: actor.group ? { groupId: actor.group.id, questId: actor.group.questId, spawnId: actor.group.spawnId } : null
    };
  }

  // Kevin 10-11: de andere vijanden binnen bereik van de speler (dichtstbij eerst, hooguit SPLASH_MAX), niet achter een muur.
  splashPlans(ctx, section, main, ability, auto) {
    const pct = Number.isFinite(Number(ability.othersPct)) ? Math.max(0, Math.min(100, Number(ability.othersPct))) : 50;
    if (pct <= 0) return [];
    const y = Number.isFinite(Number(ctx.y)) ? Number(ctx.y) : null;
    const near = [];
    for (const actor of this.actors.values()) {
      if (actor === main || actor.escort || actor.state === "dead") continue;
      if (actor.group && !this.canSeeGroup(actor.group, ctx.playerId)) continue;
      const reachMm = ability.rangeMm + actor.def.radiusMm + RANGE_SLACK_MM;
      if (!withinRangeMm(mm(ctx.x), mm(ctx.z), mm(actor.x), mm(actor.z), reachMm)) continue;
      if (this.pointIsSafe(actor.x, actor.z)) continue;
      near.push({ actor, d: Math.hypot(actor.x - ctx.x, actor.z - ctx.z) });
    }
    near.sort((a, b) => a.d - b.d || a.actor.id.localeCompare(b.actor.id));
    const plans = [];
    for (const { actor } of near) {
      if (plans.length >= SPLASH_MAX) break;
      if (this.lineBlocked(ctx.x, ctx.z, actor.x, actor.z, y)) continue;
      plans.push(this.hitPlan(ctx, section, actor, ability, auto, pct));
    }
    return plans;
  }

  // Fase 5: de naam zoals spelers hem zien (een sterkere heet "Sterke …").
  labelOf(actor) {
    return (actor.elite ? "Sterke " : "") + actor.def.displayName;
  }

  // Fase 5: de dichtstbijzijnde levende vijand binnen bereik die deze speler mag zien (vaardigheid zonder gekozen doel).
  nearestEnemy(playerId, x, z, rangeMm) {
    let best = null;
    let bestD = Infinity;
    for (const actor of this.actors.values()) {
      if (actor.escort || actor.state === "dead") continue;
      if (actor.group && !this.canSeeGroup(actor.group, playerId)) continue;
      const d = Math.hypot(actor.x - x, actor.z - z);
      if (d * 1000 > rangeMm + actor.def.radiusMm + RANGE_SLACK_MM || d >= bestD) continue;
      best = actor;
      bestD = d;
    }
    return best ? best.id : null;
  }

  planGather(ctx) {
    const section = this.ensureBuild(ctx.nowMs);
    const { entry: resource, stale } = this.findByInstanceId(ctx.targetId);
    if (!section || !resource || resource.kind !== "resource") throw httpError(404, "Grondstof niet gevonden.");
    const label = resource.def.displayName;
    if (stale || !resource.available) return { plan: null, result: { action: "gather", targetId: ctx.targetId, message: label + " is op. Kom later terug.", events: [] } };
    // Stap 5: Ieder zijn eigen: voor jou weg tot Terug na, anderen zien en oogsten hem nog.
    const personal = resource.def.gatherMode === "personal";
    if (personal && (resource.takenBy?.get(ctx.playerId) || 0) > ctx.nowMs) return { plan: null, result: { action: "gather", targetId: ctx.targetId, message: label + " heb je al geoogst. Kom later terug.", events: [] } };
    const reachMm = resource.def.gatherRangeMm + resource.def.radiusMm + RANGE_SLACK_MM;
    if (!withinRangeMm(mm(ctx.x), mm(ctx.z), mm(resource.x), mm(resource.z), reachMm)) {
      const error = httpError(400, "Target is te ver weg voor gather.", "TARGET_OUT_OF_RANGE");
      error.details = { range: meters(resource.def.gatherRangeMm), radius: meters(resource.def.radiusMm) };
      throw error;
    }
    const plan = {
      kind: "gather", instanceId: resource.id, resourceId: resource.def.resourceId, x: resource.x, z: resource.z, spawnKey: resource.spawnKey, occurrence: resource.occurrence, playerId: ctx.playerId,
      claimKey: personal ? resource.id + "|" + ctx.playerId + "|" + ctx.operationId : resource.id,
      items: rollLoot(section.lootTables, resource.def.lootTableId, lootSeed(this.buildId, personal ? resource.id + "|" + ctx.operationId : resource.id, ctx.playerId)),
      respawnAtMs: ctx.nowMs + scaledRespawnMs(resource.def.respawnMs, this.respawnRatePct), buildId: this.buildId, label, personal,
      eventKey: personal ? resource.id + ":" + ctx.operationId : resource.id,
      // Fase 9: beroep, niveau en beroeps-XP (de server controleert het niveau voor er iets gebeurt).
      profession: resource.def.professionId ? { id: resource.def.professionId, level: Math.max(1, Number(resource.def.professionLevel) || 1),
        xp: Math.max(0, Number(resource.def.professionXp) || 0) } : null
    };
    this.pending.set(ctx.operationId, plan);
    return { plan, result: null };
  }

  dropPending(operationId) {
    this.pending.delete(operationId);
  }

  // Na COMMIT: pas nu verandert de vijand/grondstof in het geheugen.
  applyPending(operationId, nowMs = Date.now()) {
    const plan = this.pending.get(operationId);
    this.pending.delete(operationId);
    if (!plan) return;
    if (plan.kind === "gather") {
      const resource = this.resources.get(plan.spawnKey);
      if (!resource || resource.occurrence !== plan.occurrence || plan.claimed === false) return;
      if (plan.personal) {
        if (!resource.takenBy) resource.takenBy = new Map();
        resource.takenBy.set(plan.playerId, plan.respawnAtMs);
        this.emitEvent({ e: "gathered", id: resource.id, by: plan.playerId }, resource.x, resource.z, resource, plan.playerId);
        return;
      }
      resource.available = false;
      resource.respawnAtMs = plan.respawnAtMs;
      resource.rev += 1;
      this.emitEvent({ e: "gathered", id: resource.id, by: plan.playerId }, resource.x, resource.z, resource);
      return;
    }
    if (plan.auto !== false) this.playerAttackAtMs.set(plan.playerId, nowMs);
    this.applyHit(plan, nowMs, false);
    // Kevin 10-11: de andere vijanden in de ring (sp = geraakt door de ring, de game toont daar alleen een flits).
    for (const hit of Array.isArray(plan.splash) ? plan.splash : []) this.applyHit(hit, nowMs, true);
  }

  applyHit(plan, nowMs, splash) {
    const actor = this.actors.get(plan.spawnKey);
    if (!actor || actor.occurrence !== plan.occurrence || actor.state === "dead") return;
    actor.hp = plan.hpAfter;
    // Fase 5: een vaardigheid brak het schild; het komt na een tijdje terug (step).
    if (plan.shieldBreak && !plan.killed) {
      actor.shieldHp = null;
      if (plan.shieldBackMs > 0) actor.shieldDownUntilMs = nowMs + plan.shieldBackMs;
      else actor.shieldGone = true;
    }
    else if (plan.shieldUp && !plan.killed) actor.shieldHp = plan.shieldAfter;
    actor.contributors.add(plan.playerId);
    actor.rev += 1;
    if (plan.killed) {
      actor.slam = null;
      actor.nextSlamAtMs = 0;
      actor.pendingHit = null;
      actor.state = "dead";
      actor.anim = "dead";
      actor.respawnAtMs = plan.respawnAtMs;
      actor.path = [];
      actor.targetPlayerId = null;
      if (actor.group) {
        const spec = actor.group.actors.find((entry) => entry.key === actor.spawnKey);
        if (spec) spec.dead = true;
        this.persistQuestGroup(actor.group);
      }
      this.emitEvent(Object.assign({ e: "death", id: actor.id, by: plan.playerId, amount: plan.damage, ab: plan.abilityId, sk: plan.auto === false ? 1 : 0 }, splash ? { sp: 1 } : null), actor.x, actor.z, actor);
      return;
    }
    this.emitEvent(Object.assign({ e: "hit", id: actor.id, by: plan.playerId, amount: plan.damage, hp: actor.hp, ab: plan.abilityId, sk: plan.auto === false ? 1 : 0,
      sh: plan.shieldUp && !plan.shieldBreak ? 1 : 0, sb: plan.shieldBreak ? 1 : 0 }, plan.shieldUp && !plan.shieldBreak ? { sv: plan.shieldAfter } : null,
      plan.shieldDamage > 0 ? { sa: plan.shieldDamage } : null, splash ? { sp: 1 } : null), actor.x, actor.z, actor);
    // Werkbank Fase 10: een wild dier slaat niet terug maar rent weg van wie hem sloeg.
    if (actor.def.behavior === "flee") {
      actor.fleeFromId = plan.playerId; actor.fleeUntilMs = nowMs + FLEE_MS; actor.fleeRepickAtMs = 0;
      return;
    }
    // Stap 8: wie een vijand slaat die de begeleide NPC aanvalt, trekt hem naar zich toe (zo bescherm je hem).
    if (actor.state !== "return" && (actor.state !== "engage" || actor.targetEscort)) this.engage(actor, plan.playerId);
  }

  // ---- naar de clients ------------------------------------------------------------------------------------

  // Ieder zijn eigen: is deze grondstof voor deze speler nu op?
  takenFor(entry, playerId, nowMs = this.lastStepAtMs) {
    return Boolean(entry.takenBy && playerId && (entry.takenBy.get(playerId) || 0) > nowMs);
  }

  encode(entry, viewerId = null, nowMs = this.lastStepAtMs) {
    if (entry.kind === "resource") {
      const out = { id: entry.id, k: "r", d: entry.def.resourceId, x: r2(entry.x), y: r2(entry.y), z: r2(entry.z), s: entry.available && !this.takenFor(entry, viewerId, nowMs) ? "i" : "d" };
      // Kevin 10-11: alleen meesturen als de grondstof gedraaid of gekanteld is (r in radialen, tx/tz in graden).
      if (entry.ry) out.r = Math.round(entry.ry * 100) / 100;
      if (entry.tx) out.tx = entry.tx;
      if (entry.tz) out.tz = entry.tz;
      return out;
    }
    const s = entry.state === "dead" ? "d" : entry.anim === "attack" ? "a" : entry.anim === "walk" ? "w" : "i";
    // Werkbank Fase 10: een NPC die rondloopt (d = NPC-ID; de game toont hem hier en niet op zijn vaste plek).
    // Kevin 16-11: c = de animatie die hij speelt terwijl hij op een routepunt wacht.
    if (entry.kind === "npc") return { id: entry.id, k: "n", d: entry.npcId, x: r2(entry.x), y: r2(entry.y), z: r2(entry.z), r: Math.round(entry.ry * 100) / 100, s, ...(entry.waitClip && s === "i" ? { c: entry.waitClip } : {}) };
    // Stap 8: een begeleide NPC (d = NPC-ID; de game toont zijn eigen model en verbergt hem op zijn vaste plek).
    if (entry.escort) return { id: entry.id, k: "e", d: entry.npcId, x: r2(entry.x), y: r2(entry.y), z: r2(entry.z), r: Math.round(entry.ry * 100) / 100, hp: entry.hp, hm: entry.hpMax, s };
    const out = { id: entry.id, k: "a", d: entry.def.actorId, x: r2(entry.x), y: r2(entry.y), z: r2(entry.z), r: Math.round(entry.ry * 100) / 100, hp: entry.hp, hm: entry.hpMax, s };
    // Fase 5: een sterkere (el) en of zijn schild nu staat (sh). Alleen meesturen als het zo is.
    if (entry.elite) out.el = 1;
    // Kevin 16-11: een vijand op zijn route wacht met zijn eigen animatie.
    if (entry.waitClip && s === "i") out.c = entry.waitClip;
    // Kevin 10-11: hoeveel sterker (x100), voor het cijfer voor de naam (200 % = 2).
    if ((entry.strength || 1) !== 1) out.st = Math.round(entry.strength * 100);
    if (entry.state !== "dead" && this.shieldUp(entry, nowMs)) { out.sh = 1; out.sv = this.shieldPoints(entry, nowMs); }
    // Fase 6: de rode cirkel van een groepsbaas die nu loopt ([x, z, straal, ms tot de klap]), ook voor wie net (opnieuw) verbindt.
    if (entry.slam && entry.state !== "dead") out.sl = [entry.slam.x, entry.slam.z, entry.slam.r, Math.max(0, Math.round(entry.slam.atMs - nowMs))];
    return out;
  }

  sendSnapshots(nowMs) {
    const connections = this.host.connections(this.worldId);
    if (!connections.length) return;
    const positions = new Map();
    for (const state of this.host.playerStates(this.worldId)) {
      if (state?.player_id) positions.set(state.player_id, state);
    }
    // Raster van AOI_M: per speler alleen de 3x3 vakken om hem heen bekijken in plaats van de hele wereld
    // (dubbel zoveel content en 100 spelers = anders 100x alles, 10x per seconde).
    const grid = new Map();
    const addToGrid = (entry) => {
      const key = Math.floor(entry.x / AOI_M) + ":" + Math.floor(entry.z / AOI_M);
      let list = grid.get(key);
      if (!list) { list = []; grid.set(key, list); }
      list.push(entry);
    };
    for (const entry of this.actors.values()) addToGrid(entry);
    for (const entry of this.resources.values()) addToGrid(entry);
    for (const entry of this.walkers.values()) addToGrid(entry);
    const liveIds = new Set();
    for (const connection of connections) {
      liveIds.add(connection.id);
      const position = positions.get(connection.player?.id);
      if (!position) continue;
      let sent = this.sentByConnection.get(connection.id);
      if (!sent) { sent = { sigs: new Map(), lastFullAtMs: 0 }; this.sentByConnection.set(connection.id, sent); }
      const full = nowMs - sent.lastFullAtMs >= FULL_SNAPSHOT_MS;
      const px = Number(position.x); const pz = Number(position.z);
      const viewerId = connection.player?.id || null;
      const actors = [];
      const nearIds = new Set();
      const near = [];
      const cx = Math.floor(px / AOI_M);
      const cz = Math.floor(pz / AOI_M);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const list = grid.get((cx + dx) + ":" + (cz + dz));
        if (list) for (const entry of list) near.push(entry);
      }
      for (const entry of near) {
        if (Math.abs(entry.x - px) > AOI_M || Math.abs(entry.z - pz) > AOI_M) continue;
        // Stap 5: een quest-vijand gaat alleen naar wie hem mag zien.
        if (entry.group && !this.canSeeGroup(entry.group, viewerId)) continue;
        nearIds.add(entry.id);
        const sig = entry.rev + ":" + entry.id + (entry.takenBy && this.takenFor(entry, viewerId, nowMs) ? ":t" : "");
        if (!full && sent.sigs.get(entry.id) === sig) continue;
        sent.sigs.set(entry.id, sig);
        actors.push(this.encode(entry, viewerId, nowMs));
      }
      const gone = [];
      for (const id of Array.from(sent.sigs.keys())) {
        if (!nearIds.has(id)) { sent.sigs.delete(id); gone.push(id); }
      }
      if (full) sent.lastFullAtMs = nowMs;
      if (!full && !actors.length && !gone.length) continue;
      this.host.send(connection, { type: "actor:snapshot", buildId: this.buildId, serverTimeMs: nowMs, full, actors, gone });
      this.perf.snapshotsSent += 1;
    }
    for (const id of Array.from(this.sentByConnection.keys())) {
      if (!liveIds.has(id)) this.sentByConnection.delete(id);
    }
  }

  // entry: de vijand/grondstof (quest-vijand: alleen naar wie hem mag zien). only: alleen naar deze speler.
  emitEvent(event, x, z, entry = null, only = null) {
    if (!this.worldId) return;
    const connections = this.host.connections(this.worldId);
    if (!connections.length) return;
    const positions = new Map();
    for (const state of this.host.playerStates(this.worldId)) if (state?.player_id) positions.set(state.player_id, state);
    const payload = Object.assign({ type: "actor:event", serverTimeMs: Date.now() }, event);
    for (const connection of connections) {
      if (only && connection.player?.id !== only) continue;
      if (entry?.group && !this.canSeeGroup(entry.group, connection.player?.id)) continue;
      const position = positions.get(connection.player?.id);
      const isTarget = event.target && connection.player?.id === event.target;
      if (!isTarget && (!position || Math.abs(Number(position.x) - x) > AOI_M || Math.abs(Number(position.z) - z) > AOI_M)) continue;
      this.host.send(connection, payload);
    }
  }

  // Quest Builder (Kevin 5-11): waar levende vijanden (of beschikbare grondstoffen) van deze soort nu zijn, voor de ⭐ op de kaart.
  // viewerId: alleen wat die speler mag zien (quest-vijanden, Ieder zijn eigen).
  livePositions(kind, defId, viewerId = null) {
    const list = [];
    const resource = kind === "resource";
    for (const entry of (resource ? this.resources : this.actors).values()) {
      if ((resource ? entry.def?.resourceId : entry.def?.actorId) !== defId) continue;
      if (resource ? !entry.available || this.takenFor(entry, viewerId) : entry.state === "dead") continue;
      if (entry.group && !this.canSeeGroup(entry.group, viewerId)) continue;
      list.push({ id: entry.id, x: entry.x, z: entry.z });
    }
    return list;
  }

  // Stap 5: waar de levende vijanden van deze verschijning zijn die deze speler ziet (voor de ⭐ op de kaart).
  questSpawnPositions(questId, spawnId, viewerId) {
    const list = [];
    for (const group of this.questGroups.values()) {
      if (group.questId !== questId || group.spawnId !== spawnId || !this.canSeeGroup(group, viewerId)) continue;
      for (const spec of group.actors) {
        const actor = spec.dead ? null : this.actors.get(spec.key);
        if (actor && actor.state !== "dead") list.push({ id: actor.id, x: actor.x, z: actor.z });
      }
    }
    return list;
  }

  // ---- Stap 5: quest-vijanden (Als → Dan: Laat verschijnen) ---------------------------------------------------

  partyOf(playerId) {
    try { return typeof this.host.partyOf === "function" ? this.host.partyOf(playerId) || null : null; } catch { return null; }
  }

  // De ene servercheck: mag deze speler deze groep zien (en dus raken, en wordt hij erdoor aangevallen)?
  // Iedereen: ja. Wie hem liet verschijnen of er zelf aan meedoet (members): ja, ook na groep verlaten (niets wordt gekopieerd).
  // Voor de groep: ook wie nu in die groep zit.
  canSeeGroup(group, playerId) {
    if (!group || !playerId) return false;
    if (group.audience === "all") return true;
    if (group.members.has(playerId)) return true;
    return group.ownerKind === "party" && Boolean(group.ownerId) && this.partyOf(playerId) === group.ownerId;
  }

  canSeeGroupId(groupId, playerId) {
    const group = this.questGroups.get(groupId);
    return group ? this.canSeeGroup(group, playerId) : false;
  }

  // Een groep van deze verschijning die deze speler al ziet (dan komt er geen tweede).
  findQuestGroup(questId, spawnId, playerId) {
    for (const group of this.questGroups.values()) {
      if (group.questId === questId && group.spawnId === spawnId && !group.escort?.dead && this.canSeeGroup(group, playerId)) return group;
    }
    return null;
  }

  // { worldId, questId, spawnId, stepId, ruleId, audience, despawn, playerId, actorId, count, center: { x, z }, around: meters }
  // Ziet de speler al een groep van deze verschijning, dan doet hij daaraan mee (geen dubbele groep). -> { group, created } | null
  spawnQuestGroup(request, nowMs = Date.now()) {
    if (!this.section || request.worldId !== this.worldId) this.ensureBuild(nowMs);
    if (!this.section || !this.worldId || (request.worldId && request.worldId !== this.worldId)) return null;
    const def = this.section.archetypes?.[request.actorId];
    if (!def || !request.playerId) return null;
    const existing = this.findQuestGroup(request.questId, request.spawnId, request.playerId);
    if (existing) {
      // Meedoen (gebeurt 1× per keer dat iemand de stap binnenkomt): altijd opslaan, zo staat hij zeker in de database.
      existing.members.add(request.playerId);
      existing.seen.set(request.playerId, nowMs);
      this.persistQuestGroup(existing);
      return { group: existing, created: false };
    }
    const audience = request.audience === "player" || request.audience === "all" ? request.audience : "group";
    const partyId = audience === "group" ? this.partyOf(request.playerId) : null;
    this.questSeq += 1;
    const id = "g" + nowMs.toString(36) + this.questSeq.toString(36);
    const group = {
      id, questId: request.questId, spawnId: request.spawnId, stepId: request.stepId || null, ruleId: request.ruleId || null, audience,
      ownerKind: audience === "all" ? null : partyId ? "party" : "player", ownerId: audience === "all" ? null : partyId || request.playerId,
      despawn: request.despawn === "step" || request.despawn === "logout" ? request.despawn : "quest",
      members: new Set([request.playerId]), seen: new Map([[request.playerId, nowMs]]), loadedAtMs: nowMs, createdAt: new Date(nowMs).toISOString(), actors: []
    };
    const count = Math.max(1, Math.min(10, Math.floor(Number(request.count) || 1)));
    const center = { x: Number(request.center?.x) || 0, z: Number(request.center?.z) || 0 };
    const ring = Math.max(1.5, Number(request.around) || 1.5 + count * 0.6);
    const turn = (nowMs % 360) * (Math.PI / 180);
    for (let index = 0; index < count; index += 1) {
      const angle = turn + (index / count) * Math.PI * 2;
      const point = this.walkablePoint(center, { x: center.x + Math.sin(angle) * ring, z: center.z + Math.cos(angle) * ring }, def.radiusMm);
      group.actors.push({ key: ACTOR_INSTANCE_PREFIX + QUEST_PREFIX + id + "." + index, actorId: def.actorId, x: r2(point.x), z: r2(point.z), dead: false });
    }
    this.questGroups.set(id, group);
    this.restoreQuestActors(new Map(), nowMs, group);
    this.persistQuestGroup(group);
    return { group, created: true };
  }

  // Van het midden naar de plek lopen met dezelfde botsing als spelers: zo staat een vijand nooit in een muur.
  walkablePoint(from, to, radiusMm) {
    const context = this.worldContextRef;
    try {
      const y = this.groundYAt(from.x, from.z);
      const result = resolveMovement({ x: from.x, y, z: from.z }, { x: to.x, y, z: to.z }, { radius: meters(radiusMm || 500), index: context?.walkabilityIndex || null, solids: context?.solidColliders || [] });
      if (Number.isFinite(result?.x) && Number.isFinite(result?.z)) return { x: result.x, z: result.z };
    } catch {}
    return { x: to.x, z: to.z };
  }

  newQuestActor(group, spec, def, nowMs) {
    const actor = {
      kind: "actor", spawnKey: spec.key, occurrence: 1, def, spawn: { spawnId: spec.key.slice(ACTOR_INSTANCE_PREFIX.length), actorId: def.actorId, xMm: mm(spec.x), zMm: mm(spec.z) },
      x: spec.x, z: spec.z, y: this.groundYAt(spec.x, spec.z), ry: 0, home: { x: spec.x, z: spec.z }, patrol: [], group,
      hp: def.healthMax, hpMax: def.healthMax, state: "idle", anim: "idle", animUntilMs: 0,
      targetPlayerId: null, path: [], pathGoal: null, pathFails: 0, patrolIndex: 0, pauseUntilMs: 0, stuck: 0,
      nextAttackAtMs: nowMs + 1000, contributors: new Set(), respawnAtMs: 0, rev: 1
    };
    // Fase 6: ook een quest-vijand heeft het level van zijn kaart.
    this.setStrength(actor);
    actor.hp = actor.hpMax;
    actor.id = actor.spawnKey + ":1";
    return actor;
  }

  // De levende vijanden van de quest-groepen in de actors-lijst (na een nieuwe build: zelfde vijand, nieuwe gegevens).
  restoreQuestActors(previousActors, nowMs, only = null) {
    if (!this.section) return;
    for (const group of only ? [only] : this.questGroups.values()) {
      for (const spec of group.actors) {
        if (spec.dead) continue;
        if (spec.escort) {
          const old = previousActors.get(spec.key);
          const actor = old && old.escort ? old : this.newEscortActor(group, spec, nowMs);
          actor.group = group;
          actor.def = this.escortDef(group.escort?.walk);
          this.actors.set(spec.key, actor);
          continue;
        }
        const def = this.section.archetypes?.[spec.actorId];
        if (!def) continue;
        const old = previousActors.get(spec.key);
        const actor = old && old.def.actorId === def.actorId ? old : this.newQuestActor(group, spec, def, nowMs);
        actor.def = def;
        actor.group = group;
        this.setStrength(actor);
        actor.hp = Math.min(actor.hp, actor.hpMax);
        this.actors.set(spec.key, actor);
      }
    }
  }

  removeQuestGroup(group, reason) {
    for (const spec of group.actors) this.actors.delete(spec.key);
    this.questGroups.delete(group.id);
    if (this.worldId) {
      try { this.host.db.prepare("DELETE FROM quest_spawn_groups WHERE world_id = ? AND group_id = ?").run(this.worldId, group.id); } catch {}
    }
    if (reason === "logout" && typeof this.questReleased === "function") {
      try { this.questReleased(group); } catch (error) { console.error("[actors] quest-regels vrijgeven mislukt:", error.message); }
    }
  }

  // Elke 2 s: wie heeft deze groep nog nodig? Niemand meer (quest of stap klaar, verlaten, of na uitloggen) = weg.
  keepQuestGroups(nowMs) {
    if (!this.questGroups.size || typeof this.questKeeper !== "function") return;
    for (const group of Array.from(this.questGroups.values())) {
      let result = null;
      try { result = this.questKeeper(group); } catch (error) { console.error("[actors] quest-groep controleren mislukt:", error.message); continue; }
      if (!result) continue;
      // Stap 8: een gevallen begeleide NPC blijft even liggen en is dan weg (de nieuwe staat al klaar bij het begin).
      if (group.escort?.dead) { if (nowMs >= (group.escort.deadUntil || 0)) this.removeQuestGroup(group, "dead"); continue; }
      const open = new Set(result.open || []);
      const need = (result.need || []).filter((id) => group.members.has(id));
      // Stap 8: klaar met begeleiden: hij blijft nog even staan (zichtbaar voor wie erbij was) en is dan weg.
      if (group.escort && !need.length) {
        if (!group.escort.leaveAtMs) { group.escort.leaveAtMs = nowMs + ESCORT_LEAVE_MS; const actor = this.escortActor(group); if (actor) { actor.path = []; this.setAnim(actor, "idle"); } }
        if (nowMs >= group.escort.leaveAtMs) this.removeQuestGroup(group, "done");
        continue;
      }
      let changed = false;
      for (const id of Array.from(group.members)) {
        if (!open.has(id)) { group.members.delete(id); group.seen.delete(id); changed = true; }
      }
      let keep = need.length > 0;
      let reason = "done";
      if (keep && (group.despawn === "logout" || group.escort)) {
        keep = need.some((id) => {
          if (this.host.isOnline(id, this.worldId)) { group.seen.set(id, nowMs); return true; }
          return nowMs - (group.seen.get(id) || group.loadedAtMs) < QUEST_LOGOUT_GRACE_MS;
        });
        if (!keep) reason = "logout";
      }
      if (!keep) this.removeQuestGroup(group, reason);
      else if (changed) this.persistQuestGroup(group);
    }
  }

  persistQuestGroup(group) {
    if (!this.worldId) return;
    if (group.escort) this.syncEscortSpec(group);
    try {
      const stamp = new Date().toISOString();
      this.host.db.prepare(`
        INSERT INTO quest_spawn_groups (world_id, group_id, quest_id, spawn_id, step_id, rule_id, audience, owner_kind, owner_id, despawn, members_json, actors_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(world_id, group_id) DO UPDATE SET members_json = excluded.members_json, actors_json = excluded.actors_json, updated_at = excluded.updated_at
      `).run(this.worldId, group.id, group.questId, group.spawnId, group.stepId, group.ruleId, group.audience, group.ownerKind, group.ownerId, group.despawn,
        JSON.stringify(Array.from(group.members)), JSON.stringify(group.actors), group.createdAt, stamp);
    } catch (error) {
      if (!this.questPersistWarned) { this.questPersistWarned = true; console.error("[actors] quest-groep niet opgeslagen:", error.message); }
    }
  }

  loadQuestGroups() {
    let rows = [];
    try { rows = this.host.db.prepare("SELECT * FROM quest_spawn_groups WHERE world_id = ?").all(this.worldId); } catch { return; } // migratie 025 nog niet gedraaid
    const nowMs = Date.now();
    for (const row of rows) {
      let members = [];
      let actors = [];
      try { members = JSON.parse(row.members_json || "[]"); actors = JSON.parse(row.actors_json || "[]"); } catch { continue; }
      this.questGroups.set(row.group_id, {
        id: row.group_id, questId: row.quest_id, spawnId: row.spawn_id, stepId: row.step_id || null, ruleId: row.rule_id || null, audience: row.audience,
        ownerKind: row.owner_kind || null, ownerId: row.owner_id || null, despawn: row.despawn, members: new Set(members), seen: new Map(), loadedAtMs: nowMs,
        createdAt: row.created_at, actors: (Array.isArray(actors) ? actors : []).filter((spec) => spec && typeof spec.key === "string")
      });
      // Stap 8: een begeleide NPC bewaart zijn instellingen bij zichzelf.
      const group = this.questGroups.get(row.group_id);
      const escortSpec = group.actors.find((spec) => spec.escort && typeof spec.escort === "object");
      if (escortSpec) group.escort = escortSpec.escort;
    }
  }

  // ---- Stap 8: begeleiden ---------------------------------------------------------------------------------------

  // Snelheid: volgen = zo snel als een speler loopt; zelf de weg lopen = rustig (je kunt hem bijhouden).
  escortDef(walk) {
    const speed = walk === "lead" ? this.playerSpeed() * 0.6 : this.playerSpeed();
    return { actorId: null, displayName: "", radiusMm: ESCORT_RADIUS_MM, moveSpeedMmPerS: Math.round(speed * 1000), armor: 0, regenEnabled: false, healthMax: 1 };
  }

  // Hoe snel spelers lopen (m/s) en hoeveel sneller met sprinten (instellingen van de wereld).
  playerSpeed(sprint = false) {
    const player = this.worldContextRef?.world?.player || {};
    const speed = Math.max(1, Number(player.moveSpeed) || 6);
    return sprint ? speed * Math.min(10, Math.max(1, Number(player.sprintMultiplier) || 1.6)) : speed;
  }

  escortActor(group) {
    const spec = group?.actors?.find((entry) => entry.escort);
    const actor = spec ? this.actors.get(spec.key) : null;
    return actor && actor.escort ? actor : null;
  }

  newEscortActor(group, spec, nowMs) {
    const x = Number(spec.x) || 0;
    const z = Number(spec.z) || 0;
    const hpMax = Math.max(1, Math.floor(Number(spec.hpMax) || Number(group.escort?.health) || 100));
    const actor = {
      kind: "actor", escort: true, npcId: spec.npcId, spawnKey: spec.key, occurrence: 1, def: this.escortDef(group.escort?.walk),
      spawn: { spawnId: spec.key.slice(ACTOR_INSTANCE_PREFIX.length), actorId: null, xMm: mm(x), zMm: mm(z) },
      x, z, y: this.groundYAt(x, z), ry: 0, home: { x, z }, patrol: [], group,
      hp: Math.max(1, Math.min(hpMax, Math.floor(Number(spec.hp) || hpMax))), hpMax, state: "follow", anim: "idle", animUntilMs: 0,
      targetPlayerId: null, path: [], pathGoal: null, pathFails: 0, patrolIndex: 0, pauseUntilMs: 0, stuck: 0,
      nextAttackAtMs: 0, contributors: new Set(), respawnAtMs: 0, rev: 1, hitAtMs: 0, persistAtMs: nowMs, progressAtMs: nowMs
    };
    actor.id = actor.spawnKey + ":1";
    return actor;
  }

  // Zijn plek en levens in de groep (voor de database en na een nieuwe build).
  syncEscortSpec(group) {
    const spec = group.actors.find((entry) => entry.escort);
    const actor = this.escortActor(group);
    if (!spec || !actor) return;
    spec.x = r2(actor.x); spec.z = r2(actor.z); spec.hp = actor.hp; spec.hpMax = actor.hpMax;
    spec.escort = group.escort;
  }

  // request: { worldId, questId, stepId, objectiveId, playerId, npcId, npcName, health, walk, say, death, deathTo, target: { x, z, points }, home: { x, z } }
  // Eén begeleide NPC per quest en NPC voor wie hem ziet (de groep deelt hem). Komt dezelfde NPC terug in de volgende stap,
  // dan loopt hij gewoon verder (zelfde plek en levens). Vaak aangeroepen: zonder wijziging doet het niets. -> { group, created } | null
  spawnEscort(request, nowMs = Date.now()) {
    if (!this.section || request.worldId !== this.worldId) this.ensureBuild(nowMs);
    if (!this.section || !this.worldId || (request.worldId && request.worldId !== this.worldId)) return null;
    const points = (Array.isArray(request.target?.points) ? request.target.points : []).filter((point) => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.z)));
    if (!request.playerId || !request.npcId || points.length < 3) return null;
    const spawnId = "escort." + request.npcId;
    const config = {
      npcId: request.npcId, npcName: String(request.npcName || request.npcId).slice(0, 80), stepId: request.stepId || null, objectiveId: request.objectiveId || null,
      walk: request.walk === "lead" ? "lead" : "follow", health: Math.max(1, Math.floor(Number(request.health) || 100)),
      death: request.death === "fail" || request.death === "step" ? request.death : "restart", deathTo: request.deathTo || null,
      target: { x: r2(Number(request.target.x) || 0), z: r2(Number(request.target.z) || 0), points: points.map((point) => ({ x: r2(point.x), z: r2(point.z) })) },
      say: String(request.say || "").slice(0, 200),
      fight: request.fight === true, power: Math.max(1, Math.floor(Number(request.power) || 5))
    };
    // Doorgaan met dezelfde NPC kan alleen als hij nog niet weggaat; al aangekomen alleen naar een volgende stap
    // (een nieuwe poging van dezelfde stap krijgt een nieuwe NPC op zijn eigen plek).
    let existing = null;
    for (const group of this.questGroups.values()) {
      if (group.questId !== request.questId || group.spawnId !== spawnId || !group.escort || group.escort.dead || group.escort.leaveAtMs) continue;
      if (group.escort.arrived && group.escort.stepId === config.stepId) continue;
      if (this.canSeeGroup(group, request.playerId)) { existing = group; break; }
    }
    if (existing) {
      let changed = false;
      if (!existing.members.has(request.playerId)) { existing.members.add(request.playerId); changed = true; }
      existing.seen.set(request.playerId, nowMs);
      const actor = this.escortActor(existing);
      if (existing.escort.stepId !== config.stepId || existing.escort.objectiveId !== config.objectiveId) {
        // Volgende stap met dezelfde NPC: hij loopt vanaf hier verder, naar het nieuwe gebied.
        const legStart = actor ? { x: r2(actor.x), z: r2(actor.z) } : existing.escort.legStart;
        existing.escort = Object.assign(config, { legStart, arrived: false, dead: false, leaveAtMs: 0 });
        existing.stepId = config.stepId;
        if (actor) {
          actor.def = this.escortDef(config.walk);
          actor.hpMax = config.health; actor.hp = Math.min(actor.hp, actor.hpMax);
          actor.path = []; actor.pathFails = 0; actor.state = "follow"; actor.rev += 1;
          if (config.say) this.escortSay(actor, existing, config.say);
        }
        changed = true;
      }
      if (changed) this.persistQuestGroup(existing);
      return { group: existing, created: false };
    }
    // Opnieuw na een val: bij het begin van dit stuk (waar de vorige begon), anders op zijn vaste plek (of bij de speler).
    let start = null;
    for (const group of this.questGroups.values()) {
      if (group.questId === request.questId && group.spawnId === spawnId && group.escort?.dead && group.escort.stepId === config.stepId && this.canSeeGroup(group, request.playerId)) start = group.escort.legStart || null;
    }
    if (!start && Number.isFinite(Number(request.home?.x)) && Number.isFinite(Number(request.home?.z))) {
      // Naast zijn vaste plek (niet erin: daar botst hij op zichzelf en vindt hij geen weg), een stap richting het doel.
      const home = { x: Number(request.home.x), z: Number(request.home.z) };
      const dx = config.target.x - home.x; const dz = config.target.z - home.z;
      const length = Math.hypot(dx, dz) || 1;
      start = this.walkablePoint({ x: home.x + (dx / length) * 0.05, z: home.z + (dz / length) * 0.05 }, { x: home.x + (dx / length) * 1.3, z: home.z + (dz / length) * 1.3 }, ESCORT_RADIUS_MM);
    }
    if (!start) {
      const me = this.playersForStep().get(request.playerId) || Array.from(this.host.playerStates(this.worldId) || []).find((state) => state?.player_id === request.playerId);
      if (!me || !Number.isFinite(Number(me.x))) return null;
      start = { x: Number(me.x), z: Number(me.z) };
    }
    const partyId = this.partyOf(request.playerId);
    this.questSeq += 1;
    const id = "e" + nowMs.toString(36) + this.questSeq.toString(36);
    config.legStart = { x: r2(start.x), z: r2(start.z) };
    config.arrived = false; config.dead = false; config.leaveAtMs = 0;
    const group = {
      id, questId: request.questId, spawnId, stepId: config.stepId, ruleId: null, audience: "group",
      ownerKind: partyId ? "party" : "player", ownerId: partyId || request.playerId, despawn: "logout",
      members: new Set([request.playerId]), seen: new Map([[request.playerId, nowMs]]), loadedAtMs: nowMs, createdAt: new Date(nowMs).toISOString(),
      escort: config,
      actors: [{ key: ACTOR_INSTANCE_PREFIX + QUEST_PREFIX + id + ".npc", npcId: request.npcId, x: r2(start.x), z: r2(start.z), hp: config.health, hpMax: config.health, dead: false, escort: config }]
    };
    this.questGroups.set(id, group);
    const actor = this.newEscortActor(group, group.actors[0], nowMs);
    this.actors.set(actor.spawnKey, actor);
    this.persistQuestGroup(group);
    if (config.say) this.escortSay(actor, group, config.say);
    return { group, created: true };
  }

  // Wat hij zegt: een ballon boven zijn hoofd (en een regel in de chat) voor wie hem ziet.
  escortSay(actor, group, text) {
    this.emitEvent({ e: "say", id: actor.id, name: group.escort?.npcName || "", text: String(text).slice(0, 200), questId: group.questId }, actor.x, actor.z, actor);
  }

  // Wie de quest op deze stap heeft, online is en niet verslagen: die volgt hij, en op die wacht hij.
  // Een groepsgenoot zonder de quest telt niet mee (Kevin 7-11).
  escortTeam(group, players) {
    const team = [];
    for (const id of group.members) {
      const player = players.get(id);
      if (player && !player.defeated) team.push(player);
    }
    return team;
  }

  // Naast een speler zetten (achter hem, op een plek waar je kunt staan).
  escortJump(actor, player) {
    const point = this.walkablePoint({ x: player.x, z: player.z }, { x: player.x - 1.5, z: player.z - 1.5 }, ESCORT_RADIUS_MM);
    actor.x = point.x; actor.z = point.z; actor.y = this.groundYAt(point.x, point.z);
    actor.path = []; actor.pathGoal = null; actor.pathFails = 0; actor.stuck = 0;
    actor.ry = Math.atan2(player.x - actor.x, player.z - actor.z);
    this.setAnim(actor, "idle");
    actor.rev += 1;
  }

  stepEscort(actor, nowMs, players, budget) {
    const group = actor.group;
    const info = group?.escort;
    if (!info || info.dead) return;
    if (actor.anim === "attack" && nowMs >= actor.animUntilMs) this.setAnim(actor, "idle");
    if (info.leaveAtMs || info.arrived) { if (actor.anim !== "idle") this.setAnim(actor, "idle"); return; }
    // Aangekomen: het hele gebied telt (niet alleen het midden).
    if (pointInArea(info.target.points, actor.x, actor.z)) {
      info.arrived = true;
      actor.path = [];
      this.setAnim(actor, "idle");
      this.persistQuestGroup(group);
      this.escortNews.push({ kind: "arrived", group });
      return;
    }
    let near = null;
    let nearDistance = Infinity;
    for (const player of this.escortTeam(group, players)) {
      const distance = Math.hypot(player.x - actor.x, player.z - actor.z);
      if (distance < nearDistance) { near = player; nearDistance = distance; }
    }
    // Niemand (uitgelogd of verslagen): hij wacht waar hij is.
    if (!near) { actor.state = "wait"; actor.path = []; actor.progressAtMs = nowMs; this.setAnim(actor, "idle"); return; }
    // Stap 8: vecht mee met vijanden bij hem of bij jullie.
    if (info.fight && nearDistance <= ESCORT_LOST_M && this.escortFight(actor, info, nowMs, budget, players)) { actor.progressAtMs = nowMs; return; }
    // Volgen en je bent ver weg: hij komt naast je staan. (Zelf de weg lopen: hij wacht op je.)
    if (info.walk !== "lead" && nearDistance > ESCORT_LOST_M) { this.escortJump(actor, near); actor.progressAtMs = nowMs; return; }
    let goal = near;
    if (info.walk === "lead") {
      if (nearDistance > ESCORT_WAIT_M) {
        // Hij wacht op je; zijn route bewaart hij.
        actor.state = "wait"; actor.progressAtMs = nowMs;
        const facing = Math.atan2(near.x - actor.x, near.z - actor.z);
        if (Math.abs(facing - actor.ry) > 0.3) { actor.ry = facing; actor.rev += 1; }
        this.setAnim(actor, "idle");
        return;
      }
      actor.state = "lead";
      // Zelf de weg: over de route (om bomen en water heen, over bruggen), zoals de klik-route van spelers.
      if (this.escortLeadRoute(actor, info, nowMs)) goal = null;
    } else actor.state = "follow";
    if (goal) {
      // Volgen (of: zelf de weg, maar er is geen route): achter de dichtstbijzijnde van jullie aan.
      if (nearDistance <= ESCORT_FOLLOW_M) { actor.path = []; actor.pathGoal = null; actor.progressAtMs = nowMs; this.setAnim(actor, "idle"); return; }
      // Ver achter: hij rent zo snel als jij sprint (iets sneller, zodat hij je inhaalt).
      const speed = nearDistance > ESCORT_RUN_M ? this.playerSpeed(true) * 1.05 : this.playerSpeed();
      actor.def.moveSpeedMmPerS = Math.round(speed * 1000);
      if (this.escortMove(actor, goal, budget, true, nowMs)) actor.progressAtMs = nowMs;
    } else {
      actor.def.moveSpeedMmPerS = Math.round(this.playerSpeed() * 0.6 * 1000);
      if (this.followPath(actor)) actor.progressAtMs = nowMs;
    }
    // Echt vast (geen stap vooruit): dan komt hij naast je staan.
    if (nowMs - (actor.progressAtMs || nowMs) > ESCORT_STUCK_MS) { this.escortJump(actor, near); actor.progressAtMs = nowMs; return; }
    if (nowMs - (actor.persistAtMs || 0) >= ESCORT_PERSIST_MS) { actor.persistAtMs = nowMs; this.persistQuestGroup(group); }
  }

  // Zelf de weg: één hele route naar het gebied. true = er is een route om te volgen; false = (nog) geen route.
  escortLeadRoute(actor, info, nowMs) {
    const target = info.target;
    if (actor.path.length && actor.pathGoal && actor.pathGoal.x === target.x && actor.pathGoal.z === target.z) return true;
    if (nowMs < (actor.routeRetryAtMs || 0)) return false;
    this.perf.pathQueries += 1;
    const result = this.navigatorFor(ESCORT_RADIUS_MM).findPath({ x: actor.x, y: actor.y, z: actor.z }, { x: target.x, z: target.z },
      // Via het wegennet (🛣️ Weg) als dat er is, net als een speler die klikt.
      { maxExpanded: ESCORT_ROUTE_EXPANDED, maxChecks: ESCORT_ROUTE_CHECKS, roads: true });
    if (result.ok && result.points.length) {
      actor.path = result.points.slice(); actor.pathGoal = { x: target.x, z: target.z }; actor.stuck = 0; actor.routeFails = 0;
      return true;
    }
    // Geen route: later opnieuw (steeds wat later, zodat de server niet blijft zoeken).
    actor.routeFails = (actor.routeFails || 0) + 1;
    actor.routeRetryAtMs = nowMs + ESCORT_ROUTE_RETRY_MS * 2 ** Math.min(3, actor.routeFails - 1);
    return false;
  }

  // Een stap richting het doel: via de route, of (nog geen route) recht erop af met dezelfde botsing als spelers,
  // zodat hij nooit stil staat te wachten. true = hij kwam vooruit.
  escortMove(actor, goal, budget, chasing, nowMs) {
    const x = actor.x; const z = actor.z;
    this.moveTowards(actor, goal, budget, chasing);
    let moved = Math.hypot(actor.x - x, actor.z - z) > 0.01;
    if (!moved) {
      const dx = goal.x - actor.x; const dz = goal.z - actor.z;
      const distance = Math.hypot(dx, dz);
      const step = Math.min(distance, (actor.def.moveSpeedMmPerS / 1000) * (AI_STEP_MS / 1000));
      if (step > 0.01) {
        const context = this.worldContextRef;
        const result = resolveMovement({ x: actor.x, y: actor.y, z: actor.z }, { x: actor.x + (dx / distance) * step, y: actor.y, z: actor.z + (dz / distance) * step },
          { radius: meters(ESCORT_RADIUS_MM), index: context?.walkabilityIndex || null, solids: context?.solidColliders || [] });
        if (Number.isFinite(result?.x) && Math.hypot(result.x - actor.x, result.z - actor.z) > step * 0.2) {
          actor.ry = Math.atan2(result.x - actor.x, result.z - actor.z);
          actor.x = result.x; actor.z = result.z; actor.y = Number.isFinite(result.y) ? result.y : actor.y;
          actor.rev += 1;
          moved = true;
        }
      }
      this.setAnim(actor, moved ? "walk" : "idle");
    }
    return moved;
  }

  // Vecht mee: de dichtstbijzijnde vijand die hem of iemand van jullie aanvalt (of vlakbij is), erheen en slaan.
  // Hij laat de laatste klap aan jullie (minstens 1 leven over): dan krijgen jullie de buit en telt hij voor de quest.
  escortFight(actor, info, nowMs, budget, players) {
    let foe = null;
    let foeDistance = Infinity;
    for (const enemy of this.actors.values()) {
      if (enemy.escort || enemy.state === "dead" || enemy.hp <= 1 || enemy.state !== "engage") continue;
      const onUs = enemy.targetEscort ? enemy.targetPlayerId === actor.spawnKey : actor.group.members.has(enemy.targetPlayerId);
      if (!onUs) continue;
      if (enemy.group && !Array.from(actor.group.members).some((id) => this.canSeeGroup(enemy.group, id))) continue;
      const distance = Math.hypot(enemy.x - actor.x, enemy.z - actor.z);
      if (distance <= ESCORT_FIGHT_M && distance < foeDistance) { foe = enemy; foeDistance = distance; }
    }
    if (!foe) return false;
    actor.state = "fight";
    const reach = ESCORT_REACH_M + meters(foe.def.radiusMm || 500);
    if (foeDistance > reach) {
      actor.def.moveSpeedMmPerS = Math.round(this.playerSpeed() * 1000);
      this.escortMove(actor, foe, budget, true, nowMs);
      return true;
    }
    actor.path = [];
    const facing = Math.atan2(foe.x - actor.x, foe.z - actor.z);
    if (Math.abs(facing - actor.ry) > 0.05) { actor.ry = facing; actor.rev += 1; }
    if (nowMs < (actor.nextAttackAtMs || 0)) { if (actor.anim === "walk") this.setAnim(actor, "idle"); return true; }
    actor.nextAttackAtMs = nowMs + ESCORT_HIT_MS;
    const damage = Math.min(Math.max(1, info.power || 5), foe.hp - 1);
    actor.anim = "attack";
    actor.animUntilMs = nowMs + ATTACK_ANIM_MS;
    actor.rev += 1;
    if (damage > 0) {
      foe.hp -= damage;
      foe.rev += 1;
      this.emitEvent({ e: "hit", id: foe.id, by: actor.id, amount: damage, hp: foe.hp }, foe.x, foe.z, foe);
    }
    return true;
  }

  attackEscort(actor, escort, ability, nowMs) {
    actor.nextAttackAtMs = nowMs + Math.max(100, ability.cooldownMs);
    actor.anim = "attack";
    actor.animUntilMs = nowMs + ATTACK_ANIM_MS;
    actor.rev += 1;
    const damage = Math.max(0, Math.round(computeDamage(ability, Math.round((Number(actor.def.attackPower) || 0) * (actor.strength || 1)), 0)));
    escort.hp = Math.max(0, escort.hp - damage);
    escort.hitAtMs = nowMs;
    escort.rev += 1;
    const defeated = escort.hp === 0;
    this.emitEvent({ e: "attack", id: actor.id, target: escort.id, amount: damage, remainingHealth: escort.hp, defeated }, actor.x, actor.z, actor);
    if (defeated) { this.escortDown(escort, nowMs); this.startReturn(actor); }
  }

  // Gevallen: even liggen, dan weg. De quest-motor beslist (stap opnieuw, mislukt of naar een stap).
  escortDown(escort, nowMs) {
    const group = escort.group;
    escort.state = "dead";
    escort.anim = "dead";
    escort.hp = 0;
    escort.path = [];
    escort.respawnAtMs = nowMs + QUEST_CORPSE_MS;
    escort.rev += 1;
    if (group?.escort) {
      group.escort.dead = true;
      group.escort.deadUntil = nowMs + QUEST_CORPSE_MS;
      const spec = group.actors.find((entry) => entry.escort);
      if (spec) spec.dead = true;
      this.persistQuestGroup(group);
      this.escortNews.push({ kind: "down", group });
    }
    this.emitEvent({ e: "death", id: escort.id }, escort.x, escort.z, escort);
  }

  // Na de AI-stap: de quest-motor hoort wat er gebeurde (die kan dan een nieuwe NPC laten verschijnen).
  flushEscortNews() {
    if (!this.escortNews.length) return;
    const news = this.escortNews;
    this.escortNews = [];
    for (const item of news) {
      const handler = item.kind === "arrived" ? this.questEscortArrived : this.questEscortDown;
      if (typeof handler !== "function") continue;
      try { handler(item.group); } catch (error) { console.error("[actors] begeleiden doorgeven mislukt:", error.message); }
    }
  }

  snapshotForDebug() {
    return {
      buildId: this.buildId,
      actors: this.actors.size,
      resources: this.resources.size,
      questGroups: this.questGroups.size,
      perf: Object.assign({}, this.perf),
      navigators: Array.from(this.navigators.entries()).map(([radiusMm, nav]) => Object.assign({ radiusMm }, nav.stats()))
    };
  }
}
