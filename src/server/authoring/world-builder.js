// Fundament zonder nodes (doelbeeld): de spelwereld wordt gebouwd uit één build (de kaarten) en de vaste
// systemen in deze code. Er is geen node-graph en geen oude gepubliceerde wereld als onderlaag.
//
//   build (server.json) ──► baseRuntimeWorld()  : wereld, grond, startplek, speler, camera, licht, catalogus
//                       └─► buildRuntimeWorld() : + items, pickups, vlakken, obstakels uit dezelfde build
//
// De uitkomst heeft precies het formaat dat de game (world-runtime.js) en de spelserver (mmo/node03) al lezen.
import { moveRulesOf } from "../runtime/player-moves.js";
import { CANONICAL_KINDS } from "../../shared/authoring/kinds.js";
import { transformModelCollision } from "../model-collision.js";
import { applyCanonicalBuild, EDITOR_DOC_PREFIX } from "./runtime-overlay.js";
import { sha256, stableStringify } from "./stable-json.js";
import { OBJECTIVE_KINDS } from "../../../apps/web/public/shared/quest-graph.js";
import { settingsValues } from "./game-compiler.js";
import { xpTotals } from "../../../apps/web/public/shared/level-math.js";
import { assetNameIndex, bodyModelsFor } from "../../../apps/web/public/shared/character-look.js";
import { partyValues } from "../../shared/authoring/kinds/party.js";
import { balanceValues, equipmentSlotsFrom, respawnPoliciesFrom } from "../../shared/authoring/kinds/balance.js";
import { economyValues } from "../../shared/authoring/kinds/economy.js";
import { tradeValues } from "../../shared/authoring/kinds/trade.js";
import { chatValues } from "../../shared/authoring/kinds/chat.js";
import { areaBoundsMm, areaContains, areaOutlineMeters } from "../../../apps/web/public/shared/spatial.js";
import { DOORWAY_NEAR_M, outsidePointsByArea } from "../runtime/doorway-runtime.js";
import { heightfieldForWorld } from "../../../apps/web/public/shared/movement-kernel.js";
import { normalizeTerrainWater, terrainHeightAt, terrainSlopeDegAt, terrainUnderWater, TERRAIN_CHUNK_METERS } from "../../../apps/web/public/shared/terrain.js";

export const WORLD_FORMAT_VERSION = "gk-game-project-v3";
export const WORLD_ID = "world.main";
export const WORLD_ZONE_ID = "zone.world";
export const WORLD_SPAWN_ID = "spawn.world.start";
export const WORLD_SOURCE = "authoring-build";

// Fase 7: de keuzes voor pickup "Terugkomen" en item "Uitrusting" komen uit Instellingen (Terugkomtijden en
// Uitrustingsvakken). Zonder kaart gelden de standaarden uit het schema. De ID's zijn vast.
const respawnPolicyRows = (body) => respawnPoliciesFrom(body).map((policy) => ({ id: policy.id, displayName: policy.displayName,
  minDelayMs: policy.seconds * 1000, maxDelayMs: policy.seconds * 1000 }));
export const RESPAWN_POLICIES = Object.freeze(respawnPolicyRows(null));
export const EQUIPMENT_SLOTS = Object.freeze(equipmentSlotsFrom(null));

// Lege catalogusdelen die de spelserver verwacht (worden per ombouwstap gevuld vanuit kaarten).
const CATALOG_SECTIONS = ["definitions", "tags", "values", "textTemplates", "localization", "items", "itemModifiers", "resources",
  "currencies", "equipmentSlots", "stats", "statBlocks", "statCurves", "abilities", "abilityRanks", "statusEffects", "damageTypes",
  "combatProfiles", "enemies", "npcs", "variants", "aiProfiles", "pathBehaviors", "animationSets", "lootTables", "recipes",
  "vendorCatalogs", "factions", "reputationTracks", "musicTracks", "musicPlaylists", "audioEvents", "vfx", "difficultyProfiles",
  "respawnPolicies", "playableCharacters"];

const SHADOW_BASE = { preset: "middel_schaduw", enabled: true, cameraNear: 1, bias: -0.0003, normalBias: 0.04, type: "pcf_soft",
  updateMode: "stable_snapped", snapWorldUnits: 10, staticPropsReceive: true, scatterCast: true, scatterReceive: true,
  groundReceives: true, terrainReceives: true };
const PERFORMANCE = {
  editor: { preset: "middel_schaduw", pixelRatioCap: 2, antialias: true, fogEnabled: false, maxFps: 60, debugHelpersVisible: true,
    debugWarningsVisible: true, debugChunkOverlayVisible: false, chunkGridVisible: true, chunkLabelsVisible: false, streamingDebugVisible: false,
    shadow: Object.assign({}, SHADOW_BASE, { mapSize: 1024, cameraSize: 100, cameraFar: 450, focusMode: "editor_world_center_or_selected",
      staticPropsCast: true, shadowResidentMarginChunks: 1 }) },
  game: { preset: "middel_schaduw", pixelRatioMin: 0.5, pixelRatioCap: 1, antialias: false, fogEnabled: true, maxFps: 60, debugHelpersVisible: false,
    debugWarningsVisible: false, debugChunkOverlayVisible: false, chunkGridVisible: false, chunkLabelsVisible: false, streamingDebugVisible: false,
    shadow: Object.assign({}, SHADOW_BASE, { mapSize: 512, cameraSize: 70, cameraFar: 300, focusMode: "player_or_spawn",
      staticPropsCast: false, shadowResidentMarginChunks: 0 }) },
  compatibility: { usedLegacyWorldSettingsPerformanceFields: false, legacyShadowFieldsMigrated: false }
};
const CHUNK_GRID = { id: "chunk_grid.main", chunkWidth: 14, chunkDepth: 14, tileSize: 1, maxLoadedChunks: 81, edgeMode: "clip_to_zone_bounds" };
const CHUNK_COMMON = { enabled: true, chunkGridId: CHUNK_GRID.id, chunkWidth: 14, chunkDepth: 14, tileSize: 1, preloadMarginChunks: 1, maxLoadedChunks: 81,
  residentEntityBudget: 200, residentObjectBudget: 300, residentScatterInstanceBudget: 500, residentChunkBuildBudgetPerFrame: 2, groundChunkingEnabled: true };
const CHUNK_LOADING = {
  editor: Object.assign({ id: "chunks.editor", type: "editor", chunkProfileId: "editor_chunks" }, CHUNK_COMMON, { unloadMarginChunks: 2, debugOverlay: true,
    pathWaterSurfaceChunkingEnabled: false, terrainVisualChunkingEnabled: false, editorViewRadiusChunks: 2, keepSelectedChunkLoaded: true,
    showChunkGrid: true, showChunkLabels: false }),
  game: Object.assign({ id: "chunks.game", type: "game", chunkProfileId: "game_chunks" }, CHUNK_COMMON, { unloadMarginChunks: 1, debugOverlay: false,
    pathWaterSurfaceChunkingEnabled: true, terrainVisualChunkingEnabled: true, cameraOnly: true, gameViewRadiusChunks: 3, cameraOffsetZChunks: -1,
    fixedCameraPaddingTiles: 0, strictUnloadOutsideCamera: true, loadBudgetPerFrame: 2 })
};
const EMPTY_LIST = () => ({ byId: {}, all: [] });

// Kevin 16-11: de zon uit Instellingen > Wereld (richting en hoogte in graden). Alleen de richting telt voor de schaduw.
export function sunPositionOf(settings) {
  const angle = (Number(settings?.sunAngle ?? 56) * Math.PI) / 180;
  const height = (Math.max(10, Math.min(89, Number(settings?.sunHeight ?? 54))) * Math.PI) / 180;
  const round = (value) => Math.round(value * 100) / 100;
  return { x: round(Math.sin(angle) * Math.cos(height) * 24), y: round(Math.sin(height) * 24), z: round(Math.cos(angle) * Math.cos(height) * 24) };
}

// Kevin 20-11: de lucht uit Instellingen > Wereld > Lucht en wolken (koepel-shader in shared/sky-render.js).
// Procenten gaan als 0-1 mee; met de lucht uit blijft alleen de egale Kleur van de lucht over.
export function skyConfigOf(settings) {
  if (settings?.skyOn === false) return { enabled: false };
  const n = (key, def) => (Number.isFinite(Number(settings?.[key])) ? Number(settings[key]) : def);
  const pct = (key, def) => Math.max(0, Math.min(1, n(key, def) / 100));
  return {
    enabled: true, topColor: settings.skyColor, horizonColor: settings.skyHorizonColor,
    nightTopColor: settings.nightSkyColor, nightHorizonColor: settings.nightHorizonColor,
    sunColor: settings.sunColor, sunSize: n("sunSize", 4), sunGlow: pct("sunGlow", 50),
    cloudColor: settings.cloudColor, cloudCoverage: pct("cloudCoverage", 45), cloudSoftness: pct("cloudSoftness", 35),
    cloudSize: n("cloudSize", 100) / 100, cloudRim: pct("cloudRim", 60), windSpeed: n("windSpeed", 1), windAngle: n("windAngle", 45)
  };
}

// Kevin 16-11: de schaduw van de game uit Instellingen (aan/uit, modellen ook, scherpte, hoe ver). De editor houdt zijn eigen beeld.
const SHADOW_MAP_SIZES = { low: 512, medium: 1024, high: 2048 };
export function gameShadowOf(settings) {
  const game = clone(PERFORMANCE.game);
  // Kevin 2-12: 0 = geen schaduw (net als het vinkje uit).
  const wanted = Number(settings?.shadowDistance);
  const off = settings?.shadowsOn === false || wanted === 0;
  const size = Math.max(5, Math.min(200, Number.isFinite(wanted) && wanted > 0 ? wanted : 70));
  Object.assign(game.shadow, { enabled: !off, staticPropsCast: settings?.modelShadows !== false,
    mapSize: SHADOW_MAP_SIZES[settings?.shadowSharpness] || 512, cameraSize: size, cameraFar: Math.max(300, size * 4) });
  if (off) { game.preset = "geen_schaduw"; game.shadow.preset = "geen_schaduw"; }
  return { game };
}

const clone = (value) => JSON.parse(JSON.stringify(value));

// De waarden van de kaart "Wereld", aangevuld met de standaard uit het schema (zonder kaart: alleen standaard).
export function worldSettingsValues(body = null) {
  const values = {};
  for (const [key, field] of Object.entries(CANONICAL_KINDS.world_settings.fields)) {
    const value = body ? body[key] : undefined;
    values[key] = value === undefined || value === null || value === "" ? field.default : value;
  }
  return values;
}

// Wereld tekenen (ronde 1): de kaart "Terrein" met standaardwaarden.
export function terrainSettingsValues(body = null) {
  const values = {};
  for (const [key, field] of Object.entries(CANONICAL_KINDS.terrain_settings.fields)) {
    const value = body ? body[key] : undefined;
    values[key] = value === undefined || value === null || value === "" ? field.default : value;
  }
  return values;
}

// Ronde 2: verf en rots. textures = { doc-sleutel: { assetId, size, url } }; de url komt uit de assetlijst.
function terrainPaintConfig(data, values) {
  const textures = {};
  for (const texture of Array.isArray(data?.terrainTextures) ? data.terrainTextures : []) {
    const color = /^#[0-9a-fA-F]{6}$/.test(String(texture?.color || "")) ? texture.color : null;
    if (!texture || texture.archived || (!texture.textureAssetId && !color)) continue;
    const docKey = texture.docKey || "terrain_texture:" + texture.textureId;
    textures[docKey] = { assetId: texture.textureAssetId || null, color, size: Number(texture.tileSize) || 4, url: null, name: texture.displayName || "" };
  }
  const paint = values.paint && typeof values.paint === "object" && !Array.isArray(values.paint) ? values.paint : {};
  const rock = values.rockTextureRef && textures[values.rockTextureRef] ? { texture: values.rockTextureRef, slopeDeg: Number(values.rockSlopeDeg) } : null;
  return { chunks: JSON.parse(JSON.stringify(paint)), textures, rock };
}

function terrainHeightfieldConfig(data) {
  const values = terrainSettingsValues(data?.terrain || null);
  const chunks = values.chunks && typeof values.chunks === "object" && !Array.isArray(values.chunks) ? values.chunks : {};
  return { chunkSize: TERRAIN_CHUNK_METERS, baseUrl: "/assets/terrain/", chunks: Object.assign({}, chunks),
    maxSlopeDeg: Number(values.maxSlopeDeg), triBudget: Number(values.triBudget), chunkTriBudget: Number(values.chunkTriBudget),
    scatterSlopeDeg: Number(values.scatterSlopeDeg), paint: terrainPaintConfig(data, values) };
}

// Ronde 3: watervlakken uit de kaarten "Water" (los, plat vlak met één hoogte).
function terrainWaterList(data) {
  return (Array.isArray(data?.terrainWater) ? data.terrainWater : [])
    .map((doc) => normalizeTerrainWater(Object.assign({}, doc, { id: doc?.waterId })))
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id));
}

// Ronde 3: begroeiing (bomen, stenen, gras) niet op te steile hellingen en niet onder water. Kopie, niets aangepast.
export function dropScatterOffTerrain(world, heightfield) {
  const waters = world?.terrain?.water || [];
  const maxSlope = Number(world?.terrain?.heightfield?.scatterSlopeDeg);
  const hasHeights = Boolean(heightfield && heightfield.chunks && heightfield.chunks.size);
  if (!waters.length && !hasHeights) return world;
  const entities = world.entities || [];
  const kept = entities.filter((entity) => {
    if (entity?.type !== "scatter") return true;
    const position = entity.transform?.position || {};
    const x = Number(position.x) || 0;
    const z = Number(position.z) || 0;
    if (waters.length && terrainUnderWater(heightfield, waters, x, z)) return false;
    return !(hasHeights && Number.isFinite(maxSlope) && terrainSlopeDegAt(heightfield, x, z) > maxSlope);
  });
  return kept.length === entities.length ? world : Object.assign({}, world, { entities: kept });
}

