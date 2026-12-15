import crypto from "node:crypto";
import { buildRuntimeWorld } from "./authoring/world-builder.js";
import { areaBoundsMm, areaContains, cellKeyForPointMm, createSpatialIndex, metersToMm, resolveMembership } from "../../apps/web/public/shared/spatial.js";
import { doorwaysOf, indoorSettingsOf, outsidePointsByArea } from "./runtime/doorway-runtime.js";
import { buildWalkabilityIndex, groundHeightAt, localMovementSource, resolveMovement, solidCollisionEntriesForWorld, walkabilityForFlags } from "../../apps/web/public/shared/movement-kernel.js";
import { mmoNetworkPresetValues } from "../shared/node-types.js";
import { createWorldClock } from "./runtime/world-clock.js";
import { ActorRuntime } from "./runtime/actor-runtime.js";
import { PlayerMoves } from "./runtime/player-moves.js";
import { VitalsRuntime } from "./runtime/vitals-runtime.js";
import { PartyRuntime } from "./runtime/party-runtime.js";
import { ChatRuntime } from "./runtime/chat-runtime.js";
import { FriendsRuntime } from "./runtime/friends-runtime.js";
import { CharacterService } from "./character-service.js";
import { JoinTickets } from "./runtime/join-tickets.js";
import { createPositionCheckpointer } from "./persistence/position-checkpoint.js";
import { setOperationMetricsSink } from "./persistence/operation-contract.js";
import { createSampleRing, summarizeSamples } from "./runtime/world-clock.js";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { createInterestIndex, dueForTier, shouldDisconnect, TIER } from "./runtime/interest.js";
import { lookKey, lookOptions, normalizeLook } from "../../apps/web/public/shared/character-look.js";
import { HEADWEAR_OFF } from "../../apps/web/public/shared/equipment-attach.js";
import { AUTH_TIMEOUT_MS, CLOSE_CODES, PROTOCOL_NAME, PROTOCOL_VERSION as PROTOCOL_V1, validateClientMessage } from "../../apps/web/public/shared/protocol-v1.js";

const HEARTBEAT_INTERVAL_MS = Math.max(1000, Number(process.env.GAME_WS_HEARTBEAT_INTERVAL_MS || 15000));
const HEARTBEAT_TIMEOUT_MS = Math.max(5000, Number(process.env.GAME_WS_HEARTBEAT_TIMEOUT_MS || 30000));
// Een mobiele browser wordt bij scherm-uit vaak kort bevroren. Houd de avatar daarom nog even vast:
// een reconnect neemt hem zonder despawn weer over; pas daarna verdwijnt hij echt uit de wereld.
const PLAYER_DISCONNECT_GRACE_MS = Math.max(0, Number(process.env.GAME_PLAYER_DISCONNECT_GRACE_MS || 300000));
// F2-E2-T05: posities worden in de tick alleen gemarkeerd en op deze timer weggeschreven (RPO <= interval).
const POSITION_FLUSH_INTERVAL_MS = Math.min(5000, Math.max(250, Number(process.env.GAME_POSITION_FLUSH_INTERVAL_MS || 1000)));
// monitorEventLoopDelay meet de tijd tussen twee timer-ticks van deze resolutie; een lege eventloop
// geeft dus al ~10 ms. Gerapporteerd wordt alleen de vertraging BOVENOP de resolutie.
const EVENT_LOOP_RESOLUTION_MS = 10;
function eventLoopDelaySummary(histogram, windowStartedAt) {
  const ms = (nanos) => Math.round(Math.max(0, nanos / 1e6 - EVENT_LOOP_RESOLUTION_MS) * 100) / 100;
  return {
    p50: ms(histogram.percentile(50)),
    p95: ms(histogram.percentile(95)),
    p99: ms(histogram.percentile(99)),
    max: ms(histogram.max),
    resolutionMs: EVENT_LOOP_RESOLUTION_MS,
    windowStartedAt: new Date(windowStartedAt || Date.now()).toISOString()
  };
}
const POSITION_MAX_PENDING = Math.max(100, Number(process.env.GAME_POSITION_MAX_PENDING || 10000));
const RATE_LIMIT_PER_SECOND = Math.max(1, Number(process.env.GAME_WS_RATE_LIMIT_PER_SECOND || 120));
// Kevin 20-11: een korte piek (het netwerk haperde even en alles komt tegelijk binnen) is geen misbruik. De emmer
// houdt 2 s aan berichten; daarboven wordt een bericht overgeslagen. Pas als er binnen 5 s meer dan 1 s aan
// berichten te veel komt, sluit de server de verbinding.
const RATE_LIMIT_BURST = RATE_LIMIT_PER_SECOND * 2;
const RATE_LIMIT_DROP_WINDOW_MS = 5000;
const WORLD_TICK_HZ = Math.max(1, Number(process.env.GAME_WORLD_TICK_HZ || 50));
const WORLD_TICK_MS = Math.max(10, Math.round(1000 / WORLD_TICK_HZ));
const SERVER_TPS_WINDOW_MS = 1000;
const POINTER_STALL_MIN_STEP = 0.01;
// Padvolgen: de client stuurt bij elke beweging zijn positie als tussenpunt; de server loopt die punten af
// (normale snelheid, met botsingen) in plaats van alleen de richting of het eindpunt te volgen.
const PATH_POINT_REACHED = 0.05;
const PATH_POINT_MIN_SPACING = 0.1;
const PATH_STALL_TICKS = 3;
const PATH_POINT_SKIP_RADIUS = 0.6;
const PATH_QUEUE_MAX = 400;
// Vast op een punt dat de client wel haalde: de server controleert dan de stap van de client zelf (vorig punt ->
// dit punt) met dezelfde botsingsfunctie. Klopt die stap en staat de server dichtbij het vorige punt, dan volgt hij.
const PATH_TRUST_RADIUS = 0.75;
// Inhalen (Kevin 20-11, haperen): komt een looppunt te laat binnen (ping-piek of een trage frame bij de speler),
// dan stond de server even stil en kon hij die achterstand nooit meer inlopen (hooguit normale snelheid). De client
// werd dan steeds teruggetrokken. Nu mag de server verloren looptijd inhalen: hooguit 1,5x de loopsnelheid en nooit
// meer dan 0,75 s aan loopafstand. Over elke periode langer dan dat loopt niemand sneller dan toegestaan.
const PATH_CATCHUP_MAX_FACTOR = 1.5;
const PATH_CATCHUP_WINDOW_S = 0.75;
const DIRECTION_INPUT_TIMEOUT_MS = Math.max(200, Number(process.env.GAME_DIRECTION_INPUT_TIMEOUT_MS || 750));
const POINTER_STALL_STOP_TICKS = 6;
const WORLD_SNAPSHOT_HZ = Math.max(1, Number(process.env.GAME_WORLD_SNAPSHOT_HZ || 20));
const HEALTH_STAT_ID = "stat.health";
const DEFEATED_INPUT_CACHE_MS = 500;
// FIX: input blijft geldig zolang de verbinding van de speler leeft.
// 0 = geen time-out (aanbevolen; closeConnection stopt beweging al bij disconnect).
// > 0 = extra vangnet: stop toch na zoveel ms zonder nieuw input-bericht.
const INPUT_HOLD_MS = Math.max(0, Number(process.env.GAME_INPUT_HOLD_MS || 0));
// FIX: recordEvent deed een synchrone INSERT per input-bericht (20-60x/sec per
// speler) en blokkeerde daarmee de event loop steeds zwaarder. Nu gethrottled.
const EVENT_LOG_THROTTLE_MS = Math.max(0, Number(process.env.GAME_EVENT_LOG_THROTTLE_MS || 10000));
const ANIMATION_STATES = new Set(["idle", "walk", "run"]);
const PROTOCOL_VERSION = 3;
// F2-E2-T03 / 100 spelers (Kevin 20-11): AOI per ontvanger staat standaard AAN. Je krijgt alleen spelers in de buurt
// (zelfde of aangrenzend vak van 64 m: 10x per seconde, twee vakken verder: 2x per seconde, verder weg niets).
// Terug naar het oude gedrag (iedereen naar iedereen): GAME_AOI_ENABLED=0.
const AOI_ENABLED = process.env.GAME_AOI_ENABLED !== "0";
// Drukte: zijn er meer spelers dichtbij dan dit, dan krijgen alleen de dichtstbijzijnde 10 updates per seconde
// en de rest 4 per seconde. Zo blijft het verkeer per speler begrensd, ook als iedereen in één dorp staat.
const AOI_NEAR_MAX = Math.max(4, Number(process.env.GAME_AOI_NEAR_MAX || 32));
const AOI_CROWD_INTERVAL_MS = 249;
// Kleine spelersupdate: naam, model en sessie gaan alleen mee als iemand verschijnt of als die gegevens veranderen;
// verder alleen plek, draaiing, animatie en volgnummers (zie compactSnapshotRecord).
const COMPACT_ANIMATIONS = ["idle", "walk", "run"];
const SNAPSHOT_HEALTH_EVERY_MS = 1000;

function normalizeAnimationState(value) {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  return ANIMATION_STATES.has(normalized) ? normalized : null;
}

function now() {
  return new Date().toISOString();
}

function nowMs() {
  return Date.now();
}

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeInputSeq(value) {
  const seq = Math.floor(Number(value));
  return Number.isFinite(seq) && seq >= 1 ? seq : 0;
}

function normalizeControllerEpoch(value) {
  const epoch = Math.floor(Number(value));
  return Number.isFinite(epoch) && epoch >= 0 ? epoch : 0;
}

function normalizePointerTarget(value) {
  if (!value || typeof value !== "object") return null;
  const x = Number(value.x);
  const z = Number(value.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  return {
    x: num(x, 0),
    z: num(z, 0)
  };
}

function normalizeClientPredictedPosition(value) {
  if (!value || typeof value !== "object") return null;
  const x = Number(value.x);
  const z = Number(value.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const y = Number(value.y);
  const rotationY = Number(value.rotationY ?? value.rotation_y);
  return {
    x: num(x, 0),
    y: Number.isFinite(y) ? num(y, 0) : null,
    z: num(z, 0),
    rotationY: Number.isFinite(rotationY) ? num(rotationY, 0) : null
  };
}

function round(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function intervalMsForRateHz(value, minHz, maxHz, fallbackHz) {
  const fallback = clamp(Number(fallbackHz) || minHz, minHz, maxHz);
  const rate = clamp(Number(value) || fallback, minHz, maxHz);
  return Math.max(10, Math.round(1000 / rate));
}

function mmoNetworkSettingsForWorldContext(worldContext) {
  const network = worldContext?.world?.mmo?.network;
  if (!network || network.enabled === false) return {};
  const presetValues = network.networkPreset ? mmoNetworkPresetValues(network.networkPreset) : null;
  return presetValues ? Object.assign({}, presetValues, network) : network;
}

function serverTickMsForWorldContext(worldContext) {
  const network = mmoNetworkSettingsForWorldContext(worldContext);
  return intervalMsForRateHz(network.serverTickRateHz, 10, 60, WORLD_TICK_HZ);
}

function snapshotMsForWorldContext(worldContext) {
  const network = mmoNetworkSettingsForWorldContext(worldContext);
  return intervalMsForRateHz(network.snapshotRateHz, 5, 30, WORLD_SNAPSHOT_HZ);
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Kevin 21-11 (CPU bij 50 spelers): alles wat in dezelfde ronde (bijv. één tick) naar een speler gaat, in één keer naar
// het netwerk (cork/uncork) in plaats van één schrijfactie per bericht. Berichten en volgorde blijven precies hetzelfde.
const corkedSockets = new Set();
let uncorkScheduled = false;
function uncorkAll() {
  uncorkScheduled = false;
  for (const socket of corkedSockets) {
    try { if (!socket.destroyed) socket.uncork(); } catch {}
  }
  corkedSockets.clear();
}
function corkSocket(ws) {
  const socket = ws?._socket;
  if (!socket || corkedSockets.has(socket) || socket.destroyed || typeof socket.cork !== "function") return;
  socket.cork();
  corkedSockets.add(socket);
  if (!uncorkScheduled) {
    uncorkScheduled = true;
    process.nextTick(uncorkAll);
  }
}

function send(ws, payload) {
  if (!ws || ws.readyState !== 1) return false;
  corkSocket(ws);
  ws.send(JSON.stringify(payload));
  return true;
}

// FIX: variant die een vooraf geserialiseerde string verstuurt, zodat
// broadcasts niet per verbinding opnieuw JSON.stringify hoeven te doen.
function sendText(ws, text) {
  if (!ws || ws.readyState !== 1) return false;
  corkSocket(ws);
  ws.send(text);
  return true;
}

function closeSocket(ws, code, reason) {
  if (!ws || ws.readyState === 3) return;
  try {
    ws.close(code, reason);
  } catch {
    try {
      ws.terminate();
    } catch {}
  }
}

function worldIdFor(world) {
  return String(world?.world?.id || world?.world?.worldId || "main_world").trim() || "main_world";
}

function worldGroundY(world) {
  return num(world?.ground?.y, 0);
}

function spawnFromWorld(world) {
  const hasSpawn = world && world.spawn && Number.isFinite(Number(world.spawn.x)) && Number.isFinite(Number(world.spawn.z));
  const groundY = worldGroundY(world);
  return {
    spawnId: hasSpawn ? world.spawn.spawnId || world.spawn.id || null : null,
    zoneId: hasSpawn ? world.spawn.zoneRef || world.activeZoneId || world.gameProject?.runtime?.activeZoneId || null : world.activeZoneId || world.gameProject?.runtime?.activeZoneId || null,
    x: hasSpawn ? num(world.spawn.x, 0) : 0,
    y: groundY,
    z: hasSpawn ? num(world.spawn.z, 0) : 0,
    rotationY: hasSpawn ? num(world.spawn.facing, 0) : 0,
    source: hasSpawn ? "published_spawn" : "fallback_default"
  };
}

// U2b-2: plek en camera van het kiesscherm: de 🎬-dummy uit de editor, anders de startplek.
export function characterStageFor(world, gameWorld = world) {
  const at = world?.characterStage;
  const clampNum = (value, fallback, min, max) => Math.min(max, Math.max(min, num(value, fallback)));
  if (at && typeof at === "object") {
    return { x: num(at.x, 0), y: num(at.y, 0), z: num(at.z, 0), rotationY: num(at.rotationY, 0),
      camDistance: clampNum(at.camDistance, 3.5, 1, 15), camHeight: clampNum(at.camHeight, 1, 0, 3), source: "dummy" };
  }
  const spawn = spawnFromWorld(gameWorld);
  return { x: spawn.x, y: spawn.y, z: spawn.z, rotationY: spawn.rotationY, camDistance: 3.5, camHeight: 1, source: "spawn" };
}

const DEFAULT_FOG_CONFIG = {
  enabled: false,
  fogColor: "#05070a",
  fogOpacity: 0.72,
  cellSize: 24,
  fogChunkSize: 24,
  revealRadius: 3,
  saveIntervalMs: 1500,
  movementThreshold: 1,
  smoothFog: true,
  fogFeatherRadius: 1.5,
  revealShape: "circle",
  debugOverlay: false,
  mapLayer: "overworld",
  heightThreshold: 0
};
const FOG_CELL_KEY_PATTERN = /^-?\d+:-?\d+$/;
const FOG_CLIENT_DISCOVERY_MAX_KEYS = 50000;

function normalizeFogConfig(world) {
  const raw = world?.minimap?.game?.fogOfWar || null;
  const hasGameMinimapHud = world?.minimap?.game && world.minimap.game.enabled !== false;
  if (!raw || typeof raw !== "object") {
    return Object.assign({}, DEFAULT_FOG_CONFIG, {
      enabled: hasGameMinimapHud === true,
      mapLayer: fogMapLayerForMinimap(DEFAULT_FOG_CONFIG.mapLayer, world?.minimap?.game?.sourceMinimapId, DEFAULT_FOG_CONFIG.cellSize)
    });
  }
  const cellSize = clamp(Math.round(num(raw.cellSize ?? raw.fogChunkSize, DEFAULT_FOG_CONFIG.cellSize)), 1, 1000);
  return {
    enabled: raw.enabled !== false,
    fogColor: typeof raw.fogColor === "string" && raw.fogColor.trim() ? raw.fogColor.trim() : DEFAULT_FOG_CONFIG.fogColor,
    fogOpacity: clamp(num(raw.fogOpacity, DEFAULT_FOG_CONFIG.fogOpacity), 0, 1),
    cellSize: cellSize,
    fogChunkSize: cellSize,
    revealRadius: clamp(Math.floor(num(raw.revealRadius, DEFAULT_FOG_CONFIG.revealRadius)), 0, 64),
    saveIntervalMs: clamp(Math.floor(num(raw.saveIntervalMs, DEFAULT_FOG_CONFIG.saveIntervalMs)), 250, 60000),
    movementThreshold: clamp(Math.floor(num(raw.movementThreshold, DEFAULT_FOG_CONFIG.movementThreshold)), 1, 64),
    smoothFog: raw.smoothFog !== false,
    fogFeatherRadius: clamp(num(raw.fogFeatherRadius, DEFAULT_FOG_CONFIG.fogFeatherRadius), 0, 8),
    revealShape: ["circle", "roundedCells", "hardCells"].includes(raw.revealShape) ? raw.revealShape : DEFAULT_FOG_CONFIG.revealShape,
    debugOverlay: raw.debugOverlay === true,
    mapLayer: fogMapLayerForMinimap(raw.mapLayer, world?.minimap?.game?.sourceMinimapId, cellSize),
    heightThreshold: num(raw.heightThreshold ?? raw.revealHeight, DEFAULT_FOG_CONFIG.heightThreshold),
    // Kevin 24-11: binnen (deelgebied met 🏠 Binnen) vakjes van 1 m en een eigen zicht, alleen in de kamer waar je bent.
    indoor: { cellSize: 1, revealRadius: clamp(Math.round(num(raw.indoor?.revealRadius, 6)), 1, 40) }
  };
}
// Eigen laag voor de mist binnen (vakjes van 1 m), los van de wereldkaart.
function indoorFogLayer(config) {
  return String(config?.mapLayer || DEFAULT_FOG_CONFIG.mapLayer) + ":indoor";
}
// De vakjes (1 m) binnen het zicht rond position, alleen als het midden in deze kamer ligt (niet door de muur).
function indoorRevealCellKeys(area, position, radius) {
  const keys = [];
  const cx = Math.floor(num(position?.x, 0));
  const cz = Math.floor(num(position?.z, 0));
  const r = Math.max(1, Math.floor(num(radius, 6)));
  const limit = (r + 0.35) * (r + 0.35);
  for (let dz = -r; dz <= r; dz += 1) {
    for (let dx = -r; dx <= r; dx += 1) {
      if (dx * dx + dz * dz > limit) continue;
      if (areaContains(area, Math.round((cx + dx + 0.5) * 1000), Math.round((cz + dz + 0.5) * 1000))) keys.push(fogCellKey(cx + dx, cz + dz));
    }
  }
  return keys;
}

function fogMapLayerForMinimap(rawLayer, sourceMinimapId, cellSize) {
  const base = String(rawLayer || DEFAULT_FOG_CONFIG.mapLayer).trim() || DEFAULT_FOG_CONFIG.mapLayer;
  if (base.includes(":minimap:")) return base;
  const source = String(sourceMinimapId || "main_minimap").trim() || "main_minimap";
  const safeSource = source.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 64) || "main_minimap";
  const safeCellSize = clamp(Math.round(num(cellSize, DEFAULT_FOG_CONFIG.cellSize)), 1, 1000);
  return base + ":minimap:" + safeSource + ":cell:" + safeCellSize;
}

function fogCellForPosition(position, config) {
  const size = Math.max(1, num(config?.cellSize ?? config?.fogChunkSize, DEFAULT_FOG_CONFIG.cellSize));
  return {
    x: Math.floor(num(position?.x, 0) / size),
    z: Math.floor(num(position?.z, 0) / size)
  };
}

function fogCellKey(cellX, cellZ) {
  return String(Math.floor(Number(cellX) || 0)) + ":" + String(Math.floor(Number(cellZ) || 0));
}

function parseFogCellKey(cellKey) {
  const value = String(cellKey || "").trim();
  if (!FOG_CELL_KEY_PATTERN.test(value)) return null;
  const parts = value.split(":");
  return { x: Math.floor(Number(parts[0]) || 0), z: Math.floor(Number(parts[1]) || 0), key: value };
}

function normalizeFogCellKeys(cellKeys, maxKeys = FOG_CLIENT_DISCOVERY_MAX_KEYS) {
  const source = Array.isArray(cellKeys) ? cellKeys : [];
  const limit = clamp(Math.floor(num(maxKeys, FOG_CLIENT_DISCOVERY_MAX_KEYS)), 0, FOG_CLIENT_DISCOVERY_MAX_KEYS);
  const keys = [];
  const seen = new Set();
  for (const cellKey of source) {
    if (keys.length >= limit) break;
    const parsed = parseFogCellKey(cellKey);
    if (!parsed || seen.has(parsed.key)) continue;
    seen.add(parsed.key);
    keys.push(parsed.key);
  }
  return keys;
}

function movementRevealCellsForPosition(position, config) {
  const center = fogCellForPosition(position, config);
  const radius = Math.max(0, Math.floor(num(config?.revealRadius, DEFAULT_FOG_CONFIG.revealRadius)));
  const shape = config?.revealShape || DEFAULT_FOG_CONFIG.revealShape;
  const keys = [];
  const radiusWithFeather = radius + 0.35;
  const radiusSq = radiusWithFeather * radiusWithFeather;
  for (let dz = -radius; dz <= radius; dz += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (shape === "circle" && (dx * dx) + (dz * dz) > radiusSq) continue;
      keys.push(fogCellKey(center.x + dx, center.z + dz));
    }
  }
  return { center, keys };
}

function normalizeAreaPoint(point) {
  const x = Number(point?.x);
  const z = Number(point?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  return { x, z };
}

function normalizeAreaPoints(points) {
  return (Array.isArray(points) ? points : []).map(normalizeAreaPoint).filter(Boolean);
}

function pointInPolygon2D(px, pz, points) {
  if (!Array.isArray(points) || points.length < 3) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    const intersects = ((a.z > pz) !== (b.z > pz)) && (px < (b.x - a.x) * (pz - a.z) / ((b.z - a.z) || 1e-9) + a.x);
    if (intersects) inside = !inside;
  }
  return inside;
}

function areaBounds(area) {
  const shapeType = String(area?.shapeType || "box").trim().toLowerCase();
  if (shapeType === "polygon") {
    const points = normalizeAreaPoints(area?.points);
    if (points.length >= 3) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const point of points) {
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minZ = Math.min(minZ, point.z);
        maxZ = Math.max(maxZ, point.z);
      }
      return { minX, maxX, minZ, maxZ };
    }
  }
  const x = num(area?.x, 0);
  const z = num(area?.z, 0);
  if (shapeType === "circle") {
    const radius = Math.max(0, num(area?.radius, 0));
    return { minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius };
  }
  const halfWidth = Math.max(0, num(area?.width, 0)) / 2;
  const halfDepth = Math.max(0, num(area?.depth, 0)) / 2;
  return { minX: x - halfWidth, maxX: x + halfWidth, minZ: z - halfDepth, maxZ: z + halfDepth };
}

function pointInArea(area, x, z, paddingWorld = 0) {
  const shapeType = String(area?.shapeType || "box").trim().toLowerCase();
  const px = num(x, 0);
  const pz = num(z, 0);
  const padding = Math.max(0, num(paddingWorld, 0));
  if (shapeType === "circle") {
    const radius = Math.max(0, num(area?.radius, 0)) + padding;
    return Math.hypot(px - num(area?.x, 0), pz - num(area?.z, 0)) <= radius;
  }
  if (shapeType === "polygon") {
    const points = normalizeAreaPoints(area?.points);
    if (points.length >= 3 && padding <= 0) return pointInPolygon2D(px, pz, points);
    const bounds = areaBounds(area);
    return px >= bounds.minX - padding && px <= bounds.maxX + padding && pz >= bounds.minZ - padding && pz <= bounds.maxZ + padding;
  }
  const halfWidth = Math.max(0, num(area?.width, 0)) / 2 + padding;
  const halfDepth = Math.max(0, num(area?.depth, 0)) / 2 + padding;
  return Math.abs(px - num(area?.x, 0)) <= halfWidth && Math.abs(pz - num(area?.z, 0)) <= halfDepth;
}

function revealEnabledAreaRecords(world) {
  const packages = [];
  if (world?.zonePackage) packages.push(world.zonePackage);
  const zonePackages = Array.isArray(world?.zones?.packages)
    ? world.zones.packages
    : (Array.isArray(world?.gameProject?.zones?.packages) ? world.gameProject.zones.packages : []);
  packages.push.apply(packages, zonePackages);
  const byAreaId = new Map();
  for (const zonePackage of packages) {
    for (const areaPackage of Array.isArray(zonePackage?.areas) ? zonePackage.areas : []) {
      const area = areaPackage?.area || null;
      const areaId = String(area?.areaId || area?.id || areaPackage?.id || "").trim();
      if (!area || !areaId || area.revealFogOnEnter !== true || byAreaId.has(areaId)) continue;
      byAreaId.set(areaId, Object.assign({}, area, {
        areaId: areaId,
        zoneRef: area.zoneRef || zonePackage?.zoneId || null
      }));
    }
  }
  return Array.from(byAreaId.values());
}

function areaRevealCellKeys(area, config) {
  const cellSize = Math.max(1, num(config?.cellSize ?? config?.fogChunkSize, DEFAULT_FOG_CONFIG.cellSize));
  const paddingCells = clamp(Math.floor(num(area?.fogRevealPaddingCells, 0)), 0, 256);
  const paddingWorld = paddingCells * cellSize;
  const bounds = areaBounds(area);
  const minCellX = Math.floor((bounds.minX - paddingWorld) / cellSize);
  const maxCellX = Math.floor((bounds.maxX + paddingWorld) / cellSize);
  const minCellZ = Math.floor((bounds.minZ - paddingWorld) / cellSize);
  const maxCellZ = Math.floor((bounds.maxZ + paddingWorld) / cellSize);
  const totalCells = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);
  if (!Number.isFinite(totalCells) || totalCells <= 0 || totalCells > 25000) return [];
  const keys = [];
  for (let z = minCellZ; z <= maxCellZ; z += 1) {
    for (let x = minCellX; x <= maxCellX; x += 1) {
      const centerX = (x + 0.5) * cellSize;
      const centerZ = (z + 0.5) * cellSize;
      if (pointInArea(area, centerX, centerZ, paddingWorld)) keys.push(fogCellKey(x, z));
    }
  }
  return keys;
}

function positionKey(playerId, worldId) {
  return playerId + "::" + worldId;
}

function activeZoneIdForWorld(world) {
  return String(world?.activeZoneId || world?.gameProject?.runtime?.activeZoneId || world?.spawn?.zoneRef || "").trim() || null;
}

function zonePackageForWorld(world, zoneId) {
  const targetZoneId = String(zoneId || "").trim();
  if (!targetZoneId) return world?.zonePackage || null;
  return world?.gameProject?.zones?.byId?.[targetZoneId] || world?.zones?.byId?.[targetZoneId] || null;
}

function zoneBoundsForPackage(zonePackage) {
  const bounds = zonePackage?.zone?.bounds || zonePackage?.bounds || zonePackage?.ground?.bounds || null;
  if (!bounds) return null;
  const minX = Number(bounds.minX);
  const maxX = Number(bounds.maxX);
  const minZ = Number(bounds.minZ);
  const maxZ = Number(bounds.maxZ);
  if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) return null;
  return {
    minX: Math.min(minX, maxX),
    maxX: Math.max(minX, maxX),
    minZ: Math.min(minZ, maxZ),
    maxZ: Math.max(minZ, maxZ)
  };
}

function pointInZonePackage(zonePackage, x, z, padding = 0) {
  const bounds = zoneBoundsForPackage(zonePackage);
  if (!bounds) return false;
  const px = Number(x);
  const pz = Number(z);
  const pad = Math.max(0, Number(padding) || 0);
  return Number.isFinite(px) && Number.isFinite(pz)
    && px >= bounds.minX - pad && px <= bounds.maxX + pad
    && pz >= bounds.minZ - pad && pz <= bounds.maxZ + pad;
}