// Alles wat in de kaarten op de grond staat (y = hoogte boven de grond) komt op de hoogte van het terrein.
// Kopieën, niets wordt aangepast: de builddata blijft zoals hij is.
export function liftWorldOntoTerrain(world, heightfield) {
  if (!heightfield || !heightfield.chunks || heightfield.chunks.size === 0) return world;
  const groundY = Number(world?.ground?.y) || 0;
  const lift = (x, z) => terrainHeightAt(heightfield, Number(x) || 0, Number(z) || 0);
  const liftPoint = (point) => (point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.z))
    ? Object.assign({}, point, { y: (Number(point.y) || 0) + lift(point.x, point.z) }) : point);
  const liftEntity = (entity) => {
    const position = entity?.transform?.position;
    if (!position) return entity;
    return Object.assign({}, entity, { transform: Object.assign({}, entity.transform, { position: liftPoint(position) }) });
  };
  const liftTarget = (target) => {
    const next = liftPoint(target);
    if (next && next.linkedEntity) next.linkedEntity = liftPoint(next.linkedEntity);
    return next;
  };
  const liftController = (controller) => Object.assign({}, controller, {
    spawnSets: (controller?.spawnSets || []).map((set) => Object.assign({}, set, { spawns: (set.spawns || []).map(liftPoint) }))
  });
  const memo = new Map();
  const liftPackage = (pkg) => {
    if (!pkg || typeof pkg !== "object") return pkg;
    if (memo.has(pkg)) return memo.get(pkg);
    const next = Object.assign({}, pkg);
    if (Array.isArray(pkg.spawns)) next.spawns = pkg.spawns.map(liftPoint);
    if (Array.isArray(pkg.entities)) next.entities = pkg.entities.map(liftPoint);
    if (Array.isArray(pkg.questTargets)) next.questTargets = pkg.questTargets.map(liftTarget);
    if (Array.isArray(pkg.spawnControllers)) next.spawnControllers = pkg.spawnControllers.map(liftController);
    memo.set(pkg, next);
    return next;
  };
  const liftZones = (zones) => (zones ? Object.assign({}, zones, {
    packages: (zones.packages || []).map(liftPackage),
    byId: Object.fromEntries(Object.entries(zones.byId || {}).map(([id, pkg]) => [id, liftPackage(pkg)]))
  }) : zones);
  const zones = liftZones(world.zones);
  const projectZones = world.gameProject?.zones === world.zones ? zones : liftZones(world.gameProject?.zones);
  const spawn = world.spawn ? Object.assign({}, world.spawn, { y: groundY + lift(world.spawn.x, world.spawn.z) }) : world.spawn;
  return Object.assign({}, world, {
    entities: (world.entities || []).map(liftEntity),
    interactables: (world.interactables || []).map(liftPoint),
    portals: Array.isArray(world.portals) ? world.portals.map(liftPoint) : world.portals,
    doorways: Array.isArray(world.doorways) ? world.doorways.map((door) => Object.assign({}, door, { a: liftPoint(door.a), b: liftPoint(door.b) })) : world.doorways,
    // Kevin 23-11: muren staan op het terrein (elk punt op de hoogte van de grond daar).
    walls: Array.isArray(world.walls) ? world.walls.map((wall) => Object.assign({}, wall, { points: (wall.points || []).map(liftPoint) })) : world.walls,
    // Kevin 23-11: de vloer van een binnenruimte ligt plat op de hoogte van de grond in het midden.
    indoorFloors: Array.isArray(world.indoorFloors) ? world.indoorFloors.map(liftPoint) : world.indoorFloors,
    spawn,
    zones,
    zonePackage: liftPackage(world.zonePackage),
    gameProject: world.gameProject ? Object.assign({}, world.gameProject, { zones: projectZones }) : world.gameProject
  });
}

function catalogs(game = null) {
  const result = Object.fromEntries(CATALOG_SECTIONS.map((section) => [section, {}]));
  for (const policy of respawnPolicyRows(game?.respawn || null)) {
    result.respawnPolicies[policy.id] = Object.assign({ respawnPolicyId: policy.id, internalLabel: "", description: "", definitionVersion: 1, tags: [], enabled: true, jitterMode: "uniform",
      maxAliveDefault: 1, corpseDurationMs: 15000, despawnDistance: 120, resetEncounterOnWipe: true, oneTimeSpawn: false, persistentDefeatFlagRef: null }, policy);
  }
  equipmentSlotsFrom(game?.equipment || null).forEach((slot, index) => {
    result.equipmentSlots[slot.id] = Object.assign({ slotId: slot.id, internalLabel: "", description: "", definitionVersion: 1, tags: [], enabled: true,
      allowedItemTags: { all: [], any: [], none: [] }, maxItems: 1, conflictingSlotRefs: [], uiOrder: index }, slot);
  });
  return result;
}

function campaigns() {
  return { schemaVersion: "gk-quest-v1", registryId: "campaign_registry.main", packages: [], packageCount: 0,
    campaigns: EMPTY_LIST(), chapters: EMPTY_LIST(), quests: EMPTY_LIST(), dialogues: EMPTY_LIST(), markerRules: EMPTY_LIST(), rewards: EMPTY_LIST(),
    questCount: 0, dialogueCount: 0, errors: [], warnings: [] };
}

// Camera-keuze (Kevin 19-11): de camera uit de kaart Project (top-down of third-person, met alle instellingen).
// Oude projecten: camera-afstand en -hoek komen nog van de kaart Wereld (data.legacyCamera) tot Project ze heeft.
export function cameraConfigOf(data = {}) {
  const raw = Object.assign({}, data?.legacyCamera || {}, data?.project || {});
  const values = settingsValues("project_settings", raw);
  const n = (key) => Number(values[key]);
  const has = (key) => raw[key] !== undefined && raw[key] !== null && raw[key] !== "";
  const distance = n("cameraDistance");
  // Zonder eigen zoomgrenzen blijven de oude grenzen gelden (10 m, of tot twee keer de startafstand).
  const minDistance = has("cameraMinDistance") ? Math.min(n("cameraMinDistance"), distance) : Math.min(10, distance);
  const maxDistance = has("cameraMaxDistance") ? Math.max(n("cameraMaxDistance"), distance) : Math.max(48, distance * 2);
  const camera = { id: "main_camera", cameraId: "main_camera", pitch: n("cameraPitch"), yaw: 0, startDistance: distance,
    distance, minDistance, maxDistance, fov: n("cameraFov"), targetHeightOffset: 1.6, follow: true, rotateSpeed: 90 };
  const tpDistance = n("cameraTpDistance");
  const maxPitch = n("cameraTpMaxPitch");
  const minPitch = Math.min(n("cameraTpMinPitch"), maxPitch - 1);
  const thirdPerson = {
    distance: tpDistance, minDistance: Math.min(n("cameraTpMinDistance"), tpDistance), maxDistance: Math.max(n("cameraTpMaxDistance"), tpDistance),
    height: n("cameraTpHeight"), shoulder: n("cameraTpShoulder"), pitch: Math.max(minPitch, Math.min(maxPitch, n("cameraTpPitch"))), minPitch, maxPitch,
    fov: n("cameraTpFov"), mouseSpeed: n("cameraTpMouseSpeed") / 100, invertY: values.cameraTpInvertY === true,
    follow: values.cameraTpFollow !== false, followDelayMs: Math.round(n("cameraTpFollowDelay") * 1000), followSpeed: n("cameraTpFollowSpeed"),
    collision: values.cameraTpCollision !== false, clickToMove: values.cameraTpClickToMove !== false,
    viewDistance: n("cameraTpViewDistance"), fog: values.cameraTpFog !== false, objectDistance: n("cameraTpObjectDistance"),
    // Kevin 9-12: Downloaden tot (0 = vanzelf: Objecten laden tot + 20 m).
    downloadDistance: Math.max(0, n("cameraTpDownloadDistance") || 0)
  };
  const touch = { side: values.cameraTouchStickSide === "right" ? "right" : "left", size: n("cameraTouchStickSize"), x: n("cameraTouchStickX"), y: n("cameraTouchStickY"),
    turnSpeed: n("cameraTouchTurnSpeed") / 100, runAtEdge: values.cameraTouchRunAtEdge !== false };
  return { camera, mode: values.cameraMode === "third_person" ? "third-person" : "top-down", playerChoice: values.cameraPlayerChoice === true,
    topDownRotate: values.cameraTopDownRotate === true, thirdPerson, touch, fullPlayers: Math.max(0, Math.round(n("cameraFullPlayers") || 0)),
    vision: values.cameraTopDownVision !== false, visionDark: Math.max(0, Math.min(1, n("cameraTopDownVisionDark") / 100)) };
}

// De basis van de wereld uit de build. data = server.json van de build (of {} als er nog geen build is).
export function baseRuntimeWorld(data = {}, options = {}) {
  const settings = worldSettingsValues(data?.worldSettings || null);
  const gameName = data?.project?.gameName || "GK";
  const size = Number(settings.groundSize);
  const half = size / 2;
  const skyConfig = skyConfigOf(settings);
  // Achtergrond en mist: met de lucht aan de horizon (dan loopt de wereld in de lucht over), anders de egale lucht.
  const sky = skyConfig.enabled ? settings.skyHorizonColor : settings.skyColor;
  const nightSky = skyConfig.enabled ? settings.nightHorizonColor : settings.nightSkyColor;
  const cameraConfig = cameraConfigOf(data);

  const ground = {
    id: "world_ground", width: size, depth: size, y: 0, materialColor: settings.groundColor, textureAssetId: settings.groundTextureAssetId || null,
    textureRepeat: 8, textureWorldSizeX: Number(settings.groundTextureSize), textureWorldSizeZ: Number(settings.groundTextureSize), edgeFadeWidth: 0,
    textureRepeatMode: "world", boundsMode: "centerSize", minX: -half, maxX: half, minZ: -half, maxZ: half
  };
  const spawnPoint = { nodeType: "spawn_point", spawnId: WORLD_SPAWN_ID, role: "zone_default", zoneRef: WORLD_ZONE_ID, label: "Startplek",
    x: Number(settings.startX), y: 0, z: Number(settings.startZ), facing: Number(settings.startFacing), safeRadius: 1.25,
    snapToGround: true, validateCollision: true, activationConditionRef: null, priority: 0 };
  const camera = cameraConfig.camera;
  const bounds = { originX: -half, originY: 0, originZ: -half, width: size, depth: size, minX: -half, minZ: -half, maxX: half, maxZ: half, minY: -100, maxY: 500 };
  const zonePackage = {
    id: WORLD_ZONE_ID + ".package", zoneId: WORLD_ZONE_ID, packageVersion: 1, includeEditorOnlyData: false,
    zone: { id: WORLD_ZONE_ID, zoneId: WORLD_ZONE_ID, displayName: gameName, zoneType: "outdoor_normal", originX: -half, originY: 0, originZ: -half,
      width: size, depth: size, minY: -100, maxY: 500, recommendedLevelMin: 1, recommendedLevelMax: 60, biomeTags: [], zoneTags: [],
      allowFastTravel: true, allowRespawn: true, activeByDefault: true, bounds },
    environment: { id: "environment.world", environmentId: "environment.world", backgroundColor: sky, fogColor: sky, fogDensity: 0, smoothShading: true,
      timeOfDayOffset: 0, weatherProfileRef: null, musicPlaylistRef: null, ambienceRef: null, cameraOverrideRef: null, shadowPresetOverride: "inherit" },
    rules: null,
    ground: Object.assign({ groundId: ground.id }, ground, { textureRepeatMode: undefined }),
    terrain: [], collision: [], player: null, areas: [], entities: [], entityComponents: [],
    spawns: [spawnPoint],
    checkpoints: [], links: [], discoveries: [], questTargets: [], markers: [], minimaps: [], audioAssignments: [], paths: [],
    encounterAreas: [], spawnControllers: [], encounters: []
  };
  const zones = { id: "zone_registry.main", packages: [zonePackage], byId: { [WORLD_ZONE_ID]: zonePackage }, zoneCount: 1 };
  const project = { id: "gk.project", gameName, defaultLanguage: "nl", contentVersion: "0.1.0", startZoneRef: WORLD_ZONE_ID, startSpawnRef: WORLD_SPAWN_ID };
  if (data?.project?.motd) project.motd = data.project.motd;

  const heightfield = terrainHeightfieldConfig(data);
  const paintTextures = Object.values(heightfield.paint.textures);
  const assetIds = Array.from(new Set([settings.groundTextureAssetId, settings.playerModelAssetId].concat(paintTextures.map((texture) => texture.assetId)).filter(Boolean)));
  const assets = options.assetService && assetIds.length ? options.assetService.manifestForIds(assetIds) : [];
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  for (const texture of paintTextures) texture.url = assetsById.get(texture.assetId)?.sourcePath || null;

  const world = {
    schemaVersion: WORLD_FORMAT_VERSION,
    source: WORLD_SOURCE,
    world: { id: WORLD_ID, displayName: gameName, backgroundColor: sky, fogColor: sky, fogDensity: 0,
      performance: Object.assign(clone(PERFORMANCE), { shared: { worldId: WORLD_ID, displayName: gameName, backgroundColor: sky, fogColor: sky, fogDensity: 0, smoothShading: true } }, gameShadowOf(settings)) },
    ground,
    camera: Object.assign({ mode: cameraConfig.mode, playerChoice: cameraConfig.playerChoice, topDownRotate: cameraConfig.topDownRotate,
      vision: cameraConfig.vision, visionDark: cameraConfig.visionDark,
      thirdPerson: cameraConfig.thirdPerson, touch: cameraConfig.touch, fullPlayers: cameraConfig.fullPlayers }, camera),
    player: { id: "player", modelAssetId: settings.playerModelAssetId || null, moveSpeed: Number(settings.playerSpeed), sprintMultiplier: Number(settings.playerRunSpeedPct) / 100,
      alwaysRun: settings.playerAlwaysRun === true,
      walkAnimation: settings.playerWalkAnimation || null, runAnimation: settings.playerRunAnimation || null,
      turnSpeed: 540, collisionRadius: 0.5, scale: Number(settings.playerScale), showNameplate: true },
    spawn: { spawnId: WORLD_SPAWN_ID, role: "zone_default", zoneRef: WORLD_ZONE_ID, x: spawnPoint.x, y: 0, z: spawnPoint.z, facing: spawnPoint.facing },
    // Werkbank Fase 10: dag en nacht (de game rekent het licht uit de tijd van de server; shared/day-night.js).
    dayNight: { dayMinutes: Number(settings.dayMinutes), nightMinutes: Number(settings.nightMinutes), nightLightPct: Number(settings.nightLightPct),
      daySkyColor: sky, nightSkyColor: nightSky },
    sky: skyConfig,
    audio: { musicVolumePct: Number(settings.musicVolumePct), soundVolumePct: Number(settings.soundVolumePct),
      ambientVolumePct: Number(settings.ambientVolumePct), uiVolumePct: Number(settings.uiVolumePct) },
    render: { colorStyle: settings.colorStyle === "filmic" ? "filmic" : "neutral",
      metalLight: Number(settings.metalLight), metalShine: Number(settings.metalShine) },
    lights: [
      { id: "ambient_light", type: "ambient", color: "#ffffff", intensity: Number(settings.lightStrength) },
      { id: "sun_light", type: "directional", color: "#ffffff", intensity: Number(settings.sunStrength), position: sunPositionOf(settings) }
    ],
    entities: [], interactables: [], keybinds: [], ui: [],
    minimap: options.editor ? { bakes: [], game: null, editor: null } : { bakes: [], game: null },
    mmo: { network: null },
    // Wereld tekenen: heightfield = de hoogte van de grond (vakken in assets/terrain); de game en de editor
    // tekenen de grond hiermee (ook als hij nog plat is).
    terrain: { layers: [], surfaces: [], heightfield, water: terrainWaterList(data) },
    collision: { blockers: [], walkableSurfaces: [] },
    scatterAreas: [],
    chunkLoading: clone(CHUNK_LOADING),
    assets,
    buildId: options.buildId || null,
    gameProject: {
      schemaVersion: WORLD_FORMAT_VERSION, project, chunkGrid: clone(CHUNK_GRID), camera: clone(camera), catalogs: catalogs(data?.game || null), zones,
      campaigns: campaigns(), playerRules: { id: "player_rules.main", policies: [], byType: {} },
      ui: { id: "ui.main", ui: [], modules: [], minimap: [], layouts: [] }, runtime: { activeZoneId: WORLD_ZONE_ID, startSpawnId: WORLD_SPAWN_ID },
      // Werkbank Fase 10: de server weet of het dag of nacht is (winkel open of dicht).
      dayNight: { dayMinutes: Number(settings.dayMinutes), nightMinutes: Number(settings.nightMinutes), nightLightPct: Number(settings.nightLightPct) }
    },
    activeZoneId: WORLD_ZONE_ID,
    zonePackage,
    zones,
    zoneGrounds: [Object.assign({}, ground, { zoneRef: WORLD_ZONE_ID })],
    publishedAt: options.publishedAt || undefined,
    readModelVersion: { interactableAssembly: 2 }
  };
  // Third-person: je kijkt naar de horizon, dus modellen laden rondom tot "Objecten laden tot" (vakken van 14 m).
  if (cameraConfig.mode === "third-person" || cameraConfig.playerChoice) {
    // Kevin 2-12: Objecten laden tot mag 0-500 m; minstens het vak om je heen (1 ring).
    const radius = Math.max(1, Math.ceil(cameraConfig.thirdPerson.objectDistance / CHUNK_GRID.chunkWidth));
    Object.assign(world.chunkLoading.game, { gameViewRadiusChunks: radius, cameraOffsetZChunks: 0, maxLoadedChunks: Math.max(81, (2 * radius + 3) ** 2) });
  }
  if (options.editor) {
    world.editorCamera = { id: "editor_camera", cameraId: "editor_camera", target: { x: spawnPoint.x, y: 0, z: spawnPoint.z }, pitch: camera.pitch,
      yaw: 0, distance: camera.distance, minDistance: camera.minDistance, maxDistance: camera.maxDistance, fov: 50, rotateSpeed: 90 };
  }
  return world;
}

// De complete spelwereld: basis + items, pickups, vlakken en obstakels uit dezelfde build,
// plus speler, valuta, NPC's, quests, winkels, crafting, losse modellen en het game-scherm (sectie "game").
// Eén wereld: elke pickup ligt in de wereldzone, wat er vroeger ook als zone stond.
export function buildRuntimeWorld(data = {}, options = {}) {
  const source = data || {};
  const base = baseRuntimeWorld(source, options);
  const pickups = (source.pickups || []).map((pickup) => {
    const next = Object.assign({}, pickup, { zoneRef: WORLD_ZONE_ID });
    delete next.legacyZoneId;
    return next;
  });
  const world = applyCanonicalBuild(base, { buildId: options.buildId || null, data: Object.assign({}, source, { pickups, removedLegacyPickups: [] }) }, options);
  const full = withGame(world, source, options);
  // Wereld tekenen: zonder assetService (tests) of zonder vakken blijft alles op y zoals in de kaarten.
  const assetService = options.assetService;
  const heightfield = assetService && typeof assetService.readTerrainChunk === "function"
    ? heightfieldForWorld(full, { readTerrainChunk: (sha1) => assetService.readTerrainChunk(sha1) })
    : null;
  return liftWorldOntoTerrain(dropScatterOffTerrain(full, heightfield), heightfield);
}

// ---------------------------------------------------------------------------------------------------------
// Terugbouw zonder nodes: de vaste spelsystemen (node03/04/05) lezen catalogus, campagnes, zone-entiteiten
// en HUD-modules. Die worden hier gemaakt uit de kaarten; zonder kaarten gelden de standaardwaarden.

export const PLAYER_CHARACTER_ID = "player.default";
export const PLAYER_STAT_BLOCK_ID = "stat_block.player";
export const PLAYER_XP_CURVE_ID = "stat_curve.player_xp";
export const CRAFTING_STATION_TYPE = "crafting.station";
// Fase 9: een werkplek met een beroep maakt alleen recepten van dat beroep; zonder beroep alleen recepten zonder beroep.
export const stationTypeFor = (professionId) => (professionId ? "profession." + professionId : CRAFTING_STATION_TYPE);

// Fase 9: waar komt een item vandaan? itemId -> [{ kind, id, name, points? }] (hooguit 6 per item).
// points = plekken van een grondstof in meters, zodat de server de dichtstbijzijnde kan noemen.
export function itemSourcesFor(actors, npcs, recipes, quests, itemName = (id) => id) {
  const out = {};
  const add = (itemId, entry) => {
    if (!itemId) return;
    const list = out[itemId] || (out[itemId] = []);
    if (list.length >= 6 || list.some((row) => row.kind === entry.kind && row.id === entry.id)) return;
    list.push(entry);
  };
  const tables = actors?.lootTables || {};
  const itemsOf = (tableId, seen = new Set()) => {
    if (!tableId || seen.has(tableId)) return [];
    seen.add(tableId);
    const result = [];
    for (const entry of tables[tableId]?.entries || []) {
      if (entry.itemId) result.push(entry.itemId);
      else if (entry.lootTableId) result.push(...itemsOf(entry.lootTableId, seen));
    }
    return result;
  };
  const spawnsOf = new Map();
  for (const spawn of actors?.resourceSpawns || []) {
    const list = spawnsOf.get(spawn.resourceId) || [];
    if (list.length < 8) list.push({ x: Math.round(spawn.xMm) / 1000, z: Math.round(spawn.zMm) / 1000 });
    spawnsOf.set(spawn.resourceId, list);
  }
  for (const [resourceId, def] of Object.entries(actors?.resources || {})) {
    const points = spawnsOf.get(resourceId) || [];
    for (const itemId of itemsOf(def.lootTableId)) add(itemId, { kind: "resource", id: resourceId, name: def.displayName || resourceId, points });
  }
  const placedActors = new Set((actors?.spawns || []).map((spawn) => spawn.actorId));
  for (const [actorId, def] of Object.entries(actors?.archetypes || {})) {
    if (!placedActors.has(actorId)) continue;
    for (const itemId of itemsOf(def.lootTableId)) add(itemId, { kind: "enemy", id: actorId, name: def.displayName || actorId });
  }
  for (const npc of npcs || []) for (const offer of npc.shopOffers || []) add(offer.itemId, { kind: "shop", id: npc.npcId, name: npc.displayName || npc.npcId });
  for (const recipe of recipes || []) add(recipe.outputItemId, { kind: "recipe", id: recipe.recipeId, name: recipe.displayName || itemName(recipe.outputItemId) });
  for (const quest of quests || []) {
    const rows = (quest.rewards || []).concat(...(quest.steps || []).map((step) => step.rewards || []));
    for (const grant of rows) if (grant?.itemId) add(grant.itemId, { kind: "quest", id: quest.questId, name: quest.displayName || quest.questId });
  }
  return out;
}
const NPC_TALK_RANGE = 2.5;
const FOG_CELL_M = 8;

// Ronde 10: namen van deelgebieden op de kaarten, midden in het gebied (meters).
function areaLabels(section) {
  const labels = [];
  for (const area of Array.isArray(section?.areas) ? section.areas : []) {
    const name = String(area?.displayName || "").trim();
    if (!name) continue;
    try {
      const box = areaBoundsMm(area);
      if (![box.minXMm, box.maxXMm, box.minZMm, box.maxZMm].every(Number.isFinite)) continue;
      labels.push({ id: area.areaId || name, name: name.slice(0, 40), x: (box.minXMm + box.maxXMm) / 2000, z: (box.minZMm + box.maxZMm) / 2000 });
    } catch { /* kapotte vorm: geen naam */ }
  }
  return labels;
}
// Kevin 24-11: de naam van het kleinste deelgebied op een plek (meters), of "" (voor de naam van een doorgang-kant).
function areaNameAt(section, x, z) {
  return smallestAreaAt(section, x, z, true)?.name || "";
}
function smallestAreaAt(section, x, z, named = false) {
  let best = null;
  const xMm = Math.round(Number(x) * 1000), zMm = Math.round(Number(z) * 1000);
  if (!Number.isFinite(xMm) || !Number.isFinite(zMm)) return null;
  for (const area of Array.isArray(section?.areas) ? section.areas : []) {
    const name = String(area?.displayName || "").trim();
    if (named && !name) continue;
    try {
      if (!areaContains(area, xMm, zMm)) continue;
      const box = areaBoundsMm(area);
      const size = (box.maxXMm - box.minXMm) * (box.maxZMm - box.minZMm);
      if (!best || size < best.size) best = { name: name.slice(0, 80), size, area };
    } catch { /* kapotte vorm */ }
  }
  return best;
}
// Kevin 24-11 (minimap): elk deelgebied met 🏠 Binnen, met zijn vorm, de deur buiten (out) en de deur binnen (in).
// Buiten staat wat binnen is (teamgenoot, quest) op de kaart bij de deur; binnen staat wat buiten is bij de deur.
function indoorMap(section, doorways) {
  const indoor = new Map();
  for (const area of Array.isArray(section?.areas) ? section.areas : []) {
    if (area?.indoor !== true || !area.areaId) continue;
    const outline = areaOutlineMeters(area);
    if (!outline || outline.length < 3) continue;
    indoor.set(area.areaId, { id: area.areaId, name: String(area.displayName || "").trim().slice(0, 40), points: outline, out: null, in: null });
  }
  if (!indoor.size) return { rooms: [], doors: [] };
  const areaIdAt = (x, z) => smallestAreaAt(section, x, z)?.area?.areaId || null;
  const doors = (doorways || []).filter((door) => door && door.a && door.b).map((door) => ({ id: door.doorwayId, a: door.a, b: door.b, arriveMeters: 0 }));
  const outside = outsidePointsByArea(doors, new Set(indoor.keys()), areaIdAt);
  for (const door of doors) {
    for (const side of ["a", "b"]) {
      const areaId = areaIdAt(door[side].x, door[side].z);
      const entry = areaId ? indoor.get(areaId) : null;
      const other = side === "a" ? door.b : door.a;
      if (!entry || entry.in || areaIdAt(other.x, other.z) === areaId) continue;
      entry.in = { x: Number(door[side].x) || 0, z: Number(door[side].z) || 0 };
    }
  }
  for (const [areaId, entry] of indoor) {
    const point = outside.get(areaId);
    if (point) entry.out = { x: Number(point.x) || 0, z: Number(point.z) || 0 };
  }
  // Kevin 24-11: elke kamer is een eigen deelgebied. Kamers die tegen elkaar liggen (of met een deur vlakbij verbonden zijn)
  // horen bij één gebouw (group): de minimap laat binnen het hele gebouw zien. walk = buurkamers zonder deur ertussen
  // (open gat in de muur), daar loop je zo naartoe.
  const list = Array.from(indoor.values());
  const roomAt = (x, z) => {
    let best = null;
    for (const entry of list) {
      if (!pointInOutline(entry.points, Number(x), Number(z))) continue;
      const size = outlineSize(entry.points);
      if (!best || size < best.size) best = { entry, size };
    }
    return best ? best.entry.id : null;
  };
  const parent = new Map(list.map((entry) => [entry.id, entry.id]));
  const find = (id) => { while (parent.get(id) !== id) id = parent.get(id); return id; };
  const join = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); };
  const doorPairs = new Set();
  const doorList = [];
  for (const door of doors) {
    const ax = Number(door.a.x) || 0, az = Number(door.a.z) || 0, bx = Number(door.b.x) || 0, bz = Number(door.b.z) || 0;
    const roomA = roomAt(ax, az), roomB = roomAt(bx, bz);
    if (roomA === roomB || (!roomA && !roomB)) continue;
    doorList.push({ a: { x: ax, z: az, room: roomA }, b: { x: bx, z: bz, room: roomB } });
    if (roomA && roomB) {
      doorPairs.add(roomA + "|" + roomB).add(roomB + "|" + roomA);
      if (Math.hypot(ax - bx, az - bz) <= DOORWAY_NEAR_M) join(roomA, roomB);
    }
  }
  for (let i = 0; i < list.length; i += 1) {
    list[i].walk = [];
    for (let j = 0; j < i; j += 1) {
      if (outlineDistance(list[i].points, list[j].points) > 1.5) continue;
      join(list[i].id, list[j].id);
      if (!doorPairs.has(list[i].id + "|" + list[j].id)) { list[i].walk.push(list[j].id); list[j].walk.push(list[i].id); }
    }
  }
  for (const entry of list) entry.group = find(entry.id);
  return { rooms: list, doors: doorList };
}
function indoorMinimap(section, doorways) {
  const map = indoorMap(section, doorways);
  return { indoors: map.rooms, indoorDoors: map.doors };
}
// Punten [[x, z]] in meters.
function pointInOutline(points, x, z) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i], b = points[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function outlineSize(points) {
  const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs));
}
function segmentPointDistance(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = dx || dz ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz))) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
}
// Kleinste afstand tussen twee vormen (0 als ze overlappen).
function outlineDistance(left, right) {
  if (left.some((p) => pointInOutline(right, p[0], p[1])) || right.some((p) => pointInOutline(left, p[0], p[1]))) return 0;
  let best = Infinity;
  for (const [one, two] of [[left, right], [right, left]]) {
    for (const p of one) {
      for (let i = 0; i < two.length; i += 1) best = Math.min(best, segmentPointDistance(p, two[i], two[(i + 1) % two.length]));
    }
  }
  return best;
}
// Getal uit Game-scherm (0 is ook een geldige keuze), anders de standaard; begrensd tot 0..max.
function fogPercent(value, fallback, max = 100) {
  const number = value === "" || value === null || value === undefined ? NaN : Number(value);
  return Math.max(0, Math.min(max, Number.isFinite(number) ? number : fallback));
}
const talkRangeOf = (npc) => (Number(npc?.talkRange) > 0 ? Number(npc.talkRange) : NPC_TALK_RANGE);
const STAT_IDS = { health: "stat.health", attackPower: "stat.attack_power", armor: "stat.armor", healPower: "stat.heal_power", mana: "stat.mana" };