function zonePackageForPosition(world, position, currentZoneId = null) {
  const x = Number(position?.x);
  const z = Number(position?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const current = zonePackageForWorld(world, currentZoneId);
  if (current && pointInZonePackage(current, x, z, 0.001)) return current;
  const packages = Array.isArray(world?.gameProject?.zones?.packages)
    ? world.gameProject.zones.packages
    : (Array.isArray(world?.zones?.packages) ? world.zones.packages : []);
  return packages.find(function (zonePackage) {
    return zonePackage?.zoneId && String(zonePackage.zoneId) !== String(currentZoneId || "") && pointInZonePackage(zonePackage, x, z, 0);
  }) || null;
}

// Kevin 21-11 (CPU bij 50 spelers): wie stilstaat (vechten, verzamelen, praten) hoeft niet elke tick opnieuw
// berekend te worden. Alleen overslaan als echt alles hetzelfde is: plek, hoogte, invoer, loopkaart en gebieden-build.
function idleUnchanged(service, state, inputState, movementIndex) {
  if (state.moving !== false || state.animation_state !== "idle") return false;
  const idle = service.idleByPlayerId?.get(String(state.player_id || ""));
  if (!idle || idle.index !== movementIndex || idle.x !== state.x || idle.y !== state.y || idle.z !== state.z) return false;
  if (Number.isFinite(Number(inputState?.inputSeq)) && normalizeInputSeq(inputState.inputSeq) !== (Number(state.last_processed_input_seq || 0) || 0)) return false;
  if (inputState?.clientSessionId && inputState.clientSessionId !== state.client_session_id) return false;
  const buildId = typeof service.spatialIndex === "function" ? service.spatialIndex().buildId : "";
  return (state.spatial_build_id || "") === (buildId || "");
}

function rememberIdle(service, state, movementIndex, resolved) {
  if (!service.idleByPlayerId) service.idleByPlayerId = new Map();
  const id = String(state.player_id || "");
  // Alleen onthouden als de hoogte al klopt (anders zet deze tick hem eerst goed en kijken we de volgende keer).
  if (resolved.x === state.x && resolved.y === state.y && resolved.z === state.z) {
    service.idleByPlayerId.set(id, { index: movementIndex, x: state.x, y: state.y, z: state.z });
  } else {
    service.idleByPlayerId.delete(id);
  }
}

// Wereld tekenen: wie stilstaat terwijl het terrein verandert (nieuwe build), komt weer met de voeten op de grond.
function idleGroundPosition(position, index, radius) {
  if (!index?.heightfield) return position;
  const y = groundHeightAt(index, position.x, position.z, position.y, radius);
  return Number.isFinite(y) && Math.abs(y - position.y) > 0.001 ? { x: position.x, y: y, z: position.z } : position;
}

function movementIndexForPlayerInput(worldContext, state, pointerTarget) {
  const index = worldContext?.walkabilityIndex || null;
  if (!index || !pointerTarget) return index;
  const currentZoneId = state?.current_zone_id || activeZoneIdForWorld(worldContext.world);
  const targetZonePackage = zonePackageForPosition(worldContext.world, pointerTarget, currentZoneId);
  if (!targetZonePackage?.zoneId || String(targetZonePackage.zoneId) === String(currentZoneId || "")) return index;
  if (!Array.isArray(index.surfaceBlockers) || index.surfaceBlockers.length === 0) return index;
  if (!worldContext.crossZoneWalkabilityIndex) {
    worldContext.crossZoneWalkabilityIndex = Object.assign({}, index, { surfaceBlockers: [] });
    // De afgeronde rand (Lopen en botsen) gaat niet mee met Object.assign: zelf doorgeven.
    if (index.edgeField) worldContext.crossZoneWalkabilityIndex.edgeField = index.edgeField;
  }
  return worldContext.crossZoneWalkabilityIndex;
}

// De obstakellijst (solids) komt uit de gedeelde runtime: client-voorspelling en server gebruiken zo exact
// dezelfde functie en dezelfde lijst (zie world-runtime.js).
export { solidCollisionEntriesForWorld };

export function portalArrivalPointFor(worldContext, target) {
  const model = target.model || {};
  const center = { x: num(model.x, 0), y: num(model.y, 0), z: num(model.z, 0) };
  const portalRadius = Math.max(0, num(model.collisionRadius, 0));
  const playerRadius = Math.max(0.05, num(worldContext.world?.player?.collisionRadius, 0.5));
  const facing = num(model.facing ?? model.rotationY, 0);
  if (portalRadius <= 0) return Object.assign({}, center, { facing });
  const spawn = defaultSpawnForZone(target.zonePackage);
  let angle = Math.atan2(num(spawn?.x, center.x) - center.x, num(spawn?.z, center.z) - center.z);
  if (!spawn || Math.hypot(num(spawn.x, center.x) - center.x, num(spawn.z, center.z) - center.z) < 0.5) angle = facing * Math.PI / 180;
  // Buiten het bereik van de terugportal: een klik naast je karakter mag je niet direct terugsturen.
  const portalRange = Math.max(0, num(target.portal?.range, 1));
  const distance = portalRadius + playerRadius + Math.max(2.5, portalRange + 1);
  const solids = Array.isArray(worldContext.solidColliders) ? worldContext.solidColliders : [];
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const tryAngle = angle + (attempt % 2 === 0 ? 1 : -1) * Math.ceil(attempt / 2) * (Math.PI / 4);
    const candidate = { x: center.x + Math.sin(tryAngle) * distance, y: center.y, z: center.z + Math.cos(tryAngle) * distance };
    const blocked = solids.some(function (solid) {
      if (!solid || solid.enabled === false) return false;
      if (Math.hypot(num(solid.x, 0) - center.x, num(solid.z, 0) - center.z) < 0.01) return false;
      return Math.hypot(num(solid.x, 0) - candidate.x, num(solid.z, 0) - candidate.z) < num(solid.radius, 0) + playerRadius;
    });
    if (!blocked) return Object.assign(candidate, { facing: tryAngle * 180 / Math.PI });
  }
  return Object.assign({ x: center.x + Math.sin(angle) * distance, y: center.y, z: center.z + Math.cos(angle) * distance }, { facing: angle * 180 / Math.PI });
}

function defaultSpawnForZone(zonePackage) {
  const spawns = Array.isArray(zonePackage?.spawns) ? zonePackage.spawns : [];
  return spawns.find(function (spawn) { return spawn && spawn.role === "zone_default"; }) || spawns[0] || null;
}

function spawnForZone(zonePackage, spawnId) {
  const targetSpawnId = String(spawnId || "").trim();
  const spawns = Array.isArray(zonePackage?.spawns) ? zonePackage.spawns : [];
  return spawns.find(function (spawn) { return spawn && spawn.spawnId === targetSpawnId; }) || defaultSpawnForZone(zonePackage);
}

function minimapForZone(world, zonePackage) {
  const activeMinimap = (Array.isArray(zonePackage?.minimaps) ? zonePackage.minimaps : []).find(function (minimap) {
    return minimap && minimap.enabled !== false;
  }) || null;
  if (!activeMinimap) return world?.minimap || null;
  const worldBakes = Array.isArray(world?.minimap?.bakes) ? world.minimap.bakes : [];
  const matchingBake = worldBakes.find(function (bake) {
    return bake && bake.minimapId && bake.minimapId === activeMinimap.minimapId;
  }) || worldBakes.find(function (bake) {
    return bake && bake.enabled !== false && bake.zoneRef === zonePackage?.zoneId;
  }) || null;
  const resolved = Object.assign({}, matchingBake || {}, activeMinimap);
  if (!resolved.bakedImageUrl && matchingBake?.bakedImageUrl) {
    resolved.bakedImageUrl = matchingBake.bakedImageUrl;
    resolved.bakedImageWidth = matchingBake.bakedImageWidth;
    resolved.bakedImageHeight = matchingBake.bakedImageHeight;
    resolved.bakedAt = matchingBake.bakedAt;
    resolved.bakedWorldHash = matchingBake.bakedWorldHash;
    resolved.bakedBounds = matchingBake.bakedBounds;
  }
  const game = Object.assign({}, world?.minimap?.game || {}, {
    enabled: world?.minimap?.game?.enabled !== false,
    sourceMode: "active_zone_registry",
    sourceMinimapId: resolved.minimapId || resolved.id || "zone_minimap"
  });
  return Object.assign({}, world?.minimap || {}, {
    bakes: [resolved].concat(worldBakes.filter(function (bake) {
      return bake && bake.minimapId !== resolved.minimapId;
    })),
    game
  });
}

function worldForZone(world, zoneId, spawnId = null) {
  const zonePackage = zonePackageForWorld(world, zoneId) || world?.zonePackage || null;
  if (!zonePackage?.zoneId) return world;
  const spawn = spawnForZone(zonePackage, spawnId) || world?.spawn || null;
  return Object.assign({}, world, {
    activeZoneId: zonePackage.zoneId,
    zonePackage: zonePackage,
    minimap: minimapForZone(world, zonePackage),
    spawn: spawn ? Object.assign({}, world?.spawn || {}, {
      spawnId: spawn.spawnId || null,
      role: spawn.role || null,
      zoneRef: spawn.zoneRef || zonePackage.zoneId,
      x: num(spawn.x, 0),
      y: Number.isFinite(Number(spawn.y)) ? num(spawn.y, 0) : num(world?.ground?.y, 0),
      z: num(spawn.z, 0),
      facing: num(spawn.facing, 0)
    }) : world?.spawn
  });
}

function publicSession(session) {
  if (!session) return null;
  return {
    id: session.id,
    deviceLabel: session.device_label || null,
    createdAt: session.created_at,
    expiresAt: session.expires_at,
    lastSeenAt: session.last_seen_at || session.created_at
  };
}

// Klassen: het gekozen uiterlijk van een character, alleen als het in de modellenlijst van zijn klasse staat.
// Anders het eerste model van de klasse; zonder modellen null (dan het spelermodel van de kaart Wereld).
export function characterModelFor(world, profile) {
  if (!profile) return null;
  const models = world?.gameProject?.catalogs?.playableCharacters?.[profile.selected_character_id]?.modelAssetIds;
  const list = Array.isArray(models) ? models : [];
  return list.includes(profile.model_asset_id) ? profile.model_asset_id : (list[0] || null);
}

// U2b (Kevin 2-12): gezicht, kapsel, baard, kleuren en lengte van een character, alleen wat (nog) in
// Instellingen > Character maken staat. null = het lichaam zoals het is.
// Zuinig: dit loopt bij elke positie-update, dus de keuzes 1 keer per build en de look 1 keer per tekst.
// M1 (15-12): de keuzes horen bij het lichaam (model) van het character; per build en per model 1 keer.
const LOOK_OPTIONS_BY_PROJECT = new WeakMap();
export function characterLookFor(world, profile) {
  if (!profile?.look_json) return null;
  const project = world?.gameProject || null;
  const model = characterModelFor(world, profile) || world?.player?.modelAssetId || "";
  let byModel = project ? LOOK_OPTIONS_BY_PROJECT.get(project) : null;
  if (!byModel) {
    byModel = new Map();
    if (project) LOOK_OPTIONS_BY_PROJECT.set(project, byModel);
  }
  let options = byModel.get(model);
  if (!options) {
    options = { value: lookOptions(project, model || null), looks: new Map() };
    byModel.set(model, options);
  }
  if (options.looks.has(profile.look_json)) return options.looks.get(profile.look_json);
  let raw = null;
  try { raw = JSON.parse(profile.look_json); } catch {}
  const look = normalizeLook(raw, options.value);
  if (options.looks.size > 2000) options.looks.clear();
  options.looks.set(profile.look_json, look);
  return look;
}

function publicPlayer(profile, world = null) {
  if (!profile) return null;
  return {
    id: profile.id,
    userId: profile.user_id,
    displayName: profile.display_name,
    selectedCharacterId: profile.selected_character_id || null,
    modelAssetId: characterModelFor(world, profile),
    look: characterLookFor(world, profile),
    currentWorldId: profile.current_world_id,
    createdAt: profile.created_at,
    updatedAt: profile.updated_at
  };
}

export function publicRemotePlayerSnapshot(profile, position, connectedSessionCount, worldId, modelAssetId = null, gear = null, look = null) {
  if (!profile || !position) return null;
  return {
    playerId: profile.id,
    displayName: profile.display_name,
    selectedCharacterId: profile.selected_character_id || null,
    modelAssetId: modelAssetId || null,
    // U2b: gezicht, kapsel, baard, kleuren en lengte (null = het lichaam zoals het is).
    look: look || null,
    // Uitrusting U1c (25-11): wat hij draagt (item-ID's); de game hangt wapen en schild aan zijn handen.
    gear: Array.isArray(gear) ? gear.slice() : [],
    position: {
      x: round(position.x),
      y: round(position.y),
      z: round(position.z),
      rotationY: round(position.rotation_y)
    },
    revision: Number(position.revision) || 0,
    updatedAt: position.updated_at,
    animationState: normalizeAnimationState(position.animation_state) || "idle",
    moving: position.moving === true,
    connectedSessionCount: Number(connectedSessionCount) || 0,
    isSelfAccount: false,
    worldId: worldId || position.world_id || null,
    zoneId: position.current_zone_id || null,
    serverReceivedAt: position.server_received_at || position.serverReceivedAt || null,
    serverSentAtMs: position.server_sent_at_ms || position.serverSentAtMs || null,
    serverTimeMs: position.server_time_ms || position.serverTimeMs || null,
    serverSeq: Number(position.server_seq || position.serverSeq || 0) || 0,
    lastProcessedInputSeq: Number(position.last_processed_input_seq || position.lastProcessedInputSeq || position.client_input_seq || position.clientInputSeq || 0) || 0,
    controllerEpoch: Number(position.controller_epoch || position.controllerEpoch || 0) || 0,
    teleport: position.teleport === true
  };
}

function publicRemotePlayerJoined(profile, position, connectedSessionCount, worldId, modelAssetId = null, gear = null, look = null) {
  const snapshot = publicRemotePlayerSnapshot(profile, position, connectedSessionCount, worldId, modelAssetId, gear, look);
  if (!snapshot) return null;
  return snapshot;
}

function publicRemotePlayerLeft(profile, worldId) {
  if (!profile) return null;
  return {
    playerId: profile.id,
    displayName: profile.display_name,
    worldId: worldId || profile.current_world_id || null,
    connectedSessionCount: 0,
    isSelfAccount: false
  };
}

function publicPosition(position, session, worldId) {
  if (!position) return null;
  const sourceDevice = session?.device_label || null;
  return {
    playerId: position.player_id,
    worldId: position.world_id || worldId,
    zoneId: position.current_zone_id || null,
    spawnId: position.current_spawn_id || null,
    activeCheckpointId: position.active_checkpoint_id || null,
    x: round(position.x),
    y: round(position.y),
    z: round(position.z),
    rotationY: round(position.rotation_y),
    revision: Number(position.revision) || 0,
    updatedAt: position.updated_at,
    sourceSessionId: position.last_update_source_session_id || null,
    lastUpdateSourceSessionId: position.last_update_source_session_id || null,
    sourceDevice: sourceDevice,
    animationState: normalizeAnimationState(position.animation_state) || "idle",
    moving: position.moving === true,
    lastProcessedInputSeq: Number(position.last_processed_input_seq || position.client_input_seq || 0) || 0,
    activeControllerSessionId: position.active_controller_session_id || null,
    controllerEpoch: Number(position.controller_epoch || 0) || 0,
    velocityX: round(position.velocity_x || 0),
    velocityZ: round(position.velocity_z || 0),
    teleport: position.teleport === true
  };
}

export function publicRemoteStateChange(position, session, worldId) {
  return {
    playerId: position.player_id,
    worldId: position.world_id || worldId,
    zoneId: position.current_zone_id || null,
    position: {
      x: round(position.x),
      y: round(position.y),
      z: round(position.z),
      rotationY: round(position.rotation_y)
    },
    revision: Number(position.revision) || 0,
    updatedAt: position.updated_at,
    animationState: normalizeAnimationState(position.animation_state) || "idle",
    moving: position.moving === true,
    serverReceivedAt: position.server_received_at || position.serverReceivedAt || null,
    serverSentAtMs: position.server_sent_at_ms || position.serverSentAtMs || null,
    serverTimeMs: position.server_time_ms || position.serverTimeMs || null,
    serverSeq: Number(position.server_seq || position.serverSeq || 0) || 0,
    lastProcessedInputSeq: Number(position.last_processed_input_seq || position.client_input_seq || 0) || 0,
    controllerEpoch: Number(position.controller_epoch || 0) || 0,
    teleport: position.teleport === true
  };
}

function extractInputState(payload) {
  const raw = payload && typeof payload === "object" ? payload : {};
  const clientSessionIdRaw = raw.clientSessionId || raw.client_session_id || null;
  const clientSentAtRaw = raw.clientSentAt ?? raw.client_sent_at ?? null;
  const controllerEpochRaw = raw.controllerEpoch ?? raw.controller_epoch ?? null;
  const inputRaw = raw.input && typeof raw.input === "object" ? raw.input : raw;
  const clientSessionId = typeof clientSessionIdRaw === "string" && clientSessionIdRaw.trim()
    ? clientSessionIdRaw.trim().slice(0, 128)
    : null;
  const inputSeqRaw = raw.inputSeq ?? raw.input_seq ?? raw.clientInputSeq ?? raw.client_input_seq ?? null;
  const inputSeq = Number.isInteger(Number(inputSeqRaw)) && Number(inputSeqRaw) >= 1
    ? Math.floor(Number(inputSeqRaw))
    : 0;
  const clientSentAt = Number.isFinite(Number(clientSentAtRaw)) ? num(clientSentAtRaw, 0) : null;
  const controllerEpoch = Number.isInteger(Number(controllerEpochRaw)) && Number(controllerEpochRaw) >= 0
    ? Math.floor(Number(controllerEpochRaw))
    : 0;
  const moveX = clamp(num(inputRaw.moveX ?? inputRaw.move_x ?? 0, 0), -1, 1);
  const moveZ = clamp(num(inputRaw.moveZ ?? inputRaw.move_z ?? 0, 0), -1, 1);
  const pointerTarget = normalizePointerTarget(inputRaw.pointerTarget ?? inputRaw.pointer_target ?? null);
  const sprint = inputRaw.sprint === true || inputRaw.run === true;
  const stop = inputRaw.stop === true;
  const settle = inputRaw.settle === true && Boolean(pointerTarget);
  const pathPoint = normalizePointerTarget(inputRaw.pathPoint ?? inputRaw.path_point ?? null);
  const clientPredictedPosition = normalizeClientPredictedPosition(
    raw.clientPredictedPosition
      ?? raw.client_predicted_position
      ?? raw.clientPosition
      ?? raw.client_position
      ?? null
  );
  return {
    input: {
      moveX: moveX,
      moveZ: moveZ,
      sprint: sprint,
      pointerTarget: pointerTarget,
      stop: stop,
      settle: settle,
      pathPoint: pathPoint
    },
    sourceDevice: typeof raw.sourceDevice === "string" && raw.sourceDevice.trim() ? raw.sourceDevice.trim().slice(0, 120) : null,
    teleport: raw.teleport === true,
    clientSessionId: clientSessionId,
    inputSeq: inputSeq,
    clientSentAt: clientSentAt,
    controllerEpoch: controllerEpoch,
    clientPredictedPosition: clientPredictedPosition
  };
}

export function assertClientMovementIntent(payload) {
  const raw = payload && typeof payload === "object" ? payload : {};
  const forbidden = raw.teleport === true
    || (raw.position && typeof raw.position === "object")
    || (raw.absolute && typeof raw.absolute === "object")
    || (raw.clientPredictedPosition && typeof raw.clientPredictedPosition === "object")
    || (raw.client_predicted_position && typeof raw.client_predicted_position === "object");
  if (!forbidden) return true;
  const error = new Error("Absolute positie of teleport is geen geldige clientintentie.");
  error.status = 400;
  error.code = "INPUT_REJECTED";
  throw error;
}

function buildClientIntentId(clientSessionId, clientInputSeq) {
  return String(clientSessionId || "client") + ":" + String(Math.max(1, Number(clientInputSeq) || 1));
}

function eventMessage(type, payload = {}, meta = {}) {
  return Object.assign({ type: type }, payload, meta);
}

export class MmoService {
  constructor(db, authService, repository) {
    this.db = db;
    this.authService = authService;
    this.repository = repository;
    this.characterService = new CharacterService(db);
    this.joinTickets = new JoinTickets();
    this.interestIndex = createInterestIndex({
      cellSize: Math.max(4, Number(process.env.GAME_AOI_CELL_SIZE || 64) || 64),
      farCells: Math.max(0, Math.floor(Number(process.env.GAME_AOI_FAR_CELLS || 2) || 0))
    });
    this.aoiPendingByConnectionId = new Map();
    this.aoiSentAtByKey = new Map();
    this.aoiVisibleByConnectionId = new Map();
    this.aoiStaticByConnectionId = new Map();
    this.wss = null;
    this.worldCache = null;
    this.connectionsById = new Map();
    this.connectionsBySessionId = new Map();
    this.connectionsByUserId = new Map();
    this.connectionsByWorldId = new Map();
    this.connectionsByPlayerId = new Map();
    this.connectedSessionIdsByUserId = new Map();
    this.playerStateCache = new Map();
    this.playerIdsByWorldId = new Map();
    this.primaryPresenceByPlayerId = new Map();
    // Uitrusting U1c (25-11): per speler de item-ID's die hij draagt (uit player_equipment), tot hij iets wisselt.
    this.gearByPlayerId = new Map();
    this.pendingDisconnectByPlayerId = new Map();
    this.positionCheckpoint = createPositionCheckpointer({
      write: (rows) => this.writePositionRows(rows),
      getRow: (key) => this.playerStateCache.get(key) || null,
      maxPending: POSITION_MAX_PENDING
    });
    this.positionFlushTimer = null;
    this.startPositionFlushTimer();
    // F2-E2-T04: schrijfkosten per label (positie-checkpoint, node03/04/05-operaties) en eventloopvertraging.
    this.dbWriteSamplesByLabel = new Map();
    this.onDbWrite = (label, durationMs) => {
      if (!this.dbWriteSamplesByLabel.has(label)) this.dbWriteSamplesByLabel.set(label, createSampleRing(2048));
      this.dbWriteSamplesByLabel.get(label).push(durationMs);
    };
    setOperationMetricsSink(this.onDbWrite);
    this.eventLoopDelay = monitorEventLoopDelay({ resolution: EVENT_LOOP_RESOLUTION_MS });
    this.eventLoopDelay.enable();
    this.perfWindowStartedAt = Date.now();
    this.latestInputByPlayerId = new Map();
    // Ticks zonder voortgang naar een looppunt (tegen een obstakel): daarna stopt de server zelf.
    this.pointerStallTicksByPlayerId = new Map();
    // Per speler de rij tussenpunten van de route die de client liep (zie updatePathQueue).
    this.pathQueueByPlayerId = new Map();
    // Ticktijden, zichtbaar voor de speler via /api/game/player (serverPerf).
    this.tickPerf = {
      loops: 0, ticks: 0, maxLoopMs: 0, avgLoopMs: 0, maxTickMs: 0, avgTickMs: 0,
      maxLateMs: 0, resets: 0, lostMs: 0, since: Date.now(),
      tps: null, tpsWindowStartedAt: Date.now(), tpsWindowTicks: 0,
      cpuPercent: null, cpuWindowUsage: process.cpuUsage()
    };
    this.playerDefeatStateByPlayerId = new Map();
    this.dirtyPlayerIdsByWorldId = new Map();
    this.lastWorldSnapshotAtMsByWorldId = new Map();
    this.lastInputSeqByClientSessionId = new Map();
    this.lastControllerEpochByClientSessionId = new Map();
    this.lastControllerByUserId = new Map();
    this.lastWorldBuildAt = 0;
    this.fogDiscoveryRuntimeByPlayerWorld = new Map();
    this.connectionSeq = 0;
    this.pendingRemoteBroadcastByPlayerId = new Map();
    this.remoteBroadcastTimer = null;
    this.remoteBroadcastFlushMs = WORLD_TICK_MS;
    this.serverTick = 0;
    this.snapshotSeq = 0;
    this.worldTickTimer = null;
    // Fase 05: canonieke vijanden/grondstoffen draaien in dezelfde worldtick (één muterende loop).
    this.actorRuntime = new ActorRuntime({
      db: this.db,
      canonicalBuild: () => (this.canonicalBuildProvider ? this.canonicalBuildProvider() : null),
      worldContext: () => this.getPublishedWorldContext(),
      spatial: () => this.spatialIndex(),
      playerStates: (worldId) => this.getWorldPlayerStates(worldId),
      isOnline: (playerId, worldId) => Boolean(this.getConnectionForPlayer(playerId, worldId)),
      isDefeated: (playerId) => this.isPlayerDefeatedForMovement(playerId),
      connections: (worldId) => Array.from(this.connectionsByWorldId.get(worldId) || [])
        .map((id) => this.connectionsById.get(id)).filter((connection) => connection && !connection.closed),
      send: (connection, payload) => send(connection.ws, payload),
      // Quest Builder stap 5: quest-vijanden voor de groep zien alleen de leden van die groep.
      partyOf: (playerId) => (this.partyRuntime ? this.partyRuntime.partyIdFor(playerId) : null),
      // U3b: blokken, rollen en verdoofd van spelers (minder schade, mis, verdoven).
      moves: () => this.playerMoves
    });
    this.playerMoves = new PlayerMoves({ rules: () => this.actorRuntime?.combatSettings || null, now: () => nowMs() });
    // Healing (2-11): regeneratie en tijdelijke effecten van spelers, 1x per seconde in dezelfde worldtick.
    this.vitalsRuntime = new VitalsRuntime({
      db: this.db,
      project: () => this.getPublishedWorldContext()?.world?.gameProject || null,
      playerStates: (worldId) => this.getWorldPlayerStates(worldId),
      isOnline: (playerId, worldId) => Boolean(this.getConnectionForPlayer(playerId, worldId)),
      connectionFor: (playerId, worldId) => this.getConnectionForPlayer(playerId, worldId),
      send: (connection, payload) => send(connection.ws, payload),
      onDefeat: (playerId, worldId) => this.stopPlayerForDefeat(playerId, worldId)
    });
    // MMO (3-11): groepen live (leden, level, levens, mana, online), 1x per seconde en meteen na een groepsactie.
    this.partyRuntime = new PartyRuntime({
      db: this.db,
      project: () => this.getPublishedWorldContext()?.world?.gameProject || null,
      playerStates: (worldId) => this.getWorldPlayerStates(worldId),
      connectionFor: (playerId, worldId) => this.getConnectionForPlayer(playerId, worldId || null),
      sendToPlayer: (playerId, payload) => this.sendToPlayer(playerId, payload),
      modelFor: (profile) => this.characterModel(profile),
      // Kevin 24-11: teamgenoot binnen = op de minimap bij de deur buiten.
      indoorAreaFor: (playerId) => this.indoorAreaForPlayer(playerId)
    });
    // MMO stap 2 (3-11): chat (Buurt, Groep, Fluisteren) en blokkeren. De server kiest wie het bericht krijgt.
    this.chatRuntime = new ChatRuntime({
      db: this.db,
      project: () => this.getPublishedWorldContext()?.world?.gameProject || null,
      playerStates: (worldId) => this.getWorldPlayerStates(worldId),
      connectionFor: (playerId) => this.getConnectionForPlayer(playerId, null),
      sendToPlayer: (playerId, payload) => this.sendToPlayer(playerId, payload),
      partyMemberIds: (playerId) => this.partyRuntime.memberIds(playerId),
      // Werkbank Fase 10: blokkeren haalt de vriendschap weg.
      onBlock: (playerId, otherId) => this.friendsRuntime.remove(playerId, otherId, true)
    });
    // Werkbank Fase 10: vriendenlijst (per account), met wie er online is.
    this.friendsRuntime = new FriendsRuntime({
      db: this.db,
      connectionFor: (playerId) => this.getConnectionForPlayer(playerId, null),
      sendToPlayer: (playerId, payload) => this.sendToPlayer(playerId, payload),
      hasBlocked: (playerId, otherId) => this.chatRuntime.hasBlocked(playerId, otherId)
    });
    this.worldClock = createWorldClock({ tickMs: WORLD_TICK_MS, maxCatchUpTicks: 3, maxLagMs: 1000, overrunLimit: 5 });
    this.startWorldTickLoop();
    this.serverSeq = 0;
    this.heartbeatTimer = setInterval(() => this.tickHeartbeats(), HEARTBEAT_INTERVAL_MS);
    if (typeof this.heartbeatTimer.unref === "function") this.heartbeatTimer.unref();
  }