const npcEntityId = (npcId, editor) => (editor ? EDITOR_DOC_PREFIX + "npc:" + npcId : "npc_entity." + npcId);
const npcTargetId = (npcId) => "target.npc." + npcId;
const npcDialogueId = (npcId) => "dialogue.npc." + npcId;
const scaleFromBp = (bp) => Math.max(0.01, (Number(bp) || 10000) / 10000);

function modelEntity({ id, label, modelAssetId, x, y, z, rotationX = 0, rotationY = 0, rotationZ = 0, scale = 1, solid = false, collisionRadius = 1, idleClip = null, flagId = null, flagOn = true, light = null, wear = null }) {
  return Object.assign({
    id, nodeId: id, entityId: id, label, type: "model", modelAssetId: modelAssetId || null,
    animationClip: idleClip || null, idleAnimation: idleClip || null, walkAnimation: null, runAnimation: null,
    solid, walkable: false, collisionRadius,
    transform: { position: { x: Number(x) || 0, y: Number(y) || 0, z: Number(z) || 0 }, rotation: { x: Number(rotationX) || 0, y: Number(rotationY) || 0, z: Number(rotationZ) || 0 }, scale: { x: scale, y: scale, z: scale } }
  // Stap 9: alleen als een vlag aan (of uit) staat; de server laat hem per speler weg (zien, botsen, praten).
  // L1 (26-11): light = 💡 Licht van het model (gloed + lichtplek, zie world-runtime addLamp).
  }, flagId ? { flag: { id: flagId, on: flagOn !== false } } : {}, light ? { light: Object.assign({}, light) } : {},
  // M4 (Kevin 16-12): wat een NPC draagt en zijn uiterlijk ({ itemIds, look }); de runtime hangt het aan het model.
  wear ? { wear: clone(wear) } : {});
}

// Vaste HUD-modules (zelfde velden als de oude HUD-nodes), aan/uit via de kaart Game-scherm.
function hudModules(hud, { currencyIds, hasVendor, hasStation }) {
  const mod = (nodeType, values) => Object.assign({ nodeType, nodeId: "hud." + nodeType }, values);
  const modules = [];
  if (hud.showHealth) modules.push(mod("hud_bar", { moduleId: "hud.health", sourceStatRef: STAT_IDS.health, maxStatRef: null, label: "Levens", anchor: "top-center",
    widthPx: 220, heightPx: 18, showNumbers: true, showPercent: false, showCombatSummary: false, frameAssetId: null, fillAssetId: null }));
  if (hud.showHotbar) modules.push(mod("hotbar_hud", { moduleId: "hud.hotbar", loadoutId: "loadout.main", slotCount: 8, anchor: "bottom-center",
    showKeybinds: true, showCooldown: true, showCosts: true, mobileTouchEnabled: true }));
  if (hud.showXp) modules.push(mod("xp_hud", { moduleId: "hud.xp", anchor: "bottom-center", showLevel: true, showCurrentXp: true, showRequiredXp: true,
    showPercent: false, barFrameAssetId: null, barFillAssetId: null, levelLabel: "Level @{player.level}", xpLabel: "", compact: true }));
  if (hud.showBag) modules.push(mod("inventory_hud", { moduleId: "hud.inventory", anchor: "bottom-right", layout: "grid", columns: 5, showWeight: true,
    showFilters: true, allowStackSplit: false, allowDestroy: true }));
  if (hud.showEquipment) modules.push(mod("equipment_hud", { moduleId: "hud.equipment", anchor: "bottom-right" }));
  if (hud.showWallet) modules.push(mod("wallet_hud", { moduleId: "hud.wallet", title: "Geld", currencyRefs: currencyIds.slice(), itemRefs: [], maxEntries: 5, anchor: "top-right" }));
  // Zonder dit venster kan een verslagen speler niet terugkomen: altijd aan.
  modules.push(mod("death_respawn_hud", { moduleId: "hud.death_respawn", anchor: "center", showCountdown: true, showDestination: true }));
  if (hud.showEffects !== false) modules.push(mod("effects_hud", { moduleId: "hud.effects", anchor: "top-left" }));
  if (hud.showFloatNumbers !== false) modules.push(mod("float_numbers_hud", { moduleId: "hud.float_numbers", anchor: "center" }));
  if (hud.showInteractions) modules.push(mod("interaction_hud", { moduleId: "hud.interactions", title: "In de buurt", anchor: "center-right", layout: "panel",
    targetKinds: ["enemy", "resource", "pickup", "zone_link"], maxTargets: 8, rangeMode: "ability_range", showDistance: true, showHealth: true,
    showLootPreview: true, allowDemoReset: false }));
  if (hud.showQuests) {
    modules.push(mod("quest_tracker_hud", { moduleId: "hud.quest_tracker", anchor: "center-right", maxQuests: 3, showCompleted: true, showMarkers: true, allowQuestReset: false }));
    modules.push(mod("dialogue_hud", { moduleId: "hud.dialogue", anchor: "center", widthPx: 520, showSpeaker: true }));
    modules.push(mod("notification_hud", { moduleId: "hud.notifications", anchor: "top-center", maxVisible: 3, durationMs: 4500 }));
  }
  if (hud.showShop && hasVendor) modules.push(mod("vendor_hud", { moduleId: "hud.vendor", anchor: "center-right", maxOffers: 8, showSellTab: true }));
  if (hud.showShop && hasStation) modules.push(mod("crafting_hud", { moduleId: "hud.crafting", anchor: "center-right", maxRecipes: 8, showJobs: true }));
  return modules;
}

// Quest Builder stap 1: een quest is een netwerk van stappen (doelen, overgangen, eindes).
// De snelle Quest-kaart is al omgezet naar 1 stap + einde (game-compiler). version = vingerafdruk van de inhoud:
// een speler maakt een lopende quest af op de versie waarmee hij begon (quest-motor, tabel quest_versions).
function questObjective(objective, names, spawns = new Map()) {
  const spec = OBJECTIVE_KINDS[objective.type] || {};
  const record = { id: objective.objectiveId, objectiveType: objective.type, role: objective.role || "required",
    share: spec.event && objective.share === "team" ? "team" : "personal", requiredAmount: spec.amount ? Math.max(1, objective.amount || 1) : 1 };
  if (objective.type === "defeat") {
    record.actorRef = objective.targetId;
    // Stap 2: alleen opslaan als het afwijkt van de standaard (wie meevocht + groep in de buurt), zo blijft de versie gelijk.
    if (record.share === "personal" && (objective.credit === "fighters" || objective.credit === "nearby")) record.credit = objective.credit;
  } else if (objective.type === "gather") record.resourceRef = objective.targetId;
  else if (spec.refKind === "item_definition") record.itemRef = objective.targetId;
  // Stap 8: begeleiden heeft geen praat-doel; de NPC loopt mee (zie hieronder).
  const npcId = spec.npc ? objective.npcId : spec.refKind === "npc" && !spec.escort ? objective.targetId : null;
  if (npcId) {
    record.targetRef = npcTargetId(npcId);
    record.zoneRef = WORLD_ZONE_ID;
    record.radius = talkRangeOf(names.npcs.get(npcId));
  }
  // Stap 3: gebieden. Ga naar / verlaat = het gebied zelf; Alleen in gebied = een gebeurtenis telt alleen daar.
  if (spec.refKind === "area") record.areaRef = objective.targetId;
  if (spec.event && objective.areaId) record.inAreaRef = objective.areaId;
  // Kevin 5-11: ⭐ op de kaart (alleen als het aan staat, zo blijft de versie van bestaande quests gelijk).
  if (spec.mark && objective.mark === "star") record.mark = "star";
  // Stap 5: alleen de vijanden van deze verschijning tellen (alleen als gekozen, zo blijft de versie gelijk).
  const spawn = objective.type === "defeat" && objective.spawnId ? spawns.get(objective.spawnId) : null;
  if (spawn) record.spawnRef = spawn.spawnId;
  const what = spawn ? spawn.name || names.actor(objective.targetId) : objective.type === "defeat" ? names.actor(objective.targetId)
    : objective.type === "gather" ? names.resource(objective.targetId)
      : spec.refKind === "npc" ? names.npc(objective.targetId) : spec.refKind === "area" ? names.area(objective.targetId) : names.item(objective.targetId);
  const amount = spec.amount && record.requiredAmount > 1 ? record.requiredAmount + "× " : "";
  record.displayName = (spec.label || objective.type) + " " + amount + what + (spec.npc ? " naar " + names.npc(objective.npcId) : "")
    + (spec.escort && objective.areaId ? " naar " + names.area(objective.areaId) : "") + (record.inAreaRef ? " in " + names.area(record.inAreaRef) : "");
  // Stap 8: wie, waarheen, hoe, levens, wat hij zegt en wat er gebeurt als hij doodgaat (afwijkingen van de standaard alleen als gezet).
  if (spec.escort) {
    record.npcRef = objective.targetId;
    record.npcName = names.npc(objective.targetId);
    record.areaRef = objective.areaId || null;
    record.health = Math.max(1, objective.health || 100);
    if (objective.walk === "lead") record.walk = "lead";
    if (objective.say) record.say = objective.say;
    if (objective.death === "fail" || objective.death === "step") record.death = objective.death;
    if (objective.death === "step") record.deathTo = objective.deathTo || null;
    // Vecht mee (alleen als aan): schade per klap.
    if (objective.fight === true) { record.fight = true; record.power = Math.max(1, objective.power || 5); }
  }
  // Stap 7: de vraag, de antwoorden en wie kiest (ieder zelf staat er niet bij, dat is de standaard).
  if (objective.type === "choose") {
    record.question = objective.question || "";
    record.options = (objective.options || []).map((option) => ({ id: option.optionId, label: option.label || option.optionId, to: option.to }));
    if (objective.decide === "leader" || objective.decide === "vote") record.decide = objective.decide;
  }
  return record;
}

// XP + items/geld -> beloningsacties voor de quest-motor.
function rewardActions(xp, grants) {
  const rewards = [];
  if (xp > 0) rewards.push({ actionKind: "xp", amount: xp });
  for (const grant of grants) {
    if (grant.currencyId) rewards.push({ actionKind: "currency", currencyRef: grant.currencyId, amountMinor: grant.amount });
    else if (grant.abilityId) rewards.push({ actionKind: "ability", abilityRef: grant.abilityId });
    else if (grant.recipeId) rewards.push({ actionKind: "recipe", recipeRef: grant.recipeId });
    else rewards.push({ actionKind: "item", itemRef: grant.itemId, amount: grant.amount });
  }
  return rewards;
}

const REPEAT_MODES = { once: "once_per_character", always: "repeatable", daily: "daily", weekly: "weekly", cooldown: "cooldown" };

function questRecord(quest, names) {
  const spawns = new Map((Array.isArray(quest.spawns) ? quest.spawns : []).filter((spawn) => spawn.actorId).map((spawn) => [spawn.spawnId, spawn]));
  const steps = quest.steps.map((step) => {
    const objectives = step.kind === "step" ? step.objectives.map((objective) => questObjective(objective, names, spawns)) : [];
    const summary = objectives.filter((objective) => objective.role !== "hidden").map((objective) => objective.displayName).join(", ");
    const record = { id: step.stepId, kind: step.kind, displayName: step.title || summary || step.stepId, instruction: step.text || summary || step.title || "",
      match: step.match, objectives, next: step.kind === "step" ? step.next.map((to) => ({ to })) : [], conditions: [], rewards: [] };
    // Stap 3: alleen als er een gebied gekozen is (zo blijft de versie van bestaande quests gelijk).
    if (step.kind === "step" && step.mapAreaId) record.map = { areaRef: step.mapAreaId, show: step.mapShow || "area" };
    // Stap 5: Als → Dan (alleen als er regels zijn).
    if (step.kind === "step" && Array.isArray(step.rules) && step.rules.length) {
      record.rules = step.rules.map((rule) => Object.assign({ id: rule.ruleId, when: rule.when, objectiveRef: rule.objectiveId || null, amount: Math.max(1, rule.amount || 1),
        then: rule.then, spawnRef: rule.spawnId || null, text: rule.text || "" }, rule.then === "flag" ? { flagRef: rule.flagId || null, on: rule.on !== false } : {}));
    }
    // Stap 6: de klok (alleen als er een is).
    if (step.kind === "step" && step.timer) record.timer = Object.assign({}, step.timer);
    // Stap 7: de beloning van dit einde (bovenop die van de quest); rewardPick = de speler kiest 1 item/geld.
    if (step.kind === "end" && (step.xp > 0 || (Array.isArray(step.rewards) && step.rewards.length))) {
      record.rewards = rewardActions(step.xp, step.rewards || []);
      if (step.pick === true && (step.rewards || []).length >= 2) record.rewardPick = true;
    }
    // Stap 9: de wereld verandert bij dit einde (alleen als er vlaggen zijn).
    if (step.kind === "end" && Array.isArray(step.flags) && step.flags.length) record.flags = step.flags.map((flag) => ({ flagRef: flag.flagId, on: flag.on !== false }));
    return record;
  });
  const first = steps[0] || null;
  const giverTarget = quest.giverNpcId ? npcTargetId(quest.giverNpcId) : null;
  const rewards = rewardActions(quest.rewardXp, quest.rewards);
  const record = {
    id: quest.questId, graph: true, displayName: quest.displayName, description: quest.description || first?.instruction || "", summary: first?.instruction || "",
    steps, stepsById: Object.fromEntries(steps.map((step) => [step.id, step])), startStepRef: first?.id || null, rewards, conditions: [],
    startDialogueRef: quest.giverNpcId ? npcDialogueId(quest.giverNpcId) : null, turnInTargetRef: giverTarget,
    prerequisiteQuestRefs: quest.previousQuestId ? [quest.previousQuestId] : [], nextQuestRefs: [],
    autoTrack: true, repeatMode: REPEAT_MODES[quest.repeat] || (quest.repeatable ? "repeatable" : "once_per_character")
  };
  // Stap 6: elke dag/week vanaf een vast uur, of na een wachttijd (alleen dan, zo blijft de versie van andere quests gelijk).
  if (quest.repeat === "daily" || quest.repeat === "weekly") record.repeatHour = quest.repeatHour;
  if (quest.repeat === "cooldown") record.repeatMinutes = quest.repeatMinutes;
  if (quest.partyLeave === "wait" || quest.partyLeave === "fail") record.partyLeave = quest.partyLeave;
  // 5-11: plaatje in het startvenster (alleen als gekozen, zo blijft de versie gelijk).
  if (quest.imageAssetId) record.imageAssetId = quest.imageAssetId;
  // Stap 5: wat de quest laat verschijnen (alleen als er iets is).
  if (spawns.size) {
    record.spawns = Array.from(spawns.values()).map((spawn) => ({ id: spawn.spawnId, name: spawn.name || names.actor(spawn.actorId), actorRef: spawn.actorId,
      count: Math.max(1, Math.min(10, spawn.count || 1)), areaRef: spawn.areaId || null, audience: spawn.audience || "group", despawn: spawn.despawn || "quest" }));
  }
  // Stap 4: alleen als het afwijkt van de standaard (bij een NPC, geen voorwaarden), zo blijft de versie gelijk.
  if (quest.startMode === "item" || quest.startMode === "area" || quest.startMode === "auto" || quest.startMode === "world") {
    record.startMode = quest.startMode;
    if (quest.startMode === "item") record.startItemRef = quest.startItemId;
    if (quest.startMode === "area" || quest.startMode === "world") record.startAreaRef = quest.startAreaId;
    // Stap 9: wereld-event: elke zoveel minuten, zo lang; iedere keer is een nieuwe run.
    if (quest.startMode === "world") { record.eventEvery = quest.eventEvery; record.eventLasts = quest.eventLasts; record.repeatMode = "repeatable"; }
  }
  const rules = Array.isArray(quest.requirements?.rules) ? quest.requirements.rules : [];
  if (rules.length) {
    record.requirements = { match: quest.requirements.match === "any" ? "any" : "all", rules: rules.map((rule) => (rule.type === "level" ? { type: "level", min: rule.min }
      : rule.type === "item" ? { type: "item", itemRef: rule.id, amount: rule.amount || 1 }
        : rule.type === "quest" ? { type: "quest", questRef: rule.id }
          : rule.type === "flag" ? { type: "flag", flagRef: rule.id, on: rule.on !== false } : { type: "class", classRef: rule.id })) };
  }
  record.version = sha256(stableStringify(record)).slice(0, 16);
  return record;
}

// Eén gesprek per NPC: begroeting, dan per quest de keuze om hem aan te nemen (voorwaarde quest_available).
// Praten en inleveren voor een queststap zet de quest-motor er zelf bij (per speler en per questversie).
function npcDialogue(npc, quests, records) {
  const start = { id: "entry.start", entryType: "line", speakerName: npc.displayName, text: npc.greeting || "Hallo!", choices: [] };
  const entries = [start];
  let order = 0;
  for (const quest of quests) {
    if (quest.giverNpcId === npc.npcId) {
      const offerId = "entry.offer." + quest.questId;
      const ask = records.get(quest.questId)?.summary || "";
      start.choices.push({ id: "choice.ask." + quest.questId, label: "📜 " + quest.displayName, order: order++, action: "none", nextEntryRef: offerId,
        conditions: [{ conditionType: "quest_available", questRef: quest.questId }] });
      entries.push({ id: offerId, entryType: "line", speakerName: npc.displayName, text: quest.description || ask || quest.displayName, choices: [
        { id: "choice.accept." + quest.questId, label: "Ja, ik doe het!", order: 0, action: "accept_quest", questRef: quest.questId, closeAfterSelect: true, conditions: [] },
        { id: "choice.later." + quest.questId, label: "Nu niet", order: 1, action: "close", closeAfterSelect: true, conditions: [] }
      ] });
    }
  }
  start.choices.push({ id: "choice.bye", label: "Tot ziens", order: order++, action: "close", closeAfterSelect: true, conditions: [] });
  return { id: npcDialogueId(npc.npcId), displayName: npc.displayName, targetRef: npcTargetId(npc.npcId), entries,
    entriesById: Object.fromEntries(entries.map((entry) => [entry.id, entry])), startEntryRef: start.id };
}

// M2 (Kevin 15-12): per kledingstuk het model voor elk lichaam (🧍 Lichamen), op naam: bij "Man_IJzer_Borst" hoort
// "Vrouw_IJzer_Borst". Komt in item.bodyModels = { lijfmodel: assetId of null }; null = er is geen versie voor dat lijf,
// dan toont de game dat stuk niet (het lijf eronder blijft zichtbaar). Zonder 2 lichamen of zonder bibliotheek: niets.
function withBodyModels(catalogs, bodies, assetService) {
  const items = catalogs.items || {};
  const list = Array.isArray(bodies) ? bodies : [];
  if (list.length < 2 || !assetService || typeof assetService.list !== "function") return items;
  const { nameOf, findAssetId } = assetNameIndex(assetService.list());
  let next = null;
  for (const [itemId, item] of Object.entries(items)) {
    if (!item || typeof item !== "object") continue;
    const assetId = String(item.bodyModelAssetId || item.worldModelAssetId || "").trim();
    const map = assetId ? bodyModelsFor(assetId, nameOf(assetId), list, findAssetId) : null;
    if (!map && !item.bodyModels) continue;
    next = next || Object.assign({}, items);
    next[itemId] = Object.assign({}, item);
    if (map) next[itemId].bodyModels = map; else delete next[itemId].bodyModels;
  }
  if (!next) return items;
  catalogs.items = next;
  return next;
}

const listOf = (records) => ({ byId: Object.fromEntries(records.map((record) => [record.id, record])), all: records });