  bindWebSocketServer(wss) {
    this.wss = wss;
    this.wss.on("connection", (ws, req) => {
      this.attachConnection(ws, req);
    });
  }

  shutdown() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.stopWorldTickLoop();
    if (this.remoteBroadcastTimer) clearTimeout(this.remoteBroadcastTimer);
    this.remoteBroadcastTimer = null;
    this.pendingRemoteBroadcastByPlayerId.clear();
    this.latestInputByPlayerId.clear();
    this.dirtyPlayerIdsByWorldId.clear();
    this.lastWorldSnapshotAtMsByWorldId.clear();
    if (this.positionFlushTimer) clearInterval(this.positionFlushTimer);
    this.positionFlushTimer = null;
    if (this.eventLoopDelay) this.eventLoopDelay.disable();
    try { this.positionCheckpoint.flushDue(); } catch {}
    for (const connection of this.connectionsById.values()) {
      closeSocket(connection.ws, 1001, "Server shutdown");
    }
    this.connectionsById.clear();
    this.connectionsBySessionId.clear();
    this.connectionsByUserId.clear();
    this.connectionsByWorldId.clear();
    this.connectionsByPlayerId.clear();
    this.connectedSessionIdsByUserId.clear();
    this.playerIdsByWorldId.clear();
    this.primaryPresenceByPlayerId.clear();
    for (const pending of this.pendingDisconnectByPlayerId.values()) {
      if (pending?.timer) clearTimeout(pending.timer);
    }
    this.pendingDisconnectByPlayerId.clear();
    this.fogDiscoveryRuntimeByPlayerWorld.clear();
  }

  startWorldTickLoop() {
    if (this.worldTickTimer) return;
    this.worldClock.setTickMs(this.currentWorldTickMs());
    this.worldClock.start(nowMs());
    this.worldTickTimer = setTimeout(() => this.runWorldTickLoop(), this.worldClock.tickMs);
    if (typeof this.worldTickTimer.unref === "function") this.worldTickTimer.unref();
  }

  stopWorldTickLoop() {
    if (!this.worldTickTimer) return;
    clearTimeout(this.worldTickTimer);
    this.worldTickTimer = null;
  }

  currentWorldTickMs() {
    try {
      return serverTickMsForWorldContext(this.getPublishedWorldContext());
    } catch {
      return WORLD_TICK_MS;
    }
  }

  shouldBroadcastWorldSnapshot(worldId, nowMsValue, snapshotIntervalMs) {
    const key = String(worldId || "").trim();
    if (!key) return false;
    const lastSnapshotAt = Number(this.lastWorldSnapshotAtMsByWorldId.get(key) || 0) || 0;
    return lastSnapshotAt <= 0 || nowMsValue - lastSnapshotAt >= snapshotIntervalMs;
  }

  markWorldSnapshotBroadcast(worldId, nowMsValue) {
    const key = String(worldId || "").trim();
    if (!key) return;
    this.lastWorldSnapshotAtMsByWorldId.set(key, nowMsValue);
  }

  // Een muterende loop per proces: alleen deze timer roept tickWorld aan (F2-E1-T04).
  // De klok (src/server/runtime/world-clock.js) bepaalt welke ticks draaien; max 3 per ronde,
  // een achterstand wordt de volgende ronde direct verder ingehaald, >1 s achter = reset.
  runWorldTickLoop() {
    this.stopWorldTickLoop();
    const currentAt = nowMs();
    this.worldClock.setTickMs(this.currentWorldTickMs());
    const plan = this.worldClock.plan(currentAt);
    if (plan.reset) {
      this.tickPerf.resets += 1;
      this.tickPerf.lostMs = this.worldClock.snapshot().lostMs;
    }
    for (const step of plan.ticks) {
      const startedAt = performance.now();
      this.tickWorld(step.atMs, step.deltaMs);
      const tickDurationMs = performance.now() - startedAt;
      const measuredAt = nowMs();
      this.worldClock.recordTickDuration(tickDurationMs, measuredAt);
      this.tickPerf.maxTickMs = Math.max(this.tickPerf.maxTickMs, tickDurationMs);
      this.tickPerf.avgTickMs = this.tickPerf.avgTickMs > 0 ? this.tickPerf.avgTickMs * 0.9 + tickDurationMs * 0.1 : tickDurationMs;
      this.tickPerf.tpsWindowTicks += 1;
      const tpsElapsedMs = measuredAt - this.tickPerf.tpsWindowStartedAt;
      if (tpsElapsedMs >= SERVER_TPS_WINDOW_MS) {
        this.tickPerf.tps = this.tickPerf.tpsWindowTicks * 1000 / tpsElapsedMs;
        const cpuDelta = process.cpuUsage(this.tickPerf.cpuWindowUsage);
        this.tickPerf.cpuPercent = ((cpuDelta.user + cpuDelta.system) / 1000) / tpsElapsedMs * 100;
        this.tickPerf.cpuWindowUsage = process.cpuUsage();
        this.tickPerf.tpsWindowStartedAt = measuredAt;
        this.tickPerf.tpsWindowTicks = 0;
      }
      this.tickPerf.maxLateMs = Math.max(this.tickPerf.maxLateMs, step.lateMs);
    }
    if (plan.ticks.length > 0) {
      const loopMs = nowMs() - currentAt;
      this.tickPerf.loops += 1;
      this.tickPerf.ticks += plan.ticks.length;
      this.tickPerf.maxLoopMs = Math.max(this.tickPerf.maxLoopMs, loopMs);
      this.tickPerf.avgLoopMs = this.tickPerf.avgLoopMs > 0 ? this.tickPerf.avgLoopMs * 0.95 + loopMs * 0.05 : loopMs;
    }
    this.worldTickTimer = setTimeout(() => this.runWorldTickLoop(), plan.delayMs);
    if (typeof this.worldTickTimer.unref === "function") this.worldTickTimer.unref();
  }

  setCanonicalBuildProvider(provider) {
    this.canonicalBuildProvider = typeof provider === "function" ? provider : null;
    this.worldCache = null;
    this.spatialCache = null;
  }

  invalidateWorldCache() {
    if (this.worldCache) this.worldCache.canonicalBuildId = "__asset_refresh__" + nowMs();
  }

  // Fase 04: Region/Area-index uit de actieve canonieke build (in geheugen, één keer per build opgebouwd).
  spatialIndex() {
    const canonical = this.canonicalBuildProvider ? this.canonicalBuildProvider() : null;
    const buildId = canonical?.buildId || "";
    if (this.spatialCache && this.spatialCache.buildId === buildId) return this.spatialCache;
    const world = canonical?.data?.world || null;
    this.spatialCache = { buildId, world, index: world ? createSpatialIndex(world) : null, worldMusic: canonical?.data?.worldMusic || null };
    return this.spatialCache;
  }

  // Server-authoritative membership: zet current_region_id/current_area_id op de (in-memory) state.
  // Wordt niet in player_positions opgeslagen; na een herstart rekent de eerste tick het opnieuw uit.
  assignSpatialMembership(nextState, previousState = null) {
    const spatial = this.spatialIndex();
    if (!spatial.index) {
      nextState.current_region_id = null;
      nextState.current_area_id = null;
      nextState.spatial_build_id = spatial.buildId || null;
      return nextState;
    }
    const xMm = metersToMm(nextState.x);
    const zMm = metersToMm(nextState.z);
    if (!Number.isFinite(xMm) || !Number.isFinite(zMm)) return nextState;
    const sameBuild = previousState?.spatial_build_id === spatial.buildId;
    const previous = sameBuild ? { regionId: previousState.current_region_id || null, areaId: previousState.current_area_id || null } : null;
    const membership = resolveMembership(spatial.index, xMm, zMm, previous);
    nextState.current_region_id = membership.regionId;
    nextState.current_area_id = membership.areaId;
    nextState.spatial_build_id = spatial.buildId;
    return nextState;
  }

  spatialMembershipPayload(state) {
    const spatial = this.spatialIndex();
    const region = state?.current_region_id && spatial.index ? spatial.index.regions.get(state.current_region_id) : null;
    const area = state?.current_area_id && spatial.index ? spatial.index.areas.get(state.current_area_id) : null;
    // Terugbouw zonder nodes: zonder eigen muziek van (deel)gebied speelt de muziek van de kaart Wereld.
    const worldMusic = spatial.worldMusic || null;
    const musicAssetId = area?.musicAssetId || region?.musicAssetId || worldMusic?.assetId || null;
    return {
      ok: true,
      playerId: state?.player_id || null,
      buildId: spatial.buildId || null,
      regionId: region?.regionId || null,
      regionName: region?.displayName || null,
      areaId: area?.areaId || null,
      areaName: area?.displayName || null,
      areaText: area?.enterText || null,
      // Binnenruimtes (22-11): camera van boven, geen lucht of mist, eigen licht (zie world-runtime setIndoor).
      indoor: indoorSettingsOf(area),
      musicAssetId,
      musicUrl: musicAssetId ? (spatial.world?.audio?.[musicAssetId] || (musicAssetId === worldMusic?.assetId ? worldMusic.url : null) || null) : null
    };
  }

  // Binnenruimtes (22-11): sta je in een deelgebied met 🏠 Binnen, dan is dit de plek buiten bij de deur (anders null).
  // Respawn, unstuck en reizen rekenen dan vanaf de deur buiten, niet vanaf de binnenruimte zelf.
  outsidePointFor(world, position) {
    const spatial = this.spatialIndex();
    if (!spatial.index || !position) return null;
    const xMm = metersToMm(position.x);
    const zMm = metersToMm(position.z);
    if (!Number.isFinite(xMm) || !Number.isFinite(zMm)) return null;
    const areaId = resolveMembership(spatial.index, xMm, zMm, null).areaId;
    if (!areaId || spatial.index.areas.get(areaId)?.indoor !== true) return null;
    if (!this.outsideCache || this.outsideCache.buildId !== spatial.buildId || this.outsideCache.world !== world) {
      const indoor = new Set();
      for (const [id, entry] of spatial.index.areas) if (entry?.indoor === true) indoor.add(id);
      const areaIdAt = (x, z) => resolveMembership(spatial.index, metersToMm(x), metersToMm(z), null).areaId;
      this.outsideCache = { buildId: spatial.buildId, world, points: outsidePointsByArea(doorwaysOf(world), indoor, areaIdAt) };
    }
    return this.outsideCache.points.get(areaId) || null;
  }

  // Kevin 24-11: in welk deelgebied met 🏠 Binnen staat deze speler (null = buiten)? Voor de minimap van de groep.
  indoorAreaForPlayer(playerId) {
    const worldId = this.getPublishedWorldContext()?.worldId;
    const state = worldId ? this.playerStateCache.get(this.getPlayerStateCacheKey(playerId, worldId)) : null;
    const areaId = state?.current_area_id || null;
    if (!areaId) return null;
    return this.spatialIndex().index?.areas.get(areaId)?.indoor === true ? areaId : null;
  }

  sendSpatialMembership(connection, state, worldId, toUser = false) {
    const payload = this.spatialMembershipPayload(state);
    const message = eventMessage("world:membership", payload, this.stampServerPayload(worldId, payload));
    if (toUser && connection?.player?.user_id) this.broadcastToUser(connection.player.user_id, message);
    else if (connection?.ws) send(connection.ws, message);
  }

  getPublishedWorldContext() {
    // Doelbeeld (fundament zonder nodes): de spelwereld komt alleen uit de actieve build. Er is geen oude
    // gepubliceerde node-wereld en geen menglaag meer. Zonder build draait de basiswereld met standaardwaarden.
    // Dit loopt elke worldtick: alleen bij een andere build wordt de wereld opnieuw opgebouwd.
    const canonical = this.canonicalBuildProvider ? this.canonicalBuildProvider() : null;
    const canonicalBuildId = canonical?.buildId || "";
    const publishedAt = "build:" + (canonicalBuildId || "basis");
    if (this.worldCache && this.worldCache.canonicalBuildId === canonicalBuildId) return this.worldCache;
    const world = buildRuntimeWorld(canonical?.data || {}, Object.assign({}, this.canonicalOverlayOptions || {}, { buildId: canonicalBuildId || null, publishedAt }));
    const worldId = worldIdFor(world);
    // Wereld tekenen: de hoogte van de grond komt uit de vakken in de assets (zelfde als editor en game).
    const assetService = this.canonicalOverlayOptions?.assetService || null;
    const walkabilityIndex = buildWalkabilityIndex(world, {
      readTerrainChunk: assetService && typeof assetService.readTerrainChunk === "function" ? (sha1) => assetService.readTerrainChunk(sha1) : null
    });
    // Publish/rollback replaces the compiled world, but not the live state of an
    // authored entity. Keep runtime-disabled colliders (dead/claimed/depleted)
    // disabled until Node03 rehydrates that same state against the new cache.
    const previousColliderEnabledByEntityId = new Map(
      (Array.isArray(this.worldCache?.solidColliders) ? this.worldCache.solidColliders : [])
        .filter((collider) => collider?.entityId)
        .map((collider) => [String(collider.entityId), collider.enabled !== false])
    );
    const solidColliders = solidCollisionEntriesForWorld(world);
    for (const collider of solidColliders) {
      const entityId = String(collider?.entityId || "");
      if (entityId && previousColliderEnabledByEntityId.has(entityId)) {
        collider.enabled = previousColliderEnabledByEntityId.get(entityId);
      }
    }
    this.worldCache = { world: world, worldId: worldId, publishedAt: publishedAt, canonicalBuildId: canonicalBuildId, walkabilityIndex: walkabilityIndex, solidColliders: solidColliders };
    this.lastWorldBuildAt = nowMs();
    return this.worldCache;
  }

  // Kevin 8-11: lopen op een loopvlak (brug) met "Alleen als vlag" alleen als de vlag voor deze speler klopt.
  movementIndexFor(worldContext, state, pointerTarget) {
    const index = movementIndexForPlayerInput(worldContext, state, pointerTarget);
    const flags = this.worldFlags;
    if (!flags || !index) return index;
    if (!this.flagIndexCache) this.flagIndexCache = new WeakMap();
    let cache = this.flagIndexCache.get(index);
    if (!cache) {
      cache = new Map();
      cache.hasFlags = (Array.isArray(index.walkables) ? index.walkables : []).some((walkable) => walkable?.flag);
      this.flagIndexCache.set(index, cache);
    }
    if (!cache.hasFlags) return index;
    const id = String(state?.player_id || "");
    return walkabilityForFlags(index, (flag) => flags.passes(id, flag), cache);
  }

  // Quest Builder stap 9: botsen alleen met wat deze speler ziet (NPC's en modellen met "Alleen als vlag").
  // Zelfde botsingen (zelfde objecten, dus aan/uit door dood of geplukt blijft gelden); per speler bewaard tot een vlag verandert.
  solidsForPlayer(worldContext, playerId) {
    const solids = Array.isArray(worldContext?.solidColliders) ? worldContext.solidColliders : [];
    const flags = this.worldFlags;
    if (!flags || !solids.length) return solids;
    if (worldContext.flagSolidsOf !== solids) {
      worldContext.flagSolidsOf = solids;
      worldContext.hasFlagSolids = solids.some((solid) => solid?.flag);
    }
    if (!worldContext.hasFlagSolids) return solids;
    if (!this.flagSolidsByPlayer || this.flagSolidsByPlayer.size > 2000) this.flagSolidsByPlayer = new Map();
    const id = String(playerId || "");
    const cached = this.flagSolidsByPlayer.get(id);
    if (cached && cached.solids === solids && cached.version === flags.version) return cached.list;
    const list = solids.filter((solid) => !solid?.flag || flags.passes(id, solid.flag));
    this.flagSolidsByPlayer.set(id, { solids, version: flags.version, list });
    return list;
  }

  setWorldEntityColliderEnabled(entityId, enabled) {
    const id = String(entityId || "").trim();
    if (!id || !this.worldCache || !Array.isArray(this.worldCache.solidColliders)) return 0;
    let changed = 0;
    for (const collider of this.worldCache.solidColliders) {
      if (String(collider?.entityId || "") !== id) continue;
      const nextEnabled = enabled !== false;
      if (collider.enabled !== nextEnabled) changed += 1;
      collider.enabled = nextEnabled;
    }
    if (changed) this.worldCache.collisionRevision = (this.worldCache.collisionRevision || 0) + 1;
    return changed;
  }

  buildGameWorldResponse() {
    return this.getPublishedWorldContext().world;
  }

  gameWorldForZone(world, zoneId, spawnId = null) {
    return worldForZone(world, zoneId, spawnId);
  }

  // Kevin 21-11 (CPU): per wereld één keer (werd per lopende speler per tick opnieuw gemaakt).
  fogConfigForWorld(world) {
    if (!world || typeof world !== "object") return normalizeFogConfig(world);
    if (!this.fogConfigCache) this.fogConfigCache = new WeakMap();
    let config = this.fogConfigCache.get(world);
    if (!config) {
      config = normalizeFogConfig(world);
      this.fogConfigCache.set(world, config);
    }
    return config;
  }

  fogRevealAreasForWorld(world) {
    if (!world || typeof world !== "object") return revealEnabledAreaRecords(world);
    if (!this.fogAreasCache) this.fogAreasCache = new WeakMap();
    let areas = this.fogAreasCache.get(world);
    if (!areas) {
      areas = revealEnabledAreaRecords(world);
      this.fogAreasCache.set(world, areas);
    }
    return areas;
  }

  fogRuntimeKey(playerId, worldId, mapLayer = "overworld") {
    return String(playerId || "") + "::" + String(worldId || "") + "::" + String(mapLayer || "overworld");
  }

  normalizeFogRuntimeState(playerId, worldId, mapLayer) {
    const key = this.fogRuntimeKey(playerId, worldId, mapLayer);
    let state = this.fogDiscoveryRuntimeByPlayerWorld.get(key);
    if (!state) {
      state = {
        lastCellKey: null,
        lastCellX: null,
        lastCellZ: null,
        lastMovementSaveAtMs: 0,
        revealedAreaIds: new Set()
      };
      this.fogDiscoveryRuntimeByPlayerWorld.set(key, state);
    }
    return state;
  }

  insertFogDiscoveryCells(playerId, worldId, mapLayer, cellKeys, discoveryType = "movement", sourceAreaId = null) {
    const keys = normalizeFogCellKeys(cellKeys);
    if (!playerId || !worldId || !keys.length) return [];
    const discoveredAt = now();
    const insert = this.db.prepare(
      "INSERT OR IGNORE INTO player_fog_discovery_cells " +
      "(player_id, world_id, map_layer, cell_key, discovery_type, source_area_id, discovered_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    );
    const inserted = [];
    // Kevin 21-11 (CPU): vakjes die deze speler net al heeft niet elke keer opnieuw naar de database (INSERT OR IGNORE
    // + COMMIT per looprondje). Het geheugen geldt 5 minuten, zodat een reset van de kaart vanzelf weer meetelt.
    if (!this.fogKnownCells) this.fogKnownCells = new Map();
    const knownKey = this.fogRuntimeKey(playerId, worldId, mapLayer);
    let known = this.fogKnownCells.get(knownKey);
    if (!known || nowMs() - known.at > 300000 || known.keys.size > 50000) {
      known = { at: nowMs(), keys: new Set() };
      this.fogKnownCells.set(knownKey, known);
    }
    const fresh = keys.filter((cellKey) => !known.keys.has(cellKey));
    if (!fresh.length) return inserted;
    // Unstuck verwerkt de kaart binnen de bestaande spelactie-transactie.
    const ownTransaction = this.db.isTransaction !== true;
    if (ownTransaction) this.db.exec("BEGIN");
    try {
      for (const cellKey of fresh) {
        const result = insert.run(playerId, worldId, mapLayer, cellKey, discoveryType, sourceAreaId || null, discoveredAt, discoveredAt);
        if (result.changes > 0) inserted.push(cellKey);
      }
      if (ownTransaction) {
        this.db.exec("COMMIT");
        for (const cellKey of fresh) known.keys.add(cellKey);
      }
    } catch (error) {
      if (ownTransaction) {
        try { this.db.exec("ROLLBACK"); } catch {}
      }
      throw error;
    }
    return inserted;
  }

  listFogDiscoveryCells(playerId, worldId, mapLayer = "overworld") {
    if (!playerId || !worldId) return [];
    return this.db.prepare(
      "SELECT cell_key FROM player_fog_discovery_cells WHERE player_id = ? AND world_id = ? AND map_layer = ? ORDER BY cell_key"
    ).all(playerId, worldId, mapLayer).map(function (row) {
      return row.cell_key;
    });
  }

  countFogDiscoveryCells(playerId, worldId, mapLayer = "overworld") {
    if (!playerId || !worldId) return 0;
    const row = this.db.prepare(
      "SELECT COUNT(*) AS total FROM player_fog_discovery_cells WHERE player_id = ? AND world_id = ? AND map_layer = ?"
    ).get(playerId, worldId, mapLayer);
    return Number(row?.total || 0) || 0;
  }

  clearFogDiscoveryCells(playerId, worldId, mapLayer = "overworld") {
    if (!playerId || !worldId) return 0;
    const result = this.db.prepare(
      "DELETE FROM player_fog_discovery_cells WHERE player_id = ? AND world_id = ? AND map_layer = ?"
    ).run(playerId, worldId, mapLayer);
    const runtimeKey = this.fogRuntimeKey(playerId, worldId, mapLayer);
    this.fogDiscoveryRuntimeByPlayerWorld.delete(runtimeKey);
    this.fogKnownCells?.delete(runtimeKey);
    return Number(result?.changes || 0) || 0;
  }

  processFogForPosition(profile, worldContext, position, options = {}) {
    const config = this.fogConfigForWorld(worldContext?.world);
    if (!config.enabled || !profile?.id || !worldContext?.worldId || !position) {
      return { ok: true, enabled: false, newlyDiscoveredCellKeys: [], areaReveals: [], config };
    }
    const mapLayer = config.mapLayer || "overworld";
    const runtime = this.normalizeFogRuntimeState(profile.id, worldContext.worldId, mapLayer);
    // Kevin 21-11 (CPU): de vakjes rond de speler pas uitrekenen als er echt opgeslagen moet worden.
    const center = fogCellForPosition(position, config);
    const centerKey = fogCellKey(center.x, center.z);
    const force = options.force === true;
    const currentMs = nowMs();
    // Kevin 24-11: binnen een eigen mist (vakjes van 1 m) die alleen in de kamer waar je bent weggaat.
    const room = this.indoorFogAreaAt(position);
    if (room) return this.processIndoorFog(profile, worldContext, position, room, config, runtime, force, currentMs, options);
    const previousCell = runtime.lastCellKey ? parseFogCellKey(runtime.lastCellKey) : null;
    const movedCells = previousCell
      ? Math.max(Math.abs(center.x - previousCell.x), Math.abs(center.z - previousCell.z))
      : Infinity;
    const movementDue = force
      || !runtime.lastCellKey
      || (
        movedCells >= config.movementThreshold
        && currentMs - Number(runtime.lastMovementSaveAtMs || 0) >= config.saveIntervalMs
      );
    const newlyDiscovered = [];
    const areaReveals = [];
    if (movementDue) {
      const movement = movementRevealCellsForPosition(position, config);
      const inserted = this.insertFogDiscoveryCells(profile.id, worldContext.worldId, mapLayer, movement.keys, "movement", null);
      newlyDiscovered.push.apply(newlyDiscovered, inserted);
      runtime.lastCellKey = centerKey;
      runtime.lastCellX = movement.center.x;
      runtime.lastCellZ = movement.center.z;
      runtime.lastMovementSaveAtMs = currentMs;
    }
    // Gebieden die de mist weghalen: hooguit 4x per seconde kijken (was elke tick); bij force altijd.
    const checkAreas = force || !runtime.areaCheckAtMs || currentMs - runtime.areaCheckAtMs >= 250;
    if (checkAreas) runtime.areaCheckAtMs = currentMs;
    for (const area of checkAreas ? this.fogRevealAreasForWorld(worldContext.world) : []) {
      const areaId = String(area.areaId || area.id || "").trim();
      if (!areaId || !pointInArea(area, position.x, position.z, 0)) continue;
      if (!force && runtime.revealedAreaIds.has(areaId)) continue;
      const keys = areaRevealCellKeys(area, config);
      if (!keys.length) {
        runtime.revealedAreaIds.add(areaId);
        continue;
      }
      const areaDiscoveryType = options.reason === "spawn" || options.reason === "login" || options.reason === "teleport"
        ? "area_spawn"
        : "area_enter";
      const inserted = this.insertFogDiscoveryCells(profile.id, worldContext.worldId, mapLayer, keys, areaDiscoveryType, areaId);
      newlyDiscovered.push.apply(newlyDiscovered, inserted);
      runtime.revealedAreaIds.add(areaId);
      areaReveals.push({
        areaId: areaId,
        label: area.label || areaId,
        discoveryType: areaDiscoveryType,
        revealedCellCount: keys.length,
        newlyDiscoveredCellCount: inserted.length
      });
    }
    const uniqueNew = Array.from(new Set(newlyDiscovered));
    // Kevin 21-11 (CPU): tellen (SELECT COUNT) alleen als er iets nieuws is of bij force; dat gebeurde elke tick.
    const discoveredCount = uniqueNew.length || force ? this.countFogDiscoveryCells(profile.id, worldContext.worldId, mapLayer) : null;
    if (uniqueNew.length && options.broadcast !== false && profile.user_id) {
      const payload = {
        ok: true,
        type: "fog:discovery",
        worldId: worldContext.worldId,
        playerId: profile.id,
        mapLayer: mapLayer,
        newlyDiscoveredCellKeys: uniqueNew,
        discoveredCount: discoveredCount,
        movementCellKey: centerKey,
        areaReveals: areaReveals,
        config: config
      };
      this.broadcastToUser(profile.user_id, eventMessage("fog:discovery", payload, this.stampServerPayload(worldContext.worldId, payload)));
    }
    return {
      ok: true,
      enabled: true,
      worldId: worldContext.worldId,
      playerId: profile.id,
      mapLayer: mapLayer,
      newlyDiscoveredCellKeys: uniqueNew,
      discoveredCount: discoveredCount,
      movementCellKey: centerKey,
      areaReveals: areaReveals,
      config: config
    };
  }

  // Het kleinste deelgebied met 🏠 Binnen op deze plek (meters), of null.
  indoorFogAreaAt(position) {
    const index = this.spatialIndex().index;
    if (!index) return null;
    const xMm = metersToMm(position?.x);
    const zMm = metersToMm(position?.z);
    if (!Number.isFinite(xMm) || !Number.isFinite(zMm)) return null;
    let best = null;
    let bestSize = Infinity;
    for (const areaId of index.cells[cellKeyForPointMm(xMm, zMm)]?.areas || []) {
      const area = index.areas.get(areaId);
      if (area?.indoor !== true) continue;
      try {
        if (!areaContains(area, xMm, zMm)) continue;
        const box = areaBoundsMm(area);
        const size = (box.maxXMm - box.minXMm) * (box.maxZMm - box.minZMm);
        if (size < bestSize) { best = area; bestSize = size; }
      } catch { /* kapotte vorm */ }
    }
    return best;
  }

  processIndoorFog(profile, worldContext, position, room, config, runtime, force, currentMs, options) {
    const layer = indoorFogLayer(config);
    const key = Math.floor(num(position.x)) + ":" + Math.floor(num(position.z)) + "@" + room.areaId;
    let inserted = [];
    // Hooguit 4x per seconde, en alleen als je een vakje verder bent (of in een andere kamer).
    if (force || (runtime.indoorKey !== key && currentMs - Number(runtime.indoorAtMs || 0) >= 250)) {
      runtime.indoorKey = key;
      runtime.indoorAtMs = currentMs;
      inserted = this.insertFogDiscoveryCells(profile.id, worldContext.worldId, layer, indoorRevealCellKeys(room, position, config.indoor?.revealRadius), "movement", room.areaId);
    }
    const result = { ok: true, enabled: true, indoor: true, worldId: worldContext.worldId, playerId: profile.id, mapLayer: layer,
      newlyDiscoveredCellKeys: inserted, discoveredCount: null, movementCellKey: key, areaReveals: [], config };
    if (inserted.length && options.broadcast !== false && profile.user_id) {
      const payload = Object.assign({ type: "fog:discovery" }, result);
      this.broadcastToUser(profile.user_id, eventMessage("fog:discovery", payload, this.stampServerPayload(worldContext.worldId, payload)));
    }
    return result;
  }

  getFogDiscoverySnapshot(req) {
    const sessionContext = this.getSessionContextFromRequest(req);
    this.authService.touchSession(sessionContext.session.id, false);
    const worldContext = this.getPublishedWorldContext();
    const profile = this.ensurePlayerProfile(sessionContext.user, worldContext);
    const position = this.ensurePlayerPosition(profile, worldContext, sessionContext);
    const config = this.fogConfigForWorld(worldContext.world);
    if (config.enabled) {
      this.processFogForPosition(profile, worldContext, position, {
        force: true,
        reason: "login",
        broadcast: false
      });
    }
    const mapLayer = config.mapLayer || "overworld";
    const cells = config.enabled ? this.listFogDiscoveryCells(profile.id, worldContext.worldId, mapLayer) : [];
    return {
      ok: true,
      enabled: config.enabled === true,
      playerId: profile.id,
      worldId: worldContext.worldId,
      mapLayer: mapLayer,
      config: config,
      discoveredCellKeys: cells,
      discoveredCount: cells.length,
      indoorDiscoveredCellKeys: config.enabled ? this.listFogDiscoveryCells(profile.id, worldContext.worldId, indoorFogLayer(config)) : [],
      stateSemantics: {
        discovered: "persisted cells in discoveredCellKeys",
        currentlyVisible: "not implemented in NODE-02.5",
        unknown: "implicit cells absent from discoveredCellKeys"
      }
    };
  }

  updateFogDiscoveryForCurrentPlayer(req, payload = {}) {
    const sessionContext = this.getSessionContextFromRequest(req);
    this.authService.touchSession(sessionContext.session.id, false);
    const worldContext = this.getPublishedWorldContext();
    const profile = this.ensurePlayerProfile(sessionContext.user, worldContext);
    const position = this.ensurePlayerPosition(profile, worldContext, sessionContext);
    const config = this.fogConfigForWorld(worldContext.world);
    const mapLayer = config.mapLayer || "overworld";
    if (payload?.reset === true) {
      const deletedCount = this.clearFogDiscoveryCells(profile.id, worldContext.worldId, mapLayer)
        + this.clearFogDiscoveryCells(profile.id, worldContext.worldId, indoorFogLayer(config));
      return {
        ok: true,
        reset: true,
        enabled: config.enabled === true,
        worldId: worldContext.worldId,
        playerId: profile.id,
        mapLayer: mapLayer,
        deletedCount: deletedCount,
        discoveredCellKeys: [],
        discoveredCount: 0,
        config: config
      };
    }
    const result = this.processFogForPosition(profile, worldContext, position, {
      force: payload?.force === true,
      reason: payload?.reason || "movement",
      broadcast: false
    });
    const payloadMapLayer = String(payload?.mapLayer || payload?.map_layer || mapLayer || "overworld");
    const clientCellKeys = payloadMapLayer === mapLayer
      ? normalizeFogCellKeys(payload?.discoveredCellKeys || payload?.discovered_cell_keys || payload?.clientDiscoveredCellKeys || [])
      : [];
    const clientInserted = result.enabled === true
      ? this.insertFogDiscoveryCells(profile.id, worldContext.worldId, mapLayer, clientCellKeys, "client", null)
      : [];
    const newlyDiscoveredCellKeys = Array.from(new Set([].concat(result.indoor ? [] : result.newlyDiscoveredCellKeys || [], clientInserted)));
    const discoveredCount = result.enabled === true
      ? this.countFogDiscoveryCells(profile.id, worldContext.worldId, mapLayer)
      : 0;
    if (clientInserted.length && profile.user_id) {
      const eventPayload = {
        ok: true,
        type: "fog:discovery",
        worldId: worldContext.worldId,
        playerId: profile.id,
        mapLayer: mapLayer,
        newlyDiscoveredCellKeys: clientInserted,
        discoveredCount: discoveredCount,
        movementCellKey: result.movementCellKey || null,
        areaReveals: result.areaReveals || [],
        config: config
      };
      this.broadcastToUser(profile.user_id, eventMessage("fog:discovery", eventPayload, this.stampServerPayload(worldContext.worldId, eventPayload)));
    }
    return Object.assign({}, result, {
      mapLayer: mapLayer,
      newlyDiscoveredCellKeys: newlyDiscoveredCellKeys,
      discoveredCount: discoveredCount,
      discoveredCellKeys: payload?.includeAll === true && result.enabled
        ? this.listFogDiscoveryCells(profile.id, worldContext.worldId, mapLayer)
        : undefined
    });
  }

  getSessionContextFromRequest(req) {
    const current = this.authService.currentSession(req);
    if (!current) {
      const error = new Error("Niet ingelogd.");
      error.status = 401;
      throw error;
    }
    return current;
  }

  characterModel(profile) {
    try { return characterModelFor(this.getPublishedWorldContext().world, profile); } catch { return null; }
  }

  characterLook(profile) {
    try { return characterLookFor(this.getPublishedWorldContext().world, profile); } catch { return null; }
  }

  // Klassen: een account heeft per klasse een character. users.active_profile_id = waarmee je nu speelt.
  activeProfileForUser(userId) {
    const active = this.db.prepare("SELECT p.* FROM users u JOIN player_profiles p ON p.id = u.active_profile_id AND p.user_id = u.id WHERE u.id = ? LIMIT 1").get(userId);
    return active || this.db.prepare("SELECT * FROM player_profiles WHERE user_id = ? ORDER BY created_at, id LIMIT 1").get(userId) || null;
  }

  ensurePlayerProfile(user, worldContext) {
    const existing = this.activeProfileForUser(user.id);
    const currentWorldId = worldContext.worldId;
    const defaultZoneId = activeZoneIdForWorld(worldContext.world);
    const displayName = String(existing?.display_name || user.username || "player").trim() || "player";
    const selectedCharacterId = existing?.selected_character_id || null;
    const nowIso = now();
    if (existing) {
      const currentZoneId = existing.current_world_id === currentWorldId
        ? (existing.current_zone_id || defaultZoneId)
        : defaultZoneId;
      if (existing.current_world_id !== currentWorldId || existing.current_zone_id !== currentZoneId || existing.display_name !== displayName) {
        this.db.prepare("UPDATE player_profiles SET display_name = ?, selected_character_id = ?, current_world_id = ?, current_zone_id = ?, updated_at = ? WHERE id = ?")
          .run(displayName, selectedCharacterId, currentWorldId, currentZoneId, nowIso, existing.id);
        return this.db.prepare("SELECT * FROM player_profiles WHERE id = ?").get(existing.id);
      }
      return existing;
    }
    const profileId = "player_" + crypto.randomUUID();
    this.db.prepare("INSERT INTO player_profiles (id, user_id, display_name, selected_character_id, current_world_id, current_zone_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(profileId, user.id, displayName, null, currentWorldId, defaultZoneId, nowIso, nowIso);
    this.db.prepare("UPDATE users SET active_profile_id = ? WHERE id = ?").run(profileId, user.id);
    return this.db.prepare("SELECT * FROM player_profiles WHERE id = ?").get(profileId);
  }

  // F2-E1-T02: een character per profiel; een nieuwe sessie neemt de lease over (epoch +1).
  // Bestaand gedrag (meerdere apparaten, controller-overname) blijft; de lease is nu alleen registratie.
  acquireCharacterLease(profile, session) {
    try {
      this.characterService.ensureCharacter(profile);
      return this.characterService.acquireLease(profile.id, session?.id || null);
    } catch {
      return null;
    }
  }

  // FIX: op het hot path (elk input-bericht, elke tick) geen SELECT meer doen.
  // Het profiel hangt al aan de verbinding; alleen bij een wereldwissel of
  // ontbrekend profiel valt dit terug op de databaseroute.
  resolveConnectionProfile(connection, worldContext) {
    const cached = connection?.player || null;
    if (cached && cached.current_world_id === worldContext.worldId) return cached;
    const profile = this.ensurePlayerProfile(connection.user, worldContext);
    if (connection) connection.player = profile;
    return profile;
  }

  syncPlayerProfileZone(profile, worldId, zoneId) {
    if (!profile || !worldId || !zoneId) return;
    if (profile.current_world_id === worldId && profile.current_zone_id === zoneId) return;
    profile.current_world_id = worldId;
    profile.current_zone_id = zoneId;
    profile.updated_at = now();
    this.db.prepare("UPDATE player_profiles SET current_world_id = ?, current_zone_id = ?, updated_at = ? WHERE id = ?")
      .run(worldId, zoneId, profile.updated_at, profile.id);
  }

  alignPositionZoneWithBounds(profile, worldContext, position, sessionContext = null, options = {}) {
    if (!position || !worldContext?.world) return position;
    const currentZoneId = position.current_zone_id || activeZoneIdForWorld(worldContext.world);
    const zonePackage = zonePackageForPosition(worldContext.world, position, currentZoneId);
    if (!zonePackage?.zoneId || zonePackage.zoneId === position.current_zone_id) return position;
    const session = sessionContext?.session || sessionContext || null;
    position.current_zone_id = zonePackage.zoneId;
    // Bewaar de laatste portal/respawnplek voor Unstuck, ook na lopend wisselen van zone.
    position.revision = (Number(position.revision) || 0) + 1;
    position.updated_at = now();
    position.updated_at_ms = nowMs();
    position.last_update_source_session_id = session?.id || position.last_update_source_session_id || null;
    position.teleport = false;
    this.playerStateCache.set(this.getPlayerStateCacheKey(position.player_id, position.world_id), position);
    this.syncPlayerProfileZone(profile, worldContext.worldId, zonePackage.zoneId);
    if (options.markDirty !== false) this.markPlayerDirty(position.world_id, position.player_id);
    if (options.persist !== false) this.schedulePersist(position, null, options.immediate === true);
    return position;
  }

  ensurePlayerPosition(profile, worldContext, sessionContext) {
    const worldId = worldContext.worldId;
    const cacheKey = positionKey(profile.id, worldId);
    const cached = this.playerStateCache.get(cacheKey);
    if (cached) return this.alignPositionZoneWithBounds(profile, worldContext, cached, sessionContext);
    const existing = this.db.prepare("SELECT * FROM player_positions WHERE player_id = ? AND world_id = ? LIMIT 1")
      .get(profile.id, worldId);
    if (existing) {
      const normalized = this.normalizePositionRecord(existing, sessionContext, worldId);
      this.playerStateCache.set(cacheKey, normalized);
      return this.alignPositionZoneWithBounds(profile, worldContext, normalized, sessionContext, { immediate: true });
    }
    const spawn = spawnFromWorld(worldContext.world);
    const currentZoneId = spawn.zoneId || activeZoneIdForWorld(worldContext.world);
    const createdAt = now();
    const record = {
      player_id: profile.id,
      world_id: worldId,
      current_zone_id: currentZoneId,
      current_spawn_id: spawn.spawnId || null,
      active_checkpoint_id: null,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      rotation_y: spawn.rotationY,
      revision: 1,
      last_update_source_session_id: sessionContext?.session?.id || null,
      updated_at: createdAt,
      updated_at_ms: nowMs(),
      velocity_x: 0,
      velocity_z: 0,
      animation_state: "idle",
      moving: false,
      last_processed_input_seq: 0,
      active_controller_session_id: sessionContext?.session?.id || null,
      controller_epoch: 0,
      client_session_id: null,
      client_input_seq: 0,
      last_input_received_at_ms: 0,
      teleport: false
    };
    this.db.prepare("INSERT INTO player_positions (player_id, world_id, current_zone_id, current_spawn_id, active_checkpoint_id, x, y, z, rotation_y, revision, last_update_source_session_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(record.player_id, record.world_id, record.current_zone_id, record.current_spawn_id, record.active_checkpoint_id, record.x, record.y, record.z, record.rotation_y, record.revision, record.last_update_source_session_id, record.updated_at);
    const normalized = this.normalizePositionRecord(record, sessionContext, worldId);
    this.playerStateCache.set(cacheKey, normalized);
    this.processFogForPosition(profile, worldContext, normalized, {
      force: true,
      reason: "spawn",
      broadcast: false
    });
    this.recordEvent("player_position_created", sessionContext?.user?.id || profile.user_id, profile.id, sessionContext?.session?.id || null);
    return normalized;
  }

  normalizePositionRecord(record, sessionContext, worldId) {
    const sourceSessionId = record.last_update_source_session_id || null;
    const sourceDevice = sessionContext?.session?.device_label || null;
    const updatedAtMs = Number.isFinite(Number(record.updated_at_ms)) ? Number(record.updated_at_ms) : Date.parse(record.updated_at || "") || nowMs();
    return {
      player_id: record.player_id,
      world_id: record.world_id || worldId,
      current_zone_id: record.current_zone_id || null,
      current_spawn_id: record.current_spawn_id || null,
      active_checkpoint_id: record.active_checkpoint_id || null,
      x: num(record.x, 0),
      y: num(record.y, 0),
      z: num(record.z, 0),
      rotation_y: num(record.rotation_y, 0),
      velocity_x: num(record.velocity_x, 0),
      velocity_z: num(record.velocity_z, 0),
      revision: Number(record.revision) || 0,
      last_update_source_session_id: sourceSessionId,
      updated_at: record.updated_at || now(),
      updated_at_ms: updatedAtMs,
      source_device: sourceDevice,
      animation_state: normalizeAnimationState(record.animation_state) || "idle",
      moving: record.moving === true,
      last_processed_input_seq: Number(record.last_processed_input_seq || record.client_input_seq || 0) || 0,
      active_controller_session_id: record.active_controller_session_id || sourceSessionId || null,
      controller_epoch: Number(record.controller_epoch || 0) || 0,
      client_session_id: record.client_session_id || null,
      client_input_seq: Number(record.client_input_seq || 0) || 0,
      client_intent_id: record.client_intent_id || null,
      client_sent_at: record.client_sent_at || null,
      server_received_at: record.server_received_at || null,
      last_input_received_at_ms: Number(record.last_input_received_at_ms || 0) || 0,
      teleport: record.teleport === true,
      last_processed_input_at_ms: Number(record.last_processed_input_at_ms || 0) || 0
    };
  }

  serverPerfSnapshot() {
    const perf = this.tickPerf || {};
    const tickHealth = this.serverTickHealthSnapshot();
    return {
      tickMs: this.currentWorldTickMs(),
      tps: tickHealth.tps,
      targetTps: tickHealth.targetTps,
      mspt: tickHealth.mspt,
      cpuPercent: tickHealth.cpuPercent,
      tickBudgetMs: tickHealth.tickBudgetMs,
      tickStatus: tickHealth.status,
      ticks: perf.ticks || 0,
      avgLoopMs: Math.round((perf.avgLoopMs || 0) * 10) / 10,
      maxLoopMs: Math.round(perf.maxLoopMs || 0),
      maxTickMs: Math.round((perf.maxTickMs || 0) * 10) / 10,
      maxLateMs: Math.round(perf.maxLateMs || 0),
      resets: perf.resets || 0,
      lostMs: Math.round(perf.lostMs || 0),
      sinceMs: Date.now() - (perf.since || Date.now()),
      clock: this.worldClock ? this.worldClock.snapshot() : null,
      positions: this.positionCheckpoint ? this.positionCheckpoint.snapshot() : null,
      dbWritesMs: Object.fromEntries(Array.from(this.dbWriteSamplesByLabel || []).map(([label, ring]) => [label, summarizeSamples(ring.toArray())])),
      eventLoopDelayMs: this.eventLoopDelay ? eventLoopDelaySummary(this.eventLoopDelay, this.perfWindowStartedAt) : null,
      actors: this.actorRuntime ? this.actorRuntime.snapshotForDebug() : null,
      vitals: this.vitalsRuntime ? this.vitalsRuntime.snapshotForDebug() : null,
      party: this.partyRuntime ? this.partyRuntime.snapshotForDebug() : null,
      chat: this.chatRuntime ? this.chatRuntime.snapshotForDebug() : null
    };
  }

  serverTickHealthSnapshot() {
    const perf = this.tickPerf || {};
    const tickBudgetMs = this.currentWorldTickMs();
    const tps = perf.tps === null || perf.tps === undefined ? Number.NaN : Number(perf.tps);
    const mspt = perf.avgTickMs === null || perf.avgTickMs === undefined ? Number.NaN : Number(perf.avgTickMs);
    const cpuPercent = perf.cpuPercent === null || perf.cpuPercent === undefined ? Number.NaN : Number(perf.cpuPercent);
    return {
      tps: Number.isFinite(tps) && tps >= 0 ? Math.round(tps * 10) / 10 : null,
      targetTps: Math.round((1000 / tickBudgetMs) * 10) / 10,
      mspt: Number.isFinite(mspt) && mspt >= 0 && Number(perf.ticks) > 0 ? Math.round(mspt * 10) / 10 : null,
      cpuPercent: Number.isFinite(cpuPercent) && cpuPercent >= 0 ? Math.round(cpuPercent * 10) / 10 : null,
      tickBudgetMs: tickBudgetMs,
      status: this.worldClock?.status || "NORMAL"
    };
  }

  serverHealthPayload() {
    const health = this.serverTickHealthSnapshot();
    return {
      serverTps: health.tps,
      serverTargetTps: health.targetTps,
      serverMspt: health.mspt,
      serverCpuPercent: health.cpuPercent,
      serverTickBudgetMs: health.tickBudgetMs,
      serverTickStatus: health.status
    };
  }

  // Start een nieuw meetvenster (alleen admin, via POST /api/game/perf/reset): eventloop en DB-writes
  // tellen daarna alleen nog de belasting van de lopende meting, niet het opstarten of de wereldbouw.
  resetPerfWindow() {
    if (this.eventLoopDelay) this.eventLoopDelay.reset();
    if (this.dbWriteSamplesByLabel) this.dbWriteSamplesByLabel.clear();
    this.perfWindowStartedAt = Date.now();
    return { ok: true, perfWindowStartedAt: new Date(this.perfWindowStartedAt).toISOString() };
  }

  getPlayerSnapshot(req, options = {}) {
    const sessionContext = this.getSessionContextFromRequest(req);
    this.authService.touchSession(sessionContext.session.id, false);
    const worldContext = this.getPublishedWorldContext();
    const profile = this.ensurePlayerProfile(sessionContext.user, worldContext);
    const position = this.ensurePlayerPosition(profile, worldContext, sessionContext);
    const gameWorld = worldForZone(worldContext.world, position.current_zone_id || activeZoneIdForWorld(worldContext.world), position.current_spawn_id);
    const activeSessionCount = this.authService.countActiveSessions(sessionContext.user.id);
    const connectedSessionCount = this.countConnectedSessions(sessionContext.user.id);
    return {
      ok: true,
      csrfToken: this.authService.csrfTokenForSessionId(sessionContext.session.id),
      user: this.authService.publicUser(sessionContext.user),
      session: publicSession(sessionContext.session),
      activeSessionCount: activeSessionCount,
      connectedSessionCount: connectedSessionCount,
      player: publicPlayer(profile, worldContext.world),
      position: this.publicPositionForPlayer(position, sessionContext.session, worldContext.worldId),
      spawn: spawnFromWorld(gameWorld),
      gameWorld: gameWorld,
      worldId: worldContext.worldId,
      worldPublishedAt: worldContext.publishedAt,
      createdProfile: Boolean(options.createdProfile),
      serverPerf: this.serverPerfSnapshot()
    };
  }

  // Kevin 21-11 (CPU, 25-50 spelers tegelijk binnen): de wereld (vaak MB's) niet voor elke speler opnieuw naar tekst
  // omzetten; per build/zone/spawn één keer en daarna die tekst invoegen. lean = zonder wereld (bots), alleen de spelerregels.
  getPlayerSnapshotJson(req, options = {}) {
    const snapshot = this.getPlayerSnapshot(req, options);
    const gameWorld = snapshot.gameWorld;
    if (options.lean) {
      return JSON.stringify(Object.assign({}, snapshot, { gameWorld: gameWorld && typeof gameWorld === "object" ? { player: gameWorld.player || null } : null }));
    }
    return this.jsonWithGameWorld(snapshot);
  }

  // payload.gameWorld als tekst uit de cache (per build/zone/spawn één keer omgezet).
  jsonWithGameWorld(payload) {
    const gameWorld = payload.gameWorld;
    if (!gameWorld || typeof gameWorld !== "object") return JSON.stringify(payload);
    const base = this.worldCache?.world || null;
    if (!base) return JSON.stringify(payload);
    if (!this.gameWorldJsonCache || this.gameWorldJsonCache.base !== base) this.gameWorldJsonCache = { base, byKey: new Map() };
    const spawn = gameWorld.spawn || {};
    const key = [gameWorld.activeZoneId || "", spawn.spawnId || "", spawn.x, spawn.y, spawn.z, spawn.facing].join("|");
    let worldJson = this.gameWorldJsonCache.byKey.get(key);
    if (worldJson === undefined) {
      worldJson = JSON.stringify(gameWorld);
      if (this.gameWorldJsonCache.byKey.size > 64) this.gameWorldJsonCache.byKey.clear();
      this.gameWorldJsonCache.byKey.set(key, worldJson);
    }
    if (!this.gameWorldMarker) this.gameWorldMarker = "__gk_world_" + crypto.randomUUID() + "__";
    const text = JSON.stringify(Object.assign({}, payload, { gameWorld: this.gameWorldMarker }));
    const marker = JSON.stringify(this.gameWorldMarker);
    const at = text.indexOf(marker);
    return at < 0 ? JSON.stringify(payload) : text.slice(0, at) + worldJson + text.slice(at + marker.length);
  }

  // U2b-2 (Kevin 2-12): het kiesscherm in de wereld. Alleen lezen: hier ontstaat nog geen profiel of plek,
  // zodat een nieuw account pas een character heeft als het er echt een kiest.
  getStageJson(req) {
    const sessionContext = this.getSessionContextFromRequest(req);
    this.authService.touchSession(sessionContext.session.id, false);
    const worldContext = this.getPublishedWorldContext();
    const gameWorld = worldForZone(worldContext.world, activeZoneIdForWorld(worldContext.world));
    return this.jsonWithGameWorld({
      ok: true,
      csrfToken: this.authService.csrfTokenForSessionId(sessionContext.session.id),
      user: this.authService.publicUser(sessionContext.user),
      worldId: worldContext.worldId,
      worldPublishedAt: worldContext.publishedAt,
      stage: characterStageFor(worldContext.world, gameWorld),
      gameWorld
    });
  }

  publicPositionForPlayer(position, session, worldId) {
    const controller = this.lastControllerByUserId.get(session?.user_id || null) || null;
    return {
      playerId: position.player_id,
      worldId: position.world_id || worldId,
      zoneId: position.current_zone_id || null,
      spawnId: position.current_spawn_id || null,
      activeCheckpointId: position.active_checkpoint_id || null,
      x: round(position.x),
      y: round(position.y),
      z: round(position.z),
      rotationY: round(position.rotation_y),
      revision: Number(position.revision) || 0,
      updatedAt: position.updated_at,
      sourceSessionId: position.last_update_source_session_id || null,
      sourceDevice: session?.device_label || null,
      lastUpdateSourceSessionId: position.last_update_source_session_id || null,
      animationState: normalizeAnimationState(position.animation_state) || "idle",
      moving: position.moving === true,
      clientSessionId: position.client_session_id || controller?.clientSessionId || null,
      clientInputSeq: Number(position.client_input_seq) || 0,
      clientIntentId: position.client_intent_id || null,
      clientSentAt: position.client_sent_at || null,
      serverReceivedAt: position.server_received_at || null,
      lastProcessedInputSeq: Number(position.last_processed_input_seq || position.client_input_seq || 0) || 0,
      controllerEpoch: Number(position.controller_epoch) || 0,
      activeControllerSessionId: position.active_controller_session_id || controller?.sessionId || position.last_update_source_session_id || null,
      transport: position.transport || null,
      teleport: position.teleport === true,
      velocityX: round(position.velocity_x || 0),
      velocityZ: round(position.velocity_z || 0)
    };
  }

  publicStateChange(position, sessionContext, worldId, sourceDeviceOverride = null) {
    const sourceDevice = sourceDeviceOverride || sessionContext?.session?.device_label || null;
    const controller = this.lastControllerByUserId.get(sessionContext?.user?.id || sessionContext?.session?.user_id || null) || null;
    return {
      playerId: position.player_id,
      worldId: position.world_id || worldId,
      zoneId: position.current_zone_id || null,
      position: {
        x: round(position.x),
        y: round(position.y),
        z: round(position.z),
        rotationY: round(position.rotation_y)
      },
      revision: Number(position.revision) || 0,
      updatedAt: position.updated_at,
      sourceSessionId: position.last_update_source_session_id || null,
      sourceDevice: sourceDevice,
      animationState: normalizeAnimationState(position.animation_state) || "idle",
      moving: position.moving === true,
      clientSessionId: position.client_session_id || controller?.clientSessionId || null,
      clientInputSeq: Number(position.client_input_seq) || 0,
      clientIntentId: position.client_intent_id || null,
      clientSentAt: position.client_sent_at || null,
      serverReceivedAt: position.server_received_at || null,
      lastProcessedInputSeq: Number(position.last_processed_input_seq || position.client_input_seq || 0) || 0,
      controllerEpoch: Number(position.controller_epoch) || 0,
      activeControllerSessionId: position.active_controller_session_id || controller?.sessionId || position.last_update_source_session_id || null,
      transport: position.transport || null,
      teleport: position.teleport === true
    };
  }

  countConnectedSessions(userId) {
    return (this.connectedSessionIdsByUserId.get(userId) || new Set()).size;
  }

  countConnectedPlayerSessions(playerId) {
    return (this.connectionsByPlayerId.get(playerId) || new Set()).size;
  }

  // MMO (3-11): een bericht naar alle open verbindingen van één speler (groep, uitnodiging, melding).
  sendToPlayer(playerId, payload) {
    const connectionIds = Array.from(this.connectionsByPlayerId.get(playerId) || []);
    if (!connectionIds.length) return false;
    const text = JSON.stringify(payload);
    let sent = false;
    for (const connectionId of connectionIds) {
      const connection = this.connectionsById.get(connectionId);
      if (!connection || connection.closed) continue;
      if (sendText(connection.ws, text)) sent = true;
    }
    return sent;
  }

  getConnectionForPlayer(playerId, worldId = null) {
    const connectionIds = Array.from(this.connectionsByPlayerId.get(playerId) || []);
    for (const connectionId of connectionIds) {
      const connection = this.connectionsById.get(connectionId);
      if (!connection || connection.closed) continue;
      if (worldId && connection.worldId && connection.worldId !== worldId) continue;
      return connection;
    }
    return null;
  }

  updatePrimaryPresenceRecord(connection, position) {
    if (!connection || !connection.player || !position) return null;
    const playerId = connection.player.id;
    const profile = connection.player;
    const worldId = position.world_id || connection.worldId || null;
    const record = {
      playerId: playerId,
      userId: profile.user_id,
      displayName: profile.display_name,
      selectedCharacterId: profile.selected_character_id || null,
      modelAssetId: this.characterModel(profile),
      gear: this.playerGear(playerId),
      look: this.characterLook(profile),
      worldId: worldId,
      position: {
        x: round(position.x),
        y: round(position.y),
        z: round(position.z),
        rotationY: round(position.rotation_y)
      },
      revision: Number(position.revision) || 0,
      updatedAt: position.updated_at || now(),
      animationState: normalizeAnimationState(position.animation_state) || "idle",
      moving: position.moving === true,
      connectedSessionCount: this.countConnectedPlayerSessions(playerId),
      lastSourceSessionId: position.last_update_source_session_id || connection.session?.id || null,
      lastSourceDevice: connection.sourceDevice || connection.session?.device_label || null,
      clientSentAt: position.client_sent_at || null,
      serverReceivedAt: position.server_received_at || null,
      lastProcessedInputSeq: Number(position.last_processed_input_seq || position.client_input_seq || 0) || 0,
      activeControllerSessionId: position.active_controller_session_id || connection.session?.id || null,
      controllerEpoch: Number(position.controller_epoch || 0) || 0,
      teleport: position.teleport === true
    };
    this.primaryPresenceByPlayerId.set(playerId, record);
    if (worldId) {
      this.ensureConnectionSet(this.playerIdsByWorldId, worldId).add(playerId);
    }
    return record;
  }

  removePrimaryPresenceRecord(playerId, worldId = null) {
    if (playerId) this.primaryPresenceByPlayerId.delete(playerId);
    if (playerId) this.gearByPlayerId.delete(playerId);
    if (!worldId) return;
    const playerSet = this.playerIdsByWorldId.get(worldId);
    if (playerSet) {
      if (playerId) playerSet.delete(playerId);
      if (playerSet.size === 0) this.playerIdsByWorldId.delete(worldId);
    }
  }

  getWorldPresenceSnapshot(worldId, excludePlayerId = null) {
    const playerIds = Array.from(this.playerIdsByWorldId.get(worldId) || []);
    const players = [];
    for (const playerId of playerIds) {
      if (!playerId || (excludePlayerId && playerId === excludePlayerId)) continue;
      const record = this.primaryPresenceByPlayerId.get(playerId) || null;
      if (record && record.worldId && worldId && record.worldId !== worldId) continue;
      const connection = this.getConnectionForPlayer(playerId, worldId);
      const pendingDisconnect = this.pendingDisconnectByPlayerId.get(playerId) || null;
      const profile = connection?.player || pendingDisconnect?.profile || null;
      const position = record || (connection ? this.primaryPresenceByPlayerId.get(playerId) : null);
      if (!profile || !position) continue;
      players.push(publicRemotePlayerSnapshot(profile, {
        player_id: profile.id,
        world_id: worldId,
        x: position.position?.x ?? 0,
        y: position.position?.y ?? 0,
        z: position.position?.z ?? 0,
        rotation_y: position.position?.rotationY ?? 0,
        revision: position.revision || 0,
        updated_at: position.updatedAt || now(),
        animation_state: position.animationState || "idle",
        moving: position.moving === true,
        last_processed_input_seq: position.lastProcessedInputSeq || position.last_processed_input_seq || 0,
        active_controller_session_id: position.activeControllerSessionId || position.active_controller_session_id || null,
        controller_epoch: position.controllerEpoch || position.controller_epoch || 0,
        teleport: position.teleport === true,
        client_sent_at: position.clientSentAt || position.client_sent_at || null,
        server_received_at: position.serverReceivedAt || position.server_received_at || null
      }, this.countConnectedPlayerSessions(playerId), worldId, record?.modelAssetId || this.characterModel(profile), record?.gear || this.playerGear(playerId),
      record ? record.look || null : this.characterLook(profile)));
    }
    return {
      ok: true,
      worldId: worldId,
      players: players,
      type: "world:presence_snapshot"
    };
  }

  // FIX: één JSON.stringify per broadcast in plaats van één per verbinding.
  broadcastToWorld(worldId, payload, options = {}) {
    const connectionIds = Array.from(this.connectionsByWorldId.get(worldId) || []);
    if (!connectionIds.length) return;
    const excludeUserId = options.excludeUserId || null;
    const excludeConnectionId = options.excludeConnectionId || null;
    const text = JSON.stringify(payload);
    for (const connectionId of connectionIds) {
      if (excludeConnectionId && connectionId === excludeConnectionId) continue;
      const connection = this.connectionsById.get(connectionId);
      if (!connection || connection.closed) continue;
      if (excludeUserId && connection.user?.id === excludeUserId) continue;
      sendText(connection.ws, text);
    }
  }

  scheduleRemoteBroadcastFlush() {
    if (this.remoteBroadcastTimer) return;
    const flushMs = this.currentWorldTickMs();
    this.remoteBroadcastFlushMs = flushMs;
    this.remoteBroadcastTimer = setTimeout(() => {
      this.remoteBroadcastTimer = null;
      this.flushRemoteBroadcasts();
    }, flushMs);
    if (typeof this.remoteBroadcastTimer.unref === "function") this.remoteBroadcastTimer.unref();
  }

  flushRemoteBroadcasts() {
    if (this.remoteBroadcastTimer) {
      clearTimeout(this.remoteBroadcastTimer);
      this.remoteBroadcastTimer = null;
    }
    if (!this.pendingRemoteBroadcastByPlayerId.size) return;
    const queued = Array.from(this.pendingRemoteBroadcastByPlayerId.values());
    this.pendingRemoteBroadcastByPlayerId.clear();
    for (const item of queued) {
      if (!item || !item.worldId || !item.payload) continue;
      const inner = item.payload.payload || item.payload;
      const stamped = eventMessage(item.payload.type || "remote_player:state_changed", inner, this.stampServerPayload(item.worldId, inner));
      const where = inner?.position || inner;
      if (inner?.playerId && Number.isFinite(Number(where?.x)) && Number.isFinite(Number(where?.z))) this.interestIndex.update(inner.playerId, Number(where.x), Number(where.z));
      this.broadcastToWorldNear(item.worldId, inner?.playerId || null, stamped, {
        excludeUserId: item.excludeUserId || null
      });
    }
  }

  discardQueuedRemoteBroadcast(playerId) {
    const key = String(playerId || "").trim();
    if (!key) return;
    this.pendingRemoteBroadcastByPlayerId.delete(key);
  }

  broadcastRemotePlayerState(connection, position, sourceDeviceOverride = null) {
    if (!connection || !position || !connection.worldId) return;
    const remotePayload = publicRemoteStateChange(position, connection.session, connection.worldId, sourceDeviceOverride);
    this.pendingRemoteBroadcastByPlayerId.set(connection.player.id, {
      worldId: connection.worldId,
      excludeUserId: connection.user?.id || null,
      payload: {
        type: "remote_player:state_changed",
        payload: remotePayload
      }
    });
    this.scheduleRemoteBroadcastFlush();
  }

  broadcastPositionUpdate(connection, position, intent = {}) {
    if (!connection || !position) return;
    const sourceDevice = intent.sourceDevice || connection.sourceDevice || connection.session?.device_label || null;
    this.updatePrimaryPresenceRecord(connection, position);
    const ownPayload = this.publicStateChange(position, connection, connection.worldId, sourceDevice);
    this.broadcastToUser(connection.user.id, eventMessage("player:state_changed", ownPayload, this.stampServerPayload(connection.worldId, ownPayload)));
    this.broadcastRemotePlayerState(connection, position, sourceDevice);
  }

  sendWorldPresenceSnapshot(connection, position = null) {
    if (!connection || !connection.worldId) return;
    const snapshot = this.getWorldPresenceSnapshot(connection.worldId, connection.player?.id || null);
    if (position && connection.player) {
      const ownPlayer = publicRemotePlayerSnapshot(connection.player, position, this.countConnectedPlayerSessions(connection.player.id), connection.worldId, this.characterModel(connection.player), this.playerGear(connection.player.id), this.characterLook(connection.player));
      if (ownPlayer) {
        snapshot.players = snapshot.players.filter(function (entry) {
          return entry && entry.playerId !== ownPlayer.playerId;
        });
      }
    }
    // AOI: alleen wie in de buurt is (anders stond een speler ver weg stil in beeld, want daarvan komen geen updates).
    if (AOI_ENABLED && connection.player?.id && Array.isArray(snapshot.players)) {
      if (position) this.interestIndex.update(connection.player.id, num(position.x, 0), num(position.z, 0));
      snapshot.players = snapshot.players.filter((entry) => entry && (entry.isSelfAccount === true || this.aoiCanSee(connection.player.id, entry.playerId)));
    }
    send(connection.ws, eventMessage("world:presence_snapshot", snapshot, this.stampServerPayload(connection.worldId, snapshot)));
  }

  // AOI: een bericht over één speler alleen naar wie hem kan zien (en naar zijn eigen account); zonder AOI naar iedereen.
  broadcastToWorldNear(worldId, actorId, message, options = {}) {
    if (!AOI_ENABLED || !actorId) return this.broadcastToWorld(worldId, message, options);
    const text = JSON.stringify(message);
    for (const connectionId of Array.from(this.connectionsByWorldId.get(worldId) || [])) {
      const connection = this.connectionsById.get(connectionId);
      if (!connection || connection.closed) continue;
      if (options.excludeUserId && connection.user?.id === options.excludeUserId) continue;
      const viewerId = connection.player?.id;
      if (viewerId !== actorId && !this.aoiCanSee(viewerId, actorId)) continue;
      sendText(connection.ws, text);
    }
  }

  broadcastRemotePlayerJoined(connection, position) {
    if (!connection || !position || !connection.worldId || !connection.player) return;
    const connectedSessionCount = this.countConnectedPlayerSessions(connection.player.id);
    const payload = publicRemotePlayerJoined(connection.player, position, connectedSessionCount, connection.worldId, this.characterModel(connection.player), this.playerGear(connection.player.id), this.characterLook(connection.player));
    if (!payload) return;
    this.interestIndex.update(connection.player.id, num(position.x, 0), num(position.z, 0));
    this.broadcastToWorldNear(connection.worldId, connection.player.id, eventMessage("remote_player:joined", payload, this.stampServerPayload(connection.worldId, payload)), {
      excludeUserId: connection.user?.id || null
    });
  }

  broadcastRemotePlayerLeft(connection, presenceRecord = null) {
    if (!connection || !connection.worldId || !connection.player) return;
    const profile = connection.player;
    const payload = publicRemotePlayerLeft(profile, connection.worldId);
    if (!payload) return;
    this.removePrimaryPresenceRecord(profile.id, connection.worldId);
    this.broadcastToWorld(connection.worldId, eventMessage("remote_player:left", payload, this.stampServerPayload(connection.worldId, payload)), {
      excludeUserId: connection.user?.id || null
    });
  }

  // Uitrusting U1c (25-11): de item-ID's die een speler draagt. De database wordt pas weer gelezen als hij iets
  // aan- of uittrekt (refreshPlayerGear vanuit node03). De game kiest zelf wat zichtbaar is (wapenhand, andere hand).
  playerGear(playerId) {
    if (!playerId) return [];
    const cached = this.gearByPlayerId.get(playerId);
    if (cached) return cached;
    let gear = [];
    try {
      gear = this.db.prepare(`
        SELECT i.item_id FROM player_equipment e JOIN player_item_instances i ON i.id = e.item_instance_id
        WHERE e.player_id = ? ORDER BY e.slot_id ASC
      `).all(playerId).map((row) => String(row.item_id || "")).filter(Boolean).slice(0, 16);
    } catch {
      gear = [];
    }
    // Kostuum K1b (11-12): Hoofddeksel tonen uit = een merkje in dezelfde lijst. Zo gaat het met de uitrusting mee
    // (AOI, alleen bij wisselen) en hoeft het protocol niet te veranderen. Oude games negeren het onbekende id.
    try {
      const profile = this.db.prepare("SELECT hide_headwear FROM player_profiles WHERE id = ? LIMIT 1").get(playerId);
      if (Number(profile?.hide_headwear) === 1) gear = gear.concat([HEADWEAR_OFF]);
    } catch {
      // Oude database zonder kolom: hoofddeksel gewoon zichtbaar.
    }
    this.gearByPlayerId.set(playerId, gear);
    return gear;
  }

  // Na aan- of uittrekken: nieuwe lijst in het presence-record, en de speler gaat in de volgende update mee. Omdat de
  // lijst in de vaste gegevens zit (snapshotStaticSignature), krijgt alleen wie hem ziet (AOI) één volledige record.
  refreshPlayerGear(playerId) {
    if (!playerId) return;
    this.gearByPlayerId.delete(playerId);
    const gear = this.playerGear(playerId);
    const record = this.primaryPresenceByPlayerId.get(playerId) || null;
    if (!record) return;
    record.gear = gear;
    if (record.worldId) this.markPlayerDirty(record.worldId, playerId);
  }

  markPlayerDirty(worldId, playerId) {
    if (!worldId || !playerId) return;
    this.ensureConnectionSet(this.dirtyPlayerIdsByWorldId, worldId).add(playerId);
  }

  clearWorldDirtyPlayers(worldId) {
    const dirty = this.dirtyPlayerIdsByWorldId.get(worldId);
    if (!dirty) return;
    dirty.clear();
  }

  snapshotPlayerStateRecord(state, options = {}) {
    if (!state) return null;
    const presence = this.primaryPresenceByPlayerId.get(state.player_id) || null;
    return {
      playerId: state.player_id,
      n: this.netIdFor(state.player_id),
      displayName: presence?.displayName || null,
      modelAssetId: presence?.modelAssetId || null,
      gear: Array.isArray(presence?.gear) ? presence.gear : [],
      look: presence?.look || null,
      selectedCharacterId: presence?.selectedCharacterId || null,
      connectedSessionCount: this.countConnectedPlayerSessions(state.player_id),
      worldId: state.world_id || null,
      zoneId: state.current_zone_id || null,
      spawnId: state.current_spawn_id || null,
      x: round(state.x),
      y: round(state.y),
      z: round(state.z),
      rotationY: round(state.rotation_y),
      moving: state.moving === true,
      animationState: normalizeAnimationState(state.animation_state) || "idle",
      revision: Number(state.revision) || 0,
      lastProcessedInputSeq: Number(state.last_processed_input_seq || state.client_input_seq || 0) || 0,
      activeControllerSessionId: state.active_controller_session_id || null,
      controllerEpoch: Number(state.controller_epoch || 0) || 0,
      teleport: options.teleport === true || state.teleport === true
    };
  }

  getWorldPlayerStates(worldId, playerIds = null) {
    // De cache bewaart ook de laatst gepersiste positie. Alleen spelers met een live verbinding of een
    // lopende reconnect-graceperiode horen echter in ticks en snapshots thuis.
    const entries = Array.from(this.playerStateCache.values()).filter((state) => {
      if (!state || state.world_id !== worldId) return false;
      if (this.countConnectedPlayerSessions(state.player_id) > 0) return true;
      const pending = this.pendingDisconnectByPlayerId.get(state.player_id) || null;
      return Boolean(pending && pending.worldId === worldId);
    });
    const allowedIds = Array.isArray(playerIds) ? new Set(playerIds.map((id) => String(id || "").trim()).filter(Boolean)) : null;
    return allowedIds
      ? entries.filter((state) => allowedIds.has(String(state.player_id || "").trim()))
      : entries;
  }

  buildWorldSnapshotPayload(worldId, playerStates, options = {}) {
    const serverTimeMs = Number.isFinite(Number(options.serverTimeMs))
      ? Math.max(0, Math.floor(Number(options.serverTimeMs)))
      : nowMs();
    const snapshotSeq = ++this.snapshotSeq;
    const serverTick = Number.isFinite(Number(options.serverTick)) ? Math.max(0, Math.floor(Number(options.serverTick))) : this.serverTick;
    const players = Array.isArray(options.records)
      ? options.records
      : Array.isArray(playerStates) ? playerStates.map((state) => this.snapshotPlayerStateRecord(state, options)).filter(Boolean) : [];
    return {
      ok: true,
      type: "mmo:snapshot",
      protocolVersion: PROTOCOL_VERSION,
      worldId: worldId || null,
      serverTick: serverTick,
      ...(options.withHealth === false ? {} : this.serverHealthPayload()),
      serverTimeMs: serverTimeMs,
      snapshotSeq: snapshotSeq,
      players: players
    };
  }

  broadcastWorldSnapshot(worldId, playerStates, options = {}) {
    if (!worldId) return null;
    if (AOI_ENABLED) return this.broadcastWorldSnapshotWithInterest(worldId, playerStates, options);
    const payload = this.buildWorldSnapshotPayload(worldId, playerStates, options);
    if (!Array.isArray(payload.players) || !payload.players.length) return payload;
    this.broadcastToWorld(worldId, eventMessage("mmo:snapshot", payload, this.stampServerPayload(worldId, payload)), {
      excludeUserId: options.excludeUserId || null
    });
    return payload;
  }

  // Kort nummer per speler (in plaats van de lange speler-id) voor de kleine spelersupdate.
  netIdFor(playerId) {
    const key = String(playerId || "");
    if (!key) return 0;
    if (!this.netIdByPlayerId) {
      this.netIdByPlayerId = new Map();
      this.nextNetId = 1;
    }
    let id = this.netIdByPlayerId.get(key);
    if (!id) {
      id = this.nextNetId++;
      this.netIdByPlayerId.set(key, id);
    }
    return id;
  }

  // Wat alleen verandert bij inloggen, wisselen van character of zone: als dit gelijk blijft, gaat de kleine update.
  snapshotStaticSignature(record) {
    return [record.displayName, record.modelAssetId, record.selectedCharacterId, record.connectedSessionCount, record.worldId,
      record.zoneId, record.spawnId, record.activeControllerSessionId, record.controllerEpoch, (record.gear || []).join(","), lookKey(record.look)].join("|");
  }

  // Kleine spelersupdate (~70 bytes i.p.v. ~520): i = kort nummer, r = draaiing, m = loopt, a = animatie (0 stil, 1 lopen,
  // 2 rennen), v = revisie, q = laatst verwerkte invoer, t = teleport. De game vult de rest aan uit de laatste volledige.
  compactSnapshotRecord(record) {
    const out = { i: record.n, x: record.x, y: record.y, z: record.z, r: record.rotationY, v: record.revision, q: record.lastProcessedInputSeq };
    if (record.moving) out.m = 1;
    const animation = COMPACT_ANIMATIONS.indexOf(record.animationState);
    if (animation > 0) out.a = animation;
    if (record.teleport) out.t = 1;
    return out;
  }

  // Volledig of klein, per ontvanger: volledig als deze ontvanger de vaste gegevens van die speler nog niet (zo) kent.
  // cache (optioneel): per update één keer per speler de volledige en kleine record bouwen, niet per kijker
  // (Kevin 21-11: met 100 spelers bij elkaar was dat 10.000x per update).
  recordForConnection(connectionId, state, options = {}, cache = null) {
    let entry = cache ? cache.get(state?.player_id) : null;
    if (!entry) {
      const record = this.snapshotPlayerStateRecord(state, options);
      if (!record) return null;
      entry = { record, signature: this.snapshotStaticSignature(record), compact: null };
      if (cache) cache.set(state.player_id, entry);
    }
    let known = this.aoiStaticByConnectionId.get(connectionId);
    if (!known) {
      known = new Map();
      this.aoiStaticByConnectionId.set(connectionId, known);
    }
    if (known.get(entry.record.playerId) === entry.signature) {
      if (!entry.compact) entry.compact = this.compactSnapshotRecord(entry.record);
      return entry.compact;
    }
    known.set(entry.record.playerId, entry.signature);
    return entry.record;
  }

  // Wanneer kreeg deze verbinding voor het laatst een update over elke speler (per verbinding een eigen lijst).
  aoiSentAtFor(connectionId) {
    let sentAt = this.aoiSentAtByKey.get(connectionId);
    if (!sentAt) {
      sentAt = new Map();
      this.aoiSentAtByKey.set(connectionId, sentAt);
    }
    return sentAt;
  }

  // Ziet deze kijker deze speler (zelfde, aangrenzend of twee vakken verder)?
  aoiCanSee(viewerId, actorId) {
    return this.interestIndex.tierBetween(viewerId, actorId) !== TIER.NONE;
  }

  // Per ontvanger alleen spelers binnen de AOI: zelf 20 Hz, dichtbij 10 Hz, verder 2 Hz, daarbuiten niets. Overgeslagen
  // updates blijven per ontvanger staan (laatste stand wint), zodat een stilstaande speler toch zijn eindpositie krijgt.
  // Wie in beeld komt krijgt eerst een volledige update (remote_player:spawn), wie verdwijnt een despawn. Trage sockets
  // (> 512 KiB in de wachtrij) worden gesloten. Kevin 20-11: zichtbaarheid geldt voor ALLE spelers in de wereld (niet
  // alleen wie deze tick veranderde; anders verdween een stilstaande speler steeds) en het werk per ontvanger gaat via
  // de vakken rond de kijker in plaats van via iedereen.
  broadcastWorldSnapshotWithInterest(worldId, changedStates, options = {}) {
    const nowMsValue = Number.isFinite(Number(options.serverTimeMs)) ? Number(options.serverTimeMs) : nowMs();
    const allStates = this.getWorldPlayerStates(worldId);
    const stateById = new Map();
    for (const state of allStates) {
      if (!state?.player_id) continue;
      stateById.set(state.player_id, state);
      this.interestIndex.update(state.player_id, num(state.x, 0), num(state.z, 0));
    }
    const changedIds = [];
    for (const state of changedStates || []) if (state?.player_id) changedIds.push(state.player_id);
    const recordCache = new Map();
    let lastPayload = null;
    for (const connectionId of Array.from(this.connectionsByWorldId.get(worldId) || [])) {
      const connection = this.connectionsById.get(connectionId);
      if (!connection || connection.closed || !connection.ws) continue;
      if (options.excludeUserId && connection.user?.id === options.excludeUserId) continue;
      if (shouldDisconnect(connection.ws.bufferedAmount)) {
        closeSocket(connection.ws, 1013, "slow_client");
        continue;
      }
      const viewerId = connection.player?.id;
      if (!viewerId || !stateById.has(viewerId)) continue;
      const visibleNow = new Set();
      for (const actorId of this.interestIndex.actorsAround(viewerId)) {
        if (actorId !== viewerId && stateById.has(actorId)) visibleNow.add(actorId);
      }
      const visibleBefore = this.aoiVisibleByConnectionId.get(connectionId) || new Set();
      const known = this.aoiStaticByConnectionId.get(connectionId);
      for (const actorId of visibleBefore) {
        if (visibleNow.has(actorId)) continue;
        if (known) known.delete(actorId);
        const payload = { playerId: actorId, worldId: worldId, reason: "outside_aoi" };
        send(connection.ws, eventMessage("remote_player:despawn", payload, this.stampServerPayload(worldId, payload)));
      }
      for (const actorId of visibleNow) {
        if (visibleBefore.has(actorId)) continue;
        const payload = this.snapshotPlayerStateRecord(stateById.get(actorId), options);
        if (!payload) continue;
        let staticKnown = this.aoiStaticByConnectionId.get(connectionId);
        if (!staticKnown) {
          staticKnown = new Map();
          this.aoiStaticByConnectionId.set(connectionId, staticKnown);
        }
        staticKnown.set(actorId, this.snapshotStaticSignature(payload));
        this.aoiSentAtFor(connectionId).set(actorId, nowMsValue);
        send(connection.ws, eventMessage("remote_player:spawn", payload, this.stampServerPayload(worldId, payload)));
      }
      this.aoiVisibleByConnectionId.set(connectionId, visibleNow);
      let pending = this.aoiPendingByConnectionId.get(connectionId);
      if (!pending) {
        pending = new Set();
        this.aoiPendingByConnectionId.set(connectionId, pending);
      }
      for (const actorId of changedIds) {
        if (actorId === viewerId || visibleNow.has(actorId)) pending.add(actorId);
      }
      for (const actorId of Array.from(pending)) {
        if (actorId !== viewerId && !visibleNow.has(actorId)) pending.delete(actorId);
      }
      if (!pending.size) continue;
      // Drukte: alleen de dichtstbijzijnde AOI_NEAR_MAX spelers krijgen de snelle (10 Hz) updates, de rest 4 Hz.
      // De volgorde verandert traag: hooguit 4x per seconde opnieuw sorteren, met elke afstand één keer berekend.
      let crowdFar = null;
      if (visibleNow.size > AOI_NEAR_MAX) {
        const cached = connection.aoiCrowd;
        if (cached && nowMsValue - cached.at < AOI_CROWD_INTERVAL_MS) {
          crowdFar = cached.far;
        } else {
          const viewer = stateById.get(viewerId);
          const vx = num(viewer.x, 0);
          const vz = num(viewer.z, 0);
          const near = [];
          for (const actorId of visibleNow) {
            if (this.interestIndex.tierBetween(viewerId, actorId) !== TIER.NEAR) continue;
            const other = stateById.get(actorId);
            const dx = num(other.x, 0) - vx;
            const dz = num(other.z, 0) - vz;
            near.push({ id: actorId, d: dx * dx + dz * dz });
          }
          if (near.length > AOI_NEAR_MAX) {
            near.sort((a, b) => a.d - b.d);
            crowdFar = new Set();
            for (let index = AOI_NEAR_MAX; index < near.length; index += 1) crowdFar.add(near[index].id);
          }
          connection.aoiCrowd = { at: nowMsValue, far: crowdFar };
        }
      }
      const records = [];
      const sentAt = this.aoiSentAtFor(connectionId);
      for (const actorId of pending) {
        const lastSentAt = sentAt.get(actorId);
        const due = crowdFar && crowdFar.has(actorId)
          ? !Number.isFinite(lastSentAt) || nowMsValue - lastSentAt >= AOI_CROWD_INTERVAL_MS
          : dueForTier(this.interestIndex.tierBetween(viewerId, actorId), nowMsValue, lastSentAt);
        if (!due) continue;
        sentAt.set(actorId, nowMsValue);
        pending.delete(actorId);
        const record = this.recordForConnection(connectionId, stateById.get(actorId), options, recordCache);
        if (record) records.push(record);
      }
      if (!records.length) continue;
      // Serverstatus (TPS, MSPT, CPU) hooguit 1x per seconde meesturen in plaats van in elke update.
      const withHealth = nowMsValue - (connection.lastSnapshotHealthAtMs || 0) >= SNAPSHOT_HEALTH_EVERY_MS;
      if (withHealth) connection.lastSnapshotHealthAtMs = nowMsValue;
      const payload = this.buildWorldSnapshotPayload(worldId, null, Object.assign({}, options, { records, withHealth }));
      lastPayload = payload;
      send(connection.ws, eventMessage("mmo:snapshot", payload, this.stampServerPayload(worldId, payload)));
    }
    return lastPayload;
  }

  sendWorldSnapshot(connection, playerStates = null, options = {}) {
    if (!connection || !connection.worldId) return null;
    const worldId = connection.worldId;
    const players = Array.isArray(playerStates) ? playerStates : this.getWorldPlayerStates(worldId);
    const payload = this.buildWorldSnapshotPayload(worldId, players, options);
    send(connection.ws, eventMessage("mmo:snapshot", payload, this.stampServerPayload(worldId, payload)));
    return payload;
  }

  sendInitialWorldSnapshot(connection, worldContext) {
    if (!connection || !connection.worldId) return null;
    // AOI: bij (opnieuw) verbinden alleen jezelf; wie in de buurt is volgt met de volgende update als spawn.
    // Vergeten wat deze verbinding al kende, zodat die spawn ook echt komt (na request_state ook).
    if (AOI_ENABLED) {
      this.aoiVisibleByConnectionId.delete(connection.id);
      this.aoiStaticByConnectionId.delete(connection.id);
      const self = this.getWorldPlayerStates(connection.worldId, [connection.player?.id]);
      return this.sendWorldSnapshot(connection, self, { serverTick: this.serverTick, teleport: false });
    }
    const players = this.getWorldPlayerStates(connection.worldId);
    return this.sendWorldSnapshot(connection, players, {
      serverTick: this.serverTick,
      teleport: false
    });
  }

  normalizeInputStateForPlayer(connection, payload) {
    const intent = extractInputState(payload);
    const rawInput = intent.input || {};
    return {
      clientSessionId: intent.clientSessionId || connection.session?.id || connection.id || null,
      inputSeq: normalizeInputSeq(intent.inputSeq),
      controllerEpoch: normalizeControllerEpoch(intent.controllerEpoch),
      clientSentAt: intent.clientSentAt || null,
      sourceDevice: connection.session?.device_label || null,
      teleport: false,
      input: {
        moveX: clamp(num(rawInput.moveX, 0), -1, 1),
        moveZ: clamp(num(rawInput.moveZ, 0), -1, 1),
        sprint: rawInput.sprint === true,
        pointerTarget: normalizePointerTarget(rawInput.pointerTarget || null),
        stop: rawInput.stop === true,
        // "Loop naar dit punt en stop" (de client stopte daar). Telt voor de besturing als stop: alleen het
        // actieve apparaat mag het uitvoeren, een ander apparaat neemt er nooit de besturing mee over.
        settle: rawInput.settle === true && Boolean(normalizePointerTarget(rawInput.pointerTarget || null)),
        pathPoint: normalizePointerTarget(rawInput.pathPoint || null)
      }
    };
  }

  getPlayerStateCacheKey(playerId, worldId) {
    return positionKey(playerId, worldId);
  }

  // Een nieuw tabblad kan sessionStorage (en dus clientSessionId) van zijn opener erven.
  // Volgnummers mogen daarom nooit alleen op clientSessionId worden bijgehouden: twee verschillende
  // spelers met hetzelfde browser-id moeten volledig onafhankelijke input- en route-reeksen houden.
  getPlayerClientStateKey(playerId, clientSessionId) {
    return String(playerId || "") + "\u0000" + String(clientSessionId || "");
  }

  setPlayerDefeatedForMovement(playerId, defeated) {
    const id = String(playerId || "").trim();
    if (!id) return;
    this.playerDefeatStateByPlayerId.set(id, {
      defeated: defeated === true,
      checkedAtMs: nowMs()
    });
  }

  isPlayerDefeatedForMovement(playerId) {
    const id = String(playerId || "").trim();
    if (!id) return false;
    const cached = this.playerDefeatStateByPlayerId.get(id) || null;
    const currentTime = nowMs();
    if (cached && currentTime - Number(cached.checkedAtMs || 0) < DEFEATED_INPUT_CACHE_MS) {
      return cached.defeated === true;
    }
    const row = this.db.prepare("SELECT current_value FROM player_stats WHERE player_id = ? AND stat_id = ? LIMIT 1")
      .get(id, HEALTH_STAT_ID);
    const defeated = Boolean(row && num(row.current_value, 1) <= 0);
    this.playerDefeatStateByPlayerId.set(id, { defeated, checkedAtMs: currentTime });
    return defeated;
  }

  // Zet het tussenpunt van een geaccepteerde input in de rij. Een stop maakt de rij leeg; een stoppunt
  // (settle) is het laatste punt, waarna de server stilstaat zodra de rij leeg is.
  updatePathQueue(playerId, input = {}) {
    const key = String(playerId || "");
    if (!key) return;
    let queue = this.pathQueueByPlayerId.get(key) || null;
    if (input.stop === true) {
      if (queue) this.clearPathQueue(key);
      return;
    }
    const point = normalizePointerTarget(input.pathPoint || null);
    const settlePoint = input.settle === true ? normalizePointerTarget(input.pointerTarget || null) : null;
    if (!point && !settlePoint) {
      if (queue) queue.active = false;
      return;
    }
    if (!queue) {
      queue = { points: [], active: false, stalls: 0 };
      this.pathQueueByPlayerId.set(key, queue);
    }
    const push = function (next) {
      const last = queue.points[queue.points.length - 1];
      if (last && Math.hypot(last.x - next.x, last.z - next.z) < PATH_POINT_MIN_SPACING) {
        last.x = next.x;
        last.z = next.z;
        return;
      }
      queue.points.push({ x: next.x, z: next.z });
    };
    if (point) push(point);
    if (settlePoint) push(settlePoint);
    queue.active = !settlePoint;
    if (queue.points.length > PATH_QUEUE_MAX) queue.points.splice(0, queue.points.length - PATH_QUEUE_MAX);
  }

  clearPathQueue(playerId) {
    const key = String(playerId || "");
    if (!key) return;
    this.pathQueueByPlayerId.delete(key);
  }

  writeStoppedLatestInput(playerId, worldId, inputState = {}, options = {}) {
    if (!playerId || !worldId) return;
    this.clearPathQueue(playerId);
    this.latestInputByPlayerId.set(playerId, {
      playerId: playerId,
      worldId: worldId,
      clientSessionId: inputState.clientSessionId || options.sessionId || null,
      inputSeq: normalizeInputSeq(inputState.inputSeq),
      controllerEpoch: normalizeControllerEpoch(inputState.controllerEpoch),
      input: {
        moveX: 0,
        moveZ: 0,
        sprint: false,
        pointerTarget: null,
        stop: true
      },
      clientSentAt: inputState.clientSentAt || null,
      sourceDevice: inputState.sourceDevice || null,
      receivedAtMs: options.receivedAtMs || nowMs(),
      activeControllerSessionId: null,
      teleport: options.teleport === true
    });
  }

  stopPlayerMovementState(connection, profile, worldId, current, inputState = {}, options = {}) {
    if (!profile || !worldId || !current) return null;
    const receivedAtMs = options.receivedAtMs || nowMs();
    const inputSeq = normalizeInputSeq(inputState.inputSeq);
    const changed = Boolean(
      current.moving === true ||
      current.animation_state !== "idle" ||
      current.velocity_x ||
      current.velocity_z ||
      current.active_controller_session_id
    );
    const stopped = Object.assign({}, current, {
      moving: false,
      animation_state: "idle",
      velocity_x: 0,
      velocity_z: 0,
      active_controller_session_id: null,
      last_update_source_session_id: connection?.session?.id || current.last_update_source_session_id || null,
      client_session_id: inputState.clientSessionId || connection?.session?.id || current.client_session_id || null,
      client_input_seq: inputSeq || Number(current.client_input_seq || 0) || 0,
      client_sent_at: inputState.clientSentAt || current.client_sent_at || null,
      server_received_at: receivedAtMs,
      last_input_received_at_ms: receivedAtMs,
      last_processed_input_seq: Math.max(Number(current.last_processed_input_seq || 0) || 0, inputSeq || 0),
      updated_at: now(),
      updated_at_ms: receivedAtMs,
      revision: (Number(current.revision) || 0) + (changed || options.forceRevision === true ? 1 : 0),
      teleport: options.teleport === true
    });
    this.playerStateCache.set(this.getPlayerStateCacheKey(profile.id, worldId), stopped);
    this.updatePrimaryPresenceFromState(stopped, connection);
    this.markPlayerDirty(worldId, profile.id);
    this.writeStoppedLatestInput(profile.id, worldId, inputState, {
      sessionId: connection?.session?.id || null,
      receivedAtMs,
      teleport: options.teleport === true
    });
    this.schedulePersist(stopped, connection);
    return stopped;
  }

  stopDefeatedPlayerInput(connection, profile, worldId, current, inputState, transport, receivedAtMs) {
    const stopped = this.stopPlayerMovementState(connection, profile, worldId, current, inputState, {
      receivedAtMs,
      forceRevision: true
    }) || current;
    return Object.assign({}, stopped, {
      ignored: true,
      ignoreReason: "player_defeated",
      client_session_id: inputState.clientSessionId || connection?.session?.id || null,
      client_input_seq: normalizeInputSeq(inputState.inputSeq),
      controller_epoch: normalizeControllerEpoch(inputState.controllerEpoch),
      active_controller_session_id: null,
      transport: transport
    });
  }

  resetPlayerMovementAfterRespawn(playerId, worldId, sessionContext, position) {
    const id = String(playerId || "").trim();
    const world = String(worldId || "").trim();
    if (!id || !world || !position) return null;
    this.setPlayerDefeatedForMovement(id, false);
    const session = sessionContext?.session || sessionContext || null;
    const stopped = Object.assign({}, position, {
      moving: false,
      animation_state: "idle",
      velocity_x: 0,
      velocity_z: 0,
      active_controller_session_id: null,
      last_update_source_session_id: session?.id || position.last_update_source_session_id || null,
      updated_at: position.updated_at || now(),
      updated_at_ms: nowMs(),
      teleport: true
    });
    this.playerStateCache.set(this.getPlayerStateCacheKey(id, world), stopped);
    this.updatePrimaryPresenceFromState(stopped, null);
    this.markPlayerDirty(world, id);
    this.writeStoppedLatestInput(id, world, {}, {
      sessionId: session?.id || null,
      receivedAtMs: nowMs(),
      teleport: true
    });
    return stopped;
  }

  updatePlayerStateFromTick(state, nextState, connection, input, tickInfo = {}) {
    const previous = Object.assign({}, state);
    const changed = Boolean(
      previous.x !== nextState.x ||
      previous.y !== nextState.y ||
      previous.z !== nextState.z ||
      previous.rotation_y !== nextState.rotation_y ||
      previous.current_zone_id !== nextState.current_zone_id ||
      (previous.current_region_id || null) !== (nextState.current_region_id || null) ||
      (previous.current_area_id || null) !== (nextState.current_area_id || null) ||
      previous.current_spawn_id !== nextState.current_spawn_id ||
      previous.moving !== nextState.moving ||
      previous.animation_state !== nextState.animation_state ||
      Number(previous.last_processed_input_seq || 0) !== Number(nextState.last_processed_input_seq || 0) ||
      Number(previous.controller_epoch || 0) !== Number(nextState.controller_epoch || 0) ||
      previous.active_controller_session_id !== nextState.active_controller_session_id ||
      previous.client_session_id !== nextState.client_session_id
    );
    if (!changed) return false;
    Object.assign(state, nextState);
    state.updated_at = nextState.updated_at || state.updated_at || now();
    state.updated_at_ms = Number.isFinite(Number(nextState.updated_at_ms)) ? Number(nextState.updated_at_ms) : nowMs();
    state.transport = connection && connection.ws && connection.ws.readyState === 1 ? "ws" : "http";
    state.last_input_received_at_ms = Number(nextState.last_input_received_at_ms || state.last_input_received_at_ms || 0) || 0;
    state.source_device = nextState.source_device || state.source_device || null;
    state.teleport = nextState.teleport === true;
    state.last_processed_input_at_ms = Number(nextState.last_processed_input_at_ms || state.last_processed_input_at_ms || 0) || 0;
    this.playerStateCache.set(this.getPlayerStateCacheKey(state.player_id, state.world_id), state);
    if (previous.current_zone_id !== state.current_zone_id && connection?.player) {
      this.syncPlayerProfileZone(connection.player, state.world_id, state.current_zone_id);
    }
    // Ook bij een nieuwe build (bv. andere achtergrondkleur van 🏠 Binnen) opnieuw sturen, anders ziet de speler het pas na een ander deelgebied.
    if ((previous.current_region_id || null) !== (state.current_region_id || null) || (previous.current_area_id || null) !== (state.current_area_id || null)
      || (previous.spatial_build_id || null) !== (state.spatial_build_id || null)) {
      this.sendSpatialMembership(connection, state, state.world_id, true);
    }
    this.updatePrimaryPresenceFromState(state, connection);
    this.markPlayerDirty(state.world_id, state.player_id);
    if (connection?.player && tickInfo?.worldContext) {
      this.processFogForPosition(connection.player, tickInfo.worldContext, state, {
        force: false,
        reason: "movement"
      });
    }
    if (nextState.persist !== false) {
      this.schedulePersist(state, connection);
    }
    return true;
  }

  updatePrimaryPresenceFromState(state, connection = null) {
    if (!state) return null;
    const playerId = state.player_id;
    // FIX: geen SELECT per tick meer; val eerst terug op een al bekende
    // presence-record voordat de database wordt geraadpleegd.
    const profile = connection?.player
      || this.getConnectionForPlayer(playerId, state.world_id || null)?.player
      || null;
    const fallbackRecord = !profile ? this.primaryPresenceByPlayerId.get(playerId) || null : null;
    const dbProfile = !profile && !fallbackRecord
      ? this.db.prepare("SELECT * FROM player_profiles WHERE id = ? LIMIT 1").get(playerId) || null
      : null;
    const resolved = profile || dbProfile;
    if (!resolved && !fallbackRecord) return null;
    const worldId = state.world_id || connection?.worldId || null;
    const record = {
      playerId: playerId,
      userId: resolved ? resolved.user_id : fallbackRecord.userId,
      displayName: resolved ? resolved.display_name : fallbackRecord.displayName,
      selectedCharacterId: resolved ? (resolved.selected_character_id || null) : (fallbackRecord.selectedCharacterId || null),
      modelAssetId: resolved ? this.characterModel(resolved) : (fallbackRecord.modelAssetId || null),
      gear: resolved ? this.playerGear(playerId) : (fallbackRecord.gear || []),
      look: resolved ? this.characterLook(resolved) : (fallbackRecord.look || null),
      worldId: worldId,
      position: {
        x: round(state.x),
        y: round(state.y),
        z: round(state.z),
        rotationY: round(state.rotation_y)
      },
      revision: Number(state.revision) || 0,
      updatedAt: state.updated_at || now(),
      animationState: normalizeAnimationState(state.animation_state) || "idle",
      moving: state.moving === true,
      connectedSessionCount: this.countConnectedPlayerSessions(playerId),
      lastSourceSessionId: state.last_update_source_session_id || connection?.session?.id || state.active_controller_session_id || null,
      lastSourceDevice: state.source_device || connection?.sourceDevice || connection?.session?.device_label || null,
      clientSentAt: state.client_sent_at || null,
      serverReceivedAt: state.server_received_at || null,
      lastProcessedInputSeq: Number(state.last_processed_input_seq || 0) || 0,
      activeControllerSessionId: state.active_controller_session_id || null,
      controllerEpoch: Number(state.controller_epoch || 0) || 0,
      teleport: state.teleport === true
    };
    this.primaryPresenceByPlayerId.set(playerId, record);
    if (worldId) {
      this.ensureConnectionSet(this.playerIdsByWorldId, worldId).add(playerId);
    }
    return record;
  }

  applyTeleportState(connection, payload, options = {}) {
    const worldContext = this.getPublishedWorldContext();
    const profile = this.resolveConnectionProfile(connection, worldContext);
    const worldId = worldContext.worldId;
    const cacheKey = this.getPlayerStateCacheKey(profile.id, worldId);
    const current = this.alignPositionZoneWithBounds(
      profile,
      worldContext,
      this.playerStateCache.get(cacheKey) || this.ensurePlayerPosition(profile, worldContext, connection),
      connection
    );
    const raw = payload && typeof payload === "object" ? payload : {};
    const position = raw.position && typeof raw.position === "object" ? raw.position : raw;
    const targetZoneId = String(raw.zoneId || raw.currentZoneId || raw.current_zone_id || current.current_zone_id || activeZoneIdForWorld(worldContext.world) || "").trim() || null;
    const nextState = Object.assign({}, current, {
      player_id: profile.id,
      world_id: worldId,
      current_zone_id: targetZoneId,
      current_spawn_id: raw.spawnId || raw.currentSpawnId || raw.current_spawn_id || current.current_spawn_id || null,
      active_checkpoint_id: raw.checkpointId || raw.activeCheckpointId || raw.active_checkpoint_id || current.active_checkpoint_id || null,
      x: num(position.x, current.x),
      y: Number.isFinite(Number(position.y)) ? num(position.y, current.y) : current.y,
      z: num(position.z, current.z),
      rotation_y: Number.isFinite(Number(position.rotationY)) ? num(position.rotationY, current.rotation_y) : current.rotation_y,
      velocity_x: 0,
      velocity_z: 0,
      revision: (Number(current.revision) || 0) + 1,
      last_update_source_session_id: connection.session.id,
      updated_at: now(),
      updated_at_ms: nowMs(),
      moving: false,
      animation_state: normalizeAnimationState(raw.animationState) || "idle",
      last_processed_input_seq: normalizeInputSeq(raw.lastProcessedInputSeq || raw.clientInputSeq || raw.inputSeq || 0),
      active_controller_session_id: connection.session.id,
      controller_epoch: normalizeControllerEpoch(raw.controllerEpoch || current.controller_epoch || 0),
      client_session_id: raw.clientSessionId || current.client_session_id || null,
      client_input_seq: normalizeInputSeq(raw.clientInputSeq || raw.inputSeq || current.client_input_seq || 0),
      client_intent_id: raw.clientIntentId || current.client_intent_id || null,
      client_sent_at: raw.clientSentAt || current.client_sent_at || null,
      server_received_at: nowMs(),
      last_input_received_at_ms: nowMs(),
      teleport: true
    });
    this.playerStateCache.set(cacheKey, nextState);
    this.clearPathQueue(profile.id);
    this.updatePrimaryPresenceFromState(nextState, connection);
    this.markPlayerDirty(worldId, profile.id);
    this.schedulePersist(nextState, connection);
    this.processFogForPosition(profile, worldContext, nextState, {
      force: true,
      reason: options.reason || "teleport"
    });
    this.latestInputByPlayerId.set(profile.id, {
      playerId: profile.id,
      worldId: worldId,
      clientSessionId: nextState.client_session_id || connection.session.id,
      inputSeq: Number(nextState.client_input_seq || 0) || 0,
      controllerEpoch: Number(nextState.controller_epoch || 0) || 0,
      input: {
        moveX: 0,
        moveZ: 0,
        sprint: false,
        pointerTarget: null,
        stop: true
      },
      clientSentAt: nextState.client_sent_at || null,
      sourceDevice: nextState.source_device || null,
      receivedAtMs: nextState.last_input_received_at_ms || nowMs(),
      activeControllerSessionId: nextState.active_controller_session_id || connection.session.id,
      teleport: true
    });
    if (nextState.client_session_id) {
      const playerClientKey = this.getPlayerClientStateKey(profile.id, nextState.client_session_id);
      this.lastInputSeqByClientSessionId.set(playerClientKey, Number(nextState.client_input_seq || 0) || 0);
      this.lastControllerEpochByClientSessionId.set(playerClientKey, Number(nextState.controller_epoch || 0) || 0);
    }
    this.broadcastRemotePlayerState(connection, nextState, connection.sourceDevice || null);
    return nextState;
  }

  findZoneLink(world, linkId) {
    const targetId = String(linkId || "").trim();
    if (!targetId) return null;
    const packages = Array.isArray(world?.gameProject?.zones?.packages) ? world.gameProject.zones.packages : [];
    for (const zonePackage of packages) {
      for (const link of Array.isArray(zonePackage.links) ? zonePackage.links : []) {
        if (link && link.linkId === targetId) return { link, fromZone: zonePackage };
      }
    }
    return null;
  }

  findZoneSpawn(world, zoneId, spawnId) {
    const zonePackage = world?.gameProject?.zones?.byId?.[zoneId] || null;
    if (!zonePackage) return null;
    const spawn = (Array.isArray(zonePackage.spawns) ? zonePackage.spawns : []).find(function (candidate) {
      return candidate && candidate.spawnId === spawnId;
    }) || null;
    return spawn ? { zonePackage, spawn } : null;
  }

  // Aankomen in het middelpunt van een (solid) doelportal zette de speler ín het botsobject; client en server
  // duwden hem er daarna elk anders uit. Kom daarom vlak naast de portal uit, richting het startpunt van de zone,
  // op een plek die niet in een ander obstakel valt.
  portalArrivalPoint(worldContext, target) {
    return portalArrivalPointFor(worldContext, target);
  }

  findZonePortal(world, zoneId, portalRef) {
    const targetRef = String(portalRef || "").trim();
    const zonePackage = world?.gameProject?.zones?.byId?.[zoneId] || null;
    if (!zonePackage || !targetRef) return null;
    for (const entity of Array.isArray(zonePackage.entities) ? zonePackage.entities : []) {
      if (entity?.nodeType !== "entity_assembly" || entity.model?.nodeType !== "model_entity") continue;
      const portal = (Array.isArray(entity.components) ? entity.components : []).find(function (component) {
        return component?.nodeType === "portal_component" && component.componentId === targetRef;
      }) || null;
      if (portal && String(entity.model.modelAssetId || "").trim()) {
        return { zonePackage, entity, portal, model: entity.model };
      }
    }
    return null;
  }

  findZoneLinkPortal(zonePackage, linkId) {
    const targetLinkId = String(linkId || "").trim();
    if (!zonePackage || !targetLinkId) return null;
    for (const entity of Array.isArray(zonePackage.entities) ? zonePackage.entities : []) {
      if (entity?.nodeType !== "entity_assembly" || entity.model?.nodeType !== "model_entity") continue;
      if (!String(entity.model.modelAssetId || "").trim()) continue;
      const portal = (Array.isArray(entity.components) ? entity.components : []).find(function (component) {
        return component?.nodeType === "portal_component" && component.zoneLinkRef === targetLinkId;
      }) || null;
      if (portal) return { zonePackage, entity, portal, model: entity.model };
    }
    return null;
  }

  travelByZoneLink(req, payload = {}) {
    const sessionContext = this.getSessionContextFromRequest(req);
    this.authService.touchSession(sessionContext.session.id, false);
    const worldContext = this.getPublishedWorldContext();
    const profile = this.ensurePlayerProfile(sessionContext.user, worldContext);
    const linkResult = this.findZoneLink(worldContext.world, payload.linkId || payload.zoneLinkId || payload.link_id);
    if (!linkResult) {
      const error = new Error("Zone Link niet gevonden.");
      error.status = 404;
      throw error;
    }
    const link = linkResult.link;
    const sourcePortal = this.findZoneLinkPortal(linkResult.fromZone, link.linkId);
    if (!sourcePortal) {
      const error = new Error("Deze Zone Link heeft geen portal met een model-asset.");
      error.status = 400;
      throw error;
    }
    const position = this.ensurePlayerPosition(profile, worldContext, sessionContext);
    const sourceZoneId = linkResult.fromZone?.zoneId || link.fromZoneRef || null;
    if (sourceZoneId && position.current_zone_id !== sourceZoneId) {
      const error = new Error("Deze portal staat niet in je huidige zone.");
      error.status = 409;
      throw error;
    }
    if (link.interactionRequired !== false) {
      const dx = num(position.x, 0) - num(sourcePortal.model.x, 0);
      const dz = num(position.z, 0) - num(sourcePortal.model.z, 0);
      const distance = Math.hypot(dx, dz);
      const range = Math.max(0.1, num(sourcePortal.portal.range, 4))
        + Math.max(0, num(sourcePortal.model.collisionRadius, 0));
      if (distance > range) {
        const error = new Error("Je bent te ver weg van deze portal.");
        error.status = 409;
        throw error;
      }
    }
    const target = link.toPortalRef
      ? this.findZonePortal(worldContext.world, link.toZoneRef, link.toPortalRef)
      : this.findZoneSpawn(worldContext.world, link.toZoneRef, link.toSpawnRef);
    if (!target) {
      const error = new Error(link.toPortalRef ? "Doelportal voor Zone Link ontbreekt." : "Target zone/spawn voor Zone Link ontbreekt.");
      error.status = 400;
      throw error;
    }
    const arrival = target.model
      ? this.portalArrivalPoint(worldContext, target)
      : target.spawn;
    const arrivalRef = link.toPortalRef || link.toSpawnRef;
    const connection = { user: sessionContext.user, session: sessionContext.session, player: profile, worldId: worldContext.worldId };
    const nextState = this.applyTeleportState(connection, {
      zoneId: link.toZoneRef,
      spawnId: arrivalRef,
      position: {
        x: arrival.x,
        y: arrival.y,
        z: arrival.z,
        rotationY: arrival.facing || arrival.rotationY || 0
      },
      animationState: "idle"
    }, { transport: "http-zone-link" });
    this.db.prepare("UPDATE player_profiles SET current_zone_id = ?, current_world_id = ?, updated_at = ? WHERE id = ?")
      .run(link.toZoneRef, worldContext.worldId, now(), profile.id);
    this.schedulePersist(nextState, connection, true);
    return {
      ok: true,
      linkId: link.linkId,
      fromZoneId: link.fromZoneRef || linkResult.fromZone?.zoneId || null,
      zoneId: link.toZoneRef,
      spawnId: link.toSpawnRef || null,
      portalRef: link.toPortalRef || null,
      position: this.publicPositionForPlayer(nextState, sessionContext.session, worldContext.worldId),
      gameWorld: worldForZone(worldContext.world, link.toZoneRef, link.toSpawnRef)
    };
  }

  simulatePlayerTick(state, inputState, worldContext, tickDeltaMs, tickInfo = {}) {
    const baseSpeed = Math.max(0.1, num(worldContext.world?.player?.moveSpeed, 6));
    const sprintMultiplier = Math.min(10, Math.max(1, num(worldContext.world?.player?.sprintMultiplier, 1.6)));
    const radius = Math.max(0.05, num(worldContext.world?.player?.collisionRadius, 0.5));
    const currentPosition = { x: num(state.x, 0), y: num(state.y, 0), z: num(state.z, 0) };
    const dtSeconds = clamp(Number(tickDeltaMs || WORLD_TICK_MS) / 1000, 0.01, 0.1);
    // U3b: verdoofd = stilstaan, rollen = snel de rolrichting op (geen padvolgen), blokken = langzamer.
    const moveRule = this.playerMoves ? this.playerMoves.movement(state.player_id) : null;
    const rawInput = inputState?.input || {};
    const input = moveRule?.stunned ? Object.assign({}, rawInput, { stop: true, pointerTarget: null })
      : moveRule?.roll ? Object.assign({}, rawInput, { stop: false, moveX: moveRule.roll.x, moveZ: moveRule.roll.z, pointerTarget: null })
        : rawInput;
    const moveX = clamp(num(input.moveX, 0), -1, 1);
    const moveZ = clamp(num(input.moveZ, 0), -1, 1);
    const pointerTarget = normalizePointerTarget(input.pointerTarget || null);
    let directionX = moveX;
    let directionZ = moveZ;
    let moving = !input.stop && (Math.hypot(directionX, directionZ) > 0.0001 || Boolean(pointerTarget));
    if (pointerTarget) {
      const deltaX = pointerTarget.x - currentPosition.x;
      const deltaZ = pointerTarget.z - currentPosition.z;
      const distance = Math.hypot(deltaX, deltaZ);
      if (distance <= 0.15) {
        directionX = 0;
        directionZ = 0;
        moving = false;
      } else if (distance > 0.0001) {
        directionX = deltaX / distance;
        directionZ = deltaZ / distance;
      }
    }
    const magnitude = Math.hypot(directionX, directionZ);
    if (magnitude > 1) {
      directionX /= magnitude;
      directionZ /= magnitude;
    }
    const speed = moveRule?.roll ? moveRule.roll.speed
      : baseSpeed * (input?.sprint === true ? sprintMultiplier : 1) * (moveRule?.speedFactor || 1);
    const solids = this.solidsForPlayer(worldContext, state.player_id);
    const pathQueue = this.pathQueueByPlayerId ? this.pathQueueByPlayerId.get(String(state.player_id || "")) || null : null;
    const pathMode = !moveRule?.roll && !moveRule?.stunned && Boolean(pathQueue && (pathQueue.points.length > 0 || pathQueue.active));
    let resolved;
    if (pathMode) {
      // Padvolgen: loop de tussenpunten van de client af, zonder bochten af te snijden. Per tick hooguit
      // de normale loopafstand; botsingen gelden gewoon. Een punt dat 6 ticks onbereikbaar is, wordt overgeslagen.
      const points = pathQueue.points;
      // Inhalen: tegoed groeit elke tick met de normale loopafstand; wat de server niet liep (wachten op een laat
      // punt) blijft staan tot 0,75 s aan afstand en mag daarna met hooguit 1,5x de snelheid worden ingelopen.
      const normalStep = speed * dtSeconds;
      pathQueue.budget = Math.min((Number(pathQueue.budget) || 0) + normalStep, Math.max(normalStep, speed * PATH_CATCHUP_WINDOW_S));
      let remaining = Math.min(pathQueue.budget, normalStep * PATH_CATCHUP_MAX_FACTOR);
      const remainingAtStart = remaining;
      let position = { x: currentPosition.x, y: currentPosition.y, z: currentPosition.z };
      let blocked = false;
      let guard = 0;
      directionX = 0;
      directionZ = 0;
      while (remaining > 0.000001 && points.length && guard < 64) {
        guard += 1;
        const target = points[0];
        const toX = target.x - position.x;
        const toZ = target.z - position.z;
        const toDistance = Math.hypot(toX, toZ);
        if (toDistance <= PATH_POINT_REACHED) {
          pathQueue.prev = points.shift();
          continue;
        }
        const step = Math.min(toDistance, remaining);
        const desiredStep = { x: position.x + (toX / toDistance) * step, y: position.y, z: position.z + (toZ / toDistance) * step };
        const near = localMovementSource(this.movementIndexFor(worldContext, state, target), solids, position.x, position.z, radius);
        const stepResult = resolveMovement(position, desiredStep, {
          radius: radius,
          index: near.index,
          solids: near.solids
        });
        const moved = Math.hypot(stepResult.x - position.x, stepResult.z - position.z);
        directionX = toX / toDistance;
        directionZ = toZ / toDistance;
        if (moved < step * 0.1 && toDistance <= remaining + PATH_TRUST_RADIUS) {
          // Rubber banding (Kevin 3-11): de server zat op een iets andere plek vast (steile oever, water) terwijl
          // de client er netjes langs gleed; daarna sloeg hij elk punt over en bleef op de startplek staan.
          const prev = pathQueue.prev || position;
          if (Math.hypot(prev.x - position.x, prev.z - position.z) <= PATH_TRUST_RADIUS) {
            const nearPrev = localMovementSource(this.movementIndexFor(worldContext, state, target), solids, prev.x, prev.z, radius);
            const check = resolveMovement({ x: prev.x, y: position.y, z: prev.z }, { x: target.x, y: position.y, z: target.z }, {
              radius: radius,
              index: nearPrev.index,
              solids: nearPrev.solids
            });
            if (Math.hypot(check.x - target.x, check.z - target.z) <= PATH_POINT_REACHED) {
              position = { x: check.x, y: check.y, z: check.z };
              remaining -= toDistance;
              pathQueue.prev = points.shift();
              continue;
            }
          }
        }
        position = { x: stepResult.x, y: stepResult.y, z: stepResult.z };
        remaining -= step;
        if (moved < step * 0.1) {
          // Vast. Ligt het punt binnen botsingsafstand (de client gleed er net iets anders langs), sla het
          // dan meteen over en loop door; anders na een paar ticks. Zo bouwt glijden langs bomen geen achterstand op.
          if (Math.hypot(target.x - position.x, target.z - position.z) <= PATH_POINT_SKIP_RADIUS) {
            pathQueue.prev = points.shift();
            continue;
          }
          blocked = true;
          break;
        }
        if (Math.hypot(target.x - position.x, target.z - position.z) <= PATH_POINT_REACHED) pathQueue.prev = points.shift();
      }
      pathQueue.budget = Math.max(0, pathQueue.budget - (remainingAtStart - Math.max(0, remaining)));
      if (blocked) {
        pathQueue.stalls = (Number(pathQueue.stalls) || 0) + 1;
        if (pathQueue.stalls >= PATH_STALL_TICKS) {
          pathQueue.prev = points.shift();
          pathQueue.stalls = 0;
        }
      } else {
        pathQueue.stalls = 0;
      }
      resolved = position;
      moving = points.length > 0 || (pathQueue.active === true && input.stop !== true);
      if (!points.length && pathQueue.active !== true) this.clearPathQueue(state.player_id);
    } else {
      const desired = {
        x: currentPosition.x + (directionX * speed * dtSeconds),
        y: currentPosition.y,
        z: currentPosition.z + (directionZ * speed * dtSeconds)
      };
      const movementIndex = this.movementIndexFor(worldContext, state, pointerTarget);
      // Kevin 21-11 (CPU): stilstaan zonder nieuwe invoer, zelfde plek en zelfde loopkaart = niets te doen.
      if (!moving && idleUnchanged(this, state, inputState, movementIndex)) {
        if (this.pointerStallTicksByPlayerId?.has(String(state.player_id || ""))) this.pointerStallTicksByPlayerId.delete(String(state.player_id || ""));
        // Zelfde state = "niets veranderd" (geen nieuwe revisie, geen bericht).
        return this.updatePlayerStateFromTick(state, state, tickInfo.connection || null, inputState || input, tickInfo);
      }
      const near = localMovementSource(movementIndex, solids, currentPosition.x, currentPosition.z, radius);
      resolved = moving
        ? resolveMovement(currentPosition, desired, {
          radius: radius,
          index: near.index,
          solids: near.solids
        })
        : idleGroundPosition(currentPosition, near.index, radius);
      if (!moving) rememberIdle(this, state, movementIndex, resolved);
    }
    const deltaX = resolved.x - currentPosition.x;
    const deltaZ = resolved.z - currentPosition.z;
    const velocityX = dtSeconds > 0 ? deltaX / dtSeconds : 0;
    const velocityZ = dtSeconds > 0 ? deltaZ / dtSeconds : 0;
    const distance = Math.hypot(deltaX, deltaZ);
    // Loopt de speler naar een punt dat hij niet kan bereiken (obstakel), dan stopt de server zelf na een
    // paar ticks zonder voortgang. De client hoeft daardoor geen stop op tijd te gokken.
    const stallKey = String(state.player_id || "");
    let pointerStalled = false;
    if (!pathMode && pointerTarget && moving) {
      const stalls = distance < POINTER_STALL_MIN_STEP ? (this.pointerStallTicksByPlayerId.get(stallKey) || 0) + 1 : 0;
      if (stalls >= POINTER_STALL_STOP_TICKS) {
        pointerStalled = true;
        moving = false;
        this.pointerStallTicksByPlayerId.delete(stallKey);
      } else {
        this.pointerStallTicksByPlayerId.set(stallKey, stalls);
      }
    } else if (this.pointerStallTicksByPlayerId.has(stallKey)) {
      this.pointerStallTicksByPlayerId.delete(stallKey);
    }
    const nextRotation = distance > 0.0001
      ? Math.atan2(deltaX, deltaZ) * 180 / Math.PI
      : state.rotation_y;
    const nextRevision = (Number(state.revision) || 0) + (distance > 0.0001 || Math.abs(resolved.y - currentPosition.y) > 0.001 || state.moving !== moving || state.animation_state !== (moving ? (input?.sprint === true ? "run" : "walk") : "idle") ? 1 : 0);
    const nextState = Object.assign({}, state, {
      x: round(resolved.x),
      y: round(resolved.y),
      z: round(resolved.z),
      rotation_y: round(nextRotation),
      velocity_x: round(velocityX),
      velocity_z: round(velocityZ),
      moving: moving,
      animation_state: moving ? (input.sprint === true ? "run" : "walk") : "idle",
      revision: nextRevision,
      last_processed_input_seq: Number.isFinite(Number(inputState?.inputSeq)) ? normalizeInputSeq(inputState.inputSeq) : Number(state.last_processed_input_seq || 0) || 0,
      updated_at: now(),
      updated_at_ms: nowMs(),
      teleport: false,
      client_session_id: inputState?.clientSessionId || state.client_session_id || null,
      client_input_seq: Number.isFinite(Number(inputState?.inputSeq)) ? normalizeInputSeq(inputState.inputSeq) : Number(state.client_input_seq || 0) || 0,
      client_sent_at: inputState?.clientSentAt || state.client_sent_at || null,
      server_received_at: tickInfo.serverReceivedAt || state.server_received_at || null,
      last_input_received_at_ms: state.last_input_received_at_ms || 0
    });
    if (pointerStalled) this.writeStoppedLatestInput(state.player_id, state.world_id, inputState || {});
    const nextZonePackage = zonePackageForPosition(worldContext.world, nextState, state.current_zone_id || activeZoneIdForWorld(worldContext.world));
    if (nextZonePackage?.zoneId && nextZonePackage.zoneId !== state.current_zone_id) {
      nextState.current_zone_id = nextZonePackage.zoneId;
      // De laatste portal/respawnplek blijft beschikbaar voor Unstuck.
    }
    this.assignSpatialMembership(nextState, state);
    return this.updatePlayerStateFromTick(state, nextState, tickInfo.connection || null, inputState || input, Object.assign({}, tickInfo, {
      worldContext: worldContext
    }));
  }

  applyInputState(connection, payload, transport = "ws") {
    if (!connection || !connection.player || !connection.worldId) return null;
    assertClientMovementIntent(payload);
    const worldContext = this.getPublishedWorldContext();
    // FIX: geen ensurePlayerProfile (DB SELECT) meer op elk input-bericht.
    const profile = this.resolveConnectionProfile(connection, worldContext);
    const worldId = worldContext.worldId;
    const cacheKey = this.getPlayerStateCacheKey(profile.id, worldId);
    const current = this.alignPositionZoneWithBounds(
      profile,
      worldContext,
      this.playerStateCache.get(cacheKey) || this.ensurePlayerPosition(profile, worldContext, connection),
      connection
    );
    const inputState = this.normalizeInputStateForPlayer(connection, payload);
    const receivedAtMs = nowMs();
    const input = inputState.input || {};
    if (this.isPlayerDefeatedForMovement(profile.id)) {
      return this.stopDefeatedPlayerInput(connection, profile, worldId, current, inputState, transport, receivedAtMs);
    }
    const inputSeq = normalizeInputSeq(inputState.inputSeq);
    const currentControllerEpoch = normalizeControllerEpoch(current.controller_epoch || 0);
    const currentControllerSessionId = current.active_controller_session_id || null;
    const clientSessionId = inputState.clientSessionId || connection.session.id;
    const playerClientKey = this.getPlayerClientStateKey(profile.id, clientSessionId);
    connection.sourceDevice = inputState.sourceDevice || connection.sourceDevice || connection.session?.device_label || null;
    const lastAcceptedSeq = Number(this.lastInputSeqByClientSessionId.get(playerClientKey) || 0);
    const isCurrentController = currentControllerSessionId && currentControllerSessionId === connection.session.id;
    const hasActiveInput = Boolean(!input.stop && !input.settle && (Math.hypot(num(input.moveX, 0), num(input.moveZ, 0)) > 0.0001 || Boolean(input.pointerTarget)));
    const inputEpoch = normalizeControllerEpoch(inputState.controllerEpoch || 0);
    const wantsTakeover = Boolean(hasActiveInput && (!currentControllerSessionId || currentControllerSessionId !== connection.session.id));
    const takeoverByDifferentSession = Boolean(wantsTakeover && currentControllerSessionId && currentControllerSessionId !== connection.session.id);
    let nextControllerEpoch = Math.max(currentControllerEpoch, inputEpoch);
    if (!currentControllerSessionId && hasActiveInput) {
      nextControllerEpoch = Math.max(nextControllerEpoch, inputEpoch, 1);
    } else if (takeoverByDifferentSession) {
      nextControllerEpoch = Math.max(currentControllerEpoch + 1, inputEpoch, 1);
    }

    if (!wantsTakeover && inputEpoch < currentControllerEpoch) {
      return Object.assign({}, current, {
        ignored: true,
        ignoreReason: "stale_controller_epoch",
        client_session_id: clientSessionId,
        input_seq: inputSeq,
        controller_epoch: currentControllerEpoch,
        active_controller_session_id: currentControllerSessionId,
        transport: transport
      });
    }

    if (currentControllerSessionId && !isCurrentController && !hasActiveInput) {
      return Object.assign({}, current, {
        ignored: true,
        ignoreReason: "inactive_controller_input",
        client_session_id: clientSessionId,
        input_seq: inputSeq,
        controller_epoch: currentControllerEpoch,
        active_controller_session_id: currentControllerSessionId,
        transport: transport
      });
    }

    if (inputSeq > 0 && isCurrentController && inputSeq <= lastAcceptedSeq) {
      return Object.assign({}, current, {
        ignored: true,
        ignoreReason: "stale_input_seq",
        client_session_id: clientSessionId,
        input_seq: inputSeq,
        controller_epoch: currentControllerEpoch,
        active_controller_session_id: currentControllerSessionId,
        transport: transport
      });
    }

    const nextState = Object.assign({}, current, {
      player_id: profile.id,
      world_id: worldId,
      last_update_source_session_id: connection.session.id,
      updated_at: current.updated_at || now(),
      updated_at_ms: current.updated_at_ms || receivedAtMs,
      moving: current.moving === true,
      animation_state: current.animation_state || "idle",
      client_session_id: clientSessionId,
      client_input_seq: inputSeq,
      client_sent_at: inputState.clientSentAt || null,
      server_received_at: receivedAtMs,
      last_input_received_at_ms: receivedAtMs,
      controller_epoch: nextControllerEpoch,
      active_controller_session_id: wantsTakeover ? connection.session.id : currentControllerSessionId || null,
      last_processed_input_seq: Number(current.last_processed_input_seq || 0) || 0,
      teleport: inputState.teleport === true,
      source_device: inputState.sourceDevice || current.source_device || null,
      transport: transport
    });

    if (inputSeq > 0) {
      this.lastInputSeqByClientSessionId.set(playerClientKey, inputSeq);
    }
    this.lastControllerEpochByClientSessionId.set(playerClientKey, nextControllerEpoch);
    this.lastControllerByUserId.set(connection.user.id, {
      sessionId: nextState.active_controller_session_id || null,
      clientSessionId: clientSessionId,
      controllerEpoch: nextControllerEpoch,
      lastInputAt: receivedAtMs
    });

    this.playerStateCache.set(cacheKey, nextState);
    this.updatePrimaryPresenceFromState(nextState, connection);
    if (nextState.stop_resynced === true) {
      this.schedulePersist(nextState, connection);
    }
    // Neemt een ander apparaat van dit account de besturing over, dan geldt de route van het vorige niet meer.
    if (takeoverByDifferentSession) this.clearPathQueue(profile.id);
    this.updatePathQueue(profile.id, input);
    this.latestInputByPlayerId.set(profile.id, {
      playerId: profile.id,
      worldId: worldId,
      clientSessionId: clientSessionId,
      inputSeq: inputSeq,
      controllerEpoch: nextControllerEpoch,
      input: {
        moveX: num(input.moveX, 0),
        moveZ: num(input.moveZ, 0),
        sprint: input.sprint === true,
        pointerTarget: normalizePointerTarget(input.pointerTarget || null),
        stop: input.stop === true
      },
      clientSentAt: inputState.clientSentAt || null,
      sourceDevice: inputState.sourceDevice || null,
      receivedAtMs: receivedAtMs,
      activeControllerSessionId: nextState.active_controller_session_id || null,
      teleport: false
    });
    this.markPlayerDirty(worldId, profile.id);
    return {
      ok: true,
      ignored: false,
      player_id: profile.id,
      world_id: worldId,
      client_session_id: clientSessionId,
      client_input_seq: inputSeq,
      client_sent_at: inputState.clientSentAt || null,
      server_received_at: receivedAtMs,
      controller_epoch: nextControllerEpoch,
      active_controller_session_id: nextState.active_controller_session_id || null,
      transport: transport,
      input: this.latestInputByPlayerId.get(profile.id)?.input || inputState.input,
      state: nextState
    };
  }

  tickWorld(tickStartedAtMs = nowMs(), tickDeltaMsOverride = WORLD_TICK_MS) {
    this.serverTick += 1;
    const tickDeltaMs = Math.max(10, Math.floor(Number(tickDeltaMsOverride) || WORLD_TICK_MS));
    const worldIds = Array.from(new Set(Array.from(this.playerStateCache.values()).map((state) => state && state.world_id).filter(Boolean)));
    if (!worldIds.length) return;
    const nowMsValue = Number.isFinite(Number(tickStartedAtMs))
      ? Math.max(0, Math.floor(Number(tickStartedAtMs)))
      : nowMs();
    for (const worldId of worldIds) {
      const worldContext = this.getPublishedWorldContext();
      if (!worldContext || worldContext.worldId !== worldId) continue;
      const snapshotIntervalMs = snapshotMsForWorldContext(worldContext);
      const shouldSendSnapshot = this.shouldBroadcastWorldSnapshot(worldId, nowMsValue, snapshotIntervalMs);
      const dirtyIds = new Set(Array.from(this.dirtyPlayerIdsByWorldId.get(worldId) || []));
      const knownStates = this.getWorldPlayerStates(worldId);
      const snapshotPlayers = [];
      for (const state of knownStates) {
        const playerId = state?.player_id || null;
        if (!playerId) continue;
        const cacheKey = this.getPlayerStateCacheKey(playerId, worldId);
        const inputState = this.latestInputByPlayerId.get(playerId) || null;
        const liveConnection = this.getConnectionForPlayer(playerId, worldId);
        // FIX (belangrijkste oorzaak van het haperen):
        // Voorheen werd input na 1500ms zonder nieuw bericht geforceerd op
        // "stop" gezet. Clients sturen input alleen bij verandering, dus een
        // speler die gewoon een toets ingedrukt hield, stopte serverzijdig na
        // 1,5s terwijl de client lokaal doorliep -> steeds grotere drift,
        // stilstaande remote spelers en uiteindelijk een snap/teleport.
        // Nu blijft de laatste input geldig zolang de verbinding leeft.
        // Bij disconnect stopt closeConnection de beweging al netjes.
        const lastInputAtMs = Number(state.last_input_received_at_ms || 0) || 0;
        const holdExpired = INPUT_HOLD_MS > 0 && lastInputAtMs > 0 && (nowMsValue - lastInputAtMs) > INPUT_HOLD_MS;
        // Dodemansknop voor lopen op richting (toets of muis ingedrukt): de client stuurt dan elke ~33 ms input.
        // Blijft dat uit (client hapert, bijv. tijdens een wereld-herbouw), dan niet blind doorlopen: de server
        // liep zo tot 18 eenheden voor en de client sprong daarna. Looppunten (klik/stoppunt) lopen wel door.
        const directionInput = inputState?.input && inputState.input.stop !== true && !inputState.input.pointerTarget
          && Math.hypot(num(inputState.input.moveX, 0), num(inputState.input.moveZ, 0)) > 0.0001;
        const directionExpired = Boolean(directionInput)
          && (nowMsValue - (Number(inputState.receivedAtMs || 0) || lastInputAtMs)) > DIRECTION_INPUT_TIMEOUT_MS;
        const staleInput = !inputState || !liveConnection || holdExpired || directionExpired;
        const currentInput = staleInput ? {
          playerId: playerId,
          worldId: worldId,
          clientSessionId: state.client_session_id || null,
          inputSeq: Number(state.last_processed_input_seq || 0) || 0,
          controllerEpoch: Number(state.controller_epoch || 0) || 0,
          input: {
            moveX: 0,
            moveZ: 0,
            sprint: false,
            pointerTarget: null,
            stop: true
          },
          clientSentAt: state.client_sent_at || null,
          sourceDevice: state.source_device || null,
          receivedAtMs: lastInputAtMs || nowMsValue,
          activeControllerSessionId: state.active_controller_session_id || null,
          teleport: false
        } : inputState;
        const changed = this.simulatePlayerTick(state, currentInput, worldContext, tickDeltaMs, {
          serverTick: this.serverTick,
          serverReceivedAt: nowMsValue,
          connection: liveConnection
        });
        if (shouldSendSnapshot && (changed || dirtyIds.has(playerId))) {
          const updatedState = this.playerStateCache.get(cacheKey) || state;
          snapshotPlayers.push(updatedState);
        }
      }
      if (shouldSendSnapshot && snapshotPlayers.length) {
        this.broadcastWorldSnapshot(worldId, snapshotPlayers, {
          serverTick: this.serverTick,
          serverTimeMs: nowMsValue,
          serverSentAtMs: nowMsValue
        });
      }
      if (shouldSendSnapshot) {
        this.markWorldSnapshotBroadcast(worldId, nowMsValue);
        this.clearWorldDirtyPlayers(worldId);
      }
      try {
        this.actorRuntime.tick(worldId, nowMsValue, tickDeltaMs);
      } catch (error) {
        console.error("[actors] tick mislukt:", error.message);
      }
      try {
        this.vitalsRuntime.tick(worldId, nowMsValue);
      } catch (error) {
        console.error("[vitals] tick mislukt:", error.message);
      }
      try {
        this.partyRuntime.tick(worldId, nowMsValue);
      } catch (error) {
        console.error("[groep] tick mislukt:", error.message);
      }
    }
  }

  // Fase 05: een vijand versloeg de speler; zelfde stop als bij legacy-vergelding.
  // U3b: blokken aan/uit of een rol starten; iedereen in de buurt (ook jijzelf) krijgt een "pmove" voor de animatie.
  handlePlayerMove(connection, payload, roll) {
    const playerId = connection.player?.id;
    if (!playerId || this.isPlayerDefeatedForMovement(playerId)) return;
    let fx;
    if (roll) {
      const result = this.playerMoves.startRoll(playerId, payload.dx, payload.dz);
      if (!result.ok) {
        const denied = { ok: false, reason: result.reason, readyInMs: result.readyInMs || 0 };
        send(connection.ws, eventMessage("player:move_denied", denied, this.stampServerPayload(connection.worldId, denied)));
        return;
      }
      fx = { k: "roll", ms: result.ms, dx: result.dx, dz: result.dz, sp: Math.round(result.speed * 100) / 100, cd: result.cooldownMs };
    } else {
      const result = this.playerMoves.setBlock(playerId, payload.on === true);
      if (!result) return;
      fx = { k: "block", on: result.on, sp: result.speedPct };
    }
    this.emitPlayerMove(connection.worldId, playerId, fx);
  }

  emitPlayerMove(worldId, playerId, fx) {
    const state = this.getWorldPlayerStates(worldId, [playerId])[0] || null;
    if (!state || !this.actorRuntime) return;
    this.actorRuntime.emitEvent(Object.assign({ e: "pmove", id: playerId, target: playerId }, fx), Number(state.x) || 0, Number(state.z) || 0);
  }

  stopPlayerForDefeat(playerId, worldId) {
    this.playerMoves?.clear(playerId);
    this.setPlayerDefeatedForMovement(playerId, true);
    const current = this.playerStateCache.get(this.getPlayerStateCacheKey(playerId, worldId));
    if (!current) return null;
    const connection = this.getConnectionForPlayer(playerId, worldId);
    return this.stopPlayerMovementState(connection, { id: playerId }, worldId, current, {}, { forceRevision: true });
  }

  closeSessionConnections(sessionId, code = 4001, reason = "logout") {
    const connectionIds = Array.from(this.connectionsBySessionId.get(sessionId) || []);
    for (const connectionId of connectionIds) {
      const connection = this.connectionsById.get(connectionId);
      if (!connection || connection.closed) continue;
      this.closeConnection(connection, code, reason);
    }
  }

  cancelPendingPlayerDisconnect(playerId, worldId = null) {
    const pending = this.pendingDisconnectByPlayerId.get(playerId) || null;
    if (!pending || (worldId && pending.worldId && pending.worldId !== worldId)) return false;
    if (pending.timer) clearTimeout(pending.timer);
    this.pendingDisconnectByPlayerId.delete(playerId);
    return true;
  }

  schedulePendingPlayerDisconnect(connection, presenceRecord, code, reason) {
    const playerId = connection?.player?.id || null;
    const worldId = connection?.worldId || null;
    if (!playerId || !worldId) return false;
    this.cancelPendingPlayerDisconnect(playerId);
    const pending = {
      playerId,
      worldId,
      profile: connection.player,
      userId: connection.user?.id || connection.session?.user_id || "",
      sessionId: connection.session?.id || null,
      presenceRecord: presenceRecord || this.primaryPresenceByPlayerId.get(playerId) || null,
      code,
      reason,
      expiresAtMs: nowMs() + PLAYER_DISCONNECT_GRACE_MS,
      timer: null
    };
    pending.timer = setTimeout(() => this.finalizePendingPlayerDisconnect(pending), PLAYER_DISCONNECT_GRACE_MS);
    if (typeof pending.timer.unref === "function") pending.timer.unref();
    this.pendingDisconnectByPlayerId.set(playerId, pending);
    return true;
  }

  finalizePendingPlayerDisconnect(pending) {
    if (!pending?.playerId || !pending.worldId) return false;
    const registered = this.pendingDisconnectByPlayerId.get(pending.playerId) || null;
    if (registered && registered !== pending) return false;
    if (registered === pending) this.pendingDisconnectByPlayerId.delete(pending.playerId);
    if (pending.timer) clearTimeout(pending.timer);
    if (this.countConnectedPlayerSessions(pending.playerId) > 0) return false;

    this.discardQueuedRemoteBroadcast(pending.playerId);
    this.broadcastRemotePlayerLeft({
      player: pending.profile,
      user: { id: pending.userId },
      session: { id: pending.sessionId, user_id: pending.userId },
      worldId: pending.worldId
    }, pending.presenceRecord);

    const cacheKey = positionKey(pending.playerId, pending.worldId);
    this.playerStateCache.delete(cacheKey);
    this.latestInputByPlayerId.delete(pending.playerId);
    this.pointerStallTicksByPlayerId.delete(pending.playerId);
    this.clearPathQueue(pending.playerId);
    this.interestIndex.remove(pending.playerId);
    const dirty = this.dirtyPlayerIdsByWorldId.get(pending.worldId);
    if (dirty) {
      dirty.delete(pending.playerId);
      if (dirty.size === 0) this.dirtyPlayerIdsByWorldId.delete(pending.worldId);
    }
    for (const queued of this.aoiPendingByConnectionId.values()) queued?.delete?.(pending.playerId);
    for (const visible of this.aoiVisibleByConnectionId.values()) visible?.delete?.(pending.playerId);
    for (const known of this.aoiStaticByConnectionId.values()) known?.delete?.(pending.playerId);
    for (const sentAt of this.aoiSentAtByKey.values()) sentAt?.delete?.(pending.playerId);
    this.recordEvent("player_presence_left", pending.userId, pending.playerId, pending.sessionId);
    return true;
  }

  ensureConnectionSet(map, key) {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    return set;
  }

  stampServerPayload(worldId, payload = {}) {
    // Kevin 21-11 (licht knippert bij elke bot): Number(null) is 0 en telt als "geldig", waardoor een bericht zonder
    // tijd (speler komt binnen) servertijd 0 kreeg. De game zette daarop zijn klok (en dag/nacht) jaren terug.
    // Alleen een echte tijd (> 0) overnemen, anders nu.
    const serverTimeMs = Number(payload.serverTimeMs) > 0
      ? Math.floor(Number(payload.serverTimeMs))
      : nowMs();
    const serverSentAtMs = Number(payload.serverSentAtMs) > 0
      ? Math.floor(Number(payload.serverSentAtMs))
      : serverTimeMs;
    return Object.assign({}, payload, {
      protocolVersion: PROTOCOL_VERSION,
      serverTimeMs: serverTimeMs,
      serverSentAtMs: serverSentAtMs,
      serverSeq: ++this.serverSeq,
      worldId: worldId || payload.worldId || null
    });
  }

  buildBootstrapPayload(connection, worldContext, position) {
    const worldId = worldContext.worldId;
    const presence = this.getWorldPresenceSnapshot(worldId, connection.player?.id || null);
    return {
      ok: true,
      connection: {
        connectionId: connection.id,
        sessionId: connection.session.id,
        userId: connection.user.id,
        playerId: connection.player.id,
        worldId: worldId
      },
      localPlayer: {
        player: publicPlayer(connection.player, this.worldCache?.world || null),
        position: this.publicPositionForPlayer(position, connection.session, worldId),
        connectedSessionCount: this.countConnectedPlayerSessions(connection.player.id),
        activeSessionCount: this.authService.countActiveSessions(connection.user.id)
      },
      presence: {
        worldId: presence.worldId || worldId,
        players: Array.isArray(presence.players) ? presence.players : []
      }
    };
  }
  attachConnection(ws, req) {
    let sessionContext = null;
    try {
      sessionContext = this.getSessionContextFromRequest(req);
    } catch (error) {
      const payload = { code: "unauthorized", message: error.message };
      send(ws, eventMessage("error", payload, this.stampServerPayload(null, payload)));
      closeSocket(ws, 4401, "Unauthorized");
      return;
    }
    if (!this.positionCheckpoint.isHealthy()) {
      // Posities konden niet worden weggeschreven: geen nieuwe spelers tot dat hersteld is (geen stil verlies).
      const payload = { code: "persistence_unhealthy", message: "Server kan voortgang nu niet bewaren; probeer het zo opnieuw." };
      send(ws, eventMessage("error", payload, this.stampServerPayload(null, payload)));
      closeSocket(ws, 1013, "persistence_unhealthy");
      return;
    }
    const worldContext = this.getPublishedWorldContext();
    const profile = this.ensurePlayerProfile(sessionContext.user, worldContext);
    const characterLease = this.acquireCharacterLease(profile, sessionContext.session);
    const resumedDuringGrace = this.cancelPendingPlayerDisconnect(profile.id, worldContext.worldId);
    const position = this.ensurePlayerPosition(profile, worldContext, sessionContext);
    const playerWasPresent = this.countConnectedPlayerSessions(profile.id) > 0 || resumedDuringGrace;
    const connectionId = "conn_" + (++this.connectionSeq);
    const connection = {
      id: connectionId,
      ws: ws,
      user: sessionContext.user,
      session: sessionContext.session,
      player: profile,
      worldId: worldContext.worldId,
      lastSeenAt: nowMs(),
      lastPongAt: nowMs(),
      lastPingAt: 0,
      tokens: RATE_LIMIT_BURST,
      tokenRefillAt: nowMs(),
      rateDropWindowAt: 0,
      rateDropped: 0,
      closed: false,
      pendingPositionKey: positionKey(profile.id, worldContext.worldId),
      sourceDevice: sessionContext.session.device_label || null,
      lastInputEventLogAtMs: 0,
      lastIgnoredEventLogAtMs: 0,
      characterLease,
      protocol: ws._gkProtocol || "legacy"
    };
    this.connectionsById.set(connectionId, connection);
    this.ensureConnectionSet(this.connectionsByWorldId, worldContext.worldId).add(connectionId);
    this.ensureConnectionSet(this.connectionsByPlayerId, profile.id).add(connectionId);
    this.ensureConnectionSet(this.connectionsBySessionId, sessionContext.session.id).add(connectionId);
    this.ensureConnectionSet(this.connectionsByUserId, sessionContext.user.id).add(connectionId);
    this.ensureConnectionSet(this.connectedSessionIdsByUserId, sessionContext.user.id).add(sessionContext.session.id);
    this.updatePrimaryPresenceRecord(connection, position);
    this.recordEvent("ws_connected", sessionContext.user.id, profile.id, sessionContext.session.id);
    this.sendBootstrap(connection, worldContext, position);
    this.sendReady(connection, worldContext, position);
    this.sendWorldPresenceSnapshot(connection, position);
    this.sendInitialWorldSnapshot(connection, worldContext);
    try { this.partyRuntime.sendTo(profile.id); } catch (error) { console.error("[groep] versturen mislukt:", error.message); }
    try { this.chatRuntime.sendTo(profile.id); } catch (error) { console.error("[chat] versturen mislukt:", error.message); }
    if (!playerWasPresent) {
      this.broadcastRemotePlayerJoined(connection, position);
      this.recordEvent("player_presence_joined", sessionContext.user.id, profile.id, sessionContext.session.id);
    }
    this.broadcastPresence(sessionContext.user.id, sessionContext.session.id, true);

    ws.on("message", (data) => {
      if (connection.protocol === PROTOCOL_NAME) {
        const checked = validateClientMessage(data);
        if (!checked.ok) {
          closeSocket(ws, checked.code, checked.reason);
          return;
        }
      }
      this.handleMessage(connection, data);
    });
    ws.on("close", (socketCode, socketReason) => {
      const reason = String(socketReason || "").trim() || "closed";
      this.closeConnection(connection, Number(socketCode) || 1000, reason);
    });
    ws.on("error", () => {
      this.closeConnection(connection, 1011, "socket_error");
    });
    ws.on("pong", () => {
      connection.lastPongAt = nowMs();
    });
  }

  sendReady(connection, worldContext, position) {
    const snapshot = {
      ok: true,
      connectionId: connection.id,
      userId: connection.user.id,
      sessionId: connection.session.id,
      playerId: connection.player.id,
      worldId: worldContext.worldId,
      activeSessionCount: this.authService.countActiveSessions(connection.user.id),
      connectedSessionCount: this.countConnectedSessions(connection.user.id),
      session: publicSession(connection.session),
      player: publicPlayer(connection.player, this.worldCache?.world || null),
      position: this.publicPositionForPlayer(position, connection.session, worldContext.worldId),
      spawn: spawnFromWorld(worldContext.world),
      type: "connection:ready"
    };
    send(connection.ws, eventMessage("connection:ready", snapshot, this.stampServerPayload(worldContext.worldId, snapshot)));
    const playerState = {
      ok: true,
      userId: connection.user.id,
      sessionId: connection.session.id,
      playerId: connection.player.id,
      worldId: worldContext.worldId,
      activeSessionCount: this.authService.countActiveSessions(connection.user.id),
      connectedSessionCount: this.countConnectedSessions(connection.user.id),
      player: publicPlayer(connection.player, this.worldCache?.world || null),
      position: this.publicPositionForPlayer(position, connection.session, worldContext.worldId),
      spawn: spawnFromWorld(worldContext.world),
      type: "player:state"
    };
    send(connection.ws, eventMessage("player:state", playerState, this.stampServerPayload(worldContext.worldId, playerState)));
    // Fase 04: meteen de huidige Region/Area, ook als de speler stilstaat (verversen, nieuwe tab).
    this.sendSpatialMembership(connection, this.assignSpatialMembership(position, position), worldContext.worldId);
    connection.lastSeenAt = nowMs();
  }

  sendBootstrap(connection, worldContext, position) {
    if (!connection || !worldContext) return;
    const snapshot = this.buildBootstrapPayload(connection, worldContext, position);
    const payload = Object.assign({
      type: "mmo:bootstrap",
      ok: true
    }, snapshot);
    send(connection.ws, eventMessage("mmo:bootstrap", payload, this.stampServerPayload(worldContext.worldId, payload)));
  }

  broadcastPresence(userId, sessionId, connected) {
    const base = {
      ok: true,
      userId: userId,
      sessionId: sessionId,
      connected: connected === true,
      connectedSessionCount: this.countConnectedSessions(userId),
      activeSessionCount: this.authService.countActiveSessions(userId),
      type: "player:presence"
    };
    const payload = eventMessage("player:presence", base, this.stampServerPayload(this.worldCache?.worldId || null, base));
    this.broadcastToUser(userId, payload);
  }

  // FIX: één JSON.stringify per broadcast in plaats van één per verbinding.
  broadcastToUser(userId, payload) {
    const connectionIds = Array.from(this.connectionsByUserId.get(userId) || []);
    if (!connectionIds.length) return;
    const text = JSON.stringify(payload);
    for (const connectionId of connectionIds) {
      const connection = this.connectionsById.get(connectionId);
      if (!connection || connection.closed) continue;
      sendText(connection.ws, text);
    }
  }

  recordEvent(eventType, userId, playerId, sessionId) {
    try {
      this.db.prepare("INSERT INTO player_connection_events (id, user_id, player_id, session_id, event_type, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("event_" + crypto.randomUUID(), userId, playerId || null, sessionId || null, eventType, now());
    } catch {}
  }

  normalizeRateLimit(connection) {
    const current = nowMs();
    const elapsed = Math.max(0, current - connection.tokenRefillAt);
    const refill = (elapsed / 1000) * RATE_LIMIT_PER_SECOND;
    connection.tokens = Math.min(RATE_LIMIT_BURST, connection.tokens + refill);
    connection.tokenRefillAt = current;
    if (connection.tokens < 1) return false;
    connection.tokens -= 1;
    return true;
  }

  handleMessage(connection, rawData) {
    if (!connection || connection.closed) return;
    if (!this.normalizeRateLimit(connection)) {
      const current = nowMs();
      if (!connection.rateDropWindowAt || current - connection.rateDropWindowAt > RATE_LIMIT_DROP_WINDOW_MS) {
        connection.rateDropWindowAt = current;
        connection.rateDropped = 0;
      }
      connection.rateDropped += 1;
      if (connection.rateDropped <= RATE_LIMIT_PER_SECOND) {
        // Overslaan, behalve een stop of stoppunt: anders liep de server door terwijl de speler al stilstond.
        const skipped = safeJsonParse(typeof rawData === "string" ? rawData : Buffer.isBuffer(rawData) ? rawData.toString("utf8") : String(rawData || ""));
        const input = skipped?.type === "player:input_state" ? (skipped.payload?.input || null) : null;
        if (!input || (input.stop !== true && input.settle !== true)) return;
      } else {
        const payload = { code: "rate_limited", message: "Te veel WebSocket berichten per seconde." };
        send(connection.ws, eventMessage("error", payload, this.stampServerPayload(connection.worldId, payload)));
        this.recordEvent("ws_rate_limited", connection.user.id, connection.player.id, connection.session.id);
        closeSocket(connection.ws, 4408, "Rate limit");
        return;
      }
    }
    connection.lastSeenAt = nowMs();
    this.authService.touchSession(connection.session.id, false, 10000);
    const text = typeof rawData === "string" ? rawData : Buffer.isBuffer(rawData) ? rawData.toString("utf8") : String(rawData || "");
    const message = safeJsonParse(text);
    if (!message || typeof message.type !== "string") {
      const payload = { code: "invalid_message", message: "Ongeldig WebSocket bericht." };
      send(connection.ws, eventMessage("error", payload, this.stampServerPayload(connection.worldId, payload)));
      return;
    }
    if (message.type === "ping") {
      connection.lastPongAt = nowMs();
      const payload = {
        ok: true,
        serverTime: now(),
        type: "pong",
        clientSentAt: Number.isFinite(Number(message.clientSentAt)) ? num(message.clientSentAt, 0) : null,
        clientPingSeq: Number.isFinite(Number(message.clientPingSeq)) ? Math.floor(Number(message.clientPingSeq)) : null,
        ...this.serverHealthPayload()
      };
      send(connection.ws, eventMessage("pong", payload, this.stampServerPayload(connection.worldId, payload)));
      return;
    }
    if (message.type === "pong") {
      connection.lastPongAt = nowMs();
      return;
    }
    if (message.type === "player:request_state") {
      const worldContext = this.getPublishedWorldContext();
      const position = this.ensurePlayerPosition(connection.player, worldContext, connection);
      this.sendBootstrap(connection, worldContext, position);
      this.sendReady(connection, worldContext, position);
      this.sendWorldPresenceSnapshot(connection, position);
      this.sendInitialWorldSnapshot(connection, worldContext);
      try { this.partyRuntime.sendTo(connection.player.id); } catch (error) { console.error("[groep] versturen mislukt:", error.message); }
      try { this.chatRuntime.sendTo(connection.player.id); } catch (error) { console.error("[chat] versturen mislukt:", error.message); }
      try { this.friendsRuntime.sendTo(connection.player.id); this.friendsRuntime.presenceChanged(connection.player.id, true); } catch (error) { console.error("[vrienden] versturen mislukt:", error.message); }
      return;
    }
    if (message.type === "chat:send" || message.type === "chat:block" || message.type === "chat:mute" || message.type === "chat:report") {
      try { this.chatRuntime.handle(connection, message); } catch (error) { console.error("[chat] mislukt:", error.message); }
      return;
    }
    if (message.type === "friend:add" || message.type === "friend:accept" || message.type === "friend:remove") {
      try { this.friendsRuntime.handle(connection, message); } catch (error) { console.error("[vrienden] mislukt:", error.message); }
      return;
    }
    // U3b (Kevin 1-12): blokken (knop vasthouden) en rollen. De server beslist en vertelt het iedereen in de buurt.
    if (message.type === "player:block" || message.type === "player:roll") {
      try { this.handlePlayerMove(connection, message.payload || {}, message.type === "player:roll"); } catch (error) { console.error("[blok/rol] mislukt:", error.message); }
      return;
    }
    if (message.type === "npc:talk") {
      try { this.actorRuntime?.setNpcTalk(connection.player.id, message.payload.npcId, nowMs()); } catch (error) { console.error("[npc] praten mislukt:", error.message); }
      return;
    }
    if (message.type !== "player:move_intent" && message.type !== "player:position_intent" && message.type !== "player:input_state") {
      const payload = { code: "unknown_event", message: "Onbekend WebSocket event: " + message.type };
      send(connection.ws, eventMessage("error", payload, this.stampServerPayload(connection.worldId, payload)));
      return;
    }
    try {
      const inputPayload = message.payload || message;
      const updated = message.type === "player:input_state"
        ? this.applyInputState(connection, inputPayload, "ws")
        : this.applyPositionIntent(connection, inputPayload, "ws");
      if (updated && updated.ignored === true) {
        const payload = {
          ok: true,
          type: "player:input_ignored",
          reason: updated.ignoreReason || "stale_client_input_seq",
          clientSessionId: updated.client_session_id || inputPayload.clientSessionId || inputPayload.client_session_id || null,
          clientInputSeq: Number(updated.client_input_seq || inputPayload.inputSeq || inputPayload.clientInputSeq || 0) || 0,
          clientIntentId: inputPayload.clientIntentId || inputPayload.client_intent_id || null,
          controllerEpoch: Number(updated.controller_epoch) || 0,
          activeControllerSessionId: updated.active_controller_session_id || null,
          revision: Number(updated.revision) || 0,
          updatedAt: updated.updated_at || null,
          transport: updated.transport || (connection.ws && connection.ws.readyState === 1 ? "ws" : "http"),
          position: this.publicPositionForPlayer(updated, connection.session, connection.worldId)
        };
        send(connection.ws, eventMessage("player:input_ignored", payload, this.stampServerPayload(connection.worldId, payload)));
        // FIX: gethrottled loggen i.p.v. een DB INSERT per genegeerd bericht.
        if (EVENT_LOG_THROTTLE_MS === 0 || nowMs() - (connection.lastIgnoredEventLogAtMs || 0) >= EVENT_LOG_THROTTLE_MS) {
          connection.lastIgnoredEventLogAtMs = nowMs();
          this.recordEvent("player_input_ignored", connection.user.id, connection.player.id, connection.session.id);
        }
        return;
      }
      if (updated && updated.teleport === true) {
        this.recordEvent("player_teleport", connection.user.id, connection.player.id, connection.session.id);
      } else if (EVENT_LOG_THROTTLE_MS === 0 || nowMs() - (connection.lastInputEventLogAtMs || 0) >= EVENT_LOG_THROTTLE_MS) {
        // FIX: dit was een synchrone DB INSERT per input-bericht (tot 120/sec
        // per verbinding) en de grootste bron van oplopende serverlag.
        connection.lastInputEventLogAtMs = nowMs();
        this.recordEvent("player_input_state", connection.user.id, connection.player.id, connection.session.id);
      }
    } catch (error) {
      const payload = { code: "position_rejected", message: error.message || "Beweging geweigerd." };
      send(connection.ws, eventMessage("error", payload, this.stampServerPayload(connection.worldId, payload)));
    }
  }

  getPlayerSnapshotByConnection(connection) {
    const worldContext = this.getPublishedWorldContext();
    const profile = this.resolveConnectionProfile(connection, worldContext);
    const position = this.ensurePlayerPosition(profile, worldContext, connection);
    return {
      ok: true,
      userId: connection.user.id,
      sessionId: connection.session.id,
      playerId: connection.player.id,
      worldId: worldContext.worldId,
      activeSessionCount: this.authService.countActiveSessions(connection.user.id),
      connectedSessionCount: this.countConnectedSessions(connection.user.id),
      player: publicPlayer(profile, this.worldCache?.world || null),
      position: this.publicPositionForPlayer(position, connection.session, worldContext.worldId),
      spawn: spawnFromWorld(worldContext.world),
      type: "player:state"
    };
  }

  applyPositionIntent(connection, payload, transport = "ws") {
    const raw = payload && typeof payload === "object" ? payload : {};
    assertClientMovementIntent(raw);
    const inputPayload = {
      clientSessionId: raw.clientSessionId || raw.client_session_id || connection.session?.id || connection.id || null,
      inputSeq: raw.clientInputSeq || raw.inputSeq || raw.client_input_seq || 0,
      controllerEpoch: raw.controllerEpoch || raw.controller_epoch || 0,
      clientSentAt: raw.clientSentAt || raw.client_sent_at || null,
      clientIntentId: raw.clientIntentId || raw.client_intent_id || null,
      sourceDevice: raw.sourceDevice || raw.source_device || connection.sourceDevice || connection.session?.device_label || null,
      teleport: false,
      input: raw.input && typeof raw.input === "object" ? raw.input : {
        moveX: num(raw.moveX ?? raw.move_x ?? 0, 0),
        moveZ: num(raw.moveZ ?? raw.move_z ?? 0, 0),
        sprint: raw.sprint === true || raw.run === true,
        pointerTarget: normalizePointerTarget(raw.pointerTarget ?? raw.pointer_target ?? null),
        stop: raw.stop === true
      }
    };
    return this.applyInputState(connection, inputPayload, transport);
  }

  // F2-E2-T05: in de tick alleen markeren; wegschrijven gebeurt op een eigen timer (positionFlushTimer),
  // in een transactie per ronde. immediate (zonewissel, logout, spawn) schrijft direct, buiten de tick.
  schedulePersist(positionRow, connection, immediate = false) {
    const key = positionKey(positionRow.player_id, positionRow.world_id);
    if (!this.playerStateCache.has(key)) this.playerStateCache.set(key, positionRow);
    this.positionCheckpoint.markDirty(key);
    // Tijdens een lopende transactie niet direct schrijven (een rollback zou de positie stil weggooien);
    // de flushtimer pakt hem binnen POSITION_FLUSH_INTERVAL_MS op.
    if (immediate && this.db.isTransaction !== true) this.positionCheckpoint.flushKey(key);
  }

  writePositionRows(rows) {
    const statement = this.db.prepare(
      "INSERT INTO player_positions (player_id, world_id, current_zone_id, current_spawn_id, active_checkpoint_id, x, y, z, rotation_y, revision, last_update_source_session_id, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(player_id, world_id) DO UPDATE SET current_zone_id = excluded.current_zone_id, current_spawn_id = excluded.current_spawn_id, active_checkpoint_id = excluded.active_checkpoint_id, x = excluded.x, y = excluded.y, z = excluded.z, rotation_y = excluded.rotation_y, revision = excluded.revision, last_update_source_session_id = excluded.last_update_source_session_id, updated_at = excluded.updated_at"
    );
    const startedAt = performance.now();
    // Binnen een lopende transactie (bijv. een node03-actie) geen eigen BEGIN: schrijft dan mee met die commit.
    const ownTransaction = this.db.isTransaction !== true;
    if (ownTransaction) this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const current of rows) {
        statement.run(current.player_id, current.world_id, current.current_zone_id || null, current.current_spawn_id || null, current.active_checkpoint_id || null, current.x, current.y, current.z, current.rotation_y, current.revision, current.last_update_source_session_id, current.updated_at);
      }
      if (ownTransaction) this.db.exec("COMMIT");
    } catch (error) {
      if (ownTransaction) {
        try { this.db.exec("ROLLBACK"); } catch {}
      }
      throw error;
    }
    if (typeof this.onDbWrite === "function") this.onDbWrite("position_checkpoint", performance.now() - startedAt, rows.length);
  }

  startPositionFlushTimer() {
    if (this.positionFlushTimer) return;
    this.positionFlushTimer = setInterval(() => this.positionCheckpoint.flushDue(), POSITION_FLUSH_INTERVAL_MS);
    if (typeof this.positionFlushTimer.unref === "function") this.positionFlushTimer.unref();
  }

  flushPlayerPosition(playerId, worldId) {
    const key = positionKey(playerId, worldId);
    if (!this.playerStateCache.has(key)) return;
    this.positionCheckpoint.markDirty(key);
    this.positionCheckpoint.flushKey(key);
  }

  closeConnection(connection, code = 1000, reason = "closed") {
    if (!connection || connection.closed) return;
    connection.closed = true;
    this.aoiPendingByConnectionId.delete(connection.id);
    this.aoiVisibleByConnectionId.delete(connection.id);
    this.aoiStaticByConnectionId.delete(connection.id);
    this.aoiSentAtByKey.delete(connection.id);
    const ws = connection.ws;
    const userId = connection.user?.id || null;
    const sessionId = connection.session?.id || null;
    const playerId = connection.player?.id || null;
    const worldId = connection.worldId || null;
    const presenceRecord = playerId ? this.primaryPresenceByPlayerId.get(playerId) || null : null;
    if (playerId && worldId) {
      this.flushPlayerPosition(playerId, worldId);
    }
    if (worldId) {
      const worldSet = this.connectionsByWorldId.get(worldId);
      if (worldSet) {
        worldSet.delete(connection.id);
        if (worldSet.size === 0) this.connectionsByWorldId.delete(worldId);
      }
    }
    if (playerId) {
      const playerSet = this.connectionsByPlayerId.get(playerId);
      if (playerSet) {
        playerSet.delete(connection.id);
        if (playerSet.size === 0) this.connectionsByPlayerId.delete(playerId);
      }
    }
    if (sessionId) {
      const sessionSet = this.connectionsBySessionId.get(sessionId);
      if (sessionSet) {
        sessionSet.delete(connection.id);
        if (sessionSet.size === 0) this.connectionsBySessionId.delete(sessionId);
      }
    }
    if (userId) {
      const userSet = this.connectionsByUserId.get(userId);
      if (userSet) {
        userSet.delete(connection.id);
        if (userSet.size === 0) this.connectionsByUserId.delete(userId);
      }
    }
    const playerRemaining = playerId ? this.countConnectedPlayerSessions(playerId) : 0;
    if (playerId && worldId) {
      const currentState = this.playerStateCache.get(positionKey(playerId, worldId)) || null;
      const shouldStopMovement = Boolean(currentState && (playerRemaining === 0 || currentState.active_controller_session_id === sessionId));
      if (shouldStopMovement) {
        currentState.active_controller_session_id = null;
        currentState.moving = false;
        currentState.animation_state = "idle";
        currentState.velocity_x = 0;
        currentState.velocity_z = 0;
        currentState.updated_at = now();
        currentState.updated_at_ms = nowMs();
        this.playerStateCache.set(positionKey(playerId, worldId), currentState);
        this.updatePrimaryPresenceFromState(currentState, connection);
        this.markPlayerDirty(worldId, playerId);
        this.latestInputByPlayerId.set(playerId, {
          playerId: playerId,
          worldId: worldId,
          clientSessionId: sessionId || null,
          inputSeq: Number(currentState.last_processed_input_seq || 0) || 0,
          controllerEpoch: Number(currentState.controller_epoch || 0) || 0,
          input: {
            moveX: 0,
            moveZ: 0,
            sprint: false,
            pointerTarget: null,
            stop: true
          },
          clientSentAt: null,
          sourceDevice: null,
          receivedAtMs: nowMs(),
          activeControllerSessionId: null,
          teleport: false
        });
      }
      if (playerRemaining === 0) {
        this.discardQueuedRemoteBroadcast(playerId);
        // Werkbank Fase 10: vrienden zien meteen dat je offline bent.
        try { this.friendsRuntime?.presenceChanged(playerId, false); } catch (error) { console.error("[vrienden] offline mislukt:", error.message); }
        const immediateDeparture = code === 4001 || code === 4002 || reason === "logout" || reason === "idle_timeout" || PLAYER_DISCONNECT_GRACE_MS === 0;
        if (immediateDeparture) {
          this.finalizePendingPlayerDisconnect({
            playerId,
            worldId,
            profile: connection.player,
            userId: userId || connection.session?.user_id || "",
            sessionId,
            presenceRecord,
            code,
            reason,
            timer: null
          });
        } else {
          this.schedulePendingPlayerDisconnect(connection, presenceRecord, code, reason);
        }
      } else if (presenceRecord) {
        this.primaryPresenceByPlayerId.set(playerId, Object.assign({}, presenceRecord, {
          connectedSessionCount: playerRemaining
        }));
      }
    }
    if (userId && sessionId) {
      const connectedSessions = this.connectedSessionIdsByUserId.get(userId);
      if (connectedSessions) {
        let hasSession = false;
        const sessionConnections = this.connectionsBySessionId.get(sessionId);
        if (sessionConnections && sessionConnections.size > 0) hasSession = true;
        if (!hasSession) {
          connectedSessions.delete(sessionId);
          if (connectedSessions.size === 0) this.connectedSessionIdsByUserId.delete(userId);
          this.broadcastPresence(userId, sessionId, false);
        }
      }
    }
    this.connectionsById.delete(connection.id);
    this.recordEvent("ws_disconnected", userId || connection.session?.user_id || "", playerId, sessionId);
    try {
      if (ws && ws.readyState === 1) ws.close(code, reason);
    } catch {}
  }

  tickHeartbeats() {
    const current = nowMs();
    for (const connection of this.connectionsById.values()) {
      if (connection.closed) continue;
      if (current - connection.lastPongAt > HEARTBEAT_TIMEOUT_MS) {
        const payload = { code: "heartbeat_timeout", message: "WebSocket heartbeat verlopen." };
        send(connection.ws, eventMessage("error", payload, this.stampServerPayload(connection.worldId, payload)));
        this.recordEvent("ws_heartbeat_timeout", connection.user.id, connection.player.id, connection.session.id);
        closeSocket(connection.ws, 4000, "Heartbeat timeout");
        this.closeConnection(connection, 4000, "heartbeat_timeout");
        continue;
      }
      // Marge: deze timer loopt zelf elke HEARTBEAT_INTERVAL_MS; een timer die 1 ms "te vroeg" lijkt
      // (klokcorrectie) sloeg anders een ping over, waarna de verbinding na 30 s werd gesloten.
      if (current - connection.lastPingAt >= HEARTBEAT_INTERVAL_MS - 1000) {
        connection.lastPingAt = current;
        // Een WebSocket control-ping wordt door de browser/netwerklaag beantwoord, ook wanneer JavaScript
        // in een achtergrondtab sterk wordt afgeremd. De JSON-ping blijft bestaan voor clientdiagnostiek.
        try {
          if (typeof connection.ws?.ping === "function") connection.ws.ping();
        } catch {
          this.closeConnection(connection, 4000, "heartbeat_send_failed");
          continue;
        }
        const payload = { ok: true, serverTime: now(), type: "ping" };
        send(connection.ws, eventMessage("ping", payload, this.stampServerPayload(connection.worldId, payload)));
      }
    }
  }

  handleUpgrade(req, socket, head) {
    let sessionContext = null;
    try {
      sessionContext = this.getSessionContextFromRequest(req);
    } catch (error) {
      const message = "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n" + error.message;
      try {
        socket.write(message);
      } catch {}
      try {
        socket.destroy();
      } catch {}
      return;
    }
    req.gkSessionContext = sessionContext;
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      ws._gkSessionContext = sessionContext;
      this.wss.emit("connection", ws, req);
    });
  }

  // F2-E2-T01: eenmalig join-ticket (5 s) voor /ws/game.
  issueJoinTicket(req) {
    const sessionContext = this.getSessionContextFromRequest(req);
    const issued = this.joinTickets.issue(sessionContext.session.id);
    return { ok: true, protocol: PROTOCOL_NAME, version: PROTOCOL_V1, ticket: issued.ticket, expiresAt: issued.expiresAt };
  }

  // F2-E2-T01: upgrade voor /ws/game. Cookie (sessie) en Origin zijn al vereist; daarna moet binnen 5 s een
  // AUTH-bericht met een geldig, eenmalig ticket van dezelfde sessie komen. Pas dan wordt de speler gejoind.
  handleUpgradeV1(wssV1, req, socket, head) {
    let sessionContext = null;
    try {
      sessionContext = this.getSessionContextFromRequest(req);
    } catch (error) {
      try { socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n" + error.message); } catch {}
      try { socket.destroy(); } catch {}
      return;
    }
    wssV1.handleUpgrade(req, socket, head, (ws) => {
      if (ws.protocol !== PROTOCOL_NAME) {
        closeSocket(ws, CLOSE_CODES.UNSUPPORTED_VERSION, "unsupported_version");
        return;
      }
      const timer = setTimeout(() => closeSocket(ws, CLOSE_CODES.AUTH_TIMEOUT, "auth_timeout"), AUTH_TIMEOUT_MS);
      if (typeof timer.unref === "function") timer.unref();
      ws.once("message", (data) => {
        clearTimeout(timer);
        const checked = validateClientMessage(data);
        if (!checked.ok) {
          closeSocket(ws, checked.code, checked.reason);
          return;
        }
        if (checked.message.type !== "auth" || !this.joinTickets.consume(checked.message.ticket, sessionContext.session.id)) {
          closeSocket(ws, CLOSE_CODES.UNAUTHORIZED, "invalid_ticket");
          return;
        }
        try {
          // Sessie opnieuw controleren: kan net zijn uitgelogd.
          this.getSessionContextFromRequest(req);
        } catch {
          closeSocket(ws, CLOSE_CODES.UNAUTHORIZED, "session_expired");
          return;
        }
        ws._gkSessionContext = sessionContext;
        ws._gkProtocol = PROTOCOL_NAME;
        send(ws, { type: "auth_ok", protocol: PROTOCOL_NAME, version: PROTOCOL_V1 });
        this.attachConnection(ws, req);
      });
    });
  }

  getCurrentSessionState(req) {
    return this.getPlayerSnapshot(req, { createdProfile: false });
  }

  getPlayerSummary(req) {
    const snapshot = this.getPlayerSnapshot(req, { createdProfile: false });
    return {
      ok: true,
      user: snapshot.user,
      session: snapshot.session,
      player: snapshot.player,
      position: snapshot.position,
      activeSessionCount: snapshot.activeSessionCount,
      connectedSessionCount: snapshot.connectedSessionCount
    };
  }

  getAuthMeSnapshot(req) {
    const sessionContext = this.getSessionContextFromRequest(req);
    this.authService.touchSession(sessionContext.session.id, false);
    let profile = this.activeProfileForUser(sessionContext.user.id);
    let position = null;
    let worldId = null;
    let spawn = null;
    let gameWorld = null;
    try {
      const worldContext = this.getPublishedWorldContext();
      worldId = worldContext.worldId;
      spawn = spawnFromWorld(worldContext.world);
      gameWorld = worldContext.world;
      if (profile) {
        position = this.db.prepare("SELECT * FROM player_positions WHERE player_id = ? AND world_id = ? LIMIT 1")
          .get(profile.id, worldId);
        if (!position && profile.current_world_id && profile.current_world_id !== worldId) {
          position = this.db.prepare("SELECT * FROM player_positions WHERE player_id = ? AND world_id = ? LIMIT 1")
            .get(profile.id, profile.current_world_id);
        }
      }
    } catch {
      // No published world yet. me should still work and just omit player state.
    }
    return {
      ok: true,
      csrfToken: this.authService.csrfTokenForSessionId(sessionContext.session.id),
      user: this.authService.publicUser(sessionContext.user),
      session: publicSession(sessionContext.session),
      activeSessionCount: this.authService.countActiveSessions(sessionContext.user.id),
      connectedSessionCount: this.countConnectedSessions(sessionContext.user.id),
      player: publicPlayer(profile, this.worldCache?.world || null),
      position: position ? this.publicPositionForPlayer(position, sessionContext.session, worldId || profile?.current_world_id || "main_world") : null,
      spawn: spawn,
      gameWorld: gameWorld,
      worldId: worldId || profile?.current_world_id || null
    };
  }
}