function withGame(world, source, options) {
  const game = source.game || null;
  const editor = options.editor === true;
  const gameProject = world.gameProject;
  const catalogs = Object.assign({}, gameProject.catalogs);
  // M2 (15-12): kleding per lichaam (Man_IJzer_Borst → Vrouw_IJzer_Borst), gevonden op naam in de assetbibliotheek.
  const items = withBodyModels(catalogs, game?.characterBodies, options.assetService);
  const itemName = (itemId) => items[itemId]?.displayName || itemId;
  const player = game?.player || (() => {
    const values = settingsValues("player_class", null);
    const project = settingsValues("project_settings", null);
    return { healthMax: values.healthMax, attackPower: values.attackPower, armor: values.armor, healPower: values.healPower, manaMax: values.manaMax,
      healthRegenBp: values.healthRegenBp, manaRegenBp: values.manaRegenBp,
      healthRegenCombatBp: values.healthRegenCombatBp, manaRegenCombatBp: values.manaRegenCombatBp,
      healthPerLevel: values.healthPerLevel, attackPerLevel: values.attackPerLevel, armorPerLevel: values.armorPerLevel,
      manaPerLevel: values.manaPerLevel, healPerLevel: values.healPerLevel,
      xpPerLevel: project.xpPerLevel, maxLevel: project.maxLevel, xpCurve: null, startGrants: [], models: [] };
  })();
  // Ook bij een oudere gepubliceerde game zonder nieuwere HUD-velden blijven de
  // schema-standaarden gelden.
  const hud = Object.assign(settingsValues("hud_settings", null), settingsValues("minimap_settings", null), game?.hud || {}, game?.minimap || {});
  const combat = game?.combat || settingsValues("combat_settings", null);
  const balance = balanceValues(game?.balance || null);
  // Fase 8: 💰 Geld. Zonder kaart gelden de standaarden uit het schema.
  const economy = economyValues(game?.economy || null);
  // Fase 8b: 🤝 Handel (ruilen, markt en post). Vervangt de oude policy-nodes.
  const trade = tradeValues(game?.trade || null);
  const npcs = game?.npcs || [];
  const quests = game?.quests || [];
  const recipes = game?.recipes || [];

  // Speler: levens, kracht, pantser, XP-curve en start-spullen.
  catalogs.stats = {
    [STAT_IDS.health]: { id: STAT_IDS.health, statId: STAT_IDS.health, displayName: "Levens" },
    [STAT_IDS.attackPower]: { id: STAT_IDS.attackPower, statId: STAT_IDS.attackPower, displayName: "Kracht" },
    [STAT_IDS.armor]: { id: STAT_IDS.armor, statId: STAT_IDS.armor, displayName: "Pantser" },
    [STAT_IDS.healPower]: { id: STAT_IDS.healPower, statId: STAT_IDS.healPower, displayName: "Heal-kracht" },
    [STAT_IDS.mana]: { id: STAT_IDS.mana, statId: STAT_IDS.mana, displayName: "Mana" }
  };
  // Fase 6: perLevel = wat er per level bij komt (een oudere build zonder deze velden groeit niet).
  const grow = (value) => (Number.isInteger(value) && value > 0 ? value : 0);
  const statBlock = (id, values) => ({ id, entries: [
    { statRef: STAT_IDS.health, baseValue: values.healthMax, perLevel: grow(values.healthPerLevel) },
    { statRef: STAT_IDS.attackPower, baseValue: values.attackPower, perLevel: grow(values.attackPerLevel) },
    { statRef: STAT_IDS.armor, baseValue: values.armor, perLevel: grow(values.armorPerLevel) },
    { statRef: STAT_IDS.healPower, baseValue: Number.isFinite(values.healPower) ? values.healPower : 5, perLevel: grow(values.healPerLevel) },
    { statRef: STAT_IDS.mana, baseValue: Number.isFinite(values.manaMax) ? values.manaMax : 50, perLevel: grow(values.manaPerLevel) }
  ] });
  // Healing (2-11): regeneratie per klasse in basispunten per seconde (100 = 1 %/s), buiten gevecht.
  const regenBp = (value, fallback) => (Number.isInteger(value) && value >= 0 ? value : fallback);
  const character = (id, displayName, statBlockRef, values, extra = {}) => Object.assign({
    id, displayName, statBlockRef, startingAbilityRefs: [], defaultLoadoutId: "loadout.main",
    healthRegenBp: regenBp(values.healthRegenBp, 0), manaRegenBp: regenBp(values.manaRegenBp, 0),
    // Kevin 10-11: ook tijdens een gevecht (eigen schuifjes, standaard 0 = zoals het was).
    healthRegenCombatBp: regenBp(values.healthRegenCombatBp, 0), manaRegenCombatBp: regenBp(values.manaRegenCombatBp, 0),
    startingItemGrants: values.startGrants.filter((grant) => grant.itemId).map((grant) => ({ itemRef: grant.itemId, amount: grant.amount })),
    startingCurrencyGrants: values.startGrants.filter((grant) => grant.currencyId).map((grant) => ({ currencyRef: grant.currencyId, amountMinor: grant.amount }))
  }, extra);
  catalogs.statBlocks = { [PLAYER_STAT_BLOCK_ID]: statBlock(PLAYER_STAT_BLOCK_ID, player) };
  // Fase 6: de XP-grafiek wordt een tabel "totaal XP per level" (level 1 = 0). Zonder grafiek: overal XP per level.
  const xpPoints = Array.isArray(player.xpCurve) && player.xpCurve.length >= 2
    ? xpTotals(player.xpCurve, player.maxLevel, player.xpPerLevel).map((total, level) => ({ x: level, y: total })).slice(1)
    : [{ x: 1, y: 0 }, { x: 2, y: player.xpPerLevel }];
  catalogs.statCurves = { [PLAYER_XP_CURVE_ID]: { id: PLAYER_XP_CURVE_ID, points: xpPoints } };
  // Klassen: elke klasse een eigen character (elk account heeft er per klasse één); zonder klassen één standaardspeler.
  const classes = Array.isArray(player.classes) ? player.classes : [];
  if (classes.length) {
    catalogs.playableCharacters = {};
    for (const [index, entry] of classes.entries()) {
      const blockId = PLAYER_STAT_BLOCK_ID + "." + entry.classId;
      catalogs.statBlocks[blockId] = statBlock(blockId, entry);
      catalogs.playableCharacters[entry.classId] = character(entry.classId, entry.displayName, blockId, entry,
        { classChoice: true, description: entry.description || "", sortOrder: index, modelAssetIds: (entry.models || []).slice(),
          animationProfiles: clone(entry.animationProfiles || {}), attachPoints: clone(entry.attachPoints || {}) });
    }
  } else {
    catalogs.playableCharacters = { [PLAYER_CHARACTER_ID]: character(PLAYER_CHARACTER_ID, "Speler", PLAYER_STAT_BLOCK_ID, player) };
  }
  // Valuta, recepten en winkels.
  const currencyList = Object.values(game?.currencies || {});
  catalogs.currencies = Object.fromEntries(currencyList.map((currency, index) => [currency.currencyId, {
    id: currency.currencyId, displayName: currency.displayName, iconAssetId: currency.iconAssetId || null, showInPrimaryWallet: true, sortOrder: index, enabled: true
  }]));
  // Fase 9: beroepen. Een recept met een beroep kan alleen bij een werkplek van dat beroep (stationType per beroep).
  catalogs.professions = Object.fromEntries((game?.professions || []).map((entry, index) => [entry.professionId, {
    id: entry.professionId, displayName: entry.displayName, iconAssetId: entry.iconAssetId || null,
    maxLevel: entry.maxLevel, xpPerLevel: entry.xpPerLevel, sortOrder: index
  }]));
  catalogs.recipes = Object.fromEntries(recipes.map((recipe) => [recipe.recipeId, {
    id: recipe.recipeId, displayName: recipe.displayName, stationType: stationTypeFor(recipe.professionId), craftDurationMs: recipe.craftSeconds * 1000,
    unlockMode: "default_available", enabled: true, outputCurrencies: [],
    ingredients: recipe.ingredients.map((entry) => ({ kind: "item", itemRef: entry.itemId, amount: entry.amount, consume: true })),
    outputItems: [{ itemRef: recipe.outputItemId, amount: recipe.outputAmount }],
    professionId: recipe.professionId || null, professionLevel: recipe.professionLevel || 1, professionXp: recipe.professionXp || 0,
    learn: recipe.learn || "start", learnPrice: recipe.learnPrice || 0
  }]));
  // Fase 9: waar een item vandaan komt (grondstof, vijand, winkel, recept, quest), voor een grijs recept en ⚖️ Balans.
  catalogs.itemSources = itemSourcesFor(source.actors || null, npcs, recipes, quests, itemName);
  catalogs.vendorCatalogs = Object.fromEntries(npcs.filter((npc) => npc.shopOffers.length).map((npc) => ["vendor_catalog." + npc.npcId, {
    id: "vendor_catalog." + npc.npcId, displayName: npc.displayName, currencyRef: npc.shopCurrencyId || null,
    offers: npc.shopOffers.map((offer) => (offer.recipeId
      // Fase 9 herstel: een recept in de winkel. Kopen = leren; het plaatje is wat het recept maakt. Prijs 0 = de prijs om te leren.
      ? { offerId: "offer." + npc.npcId + ".recipe." + offer.recipeId, recipeRef: offer.recipeId, visualItemRef: recipes.find((recipe) => recipe.recipeId === offer.recipeId)?.outputItemId || null,
        mode: "sell_to_player", sellCurrencyRef: npc.shopCurrencyId, sellPriceMinor: offer.price, buyCurrencyRef: npc.shopCurrencyId, buyPriceMinor: 0, stockMode: "infinite" }
      : { offerId: "offer." + npc.npcId + "." + offer.itemId, itemRef: offer.itemId, mode: offer.buyBack > 0 ? "both" : "sell_to_player",
        sellCurrencyRef: npc.shopCurrencyId, sellPriceMinor: offer.price, buyCurrencyRef: npc.shopCurrencyId, buyPriceMinor: offer.buyBack, stockMode: "infinite" }))
  }]));

  // NPC's: een model in de wereld, met praten, winkel en/of crafting.
  const zoneEntities = [];
  const questTargets = [];
  const entities = [];
  // Stap 9: NPC's en modellen die er alleen zijn als een vlag aan (of uit) staat.
  const flagGates = [];
  for (const npc of npcs) {
    const id = npcEntityId(npc.npcId, editor);
    const scale = scaleFromBp(npc.modelScaleBp);
    entities.push(modelEntity({ id, label: npc.displayName, modelAssetId: npc.modelAssetId, x: npc.x, y: npc.y, z: npc.z, rotationY: npc.rotationY,
      scale, solid: !(npc.walks && !editor), collisionRadius: 0.6, idleClip: npc.idleClip, flagId: editor ? null : npc.flagId, flagOn: npc.flagOn, wear: npc.wear || null }));
    if (!editor && npc.flagId) flagGates.push({ entityId: id, npcId: npc.npcId, flagId: npc.flagId, on: npc.flagOn !== false });
    const components = [{ nodeType: "npc_component", componentId: "npc." + npc.npcId, npcRef: npc.npcId, linkedEntityId: id }];
    if (npc.shopOffers.length) components.push({ nodeType: "vendor_component", componentId: "vendor." + npc.npcId, linkedEntityId: id, vendorId: "vendor." + npc.npcId,
      vendorCatalogRef: "vendor_catalog." + npc.npcId, interactionPrompt: "Handelen", range: talkRangeOf(npc) + 0.5, openHours: npc.openHours || "always" });
    if (npc.crafting) components.push({ nodeType: "crafting_station_component", componentId: "station." + npc.npcId, linkedEntityId: id, stationId: "station." + npc.npcId,
      stationType: stationTypeFor(npc.craftProfessionId), professionId: npc.craftProfessionId || null, recipeRefs: [], range: talkRangeOf(npc) + 0.5, interactionPrompt: "Maken", openHours: npc.craftHours || "always" });
    // Fase 8 herstel: een NPC kan een markt zijn (spelers verkopen hier aan elkaar).
    if (npc.market) components.push({ nodeType: "marketplace_access_component", componentId: "market." + npc.npcId, linkedEntityId: id,
      marketAccessId: "market." + npc.npcId, range: talkRangeOf(npc) + 0.5, interactionPrompt: "Markt", remoteAccessAllowed: false, openHours: npc.marketHours || "always" });
    zoneEntities.push({ nodeType: "model_entity", nodeId: id, entityId: id, label: npc.displayName, modelAssetId: npc.modelAssetId || null,
      x: npc.x, y: npc.y, z: npc.z, rotationY: npc.rotationY, scaleX: scale, scaleY: scale, scaleZ: scale, components });
    questTargets.push({ nodeType: "quest_target", targetId: npcTargetId(npc.npcId), label: npc.displayName, targetKind: "npc", zoneRef: WORLD_ZONE_ID,
      entityRef: id, x: npc.x, y: npc.y, z: npc.z, radius: talkRangeOf(npc), clickRadius: 1.2, visibleInGame: true, prompt: "Praten",
      linkedEntity: { entityId: id, nodeId: id, label: npc.displayName, x: npc.x, y: npc.y, z: npc.z } });
  }
  // Losse modellen.
  // Werkbank Fase 10: vogels of een draak die rondjes vliegen. In de game vliegen ze (zie world-runtime); in de editor
  // staat het model gewoon op het midden van het rondje, zodat je het kunt slepen.
  const flyers = [];
  // Werkbank Fase 10 (10b): modellen met een verhaal (grafsteen, boek, bord): klik en lees; de server bewaart het in het kennisboek.
  const readables = [];
  // U2b-2 (Kevin 2-12): het kiesscherm. In de game staat de dummy er niet; zijn plek en draaiing worden de plek van je character.
  let characterStage = null;
  for (const model of game?.placedModels || []) {
    if (model.characterStage && !editor) {
      if (!characterStage) characterStage = { x: Number(model.x) || 0, y: Number(model.y) || 0, z: Number(model.z) || 0, rotationY: Number(model.rotationY) || 0,
        camDistance: model.characterStage.camDistance, camHeight: model.characterStage.camHeight };
      continue;
    }
    if (model.fly && !editor) {
      if (model.modelAssetId && !model.flagId) flyers.push({ id: "flyer." + model.placedModelId, name: model.displayName || "", modelAssetId: model.modelAssetId, scale: model.scale, idleClip: model.idleClip || null,
        x: model.x, y: model.y, z: model.z, rotationY: model.rotationY || 0, count: model.fly.count, radius: model.fly.radius, height: model.fly.height, speed: model.fly.speed,
        ...(model.fly.route ? { route: model.fly.route, loop: model.fly.loop !== false } : {}), ...(model.fly.soundAssetId ? { soundAssetId: model.fly.soundAssetId } : {}),
        ...(model.fly.soundRange ? { soundRange: model.fly.soundRange } : {}) });
      continue;
    }
    entities.push(modelEntity({ id: editor ? EDITOR_DOC_PREFIX + "placed_model:" + model.placedModelId : "placed." + model.placedModelId, label: model.displayName,
      modelAssetId: model.modelAssetId, x: model.x, y: model.y, z: model.z, rotationX: model.rotationX, rotationY: model.rotationY, rotationZ: model.rotationZ, scale: model.scale,
      solid: model.solid, collisionRadius: model.collisionRadius, idleClip: model.idleClip, flagId: editor ? null : model.flagId, flagOn: model.flagOn, light: model.light || null }));
    if (!editor && model.flagId) flagGates.push({ entityId: "placed." + model.placedModelId, npcId: null, flagId: model.flagId, on: model.flagOn !== false });
    if (!editor && model.loreId) {
      readables.push(Object.assign({ id: model.placedModelId, entityId: "placed." + model.placedModelId, loreId: model.loreId, displayName: model.displayName,
        x: Number(model.x) || 0, y: Number(model.y) || 0, z: Number(model.z) || 0, reach: Math.max(0.5, Number(model.collisionRadius) || 1) },
      model.flagId ? { flag: { id: model.flagId, on: model.flagOn !== false } } : {}));
    }
    // Fase 9: een model als werkplek (aambeeld, oven): loop erheen en druk E.
    if (!editor && model.crafting) {
      const id = "placed." + model.placedModelId;
      const reach = Math.max(0.5, Number(model.collisionRadius) || 1);
      zoneEntities.push({ nodeType: "model_entity", nodeId: id, entityId: id, label: model.displayName, modelAssetId: model.modelAssetId || null,
        x: model.x, y: model.y, z: model.z, rotationY: model.rotationY, scaleX: model.scale, scaleY: model.scale, scaleZ: model.scale,
        components: [{ nodeType: "crafting_station_component", componentId: "station.model." + model.placedModelId, linkedEntityId: id,
          stationId: "station.model." + model.placedModelId, stationType: stationTypeFor(model.craftProfessionId), professionId: model.craftProfessionId || null,
          recipeRefs: [], range: reach + 2.5, clickRadius: reach + 0.3, interactionPrompt: "Maken", openHours: model.craftHours || "always" }] });
    }
  }
  // Portals (8-11): een model in de wereld; de server onthoudt per speler welke vrij zijn (zie runtime/portal-runtime.js).
  const portals = [];
  for (const portal of game?.portals || []) {
    const entityId = editor ? EDITOR_DOC_PREFIX + "portal:" + portal.portalId : "portal_entity." + portal.portalId;
    entities.push(modelEntity({ id: entityId, label: portal.displayName, modelAssetId: portal.modelAssetId, x: portal.x, y: portal.y, z: portal.z,
      rotationY: portal.rotationY, scale: portal.scale, flagId: editor ? null : portal.flagId, flagOn: portal.flagOn }));
    if (!editor && portal.flagId) flagGates.push({ entityId, npcId: null, flagId: portal.flagId, on: portal.flagOn !== false });
    portals.push(Object.assign({ id: portal.portalId, displayName: portal.displayName, x: Number(portal.x) || 0, y: Number(portal.y) || 0, z: Number(portal.z) || 0,
      rotationY: portal.rotationY, unlockMeters: portal.unlockMeters, interactMeters: portal.interactMeters, arriveMeters: portal.arriveMeters, startUnlocked: portal.startUnlocked === true,
      respawnHere: portal.respawnHere !== false }, portal.flagId ? { flag: { id: portal.flagId, on: portal.flagOn !== false } } : {}));
  }
  // Doorgangen (22-11): twee kanten (A en B), elk met een eigen model. Kevin 23-11: altijd een pijl: groen = je kunt hier
  // door; rood en omgekeerd = kant B van een doorgang die maar één kant op gaat (hier kom je alleen aan). In de editor
  // zonder model een groot rechtop vlak (alleen van voren te zien = de kant waar je aankomt), anders een klein plat
  // pijltje op de grond. De server zet je van de ene kant naar de andere.
  const doorways = [];
  for (const door of game?.doorways || []) {
    // Kevin 24-11: elke kant heet naar waar je heen gaat: zelf ingevuld, anders het deelgebied van de andere kant.
    const sideNames = {
      a: door.a?.name || areaNameAt(source.world, door.b?.x, door.b?.z) || door.displayName,
      b: door.b?.name || areaNameAt(source.world, door.a?.x, door.a?.z) || door.displayName
    };
    for (const side of ["a", "b"]) {
      const end = door[side] || {};
      const entityId = editor ? EDITOR_DOC_PREFIX + "doorway:" + door.doorwayId + (side === "b" ? "#b" : "") : "doorway_entity." + door.doorwayId + "." + side;
      entities.push(Object.assign(modelEntity({ id: entityId, label: sideNames[side] + (editor ? (side === "a" ? " (A)" : " (B)") : ""), modelAssetId: end.modelAssetId, x: end.x, y: end.y, z: end.z,
        rotationY: end.rotationY, scale: end.scale, flagId: editor ? null : door.flagId, flagOn: door.flagOn }),
      // Kevin 23-11: de pijl blijft ook bij een model (klein en plat); het grote vlak alleen in de editor zonder model.
      { doorwayArrow: side === "b" && door.oneWay === true ? "red" : "green", doorwayArrowBig: editor && !end.modelAssetId }));
      if (!editor && door.flagId) flagGates.push({ entityId, npcId: null, flagId: door.flagId, on: door.flagOn !== false });
    }
    doorways.push(Object.assign({ id: door.doorwayId, displayName: door.displayName, useMode: door.useMode, useMeters: door.useMeters, arriveMeters: door.arriveMeters,
      oneWay: door.oneWay === true, keyItemId: door.keyItemId || null, minLevel: door.minLevel || 1, combatBlockSeconds: door.combatBlockSeconds,
      a: { x: Number(door.a?.x) || 0, y: Number(door.a?.y) || 0, z: Number(door.a?.z) || 0, rotationY: Number(door.a?.rotationY) || 0, hasModel: Boolean(door.a?.modelAssetId), name: sideNames.a },
      b: { x: Number(door.b?.x) || 0, y: Number(door.b?.y) || 0, z: Number(door.b?.z) || 0, rotationY: Number(door.b?.rotationY) || 0, hasModel: Boolean(door.b?.modelAssetId), name: sideNames.b } },
    door.flagId ? { flag: { id: door.flagId, on: door.flagOn !== false } } : {}));
  }
  // In de editor: vijand- en grondstofplekken als model (de game toont ze via de vijandenserver).
  if (editor && source.actors) {
    for (const spawn of source.actors.spawns || []) {
      const def = source.actors.archetypes?.[spawn.actorId] || {};
      entities.push(modelEntity({ id: EDITOR_DOC_PREFIX + "actor_spawn:" + spawn.spawnId, label: def.displayName || spawn.actorId, modelAssetId: def.modelAssetId,
        x: spawn.xMm / 1000, z: spawn.zMm / 1000, rotationY: spawn.rotationY, scale: scaleFromBp(def.modelScaleBp), idleClip: def.idleClip || null, wear: def.wear || null }));
    }
    for (const spawn of source.actors.resourceSpawns || []) {
      const def = source.actors.resources?.[spawn.resourceId] || {};
      entities.push(modelEntity({ id: EDITOR_DOC_PREFIX + "resource_spawn:" + spawn.resourceSpawnId, label: def.displayName || spawn.resourceId, modelAssetId: def.modelAssetId,
        x: spawn.xMm / 1000, z: spawn.zMm / 1000, rotationX: spawn.rotationX, rotationY: spawn.rotationY, rotationZ: spawn.rotationZ, scale: scaleFromBp(def.modelScaleBp) }));
    }
  }

  // Quests en gesprekken.
  const npcsById = new Map(npcs.map((npc) => [npc.npcId, npc]));
  // Stap 3: Questgebieden (punten in meters + midden en straal voor de kaart).
  const questAreas = (Array.isArray(game?.questAreas) ? game.questAreas : []).map((area) => {
    const points = Array.isArray(area.points) ? area.points.map((point) => ({ x: Number(point.x), z: Number(point.z) })) : [];
    const cx = points.length ? points.reduce((sum, point) => sum + point.x, 0) / points.length : 0;
    const cz = points.length ? points.reduce((sum, point) => sum + point.z, 0) / points.length : 0;
    const radius = points.length ? Math.max(...points.map((point) => Math.hypot(point.x - cx, point.z - cz))) : 0;
    return { id: area.areaId, displayName: area.displayName || area.areaId, points, center: { x: cx, z: cz }, radius };
  });
  const areasById = new Map(questAreas.map((area) => [area.id, area]));
  const names = { npcs: npcsById, npc: (id) => npcsById.get(id)?.displayName || id, item: itemName, area: (id) => areasById.get(id)?.displayName || id,
    actor: (id) => source.actors?.archetypes?.[id]?.displayName || id, resource: (id) => source.actors?.resources?.[id]?.displayName || id };
  // Oudere builds hebben nog geen stappen in de sectie: die quests worden 1 stap + einde zoals vroeger.
  const legacySteps = (quest) => (quest.goal === "visit"
    ? [{ stepId: "step.visit", kind: "step", title: "", text: "", match: "all", next: ["end"], objectives: [{ objectiveId: "objective.visit", type: "talk", targetId: quest.targetNpcId, npcId: null, amount: 1, role: "required" }] }]
    : [{ stepId: "step.deliver", kind: "step", title: "", text: "", match: "all", next: ["end"], objectives: [{ objectiveId: "objective.deliver", type: "deliver", targetId: quest.itemId, npcId: quest.targetNpcId || quest.giverNpcId, amount: quest.amount || 1, role: "required" }] }])
    .concat([{ stepId: "end", kind: "end", title: "Klaar", text: "", match: "all", next: [], objectives: [] }]);
  // Stap 4: een quest die niet bij een NPC start (item lezen, gebied, vanzelf) heeft geen NPC nodig.
  const questRecords = quests.filter((quest) => (quest.startMode && quest.startMode !== "npc") || npcsById.has(quest.giverNpcId))
    .map((quest) => questRecord(Array.isArray(quest.steps) ? quest : Object.assign({}, quest, { steps: legacySteps(quest) }), names));
  const recordsById = new Map(questRecords.map((record) => [record.id, record]));
  const usable = quests.filter((quest) => recordsById.has(quest.questId));
  const dialogues = npcs.map((npc) => npcDialogue(npc, usable, recordsById));
  const campaigns = Object.assign({}, gameProject.campaigns, { quests: listOf(questRecords), dialogues: listOf(dialogues), questAreas: listOf(questAreas),
    questCount: questRecords.length, dialogueCount: dialogues.length });
  // Stap 9: vlaggen (voor wie) en wat er alleen met een vlag staat. Alleen als er vlaggen zijn.
  const flagList = Array.isArray(game?.flags) ? game.flags : [];
  if (flagList.length || flagGates.length) {
    campaigns.flags = { byId: Object.fromEntries(flagList.map((flag) => [flag.flagId, { id: flag.flagId, displayName: flag.displayName, scope: flag.scope }])), gates: flagGates };
  }

  const playerRules = { id: "player_rules.main", policies: [], byType: {
    player_progression_rules: [{ id: "rules.progression", maxLevel: player.maxLevel, xpCurveRef: PLAYER_XP_CURVE_ID, baseStatBlockRef: PLAYER_STAT_BLOCK_ID }],
    // Healing (2-11): met hoeveel levens/mana je terugkomt en de regels voor regeneratie en effecten.
    death_respawn_rules: [{ id: "rules.respawn", healthRestorePercent: (Number(combat.respawnHealthPct) || 100) / 100,
      manaRestorePercent: (Number.isFinite(Number(combat.respawnManaPct)) ? Number(combat.respawnManaPct) : 100) / 100, staminaRestorePercent: 1 }],
    combat_rules: [{ id: "rules.combat", regenDelayMs: Math.max(0, Number(combat.regenDelayS) || 0) * 1000, effectStacking: combat.effectStacking || "refresh",
      maxEffects: Number(combat.maxEffects) || 8, clearBuffsOnDeath: combat.clearBuffsOnDeath !== false, levelUpRestore: combat.levelUpRestore !== false,
      shieldAutoPct: Number.isFinite(Number(combat.shieldAutoPct)) ? Number(combat.shieldAutoPct) : 25, shieldBackMs: Math.max(1, Number(combat.shieldBackS) || 15) * 1000,
      // Fase 6: schaling (iedereen telt als het level van de vijand) en het schuifje Verschil per level.
      levelScaling: combat.levelScaling !== false, levelDiffPct: Number.isFinite(Number(combat.levelDiffPct)) ? Number(combat.levelDiffPct) : 3,
      levelDiffMaxPct: Number.isFinite(Number(combat.levelDiffMaxPct)) ? Number(combat.levelDiffMaxPct) : 20,
      // Fase 7: de knoppen van Instellingen > Balans (XP-tempo en Terugkomen).
      xpRatePct: balance.xpRatePct, respawnRatePct: balance.respawnRatePct,
      // U3b: blokken en rollen (de game rekent hiermee vooruit, de server beslist).
      moves: moveRulesOf(combat) }],
    // Groep (MMO) (3-11): Instellingen > Groep. Zonder kaart de standaard; server en game lezen dit.
    // Fase 8: geldregels (winkelprijzen, terugkopen, marktbelasting, craftkosten).
    economy_rules: [Object.assign({ id: "rules.economy" }, economy)],
    trade_rules: [Object.assign({ id: "rules.trade" }, trade)],
    party_rules: [Object.assign({ id: "rules.party" }, game?.party || partyValues(null))],
    chat_rules: [Object.assign({ id: "rules.chat" }, game?.chat || chatValues(null))]
  } };
  const modules = hudModules(hud, { currencyIds: currencyList.map((currency) => currency.currencyId),
    hasVendor: npcs.some((npc) => npc.shopOffers.length), hasStation: npcs.some((npc) => npc.crafting) || (game?.placedModels || []).some((model) => model.crafting) });

  const patchZone = (pkg) => (pkg && pkg.zoneId === WORLD_ZONE_ID
    ? Object.assign({}, pkg, { entities: (pkg.entities || []).concat(zoneEntities), questTargets: (pkg.questTargets || []).concat(questTargets) })
    : pkg);
  const zones = gameProject.zones || {};
  const nextZones = Object.assign({}, zones, {
    packages: (zones.packages || []).map(patchZone),
    byId: Object.fromEntries(Object.entries(zones.byId || {}).map(([id, pkg]) => [id, patchZone(pkg)]))
  });
  // Algemene presentatie van interactieve doelen. De runtime meet per doel de echte mesh
  // en telt alleen deze ingestelde marge op; interactieafstand is dus geen klikvlak meer.
  const targetPresentation = {
    hitboxMarginPercent: Math.max(0, Math.min(200, Number(hud.clickAreaExtraPercent) || 0)),
    hitboxMarginMeters: Math.max(0, Math.min(10, Number(hud.clickAreaExtraMeters) || 0)),
    ringsVisible: hud.showWorldRings !== false,
    labelOffsetMeters: Math.max(0, Math.min(10, Number(hud.worldNameOffsetMeters) || 0)),
    labelFontSizePx: Math.max(8, Math.min(48, Number(hud.worldNameFontSizePx) || 13))
  };
  const mapNumber = (value, fallback, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : fallback));
  const mapColor = (value, fallback) => /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value) : fallback;
  const mapShapes = new Set(["dot", "diamond", "square", "triangle", "star", "pin", "portal", "cross", "ring", "arrow"]);
  const mapStyle = (key, fallback) => {
    const shape = String(hud["map" + key + "Icon"] || fallback.shape);
    return {
      label: String(hud["map" + key + "Label"] || fallback.label).slice(0, 40),
      color: mapColor(hud["map" + key + "Color"], fallback.color),
      shape: mapShapes.has(shape) ? shape : fallback.shape,
      showMini: hud["map" + key + "ShowMini"] !== false,
      showBig: hud["map" + key + "ShowBig"] !== false,
      // Kevin 8-11: eigen grootte per icoon (1 = normaal).
      size: mapNumber(hud["map" + key + "SizePct"], 100, 30, 300) / 100,
      // Kevin 8-11: namen naast de iconen per soort (de oude schakelaar "alle namen" blijft ook werken).
      namesMini: hud["map" + key + "NamesMini"] === true,
      namesBig: hud["map" + key + "NamesBig"] === true,
      edgeMini: hud["map" + key + "EdgeMini"] !== undefined ? hud["map" + key + "EdgeMini"] === true : fallback.edgeMini === true,
      // Kevin 24-11: in een andere ruimte (binnen/buiten) het icoon bij de deur.
      door: hud["map" + key + "Door"] !== undefined ? hud["map" + key + "Door"] === true : fallback.door === true
    };
  };
  const mapStyles = {
    self: mapStyle("Self", { label: "Jij", color: "#ffffff", shape: "arrow" }),
    npc: mapStyle("Npc", { label: "NPC's", color: "#ffd34d", shape: "diamond" }),
    enemy: mapStyle("Enemy", { label: "Vijanden", color: "#ff4b4b", shape: "dot" }),
    resource: mapStyle("Resource", { label: "Grondstoffen", color: "#63d65f", shape: "dot" }),
    pickup: mapStyle("Pickup", { label: "Oppakken", color: "#8fe3ff", shape: "dot" }),
    player: mapStyle("Player", { label: "Spelers", color: "#4da3ff", shape: "dot" }),
    party: mapStyle("Party", { label: "Groepsleden", color: "#5ee07a", shape: "dot", door: true }),
    portal: mapStyle("Portal", { label: "Portals", color: "#c77dff", shape: "portal" }),
    portal_locked: mapStyle("PortalLocked", { label: "Portal: nog niet vrij", color: "#8a7d99", shape: "portal" }),
    questgiver_available: mapStyle("QuestgiverAvailable", { label: "Questgever: quest te halen", color: "#ffe08a", shape: "star", edgeMini: true, door: true }),
    questgiver: mapStyle("Questgiver", { label: "Questgever: geen nieuwe quest", color: "#d4a84a", shape: "star" }),
    quest: mapStyle("Quest", { label: "Quest-doel", color: "#ffb020", shape: "star", edgeMini: true, door: true }),
    pin: mapStyle("Pin", { label: "Jouw pin", color: "#ff4fd8", shape: "pin", edgeMini: true, door: true })
  };
  const mapDefaultZoom = { near: 0, normal: 1, far: 2 }[hud.mapMiniDefaultZoom] ?? 1;
  const mapPresentation = {
    minimapVisible: hud.mapMinimapVisible !== false,
    largeStartOpen: hud.mapLargeStartOpen === true,
    shape: hud.mapShape === "square" ? "square" : "round",
    rotate: hud.mapRotate === true,
    allowPin: hud.mapAllowPin !== false,
    clickToMove: hud.mapMiniClickToMove !== false,
    miniShowRegionName: hud.mapMiniShowRegionName !== false,
    bigShowRegionName: hud.mapBigShowRegionName !== false,
    bigShowScale: hud.mapBigShowScale !== false,
    bigShowCoordinates: hud.mapBigShowCoordinates !== false,
    miniSizePx: mapNumber(hud.mapMiniSizePx, 120, 64, 320),
    miniViewportPercent: mapNumber(hud.mapMiniViewportPercent, 22, 10, 40),
    zoomLevels: [
      mapNumber(hud.mapMiniZoomNearMeters, 30, 10, 1000),
      mapNumber(hud.mapMiniZoomNormalMeters, 60, 10, 2000),
      mapNumber(hud.mapMiniZoomFarMeters, 120, 10, 4000)
    ],
    defaultZoomIndex: mapDefaultZoom,
    bigSpanMeters: mapNumber(hud.mapBigSpanMeters, 160, 30, 10000),
    miniIconScale: mapNumber(hud.mapMiniIconScalePct, 100, 40, 250) / 100,
    bigIconScale: mapNumber(hud.mapBigIconScalePct, 80, 40, 250) / 100,
    miniFixedIconSize: hud.mapMiniFixedIconSize !== false,
    bigFixedIconSize: hud.mapBigFixedIconSize !== false,
    miniAreaTextScale: mapNumber(hud.mapMiniAreaTextScalePct, 100, 40, 250) / 100,
    bigAreaTextScale: mapNumber(hud.mapBigAreaTextScalePct, 100, 40, 250) / 100,
    miniShowMarkerNames: hud.mapMiniShowMarkerNames === true,
    bigShowMarkerNames: hud.mapBigShowMarkerNames === true,
    miniMarkerNameSizePx: mapNumber(hud.mapMiniMarkerNameSizePx, 10, 6, 32),
    bigMarkerNameSizePx: mapNumber(hud.mapBigMarkerNameSizePx, 12, 6, 40),
    backgroundColor: mapColor(hud.mapBackgroundColor, "#0b1220"),
    borderColor: mapColor(hud.mapBorderColor, "#b99446"),
    borderWidthPx: mapNumber(hud.mapBorderWidthPx, 3, 0, 12),
    area: {
      label: String(hud.mapAreaLabel || "Gebiedsnamen").slice(0, 40),
      color: mapColor(hud.mapAreaColor, "#f3e2b3"),
      showMini: hud.mapAreaShowMini !== false,
      showBig: hud.mapAreaShowBig !== false
    },
    markerNameColor: mapColor(hud.mapMarkerNameColor, "#ffffff"),
    fogColor: mapColor(hud.mapFogColor, "#05070a"),
    styles: mapStyles
  };
  const ui = Object.assign({}, gameProject.ui, { modules, targetPresentation });
  const nextProject = Object.assign({}, gameProject, { catalogs, campaigns, playerRules, ui, zones: nextZones },
    // U2b (Kevin 2-12): de keuzes van Instellingen > ✂️ Character maken (server controleert, game toont het maakvenster).
    game?.characterLook ? { characterLook: clone(game.characterLook) } : {},
    // M1 (15-12): 🧍 Lichamen (gezichten, kapsels en baarden per lijf).
    Array.isArray(game?.characterBodies) && game.characterBodies.length ? { characterBodies: clone(game.characterBodies) } : {});

  // Itemmeshes zijn zelfstandige assetgebruikers. Een pickup mag niet afhankelijk zijn van
  // een toevallige placed_model-instantie met hetzelfde GLB; anders wordt hij een placeholder
  // zodra die losse wereldplaatsing verdwijnt.
  const modelIds = Array.from(new Set(entities.map((entity) => entity.modelAssetId)
    .concat(flyers.map((flyer) => flyer.modelAssetId))
    .concat(flyers.map((flyer) => flyer.soundAssetId))
    .concat(flyers.flatMap((flyer) => (Array.isArray(flyer.route) ? flyer.route.map((point) => point.sound) : [])))
    .concat(Object.values(items).map((item) => item?.worldModelAssetId))
    // Uitrusting U1b: het model in de hand (als dat anders is dan op de grond).
    .concat(Object.values(items).map((item) => item?.bodyModelAssetId))
    // M2: de versie van elk kledingstuk voor de andere lichamen (Vrouw_IJzer_Borst).
    .concat(Object.values(items).flatMap((item) => Object.values(item?.bodyModels || {})))
    // Stap 4 (HUD): eigen iconen van items en valuta (plaatjes in de tas).
    .concat(Object.values(items).map((item) => item?.iconAssetId))
    // Healing (2-11): icoontjes van effecten (items en aanvallen) in de HUD.
    .concat(Object.values(items).map((item) => item?.effectIconAssetId))
    .concat(Object.values(source.actors?.abilities || {}).map((ability) => ability?.effectIconAssetId))
    .concat(currencyList.map((currency) => currency.iconAssetId))
    // 5-11: plaatjes in het startvenster van quests.
    .concat(quests.map((quest) => quest?.imageAssetId))
    // Kevin 23-11: de textuur van een 🧱 Muur en van zijn ramen.
    .concat((world.walls || []).flatMap((wall) => [wall?.textureAssetId, wall?.topTextureAssetId, wall?.windowTextureAssetId].concat((wall?.decos || []).map((deco) => deco?.textureAssetId))))
    .concat((player.classes || []).flatMap((entry) => entry.models || []))
    // U2b: gezichten, kapsels en baarden van Character maken.
    .concat(["faces", "hair", "beards"].flatMap((list) => game?.characterLook?.[list] || []))
    .concat((game?.characterBodies || []).flatMap((body) => [body.modelAssetId].concat(body.faces || [], body.hair || [], body.beards || [])))
    // M4: het gezicht, kapsel en de baard van een NPC.
    .concat(npcs.flatMap((npc) => ["face", "hair", "beard"].map((key) => npc.wear?.look?.[key])))
    // M5: en van een vijand.
    .concat(Object.values(source.actors?.archetypes || {}).flatMap((def) => ["face", "hair", "beard"].map((key) => def?.wear?.look?.[key])))
    // Audio ronde 1 (Kevin 20-12): de bestanden van geluidsprofielen en geluiden.
    .concat(sfxAssetIds(game?.sfx)).filter(Boolean)));
  const known = new Map((world.assets || []).map((asset) => [asset.id, asset]));
  // Paden van thumbnails kunnen na een import/migratie wijzigen zonder dat de
  // game opnieuw gepubliceerd hoeft te worden. Ververs daarom alle gebruikte
  // assets uit de bibliotheek; de originele sourcePath blijft de renderbron.
  const usedAssetIds = Array.from(new Set(Array.from(known.keys()).concat(modelIds)));
  if (usedAssetIds.length && options.assetService) {
    for (const asset of options.assetService.manifestForIds(usedAssetIds)) known.set(asset.id, asset);
  }
  const worldMusic = source.worldMusic || null;
  // Alleen vaste modelplaatsingen; spelers/NPC's en scatter houden hun straal.
  for (const entity of entities) {
    if (!entity.solid || entity.walkable || !(entity.id.startsWith("placed.") || entity.id.startsWith(EDITOR_DOC_PREFIX + "placed_model:"))) continue;
    const shape = options.assetService?.modelCollisionForAsset?.(known.get(entity.modelAssetId));
    const points = transformModelCollision(shape, entity.transform);
    if (points?.length >= 3) entity.collisionPoints = points;
  }
  return Object.assign({}, world, {
    gameProject: nextProject,
    zones: nextZones,
    zonePackage: patchZone(world.zonePackage),
    entities: (world.entities || []).concat(entities),
    assets: Array.from(known.values()),
    worldMusic: worldMusic && worldMusic.url ? { assetId: worldMusic.assetId, url: worldMusic.url } : null,
    // Portals (8-11): plekken en regels (Instellingen > Portals). Zonder portals: lege lijst en de standaardregels.
    portals,
    // Doorgangen (22-11): kant A en kant B per doorgang (zie runtime/doorway-runtime.js).
    doorways,
    flyers,
    // Audio ronde 1 (Kevin 20-12): geluidsprofielen en geluiden met paden (null = geen).
    sfx: sfxWithUrls(game?.sfx, known),
    // Werkbank Fase 10 (10b): verhalen (titel, tekst, kopje) en de modellen waarop je ze leest.
    lore: Object.fromEntries((game?.lore || []).map((entry) => [entry.loreId, { title: entry.title, text: entry.text, category: entry.category }])),
    readables,
    portalRules: game?.portalRules || null,
    // U2b-2: plek van het kiesscherm (null = de startplek).
    characterStage,
    // Verbinding (3-11): Instellingen > Verbinding (MMO). Zonder kaart: null = de standaard van game en server.
    mmo: Object.assign({}, world.mmo || {}, { network: game?.network || null }),
    // Water (lopen) (3-11): Instellingen > Water (lopen). Zonder kaart: null = de standaard van de loopregels.
    terrain: Object.assign({}, world.terrain || {}, { waterWalk: game?.waterWalk || null }),
    // Stap 4 (HUD): fog of war op de minimap. De server onthoudt per speler welke vakjes van 8 m ontdekt zijn.
    minimap: editor ? world.minimap : Object.assign({}, world.minimap || {}, { game: Object.assign({}, world.minimap?.game || {}, {
      enabled: true, sourceMinimapId: "world", areaLabels: areaLabels(source.world), ...indoorMinimap(source.world, game?.doorways || []),
      clickToMove: hud.mapMiniClickToMove !== false,
      questArrowDistanceMeters: fogPercent(hud.questArrowDistanceMeters, 200, 2000),
      presentation: mapPresentation,
      fogOfWar: { enabled: hud.fogOfWar !== false, cellSize: FOG_CELL_M, revealRadius: Math.max(1, Math.min(64, Math.round((Number(hud.fogRevealMeters) || 40) / FOG_CELL_M))),
        // Kevin 24-11: binnen fijne vakjes van 1 m, eigen zicht, alleen in de kamer waar je bent.
        indoor: { cellSize: 1, revealRadius: Math.max(1, Math.min(40, Math.round(Number(hud.fogRevealIndoorMeters) || 6))) },
        fogColor: mapPresentation.fogColor, fogOpacity: fogPercent(hud.fogDarkness, 100) / 100, fogFeatherRadius: fogPercent(hud.fogFadeMeters, 8, 64) / FOG_CELL_M,
        revealShape: "circle", saveIntervalMs: 1000, movementThreshold: 1 }
    }) })
  });
}

// Audio ronde 1 (Kevin 20-12): alle asset-ids in de geluidsprofielen en geluiden.
function sfxAssetIds(sfx) {
  if (!sfx) return [];
  return Object.values(sfx.profiles || {}).flatMap((profile) => Object.values(profile.rows || {}).flat()
    .concat(Object.values(profile.surfaces || {}).flat()))
    .concat(Object.values(sfx.sounds || {}).flatMap((sound) => sound.files || []))
    .concat(Object.values(sfx.ui?.rows || {}).flat());
}

// Zelfde vorm, maar de bestanden als pad (sourcePath) in plaats van asset-id; onbekende bestanden vallen weg.
export function sfxWithUrls(sfx, known) {
  if (!sfx) return null;
  const urls = (list) => (Array.isArray(list) ? list : []).map((assetId) => known.get(assetId)?.sourcePath || null).filter(Boolean);
  const profiles = {};
  for (const [id, profile] of Object.entries(sfx.profiles || {})) {
    const rows = {};
    for (const [stateName, list] of Object.entries(profile.rows || {})) { const found = urls(list); if (found.length) rows[stateName] = found; }
    profiles[id] = Object.assign({}, profile, { rows });
    // Audio A2: stappen per ondergrond.
    if (profile.surfaces) {
      const surfaces = {};
      for (const [ref, list] of Object.entries(profile.surfaces)) { const found = urls(list); if (found.length) surfaces[ref] = found; }
      if (Object.keys(surfaces).length) profiles[id].surfaces = surfaces; else delete profiles[id].surfaces;
    }
  }
  const sounds = {};
  for (const [id, sound] of Object.entries(sfx.sounds || {})) sounds[id] = Object.assign({}, sound, { files: urls(sound.files) });
  const out = { profiles, sounds, bodies: Object.assign({}, sfx.bodies), npcs: Object.assign({}, sfx.npcs), actors: Object.assign({}, sfx.actors),
    abilities: Object.assign({}, sfx.abilities) };
  if (sfx.ground) out.ground = JSON.parse(JSON.stringify(sfx.ground));
  if (sfx.items) out.items = Object.assign({}, sfx.items);
  // Audio A4: knopgeluiden.
  if (sfx.ui) {
    const rows = {};
    for (const [moment, list] of Object.entries(sfx.ui.rows || {})) { const found = urls(list); if (found.length) rows[moment] = found; }
    if (Object.keys(rows).length) out.ui = Object.assign({}, sfx.ui, { rows });
  }
  return out;
}
