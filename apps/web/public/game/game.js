import { createGkWorldRuntime } from "../shared/world-runtime.js?v=20261222-a4";
import { HEADWEAR_OFF, gearFromItems } from "../shared/equipment-attach.js?v=20261215-m2";
import { lookGear, lookKey, withLookGear } from "../shared/character-look.js?v=20261215-m1";
import { nextPlayerRouteWaypoint } from "../shared/player-path-client.js?v=20261209-pad1";
import { normalizeWorldSettingsPreset, worldSettingsPresetValues, mmoNetworkPresetValues } from "../shared/node-types.js?v=20261106-perf1";
import { shouldApplyServerPosition as shouldApplyServerRevision } from "../shared/revision-guard.js?v=20260708-mmo02-fix3";
import { JOIN_TICKET_PATH, PROTOCOL_NAME, PROTOCOL_VERSION, WS_PATH } from "../shared/protocol-v1.js?v=20261025-f2-client1";
import { acknowledgeBufferedInputs, appendBufferedInput, boundRemoteInterpolationSamples, replayBufferedInputs } from "./netcode.js?v=20261119-movement2";
import { createWorldMusic, MUSIC_STATES } from "./world-audio.js?v=20261222-a4";
import { createWorldSounds } from "./world-sounds.js?v=20261222-a4";
import { createGameSfx, sfxProfileFor, sfxUrls, stepSurfaceAt } from "./game-sfx.js?v=20261222-a5";
import { terrainPaintAt, waterContains } from "../shared/terrain.js";
import { pointInPolygon2D } from "../shared/movement-kernel.js";
import { createActorPresentation } from "./actor-presentation.js?v=20261222-a4";
import { createGkHud } from "./hud/gk-hud.js?v=20261222-a5";
import { dayNightState, mixColor } from "../shared/day-night.js?v=20261115-fase10";
import { node05ActionBody, node05OperationId } from "./node05-request.js?v=20261113-fase8d";
import {
  worldToMinimapPoint,
  resolveMinimapPoint,
  drawTriangleMarker,
  drawDotMarker,
  drawDiamondMarker,
  drawSquareMarker,
  drawCrossMarker,
  drawStarMarker,
  drawMarkerLabel,
  drawViewportCone,
  worldHeadingToMinimapRotation,
  createMinimapView,
  clampMinimapView,
  minimapViewBounds,
  attachMinimapInteractions,
  minimapEntityRole,
  minimapPhysicalMarkerKey
} from "../shared/minimap-utils.js?v=20261008-minimap-roles1";

const canvas = document.querySelector("#gameCanvas");
const hud = document.querySelector("#hud");
const gameRoot = document.querySelector("#gameRoot");
const defeatOverlay = document.querySelector("#defeatOverlay");
const overlay = document.querySelector("#gameOverlay");
const overlayText = document.querySelector("#overlayText");
// Stap 4: de nieuwe HUD (hud/gk-hud.js), zie ensureGkHud() onderaan.
let gkHud = null;
let gkHudPixels = 1; // Instellingen > Scherpte (0.7 / 1 / 1.5 / 2)
let gkHudLamps = 0; // Instellingen > Lampen tegelijk (0 = alle)
let gkHudRealLamps = 3; // Instellingen > Echte lampen (0-4)
let gkHudFeet = 15; // Instellingen > Voeten op de grond (meter, 0 = uit)
let gkHudMerge = true; // U5: Instellingen > Uitrusting samenvoegen (aan/uit, om te vergelijken)
let gkHudBlobs = true; // U5c: Instellingen > Schaduw van anderen (vlekje of echt)
let gkHudGearRange = 40; // U5: Instellingen > Wapens van anderen tot (meter, 0 = altijd)
let gkHudShadow = 20; // Kevin 2-12: Instellingen > Schaduw tot (meter, 0 = geen schaduw)
let gkHudDownload = 0; // Kevin 9-12: Instellingen > Spelbeeld > Downloaden tot (meter, gaat voor de editor; 0 = zoals de editor)
let gkHudTrees = 0; // Kevin 2-12: Instellingen > Bomen en objecten tot (meter, gaat voor de editor; 0 = zoals de editor)
let gkHudFull = 0; // Kevin 2-12: Instellingen > Spelers volledig (zoveel andere spelers helemaal, de rest een plaatje; 0 = zoals de editor)
let gkHudView = 0; // Kevin 2-12: Instellingen > Mist en zicht tot (meter, gaat voor de editor; 0 = zoals de editor)
let gkPlayerPortrait = null; // Kevin 1-12: plaatje van je character met uitrusting (portret linksboven)
const gkHudDebug = { on: false, slot: null, detail: false };
const gkHudCache = { assets: null, assetMap: new Map(), modulesSource: null, modules: null, targetsAt: 0, targets: [] };

// FIX-5 authoritative movement / rubberband prevention. See README/fases/MMO-01-FIX-5-*.md.
const OWN_SMALL_CORRECTION_THRESHOLD = 1.0;
const OWN_HARD_CORRECTION_THRESHOLD = 3.0;
// FIX-10: reconciliation van de eigen speler. Afwijkingen kleiner dan de
// deadzone worden genegeerd; grotere afwijkingen worden als correctievector
// opgeslagen en per movement-tick geleidelijk weggesmeerd i.p.v. gesnapt.
const OWN_PREDICTION_DEADZONE = 0.35;
const OWN_CORRECTION_BLEND_MS = 300;
const OWN_CORRECTION_BLEND_RATE = 0.393;
const OWN_KEEP_PREDICTION_DURING_INPUT = true;
const OWN_ACTIVE_CORRECTION_MAX_UNITS = 0.08;
const OWN_CORRECTION_MERGE_FACTOR = 0.35;
const OWN_POST_INPUT_HOLD_MS = 650;
const OWN_STOP_RESYNC_MAX_UNITS = 40;
const REMOTE_HARD_CORRECTION_THRESHOLD = 5.0;
const OWN_RECONCILE_MS = 120;
const REMOTE_RECONCILE_MS = 100;
const REMOTE_TELEPORT_DISTANCE = 5.0;
const SERVER_TICK_RATE_HZ = 30;
const SNAPSHOT_RATE_HZ = 20;
const INPUT_SEND_RATE_HZ = 30;
const REMOTE_INTERPOLATION_BASE_DELAY_MS = 200;
const REMOTE_INTERPOLATION_MIN_DELAY_MS = 160;
const REMOTE_INTERPOLATION_MAX_DELAY_MS = 280;
const REMOTE_INTERPOLATION_BUFFER_LIMIT = 32;
const REMOTE_INTERPOLATION_SAMPLE_TTL_MS = 2000;
const REMOTE_INTERPOLATION_MAX_EXTRAPOLATION_MS = 80;
const WS_STATUS_HYSTERESIS_MS = 250;
const MMO_READY_TIMEOUT_MS = 12000;
const CLIENT_PING_INTERVAL_MS = 2000;
const PING_SAMPLE_WINDOW_SIZE = 20;
const MOVE_SEND_INTERVAL_MS = 33; // Throttle input/network sync to ~30 Hz.
const DEFAULT_MMO_NETWORK_SETTINGS = {
  enabled: true,
  networkPreset: "custom",
  serverTickRateHz: SERVER_TICK_RATE_HZ,
  snapshotRateHz: SNAPSHOT_RATE_HZ,
  inputSendRateHz: INPUT_SEND_RATE_HZ,
  moveSendIntervalMs: MOVE_SEND_INTERVAL_MS,
  predictionEnabled: true,
  reconciliationEnabled: true,
  ownPredictionDeadzone: OWN_PREDICTION_DEADZONE,
  ownCorrectionBlendMs: OWN_CORRECTION_BLEND_MS,
  ownCorrectionBlendRate: OWN_CORRECTION_BLEND_RATE,
  ownSmallCorrectionThreshold: OWN_SMALL_CORRECTION_THRESHOLD,
  ownHardCorrectionThreshold: OWN_HARD_CORRECTION_THRESHOLD,
  ownKeepPredictionDuringInput: OWN_KEEP_PREDICTION_DURING_INPUT,
  ownActiveCorrectionMaxUnits: OWN_ACTIVE_CORRECTION_MAX_UNITS,
  ownCorrectionMergeFactor: OWN_CORRECTION_MERGE_FACTOR,
  ownPostInputHoldMs: OWN_POST_INPUT_HOLD_MS,
  ownStopResyncMaxUnits: OWN_STOP_RESYNC_MAX_UNITS,
  remoteInterpolationBaseDelayMs: REMOTE_INTERPOLATION_BASE_DELAY_MS,
  remoteInterpolationMinDelayMs: REMOTE_INTERPOLATION_MIN_DELAY_MS,
  remoteInterpolationMaxDelayMs: REMOTE_INTERPOLATION_MAX_DELAY_MS,
  remoteMaxExtrapolationMs: REMOTE_INTERPOLATION_MAX_EXTRAPOLATION_MS,
  readyTimeoutMs: MMO_READY_TIMEOUT_MS,
  wsStatusHysteresisMs: WS_STATUS_HYSTERESIS_MS,
  clientPingIntervalMs: CLIENT_PING_INTERVAL_MS,
  showHealthPing: true,
  showHealthTps: true,
  showHealthMspt: true,
  showHealthCpu: true,
  showHealthGpu: true,
  showHealthPacketLoss: true
};
const CLICK_MOVE_START_RADIUS = 0.04;
// Zelfde aankomstregel als de server (simulatePlayerTick): binnen 0,15 van het klikpunt is aangekomen.
// Client en server eindigen zo op hetzelfde punt en er is na een klik niets te corrigeren.
const CLICK_MOVE_ARRIVAL_RADIUS = 0.15;
const PORTAL_SERVER_RANGE_WAIT_MS = 4000;
const LORE_SERVER_RANGE_WAIT_MS = 4000;
// De server telt een looppunt als bereikt binnen 0,15. Een actie op afstand start daarom pas als de client
// duidelijk binnen bereik is, zodat ook de server (die naar dezelfde plek loopt) binnen bereik eindigt.
const PENDING_ACTION_RANGE_MARGIN = 0.4;
const IDLE_SETTLE_RECONCILE_MS = 120;
const CLICK_MOVE_SELF_RADIUS_MULTIPLIER = 1.35;
const CLICK_MOVE_BLOCKED_RADIUS = 0.015;
const CLICK_MOVE_BLOCKED_TIMEOUT_MS = 420;
const LOCAL_COLLISION_STOP_DELAY_MS = 120;
// Langere pauzes (tab op de achtergrond) worden apart afgehandeld; tot 1 s rekent de client de tijd volledig in.
const MAX_MOVEMENT_FRAME_DELTA_SECONDS = 1;
const WS_CONNECT_TIMEOUT_MS = 4000;
const DEBUG_HUD_COLLAPSED_REFRESH_MS = 100;
const DEBUG_HUD_EXPANDED_REFRESH_MS = 250;
const NODE03_PENDING_TARGET_ACTION_TTL_MS = 15000;
const NODE03_PENDING_TARGET_ACTION_DELAY_MS = 140;
const POINTER_HOLD_RELEASE_THRESHOLD_MS = 180;
const POINTER_DRAG_THRESHOLD_PX = 6;
const CLIENT_NET_STORAGE_KEY = "gk:mmo01:movement-net";
const ANIMATION_STATES = new Set(["idle", "walk", "run"]);
const NODE03_HUD_TYPES = new Set([
  "hud_bar",
  "hotbar_hud",
  "xp_hud",
  "inventory_hud",
  "equipment_hud",
  "wallet_hud",
  "death_respawn_hud",
  "interaction_hud"
]);
const NODE04_HUD_TYPES = new Set([
  "quest_tracker_hud",
  "dialogue_hud",
  "notification_hud"
]);
const NODE05_HUD_TYPES = new Set([
  "party_hud",
  "vendor_hud",
  "crafting_hud",
  "trade_hud",
  "market_hud",
  "mail_hud"
]);
// 5-zone HUD layout: "left" and "right" are full-height side columns; "top" and
// "bottom" float in the band between them (auto-height, own width insets); "center"
// fills whatever space is left. Replaces the old 9-cell (3x3) grid model.
const GAME_HUD_ANCHORS = ["left", "top", "center", "bottom", "right"];
const GAME_HUD_ANCHOR_SET = new Set(GAME_HUD_ANCHORS);
const NODE03_DEFAULT_HUD_ANCHORS = {
  hud_bar: "top",
  hotbar_hud: "bottom",
  xp_hud: "bottom",
  inventory_hud: "right",
  equipment_hud: "right",
  wallet_hud: "right",
  interaction_hud: "right",
  death_respawn_hud: "center"
};
const NODE04_DEFAULT_HUD_ANCHORS = {
  quest_tracker_hud: "left",
  dialogue_hud: "center",
  notification_hud: "top"
};
const NODE05_DEFAULT_HUD_ANCHORS = {
  party_hud: "left",
  vendor_hud: "right",
  crafting_hud: "right",
  trade_hud: "center",
  market_hud: "left",
  mail_hud: "left"
};
const GAME_HUD_STORAGE_VERSION = 3;
const GAME_HUD_MIN_PANEL_WIDTH_PCT = 6;
const GAME_HUD_MIN_PANEL_HEIGHT_PCT = 4;
const GAME_HUD_DEFAULT_FLOAT_WIDTH_PCT = 22;
const GAME_HUD_DEFAULT_FLOAT_HEIGHT_PCT = 12;
const GAME_HUD_PANEL_SCALE_STEP = 0.1;
const GAME_HUD_COL_MIN_PCT = 10;
const GAME_HUD_CENTER_MIN_PCT = 16;
const GAME_HUD_EDGE_MIN_HEIGHT_PX = 40;
const GAME_HUD_EDGE_MAX_INSET_PCT = 45;
const GAME_HUD_DOCK_STACK_MIN_PCT = 1;
const GAME_HUD_OUTER_GAP_MAX_PX = 64;
const GAME_HUD_SCROLL_RENDER_HOLD_MS = 1200;
const GAME_HUD_PANEL_ORDER_SCALE = 100;
const GAME_HUD_PROFILE_IDS = ["default_desktop", "default_mob", "desktop", "mob"];
const GAME_HUD_DEFAULT_PROFILE_IDS = new Set(["default_desktop", "default_mob"]);
const GAME_HUD_PROFILE_LABELS = Object.freeze({
  default_desktop: "Default Desktop",
  default_mob: "Default Mobiel",
  desktop: "Desktop",
  mob: "Mobiel"
});
// Pointer must move this far from a tab-pill pointerdown before it counts as a
// drag (reorder/move/detach) instead of a plain click (switch active tab).
const GAME_HUD_TAB_DRAG_THRESHOLD_PX = 5;
const GAME_HUD_DEFAULT_GRID = Object.freeze({
  columns: { left: 14.5, right: 15 },
  edges: {
    top: { heightPx: null, insetLeft: 36, insetRight: 36 },
    bottom: { heightPx: null, insetLeft: 32, insetRight: 32 }
  },
  gap: 14,
  outerGap: 12,
  panelOpacity: 0.66,
  // groups: dragging one panel onto another tabs the two together (see
  // gameHudGroupsMap/createGameHudGroup); no dock-wide mode toggle anymore.
  groups: {}
});
const GAME_HUD_PROFILE_GRID_DEFAULTS = Object.freeze({
  default: GAME_HUD_DEFAULT_GRID,
  default_desktop: GAME_HUD_DEFAULT_GRID,
  desktop: GAME_HUD_DEFAULT_GRID,
  default_mob: Object.freeze({
    columns: { left: 28, right: 28 },
    edges: {
      top: { heightPx: null, insetLeft: 8, insetRight: 8 },
      bottom: { heightPx: null, insetLeft: 8, insetRight: 8 }
    },
    gap: 8,
    outerGap: 8,
    panelOpacity: 0.72,
    groups: {}
  }),
  mob: Object.freeze({
    columns: { left: 28, right: 28 },
    edges: {
      top: { heightPx: null, insetLeft: 8, insetRight: 8 },
      bottom: { heightPx: null, insetLeft: 8, insetRight: 8 }
    },
    gap: 8,
    outerGap: 8,
    panelOpacity: 0.72,
    groups: {}
  })
});
const GAME_HUD_DEFAULT_TAB_GROUPS = Object.freeze([
  Object.freeze({ anchor: "left", nodeTypes: ["market_hud", "party_hud", "mail_hud"], activeNodeType: "market_hud" }),
  Object.freeze({ anchor: "right", nodeTypes: ["inventory_hud", "equipment_hud", "vendor_hud", "crafting_hud"], activeNodeType: "crafting_hud" })
]);

function createClientSessionId() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
  } catch {}
  return "client_" + Math.random().toString(36).slice(2, 12);
}

function loadPersistedNetState() {
  const fallback = {
    clientSessionId: createClientSessionId(),
    nextInputSeq: 1,
    lastAckedInputSeq: 0,
    controllerEpoch: 0
  };
  try {
    const raw = window.sessionStorage.getItem(CLIENT_NET_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) || {};
    const clientSessionId = typeof parsed.clientSessionId === "string" && parsed.clientSessionId.trim()
      ? parsed.clientSessionId.trim().slice(0, 128)
      : fallback.clientSessionId;
    const nextInputSeq = Math.max(1, Math.floor(Number(parsed.nextInputSeq) || 0));
    const lastAckedInputSeq = Math.max(0, Math.floor(Number(parsed.lastAckedInputSeq) || 0));
    const controllerEpoch = Math.max(0, Math.floor(Number(parsed.controllerEpoch) || 0));
    return {
      clientSessionId: clientSessionId,
      nextInputSeq: nextInputSeq,
      lastAckedInputSeq: lastAckedInputSeq,
      controllerEpoch: controllerEpoch
    };
  } catch {
    return fallback;
  }
}

function persistNetState() {
  try {
    window.sessionStorage.setItem(CLIENT_NET_STORAGE_KEY, JSON.stringify({
      clientSessionId: state.net.clientSessionId,
      nextInputSeq: state.net.nextInputSeq,
      lastAckedInputSeq: state.net.lastAckedInputSeq,
      controllerEpoch: state.net.controllerEpoch
    }));
  } catch {}
}

const persistedNetState = loadPersistedNetState();

// active/client.json en builds/:id/client.json bevatten voor de actieve build
// hetzelfde clientpakket. Deel die response tussen minimap/projectmetadata en
// actor-presentatie; bij een gepinde oudere build valt actor-presentatie terug
// op de expliciete build-URL.
let canonicalClientBuildId = null;
let canonicalClientWorld = null;
let canonicalClientPayloadPromise = null;

function fetchActiveCanonicalClientPayload() {
  if (!canonicalClientPayloadPromise) {
    canonicalClientPayloadPromise = (async function () {
      const response = await fetch("/api/authoring/active/client.json", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })();
    canonicalClientPayloadPromise.catch(function () {
      canonicalClientPayloadPromise = null;
    });
  }
  return canonicalClientPayloadPromise;
}

// Fase 05: vijanden en grondstoffen uit de canonieke build (server stuurt actor:snapshot / actor:event).
const actorPresentation = createActorPresentation({
  classId: function () { return state.player?.selectedCharacterId || null; },
  fetchJson: async function (url) {
    const buildMatch = /^\/api\/authoring\/builds\/(b_[0-9a-f]{24})\/client\.json$/.exec(String(url || ""));
    if (buildMatch) {
      try {
        const activePayload = await fetchActiveCanonicalClientPayload();
        if (activePayload?.buildId === buildMatch[1]) return activePayload;
      } catch {
        // De expliciete build-URL hieronder blijft de veilige fallback.
      }
    }
    const response = await gameFetch(url, { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  },
  onDefinitions: function () { syncRuntimeTargets(); }
});
let actorHitRefreshAt = 0;

function handleActorMessage(message) {
  if (message.type === "actor:snapshot") {
    if (actorPresentation.applySnapshot(message)) syncRuntimeTargets();
    // Fase 6: een rode cirkel die al loopt (je kwam net binnen of verbond opnieuw): [x, z, straal, ms tot de klap].
    for (const entry of Array.isArray(message.actors) ? message.actors : []) {
      if (Array.isArray(entry?.sl)) showSlamZone(String(entry.id), entry.sl[0], entry.sl[1], entry.sl[2], entry.sl[3], false);
    }
    return true;
  }
  if (message.type !== "actor:event") return false;
  // Stap 8: een NPC die je begeleidt zegt iets (ballon boven zijn hoofd en een regel in de chat).
  if (message.e === "say") {
    // Kevin 16-11: een zin op een routepunt (rt) komt alleen in de chat als je dichtbij bent; het wolkje zie je altijd.
    const here = state.predictedPosition;
    const far = message.rt === 1 && (!here || Math.hypot(num(message.x, 0) - num(here.x, 0), num(message.z, 0) - num(here.z, 0)) > 25);
    if (gkHud && typeof gkHud.npcSay === "function") gkHud.npcSay(String(message.id || ""), String(message.text || ""), String(message.name || "") || actorPresentation.nameOf(message.id), far);
    return true;
  }
  if (message.e === "sound") { playActorPointSound(message); return true; }
  // U3b: een andere speler blokt of rolt.
  if (message.e === "pmove") { handlePlayerMoveFx(message); return true; }
  // U3b: ontweken (rollend): geen schade, geen schrik; alleen een woordje boven je hoofd.
  // Kevin 21-12: een vijand haalt uit. De klap (met blok of rol) komt pas na ms; nu de animatie en zijn zwaai-geluid.
  if (message.e === "swing") {
    actorPresentation.applyEvent(message);
    state.runtime?.playActionAnimation?.(String(message.id), "attack", {});
    playAbilitySounds(message.ab || null, String(message.id), null, { releaseMs: Number(message.ms) || 0, hit: false });
    return true;
  }
  if (message.e === "attack" && message.dg === 1 && message.target) {
    if (message.sw !== 1) state.runtime?.playActionAnimation?.(String(message.id), "attack", {});
    if (gkHud) gkHud.worldFloat(String(message.target) === String(state.player?.id || "") ? "self" : "player:" + message.target, "Ontweken", "skill");
    return true;
  }
  if (message.e === "attack" && Number(message.st) > 0 && message.target) {
    if (String(message.target) === String(state.player?.id || "")) applyOwnStun(message.st);
    else showRemoteStun(message.target, message.st);
  }
  // Fase 6: de grote klap van een groepsbaas. Eerst de rode cirkel (slam), dan de klap (slamhit); verslagen = cirkel weg.
  if (message.e === "slam") {
    if (message.off === 1) state.runtime?.hideDangerZone?.(String(message.id), false);
    else showSlamZone(String(message.id), message.x, message.z, message.r, message.ms, true);
    return true;
  }
  if (message.e === "slamhit") {
    state.runtime?.hideDangerZone?.(String(message.id), true);
    return true;
  }
  if (message.e === "death") state.runtime?.hideDangerZone?.(String(message.id), false);
  // Kevin 30-11: Moment van de klap van een vaardigheid: getal en flits pas als de animatie zover is; bij een ring pas als de
  // hartslag bij die vijand is. Tot dan houdt de vijand zijn levens en valt hij nog niet om.
  const byPlayer = (message.e === "hit" || message.e === "death") && message.by && !String(message.by).startsWith("actor:");
  const releaseDelay = byPlayer ? abilityReleaseMs(message.ab) : 0;
  const impactDelay = byPlayer ? releaseDelay + (Number(state.runtime?.combatImpactMs?.({
    from: String(message.by) === String(state.player?.id || "") ? "self" : "player:" + message.by, to: String(message.id),
    style: actorPresentation.ability(message.ab)?.animStyle || "slash", ringRadius: abilityRingRadius(message.ab) })) || 0) : 0;
  if (impactDelay > 0) actorPresentation.holdFor(message.id, impactDelay);
  if (actorPresentation.applyEvent(message)) syncRuntimeTargets();
  // Fase 5: de animatie van een klap (speler op vijand, of vijand op speler).
  if ((message.e === "hit" || message.e === "death") && message.by && !String(message.by).startsWith("actor:")) {
    // Kevin 10-11: geraakt door de ring van een aanval = alleen een flits bij die vijand.
    // Kevin 30-11: zonder eigen animatie (de buur slaat niet zelf); de flits komt als de hartslag van de ring er is.
    if (message.sp === 1) { if (state.runtime && typeof state.runtime.playCombatFx === "function") state.runtime.playCombatFx({ to: String(message.id), tone: "damage", delayMs: releaseDelay,
      ringRadius: abilityRingRadius(message.ab), pulseFrom: String(message.by) === String(state.player?.id || "") ? "self" : "player:" + message.by }); }
    else playCombatFxFor(String(message.by), String(message.id), message.ab || null, message.sk === 1, message.sb === 1, "damage");
  } else if (message.e === "attack" && message.target && state.runtime && typeof state.runtime.playCombatFx === "function") {
    const target = String(message.target);
    state.runtime.playCombatFx({ from: String(message.id), to: target === state.player?.id ? "self" : target.startsWith("actor:") ? target : "player:" + target,
      style: "slash", tone: "damage", targetAnimation: message.defeated ? "death" : message.bl === 1 || Number(message.st) > 0 ? "none" : "hit",
      animateFrom: message.sw === 1 ? false : undefined });
    const targetKey = target === state.player?.id ? "self" : target.startsWith("actor:") ? target : "player:" + target;
    if (message.bl === 1 && typeof state.runtime.characterSound === "function") state.runtime.characterSound(targetKey, "block");
    // Kevin 21-12: pas vlak voor de klap geblokt = meer tegengehouden; dat zie je even boven je hoofd.
    if (message.bl === 1 && Number(message.pb) > 0 && gkHud && targetKey === "self") gkHud.worldFloat("self", "🛡️ " + Math.round(Number(message.pb)) + "%", "skill");
  }
  // Kevin 10-11: word je aangevallen en sla je zelf nog niemand, dan sla je vanzelf terug.
  if (message.e === "attack" && message.target && String(message.target) === String(state.player?.id || "") && !message.defeated) retaliateAgainst(String(message.id));
  // Healing (2-11): kleine zwevende getallen boven de vijand (schade rood, genezen groen) en boven andere spelers.
  // Kevin 30-11: wat het blauwe schild opving (pas als de klap er is).
  if (gkHud && Number(message.sa) > 0 && (message.e === "hit" || message.e === "death")) {
    const id = message.id;
    const text = "-" + Math.round(Number(message.sa)) + " 🛡️";
    if (impactDelay > 0) window.setTimeout(() => gkHud.worldFloat(id, text, "skill"), impactDelay);
    else gkHud.worldFloat(id, text, "skill");
  }
  if (gkHud && Number(message.amount) > 0) {
    if ((message.e === "hit" || message.e === "death") && impactDelay > 0) {
      const id = message.id;
      const text = "-" + Math.round(Number(message.amount));
      window.setTimeout(() => gkHud.worldFloat(id, text, "dmg"), impactDelay);
    } else if (message.e === "hit" || message.e === "death") gkHud.worldFloat(message.id, "-" + Math.round(Number(message.amount)), "dmg");
    else if (message.e === "heal") gkHud.worldFloat(message.id, "+" + Math.round(Number(message.amount)), "heal");
    else if (message.e === "attack" && message.target) gkHud.worldFloat(message.target === state.player?.id ? "self" : String(message.target).startsWith("actor:") ? String(message.target) : "player:" + message.target, "-" + Math.round(Number(message.amount)), "dmg");
  }
  // MMO (3-11): een teamlid wordt geraakt: zijn balk linksboven zakt meteen (de server stuurt elke seconde de echte stand).
  if (message.e === "attack" && message.target && Number(message.amount) > 0) nudgePartyHp(message.target, -Number(message.amount));
  if (message.e === "attack" && message.target && message.target === state.player?.id) {
    // Stap 4: een klap is geen tekstmelding meer maar een rode flits en een getal bij de levensbalk.
    if (Number.isFinite(Number(message.amount))) {
      if (gkHud) gkHud.playerHit(Number(message.amount));
      else showGameHudDialogueNotice("Je wordt geraakt: -" + message.amount + (message.defeated ? " (verslagen)" : ""), { title: "Gevecht" });
    }
    const nowAt = performance.now();
    if (message.defeated || nowAt - actorHitRefreshAt > 400) {
      actorHitRefreshAt = nowAt;
      scheduleNode03ImmediateRefresh();
    }
  }
  return true;
}

// Fase 6: de rode cirkel op de grond. Sta je er zelf in, dan krijg je ook een korte waarschuwing in beeld.
function showSlamZone(id, x, z, radius, ms, warn) {
  const runtime = state.runtime;
  if (!runtime || typeof runtime.showDangerZone !== "function") return;
  const shown = runtime.showDangerZone({ id, x: Number(x), z: Number(z), radius: Number(radius), ms: Number(ms) });
  if (!shown || !warn || !gkHud || typeof gkHud.toast !== "function") return;
  const me = state.predictedPosition || state.position || null;
  if (me && Math.hypot(Number(me.x) - Number(x), Number(me.z) - Number(z)) <= Number(radius) + 0.5) {
    gkHud.toast("Grote klap! Stap uit de rode cirkel.", { tone: "error", icon: "crossed-swords", ms: Math.max(1200, Number(ms) || 2500) });
  }
}

function gameFetch(input, options = {}) {
  const requestOptions = Object.assign({}, options);
  const method = String(requestOptions.method || "GET").toUpperCase();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    requestOptions.headers = Object.assign({}, requestOptions.headers || {}, { "X-GK-CSRF": state.csrfToken });
  }
  return fetch(input, requestOptions);
}

// Camera-keuze (Kevin 19-11): invoer voor de camera (zie "Camera-keuze" bij de muisbesturing).
const CAMERA_DRAG_THRESHOLD_PX = 6;
const cameraInput = {
  orbit: null,
  pinch: null,
  stick: { active: false, pointerId: null, x: 0, y: 0, sprinting: false, lastSentAt: 0, lastSentX: 0, lastSentY: 0 },
  joystick: null,
  checkedAt: 0,
  signature: "",
  preference: null
};

const state = {
  runtime: null,
  runtimeAntialias: null,
  runtimeWorldKey: "",
  lastPublishedAt: null,
  worldId: null,
  publishedAt: null,
  schemaVersion: null,
  buildId: null,
  contentHash: null,
  gameProject: null,
  gameWorld: null,
  user: null,
  session: null,
  csrfToken: "",
  player: null,
  position: null,
  spawn: null,
  activeSessionCount: 0,
  connectedSessionCount: 0,
  predictedPosition: null,
  authoritativePosition: null,
    // FIX-10: openstaande servercorrectie voor de eigen speler (x/z), wordt
  // geleidelijk toegepast in stepMovement zodat er nooit wordt gesnapt.
  ownCorrection: null,
  net: {
    clientSessionId: persistedNetState.clientSessionId,
    nextInputSeq: persistedNetState.nextInputSeq,
    lastSentInputSeq: 0,
    lastAckedInputSeq: persistedNetState.lastAckedInputSeq,
    lastAppliedServerRevision: 0,
    lastAppliedServerUpdatedAt: "",
    pendingInputs: [],
    lastLocalInputAt: 0,
    postInputPredictionHoldUntil: 0,
    localControllerActive: false,
    controllerEpoch: persistedNetState.controllerEpoch,
    lastRemoteControllerSessionId: null,
    lastServerPositionAt: 0,
    lastServerClientInputSeq: 0,
    lastServerControllerEpoch: 0,
    lastServerSeq: 0,
    lastServerPacketAt: 0,
    lastWsOpenAt: 0,
    clockOffsetMs: 0,
    lastTransport: null,
    lastIgnoredReason: null,
    serverTps: null,
    serverTargetTps: null,
    serverMspt: null,
    serverTickBudgetMs: null,
    serverCpuPercent: null,
    serverTickStatus: null,
    lastServerHealthAt: 0
  },
  control: {
    isLocalController: false,
    activeControllerSessionId: null,
    lastLocalControlAt: 0,
    passiveSince: 0,
    lastControlSource: null,
    collisionBlockedSince: 0,
    collisionStopSent: false
  },
  remote: {
    players: new Map(),
    tombstones: new Map(),
    // Laatste bericht per medespeler (ook uit andere zones), om na een zonewissel direct te tonen wie er staat.
    lastPacketByPlayerId: new Map(),
    // 100 spelers (Kevin 20-11): laatste volledige spelersupdate per kort nummer, om kleine updates aan te vullen.
    fullRecordByNetId: new Map(),
    lastMissingRecordRequestAt: 0,
    interpolationDelayMs: REMOTE_INTERPOLATION_BASE_DELAY_MS,
    remoteRenderDelayMs: REMOTE_INTERPOLATION_BASE_DELAY_MS,
    lastPacketAt: 0,
    lastPacketType: null,
    lastRemoteEventType: null,
    droppedStaleUpdates: 0,
    droppedRemoteSamples: 0,
    hardSnapCount: 0,
    smoothFrameCount: 0,
    remoteCatchupCount: 0,
    worldId: null,
    lastSnapshotAt: 0,
    lastSnapshotSeq: 0,
    lastSnapshotServerTimeMs: 0,
    lastSnapshotIntervals: [],
    avgSnapshotIntervalMs: 0,
    maxSnapshotIntervalMs: 0,
    maxVisualFreezeMs: 0,
    maxObserverLagMs: 0,
    maxRemoteJump: 0,
    normalMovementUsesSnapshot: false,
    lastSnapshotPlayerIds: [],
    remotePlayerIds: [],
    lastPacketAgeMs: 0,
    rafId: 0
  },
  sync: {
    inFlight: false,
    lastSilentSyncAt: 0,
    startupComplete: false,
    zoneRefreshInFlight: false,
    pendingZoneId: null,
    zoneRefreshTimerId: 0
  },
  portalTravel: {
    active: false,
    targetZoneId: ""
  },
  mmoReady: {
    httpSnapshotLoaded: false,
    runtimeReady: false,
    socketOpen: false,
    bootstrapReceived: false,
    connectionReadyReceived: false,
    playerStateReceived: false,
    presenceSnapshotReceived: false,
    onlineReady: false,
    readyAt: 0,
    startedAt: 0,
    timeoutAt: 0,
    timeoutId: null,
    lastBlocker: null,
    lastErrorAt: 0
  },
  ws: null,
  wsTicketInFlight: false,
  wsUseLegacy: false,
  wsConnectionAttemptId: 0,
  wsStateRaw: "disconnected",
  wsStateRawText: "disconnected",
  wsStateRawAt: 0,
  wsStateVisible: "disconnected",
  wsStateVisibleText: "disconnected",
  wsStateVisibleAt: 0,
  wsVisibleTimer: null,
  wsVisibleTimerTarget: null,
  wsVisibleTimerAttemptId: 0,
  wsConnectedOnce: false,
  wsLastStatusReason: null,
  lastConnectedAt: 0,
  lastDisconnectedAt: 0,
  lastCloseCode: null,
  lastCloseReason: null,
  reconnectSuppressedCount: 0,
  wsState: "disconnected",
  wantReconnect: true,
  reconnectTimer: null,
  reconnectAttempt: 0,
  lastSendAt: 0,
  httpFallbackInFlight: false,
  input: {
    move_forward: false,
    move_back: false,
    move_left: false,
    move_right: false,
    sprint: false
  },
  pointer: {
    active: false,
    pointerId: null,
    target: null,
    route: null,
    routeWorldKey: null,
    routePending: false,
    routeRequestId: 0,
    routeArrivalRadius: 0,
    lastHoldVector: null,
    mode: "none",
    downX: 0,
    downY: 0,
    screenX: 0,
    screenY: 0,
    downAt: 0,
    blockedSince: 0,
    lastDistanceToTarget: -1,
    moved: false,
    dragged: false,
    sprintPointerId: null,
    playerHold: null
  },
  // MMO (3-11): je groep (van de server, live) en openstaande uitnodigingen.
  party: {
    view: null,
    invites: []
  },
  // MMO stap 2 (3-11): wie je blokkeerde (van de server). De berichten zelf bewaart de HUD (laatste 60).
  chat: {
    blocks: [],
    // Werkbank Fase 10: wie je dempte, je vrienden (met verzoeken) en welke verhalen je las (📚 kennisboek).
    mutes: [],
    friends: [],
    loreReads: null
  },
  playerDefeated: false,
  lastAnimationState: "idle",
  debug: {
    lastSentType: null,
    lastSentAt: null,
    lastSentSeq: 0,
    lastReceivedType: null,
    lastReceivedAt: null,
    lastPacketType: null,
    lastPacketAt: null,
    lastSourceSessionId: null,
    lastAckedSeq: 0,
    lastIgnoredReason: null,
    lastTransport: null,
    lastServerRevision: 0,
    lastServerClientInputSeq: 0,
    lastServerControllerEpoch: 0,
    lastServerSeq: 0,
    lastError: null,
    pingMs: null,
    avgPingMs: null,
    jitterMs: null,
    maxPingMs: null,
    lastPongAgeMs: null,
    packetAgeMs: null,
    remoteBufferDelayMs: null
  },
  netPing: {
    seq: 0,
    samples: [],
    probes: [],
    lastSentAt: 0,
    lastPongAt: 0,
    lastRttMs: null,
    timerId: null
  },
  debugHud: {
    elements: null,
    signature: null,
    lastUpdateAt: 0,
    refreshTimerId: 0
  },
  minimapHud: {
    elements: null,
    signature: null,
    image: null,
    images: new Map(),
    dirty: false,
    lastDrawAt: 0,
    lastDrawKey: null,
    lastDrawDurationMs: 0,
    drawDurationEmaMs: 0,
    performanceMode: null,
    performanceModeUntil: 0,
    refreshTimerId: 0,
    fitSize: 0,
    view: null,
    userOverride: false,
    configKey: "",
    defaultsKey: "",
    zoomSaveTimerId: 0,
    pendingZoomPreference: null,
    interactions: null,
    resizeObserver: null
  },
  minimapFog: {
    worldId: null,
    mapLayer: "overworld",
    configKey: "",
    discoveredCells: new Set(),
    pendingDiscoveredCells: new Set(),
    loaded: false,
    loadInFlight: false,
    saveInFlight: false,
    lastLoadAttemptAt: 0,
    dirty: true,
    lastDrawKey: "",
    lastClientCellKey: null,
    lastClientCellX: null,
    lastClientCellZ: null,
    lastSaveAt: 0,
    pendingSaveTimerId: 0,
    lastDiscoveredCount: 0,
    suppressDiscoveryUntil: 0,
    resetGeneration: 0,
    maskCanvas: null,
    maskCtx: null
  },
  node03: {
    snapshot: null,
    elements: null,
    signature: "",
    loadInFlight: false,
    actionInFlight: false,
    pollTimerId: 0,
    lastLoadedAt: 0,
    lastActionMessage: "",
    lastError: "",
    selectedTargetId: "",
    lastRangeRenderAt: 0,
    pendingTargetAction: null,
    keyboardPausedForAction: false,
    suspendedPointerMovement: null,
    reloadQueued: false,
    // Fase 5: vak 1 slaat vanzelf door op deze vijand; een vaardigheid wacht kort als er net een actie loopt.
    autoAttack: { targetId: "", timer: 0, following: false, followAt: 0 },
    queuedSkill: null
  },
  node04: {
    snapshot: null,
    dialogue: null,
    dialogueNotice: null,
    elements: null,
    signature: "",
    loadInFlight: false,
    actionInFlight: false,
    pollTimerId: 0,
    lastLoadedAt: 0,
    lastActionMessage: "",
    lastError: "",
    lastRangeRenderAt: 0
  },
  node05: {
    snapshot: null,
    elements: null,
    signature: "",
    loadInFlight: false,
    actionInFlight: false,
    pollTimerId: 0,
    lastLoadedAt: 0,
    lastActionMessage: "",
    lastError: "",
    lastRangeRenderAt: 0
  },
  hudLayout: {
    elements: null,
    editMode: false,
    overrides: null,
    drag: null,
    resize: null,
    gridResize: null,
    stackResize: null,
    profileId: null,
    defaultProfiles: {},
    defaultProfilesLoaded: false,
    defaultProfilesLoading: false,
    defaultProfilesProjectId: "",
    canEditDefaultProfiles: false,
    pendingDefaultProfileSaves: {},
    defaultProfileSaveTimerId: 0,
    defaultProfileSaveInFlight: false,
    pendingTabDrag: null,
    deferredPanelRender: false,
    scrollHoldUntil: 0,
    scrollHoldTimerId: 0,
    deferredDockRefresh: false,
    refreshQueued: false
  },
  gameLoopTimings: {
    remoteSyncMs: 0,
    remoteSyncAvgMs: 0,
    remoteSyncCalls: 0,
    remoteSyncLastAt: 0,
    movementStepMs: 0,
    movementStepAvgMs: 0,
    movementStepCalls: 0,
    movementStepLastAt: 0,
    minimapDrawMs: 0,
    minimapDrawAvgMs: 0,
    minimapDrawCalls: 0,
    minimapDrawLastAt: 0
  },
  lastFrameAt: 0,
  movementLoopActive: false
};

syncNetDebugState();
window.__GK_GAME_CLIENT_DEBUG = {
  getState: function () {
    return buildClientDebugState();
  },
  getGameLoopTimings: function () {
    return Object.assign({}, state.gameLoopTimings);
  },
  sendInputState: function (options = {}) {
    return sendInputState(options);
  },
  clearMovement: function (reason = "debug-clear") {
    clearMovementInput(reason);
    return true;
  },
  // Testhaak: laat de lokale voorspelling afwijken zonder de server te informeren (desync nabootsen).
  desyncPredictionForTest: function (dx = 0, dz = 0) {
    if (!state.predictedPosition) return false;
    const next = Object.assign(clonePosition(state.predictedPosition), {
      x: num(state.predictedPosition.x, 0) + num(dx, 0),
      z: num(state.predictedPosition.z, 0) + num(dz, 0)
    });
    state.predictedPosition = clonePosition(next);
    applyRuntimePosition(next, { immediate: true, animationState: "idle" });
    return true;
  },
  getPositions: function () {
    return {
      predicted: state.predictedPosition ? clonePosition(state.predictedPosition) : null,
      authoritative: state.authoritativePosition ? clonePosition(state.authoritativePosition) : null,
      zoneId: activeGameWorldZoneId() || null,
      playerId: state.player?.id || null,
      worldRebuilds: Number(state.debug.worldRebuilds) || 0
    };
  },
  getInteractionTargets: function () {
    const targets = Array.isArray(state.node03.snapshot?.interactionTargets) ? state.node03.snapshot.interactionTargets : [];
    return targets.map(function (target) { return { instanceId: target.instanceId, action: target.action, x: target.x, z: target.z, range: target.range, radius: target.radius }; });
  },
  closeSocket: function (code = 4006, reason = "debug-close") {
    if (!state.ws) return false;
    try {
      state.ws.close(code, reason);
      return true;
    } catch {
      return false;
    }
  }
};

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function updateTimingEma(currentAverage, durationMs, alpha = 0.2) {
  const duration = Math.max(0, Number(durationMs) || 0);
  const previous = Math.max(0, Number(currentAverage) || 0);
  return round(previous > 0 ? previous * (1 - alpha) + duration * alpha : duration);
}

function recordGameLoopTiming(name, durationMs, now = performance.now()) {
  const timings = state.gameLoopTimings;
  if (!timings || !name) return;
  const duration = Math.max(0, Number(durationMs) || 0);
  const key = String(name);
  const msKey = `${key}Ms`;
  const avgKey = `${key}AvgMs`;
  const callsKey = `${key}Calls`;
  const lastAtKey = `${key}LastAt`;
  timings[msKey] = round(duration);
  timings[avgKey] = updateTimingEma(timings[avgKey], duration);
  timings[callsKey] = (Number(timings[callsKey]) || 0) + 1;
  timings[lastAtKey] = round(now);
}

function epochNow(now = performance.now()) {
  const origin = Number(performance.timeOrigin || 0);
  return origin ? origin + Number(now || performance.now()) : Date.now();
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Verbinding naast de game (3-11): in de editor gaan de schuiven van Instellingen > Verbinding meteen naar deze game.
// Ze gelden voor deze kant; de server gebruikt de opgeslagen waarden pas na SAVE TO GAME.
window.addEventListener("message", function (event) {
  if (event.origin !== location.origin || event.source !== window.parent || event.source === window) return;
  if (event.data?.type !== "gk-network-preview") return;
  const body = event.data.network && typeof event.data.network === "object" ? event.data.network : null;
  if (!body) { state.networkPreview = null; return; }
  const preview = Object.assign({}, body, { enabled: true });
  const inputHz = Number(preview.inputSendRateHz);
  if (Number.isFinite(inputHz) && inputHz > 0) preview.moveSendIntervalMs = Math.round(1000 / inputHz);
  const baseDelay = Number(preview.remoteInterpolationBaseDelayMs);
  if (Number.isFinite(baseDelay)) {
    preview.remoteInterpolationMinDelayMs = Math.round(baseDelay * 0.8);
    preview.remoteInterpolationMaxDelayMs = Math.round(baseDelay * 1.4);
  }
  state.networkPreview = preview;
  if (state.remote) {
    state.remote.interpolationDelayMs = mmoNetworkSettings().remoteInterpolationBaseDelayMs;
    state.remote.remoteRenderDelayMs = mmoNetworkSettings().remoteInterpolationBaseDelayMs;
  }
});

// Laptop (Kevin 21-12): deze waarden veranderen alleen bij een nieuwe wereld of een voorbeeld uit de editor, maar werden
// tientallen keren per beeld opnieuw uitgerekend (met elke keer een kopie van de standaardwaarden).
let mmoNetworkSettingsCache = null;
function mmoNetworkSettings() {
  const source = state.networkPreview || state.gameWorld?.mmo?.network || null;
  if (!mmoNetworkSettingsCache || mmoNetworkSettingsCache.source !== source) {
    mmoNetworkSettingsCache = { source, values: Object.freeze(readMmoNetworkSettings(source)) };
  }
  return mmoNetworkSettingsCache.values;
}

function readMmoNetworkSettings(source) {
  const enabled = source && source.enabled !== false;
  const values = enabled ? source : {};
  const presetValues = values && values.networkPreset ? (mmoNetworkPresetValues(values.networkPreset) || {}) : {};
  const hasValue = function (key) {
    return values && Object.prototype.hasOwnProperty.call(values, key);
  };
  const read = function (key, min, max) {
    const fallback = presetValues[key] ?? DEFAULT_MMO_NETWORK_SETTINGS[key];
    return clamp(num(values[key], fallback), min, max);
  };
  const correctionBlendRateForMs = function (durationMs) {
    const duration = clamp(num(durationMs, OWN_CORRECTION_BLEND_MS), 50, 1000);
    return clamp(1 - Math.pow(0.05, 50 / duration), 0, 1);
  };
  const minDelay = read("remoteInterpolationMinDelayMs", 0, 300);
  const maxDelay = Math.max(minDelay, read("remoteInterpolationMaxDelayMs", 0, 500));
  const baseDelay = clamp(read("remoteInterpolationBaseDelayMs", 0, 300), minDelay, maxDelay);
  const inputSendRateHz = hasValue("inputSendRateHz")
    ? read("inputSendRateHz", 10, 60)
    : clamp(1000 / read("moveSendIntervalMs", 16, 120), 10, 60);
  const correctionBlendMs = hasValue("ownCorrectionBlendMs")
    ? read("ownCorrectionBlendMs", 50, 1000)
    : null;
  return {
    enabled: enabled,
    networkPreset: String(values.networkPreset || DEFAULT_MMO_NETWORK_SETTINGS.networkPreset || "custom"),
    serverTickRateHz: read("serverTickRateHz", 10, 60),
    snapshotRateHz: read("snapshotRateHz", 5, 30),
    inputSendRateHz: inputSendRateHz,
    moveSendIntervalMs: Math.max(16, Math.min(120, Math.round(1000 / inputSendRateHz))),
    predictionEnabled: values.predictionEnabled !== false,
    reconciliationEnabled: values.reconciliationEnabled !== false,
    ownPredictionDeadzone: read("ownPredictionDeadzone", 0, 2),
    ownCorrectionBlendMs: correctionBlendMs || DEFAULT_MMO_NETWORK_SETTINGS.ownCorrectionBlendMs,
    ownCorrectionBlendRate: correctionBlendMs
      ? correctionBlendRateForMs(correctionBlendMs)
      : read("ownCorrectionBlendRate", 0, 1),
    ownSmallCorrectionThreshold: read("ownSmallCorrectionThreshold", 0, 5),
    ownHardCorrectionThreshold: read("ownHardCorrectionThreshold", 0.5, 20),
    ownKeepPredictionDuringInput: values.ownKeepPredictionDuringInput !== false,
    ownActiveCorrectionMaxUnits: read("ownActiveCorrectionMaxUnits", 0, 2),
    ownCorrectionMergeFactor: read("ownCorrectionMergeFactor", 0, 1),
    ownPostInputHoldMs: read("ownPostInputHoldMs", 0, 2000),
    ownStopResyncMaxUnits: read("ownStopResyncMaxUnits", 0, 200),
    remoteInterpolationBaseDelayMs: baseDelay,
    remoteInterpolationMinDelayMs: minDelay,
    remoteInterpolationMaxDelayMs: maxDelay,
    remoteMaxExtrapolationMs: read("remoteMaxExtrapolationMs", 0, 250),
    readyTimeoutMs: read("readyTimeoutMs", 1000, 30000),
    wsStatusHysteresisMs: read("wsStatusHysteresisMs", 0, 2000),
    clientPingIntervalMs: read("clientPingIntervalMs", 500, 10000),
    showHealthPing: values.showHealthPing !== false,
    showHealthTps: values.showHealthTps !== false,
    showHealthMspt: values.showHealthMspt !== false,
    showHealthCpu: values.showHealthCpu !== false,
    showHealthGpu: values.showHealthGpu !== false,
    showHealthPacketLoss: values.showHealthPacketLoss !== false
  };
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

function requestedPerformanceProfile() {
  try {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("gamePerformanceProfile") || params.get("perfProfile") || "";
    return normalizeWorldSettingsPreset(requested, "");
  } catch {
    // Ignore malformed query strings and fall back to the published world profile.
  }
  return "";
}

function showOverlay(text) {
  overlayText.textContent = text;
  overlay.classList.remove("hidden");
}

function hideOverlay() {
  overlay.classList.add("hidden");
  overlayText.textContent = "";
}

function beginPortalTravel(target = null) {
  state.portalTravel.active = true;
  state.portalTravel.targetZoneId = String(target?.zoneId || "").trim();
  if (state.sync.zoneRefreshTimerId) {
    window.clearTimeout(state.sync.zoneRefreshTimerId);
    state.sync.zoneRefreshTimerId = 0;
    state.sync.zoneRefreshInFlight = false;
    state.sync.pendingZoneId = null;
  }
  clearLocalMovementForTeleport();
}

function finishPortalTravel() {
  state.portalTravel.active = false;
  state.portalTravel.targetZoneId = "";
  state.sync.pendingZoneId = null;
  state.sync.zoneRefreshInFlight = false;
}

function resetMmoReadiness(reason = "reset") {
  clearMmoReadyTimeout();
  state.mmoReady.httpSnapshotLoaded = false;
  state.mmoReady.runtimeReady = false;
  resetMmoConnectionReadiness(reason);
  state.mmoReady.onlineReady = false;
  state.mmoReady.readyAt = 0;
  state.mmoReady.lastBlocker = null;
  state.mmoReady.lastErrorAt = 0;
  state.mmoReady.startedAt = performance.now();
  showOverlay("MMO verbinden... waiting_for_http_snapshot");
  scheduleMmoReadyTimeout();
}

function resetMmoConnectionReadiness(reason = "reset") {
  state.mmoReady.socketOpen = false;
  state.mmoReady.bootstrapReceived = false;
  state.mmoReady.connectionReadyReceived = false;
  state.mmoReady.playerStateReceived = false;
  state.mmoReady.presenceSnapshotReceived = false;
  state.mmoReady.onlineReady = false;
  state.mmoReady.readyAt = 0;
  state.mmoReady.lastBlocker = null;
  if (reason !== "reset") {
    state.mmoReady.lastErrorAt = 0;
  }
  if (state.mmoReady.startedAt) {
    scheduleMmoReadyTimeout();
  }
  if (reason !== "reset") {
    updateMmoReadyOverlay();
  }
}

function primeConnectedSocketReadiness() {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN || state.ws._gkAuthenticated !== true) return false;
  state.mmoReady.socketOpen = true;
  markWsConnected();
  return true;
}

function clearMmoReadyTimeout() {
  if (state.mmoReady.timeoutId) {
    clearTimeout(state.mmoReady.timeoutId);
    state.mmoReady.timeoutId = null;
  }
  state.mmoReady.timeoutAt = 0;
}

function scheduleMmoReadyTimeout() {
  clearMmoReadyTimeout();
  const timeoutMs = mmoNetworkSettings().readyTimeoutMs;
  state.mmoReady.timeoutAt = performance.now() + timeoutMs;
  state.mmoReady.timeoutId = window.setTimeout(function () {
    if (state.mmoReady.onlineReady) return;
    const blocker = getMmoReadinessBlocker();
    state.mmoReady.lastBlocker = blocker;
    state.mmoReady.lastErrorAt = performance.now();
    state.debug.lastError = "MMO readiness timeout: " + blocker;
    showOverlay("MMO verbinden mislukt: " + blocker);
    updateHud();
  }, timeoutMs);
}

function getMmoReadinessBlocker() {
  if (!state.mmoReady.httpSnapshotLoaded) return "waiting_for_http_snapshot";
  if (!state.mmoReady.runtimeReady) return "waiting_for_runtime";
  if (!state.mmoReady.socketOpen || !state.ws || state.ws.readyState !== WebSocket.OPEN) return "waiting_for_socket";
  if (!state.mmoReady.connectionReadyReceived) return "waiting_for_connection_ready";
  if (!state.mmoReady.playerStateReceived) return "waiting_for_player_state";
  if (!state.mmoReady.presenceSnapshotReceived) return "waiting_for_presence_snapshot";
  return null;
}

function updateMmoReadyOverlay() {
  if (state.mmoReady.onlineReady) return;
  const blocker = getMmoReadinessBlocker() || "waiting_for_unknown";
  state.mmoReady.lastBlocker = blocker;
  const elapsed = state.mmoReady.startedAt ? performance.now() - state.mmoReady.startedAt : 0;
  const prefix = elapsed >= mmoNetworkSettings().readyTimeoutMs ? "MMO verbinden mislukt: " : "MMO verbinden... ";
  showOverlay(prefix + blocker);
}

function maybeMarkMmoOnlineReady(reason = "progress") {
  if (state.mmoReady.onlineReady) return true;
  const blocker = getMmoReadinessBlocker();
  if (blocker) {
    updateMmoReadyOverlay();
    updateHud();
    return false;
  }
  state.mmoReady.onlineReady = true;
  state.mmoReady.readyAt = performance.now();
  state.mmoReady.lastBlocker = null;
  clearMmoReadyTimeout();
  hideOverlay();
  startRemoteFrameLoop();
  updateHud();
  return true;
}

function isMmoGameplayReady() {
  return state.mmoReady.onlineReady === true;
}

function buildGameWsUrl() {
  const url = new URL(window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = WS_PATH;
  url.search = "";
  url.hash = "";
  return url.toString();
}

function buildLegacyGameWsUrl() {
  const url = new URL(window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/api/game/live";
  url.search = "";
  url.hash = "";
  return url.toString();
}

function deviceLabel() {
  const label = String(window.navigator.userAgent || "").trim();
  return label ? label.slice(0, 120) : null;
}

function isEditableTarget(target) {
  const tag = String(target?.tagName || "").toUpperCase();
  return Boolean(target?.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT");
}

function normalizeGameHudAnchor(anchor, fallback = "left") {
  const value = String(anchor || "").trim();
  if (GAME_HUD_ANCHOR_SET.has(value)) return value;
  return GAME_HUD_ANCHOR_SET.has(fallback) ? fallback : "left";
}

function normalizeGameHudProfileId(profileId, fallback = "default") {
  const value = String(profileId || "").trim();
  if (value === "default") return "default_desktop";
  if (value === "default_mobile" || value === "default_mobiel" || value === "mobile") return "default_mob";
  if (GAME_HUD_PROFILE_IDS.includes(value)) return value;
  const normalizedFallback = String(fallback || "").trim() === "default" ? "default_desktop" : String(fallback || "").trim();
  return GAME_HUD_PROFILE_IDS.includes(normalizedFallback) ? normalizedFallback : "default_desktop";
}

function clonePlainJson(value) {
  if (!value || typeof value !== "object") return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

function isGameHudDefaultProfile(profileId = gameHudActiveProfileId()) {
  return GAME_HUD_DEFAULT_PROFILE_IDS.has(normalizeGameHudProfileId(profileId));
}

function gameHudProjectId() {
  return String(
    state.gameProject?.project?.id
    || state.gameProject?.id
    || state.gameProject?.projectId
    || state.gameWorld?.gameProject?.project?.id
    || state.gameWorld?.gameProject?.id
    || state.worldId
    || "project"
  ).trim() || "project";
}

function gameHudDeviceProfileBucket() {
  try {
    if (window.matchMedia && window.matchMedia("(max-width: 720px)").matches) return "mobile";
  } catch {}
  return "desktop";
}

function gameHudDefaultProfileForDevice(bucket = gameHudDeviceProfileBucket()) {
  return bucket === "mobile" ? "default_mob" : "default_desktop";
}

function gameHudLayoutBaseStorageKey() {
  const projectId = gameHudProjectId();
  const userId = String(state.user?.id || state.user?.username || state.player?.id || "anonymous").trim() || "anonymous";
  return "gk:game:hud-layout:" + projectId + ":" + userId;
}

function gameMinimapZoomDefaultsKey(config) {
  return [
    Number(config?.startDistance) || 120,
    Number(config?.minDistance) || 20,
    Number(config?.maxDistance) || 1000
  ].join("|");
}

function gameMinimapZoomStorageKey(config) {
  const userId = String(state.user?.id || state.user?.username || state.player?.id || "anonymous").trim() || "anonymous";
  const hudId = String(config?.hudId || "game_minimap").trim() || "game_minimap";
  return "gk:game:minimap-zoom:" + gameHudProjectId() + ":" + userId + ":" + hudId;
}

function readGameMinimapZoomPreference(config) {
  try {
    const raw = window.localStorage.getItem(gameMinimapZoomStorageKey(config));
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || parsed.version !== 1 || parsed.defaultsKey !== gameMinimapZoomDefaultsKey(config)) return null;
    const distance = Number(parsed.worldDistance);
    return Number.isFinite(distance) && distance > 0 ? distance : null;
  } catch {
    return null;
  }
}

function flushGameMinimapZoomPreference() {
  const hudState = state.minimapHud;
  if (hudState.zoomSaveTimerId) {
    window.clearTimeout(hudState.zoomSaveTimerId);
    hudState.zoomSaveTimerId = 0;
  }
  const pending = hudState.pendingZoomPreference;
  hudState.pendingZoomPreference = null;
  if (!pending) return;
  try { window.localStorage.setItem(pending.key, JSON.stringify(pending.value)); } catch {}
}

function persistGameMinimapZoomPreference(config, worldDistance) {
  const distance = Number(worldDistance);
  if (!config || !Number.isFinite(distance) || distance <= 0) return;
  state.minimapHud.pendingZoomPreference = {
    key: gameMinimapZoomStorageKey(config),
    value: { version: 1, defaultsKey: gameMinimapZoomDefaultsKey(config), worldDistance: distance }
  };
  if (state.minimapHud.zoomSaveTimerId) window.clearTimeout(state.minimapHud.zoomSaveTimerId);
  state.minimapHud.zoomSaveTimerId = window.setTimeout(flushGameMinimapZoomPreference, 120);
}

window.addEventListener("pagehide", flushGameMinimapZoomPreference);

function gameHudSelectedProfileStorageKey(bucket = gameHudDeviceProfileBucket()) {
  return gameHudLayoutBaseStorageKey() + ":selected:" + bucket;
}

function gameHudProfileStorageKey(profileId = gameHudActiveProfileId()) {
  return gameHudLayoutBaseStorageKey() + ":profile:" + normalizeGameHudProfileId(profileId);
}

function gameHudLegacyProfileStorageKey(profileId) {
  return gameHudLayoutBaseStorageKey() + ":profile:" + String(profileId || "").trim();
}

function gameHudLayoutStorageKey() {
  return gameHudProfileStorageKey(gameHudActiveProfileId());
}

function readStoredGameHudLayout(key) {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && parsed.version === GAME_HUD_STORAGE_VERSION ? parsed : null;
  } catch {
    return null;
  }
}

function gameHudActiveProfileId() {
  if (state.hudLayout.profileId) return normalizeGameHudProfileId(state.hudLayout.profileId);
  const bucket = gameHudDeviceProfileBucket();
  let selected = "";
  try { selected = window.localStorage.getItem(gameHudSelectedProfileStorageKey(bucket)) || ""; } catch {}
  state.hudLayout.profileId = normalizeGameHudProfileId(selected, gameHudDefaultProfileForDevice(bucket));
  return state.hudLayout.profileId;
}

function gameHudDefaultProfileLayout(profileId) {
  const id = normalizeGameHudProfileId(profileId);
  if (!isGameHudDefaultProfile(id)) return null;
  if (state.hudLayout.defaultProfilesProjectId && state.hudLayout.defaultProfilesProjectId !== gameHudProjectId()) return null;
  const entry = state.hudLayout.defaultProfiles[id] || null;
  const layout = entry && typeof entry.layout === "object" ? clonePlainJson(entry.layout) : null;
  if (!layout) return null;
  layout.profileId = id;
  return layout;
}

function gameHudAdminLegacyDefaultLayout(profileId) {
  if (state.hudLayout.canEditDefaultProfiles !== true) return null;
  const id = normalizeGameHudProfileId(profileId);
  if (id === "default_desktop") {
    return readStoredGameHudLayout(gameHudLegacyProfileStorageKey("default"))
      || readStoredGameHudLayout(gameHudLayoutBaseStorageKey());
  }
  if (id === "default_mob") return readStoredGameHudLayout(gameHudLegacyProfileStorageKey("mob"));
  return null;
}

function gameHudLegacyLayoutForProfile(profileId) {
  const id = normalizeGameHudProfileId(profileId);
  if (id === "desktop") {
    return readStoredGameHudLayout(gameHudProfileStorageKey("desktop"))
      || readStoredGameHudLayout(gameHudLegacyProfileStorageKey("default"))
      || readStoredGameHudLayout(gameHudLayoutBaseStorageKey());
  }
  if (id === "mob") return readStoredGameHudLayout(gameHudProfileStorageKey("mob"));
  return null;
}

function readGameHudLayoutOverrides() {
  if (state.hudLayout.overrides) {
    ensureGameHudGridOverrides(state.hudLayout.overrides);
    return state.hudLayout.overrides;
  }
  const profileId = gameHudActiveProfileId();
  const defaultLayout = gameHudDefaultProfileLayout(profileId);
  const adminLegacyDefault = isGameHudDefaultProfile(profileId) ? gameHudAdminLegacyDefaultLayout(profileId) : null;
  const stored = isGameHudDefaultProfile(profileId) ? null : readStoredGameHudLayout(gameHudProfileStorageKey(profileId));
  const legacy = isGameHudDefaultProfile(profileId) ? null : gameHudLegacyLayoutForProfile(profileId);
  const usable = defaultLayout || adminLegacyDefault || stored || legacy || cloneGameHudLayoutDefaults(profileId);
  usable.profileId = profileId;
  state.hudLayout.overrides = usable;
  if (!state.hudLayout.overrides.modules || typeof state.hudLayout.overrides.modules !== "object") {
    state.hudLayout.overrides.modules = {};
  }
  ensureGameHudGridOverrides(state.hudLayout.overrides);
  return state.hudLayout.overrides;
}

function writeGameHudLayoutOverrides(overrides) {
  const next = overrides && typeof overrides === "object" ? overrides : {};
  const profileId = gameHudActiveProfileId();
  next.version = GAME_HUD_STORAGE_VERSION;
  next.profileId = profileId;
  if (!next.modules || typeof next.modules !== "object") next.modules = {};
  ensureGameHudGridOverrides(next);
  state.hudLayout.overrides = next;
  if (isGameHudDefaultProfile(profileId)) {
    state.hudLayout.defaultProfiles[profileId] = Object.assign({}, state.hudLayout.defaultProfiles[profileId] || {}, {
      layout: clonePlainJson(next) || next
    });
    queueGameHudDefaultProfileSave(profileId, next);
    return;
  }
  try {
    window.localStorage.setItem(gameHudLayoutStorageKey(), JSON.stringify(next));
  } catch {}
}

function setGameHudActiveProfile(profileId) {
  const nextProfile = normalizeGameHudProfileId(profileId, gameHudActiveProfileId());
  if (nextProfile === gameHudActiveProfileId()) return;
  state.hudLayout.profileId = nextProfile;
  state.hudLayout.overrides = null;
  try {
    window.localStorage.setItem(gameHudSelectedProfileStorageKey(gameHudDeviceProfileBucket()), nextProfile);
  } catch {}
  if (isGameHudDefaultProfile(nextProfile) && !state.hudLayout.defaultProfilesLoaded) {
    loadGameHudDefaultProfiles({ silent: true, rerender: true });
  }
  const elements = state.hudLayout.elements;
  if (elements?.profileSelect) elements.profileSelect.value = nextProfile;
  applyGameHudGridSettings();
  rerenderGameHudPanels();
}

function applyGameHudDefaultProfilesPayload(payload, options = {}) {
  if (!payload || typeof payload !== "object") return false;
  if (payload.projectId && String(payload.projectId) !== gameHudProjectId()) return false;
  const layouts = payload.layouts && typeof payload.layouts === "object" ? payload.layouts : {};
  let changed = false;
  for (const [rawProfileId, rawRecord] of Object.entries(layouts)) {
    const profileId = normalizeGameHudProfileId(rawProfileId);
    if (!isGameHudDefaultProfile(profileId)) continue;
    const rawLayout = rawRecord?.layout || rawRecord;
    const layout = rawLayout && typeof rawLayout === "object" ? clonePlainJson(rawLayout) : null;
    if (!layout) continue;
    layout.version = GAME_HUD_STORAGE_VERSION;
    layout.profileId = profileId;
    const previous = state.hudLayout.defaultProfiles[profileId]?.layout || null;
    const previousText = previous ? JSON.stringify(previous) : "";
    const nextText = JSON.stringify(layout);
    state.hudLayout.defaultProfiles[profileId] = {
      layout,
      updatedAt: rawRecord?.updatedAt || payload.updatedAt || null,
      updatedByUserId: rawRecord?.updatedByUserId || payload.updatedByUserId || null
    };
    if (previousText !== nextText) changed = true;
  }
  state.hudLayout.defaultProfilesLoaded = true;
  state.hudLayout.defaultProfilesProjectId = payload.projectId || gameHudProjectId();
  state.hudLayout.canEditDefaultProfiles = payload.canEditDefaults === true;
  if (state.hudLayout.canEditDefaultProfiles) {
    for (const profileId of GAME_HUD_DEFAULT_PROFILE_IDS) {
      if (state.hudLayout.defaultProfiles[profileId]?.layout) continue;
      const legacyLayout = gameHudAdminLegacyDefaultLayout(profileId);
      if (!legacyLayout) continue;
      legacyLayout.version = GAME_HUD_STORAGE_VERSION;
      legacyLayout.profileId = profileId;
      state.hudLayout.defaultProfiles[profileId] = { layout: clonePlainJson(legacyLayout) || legacyLayout, updatedAt: null, updatedByUserId: null };
      queueGameHudDefaultProfileSave(profileId, legacyLayout);
      changed = true;
    }
  }
  if (changed && isGameHudDefaultProfile() && options.rerender !== false) {
    state.hudLayout.overrides = null;
    applyGameHudGridSettings();
    rerenderGameHudPanels();
  }
  return changed;
}

async function loadGameHudDefaultProfiles(options = {}) {
  if (state.hudLayout.defaultProfilesLoading && options.force !== true) return false;
  const projectId = gameHudProjectId();
  if (
    options.force !== true
    && state.hudLayout.defaultProfilesLoaded
    && state.hudLayout.defaultProfilesProjectId === projectId
  ) {
    return false;
  }
  state.hudLayout.defaultProfilesLoading = true;
  try {
    const response = await gameFetch("/api/game/hud-layout/defaults?projectId=" + encodeURIComponent(projectId), {
      headers: { Accept: "application/json" }
    });
    if (!response.ok) return false;
    const payload = await response.json().catch(function () { return null; });
    return applyGameHudDefaultProfilesPayload(payload, { rerender: options.rerender !== false });
  } catch {
    return false;
  } finally {
    state.hudLayout.defaultProfilesLoading = false;
  }
}

function queueGameHudDefaultProfileSave(profileId, layout) {
  const id = normalizeGameHudProfileId(profileId);
  if (!isGameHudDefaultProfile(id) || state.hudLayout.canEditDefaultProfiles !== true) return;
  const copy = clonePlainJson(layout);
  if (!copy) return;
  copy.version = GAME_HUD_STORAGE_VERSION;
  copy.profileId = id;
  state.hudLayout.pendingDefaultProfileSaves[id] = copy;
  if (state.hudLayout.defaultProfileSaveTimerId) {
    window.clearTimeout(state.hudLayout.defaultProfileSaveTimerId);
  }
  state.hudLayout.defaultProfileSaveTimerId = window.setTimeout(flushGameHudDefaultProfileSaves, 350);
}

async function flushGameHudDefaultProfileSaves() {
  state.hudLayout.defaultProfileSaveTimerId = 0;
  if (state.hudLayout.defaultProfileSaveInFlight) return;
  const pending = state.hudLayout.pendingDefaultProfileSaves || {};
  const entries = Object.entries(pending);
  if (!entries.length) return;
  state.hudLayout.pendingDefaultProfileSaves = {};
  state.hudLayout.defaultProfileSaveInFlight = true;
  try {
    for (const [profileId, layout] of entries) {
      const response = await gameFetch("/api/game/hud-layout/defaults", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          projectId: gameHudProjectId(),
          profileId,
          layout
        })
      });
      if (!response.ok) continue;
      const payload = await response.json().catch(function () { return null; });
      if (payload?.layout) {
        applyGameHudDefaultProfilesPayload({
          projectId: payload.projectId,
          canEditDefaults: payload.canEditDefaults,
          layouts: {
            [payload.profileId || profileId]: {
              layout: payload.layout,
              updatedAt: payload.updatedAt,
              updatedByUserId: payload.updatedByUserId
            }
          }
        }, { rerender: false });
      }
    }
  } finally {
    state.hudLayout.defaultProfileSaveInFlight = false;
    if (Object.keys(state.hudLayout.pendingDefaultProfileSaves || {}).length) {
      state.hudLayout.defaultProfileSaveTimerId = window.setTimeout(flushGameHudDefaultProfileSaves, 350);
    }
  }
}

// Starting height for the top/bottom docks: 60% of the current viewport
// height, computed fresh (not a frozen constant) so it still makes sense
// whatever screen this loads on. Applies on first load and on Reset.
// Starting width for the top/bottom docks: 60%, centered (20% inset shaved
// off each side) instead of the full center-band width. Applies on first
// load and on Reset.
function cloneGameHudGridDefaults(profileId = gameHudActiveProfileId()) {
  const profileDefaults = GAME_HUD_PROFILE_GRID_DEFAULTS[normalizeGameHudProfileId(profileId)] || GAME_HUD_DEFAULT_GRID;
  return {
    columns: Object.assign({}, profileDefaults.columns),
    edges: {
      top: Object.assign({}, profileDefaults.edges.top),
      bottom: Object.assign({}, profileDefaults.edges.bottom)
    },
    gap: profileDefaults.gap,
    outerGap: profileDefaults.outerGap,
    panelOpacity: profileDefaults.panelOpacity,
    defaultGroupsApplied: false,
    groups: {}
  };
}

function cloneGameHudLayoutDefaults(profileId = gameHudActiveProfileId()) {
  return {
    version: GAME_HUD_STORAGE_VERSION,
    profileId: normalizeGameHudProfileId(profileId),
    modules: {},
    grid: cloneGameHudGridDefaults(profileId)
  };
}

// Left/right column widths are independent (not siblings in a 100%-summing triple
// like the old grid) - the center band simply absorbs whatever space is left.
function normalizeHudColumns(values, fallback) {
  const maxSide = 100 - GAME_HUD_COL_MIN_PCT - GAME_HUD_CENTER_MIN_PCT;
  const left = clamp(num(values?.left, fallback.left), GAME_HUD_COL_MIN_PCT, maxSide);
  const right = clamp(num(values?.right, fallback.right), GAME_HUD_COL_MIN_PCT, 100 - left - GAME_HUD_CENTER_MIN_PCT);
  return { left: Math.round(left * 100) / 100, right: Math.round(right * 100) / 100 };
}

// heightPx null = auto/content-fit (default, until the user drags the height splitter).
// Top/bottom width uses a centered inset: older unequal left/right values are averaged.
function normalizeHudEdge(value, fallback) {
  const rawHeight = value?.heightPx;
  const heightPx = rawHeight === null || rawHeight === undefined
    ? null
    : Math.max(GAME_HUD_EDGE_MIN_HEIGHT_PX, num(rawHeight, GAME_HUD_EDGE_MIN_HEIGHT_PX));
  const fallbackInset = (num(fallback.insetLeft, 0) + num(fallback.insetRight, 0)) / 2;
  const rawInset = value && (value.insetLeft !== undefined || value.insetRight !== undefined)
    ? (num(value.insetLeft, fallbackInset) + num(value.insetRight, fallbackInset)) / 2
    : fallbackInset;
  const inset = Math.round(clamp(rawInset, 0, GAME_HUD_EDGE_MAX_INSET_PCT) * 100) / 100;
  return {
    heightPx,
    insetLeft: inset,
    insetRight: inset
  };
}

function ensureGameHudGridOverrides(overrides) {
  if (!overrides.grid || typeof overrides.grid !== "object") overrides.grid = cloneGameHudGridDefaults();
  const grid = overrides.grid;
  grid.columns = normalizeHudColumns(grid.columns, GAME_HUD_DEFAULT_GRID.columns);
  if (!grid.edges || typeof grid.edges !== "object") grid.edges = {};
  grid.edges.top = normalizeHudEdge(grid.edges.top, GAME_HUD_DEFAULT_GRID.edges.top);
  grid.edges.bottom = normalizeHudEdge(grid.edges.bottom, GAME_HUD_DEFAULT_GRID.edges.bottom);
  grid.gap = clamp(num(grid.gap, GAME_HUD_DEFAULT_GRID.gap), 0, 24);
  grid.outerGap = clamp(num(grid.outerGap, GAME_HUD_DEFAULT_GRID.outerGap), 0, GAME_HUD_OUTER_GAP_MAX_PX);
  grid.panelOpacity = clamp(num(grid.panelOpacity, GAME_HUD_DEFAULT_GRID.panelOpacity), 0, 1);
  if (!grid.groups || typeof grid.groups !== "object") grid.groups = {};
  for (const [groupId, group] of Object.entries(grid.groups)) {
    if (!group || typeof group !== "object" || !Array.isArray(group.memberIds) || group.memberIds.length < 2) {
      delete grid.groups[groupId];
      continue;
    }
    group.anchor = normalizeGameHudAnchor(group.anchor, "left");
    group.memberIds = group.memberIds.map(function (id) { return String(id || "").trim(); }).filter(Boolean);
    if (!group.memberIds.includes(group.activeModuleId)) group.activeModuleId = group.memberIds[0] || "";
    group.sizePct = Math.max(0, num(group.sizePct, 0));
    if (group.anchor === "center") {
      group.xPct = clamp(num(group.xPct, 50 - GAME_HUD_DEFAULT_FLOAT_WIDTH_PCT / 2), 0, 96);
      group.yPct = clamp(num(group.yPct, 50 - GAME_HUD_DEFAULT_FLOAT_HEIGHT_PCT / 2), 0, 96);
      group.widthPct = clamp(num(group.widthPct, GAME_HUD_DEFAULT_FLOAT_WIDTH_PCT), GAME_HUD_MIN_PANEL_WIDTH_PCT, 96);
      group.heightPct = clamp(num(group.heightPct, GAME_HUD_DEFAULT_FLOAT_HEIGHT_PCT), GAME_HUD_MIN_PANEL_HEIGHT_PCT, 92);
      group.scale = clamp(num(group.scale, 1), 0.55, 1.8);
    }
  }
  return grid;
}

function gameHudGridOverrides() {
  return ensureGameHudGridOverrides(readGameHudLayoutOverrides());
}

function gameHudGroupsMap() {
  return gameHudGridOverrides().groups;
}

function gameHudModuleGroupId(moduleId) {
  const id = String(moduleId || "").trim();
  if (!id) return null;
  return String(gameHudModuleOverride(id)?.groupId || "").trim() || null;
}

function gameHudGroup(groupId) {
  if (!groupId) return null;
  return gameHudGroupsMap()[groupId] || null;
}

function gameHudFloatPatchFromLayout(layout = {}) {
  return {
    xPct: clamp(num(layout.xPct, 50 - GAME_HUD_DEFAULT_FLOAT_WIDTH_PCT / 2), 0, 96),
    yPct: clamp(num(layout.yPct, 50 - GAME_HUD_DEFAULT_FLOAT_HEIGHT_PCT / 2), 0, 96),
    widthPct: clamp(num(layout.widthPct, GAME_HUD_DEFAULT_FLOAT_WIDTH_PCT), GAME_HUD_MIN_PANEL_WIDTH_PCT, 96),
    heightPct: clamp(num(layout.heightPct, GAME_HUD_DEFAULT_FLOAT_HEIGHT_PCT), GAME_HUD_MIN_PANEL_HEIGHT_PCT, 92),
    scale: clamp(num(layout.scale, 1), 0.55, 1.8)
  };
}

function gameHudFloatLayoutFromInteraction(active, event, resizing) {
  const dxPct = (event.clientX - active.startX) / active.viewportWidth * 100;
  const dyPct = (event.clientY - active.startY) / active.viewportHeight * 100;
  return Object.assign({
    mode: "float",
    anchor: normalizeGameHudAnchor(active.anchor, "center")
  }, gameHudFloatPatchFromLayout({
    xPct: resizing ? active.xPct : active.xPct + dxPct,
    yPct: resizing ? active.yPct : active.yPct + dyPct,
    widthPct: resizing ? active.widthPct + dxPct : active.widthPct,
    heightPct: resizing ? active.heightPct + dyPct : active.heightPct,
    scale: active.scale
  }));
}

function writeGameHudGroups(mutator) {
  const overrides = readGameHudLayoutOverrides();
  const grid = ensureGameHudGridOverrides(overrides);
  mutator(grid.groups);
  writeGameHudLayoutOverrides(overrides);
}

function setGameHudFloatingGroupLayout(groupId, layout) {
  const patch = gameHudFloatPatchFromLayout(layout);
  let memberIds = [];
  writeGameHudGroups(function (groups) {
    const group = groups[groupId];
    if (!group) return;
    group.anchor = "center";
    Object.assign(group, patch);
    memberIds = Array.isArray(group.memberIds) ? group.memberIds.slice() : [];
  });
  for (const memberId of memberIds) {
    setGameHudModuleOverride(memberId, Object.assign({ mode: "float", anchor: "center" }, patch));
  }
}

// Any members still left in `group.memberIds` drop back to plain tab-less rows
// too, so a group is never left standing with just one pointless tab.
function dissolveGameHudGroup(groupId, groups) {
  const group = groups[groupId];
  if (!group) return;
  const inheritedSize = Math.max(0, num(group.sizePct, 0));
  for (const memberId of group.memberIds) {
    const patch = { groupId: null };
    if (inheritedSize > 0) patch.sizePct = inheritedSize;
    setGameHudModuleOverride(memberId, patch);
  }
  delete groups[groupId];
}

// Detaches moduleId from whatever tab group it currently belongs to (no-op if
// none). If that leaves the group with fewer than 2 members, the group itself
// dissolves and the last member becomes a normal row again.
function removeGameHudModuleFromGroup(moduleId) {
  const id = String(moduleId || "").trim();
  if (!id) return;
  const currentGroupId = gameHudModuleGroupId(id);
  if (!currentGroupId) return;
  const currentGroup = gameHudGroup(currentGroupId);
  const inheritedSize = Math.max(0, num(currentGroup?.sizePct, 0));
  writeGameHudGroups(function (groups) {
    const group = groups[currentGroupId];
    if (!group) return;
    group.memberIds = group.memberIds.filter(function (memberId) { return memberId !== id; });
    if (group.activeModuleId === id) group.activeModuleId = group.memberIds[0] || "";
    if (group.memberIds.length < 2) dissolveGameHudGroup(currentGroupId, groups);
  });
  const patch = { groupId: null };
  if (inheritedSize > 0) patch.sizePct = inheritedSize;
  setGameHudModuleOverride(id, patch);
}

// Always called with 2+ memberIds - ensureGameHudGridOverrides drops any group
// under 2 members on the very next write, so a transient 1-member group would
// just delete itself immediately.
function createGameHudGroup(anchor, memberIds, options = {}) {
  const key = normalizeGameHudAnchor(anchor, "left");
  const ids = memberIds.map(function (id) { return String(id || "").trim(); }).filter(Boolean);
  const floatingPatch = key === "center" ? gameHudFloatPatchFromLayout(options) : null;
  // Detach each incoming member from any group it's currently in first, so a
  // stale reference never lingers in its old group's memberIds.
  for (const id of ids) removeGameHudModuleFromGroup(id);
  const groupId = "grp_" + Math.random().toString(36).slice(2, 10);
  writeGameHudGroups(function (groups) {
    groups[groupId] = Object.assign({
      anchor: key,
      memberIds: ids.slice(),
      activeModuleId: options.activeModuleId || ids[0] || "",
      sizePct: Math.max(0, num(options.sizePct, 0))
    }, floatingPatch || {});
  });
  for (const id of ids) {
    setGameHudModuleOverride(id, Object.assign({
      groupId: groupId,
      mode: key === "center" ? "float" : "dock",
      anchor: key
    }, floatingPatch || {}));
  }
  return groupId;
}

// Moves moduleId into groupId's tab order (pulling it out of any other group
// first), inserting before beforeModuleId or appending at the end. Also used
// to reorder/re-home a tab already in this same group - dragging a tab within
// its own group is just this with beforeModuleId pointing at its new spot.
function addGameHudModuleToGroup(groupId, moduleId, beforeModuleId) {
  const id = String(moduleId || "").trim();
  const group = gameHudGroup(groupId);
  if (!group || !id) return;
  const preservedSize = Math.max(0, num(group.sizePct, 0));
  if (gameHudModuleGroupId(id) !== groupId) removeGameHudModuleFromGroup(id);
  writeGameHudGroups(function (groups) {
    const g = groups[groupId];
    if (!g) return;
    g.memberIds = g.memberIds.filter(function (memberId) { return memberId !== id; });
    const before = String(beforeModuleId || "").trim();
    const insertAt = before ? g.memberIds.indexOf(before) : -1;
    if (insertAt >= 0) g.memberIds.splice(insertAt, 0, id);
    else g.memberIds.push(id);
    g.activeModuleId = id;
    if (preservedSize > 0 && !num(g.sizePct, 0)) g.sizePct = preservedSize;
  });
  setGameHudModuleOverride(id, Object.assign({
    groupId: groupId,
    mode: group.anchor === "center" ? "float" : "dock",
    anchor: group.anchor
  }, group.anchor === "center" ? gameHudFloatPatchFromLayout(group) : {}));
}

function setGameHudGroupActiveTab(groupId, moduleId) {
  writeGameHudGroups(function (groups) {
    const group = groups[groupId];
    if (group && group.memberIds.includes(moduleId)) group.activeModuleId = moduleId;
  });
  refreshGameHudDockStacks();
  notifyGameHudPanelSizesChanged();
}

// Applies one splitter drag to the stored grid state. `kind` identifies which single
// value moves - unlike the old grid, tracks are no longer paired/swapped in twos.
function setGameHudGridEdge(kind, value) {
  const overrides = readGameHudLayoutOverrides();
  const grid = ensureGameHudGridOverrides(overrides);
  if (kind === "col-left") {
    grid.columns.left = clamp(value, GAME_HUD_COL_MIN_PCT, 100 - grid.columns.right - GAME_HUD_CENTER_MIN_PCT);
  } else if (kind === "col-right") {
    grid.columns.right = clamp(value, GAME_HUD_COL_MIN_PCT, 100 - grid.columns.left - GAME_HUD_CENTER_MIN_PCT);
  } else if (kind === "top-height") {
    grid.edges.top.heightPx = Math.max(GAME_HUD_EDGE_MIN_HEIGHT_PX, value);
  } else if (kind === "bottom-height") {
    grid.edges.bottom.heightPx = Math.max(GAME_HUD_EDGE_MIN_HEIGHT_PX, value);
  } else if (kind === "top-inset-left") {
    const inset = clamp(value, 0, GAME_HUD_EDGE_MAX_INSET_PCT);
    grid.edges.top.insetLeft = inset;
    grid.edges.top.insetRight = inset;
  } else if (kind === "top-inset-right") {
    const inset = clamp(value, 0, GAME_HUD_EDGE_MAX_INSET_PCT);
    grid.edges.top.insetLeft = inset;
    grid.edges.top.insetRight = inset;
  } else if (kind === "bottom-inset-left") {
    const inset = clamp(value, 0, GAME_HUD_EDGE_MAX_INSET_PCT);
    grid.edges.bottom.insetLeft = inset;
    grid.edges.bottom.insetRight = inset;
  } else if (kind === "bottom-inset-right") {
    const inset = clamp(value, 0, GAME_HUD_EDGE_MAX_INSET_PCT);
    grid.edges.bottom.insetLeft = inset;
    grid.edges.bottom.insetRight = inset;
  } else {
    return;
  }
  writeGameHudLayoutOverrides(overrides);
  applyGameHudGridSettings();
  notifyGameHudPanelSizesChanged();
}

function setGameHudGridGap(value) {
  const overrides = readGameHudLayoutOverrides();
  const grid = ensureGameHudGridOverrides(overrides);
  grid.gap = clamp(num(value, grid.gap), 0, 24);
  writeGameHudLayoutOverrides(overrides);
  applyGameHudGridSettings();
  refreshGameHudDockStacks();
  notifyGameHudPanelSizesChanged();
}

function setGameHudGridOuterGap(value) {
  const overrides = readGameHudLayoutOverrides();
  const grid = ensureGameHudGridOverrides(overrides);
  grid.outerGap = clamp(num(value, grid.outerGap), 0, GAME_HUD_OUTER_GAP_MAX_PX);
  writeGameHudLayoutOverrides(overrides);
  applyGameHudGridSettings();
  refreshGameHudDockStacks();
  notifyGameHudPanelSizesChanged();
}

function setGameHudPanelOpacity(value) {
  const overrides = readGameHudLayoutOverrides();
  const grid = ensureGameHudGridOverrides(overrides);
  grid.panelOpacity = clamp(num(value, grid.panelOpacity * 100) / 100, 0, 1);
  writeGameHudLayoutOverrides(overrides);
  applyGameHudGridSettings();
}

function notifyGameHudPanelSizesChanged() {
  if (!state.minimapHud.elements) return;
  state.minimapHud.dirty = true;
  if (state.minimapHud.sizeNotifyQueued) return;
  state.minimapHud.sizeNotifyQueued = true;
  window.requestAnimationFrame(function () {
    state.minimapHud.sizeNotifyQueued = false;
    if (!state.minimapHud.elements) return;
    // HUD-panelen worden tijdens het spelen vaak herschikt; alleen een echt ander minimapformaat
    // (canvas gewist) rechtvaardigt een directe tekenbeurt, anders volgt hij de gewone interval.
    const previousSize = Number(state.minimapHud.fitSize) || 0;
    syncGameMinimapFitSize(resolveGameMinimapConfig());
    drawGameMinimapIfDue(performance.now(), { force: previousSize !== (Number(state.minimapHud.fitSize) || 0) });
  });
}

function gameHudModuleOverride(moduleId) {
  const id = String(moduleId || "").trim();
  if (!id) return null;
  const overrides = readGameHudLayoutOverrides();
  return overrides.modules && typeof overrides.modules === "object" ? overrides.modules[id] || null : null;
}

function setGameHudModuleOverride(moduleId, patch) {
  const id = String(moduleId || "").trim();
  if (!id) return null;
  const overrides = readGameHudLayoutOverrides();
  const previous = overrides.modules[id] && typeof overrides.modules[id] === "object" ? overrides.modules[id] : {};
  const next = Object.assign({}, previous, patch || {});
  overrides.modules[id] = next;
  writeGameHudLayoutOverrides(overrides);
  return next;
}

function clearGameHudModuleOverride(moduleId) {
  const id = String(moduleId || "").trim();
  if (!id) return;
  removeGameHudModuleFromGroup(id);
  const overrides = readGameHudLayoutOverrides();
  if (overrides.modules && Object.prototype.hasOwnProperty.call(overrides.modules, id)) {
    delete overrides.modules[id];
    writeGameHudLayoutOverrides(overrides);
  }
}

function resetGameHudLayoutOverrides() {
  writeGameHudLayoutOverrides(cloneGameHudLayoutDefaults(gameHudActiveProfileId()));
}

function hudModuleIdentity(module) {
  return String(module?.moduleId || module?.nodeId || module?.hudId || module?.nodeType || "").trim();
}

function hudModuleAnchor(module, fallback) {
  const moduleId = hudModuleIdentity(module);
  const moduleOverride = gameHudModuleOverride(moduleId);
  return normalizeGameHudAnchor(moduleOverride?.anchor || module?.anchor, fallback);
}

function applyHudDockClass(node, family, anchor) {
  const key = normalizeGameHudAnchor(anchor, "left");
  node.className = family + "HudAnchor gameHudDock gameHudDock--" + key + " " + family + "HudAnchor--" + key;
  node.dataset.hudDock = key;
}

function gameHudViewportSize() {
  return {
    width: Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1),
    height: Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1)
  };
}

function gameHudAnchorFromPoint(x, y) {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.anchors) return null;
  for (const [anchor, dock] of Object.entries(elements.anchors)) {
    const rect = dock.getBoundingClientRect();
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return anchor;
  }
  return null;
}

function gameHudCssEscape(value) {
  const text = String(value || "");
  if (window.CSS && typeof window.CSS.escape === "function") return window.CSS.escape(text);
  return text.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

// Resolves a dock slot's DOM node from a stack slider's "kind"/"key" dataset -
// a plain panel frame (key = moduleId) or a tab-group wrapper (key = groupId).
function gameHudDockSlotNode(dock, kind, key) {
  if (!dock || !key) return null;
  if (kind === "group") return dock.querySelector(':scope > .gameHudTabGroup[data-game-hud-group-id="' + gameHudCssEscape(key) + '"]');
  return dock.querySelector(':scope > .gameHudPanelFrame[data-module-id="' + gameHudCssEscape(key) + '"]');
}

// Short, human-facing name per node type - shown on tabs/chrome instead of the
// raw nodeType (e.g. "quest_tracker_hud" -> "Quest" rather than "quest tracker
// hud"). A module's own label/title (set per-instance, e.g. a hud_bar reused
// for both Health and Mana) always wins over this when present.
const GAME_HUD_PANEL_NAMES = {
  hud_bar: "Status",
  xp_hud: "XP",
  wallet_hud: "Tracked",
  game_minimap: "Minimap",
  hotbar_hud: "Hotbar",
  notification_hud: "Notifications",
  quest_tracker_hud: "Quest",
  interaction_hud: "Interact",
  inventory_hud: "Inventory",
  equipment_hud: "Equipment",
  dialogue_hud: "Dialogue",
  party_hud: "Party",
  vendor_hud: "Vendor",
  crafting_hud: "Crafting",
  trade_hud: "Trade",
  market_hud: "Market",
  mail_hud: "Mail",
  death_respawn_hud: "Respawn",
  debug_mmo_hud: "Performance",
  debug_performance_hud: "Performance"
};

function gameHudPanelTitle(module) {
  const custom = String(module?.label || module?.title || "").trim();
  if (custom) return custom;
  const nodeType = module?.nodeType || "";
  if (Object.prototype.hasOwnProperty.call(GAME_HUD_PANEL_NAMES, nodeType)) return GAME_HUD_PANEL_NAMES[nodeType];
  const raw = module?.moduleId || module?.hudId || nodeType || "HUD";
  return String(raw).replace(/^hud\./, "").replace(/[_:.]+/g, " ").trim() || "HUD";
}

// Every nodeType that can share a dock gets a UNIQUE order value. With the old 9-cell
// grid, ties (several types returning the same number) didn't matter because those
// types rarely landed in the same dock. Now that far fewer docks exist, panels from
// different node families (node03/04/05, minimap) constantly share one dock and get
// destroyed+recreated independently on their own poll cycles - a tie there falls back
// to DOM insertion order for sorting, which flips with every independent rebuild and
// looks like panels "swapping" places. Unique values make the order deterministic.
const GAME_HUD_PANEL_ORDER = {
  hud_bar: 10,
  xp_hud: 20,
  wallet_hud: 30,
  game_minimap: 40,
  hotbar_hud: 50,
  notification_hud: 60,
  quest_tracker_hud: 70,
  interaction_hud: 80,
  inventory_hud: 90,
  equipment_hud: 100,
  dialogue_hud: 110,
  party_hud: 120,
  vendor_hud: 130,
  crafting_hud: 140,
  trade_hud: 150,
  market_hud: 160,
  mail_hud: 170,
  death_respawn_hud: 180,
  debug_mmo_hud: 900,
  debug_performance_hud: 910
};
const GAME_HUD_PANEL_ORDER_STEP = 1000;
const GAME_HUD_ROW_INSERT_EDGE_RATIO = 0.28;

function gameHudStableHash(value) {
  const text = String(value || "");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function gameHudStableOrderIdentity(module, moduleId = null) {
  const direct = String(moduleId || hudModuleIdentity(module) || "").trim();
  if (direct) return direct;
  try {
    return JSON.stringify({
      nodeType: module?.nodeType || "",
      label: module?.label || "",
      title: module?.title || "",
      sourceStatRef: module?.sourceStatRef || "",
      maxStatRef: module?.maxStatRef || "",
      currencyRefs: module?.currencyRefs || null,
      itemRefs: module?.itemRefs || null
    });
  } catch {
    return String(module?.nodeType || "hud");
  }
}

function gameHudDefaultPanelOrder(module, moduleId = null) {
  const type = module?.nodeType || "";
  const base = Object.prototype.hasOwnProperty.call(GAME_HUD_PANEL_ORDER, type) ? GAME_HUD_PANEL_ORDER[type] : 500;
  const offset = gameHudStableHash(gameHudStableOrderIdentity(module, moduleId)) % GAME_HUD_PANEL_ORDER_SCALE;
  return base * GAME_HUD_PANEL_ORDER_SCALE + offset;
}

function gameHudStoredPanelOrder(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const order = Number(value);
  return Number.isFinite(order) ? Math.round(order) : fallback;
}

function gameHudPanelOrder(module, moduleId = null) {
  const fallback = gameHudDefaultPanelOrder(module, moduleId);
  const id = String(moduleId || hudModuleIdentity(module) || "").trim();
  const override = id ? gameHudModuleOverride(id) : null;
  return gameHudStoredPanelOrder(override?.order, fallback);
}

function resolveGameHudModuleLayout(module, fallbackAnchor) {
  const moduleId = hudModuleIdentity(module);
  const override = gameHudModuleOverride(moduleId);
  const anchor = normalizeGameHudAnchor(override?.anchor || module?.anchor, fallbackAnchor);
  const groupId = String(override?.groupId || "").trim();
  const group = groupId ? gameHudGroup(groupId) : null;
  const isCenterFloatingGroup = anchor === "center" && group?.anchor === "center";
  const floatSource = isCenterFloatingGroup ? group : override;
  // "center" is a floating layer. Center tab groups keep their own floating
  // rect instead of becoming dock slots that stretch across the center area.
  //
  // notification_hud floats by DEFAULT only (not hard-locked like "center"): its
  // render function returns null while there's nothing to show, so left docked
  // alongside a persistent panel (e.g. a quest tracker sharing "top"), that sibling
  // visibly jumps every time a notification appears or clears - even while standing
  // still, since notifications aren't tied to movement. Floating by default avoids
  // that out of the box, but an explicit dock override (drag it onto a dock zone) is
  // still respected - it's the user's call to accept the jump-risk in exchange for
  // having it docked.
  const isNotification = module?.nodeType === "notification_hud";
  const mode = anchor === "center"
    ? "float"
    : (override?.mode === "dock" ? "dock" : (override?.mode === "float" || isNotification ? "float" : "dock"));
  const defaultWidthPct = GAME_HUD_DEFAULT_FLOAT_WIDTH_PCT;
  const defaultHeightPct = GAME_HUD_DEFAULT_FLOAT_HEIGHT_PCT;
  const defaultXPct = (anchor === "center" || isNotification) ? 50 - defaultWidthPct / 2 : 50;
  const defaultYPct = anchor === "center" ? 50 - defaultHeightPct / 2 : (isNotification ? 4 : 50);
  return {
    mode: mode,
    anchor: anchor,
    xPct: clamp(num(floatSource?.xPct, defaultXPct), 0, 96),
    yPct: clamp(num(floatSource?.yPct, defaultYPct), 0, 96),
    widthPct: clamp(num(floatSource?.widthPct, defaultWidthPct), GAME_HUD_MIN_PANEL_WIDTH_PCT, 96),
    heightPct: clamp(num(floatSource?.heightPct, defaultHeightPct), GAME_HUD_MIN_PANEL_HEIGHT_PCT, 92),
    scale: clamp(num(floatSource?.scale, 1), 0.55, 1.8)
  };
}

function createGameHudDockTools(anchor) {
  const tools = document.createElement("div");
  tools.className = "gameHudDockTools";
  tools.dataset.gameHudDockTools = anchor;
  const label = document.createElement("strong");
  label.textContent = anchor.replace("-", " ");
  tools.appendChild(label);
  return tools;
}

// kind: "col-left" | "col-right" | "top-height" | "bottom-height" |
// "top-inset-left" | "top-inset-right" | "bottom-inset-left" | "bottom-inset-right"
function createGameHudGridSplitter(kind) {
  const splitter = document.createElement("button");
  splitter.type = "button";
  const vertical = kind === "col-left" || kind === "col-right" || kind.indexOf("inset") !== -1;
  splitter.className = "gameHudGridSplitter gameHudGridSplitter--" + (vertical ? "column" : "row");
  splitter.dataset.gameHudGridSplitter = "1";
  splitter.dataset.gameHudGridKind = kind;
  splitter.setAttribute("aria-label", "HUD layout aanpassen (" + kind + ")");
  return splitter;
}

// Splitters are positioned from the live rendered rects of the left/top/center/
// bottom/right docks, not from precomputed percentages - top/bottom are content-fit
// by default so their true edges can only be known after layout.
function positionGameHudGridSplitters() {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root || !elements.anchors) return;
  const splitters = elements.gridSplitters || [];
  if (!splitters.length) return;
  const left = elements.anchors.left, right = elements.anchors.right;
  const top = elements.anchors.top, bottom = elements.anchors.bottom;
  if (!left || !right || !top || !bottom) return;
  const rootRect = elements.root.getBoundingClientRect();
  const leftRect = left.getBoundingClientRect();
  const rightRect = right.getBoundingClientRect();
  const topRect = top.getBoundingClientRect();
  const bottomRect = bottom.getBoundingClientRect();
  const gridRect = elements.dockGrid.getBoundingClientRect();
  const rx = rootRect.left, ry = rootRect.top;
  for (const splitter of splitters) {
    const kind = splitter.dataset.gameHudGridKind;
    if (kind === "col-left") {
      splitter.style.left = (leftRect.right - rx) + "px";
      splitter.style.top = (gridRect.top - ry) + "px";
      splitter.style.height = gridRect.height + "px";
      splitter.style.width = "";
    } else if (kind === "col-right") {
      splitter.style.left = (rightRect.left - rx) + "px";
      splitter.style.top = (gridRect.top - ry) + "px";
      splitter.style.height = gridRect.height + "px";
      splitter.style.width = "";
    } else if (kind === "top-height") {
      splitter.style.left = (topRect.left - rx) + "px";
      splitter.style.top = (topRect.bottom - ry) + "px";
      splitter.style.width = topRect.width + "px";
      splitter.style.height = "";
    } else if (kind === "bottom-height") {
      splitter.style.left = (bottomRect.left - rx) + "px";
      splitter.style.top = (bottomRect.top - ry) + "px";
      splitter.style.width = bottomRect.width + "px";
      splitter.style.height = "";
    } else if (kind === "top-inset-left") {
      splitter.style.left = (topRect.left - rx) + "px";
      splitter.style.top = (topRect.top - ry) + "px";
      splitter.style.height = topRect.height + "px";
      splitter.style.width = "";
    } else if (kind === "top-inset-right") {
      splitter.style.left = (topRect.right - rx) + "px";
      splitter.style.top = (topRect.top - ry) + "px";
      splitter.style.height = topRect.height + "px";
      splitter.style.width = "";
    } else if (kind === "bottom-inset-left") {
      splitter.style.left = (bottomRect.left - rx) + "px";
      splitter.style.top = (bottomRect.top - ry) + "px";
      splitter.style.height = bottomRect.height + "px";
      splitter.style.width = "";
    } else if (kind === "bottom-inset-right") {
      splitter.style.left = (bottomRect.right - rx) + "px";
      splitter.style.top = (bottomRect.top - ry) + "px";
      splitter.style.height = bottomRect.height + "px";
      splitter.style.width = "";
    }
  }
}

function applyGameHudGridSettings() {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root) return;
  const grid = gameHudGridOverrides();
  const panelOpacity = clamp(num(grid.panelOpacity, 1), 0, 1);
  const panelAlpha = Math.round(panelOpacity * 1000) / 1000;
  const alpha = function (base) { return String(Math.round(base * panelOpacity * 1000) / 1000); };
  elements.root.style.setProperty("--hud-col-left", grid.columns.left + "%");
  elements.root.style.setProperty("--hud-col-right", grid.columns.right + "%");
  elements.root.style.setProperty("--hud-top-height", grid.edges.top.heightPx != null ? grid.edges.top.heightPx + "px" : "auto");
  elements.root.style.setProperty("--hud-bottom-height", grid.edges.bottom.heightPx != null ? grid.edges.bottom.heightPx + "px" : "auto");
  elements.root.style.setProperty("--hud-top-inset-left", grid.edges.top.insetLeft + "%");
  elements.root.style.setProperty("--hud-top-inset-right", grid.edges.top.insetRight + "%");
  elements.root.style.setProperty("--hud-bottom-inset-left", grid.edges.bottom.insetLeft + "%");
  elements.root.style.setProperty("--hud-bottom-inset-right", grid.edges.bottom.insetRight + "%");
  elements.root.style.setProperty("--hud-gap", grid.gap + "px");
  elements.root.style.setProperty("--hud-outer-gap", grid.outerGap + "px");
  elements.root.style.setProperty("--hud-panel-opacity", String(panelAlpha));
  elements.root.style.setProperty("--hud-module-bg-alpha", alpha(0.82));
  elements.root.style.setProperty("--hud-status-bg-alpha", alpha(0.82));
  elements.root.style.setProperty("--hud-perf-bg-alpha", alpha(0.8));
  elements.root.style.setProperty("--hud-minimap-bg-alpha", alpha(1));
  elements.root.style.setProperty("--hud-tab-bg-alpha", alpha(0.68));
  elements.root.style.setProperty("--hud-tab-active-bg-alpha", alpha(0.92));
  elements.root.style.setProperty("--hud-module-shadow-alpha", alpha(0.3));
  elements.root.style.setProperty("--hud-status-shadow-alpha", alpha(0.34));
  elements.root.style.setProperty("--hud-perf-shadow-alpha", alpha(0.28));
  elements.root.style.setProperty("--hud-module-blur", (Math.round(10 * panelOpacity * 100) / 100) + "px");
  elements.root.style.setProperty("--hud-status-blur", (Math.round(12 * panelOpacity * 100) / 100) + "px");
  if (elements.profileSelect) elements.profileSelect.value = gameHudActiveProfileId();
  if (elements.gapInput) elements.gapInput.value = String(Math.round(grid.gap));
  if (elements.outerGapInput) elements.outerGapInput.value = String(Math.round(grid.outerGap));
  if (elements.panelOpacityInput) elements.panelOpacityInput.value = String(Math.round(panelOpacity * 100));
  positionGameHudGridSplitters();
  window.requestAnimationFrame(positionGameHudGridSplitters);
}

function createGameHudRangeControl(labelText, value, options = {}) {
  const label = document.createElement("label");
  label.className = "gameHudGapControl";
  const text = document.createElement("span");
  text.textContent = labelText;
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(options.min ?? 0);
  input.max = String(options.max ?? 24);
  input.step = String(options.step ?? 1);
  input.value = String(Math.round(value));
  if (options.datasetKey) input.dataset[options.datasetKey] = "1";
  label.append(text, input);
  return { label, input };
}

function createGameHudGapControl(value) {
  return createGameHudRangeControl("Gap", value, { max: 24, datasetKey: "gameHudGap" });
}

function createGameHudOuterGapControl(value) {
  return createGameHudRangeControl("Rand", value, { max: GAME_HUD_OUTER_GAP_MAX_PX, datasetKey: "gameHudOuterGap" });
}

function createGameHudPanelOpacityControl(value) {
  return createGameHudRangeControl("Panel BG", clamp(num(value, 1), 0, 1) * 100, {
    max: 100,
    datasetKey: "gameHudPanelOpacity"
  });
}

function createGameHudProfileControl(value) {
  const label = document.createElement("label");
  label.className = "gameHudGapControl gameHudProfileControl";
  const text = document.createElement("span");
  text.textContent = "Profiel";
  const select = document.createElement("select");
  select.dataset.gameHudProfileSelect = "1";
  for (const profileId of GAME_HUD_PROFILE_IDS) {
    const option = document.createElement("option");
    option.value = profileId;
    option.textContent = GAME_HUD_PROFILE_LABELS[profileId] || profileId;
    select.appendChild(option);
  }
  select.value = normalizeGameHudProfileId(value);
  label.append(text, select);
  return { label, select };
}

function createGameHudGridSplitters() {
  return [
    createGameHudGridSplitter("col-left"),
    createGameHudGridSplitter("col-right"),
    createGameHudGridSplitter("top-height"),
    createGameHudGridSplitter("bottom-height"),
    createGameHudGridSplitter("top-inset-left"),
    createGameHudGridSplitter("top-inset-right"),
    createGameHudGridSplitter("bottom-inset-left"),
    createGameHudGridSplitter("bottom-inset-right")
  ];
}

function refreshGameHudGridSplitters() {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root) return;
  for (const splitter of elements.gridSplitters || []) {
    splitter.hidden = state.hudLayout.editMode !== true;
  }
  positionGameHudGridSplitters();
}

function ensureGameHudRuntimeRoot() {
  if (state.hudLayout.elements && state.hudLayout.elements.root) {
    if (state.hudLayout.elements.root.isConnected) return state.hudLayout.elements;
    state.hudLayout.elements = null;
  }
  const root = document.createElement("section");
  root.className = "gameHudRuntimeRoot";
  root.dataset.hudId = "game_hud_runtime";
  const dockGrid = document.createElement("div");
  dockGrid.className = "gameHudDockGrid";
  root.appendChild(dockGrid);
  const anchors = {};
  function makeDock(anchor) {
    const node = document.createElement("div");
    node.className = "gameHudDock gameHudDock--" + anchor;
    node.dataset.hudDock = anchor;
    node.appendChild(createGameHudDockTools(anchor));
    anchors[anchor] = node;
    return node;
  }
  // left/right are full-height side columns; top/center/bottom stack inside the
  // center band that fills whatever width is left between them.
  const leftDock = makeDock("left");
  const centerBand = document.createElement("div");
  centerBand.className = "gameHudCenterBand";
  centerBand.append(makeDock("top"), makeDock("center"), makeDock("bottom"));
  const rightDock = makeDock("right");
  dockGrid.append(leftDock, centerBand, rightDock);
  const toolbar = document.createElement("div");
  toolbar.className = "gameHudToolbar";
  toolbar.innerHTML = '<button type="button" data-game-hud-control="toggle">HUD Editor</button><button type="button" class="gameHudToolbarReset" data-game-hud-control="reset-all">Reset</button>';
  const grid = gameHudGridOverrides();
  const profileControl = createGameHudProfileControl(gameHudActiveProfileId());
  const gapControl = createGameHudGapControl(grid.gap);
  const outerGapControl = createGameHudOuterGapControl(grid.outerGap);
  const panelOpacityControl = createGameHudPanelOpacityControl(grid.panelOpacity);
  toolbar.appendChild(profileControl.label);
  toolbar.appendChild(gapControl.label);
  toolbar.appendChild(outerGapControl.label);
  toolbar.appendChild(panelOpacityControl.label);
  const gridSplitters = createGameHudGridSplitters();
  for (const splitter of gridSplitters) root.appendChild(splitter);
  root.appendChild(toolbar);
  root.addEventListener("click", handleGameHudRuntimeClick);
  root.addEventListener("change", handleGameHudRuntimeChange);
  root.addEventListener("input", handleGameHudRuntimeChange);
  root.addEventListener("pointerdown", handleGameHudPointerDown);
  // "scroll" doesn't bubble, so this has to listen in the capture phase to
  // catch it from any scrollable descendant (panel body, a long list inside
  // one, a vertical tab strip, ...) - see handleGameHudScroll/styles.css.
  root.addEventListener("scroll", handleGameHudScroll, true);
  window.addEventListener("pointermove", handleGameHudPointerMove);
  window.addEventListener("pointerup", finishGameHudPointerEdit);
  window.addEventListener("pointercancel", finishGameHudPointerEdit);
  window.addEventListener("resize", positionGameHudGridSplitters);
  hud.appendChild(root);
  state.hudLayout.elements = {
    root: root,
    dockGrid: dockGrid,
    centerBand: centerBand,
    anchors: anchors,
    toolbar: toolbar,
    profileSelect: profileControl.select,
    gapInput: gapControl.input,
    outerGapInput: outerGapControl.input,
    panelOpacityInput: panelOpacityControl.input,
    gridSplitters: gridSplitters
  };
  applyGameHudGridSettings();
  refreshGameHudEditState();
  return state.hudLayout.elements;
}

function refreshGameHudEditState() {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root) return;
  elements.root.classList.toggle("gameHudRuntimeRoot--editing", state.hudLayout.editMode === true);
  applyGameHudGridSettings();
  if (elements.toolbar) {
    elements.toolbar.classList.toggle("gameHudToolbar--editing", state.hudLayout.editMode === true);
    const toggle = elements.toolbar.querySelector('[data-game-hud-control="toggle"]');
    if (toggle) toggle.textContent = state.hudLayout.editMode ? "Klaar" : "HUD Editor";
  }
  refreshGameHudGridSplitters();
}

function setGameHudEditMode(enabled) {
  const wasEditMode = state.hudLayout.editMode === true;
  state.hudLayout.editMode = enabled === true;
  state.hudLayout.drag = null;
  state.hudLayout.resize = null;
  state.hudLayout.gridResize = null;
  state.hudLayout.stackResize = null;
  state.hudLayout.deferredDockRefresh = false;
  refreshGameHudEditState();
  if (wasEditMode !== state.hudLayout.editMode) rerenderGameHudPanels();
  else refreshGameHudDockStacks();
}

function rerenderGameHudPanels(options = {}) {
  renderNode03Hud();
  renderNode04Hud();
  renderNode05Hud();
  if (options.forceMinimap === true && state.minimapHud.elements) state.minimapHud.signature = null;
  refreshGameMinimapHud();
  refreshGameHudDockStacks();
}

function isGameHudScrollRenderHoldActive() {
  return num(state.hudLayout.scrollHoldUntil, 0) > performance.now();
}

function holdGameHudRenderForScroll() {
  state.hudLayout.scrollHoldUntil = performance.now() + GAME_HUD_SCROLL_RENDER_HOLD_MS;
  if (state.hudLayout.scrollHoldTimerId) window.clearTimeout(state.hudLayout.scrollHoldTimerId);
  state.hudLayout.scrollHoldTimerId = window.setTimeout(function () {
    state.hudLayout.scrollHoldTimerId = 0;
    flushDeferredGameHudPanelRender();
  }, GAME_HUD_SCROLL_RENDER_HOLD_MS + 40);
}

function isGameHudLayoutInteractionActive() {
  return Boolean(
    state.hudLayout.drag
    || state.hudLayout.resize
    || state.hudLayout.gridResize
    || state.hudLayout.stackResize
    || state.hudLayout.pendingTabDrag
    || isGameHudScrollRenderHoldActive()
  );
}

function deferGameHudPanelRender() {
  state.hudLayout.deferredPanelRender = true;
}

function deferGameHudDockRefresh() {
  state.hudLayout.deferredDockRefresh = true;
}

function flushDeferredGameHudDockRefresh() {
  if (!state.hudLayout.deferredDockRefresh || isGameHudLayoutInteractionActive()) return;
  state.hudLayout.deferredDockRefresh = false;
  refreshGameHudDockStacks();
}

function flushDeferredGameHudPanelRender() {
  if (isGameHudLayoutInteractionActive()) return;
  if (!state.hudLayout.deferredPanelRender) {
    flushDeferredGameHudDockRefresh();
    return;
  }
  state.hudLayout.deferredPanelRender = false;
  state.hudLayout.deferredDockRefresh = false;
  rerenderGameHudPanels();
}

function scheduleGameHudDockRefresh() {
  if (state.hudLayout.refreshQueued) return;
  state.hudLayout.refreshQueued = true;
  window.requestAnimationFrame(function () {
    state.hudLayout.refreshQueued = false;
    if (isGameHudLayoutInteractionActive()) {
      deferGameHudDockRefresh();
      return;
    }
    refreshGameHudDockStacks();
  });
}

function gameHudDockFrames(dock) {
  return Array.from(dock.querySelectorAll(":scope > .gameHudPanelFrame, :scope > .gameHudTabGroup > .gameHudPanelFrame")).filter(function (frame) {
    return frame.dataset.layoutMode !== "float";
  }).sort(function (left, right) {
    const diff = num(left.style.order, 0) - num(right.style.order, 0);
    if (diff) return diff;
    return String(left.dataset.moduleId || "").localeCompare(String(right.dataset.moduleId || ""));
  });
}

// Un-nests any tab-group wrappers built by the previous refresh, putting their
// member frames back as direct children of the dock. refreshGameHudDockStacks
// rebuilds groups from the persisted grid.groups data on every call, so no
// wrapper needs to survive between refreshes.
function unwrapGameHudTabGroups(root) {
  for (const wrapper of Array.from(root.querySelectorAll(".gameHudTabGroup"))) {
    const dock = wrapper.parentElement;
    if (dock) {
      for (const frame of Array.from(wrapper.querySelectorAll(":scope > .gameHudPanelFrame"))) {
        dock.insertBefore(frame, wrapper);
      }
    }
    wrapper.remove();
  }
}

// Drops missing group members for personal profiles. Global defaults keep their
// saved members across partial HUD renders so tab stacks are not dissolved while
// panels are still loading.
function pruneGameHudGroups() {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root) return;
  const groups = gameHudGroupsMap();
  const keepMissingMembers = isGameHudDefaultProfile();
  const presentIds = new Set(Array.from(elements.root.querySelectorAll(".gameHudPanelFrame")).map(function (frame) {
    return frame.dataset.moduleId || "";
  }));
  let changed = false;
  for (const [groupId, group] of Object.entries(groups)) {
    if (!keepMissingMembers) {
      const kept = group.memberIds.filter(function (id) { return presentIds.has(id); });
      if (kept.length !== group.memberIds.length) {
        group.memberIds = kept;
        changed = true;
      }
    }
    if (group.memberIds.length < 2) {
      const inheritedSize = Math.max(0, num(group.sizePct, 0));
      for (const id of group.memberIds) {
        const patch = { groupId: null };
        if (inheritedSize > 0) patch.sizePct = inheritedSize;
        setGameHudModuleOverride(id, patch);
      }
      delete groups[groupId];
      changed = true;
      continue;
    }
    if (!group.memberIds.includes(group.activeModuleId)) {
      group.activeModuleId = group.memberIds[0];
      changed = true;
    }
  }
  if (changed) writeGameHudLayoutOverrides(readGameHudLayoutOverrides());
}

function ensureGameHudDefaultTabGroups() {
  const overrides = readGameHudLayoutOverrides();
  const grid = ensureGameHudGridOverrides(overrides);
  if (grid.defaultGroupsApplied === true || Object.keys(grid.groups || {}).length > 0) return false;
  const root = state.hudLayout.elements?.root || null;
  if (!root) return false;
  const frames = Array.from(root.querySelectorAll(".gameHudPanelFrame")).filter(function (frame) {
    return frame.dataset.layoutMode !== "float" && !gameHudModuleGroupId(frame.dataset.moduleId || "");
  });
  let created = false;
  for (const preset of GAME_HUD_DEFAULT_TAB_GROUPS) {
    const anchor = normalizeGameHudAnchor(preset.anchor, "left");
    const members = preset.nodeTypes
      .map(function (nodeType) {
        return frames.find(function (frame) {
          return frame.dataset.nodeType === nodeType && normalizeGameHudAnchor(frame.dataset.hudDock, anchor) === anchor;
        }) || null;
      })
      .filter(Boolean);
    if (members.length < 2) continue;
    const active = members.find(function (frame) { return frame.dataset.nodeType === preset.activeNodeType; }) || members[0];
    createGameHudGroup(anchor, members.map(function (frame) { return frame.dataset.moduleId || ""; }), {
      activeModuleId: active.dataset.moduleId || ""
    });
    created = true;
  }
  if (created) {
    const next = readGameHudLayoutOverrides();
    ensureGameHudGridOverrides(next).defaultGroupsApplied = true;
    writeGameHudLayoutOverrides(next);
  }
  return created;
}

// A "slot" is one row position inside a dock: either a single panel frame, or
// a tab group of 2+ frames sharing one spot. A grouped module whose sibling(s)
// aren't currently present in this dock (e.g. mid-drag, floating) just renders
// as a plain panel slot instead - grouping only ever reflects what's actually
// on screen right now. Slot order follows the (content-type-unique) style
// order of its earliest member, so grouping two panels never reshuffles where
// the pair sits among its dock siblings.
function gameHudDockSlots(dock, anchor) {
  const frames = gameHudDockFrames(dock);
  const slots = [];
  const consumed = new Set();
  for (const frame of frames) {
    const moduleId = frame.dataset.moduleId || "";
    if (consumed.has(moduleId)) continue;
    const groupId = gameHudModuleGroupId(moduleId);
    const group = groupId ? gameHudGroup(groupId) : null;
    const memberFrames = group && group.anchor === anchor
      ? group.memberIds.map(function (id) { return frames.find(function (f) { return f.dataset.moduleId === id; }); }).filter(Boolean)
      : [];
    if (memberFrames.length >= 2) {
      for (const memberFrame of memberFrames) consumed.add(memberFrame.dataset.moduleId || "");
      slots.push({
        type: "group",
        groupId: groupId,
        frames: memberFrames,
        order: Math.min.apply(null, memberFrames.map(function (f) { return num(f.style.order, 0); }))
      });
    } else {
      slots.push({ type: "panel", frame: frame, order: num(frame.style.order, 0) });
    }
  }
  slots.sort(function (a, b) { return a.order - b.order; });
  return slots;
}

// Panel slots come in two shapes: a live { frame } from gameHudDockSlots
// (synchronous, always fresh), or a stale-safe { moduleId } key kept across
// an interaction that spans multiple event turns (e.g. a stack-slider drag -
// see handleGameHudPointerDown/Move) where the frame node might get replaced
// mid-drag by an unrelated HUD data rebuild.
function gameHudSlotModuleId(slot) {
  return slot.moduleId || (slot.frame ? slot.frame.dataset.moduleId : "") || "";
}

function gameHudSlotSizePct(slot) {
  if (slot.type === "group") {
    const group = gameHudGroup(slot.groupId);
    return Math.max(0, num(group?.sizePct, 0));
  }
  const override = gameHudModuleOverride(gameHudSlotModuleId(slot)) || {};
  return Math.max(0, num(override.sizePct, 0));
}

function normalizeGameHudPercentValues(values, minPct = GAME_HUD_DOCK_STACK_MIN_PCT) {
  const count = values.length;
  if (!count) return [];
  const min = Math.max(0, Math.min(100 / count, num(minPct, 0)));
  const raw = values.map(function (value) { return Math.max(0, num(value, 0)); });
  const locked = new Set();
  let result = new Array(count).fill(0);
  for (let guard = 0; guard < count + 2; guard += 1) {
    const open = raw.map(function (_value, index) { return index; }).filter(function (index) { return !locked.has(index); });
    const remainingPct = Math.max(0, 100 - locked.size * min);
    const openTotal = open.reduce(function (sum, index) { return sum + raw[index]; }, 0);
    let changed = false;
    for (const index of open) {
      const pct = openTotal > 0 ? raw[index] / openTotal * remainingPct : remainingPct / Math.max(1, open.length);
      if (pct < min && open.length > 1) {
        locked.add(index);
        result[index] = min;
        changed = true;
      } else {
        result[index] = pct;
      }
    }
    if (!changed) break;
  }
  for (const index of locked) result[index] = min;
  let total = result.reduce(function (sum, value) { return sum + value; }, 0);
  if (total <= 0) result = result.map(function () { return 100 / count; });
  else result = result.map(function (value) { return value / total * 100; });
  let roundedTotal = 0;
  const rounded = result.map(function (value, index) {
    const next = index === count - 1 ? 100 - roundedTotal : Math.round(value * 100) / 100;
    roundedTotal += next;
    return next;
  });
  return rounded;
}

function normalizeSlotSizes(slots) {
  if (!slots.length) return [];
  const raw = slots.map(gameHudSlotSizePct);
  const hasCustom = raw.some(function (value) { return value > 0; });
  if (!hasCustom) return slots.map(function () { return 100 / slots.length; });
  const customTotal = raw.reduce(function (sum, value) { return sum + (value > 0 ? value : 0); }, 0);
  const missing = raw.filter(function (value) { return value <= 0; }).length;
  const filled = raw.map(function (value) {
    if (value > 0) return value;
    if (!missing) return value;
    return customTotal < 100 ? (100 - customTotal) / missing : 100 / slots.length;
  });
  return normalizeGameHudPercentValues(filled);
}

function gameHudStableSlotRef(slot) {
  if (slot.type === "group") return { type: "group", groupId: slot.groupId };
  return { type: "panel", moduleId: gameHudSlotModuleId(slot) };
}

function gameHudSlotRefEquals(left, right) {
  if (!left || !right || left.type !== right.type) return false;
  if (left.type === "group") return String(left.groupId || "") === String(right.groupId || "");
  return String(left.moduleId || "") === String(right.moduleId || "");
}

function gameHudSlotRefForFrame(frame) {
  const moduleId = frame?.dataset?.moduleId || "";
  const anchor = normalizeGameHudAnchor(frame?.dataset?.hudDock || frame?.dataset?.defaultAnchor, "left");
  const groupId = gameHudModuleGroupId(moduleId);
  const group = groupId ? gameHudGroup(groupId) : null;
  if (group && group.anchor === anchor) return { type: "group", groupId: groupId };
  return { type: "panel", moduleId: moduleId };
}

function gameHudDockSlotNodeFromRef(anchor, slotRef) {
  const dock = state.hudLayout.elements?.anchors?.[normalizeGameHudAnchor(anchor, "left")] || null;
  if (!dock || !slotRef) return null;
  if (slotRef.type === "group") return gameHudDockSlotNode(dock, "group", slotRef.groupId);
  return gameHudDockSlotNode(dock, "panel", slotRef.moduleId);
}

function setGameHudSlotOrder(slot, order) {
  const rounded = Math.round(num(order, 0));
  if (slot.type === "group") {
    const group = gameHudGroup(slot.groupId);
    for (const memberId of Array.isArray(group?.memberIds) ? group.memberIds : []) {
      setGameHudModuleOverride(memberId, { order: rounded });
    }
    for (const frame of slot.frames || []) frame.style.order = String(rounded);
    return;
  }
  const moduleId = gameHudSlotModuleId(slot);
  if (moduleId) setGameHudModuleOverride(moduleId, { order: rounded });
  if (slot.frame) slot.frame.style.order = String(rounded);
}

function normalizeGameHudDockOrders(anchor) {
  const key = normalizeGameHudAnchor(anchor, "left");
  const dock = state.hudLayout.elements?.anchors?.[key] || null;
  if (!dock) return [];
  const slots = gameHudDockSlots(dock, key);
  slots.forEach(function (slot, index) {
    setGameHudSlotOrder(slot, (index + 1) * GAME_HUD_PANEL_ORDER_STEP);
  });
  return gameHudDockSlots(dock, key);
}

function gameHudSlotOrderByRef(anchor, slotRef, fallback = GAME_HUD_PANEL_ORDER_STEP) {
  const key = normalizeGameHudAnchor(anchor, "left");
  const dock = state.hudLayout.elements?.anchors?.[key] || null;
  if (!dock || !slotRef) return fallback;
  const slot = gameHudDockSlots(dock, key).find(function (candidate) {
    return gameHudSlotRefEquals(gameHudStableSlotRef(candidate), slotRef);
  });
  return slot ? num(slot.order, fallback) : fallback;
}

function gameHudInsertOrder(anchor, targetSlot, placement) {
  const key = normalizeGameHudAnchor(anchor, "left");
  const dock = state.hudLayout.elements?.anchors?.[key] || null;
  const slots = dock ? gameHudDockSlots(dock, key) : [];
  if (!slots.length) return GAME_HUD_PANEL_ORDER_STEP;
  const targetIndex = targetSlot ? slots.findIndex(function (slot) {
    return gameHudSlotRefEquals(gameHudStableSlotRef(slot), targetSlot);
  }) : -1;
  if (targetIndex < 0) {
    return num(slots[slots.length - 1]?.order, 0) + GAME_HUD_PANEL_ORDER_STEP;
  }
  const beforeSlot = placement === "before" ? slots[targetIndex - 1] : slots[targetIndex];
  const afterSlot = placement === "before" ? slots[targetIndex] : slots[targetIndex + 1];
  const beforeOrder = beforeSlot ? num(beforeSlot.order, null) : null;
  const afterOrder = afterSlot ? num(afterSlot.order, null) : null;
  if (beforeOrder !== null && afterOrder !== null && afterOrder > beforeOrder) {
    return Math.round((beforeOrder + afterOrder) / 2);
  }
  if (beforeOrder !== null) return Math.round(beforeOrder + GAME_HUD_PANEL_ORDER_STEP);
  if (afterOrder !== null) return Math.round(afterOrder - GAME_HUD_PANEL_ORDER_STEP);
  return GAME_HUD_PANEL_ORDER_STEP;
}

function gameHudInsertionTargetAtPoint(dock, anchor, clientX, clientY) {
  const slots = gameHudDockSlots(dock, anchor);
  if (!slots.length) return { kind: "row", anchor: anchor };
  const coordinate = clientY;
  for (const slot of slots) {
    const node = slot.type === "group" ? gameHudDockSlotNode(dock, "group", slot.groupId) : slot.frame;
    if (!node) continue;
    const rect = node.getBoundingClientRect();
    if (coordinate < rect.top + rect.height / 2) {
      return { kind: "row", anchor: anchor, targetSlot: gameHudStableSlotRef(slot), placement: "before" };
    }
  }
  return { kind: "row", anchor: anchor, targetSlot: gameHudStableSlotRef(slots[slots.length - 1]), placement: "after" };
}

function gameHudSlotHasModule(slot, moduleId) {
  const id = String(moduleId || "").trim();
  if (!id) return false;
  if (slot.type === "group") {
    const group = gameHudGroup(slot.groupId);
    return Array.isArray(group?.memberIds) && group.memberIds.includes(id);
  }
  return gameHudSlotModuleId(slot) === id;
}

function freezeGameHudDockSlotSizes(anchor) {
  const key = normalizeGameHudAnchor(anchor, "left");
  const dock = state.hudLayout.elements?.anchors?.[key] || null;
  if (!dock) return { slots: [], sizes: [], sizeByModuleId: new Map(), sizeByGroupId: new Map() };
  const slots = gameHudDockSlots(dock, key);
  const sizes = normalizeSlotSizes(slots);
  const snapshot = { slots, sizes, sizeByModuleId: new Map(), sizeByGroupId: new Map() };
  slots.forEach(function (slot, index) {
    const size = sizes[index] || (100 / Math.max(1, slots.length));
    persistSlotSizePct(gameHudStableSlotRef(slot), size);
    if (slot.type === "group") {
      snapshot.sizeByGroupId.set(slot.groupId, size);
      const group = gameHudGroup(slot.groupId);
      for (const memberId of Array.isArray(group?.memberIds) ? group.memberIds : []) {
        snapshot.sizeByModuleId.set(memberId, size);
      }
    } else {
      snapshot.sizeByModuleId.set(gameHudSlotModuleId(slot), size);
    }
  });
  return snapshot;
}

function applyDockFrameSize(node, sizePct) {
  const pct = clamp(sizePct, GAME_HUD_DOCK_STACK_MIN_PCT, 100);
  node.style.setProperty("--hud-panel-basis", pct + "%");
}

function persistSlotSizePct(slot, sizePct) {
  const rounded = Math.round(clamp(sizePct, GAME_HUD_DOCK_STACK_MIN_PCT, 100) * 100) / 100;
  if (slot.type === "group") {
    writeGameHudGroups(function (groups) {
      const group = groups[slot.groupId];
      if (group) group.sizePct = rounded;
    });
    return;
  }
  setGameHudModuleOverride(gameHudSlotModuleId(slot), { sizePct: rounded });
}

function createGameHudStackSlider(anchor, beforeSlot, afterSlot) {
  const slider = document.createElement("button");
  slider.type = "button";
  slider.className = "gameHudStackSlider";
  slider.dataset.gameHudStackSlider = "1";
  slider.dataset.gameHudDockAnchor = anchor;
  slider.dataset.beforeSlotKind = beforeSlot.type;
  slider.dataset.beforeSlotKey = beforeSlot.type === "group" ? beforeSlot.groupId : (beforeSlot.frame.dataset.moduleId || "");
  slider.dataset.afterSlotKind = afterSlot.type;
  slider.dataset.afterSlotKey = afterSlot.type === "group" ? afterSlot.groupId : (afterSlot.frame.dataset.moduleId || "");
  slider.style.order = String(Math.round((beforeSlot.order + afterSlot.order) / 2));
  slider.setAttribute("aria-label", "Resize dock panels");
  return slider;
}

// Wraps a group's member frames plus a tab bar into one dock slot. The bar is
// always the wrapper's first DOM child; CSS picks the flex-direction per
// anchor (see styles.css) so it lands on the inner edge for left/right docks
// and above the content for top/bottom/center ones.
function applyGameHudFloatingTabGroupLayout(wrapper, layout) {
  const patch = gameHudFloatPatchFromLayout(layout);
  wrapper.dataset.hudDock = "center";
  wrapper.dataset.layoutMode = "float";
  wrapper.style.setProperty("--hud-panel-scale", String(patch.scale || 1));
  wrapper.style.left = patch.xPct + "%";
  wrapper.style.top = patch.yPct + "%";
  wrapper.style.width = patch.widthPct + "%";
  wrapper.style.height = patch.heightPct + "%";
}

function createGameHudTabGroup(anchor, groupId, frames, options = {}) {
  const wrapper = document.createElement("div");
  wrapper.className = "gameHudTabGroup gameHudTabGroup--" + anchor;
  if (options.floating === true) wrapper.classList.add("gameHudTabGroup--floating");
  wrapper.dataset.gameHudGroupId = groupId;
  wrapper.dataset.hudDock = anchor;
  const group = gameHudGroup(groupId);
  const activeId = group?.activeModuleId || "";
  const activeFrame = frames.find(function (frame) { return frame.dataset.moduleId === activeId; }) || frames[0];
  const activeModuleId = activeFrame?.dataset.moduleId || "";
  const bar = document.createElement("div");
  bar.className = "gameHudDockTabBar";
  for (const frame of frames) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.gameHudTabGroupId = groupId;
    button.dataset.gameHudTabModuleId = frame.dataset.moduleId || "";
    button.className = frame.dataset.moduleId === activeModuleId ? "gameHudDockTab gameHudDockTab--active" : "gameHudDockTab";
    button.textContent = frame.dataset.panelTitle || gameHudPanelTitle({ moduleId: frame.dataset.moduleId, nodeType: frame.dataset.nodeType });
    bar.appendChild(button);
    frame.classList.toggle("gameHudPanelFrame--tabHidden", frame.dataset.moduleId !== activeModuleId);
    applyDockFrameSize(frame, 100);
  }
  wrapper.appendChild(bar);
  for (const frame of frames) wrapper.appendChild(frame);
  if (activeModuleId && activeModuleId !== activeId) {
    writeGameHudGroups(function (groups) {
      const g = groups[groupId];
      if (g) g.activeModuleId = activeModuleId;
    });
  }
  return wrapper;
}

function refreshGameHudFloatingTabGroups(root) {
  const frames = Array.from(root.querySelectorAll(":scope > .gameHudPanelFrame")).filter(function (frame) {
    return frame.dataset.layoutMode === "float" && normalizeGameHudAnchor(frame.dataset.hudDock, "center") === "center";
  });
  const consumed = new Set();
  for (const frame of frames) {
    const moduleId = frame.dataset.moduleId || "";
    if (!moduleId || consumed.has(moduleId)) continue;
    const groupId = gameHudModuleGroupId(moduleId);
    const group = groupId ? gameHudGroup(groupId) : null;
    if (!group || group.anchor !== "center") continue;
    const memberFrames = group.memberIds
      .map(function (id) { return frames.find(function (candidate) { return candidate.dataset.moduleId === id; }); })
      .filter(Boolean);
    if (memberFrames.length < 2) continue;
    for (const memberFrame of memberFrames) consumed.add(memberFrame.dataset.moduleId || "");
    const wrapper = createGameHudTabGroup("center", groupId, memberFrames, { floating: true });
    applyGameHudFloatingTabGroupLayout(wrapper, group);
    root.appendChild(wrapper);
    for (const memberFrame of memberFrames) restoreGameHudFrameScroll(memberFrame);
  }
}

function refreshGameHudDockStacks() {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root) return;
  state.hudLayout.deferredDockRefresh = false;
  applyGameHudGridSettings();
  unwrapGameHudTabGroups(elements.root);
  for (const old of Array.from(elements.root.querySelectorAll(".gameHudStackSlider"))) old.remove();
  pruneGameHudGroups();
  ensureGameHudDefaultTabGroups();
  for (const dock of Object.values(elements.anchors || {})) {
    const anchor = normalizeGameHudAnchor(dock.dataset.hudDock, "left");
    const slots = gameHudDockSlots(dock, anchor);
    dock.classList.toggle("gameHudDock--empty", slots.length === 0);
    const tools = dock.querySelector(".gameHudDockTools");
    let cursor = tools || null;
    const nodes = slots.map(function (slot) {
      let node;
      if (slot.type === "group") {
        node = createGameHudTabGroup(anchor, slot.groupId, slot.frames);
        node.style.order = String(slot.order);
      } else {
        node = slot.frame;
        node.classList.remove("gameHudPanelFrame--tabHidden");
      }
      if (cursor) cursor.after(node);
      else dock.insertBefore(node, dock.firstChild);
      cursor = node;
      return node;
    });
    const sizes = normalizeSlotSizes(slots);
    // top/bottom are content-fit docks (CSS ignores --hud-panel-basis there, see
    // styles.css), so a slider to redistribute % height between two stacked panels
    // would just be dead UI - only offer it where the dock has a definite height.
    const stackSliderAllowed = anchor !== "top" && anchor !== "bottom";
    slots.forEach(function (slot, index) {
      applyDockFrameSize(nodes[index], sizes[index] || (100 / slots.length));
      for (const frame of slot.type === "group" ? slot.frames || [] : [slot.frame]) {
        if (frame) restoreGameHudFrameScroll(frame);
      }
      if (stackSliderAllowed && state.hudLayout.editMode === true && index < slots.length - 1) {
        const slider = createGameHudStackSlider(anchor, slot, slots[index + 1]);
        dock.insertBefore(slider, nodes[index + 1]);
      }
    });
  }
  refreshGameHudFloatingTabGroups(elements.root);
  scheduleGameHudPassthroughRefresh();
}

// Poll-driven panels (node03/04/05) get fully torn down and rebuilt from
// scratch whenever their data signature changes - several times a minute
// during normal play - which would otherwise snap any scrolled list (quest
// tracker, inventory, mail, ...) back to the top mid-read. Keyed by moduleId
// (stable across a rebuild) + each scrolled element's className (stable
// across renders of the same module, since it's built by the same template
// code every time) so a fresh scroll position survives the swap.
const gameHudScrollMemory = new Map();
const gameHudProgrammaticScrollUntil = new WeakMap();
const GAME_HUD_PROGRAMMATIC_SCROLL_SUPPRESS_MS = 180;

const GAME_HUD_SCROLL_AREA_SELECTOR = [
  ".gameHudPanelBody",
  ".node03Module",
  ".node04Module",
  ".node05Module",
  ".status-panel",
  ".status-body",
  ".node03TrackedEditorList",
  ".node03Module--interactions",
  ".node04Module--tracker",
  ".gameHudDockTabBar"
].join(",");

function markGameHudProgrammaticScroll(el) {
  if (!el) return;
  gameHudProgrammaticScrollUntil.set(el, performance.now() + GAME_HUD_PROGRAMMATIC_SCROLL_SUPPRESS_MS);
}

function isGameHudProgrammaticScroll(el) {
  return num(gameHudProgrammaticScrollUntil.get(el), 0) > performance.now();
}

function gameHudScrollElementKey(el, indexByBase) {
  if (!el) return "";
  let base = "";
  if (el.classList && el.classList.contains("gameHudPanelBody")) {
    base = "panel-body";
  } else if (el.dataset?.gameHudScrollKey) {
    base = "data:" + el.dataset.gameHudScrollKey;
  } else if (el.classList && el.classList.length) {
    base = Array.from(el.classList)
      .filter(function (className) { return className !== "gameHudScrollbar--active"; })
      .sort()
      .join(".");
  }
  if (!base) base = String(el.tagName || "node").toLowerCase();
  const index = indexByBase.get(base) || 0;
  indexByBase.set(base, index + 1);
  return base + "#" + index;
}

function gameHudFrameScrollCandidates(frame) {
  return [frame].concat(Array.from(frame.querySelectorAll("*")));
}

function captureGameHudFrameScroll(frame, options = {}) {
  const moduleId = frame.dataset.moduleId || "";
  if (!moduleId) return;
  const positions = new Map();
  const indexByBase = new Map();
  for (const el of gameHudFrameScrollCandidates(frame)) {
    const key = gameHudScrollElementKey(el, indexByBase);
    if (el.scrollTop > 0 || el.scrollLeft > 0) {
      positions.set(key, { top: el.scrollTop, left: el.scrollLeft });
    }
  }
  if (positions.size) gameHudScrollMemory.set(moduleId, positions);
  else if (options.clearEmpty !== false) gameHudScrollMemory.delete(moduleId);
}

function restoreGameHudFrameScroll(frame) {
  const moduleId = frame.dataset.moduleId || "";
  const positions = moduleId ? gameHudScrollMemory.get(moduleId) : null;
  if (!positions || !positions.size) return;
  const apply = function () {
    if (!frame.isConnected) return;
    const indexByBase = new Map();
    for (const el of gameHudFrameScrollCandidates(frame)) {
      const pos = positions.get(gameHudScrollElementKey(el, indexByBase));
      if (pos) {
        if (el.scrollTop !== pos.top || el.scrollLeft !== pos.left) markGameHudProgrammaticScroll(el);
        el.scrollTop = pos.top;
        el.scrollLeft = pos.left;
      }
    }
  };
  apply();
  window.requestAnimationFrame(function () {
    apply();
    window.requestAnimationFrame(apply);
  });
  window.setTimeout(apply, 80);
}

function clearGameHudFamily(family) {
  const elements = ensureGameHudRuntimeRoot();
  const selector = '.gameHudPanelFrame[data-runtime-family="' + String(family || "").replace(/"/g, "") + '"]';
  for (const node of Array.from(elements.root.querySelectorAll(selector))) {
    captureGameHudFrameScroll(node, { clearEmpty: false });
    node.remove();
  }
  scheduleGameHudDockRefresh();
}

function gameHudFamilyFrameSelector(family) {
  return '.gameHudPanelFrame[data-runtime-family="' + String(family || "").replace(/"/g, "") + '"]';
}

function beginGameHudFamilyRender(family) {
  const elements = ensureGameHudRuntimeRoot();
  for (const frame of Array.from(elements.root.querySelectorAll(gameHudFamilyFrameSelector(family)))) {
    captureGameHudFrameScroll(frame, { clearEmpty: false });
    frame.dataset.gameHudRenderStale = "1";
  }
}

function endGameHudFamilyRender(family) {
  const elements = ensureGameHudRuntimeRoot();
  const selector = gameHudFamilyFrameSelector(family) + '[data-game-hud-render-stale="1"]';
  for (const frame of Array.from(elements.root.querySelectorAll(selector))) {
    captureGameHudFrameScroll(frame, { clearEmpty: false });
    frame.remove();
  }
  scheduleGameHudDockRefresh();
}

function reusableGameHudPanelFrame(family, moduleId) {
  const elements = ensureGameHudRuntimeRoot();
  const selector = gameHudFamilyFrameSelector(family) + '[data-module-id="' + gameHudCssEscape(moduleId) + '"]';
  return elements.root.querySelector(selector);
}

function gameHudPanelBody(frame) {
  return Array.from(frame.children).find(function (child) {
    return child.classList && child.classList.contains("gameHudPanelBody");
  }) || null;
}

function gameHudPanelFromEventTarget(target) {
  return target && typeof target.closest === "function" ? target.closest(".gameHudPanelFrame") : null;
}

function createGameHudPanelChrome(module, layout) {
  const chrome = document.createElement("div");
  chrome.className = "gameHudPanelChrome";
  const handle = document.createElement("span");
  handle.className = "gameHudDragHandle";
  handle.dataset.gameHudDrag = "1";
  handle.setAttribute("aria-hidden", "true");
  handle.title = "Sleep om te verplaatsen";
  const smaller = document.createElement("button");
  smaller.type = "button";
  smaller.dataset.gameHudControl = "scale-panel";
  smaller.dataset.gameHudScale = "-1";
  smaller.textContent = "-";
  const larger = document.createElement("button");
  larger.type = "button";
  larger.dataset.gameHudControl = "scale-panel";
  larger.dataset.gameHudScale = "1";
  larger.textContent = "+";
  const reset = document.createElement("button");
  reset.type = "button";
  reset.dataset.gameHudControl = "reset-panel";
  reset.textContent = "Reset";
  chrome.append(handle, smaller, larger, reset);
  return chrome;
}

function applyGameHudPanelLayout(frame, layout) {
  const elements = ensureGameHudRuntimeRoot();
  const anchor = normalizeGameHudAnchor(layout.anchor, "left");
  frame.dataset.hudDock = anchor;
  frame.dataset.layoutMode = layout.mode;
  frame.style.setProperty("--hud-panel-scale", String(layout.scale || 1));
  if (layout.mode === "float") {
    frame.classList.add("gameHudPanelFrame--floating");
    frame.style.left = clamp(num(layout.xPct, 40), 0, 96) + "%";
    frame.style.top = clamp(num(layout.yPct, 40), 0, 96) + "%";
    frame.style.width = clamp(num(layout.widthPct, GAME_HUD_DEFAULT_FLOAT_WIDTH_PCT), GAME_HUD_MIN_PANEL_WIDTH_PCT, 96) + "%";
    frame.style.height = clamp(num(layout.heightPct, GAME_HUD_DEFAULT_FLOAT_HEIGHT_PCT), GAME_HUD_MIN_PANEL_HEIGHT_PCT, 92) + "%";
    elements.root.appendChild(frame);
    return;
  }
  frame.classList.remove("gameHudPanelFrame--floating");
  frame.style.left = "";
  frame.style.top = "";
  frame.style.width = "";
  frame.style.height = "";
  const dock = elements.anchors[anchor] || elements.anchors["left"];
  dock.appendChild(frame);
  scheduleGameHudDockRefresh();
  notifyGameHudPanelSizesChanged();
}

function appendGameHudPanel(family, module, contentNode, fallbackAnchor) {
  if (!contentNode) return null;
  const elements = ensureGameHudRuntimeRoot();
  const moduleId = hudModuleIdentity(module) || family + ":" + Math.random().toString(36).slice(2);
  const layout = resolveGameHudModuleLayout(module, fallbackAnchor);
  let frame = reusableGameHudPanelFrame(family, moduleId);
  const reused = Boolean(frame);
  if (reused) {
    captureGameHudFrameScroll(frame, { clearEmpty: false });
    delete frame.dataset.gameHudRenderStale;
  } else {
    frame = document.createElement("section");
    frame.className = "gameHudPanelFrame";
  }
  frame.dataset.runtimeFamily = family;
  frame.dataset.moduleId = moduleId;
  frame.dataset.nodeType = module?.nodeType || "";
  frame.dataset.panelTitle = gameHudPanelTitle(module);
  frame.dataset.defaultAnchor = normalizeGameHudAnchor(module?.anchor || fallbackAnchor, fallbackAnchor);
  frame.style.order = String(gameHudPanelOrder(module, moduleId));
  const isMinimapPanel = contentNode.classList && contentNode.classList.contains("gameMinimapRoot");
  frame.classList.remove("gameHudPanelFrame--minimap", "gameHudPanelFrame--tabHidden");
  if (isMinimapPanel) frame.classList.add("gameHudPanelFrame--minimap");
  if (contentNode.dataset && !contentNode.dataset.gameHudScrollKey) contentNode.dataset.gameHudScrollKey = "content";
  let body = reused ? gameHudPanelBody(frame) : null;
  const bodyWasMissing = !body;
  if (!body) {
    body = document.createElement("div");
    body.className = "gameHudPanelBody";
  }
  body.className = "gameHudPanelBody";
  if (isMinimapPanel) body.classList.add("gameHudPanelBody--minimap");
  body.replaceChildren(contentNode);
  if (!reused) {
    const chrome = createGameHudPanelChrome(module, layout);
    const resize = document.createElement("button");
    resize.type = "button";
    resize.className = "gameHudResizeHandle";
    resize.dataset.gameHudResize = "1";
    resize.setAttribute("aria-label", "Resize HUD panel");
    frame.append(chrome, body, resize);
  } else if (bodyWasMissing) {
    const resize = frame.querySelector(":scope > .gameHudResizeHandle");
    if (resize) frame.insertBefore(body, resize);
    else frame.appendChild(body);
  }
  applyGameHudPanelLayout(frame, layout);
  restoreGameHudFrameScroll(frame);
  scheduleGameHudDockRefresh();
  return frame;
}

function floatingLayoutFromPanelRect(panel, base = {}) {
  const viewport = gameHudViewportSize();
  const rect = panel.getBoundingClientRect();
  return Object.assign({}, base, {
    mode: "float",
    xPct: clamp(rect.left / viewport.width * 100, 0, 96),
    yPct: clamp(rect.top / viewport.height * 100, 0, 96),
    widthPct: clamp(rect.width / viewport.width * 100, GAME_HUD_MIN_PANEL_WIDTH_PCT, 96),
    heightPct: clamp(rect.height / viewport.height * 100, GAME_HUD_MIN_PANEL_HEIGHT_PCT, 92)
  });
}

function undockGameHudPanel(panel) {
  if (!panel) return null;
  const moduleId = panel.dataset.moduleId || "";
  removeGameHudModuleFromGroup(moduleId);
  const current = gameHudModuleOverride(moduleId) || {};
  const layout = floatingLayoutFromPanelRect(panel, {
    anchor: panel.dataset.hudDock || panel.dataset.defaultAnchor || "left",
    scale: clamp(num(current.scale, 1), 0.55, 1.8)
  });
  setGameHudModuleOverride(moduleId, layout);
  applyGameHudPanelLayout(panel, layout);
  const select = panel.querySelector("[data-game-hud-anchor-select]");
  if (select) select.value = layout.anchor;
  const button = panel.querySelector('[data-game-hud-control="float-panel"], [data-game-hud-control="dock-panel"]');
  if (button) {
    button.dataset.gameHudControl = "dock-panel";
    button.textContent = "Dock";
  }
  return layout;
}

function dockGameHudPanel(panel, anchor = null) {
  if (!panel) return;
  const moduleId = panel.dataset.moduleId || "";
  removeGameHudModuleFromGroup(moduleId);
  const nextAnchor = normalizeGameHudAnchor(anchor || panel.dataset.hudDock || panel.dataset.defaultAnchor, "left");
  setGameHudModuleOverride(moduleId, { mode: "dock", anchor: nextAnchor });
  syncGameHudLivePanelLayout(panel, nextAnchor);
  rerenderGameHudPanels();
}

function syncGameHudLivePanelLayout(panel, anchor = null) {
  if (!panel || !panel.isConnected) return null;
  const module = {
    moduleId: panel.dataset.moduleId || "",
    nodeType: panel.dataset.nodeType || "",
    anchor: normalizeGameHudAnchor(anchor || panel.dataset.hudDock || panel.dataset.defaultAnchor, "left")
  };
  const layout = resolveGameHudModuleLayout(module, module.anchor);
  applyGameHudPanelLayout(panel, layout);
  return layout;
}

function syncGameHudDroppedPanel(active, anchor) {
  if (!active || !active.panel) return;
  syncGameHudLivePanelLayout(active.panel, anchor || active.anchor);
}

function syncGameHudRuntimeFamilyPanelsToDefaults(family = "runtime") {
  const root = state.hudLayout.elements?.root || null;
  if (!root) return;
  const selector = '.gameHudPanelFrame[data-runtime-family="' + gameHudCssEscape(family) + '"]';
  for (const frame of Array.from(root.querySelectorAll(selector))) {
    syncGameHudLivePanelLayout(frame, frame.dataset.defaultAnchor);
  }
}

function mmoDebugHudModule(config) {
  return {
    moduleId: config?.id || "mmo_debug_hud",
    nodeType: "debug_mmo_hud",
    label: "Performance",
    anchor: normalizeGameHudAnchor(config?.anchor, "right")
  };
}

function syncMmoDebugHudLayout(config) {
  if (gkHud) return;
  const frame = state.debugHud.elements?.frame || null;
  if (!frame || isGameHudLayoutInteractionActive()) return;
  syncGameHudLivePanelLayout(frame, mmoDebugHudModule(config).anchor);
}

function handleGameHudRuntimeClick(event) {
  const tabButton = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-tab-module-id]")
    : null;
  if (tabButton) {
    event.preventDefault();
    event.stopPropagation();
    setGameHudGroupActiveTab(tabButton.dataset.gameHudTabGroupId, tabButton.dataset.gameHudTabModuleId);
    return;
  }
  const control = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-control]")
    : null;
  if (control) {
    event.preventDefault();
    event.stopPropagation();
    const command = control.dataset.gameHudControl;
    const panel = gameHudPanelFromEventTarget(control);
    if (command === "toggle") {
      setGameHudEditMode(!state.hudLayout.editMode);
      return;
    }
    if (command === "reset-all") {
      resetGameHudLayoutOverrides();
      const debugFrame = state.debugHud.elements?.frame || null;
      const minimapFrame = state.minimapHud.elements?.frame || null;
      syncGameHudLivePanelLayout(debugFrame, debugFrame?.dataset.defaultAnchor);
      syncGameHudLivePanelLayout(minimapFrame, minimapFrame?.dataset.defaultAnchor);
      syncGameHudRuntimeFamilyPanelsToDefaults("runtime");
      rerenderGameHudPanels();
      return;
    }
    if (!panel) return;
    const moduleId = panel.dataset.moduleId || "";
    if (command === "reset-panel") {
      clearGameHudModuleOverride(moduleId);
      syncGameHudLivePanelLayout(panel, panel.dataset.defaultAnchor);
      rerenderGameHudPanels();
      return;
    }
    if (command === "float-panel") {
      undockGameHudPanel(panel);
      return;
    }
    if (command === "dock-panel") {
      dockGameHudPanel(panel);
      return;
    }
    if (command === "scale-panel") {
      const groupId = gameHudModuleGroupId(moduleId);
      const group = groupId ? gameHudGroup(groupId) : null;
      const current = group?.anchor === "center" ? group : (gameHudModuleOverride(moduleId) || {});
      const delta = Number(control.dataset.gameHudScale) > 0 ? GAME_HUD_PANEL_SCALE_STEP : -GAME_HUD_PANEL_SCALE_STEP;
      const nextScale = clamp(num(current.scale, 1) + delta, 0.55, 1.8);
      if (group && group.anchor === "center") {
        setGameHudFloatingGroupLayout(groupId, Object.assign({}, group, { scale: nextScale }));
        const wrapper = panel.closest(".gameHudTabGroup--floating");
        if (wrapper) wrapper.style.setProperty("--hud-panel-scale", String(nextScale));
        return;
      }
      setGameHudModuleOverride(moduleId, { scale: nextScale });
      panel.style.setProperty("--hud-panel-scale", String(nextScale));
      return;
    }
  }
  const node03Button = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-node03-action]")
    : null;
  if (node03Button && !node03Button.disabled) {
    const node03Panel = node03Button.closest(".node03Module");
    const selectedItemId = node03Button.dataset.node03UseSelectedItem === "1"
      ? node03Panel?.querySelector("[data-node03-debug-item-select]")?.value || null
      : null;
    runNode03Action(node03Button.dataset.node03Action, node03Button.dataset.node03TargetId || null, {
      itemId: node03Button.dataset.node03ItemId || selectedItemId || null,
      currencyId: node03Button.dataset.node03CurrencyId || null,
      amount: node03Button.dataset.node03Amount || null,
      itemInstanceId: node03Button.dataset.node03ItemInstanceId || null
    });
    return;
  }
  const close = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-node04-close]")
    : null;
  if (close) {
    closeNode04DialoguePanel();
    return;
  }
  const node04Button = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-node04-action]")
    : null;
  if (node04Button && !node04Button.disabled) {
    runNode04Action(node04Button.dataset.node04Action, node04Button.dataset.node04TargetId || null, {
      questId: node04Button.dataset.node04QuestId || null,
      dialogueId: node04Button.dataset.node04DialogueId || null,
      entryId: node04Button.dataset.node04EntryId || null,
      choiceId: node04Button.dataset.node04ChoiceId || null
    });
    return;
  }
  const node05Button = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-node05-action]")
    : null;
  if (node05Button && !node05Button.disabled) {
    runNode05Action(node05Button.dataset.node05Action, {
      targetId: node05Button.dataset.node05TargetId || null,
      stationId: node05Button.dataset.node05StationId || null,
      recipeId: node05Button.dataset.node05RecipeId || null,
      jobId: node05Button.dataset.node05JobId || null,
      vendorId: node05Button.dataset.node05VendorId || null,
      offerId: node05Button.dataset.node05OfferId || null,
      orderId: node05Button.dataset.node05OrderId || null,
      mailId: node05Button.dataset.node05MailId || null,
      inviteId: node05Button.dataset.node05InviteId || null,
      targetPlayerId: node05Button.dataset.node05TargetPlayerId || null,
      itemId: node05Button.dataset.node05ItemId || null,
      currencyId: node05Button.dataset.node05CurrencyId || null,
      quantity: node05Button.dataset.node05Quantity || null,
      unitPriceMinor: node05Button.dataset.node05UnitPriceMinor || null
    });
  }
}

function handleGameHudRuntimeChange(event) {
  const trackedToggle = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-node03-tracked-toggle]")
    : null;
  if (trackedToggle) {
    event.preventDefault();
    event.stopPropagation();
    setNode03TrackedRefSelection(
      trackedToggle.dataset.node03TrackedModuleId,
      trackedToggle.dataset.node03TrackedRef,
      trackedToggle.checked === true
    );
    return;
  }
  const gapInput = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-gap]")
    : null;
  if (gapInput) {
    event.preventDefault();
    event.stopPropagation();
    setGameHudGridGap(gapInput.value);
    return;
  }
  const outerGapInput = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-outer-gap]")
    : null;
  if (outerGapInput) {
    event.preventDefault();
    event.stopPropagation();
    setGameHudGridOuterGap(outerGapInput.value);
    return;
  }
  const panelOpacityInput = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-panel-opacity]")
    : null;
  if (panelOpacityInput) {
    event.preventDefault();
    event.stopPropagation();
    setGameHudPanelOpacity(panelOpacityInput.value);
    return;
  }
  const profileSelect = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-profile-select]")
    : null;
  if (profileSelect) {
    event.preventDefault();
    event.stopPropagation();
    setGameHudActiveProfile(profileSelect.value);
    return;
  }
  const select = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-anchor-select]")
    : null;
  if (!select) return;
  event.preventDefault();
  event.stopPropagation();
  const panel = gameHudPanelFromEventTarget(select);
  if (!panel) return;
  dockGameHudPanel(panel, select.value);
}

// How long a scrolled element's thumb stays visible after the last scroll
// event before fading back out - see handleGameHudScroll/styles.css.
const GAME_HUD_SCROLLBAR_HIDE_MS = 800;
const gameHudScrollHideTimers = new WeakMap();

// Toggles a class on whichever specific element the scroll happened on -
// styles.css keys the (transparent-by-default) scrollbar thumb color off it,
// so it's only actually visible while that element is being scrolled.
function handleGameHudScroll(event) {
  const target = event.target;
  if (!target || typeof target.classList?.add !== "function") return;
  if (isGameHudProgrammaticScroll(target)) return;
  const panel = gameHudPanelFromEventTarget(target);
  if (panel) {
    captureGameHudFrameScroll(panel);
    holdGameHudRenderForScroll();
  }
  target.classList.add("gameHudScrollbar--active");
  const existingTimer = gameHudScrollHideTimers.get(target);
  if (existingTimer) window.clearTimeout(existingTimer);
  gameHudScrollHideTimers.set(target, window.setTimeout(function () {
    target.classList.remove("gameHudScrollbar--active");
    gameHudScrollHideTimers.delete(target);
  }, GAME_HUD_SCROLLBAR_HIDE_MS));
}

function isGameHudScrollableElement(element) {
  if (!element || !element.isConnected) return false;
  const style = window.getComputedStyle(element);
  const scrollableY = /auto|scroll|overlay/.test(style.overflowY || "") && element.scrollHeight > element.clientHeight + 1;
  const scrollableX = /auto|scroll|overlay/.test(style.overflowX || "") && element.scrollWidth > element.clientWidth + 1;
  return scrollableY || scrollableX;
}

function refreshGameHudPassthroughState() {
  const root = state.hudLayout.elements?.root || null;
  if (!root) return;
  for (const element of root.querySelectorAll(".gameHudInteractiveScrollArea")) {
    element.classList.remove("gameHudInteractiveScrollArea");
  }
  if (state.hudLayout.editMode === true) return;
  for (const element of root.querySelectorAll(GAME_HUD_SCROLL_AREA_SELECTOR)) {
    if (isGameHudScrollableElement(element)) element.classList.add("gameHudInteractiveScrollArea");
  }
}

function scheduleGameHudPassthroughRefresh() {
  window.requestAnimationFrame(function () {
    refreshGameHudPassthroughState();
    window.requestAnimationFrame(refreshGameHudPassthroughState);
  });
}

// Inflates a target's hit area by this many px on every side, so landing on
// a small or thin panel/tab (e.g. the minimap, or a cramped dock) doesn't
// take pixel-perfect precision. Kept modest - the live gameHudDropHint label
// is what actually removes the guesswork, this just takes the edge off.
const GAME_HUD_DROP_HIT_PAD_PX = 6;

function gameHudRectContainsPoint(rect, clientX, clientY, padPx) {
  const pad = padPx || 0;
  return clientX >= rect.left - pad && clientX <= rect.right + pad
    && clientY >= rect.top - pad && clientY <= rect.bottom + pad;
}

// Which currently-visible panel frame (if any) the pointer is over, within
// one dock. Geometry-based (not elementFromPoint) so it isn't thrown off by
// stacking/pointer-events/zoom quirks on whatever's directly under the
// cursor - only real screen position matters, with a generous hit margin.
function gameHudFrameAtPoint(dock, clientX, clientY, excludeModuleId = "") {
  const excludeId = String(excludeModuleId || "").trim();
  const frames = dock.querySelectorAll(".gameHudPanelFrame");
  for (const frame of frames) {
    if (excludeId && frame.dataset.moduleId === excludeId) continue;
    if (frame.dataset.layoutMode === "float" || frame.classList.contains("gameHudPanelFrame--tabHidden")) continue;
    if (gameHudRectContainsPoint(frame.getBoundingClientRect(), clientX, clientY, GAME_HUD_DROP_HIT_PAD_PX)) return frame;
  }
  return null;
}

function gameHudFloatingFrameAtPoint(clientX, clientY, excludeModuleId = "") {
  const root = state.hudLayout.elements?.root || null;
  if (!root) return null;
  const excludeId = String(excludeModuleId || "").trim();
  const frames = Array.from(root.querySelectorAll(".gameHudPanelFrame")).reverse();
  for (const frame of frames) {
    if (excludeId && frame.dataset.moduleId === excludeId) continue;
    if (frame.dataset.layoutMode !== "float" || frame.classList.contains("gameHudPanelFrame--tabHidden")) continue;
    if (gameHudRectContainsPoint(frame.getBoundingClientRect(), clientX, clientY, GAME_HUD_DROP_HIT_PAD_PX)) return frame;
  }
  return null;
}

function gameHudTabAtPoint(dock, clientX, clientY) {
  const tabs = dock.querySelectorAll(".gameHudDockTab");
  for (const tab of tabs) {
    if (gameHudRectContainsPoint(tab.getBoundingClientRect(), clientX, clientY, GAME_HUD_DROP_HIT_PAD_PX)) return tab;
  }
  return null;
}

function gameHudFloatingTabAtPoint(clientX, clientY) {
  const root = state.hudLayout.elements?.root || null;
  if (!root) return null;
  const tabs = Array.from(root.querySelectorAll(":scope > .gameHudTabGroup--floating .gameHudDockTab")).reverse();
  for (const tab of tabs) {
    if (gameHudRectContainsPoint(tab.getBoundingClientRect(), clientX, clientY, GAME_HUD_DROP_HIT_PAD_PX)) return tab;
  }
  return null;
}

function gameHudDropTargetForTab(tab, anchor, clientX, clientY) {
  if (!tab) return null;
  const group = tab.closest(".gameHudTabGroup");
  const bar = tab.parentElement;
  const pills = bar ? Array.from(bar.children) : [tab];
  const rect = tab.getBoundingClientRect();
  const vertical = anchor === "left" || anchor === "right";
  const after = vertical ? (clientY - rect.top) > rect.height / 2 : (clientX - rect.left) > rect.width / 2;
  const index = pills.indexOf(tab);
  const beforePill = after ? pills[index + 1] : tab;
  return {
    kind: "tab",
    anchor: anchor,
    groupId: group?.dataset.gameHudGroupId || "",
    beforeModuleId: beforePill ? beforePill.dataset.gameHudTabModuleId || "" : ""
  };
}

// Finer-grained drop target under the pointer, used only while dragging a
// panel/tab so dropping it ON another panel (or its tab strip) tabs the two
// together instead of just landing as a new row in the same dock. Returns
// null when the pointer isn't over any dock at all (gameHudAnchorFromPoint
// already gates off-grid before this is called).
function resolveGameHudDropTarget(clientX, clientY, activeModuleId = "") {
  const elements = state.hudLayout.elements;
  const dockAnchor = gameHudAnchorFromPoint(clientX, clientY);
  if (!elements || !elements.anchors || !dockAnchor) return null;
  const dock = elements.anchors[dockAnchor];
  if (!dock) return null;
  if (dockAnchor === "center") {
    const floatingTab = gameHudFloatingTabAtPoint(clientX, clientY);
    if (floatingTab) return gameHudDropTargetForTab(floatingTab, "center", clientX, clientY);
    const floatingFrame = gameHudFloatingFrameAtPoint(clientX, clientY, activeModuleId);
    const targetModuleId = floatingFrame?.dataset.moduleId || "";
    if (!targetModuleId) return null;
    return {
      kind: "panel",
      anchor: "center",
      targetModuleId: targetModuleId,
      targetSlot: { type: "panel", moduleId: targetModuleId },
      existingGroupId: gameHudModuleGroupId(targetModuleId)
    };
  }
  const tab = gameHudTabAtPoint(dock, clientX, clientY);
  if (tab) {
    return gameHudDropTargetForTab(tab, dockAnchor, clientX, clientY);
  }
  const frame = gameHudFrameAtPoint(dock, clientX, clientY, activeModuleId);
  if (frame) {
    const targetModuleId = frame.dataset.moduleId || "";
    const rect = frame.getBoundingClientRect();
    const ratio = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
    if (dockAnchor !== "center" && (ratio <= GAME_HUD_ROW_INSERT_EDGE_RATIO || ratio >= 1 - GAME_HUD_ROW_INSERT_EDGE_RATIO)) {
      return {
        kind: "row",
        anchor: dockAnchor,
        targetSlot: gameHudSlotRefForFrame(frame),
        placement: ratio <= GAME_HUD_ROW_INSERT_EDGE_RATIO ? "before" : "after"
      };
    }
    return {
      kind: "panel",
      anchor: dockAnchor,
      targetModuleId: targetModuleId,
      targetSlot: gameHudSlotRefForFrame(frame),
      existingGroupId: gameHudModuleGroupId(targetModuleId)
    };
  }
  return gameHudInsertionTargetAtPoint(dock, dockAnchor, clientX, clientY);
}

function gameHudFloatingLayoutForDropTarget(dropTarget) {
  if (!dropTarget) return gameHudFloatPatchFromLayout();
  const group = dropTarget.existingGroupId ? gameHudGroup(dropTarget.existingGroupId) : null;
  if (group && group.anchor === "center") return gameHudFloatPatchFromLayout(group);
  const moduleId = dropTarget.targetModuleId || "";
  if (moduleId) {
    return gameHudFloatPatchFromLayout(resolveGameHudModuleLayout({ moduleId: moduleId, anchor: "center" }, "center"));
  }
  if (dropTarget.groupId) {
    const tabGroup = gameHudGroup(dropTarget.groupId);
    if (tabGroup && tabGroup.anchor === "center") return gameHudFloatPatchFromLayout(tabGroup);
  }
  return gameHudFloatPatchFromLayout();
}

function applyGameHudCenterDropTarget(active, dropTarget) {
  const moduleId = active.moduleId;
  const layout = gameHudFloatingLayoutForDropTarget(dropTarget);
  if (dropTarget.kind === "tab" && dropTarget.groupId) {
    setGameHudFloatingGroupLayout(dropTarget.groupId, layout);
    addGameHudModuleToGroup(dropTarget.groupId, moduleId, dropTarget.beforeModuleId);
    rerenderGameHudPanels();
    return true;
  }
  if (dropTarget.kind !== "panel" || !dropTarget.targetModuleId || dropTarget.targetModuleId === moduleId) return false;
  if (dropTarget.existingGroupId) {
    setGameHudFloatingGroupLayout(dropTarget.existingGroupId, layout);
    addGameHudModuleToGroup(dropTarget.existingGroupId, moduleId);
  } else {
    createGameHudGroup("center", [dropTarget.targetModuleId, moduleId], Object.assign({
      activeModuleId: moduleId
    }, layout));
  }
  rerenderGameHudPanels();
  return true;
}

// Applies a resolved drop target: merges into/reorders within a tab group, or
// docks as a plain row. Returns false when dropTarget doesn't call for either
// (caller then falls back to its own default dock-as-row handling).
function applyGameHudDropTarget(active, dropTarget) {
  const moduleId = active.moduleId;
  if (!dropTarget) return false;
  if (dropTarget.anchor === "center" && (dropTarget.kind === "panel" || dropTarget.kind === "tab")) {
    return applyGameHudCenterDropTarget(active, dropTarget);
  }
  if (dropTarget.kind === "tab" && dropTarget.groupId) {
    freezeGameHudDockSlotSizes(dropTarget.anchor);
    normalizeGameHudDockOrders(dropTarget.anchor);
    setGameHudModuleOverride(moduleId, {
      order: gameHudSlotOrderByRef(dropTarget.anchor, { type: "group", groupId: dropTarget.groupId })
    });
    addGameHudModuleToGroup(dropTarget.groupId, moduleId, dropTarget.beforeModuleId);
    syncGameHudDroppedPanel(active, dropTarget.anchor);
    rerenderGameHudPanels();
    return true;
  }
  if (dropTarget.kind === "panel" && dropTarget.targetModuleId && dropTarget.targetModuleId !== moduleId) {
    const frozen = freezeGameHudDockSlotSizes(dropTarget.anchor);
    normalizeGameHudDockOrders(dropTarget.anchor);
    setGameHudModuleOverride(moduleId, {
      order: gameHudSlotOrderByRef(
        dropTarget.anchor,
        dropTarget.targetSlot || { type: dropTarget.existingGroupId ? "group" : "panel", groupId: dropTarget.existingGroupId, moduleId: dropTarget.targetModuleId }
      )
    });
    if (dropTarget.existingGroupId) {
      addGameHudModuleToGroup(dropTarget.existingGroupId, moduleId);
    } else {
      createGameHudGroup(dropTarget.anchor, [dropTarget.targetModuleId, moduleId], {
        activeModuleId: moduleId,
        sizePct: frozen.sizeByModuleId.get(dropTarget.targetModuleId) || 0
      });
    }
    syncGameHudDroppedPanel(active, dropTarget.anchor);
    rerenderGameHudPanels();
    return true;
  }
  if (dropTarget.kind === "row" && dropTarget.anchor) {
    freezeGameHudDockSlotSizes(dropTarget.anchor);
    normalizeGameHudDockOrders(dropTarget.anchor);
    const order = gameHudInsertOrder(dropTarget.anchor, dropTarget.targetSlot || null, dropTarget.placement || "after");
    removeGameHudModuleFromGroup(moduleId);
    setGameHudModuleOverride(moduleId, { mode: "dock", anchor: dropTarget.anchor, scale: active.scale, order: order });
    syncGameHudDroppedPanel(active, dropTarget.anchor);
    rerenderGameHudPanels();
    return true;
  }
  return false;
}

// Cursor-following label created lazily and reused for the life of the HUD
// root - shows in plain language what letting go right now would do, so
// dragging a panel over another one doesn't require guessing/hovering it out.
function ensureGameHudDropHint() {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root) return null;
  if (elements.dropHint) return elements.dropHint;
  const hint = document.createElement("div");
  hint.className = "gameHudDropHint";
  hint.hidden = true;
  elements.root.appendChild(hint);
  elements.dropHint = hint;
  return hint;
}

function showGameHudDropHint(text, clientX, clientY) {
  const elements = state.hudLayout.elements;
  const hint = ensureGameHudDropHint();
  if (!hint || !elements || !elements.root) return;
  hint.textContent = text;
  hint.hidden = false;
  const rootRect = elements.root.getBoundingClientRect();
  hint.style.left = (clientX - rootRect.left + 16) + "px";
  hint.style.top = (clientY - rootRect.top + 16) + "px";
}

function clearGameHudDropHighlight() {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root) return;
  for (const node of elements.root.querySelectorAll(".gameHudDropTarget")) node.classList.remove("gameHudDropTarget");
  if (elements.dropHint) elements.dropHint.hidden = true;
}

function updateGameHudDropHighlight(clientX, clientY) {
  clearGameHudDropHighlight();
  const dockAnchor = gameHudAnchorFromPoint(clientX, clientY);
  if (!dockAnchor) return;
  const activeModuleId = state.hudLayout.drag?.moduleId || state.hudLayout.resize?.moduleId || "";
  const dropTarget = resolveGameHudDropTarget(clientX, clientY, activeModuleId);
  if (dockAnchor === "center" && !dropTarget) {
    showGameHudDropHint("Los plaatsen", clientX, clientY);
    return;
  }
  const elements = state.hudLayout.elements;
  if (!dropTarget || !elements || !elements.root) return;
  if (dropTarget.kind === "tab" && dropTarget.groupId) {
    const group = elements.root.querySelector('.gameHudTabGroup[data-game-hud-group-id="' + gameHudCssEscape(dropTarget.groupId) + '"]');
    if (group) group.classList.add("gameHudDropTarget");
    showGameHudDropHint("+ Tab toevoegen", clientX, clientY);
  } else if (dropTarget.kind === "panel" && dropTarget.targetModuleId) {
    const frame = elements.root.querySelector('.gameHudPanelFrame[data-module-id="' + gameHudCssEscape(dropTarget.targetModuleId) + '"]');
    if (frame) frame.classList.add("gameHudDropTarget");
    showGameHudDropHint("+ Samenvoegen tot tabs", clientX, clientY);
  } else if (dropTarget.kind === "row") {
    const node = gameHudDockSlotNodeFromRef(dropTarget.anchor, dropTarget.targetSlot);
    if (node) node.classList.add("gameHudDropTarget");
    const label = dropTarget.placement === "before"
      ? "Hierboven plaatsen"
      : dropTarget.placement === "after"
        ? "Hieronder plaatsen"
        : "Losse rij";
    showGameHudDropHint(label, clientX, clientY);
  }
}

function shouldSendDebugHudPointerToGame(event) {
  if (!event || state.hudLayout.editMode === true) return false;
  if (event.pointerType !== "mouse" || event.button !== 0) return false;
  const target = event.target;
  if (!target || typeof target.closest !== "function") return false;
  const debugPanel = target.closest('.gameHudPanelFrame[data-runtime-family="debug"]');
  if (!debugPanel) return false;
  const interactive = target.closest([
    "button:not(:disabled)",
    "a[href]",
    "input:not(:disabled)",
    "select:not(:disabled)",
    "textarea:not(:disabled)",
    "label",
    "[role=\"button\"]",
    "[data-game-hud-control]",
    "[data-node03-action]",
    "[data-node04-action]",
    "[data-node05-action]"
  ].join(","));
  return !interactive;
}

function handleGameHudPointerDown(event) {
  if (shouldSendDebugHudPointerToGame(event)) {
    handleGamePointerDown(event, "debug-hud");
    return;
  }
  if (state.hudLayout.editMode !== true) return;
  const gridSplitter = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-grid-splitter]")
    : null;
  if (gridSplitter) {
    event.preventDefault();
    event.stopPropagation();
    const kind = gridSplitter.dataset.gameHudGridKind;
    const elements = ensureGameHudRuntimeRoot();
    const grid = gameHudGridOverrides();
    const gridRect = elements.dockGrid.getBoundingClientRect();
    const bandRect = elements.centerBand.getBoundingClientRect();
    let startValue = 0;
    if (kind === "col-left") startValue = grid.columns.left;
    else if (kind === "col-right") startValue = grid.columns.right;
    else if (kind === "top-height") startValue = elements.anchors.top.getBoundingClientRect().height;
    else if (kind === "bottom-height") startValue = elements.anchors.bottom.getBoundingClientRect().height;
    else if (kind === "top-inset-left") startValue = grid.edges.top.insetLeft;
    else if (kind === "top-inset-right") startValue = grid.edges.top.insetRight;
    else if (kind === "bottom-inset-left") startValue = grid.edges.bottom.insetLeft;
    else if (kind === "bottom-inset-right") startValue = grid.edges.bottom.insetRight;
    state.hudLayout.gridResize = {
      pointerId: event.pointerId,
      kind,
      startX: event.clientX,
      startY: event.clientY,
      startValue,
      gridWidth: Math.max(1, gridRect.width),
      bandWidth: Math.max(1, bandRect.width)
    };
    return;
  }
  const stackSlider = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-stack-slider]")
    : null;
  if (stackSlider) {
    event.preventDefault();
    event.stopPropagation();
    if (typeof stackSlider.setPointerCapture === "function") {
      try { stackSlider.setPointerCapture(event.pointerId); } catch {}
    }
    const anchor = normalizeGameHudAnchor(stackSlider.dataset.gameHudDockAnchor, "left");
    const elements = ensureGameHudRuntimeRoot();
    const dock = elements.anchors[anchor];
    const before = gameHudDockSlotNode(dock, stackSlider.dataset.beforeSlotKind, stackSlider.dataset.beforeSlotKey);
    const after = gameHudDockSlotNode(dock, stackSlider.dataset.afterSlotKind, stackSlider.dataset.afterSlotKey);
    if (!dock || !before || !after) return;
    const dockRect = dock.getBoundingClientRect();
    // normalizeSlotSizes divides by the sum of every slot's *stored* sizePct
    // in this dock - so persisting only the dragged pair (leaving untouched
    // slots at their old, often-unset sizePct of 0) would blow up that sum
    // and collapse every other slot toward the 1% minimum on the next
    // refresh. Snapshotting each other slot's current on-screen share here,
    // and re-persisting it unchanged at drop time, keeps the pool complete.
    const frozen = freezeGameHudDockSlotSizes(anchor);
    const allSlots = frozen.slots;
    const baselineSizes = frozen.sizes;
    const beforeSlotRef = stackSlider.dataset.beforeSlotKind === "group"
      ? { type: "group", groupId: stackSlider.dataset.beforeSlotKey }
      : { type: "panel", moduleId: stackSlider.dataset.beforeSlotKey };
    const afterSlotRef = stackSlider.dataset.afterSlotKind === "group"
      ? { type: "group", groupId: stackSlider.dataset.afterSlotKey }
      : { type: "panel", moduleId: stackSlider.dataset.afterSlotKey };
    const otherSlots = [];
    let beforeSize = num((before.style.getPropertyValue("--hud-panel-basis") || "").replace("%", ""), 50);
    let afterSize = num((after.style.getPropertyValue("--hud-panel-basis") || "").replace("%", ""), 50);
    allSlots.forEach(function (slot, index) {
      const slotRef = gameHudStableSlotRef(slot);
      if (gameHudSlotRefEquals(slotRef, beforeSlotRef)) {
        beforeSize = baselineSizes[index] || beforeSize;
        return;
      }
      if (gameHudSlotRefEquals(slotRef, afterSlotRef)) {
        afterSize = baselineSizes[index] || afterSize;
        return;
      }
      otherSlots.push({
        sizeSlot: slotRef,
        pct: baselineSizes[index]
      });
    });
    // Keyed by kind+key (not the live nodes above) - a HUD data poll landing
    // mid-drag can rebuild the dock (see refreshGameHudDockStacks), which
    // would detach `before`/`after` and silently strand every live resize
    // update on nodes no longer on screen. Re-resolving fresh from these keys
    // on every pointermove instead keeps the slider tracking the cursor
    // through a rebuild rather than only catching up once you let go.
    state.hudLayout.stackResize = {
      pointerId: event.pointerId,
      anchor,
      beforeKind: stackSlider.dataset.beforeSlotKind,
      beforeKey: stackSlider.dataset.beforeSlotKey,
      afterKind: stackSlider.dataset.afterSlotKind,
      afterKey: stackSlider.dataset.afterSlotKey,
      beforeSlot: beforeSlotRef,
      afterSlot: afterSlotRef,
      otherSlots: otherSlots,
      startY: event.clientY,
      dockHeight: Math.max(1, dockRect.height),
      beforeSize,
      afterSize
    };
    return;
  }
  // Tab pills are both a click target (switch active tab) and a drag source
  // (reorder / move to another group / detach into a row) - pointerdown alone
  // can't tell which, so nothing commits here. A real drag only starts once
  // the pointer moves past GAME_HUD_TAB_DRAG_THRESHOLD_PX (see
  // handleGameHudPointerMove); otherwise the browser's own click event fires
  // and handleGameHudRuntimeClick switches the tab as normal.
  const tabPill = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-tab-module-id]")
    : null;
  if (tabPill) {
    state.hudLayout.pendingTabDrag = {
      pointerId: event.pointerId,
      moduleId: tabPill.dataset.gameHudTabModuleId || "",
      groupId: tabPill.dataset.gameHudTabGroupId || "",
      startX: event.clientX,
      startY: event.clientY
    };
    return;
  }
  const panel = gameHudPanelFromEventTarget(event.target);
  if (!panel) return;
  const resize = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-resize]")
    : null;
  const controlTarget = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-control], [data-game-hud-anchor-select], button, select, input")
    : null;
  const drag = event.target && typeof event.target.closest === "function"
    ? event.target.closest("[data-game-hud-drag]")
    : null;
  if (!resize && controlTarget) return;
  if (!resize && !drag) return;
  event.preventDefault();
  event.stopPropagation();
  beginGameHudPanelDrag(panel, event, resize ? "resize" : "drag");
}

// Shared by a normal chrome/handle drag and a promoted tab-pill drag: grabs
// pointer capture, undocks the panel to floating (or re-reads its float
// layout if it already was), and seeds state.hudLayout.drag/.resize so the
// existing pointermove/pointerup handling drives both the same way.
function beginGameHudPanelDrag(panel, event, mode, options = {}) {
  if (typeof panel.setPointerCapture === "function") {
    try { panel.setPointerCapture(event.pointerId); } catch {}
  }
  panel.classList.add("gameHudPanelFrame--dragging");
  if (panel.dataset.layoutMode !== "float") {
    freezeGameHudDockSlotSizes(panel.dataset.hudDock || panel.dataset.defaultAnchor);
  }
  const groupId = gameHudModuleGroupId(panel.dataset.moduleId || "");
  const group = groupId ? gameHudGroup(groupId) : null;
  const layout = panel.dataset.layoutMode === "float"
    ? resolveGameHudModuleLayout({ moduleId: panel.dataset.moduleId, anchor: panel.dataset.hudDock }, panel.dataset.defaultAnchor)
    : undockGameHudPanel(panel);
  const viewport = gameHudViewportSize();
  const start = {
    panel: panel,
    moduleId: panel.dataset.moduleId || "",
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    xPct: num(layout?.xPct, 0),
    yPct: num(layout?.yPct, 0),
    widthPct: num(layout?.widthPct, GAME_HUD_DEFAULT_FLOAT_WIDTH_PCT),
    heightPct: num(layout?.heightPct, GAME_HUD_DEFAULT_FLOAT_HEIGHT_PCT),
    anchor: layout?.anchor || panel.dataset.hudDock || panel.dataset.defaultAnchor || "left",
    scale: num(layout?.scale, 1),
    groupId: groupId,
    groupAnchor: group?.anchor || "",
    fromTab: options.fromTab === true
  };
  if (mode === "resize") state.hudLayout.resize = start;
  else state.hudLayout.drag = start;
}

function beginGameHudTabDrag(pending, event) {
  const elements = state.hudLayout.elements;
  if (!elements || !elements.root) return;
  const panel = elements.root.querySelector('.gameHudPanelFrame[data-module-id="' + gameHudCssEscape(pending.moduleId) + '"]');
  if (!panel) return;
  setGameHudGroupActiveTab(pending.groupId, pending.moduleId);
  event.preventDefault();
  beginGameHudPanelDrag(panel, event, "drag", { fromTab: true });
}

function handleGameHudPointerMove(event) {
  const pendingTabDrag = state.hudLayout.pendingTabDrag;
  if (pendingTabDrag && pendingTabDrag.pointerId === event.pointerId) {
    const dx = event.clientX - pendingTabDrag.startX;
    const dy = event.clientY - pendingTabDrag.startY;
    if (Math.hypot(dx, dy) < GAME_HUD_TAB_DRAG_THRESHOLD_PX) return;
    state.hudLayout.pendingTabDrag = null;
    beginGameHudTabDrag(pendingTabDrag, event);
    // fall through - this same pointermove also applies the drag's first step
  }
  const gridResize = state.hudLayout.gridResize;
  if (gridResize && gridResize.pointerId === event.pointerId) {
    event.preventDefault();
    const kind = gridResize.kind;
    if (kind === "col-left") {
      setGameHudGridEdge("col-left", gridResize.startValue + (event.clientX - gridResize.startX) / gridResize.gridWidth * 100);
    } else if (kind === "col-right") {
      setGameHudGridEdge("col-right", gridResize.startValue + (gridResize.startX - event.clientX) / gridResize.gridWidth * 100);
    } else if (kind === "top-height") {
      setGameHudGridEdge("top-height", gridResize.startValue + (event.clientY - gridResize.startY));
    } else if (kind === "bottom-height") {
      setGameHudGridEdge("bottom-height", gridResize.startValue + (gridResize.startY - event.clientY));
    } else if (kind === "top-inset-left") {
      setGameHudGridEdge("top-inset-left", gridResize.startValue + (event.clientX - gridResize.startX) / gridResize.bandWidth * 100);
    } else if (kind === "top-inset-right") {
      setGameHudGridEdge("top-inset-right", gridResize.startValue + (gridResize.startX - event.clientX) / gridResize.bandWidth * 100);
    } else if (kind === "bottom-inset-left") {
      setGameHudGridEdge("bottom-inset-left", gridResize.startValue + (event.clientX - gridResize.startX) / gridResize.bandWidth * 100);
    } else if (kind === "bottom-inset-right") {
      setGameHudGridEdge("bottom-inset-right", gridResize.startValue + (gridResize.startX - event.clientX) / gridResize.bandWidth * 100);
    }
    return;
  }
  const stackResize = state.hudLayout.stackResize;
  if (stackResize && stackResize.pointerId === event.pointerId) {
    event.preventDefault();
    const total = stackResize.beforeSize + stackResize.afterSize;
    const delta = (event.clientY - stackResize.startY) / stackResize.dockHeight * 100;
    const before = clamp(stackResize.beforeSize + delta, GAME_HUD_DOCK_STACK_MIN_PCT, Math.max(GAME_HUD_DOCK_STACK_MIN_PCT, total - GAME_HUD_DOCK_STACK_MIN_PCT));
    const after = Math.max(GAME_HUD_DOCK_STACK_MIN_PCT, total - before);
    // Re-resolved fresh every move (not cached at drag-start) so a dock
    // rebuild mid-drag (a HUD data poll landing while you're dragging) can't
    // strand the live update on a detached node - see the comment where
    // stackResize is built in handleGameHudPointerDown.
    const dock = state.hudLayout.elements?.anchors?.[stackResize.anchor];
    const beforeNode = dock ? gameHudDockSlotNode(dock, stackResize.beforeKind, stackResize.beforeKey) : null;
    const afterNode = dock ? gameHudDockSlotNode(dock, stackResize.afterKind, stackResize.afterKey) : null;
    if (beforeNode) applyDockFrameSize(beforeNode, before);
    if (afterNode) applyDockFrameSize(afterNode, after);
    stackResize.nextBeforeSize = before;
    stackResize.nextAfterSize = after;
    return;
  }
  const active = state.hudLayout.drag || state.hudLayout.resize;
  if (!active || active.pointerId !== event.pointerId) return;
  event.preventDefault();
  const dxPct = (event.clientX - active.startX) / active.viewportWidth * 100;
  const dyPct = (event.clientY - active.startY) / active.viewportHeight * 100;
  const patch = state.hudLayout.resize ? {
    mode: "float",
    anchor: active.anchor,
    scale: active.scale,
    xPct: active.xPct,
    yPct: active.yPct,
    widthPct: clamp(active.widthPct + dxPct, GAME_HUD_MIN_PANEL_WIDTH_PCT, Math.max(GAME_HUD_MIN_PANEL_WIDTH_PCT, 96 - active.xPct)),
    heightPct: clamp(active.heightPct + dyPct, GAME_HUD_MIN_PANEL_HEIGHT_PCT, Math.max(GAME_HUD_MIN_PANEL_HEIGHT_PCT, 92 - active.yPct))
  } : {
    mode: "float",
    anchor: active.anchor,
    scale: active.scale,
    xPct: clamp(active.xPct + dxPct, 0, 96),
    yPct: clamp(active.yPct + dyPct, 0, 96),
    widthPct: active.widthPct,
    heightPct: active.heightPct
  };
  applyGameHudPanelLayout(active.panel, patch);
  if (state.hudLayout.drag === active) updateGameHudDropHighlight(event.clientX, event.clientY);
}

function finishGameHudPointerEdit(event) {
  if (state.hudLayout.pendingTabDrag && state.hudLayout.pendingTabDrag.pointerId === event.pointerId) {
    // Never crossed the drag threshold - leave it to the browser's own click
    // event (handleGameHudRuntimeClick) to switch the active tab.
    state.hudLayout.pendingTabDrag = null;
  }
  const gridResize = state.hudLayout.gridResize;
  if (gridResize && event.pointerId === gridResize.pointerId) {
    state.hudLayout.gridResize = null;
    applyGameHudGridSettings();
    refreshGameHudDockStacks();
    flushDeferredGameHudPanelRender();
    return;
  }
  const stackResize = state.hudLayout.stackResize;
  if (stackResize && event.pointerId === stackResize.pointerId) {
    persistSlotSizePct(stackResize.beforeSlot, stackResize.nextBeforeSize || stackResize.beforeSize);
    persistSlotSizePct(stackResize.afterSlot, stackResize.nextAfterSize || stackResize.afterSize);
    for (const other of stackResize.otherSlots || []) persistSlotSizePct(other.sizeSlot, other.pct);
    state.hudLayout.stackResize = null;
    refreshGameHudDockStacks();
    notifyGameHudPanelSizesChanged();
    flushDeferredGameHudPanelRender();
    return;
  }
  const active = state.hudLayout.drag || state.hudLayout.resize;
  if (!active || event.pointerId !== active.pointerId) {
    flushDeferredGameHudPanelRender();
    return;
  }
  const panel = active.panel;
  panel.classList.remove("gameHudPanelFrame--dragging");
  clearGameHudDropHighlight();
  if (state.hudLayout.drag) {
    const dockAnchor = gameHudAnchorFromPoint(event.clientX, event.clientY);
    let dropTarget = resolveGameHudDropTarget(event.clientX, event.clientY, active.moduleId);
    if (dropTarget && dropTarget.kind === "panel" && dropTarget.targetModuleId === active.moduleId) {
      dropTarget = dockAnchor !== "center" ? { kind: "row", anchor: dropTarget.anchor } : null;
    }
    if (dockAnchor && dockAnchor !== "center") {
      state.hudLayout.drag = null;
      state.hudLayout.resize = null;
      if (!applyGameHudDropTarget(active, dropTarget)) {
        freezeGameHudDockSlotSizes(dockAnchor);
        normalizeGameHudDockOrders(dockAnchor);
        const order = gameHudInsertOrder(dockAnchor, null, "after");
        removeGameHudModuleFromGroup(active.moduleId);
        setGameHudModuleOverride(active.moduleId, { mode: "dock", anchor: dockAnchor, scale: active.scale, order: order });
        syncGameHudDroppedPanel(active, dockAnchor);
        rerenderGameHudPanels();
      }
      notifyGameHudPanelSizesChanged();
      flushDeferredGameHudPanelRender();
      return;
    }
    if (dockAnchor === "center") {
      if (dropTarget && (dropTarget.kind === "panel" || dropTarget.kind === "tab")) {
        state.hudLayout.drag = null;
        state.hudLayout.resize = null;
        applyGameHudDropTarget(active, dropTarget);
        notifyGameHudPanelSizesChanged();
        flushDeferredGameHudPanelRender();
        return;
      }
      // Empty center remains float-placement.
      active.anchor = "center";
    }
  }
  const finalFloatLayout = gameHudFloatLayoutFromInteraction(active, event, state.hudLayout.resize === active);
  if (active.groupId && active.groupAnchor === "center" && active.fromTab !== true) {
    setGameHudFloatingGroupLayout(active.groupId, Object.assign({}, finalFloatLayout, { anchor: "center" }));
    state.hudLayout.drag = null;
    state.hudLayout.resize = null;
    rerenderGameHudPanels();
    notifyGameHudPanelSizesChanged();
    flushDeferredGameHudPanelRender();
    return;
  }
  removeGameHudModuleFromGroup(active.moduleId);
  setGameHudModuleOverride(active.moduleId, finalFloatLayout);
  state.hudLayout.drag = null;
  state.hudLayout.resize = null;
  notifyGameHudPanelSizesChanged();
  flushDeferredGameHudPanelRender();
}

function clonePosition(position) {
  if (!position) return null;
  return {
    playerId: position.playerId || position.player_id || null,
    worldId: position.worldId || position.world_id || null,
    zoneId: position.zoneId || position.currentZoneId || position.current_zone_id || null,
    spawnId: position.spawnId || position.currentSpawnId || position.current_spawn_id || null,
    x: num(position.x, 0),
    y: num(position.y, 0),
    z: num(position.z, 0),
    rotationY: Number.isFinite(Number(position.rotationY)) ? num(position.rotationY, 0) : 0,
    revision: Number(position.revision) || 0,
    updatedAt: position.updatedAt || position.updated_at || null,
    sourceSessionId: position.sourceSessionId || position.lastUpdateSourceSessionId || null,
    sourceDevice: position.sourceDevice || null,
    clientSessionId: position.clientSessionId || position.client_session_id || null,
    clientInputSeq: Number(position.clientInputSeq || position.client_input_seq || 0) || 0,
    clientIntentId: position.clientIntentId || position.client_intent_id || null,
    clientSentAt: Number.isFinite(Number(position.clientSentAt || position.client_sent_at)) ? num(position.clientSentAt || position.client_sent_at, 0) : null,
    serverReceivedAt: Number.isFinite(Number(position.serverReceivedAt || position.server_received_at)) ? num(position.serverReceivedAt || position.server_received_at, 0) : null,
    serverSentAtMs: Number.isFinite(Number(position.serverSentAtMs || position.server_sent_at_ms)) ? num(position.serverSentAtMs || position.server_sent_at_ms, 0) : null,
    serverTimeMs: Number.isFinite(Number(position.serverTimeMs || position.server_time_ms)) ? num(position.serverTimeMs || position.server_time_ms, 0) : null,
    serverSeq: Number.isFinite(Number(position.serverSeq || position.server_seq)) ? num(position.serverSeq || position.server_seq, 0) : 0,
    snapshotSeq: Number.isFinite(Number(position.snapshotSeq || position.snapshot_seq)) ? num(position.snapshotSeq || position.snapshot_seq, 0) : 0,
    serverTick: Number.isFinite(Number(position.serverTick || position.server_tick)) ? num(position.serverTick || position.server_tick, 0) : 0,
    lastProcessedInputSeq: Number(position.lastProcessedInputSeq || position.last_processed_input_seq || 0) || 0,
    controllerEpoch: Number(position.controllerEpoch || position.controller_epoch || 0) || 0,
    activeControllerSessionId: position.activeControllerSessionId || position.active_controller_session_id || null,
    transport: position.transport || null,
    animationState: ANIMATION_STATES.has(position.animationState) ? position.animationState : null,
    moving: typeof position.moving === "boolean" ? position.moving : null,
    teleport: position.teleport === true,
    velocityX: Number.isFinite(Number(position.velocityX || position.velocity_x)) ? num(position.velocityX || position.velocity_x, 0) : 0,
    velocityZ: Number.isFinite(Number(position.velocityZ || position.velocity_z)) ? num(position.velocityZ || position.velocity_z, 0) : 0
  };
}

function normalizeRemotePlayerPayload(payload) {
  const raw = payload && typeof payload === "object" ? payload : {};
  const positionSource = raw.position && typeof raw.position === "object" ? raw.position : raw;
  const playerId = typeof raw.playerId === "string" && raw.playerId.trim()
    ? raw.playerId.trim()
    : typeof raw.player_id === "string" && raw.player_id.trim()
      ? raw.player_id.trim()
      : null;
  const userId = typeof raw.userId === "string" && raw.userId.trim()
    ? raw.userId.trim()
    : typeof raw.user_id === "string" && raw.user_id.trim()
      ? raw.user_id.trim()
      : null;
  const worldId = typeof raw.worldId === "string" && raw.worldId.trim()
    ? raw.worldId.trim()
    : typeof raw.world_id === "string" && raw.world_id.trim()
      ? raw.world_id.trim()
      : state.worldId || null;
  const displayName = typeof raw.displayName === "string" && raw.displayName.trim()
    ? raw.displayName.trim()
    : typeof raw.display_name === "string" && raw.display_name.trim()
      ? raw.display_name.trim()
      : null;
  const modelAssetId = typeof raw.modelAssetId === "string" && raw.modelAssetId ? raw.modelAssetId : null;
  const selectedCharacterId = raw.selectedCharacterId !== undefined
    ? raw.selectedCharacterId
    : raw.selected_character_id !== undefined
      ? raw.selected_character_id
      : null;
  const position = clonePosition({
    playerId: raw.playerId ?? raw.player_id ?? positionSource.playerId ?? positionSource.player_id ?? null,
    x: positionSource.x,
    y: positionSource.y,
    z: positionSource.z,
    rotationY: positionSource.rotationY,
    revision: raw.revision ?? positionSource.revision,
    updatedAt: raw.updatedAt ?? raw.updated_at ?? positionSource.updatedAt ?? positionSource.updated_at ?? null,
    sourceSessionId: raw.sourceSessionId ?? raw.source_session_id ?? positionSource.sourceSessionId ?? positionSource.source_session_id ?? null,
    sourceDevice: raw.sourceDevice ?? raw.source_device ?? positionSource.sourceDevice ?? positionSource.source_device ?? null,
    serverReceivedAt: raw.serverReceivedAt ?? raw.server_received_at ?? positionSource.serverReceivedAt ?? positionSource.server_received_at ?? null,
    serverSentAtMs: raw.serverSentAtMs ?? raw.server_sent_at_ms ?? positionSource.serverSentAtMs ?? positionSource.server_sent_at_ms ?? null,
    serverTimeMs: raw.serverTimeMs ?? raw.server_time_ms ?? positionSource.serverTimeMs ?? positionSource.server_time_ms ?? null,
    serverSeq: raw.serverSeq ?? raw.server_seq ?? positionSource.serverSeq ?? positionSource.server_seq ?? 0,
    clientSentAt: raw.clientSentAt ?? raw.client_sent_at ?? positionSource.clientSentAt ?? positionSource.client_sent_at ?? null,
    animationState: raw.animationState ?? raw.animation_state ?? positionSource.animationState ?? positionSource.animation_state ?? null,
    moving: typeof raw.moving === "boolean" ? raw.moving : typeof positionSource.moving === "boolean" ? positionSource.moving : null,
    lastProcessedInputSeq: raw.lastProcessedInputSeq ?? raw.last_processed_input_seq ?? positionSource.lastProcessedInputSeq ?? positionSource.last_processed_input_seq ?? 0,
    snapshotSeq: raw.snapshotSeq ?? raw.snapshot_seq ?? positionSource.snapshotSeq ?? positionSource.snapshot_seq ?? 0,
    serverTick: raw.serverTick ?? raw.server_tick ?? positionSource.serverTick ?? positionSource.server_tick ?? 0,
    activeControllerSessionId: raw.activeControllerSessionId ?? raw.active_controller_session_id ?? positionSource.activeControllerSessionId ?? positionSource.active_controller_session_id ?? null,
    controllerEpoch: raw.controllerEpoch ?? raw.controller_epoch ?? positionSource.controllerEpoch ?? positionSource.controller_epoch ?? 0,
    teleport: raw.teleport === true || positionSource.teleport === true,
    velocityX: raw.velocityX ?? raw.velocity_x ?? positionSource.velocityX ?? positionSource.velocity_x ?? 0,
    velocityZ: raw.velocityZ ?? raw.velocity_z ?? positionSource.velocityZ ?? positionSource.velocity_z ?? 0
  });
  const revision = Math.max(0, Math.floor(Number(raw.revision ?? position.revision ?? 0)) || 0);
  const connectedSessionCount = Math.max(0, Math.floor(Number(raw.connectedSessionCount ?? raw.connected_session_count ?? 0)) || 0);
  const serverSeq = Math.max(0, Math.floor(Number(raw.serverSeq ?? raw.server_seq ?? position.serverSeq ?? 0)) || 0);
  const serverTimeMs = Number.isFinite(Number(raw.serverTimeMs ?? raw.server_time_ms ?? position.serverTimeMs ?? 0))
    ? num(raw.serverTimeMs ?? raw.server_time_ms ?? position.serverTimeMs ?? 0, 0)
    : null;
  const serverSentAtMs = Number.isFinite(Number(raw.serverSentAtMs ?? raw.server_sent_at_ms ?? position.serverSentAtMs ?? 0))
    ? num(raw.serverSentAtMs ?? raw.server_sent_at_ms ?? position.serverSentAtMs ?? 0, 0)
    : null;
  const serverReceivedAt = Number.isFinite(Number(raw.serverReceivedAt ?? raw.server_received_at ?? position.serverReceivedAt ?? 0))
    ? num(raw.serverReceivedAt ?? raw.server_received_at ?? position.serverReceivedAt ?? 0, 0)
    : null;
  const clientSentAt = Number.isFinite(Number(raw.clientSentAt ?? raw.client_sent_at ?? position.clientSentAt ?? 0))
    ? num(raw.clientSentAt ?? raw.client_sent_at ?? position.clientSentAt ?? 0, 0)
    : null;
  const animationState = ANIMATION_STATES.has(String(raw.animationState || raw.animation_state || position.animationState || "").trim())
    ? String(raw.animationState || raw.animation_state || position.animationState || "").trim()
    : null;
  const moving = typeof raw.moving === "boolean" ? raw.moving : typeof position.moving === "boolean" ? position.moving : null;
  return {
    playerId: playerId,
    userId: userId,
    worldId: worldId,
    displayName: displayName,
    selectedCharacterId: selectedCharacterId,
    modelAssetId: modelAssetId,
    // Uitrusting U1c: item-ID's die hij draagt; alleen in volledige records (compacte laten het weg).
    gear: Array.isArray(raw.gear) ? raw.gear.filter((id) => typeof id === "string" && id).slice(0, 16) : undefined,
    // U2b: gezicht, kapsel, baard, kleuren en lengte; alleen in volledige records (null = het lichaam zoals het is).
    look: raw.look === undefined ? undefined : (raw.look && typeof raw.look === "object" && !Array.isArray(raw.look) ? raw.look : null),
    position: position,
    revision: revision,
    updatedAt: raw.updatedAt || raw.updated_at || position.updatedAt || null,
    serverSeq: serverSeq,
    serverTimeMs: serverTimeMs,
    serverSentAtMs: serverSentAtMs,
    serverReceivedAt: serverReceivedAt,
    clientSentAt: clientSentAt,
    animationState: animationState,
    moving: moving,
    connectedSessionCount: connectedSessionCount,
    isSelfAccount: raw.isSelfAccount === true || raw.is_self_account === true,
    sourceSessionId: raw.sourceSessionId || raw.source_session_id || position.sourceSessionId || null,
    sourceDevice: raw.sourceDevice || raw.source_device || position.sourceDevice || null,
    activeControllerSessionId: raw.activeControllerSessionId ?? raw.active_controller_session_id ?? position.activeControllerSessionId ?? position.active_controller_session_id ?? null,
    controllerEpoch: Number(raw.controllerEpoch ?? raw.controller_epoch ?? position.controllerEpoch ?? position.controller_epoch ?? 0) || 0
  };
}

function interpolateRemoteAngle(start, end, t) {
  const from = num(start, 0);
  const to = num(end, from);
  let diff = ((to - from + 180) % 360) - 180;
  if (diff < -180) diff += 360;
  return from + diff * clamp(t, 0, 1);
}

function cloneRemotePosition(position) {
  if (!position) return null;
  return {
    x: num(position.x, 0),
    y: num(position.y, 0),
    z: num(position.z, 0),
    rotationY: num(position.rotationY, 0)
  };
}

function remoteSampleDistance(a, b) {
  if (!a || !b) return 0;
  return Math.hypot(num(a.x, 0) - num(b.x, 0), num(a.z, 0) - num(b.z, 0));
}

function remoteSampleTimelineMs(sample) {
  if (!sample) return 0;
  if (Number.isFinite(Number(sample.serverSentAtMs))) return num(sample.serverSentAtMs, 0);
  if (Number.isFinite(Number(sample.serverTimeMs))) return num(sample.serverTimeMs, 0);
  if (Number.isFinite(Number(sample.serverReceivedAt))) return num(sample.serverReceivedAt, 0);
  if (Number.isFinite(Number(sample.receivedAtEpoch))) return num(sample.receivedAtEpoch, 0);
  return Number.isFinite(Number(sample.receivedAt)) ? num(sample.receivedAt, 0) : 0;
}

function remoteSampleArrivalEpochMs(sample) {
  if (!sample) return 0;
  if (Number.isFinite(Number(sample.receivedAtEpoch))) return num(sample.receivedAtEpoch, 0);
  if (Number.isFinite(Number(sample.serverSentAtMs))) return num(sample.serverSentAtMs, 0);
  if (Number.isFinite(Number(sample.serverTimeMs))) return num(sample.serverTimeMs, 0);
  if (Number.isFinite(Number(sample.receivedAt))) return epochNow(sample.receivedAt);
  return 0;
}

// Werkbank Fase 10 (keuze van Kevin 15-11): dag en nacht op de klok van de server; de HUD toont zon of maan.
function updateDayNight() {
  const cfg = state.gameWorld?.dayNight;
  if (!cfg || !state.runtime || typeof state.runtime.setDaylight !== "function") return;
  const clock = dayNightState(estimateServerEpochNow(), cfg);
  const k = clock.nightLight >= 1 ? 0 : (1 - clock.light) / (1 - clock.nightLight);
  state.runtime.setDaylight(clock.light, mixColor(cfg.daySkyColor || "#8fb8de", cfg.nightSkyColor || "#0e1a33", k), k);
  state.dayNight = { isDay: clock.isDay, isLightDay: clock.light >= (1 + clock.nightLight) / 2, msToSwitch: clock.msToSwitch, always: !Number(cfg.nightMinutes) };
}

function estimateServerEpochNow(now = performance.now()) {
  return epochNow(now) + Number(state.net.clockOffsetMs || 0);
}

function updateClockOffsetFromServerMessage(message, packetAt = performance.now()) {
  const serverTimeMs = Number(message?.serverTimeMs);
  // Kevin 21-11: een bericht met tijd 0 (of onzin) mag de klok niet verzetten; dag/nacht knipperde daardoor.
  if (!Number.isFinite(serverTimeMs) || serverTimeMs < 1e12) return null;
  const sampleOffset = serverTimeMs - epochNow(packetAt);
  if (!Number.isFinite(sampleOffset)) return null;
  const current = Number(state.net.clockOffsetMs || 0);
  state.net.clockOffsetMs = current ? round((current * 0.9) + (sampleOffset * 0.1)) : round(sampleOffset);
  return state.net.clockOffsetMs;
}

function pushSnapshotInterval(intervalMs) {
  const value = Number(intervalMs);
  if (!Number.isFinite(value) || value < 0) return null;
  const rounded = round(value);
  state.remote.lastSnapshotIntervals.push(rounded);
  if (state.remote.lastSnapshotIntervals.length > 32) {
    state.remote.lastSnapshotIntervals = state.remote.lastSnapshotIntervals.slice(-32);
  }
  const values = state.remote.lastSnapshotIntervals;
  const average = values.length ? values.reduce(function (sum, item) { return sum + Number(item || 0); }, 0) / values.length : 0;
  state.remote.avgSnapshotIntervalMs = round(average);
  state.remote.maxSnapshotIntervalMs = values.length ? round(values.reduce(function (max, item) { return Math.max(max, Number(item) || 0); }, 0)) : 0;
  return rounded;
}

function recordRemoteVisualMetrics(entry, renderPosition, renderTime, serverNowEpoch) {
  if (!entry) return null;
  const previousRender = entry.renderState?.position || entry.position || null;
  const previousTime = Number(entry.lastRenderAt) || 0;
  const nextPosition = renderPosition ? cloneRemotePosition(renderPosition) : null;
  const delta = previousRender && nextPosition ? remoteSampleDistance(previousRender, nextPosition) : 0;
  const elapsedMs = previousTime > 0 ? Math.max(0, Number(performance.now()) - previousTime) : 0;
  const movedThisFrame = delta > 0.001;
  const visualFreezeMs = !movedThisFrame && entry.moving === true && previousTime > 0 ? elapsedMs : 0;
  const observerLagMs = Number.isFinite(Number(serverNowEpoch)) && Number.isFinite(Number(renderTime))
    ? Math.max(0, Number(serverNowEpoch) - Number(renderTime))
    : 0;
  const visualVelocity = elapsedMs > 0 ? (delta / elapsedMs) * 1000 : 0;
  entry.lastRenderAt = performance.now();
  entry.visualFreezeMs = visualFreezeMs;
  entry.observerLagMs = observerLagMs;
  entry.visualVelocity = visualVelocity;
  entry.maxRemoteJump = Math.max(Number(entry.maxRemoteJump) || 0, delta);
  entry.maxVisualFreezeMs = Math.max(Number(entry.maxVisualFreezeMs) || 0, visualFreezeMs);
  entry.maxObserverLagMs = Math.max(Number(entry.maxObserverLagMs) || 0, observerLagMs);
  state.remote.maxRemoteJump = Math.max(Number(state.remote.maxRemoteJump) || 0, delta);
  state.remote.maxVisualFreezeMs = Math.max(Number(state.remote.maxVisualFreezeMs) || 0, visualFreezeMs);
  state.remote.maxObserverLagMs = Math.max(Number(state.remote.maxObserverLagMs) || 0, observerLagMs);
  return {
    visualFreezeMs: visualFreezeMs,
    observerLagMs: observerLagMs,
    visualVelocity: visualVelocity,
    maxRemoteJump: Number(entry.maxRemoteJump) || 0
  };
}

function chooseRemoteAnimationState(entry, sampleA, sampleB, interpolatedPosition, renderTime) {
  const incomingBState = ANIMATION_STATES.has(String(sampleB?.animationState || "").trim()) ? String(sampleB.animationState).trim() : null;
  const incomingAState = ANIMATION_STATES.has(String(sampleA?.animationState || "").trim()) ? String(sampleA.animationState).trim() : null;
  const incomingMoving = typeof sampleB?.moving === "boolean" ? sampleB.moving : typeof sampleA?.moving === "boolean" ? sampleA.moving : null;
  if (incomingMoving === false) return "idle";
  if (incomingMoving === true && incomingBState === "run") return "run";
  if (incomingMoving === true && incomingBState === "idle") return "walk";
  if (incomingMoving === true) return incomingBState === "run" ? "run" : "walk";
  if (incomingAState === "run" || incomingBState === "run") return "run";
  if (incomingAState === "walk" || incomingBState === "walk") return "walk";
  if (sampleA && sampleB) {
    const dt = Math.max(1, remoteSampleTimelineMs(sampleB) - remoteSampleTimelineMs(sampleA));
    const distance = remoteSampleDistance(sampleA.position, sampleB.position);
    const speed = (distance / dt) * 1000;
    if (speed > 5.6) return "run";
    if (speed > 0.05) return "walk";
  }
  if (interpolatedPosition && entry?.position) {
    const delta = remoteSampleDistance(entry.position, interpolatedPosition);
    if (delta > 0.05) return "walk";
  }
  return "idle";
}

function remoteWorldMatches(worldId) {
  if (!worldId || !state.worldId) return true;
  return String(worldId) === String(state.worldId);
}

function pruneRemoteInterpolationBuffer(entry, now = performance.now()) {
  if (!entry) return [];
  const sourceBuffer = Array.isArray(entry.snapshots)
    ? entry.snapshots
    : Array.isArray(entry.interpolationBuffer)
      ? entry.interpolationBuffer
      : [];
  const buffer = sourceBuffer.filter(function (sample) { return sample && sample.position; });
  if (!buffer.length) {
    entry.snapshots = [];
    entry.interpolationBuffer = entry.snapshots;
    return entry.snapshots;
  }
  const limited = boundRemoteInterpolationSamples(buffer, {
    nowEpoch: epochNow(Number(now) || performance.now()),
    ttlMs: REMOTE_INTERPOLATION_SAMPLE_TTL_MS,
    limit: REMOTE_INTERPOLATION_BUFFER_LIMIT,
    timeline: remoteSampleArrivalEpochMs
  });
  const dropped = Math.max(0, buffer.length - limited.length);
  if (dropped > 0) {
    entry.droppedRemoteSamples = (entry.droppedRemoteSamples || 0) + dropped;
    state.remote.droppedRemoteSamples = (state.remote.droppedRemoteSamples || 0) + dropped;
  }
  entry.snapshots = limited;
  entry.interpolationBuffer = entry.snapshots;
  return limited;
}

function snapshotRemoteEntry(entry) {
  if (!entry) return null;
  const buffer = pruneRemoteInterpolationBuffer(entry);
  const latestSample = buffer.length ? buffer[buffer.length - 1] : null;
  const renderState = entry.renderState || null;
  const renderPosition = renderState?.position || entry.position || latestSample?.position || null;
  return {
    playerId: entry.playerId,
    userId: entry.userId,
    worldId: entry.worldId,
    displayName: entry.displayName,
    selectedCharacterId: entry.selectedCharacterId || null,
    modelAssetId: entry.modelAssetId || null,
    position: renderPosition ? cloneRemotePosition(renderPosition) : null,
    previousPosition: renderState?.previousPosition ? cloneRemotePosition(renderState.previousPosition) : (entry.previousPosition ? cloneRemotePosition(entry.previousPosition) : null),
    targetPosition: renderState?.targetPosition ? cloneRemotePosition(renderState.targetPosition) : (entry.targetPosition ? cloneRemotePosition(entry.targetPosition) : null),
    renderState: renderState ? {
      position: renderState.position ? cloneRemotePosition(renderState.position) : null,
      previousPosition: renderState.previousPosition ? cloneRemotePosition(renderState.previousPosition) : null,
      targetPosition: renderState.targetPosition ? cloneRemotePosition(renderState.targetPosition) : null,
      revision: Number(renderState.revision) || 0,
      updatedAt: renderState.updatedAt || null,
      animationState: renderState.animationState || "idle",
      moving: renderState.moving === true,
      snapshotSeq: Number(renderState.snapshotSeq) || 0,
      lastSnapshotAt: Number(renderState.lastSnapshotAt) || 0,
      visualFreezeMs: Number(renderState.visualFreezeMs) || 0,
      observerLagMs: Number(renderState.observerLagMs) || 0,
      visualVelocity: Number(renderState.visualVelocity) || 0,
      maxRemoteJump: Number(renderState.maxRemoteJump || renderState.maxJumpMs || 0) || 0,
      maxJumpMs: Number(renderState.maxRemoteJump || renderState.maxJumpMs || 0) || 0,
      teleport: renderState.teleport === true
    } : null,
    latestSamplePosition: latestSample?.position ? cloneRemotePosition(latestSample.position) : null,
    serverSeq: Number(entry.serverSeq) || 0,
    serverTimeMs: Number(entry.serverTimeMs) || null,
    serverReceivedAt: Number(entry.serverReceivedAt) || null,
    serverSentAtMs: Number(entry.serverSentAtMs) || null,
    clientSentAt: Number(entry.clientSentAt) || null,
    revision: Number(entry.revision) || 0,
    updatedAt: entry.updatedAt || null,
    animationState: entry.animationState || "idle",
    moving: entry.moving === true,
    connectedSessionCount: Number(entry.connectedSessionCount) || 0,
    clockOffsetMs: Number(entry.clockOffsetMs) || 0,
    latestRemoteSampleAgeMs: Number.isFinite(Number(entry.latestRemoteSampleAgeMs)) ? Number(entry.latestRemoteSampleAgeMs) : null,
    interpolationBacklogMs: Number.isFinite(Number(entry.interpolationBacklogMs)) ? Number(entry.interpolationBacklogMs) : null,
    remoteRenderDelayMs: Number.isFinite(Number(entry.remoteRenderDelayMs)) ? Number(entry.remoteRenderDelayMs) : null,
    lastPacketAt: Number(entry.lastPacketAt) || 0,
    lastRenderAt: Number(entry.lastRenderAt) || 0,
    lastTeleportAt: Number(entry.lastTeleportAt) || 0,
    lastSnapshotSeq: Number(entry.lastSnapshotSeq || latestSample?.snapshotSeq || 0) || 0,
    lastSnapshotAt: Number(entry.lastSnapshotAt || 0) || 0,
    lastSnapshotServerTimeMs: Number(entry.lastSnapshotServerTimeMs || latestSample?.serverTimeMs || 0) || 0,
    activeControllerSessionId: entry.activeControllerSessionId || latestSample?.activeControllerSessionId || null,
    controllerEpoch: Math.max(Number(entry.controllerEpoch) || 0, Number(latestSample?.controllerEpoch || 0) || 0),
    lastProcessedInputSeq: Math.max(Number(entry.lastProcessedInputSeq) || 0, Number(latestSample?.lastProcessedInputSeq || 0) || 0),
    visualFreezeMs: Number(entry.visualFreezeMs) || 0,
    observerLagMs: Number(entry.observerLagMs) || 0,
    visualVelocity: Number(entry.visualVelocity) || 0,
    maxRemoteJump: Number(entry.maxRemoteJump || entry.maxJumpMs || 0) || 0,
    maxJumpMs: Number(entry.maxRemoteJump || entry.maxJumpMs || 0) || 0,
    snapshotIntervalMs: Number.isFinite(Number(entry.snapshotIntervalMs)) ? Number(entry.snapshotIntervalMs) : 0,
    maxSnapshotIntervalMs: Number.isFinite(Number(entry.maxSnapshotIntervalMs)) ? Number(entry.maxSnapshotIntervalMs) : 0,
    droppedStaleUpdates: Number(entry.droppedStaleUpdates) || 0,
    droppedRemoteSamples: Number(entry.droppedRemoteSamples) || 0,
    hardSnapCount: Number(entry.hardSnapCount) || 0,
    smoothFrameCount: Number(entry.smoothFrameCount) || 0,
    remoteCatchupCount: Number(entry.remoteCatchupCount) || 0,
    lastRemoteEventType: entry.lastRemoteEventType || null,
    bufferSize: buffer.length,
    snapshotsLength: buffer.length,
    interpolationBufferLength: buffer.length,
    snapshots: buffer.map(function (sample) {
      return {
        position: sample.position ? cloneRemotePosition(sample.position) : null,
        revision: Number(sample.revision) || 0,
        updatedAt: sample.updatedAt || null,
        animationState: sample.animationState || null,
        moving: sample.moving === true,
        receivedAt: Number(sample.receivedAt) || 0,
        receivedAtEpoch: Number(sample.receivedAtEpoch) || 0,
        snapshotSeq: Number(sample.snapshotSeq) || 0,
        serverTick: Number(sample.serverTick) || 0,
        serverSeq: Number(sample.serverSeq) || 0,
        serverTimeMs: Number(sample.serverTimeMs) || null,
        serverSentAtMs: Number(sample.serverSentAtMs) || null,
        serverReceivedAt: Number(sample.serverReceivedAt) || null,
        clientSentAt: Number(sample.clientSentAt) || null,
        lastProcessedInputSeq: Math.max(0, Number(sample.lastProcessedInputSeq) || 0),
        activeControllerSessionId: sample.activeControllerSessionId || null,
        controllerEpoch: Math.max(0, Number(sample.controllerEpoch) || 0),
        teleport: sample.teleport === true,
        velocityX: Number(sample.velocityX) || 0,
        velocityZ: Number(sample.velocityZ) || 0,
        sourceSessionId: sample.sourceSessionId || null,
        sourceDevice: sample.sourceDevice || null
      };
    }),
    interpolationBuffer: buffer.map(function (sample) {
      return {
        position: sample.position ? cloneRemotePosition(sample.position) : null,
        revision: Number(sample.revision) || 0,
        updatedAt: sample.updatedAt || null,
        animationState: sample.animationState || null,
        moving: sample.moving === true,
        receivedAt: Number(sample.receivedAt) || 0,
        receivedAtEpoch: Number(sample.receivedAtEpoch) || 0,
        snapshotSeq: Number(sample.snapshotSeq) || 0,
        serverTick: Number(sample.serverTick) || 0,
        serverSeq: Number(sample.serverSeq) || 0,
        serverTimeMs: Number(sample.serverTimeMs) || null,
        serverSentAtMs: Number(sample.serverSentAtMs) || null,
        serverReceivedAt: Number(sample.serverReceivedAt) || null,
        clientSentAt: Number(sample.clientSentAt) || null,
        lastProcessedInputSeq: Number(sample.lastProcessedInputSeq) || 0,
        activeControllerSessionId: sample.activeControllerSessionId || null,
        controllerEpoch: Number(sample.controllerEpoch) || 0,
        teleport: sample.teleport === true,
        velocityX: Number(sample.velocityX) || 0,
        velocityZ: Number(sample.velocityZ) || 0,
        sourceSessionId: sample.sourceSessionId || null,
        sourceDevice: sample.sourceDevice || null
      };
    }),
    object: entry.object || entry.root || null,
    root: entry.root || entry.object || null
  };
}

function removeRemoteEntryRuntime(entry) {
  if (!entry) return false;
  if (entry.root && typeof entry.root.parent?.remove === "function") {
    entry.root.parent.remove(entry.root);
  } else if (entry.object && typeof entry.object.parent?.remove === "function") {
    entry.object.parent.remove(entry.object);
  }
  if (state.runtime && typeof state.runtime.removeRemotePlayer === "function") {
    try { state.runtime.removeRemotePlayer(entry.playerId); } catch {}
  }
  return true;
}

function remoteSampleIsStale(entry, sample, options = {}) {
  if (!sample) return true;
  if (!remoteWorldMatches(sample.worldId)) return true;
  const tombstone = state.remote.tombstones.get(sample.playerId) || null;
  const canResetTombstone = options.reset === true || options.type === "world:presence_snapshot" || options.type === "remote_player:joined";
  if (tombstone && !canResetTombstone) return true;
  if (!entry) return false;
  if (options.reset === true) return false;
  // Kevin 21-11: alleen snapshotSeq met snapshotSeq vergelijken. serverSeq telt ELK bericht (ook spawn/events) en is
  // altijd hoger; een speler die opnieuw in beeld kwam (remote_player:spawn) bleef daardoor voor altijd stilstaan.
  const currentSnapshotSeq = Number(entry.lastSnapshotSeq || 0) || 0;
  const nextSnapshotSeq = Number(sample.snapshotSeq || 0) || 0;
  if (currentSnapshotSeq && nextSnapshotSeq) {
    if (nextSnapshotSeq < currentSnapshotSeq) return true;
    if (nextSnapshotSeq > currentSnapshotSeq) return false;
  }
  const currentRevision = Number(entry.revision) || 0;
  const nextRevision = Number(sample.revision) || 0;
  if (nextRevision < currentRevision) return true;
  if (nextRevision > currentRevision) return false;
  const currentServerTime = Number(entry.lastSnapshotServerTimeMs || entry.serverTimeMs || 0) || 0;
  const nextServerTime = Number(sample.serverTimeMs) || 0;
  if (currentServerTime && nextServerTime) {
    if (nextServerTime < currentServerTime) return true;
    if (nextServerTime > currentServerTime) return false;
  }
  const currentUpdatedAt = String(entry.updatedAt || "");
  const nextUpdatedAt = String(sample.updatedAt || "");
  if (currentUpdatedAt && nextUpdatedAt && nextUpdatedAt <= currentUpdatedAt) return true;
  return false;
}

function remotePacketZoneId(payload) {
  return String(payload?.zoneId || payload?.position?.zoneId || payload?.current_zone_id || "").trim();
}

// Medespelers in een andere zone horen niet in jouw wereld (zones liggen op andere coördinaten; ze bleven
// anders op hun oude plek staan of zweefden tussen twee portals). Het laatste bericht blijft bewaard.
function remotePlayerInOtherZone(payload) {
  const remoteZone = remotePacketZoneId(payload);
  const localZone = activeGameWorldZoneId();
  return Boolean(remoteZone && localZone && remoteZone !== localZone);
}

function hideRemotePlayerEntry(playerId) {
  const entry = state.remote.players.get(playerId) || null;
  if (!entry) return;
  removeRemoteEntryRuntime(entry);
  state.remote.players.delete(playerId);
  state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
}

// Na een zonewissel: toon direct de medespelers die in de nieuwe zone staan (ook als ze stilstaan).
function restoreRemotePlayersForZone() {
  for (const [playerId, packet] of Array.from(state.remote.lastPacketByPlayerId.entries())) {
    if (state.player && String(playerId) === String(state.player.id)) continue;
    if (remotePlayerInOtherZone(packet)) {
      hideRemotePlayerEntry(playerId);
      continue;
    }
    if (!state.remote.players.has(playerId)) upsertRemotePlayerEntry(packet, { reset: true, type: "zone-restore" });
  }
}

function upsertRemotePlayerEntry(payload, options = {}) {
  const sample = normalizeRemotePlayerPayload(payload);
  if (!sample.playerId || !sample.worldId) return null;
  // Je eigen speler is nooit een medespeler. Via "joined"/"state_changed" (bijv. van een tweede sessie van
  // hetzelfde account) ontstond anders een spookkopie zonder naam die achter je aan liep.
  if (state.player && String(sample.playerId) === String(state.player.id)) return null;
  if (!remoteWorldMatches(sample.worldId)) {
    state.remote.droppedStaleUpdates += 1;
    return null;
  }
  if (!state.remote.tombstones.has(sample.playerId) || options.reset === true || options.type === "world:presence_snapshot" || options.type === "remote_player:joined") {
    state.remote.lastPacketByPlayerId.set(sample.playerId, Object.assign({}, payload));
  }
  if (remotePlayerInOtherZone(payload)) {
    hideRemotePlayerEntry(sample.playerId);
    return null;
  }
  const now = performance.now();
  const canResetTombstone = options.reset === true || options.type === "world:presence_snapshot" || options.type === "remote_player:joined";
  const tombstone = state.remote.tombstones.get(sample.playerId) || null;
  if (tombstone && !canResetTombstone) {
    state.remote.droppedStaleUpdates += 1;
    return null;
  }
  if (canResetTombstone && tombstone) {
    state.remote.tombstones.delete(sample.playerId);
  }
  let entry = state.remote.players.get(sample.playerId) || null;
  // Bewegingssnapshots bevatten historisch niet altijd identiteit. Maak daar nooit zelfstandig een
  // naamloze `player_<uuid>`-avatar van; presence/join (of een nieuw snapshot met naam) moet hem kennen.
  if (!entry && !sample.displayName && (options.type === "mmo:snapshot" || options.type === "remote_player:state_changed" || options.type === "remote_player:spawn")) {
    state.remote.droppedStaleUpdates += 1;
    return null;
  }
  if (!entry) {
    entry = {
      playerId: sample.playerId,
      userId: sample.userId || null,
      worldId: sample.worldId,
      displayName: sample.displayName || sample.playerId,
      selectedCharacterId: sample.selectedCharacterId || null,
      modelAssetId: sample.modelAssetId || null,
      gearIds: Array.isArray(sample.gear) ? sample.gear.slice() : [],
      look: sample.look || null,
      position: null,
      previousPosition: null,
      targetPosition: null,
      latestSamplePosition: null,
      renderState: null,
      revision: 0,
      updatedAt: null,
      animationState: "idle",
      moving: false,
      connectedSessionCount: sample.connectedSessionCount || 0,
      serverSeq: Number(sample.serverSeq) || 0,
      snapshotSeq: Number(sample.snapshotSeq || 0) || 0,
      serverTimeMs: Number(sample.serverTimeMs) || null,
      serverReceivedAt: Number(sample.serverReceivedAt) || null,
      serverSentAtMs: Number(sample.serverSentAtMs) || null,
      clientSentAt: Number(sample.clientSentAt) || null,
      lastPacketAt: now,
      lastRenderAt: 0,
      lastSnapshotAt: 0,
      lastSnapshotServerTimeMs: Number(sample.serverTimeMs) || null,
      lastSnapshotSeq: Number(sample.snapshotSeq || 0) || 0,
      activeControllerSessionId: sample.activeControllerSessionId || null,
      controllerEpoch: Number(sample.controllerEpoch) || 0,
      lastProcessedInputSeq: Number(sample.lastProcessedInputSeq) || 0,
      snapshotIntervalMs: 0,
      visualFreezeMs: 0,
      maxVisualFreezeMs: 0,
      observerLagMs: 0,
      maxObserverLagMs: 0,
      visualVelocity: 0,
      maxRemoteJump: 0,
      maxSnapshotIntervalMs: 0,
      lastTeleportAt: 0,
      droppedStaleUpdates: 0,
      droppedRemoteSamples: 0,
      hardSnapCount: 0,
      smoothFrameCount: 0,
      remoteCatchupCount: 0,
      snapshots: [],
      interpolationBuffer: [],
      object: null,
      root: null,
      sourceSessionId: sample.sourceSessionId || null,
      sourceDevice: sample.sourceDevice || null,
      lastRemoteEventType: null,
      isSelfAccount: false
    };
    state.remote.players.set(sample.playerId, entry);
  }
  entry.userId = sample.userId || entry.userId || null;
  entry.worldId = sample.worldId || entry.worldId || state.worldId || null;
  entry.snapshots = Array.isArray(entry.snapshots)
    ? entry.snapshots
    : Array.isArray(entry.interpolationBuffer)
      ? entry.interpolationBuffer
      : [];
  entry.interpolationBuffer = entry.snapshots;
  if (typeof sample.displayName === "string" && sample.displayName.trim()) {
    entry.displayName = sample.displayName.trim();
  } else if (!entry.displayName) {
    entry.displayName = sample.playerId;
  }
  entry.selectedCharacterId = sample.selectedCharacterId !== undefined ? sample.selectedCharacterId : entry.selectedCharacterId || null;
  if (sample.modelAssetId) entry.modelAssetId = sample.modelAssetId;
  if (Array.isArray(sample.gear)) entry.gearIds = sample.gear.slice();
  if (sample.look !== undefined) entry.look = sample.look;
  entry.connectedSessionCount = sample.connectedSessionCount || entry.connectedSessionCount || 0;
  entry.sourceSessionId = sample.sourceSessionId || entry.sourceSessionId || null;
  entry.sourceDevice = sample.sourceDevice || entry.sourceDevice || null;
  entry.isSelfAccount = false;
  if (remoteSampleIsStale(entry, sample, options) && options.reset !== true) {
    entry.droppedStaleUpdates += 1;
    state.remote.droppedStaleUpdates += 1;
    return entry;
  }
  const shouldResetBuffer = options.reset === true || !Array.isArray(entry.interpolationBuffer) || !entry.interpolationBuffer.length;
  const snapshotSeq = Number(sample.snapshotSeq || 0) || 0;
  const serverTick = Number(sample.serverTick || 0) || 0;
  const serverTimeMs = Number.isFinite(Number(sample.serverTimeMs)) ? num(sample.serverTimeMs, 0) : null;
  const serverSentAtMs = Number.isFinite(Number(sample.serverSentAtMs)) ? num(sample.serverSentAtMs, 0) : null;
  const serverReceivedAt = Number.isFinite(Number(sample.serverReceivedAt)) ? num(sample.serverReceivedAt, 0) : null;
  const clientSentAt = Number.isFinite(Number(sample.clientSentAt)) ? num(sample.clientSentAt, 0) : null;
  const lastProcessedInputSeq = Number(sample.lastProcessedInputSeq || 0) || 0;
  entry.activeControllerSessionId = sample.activeControllerSessionId || entry.activeControllerSessionId || null;
  entry.controllerEpoch = Math.max(Number(entry.controllerEpoch) || 0, Number(sample.controllerEpoch) || 0);
  entry.lastProcessedInputSeq = Math.max(Number(entry.lastProcessedInputSeq) || 0, lastProcessedInputSeq || 0);
  const sampleEntry = {
    playerId: sample.playerId,
    worldId: sample.worldId,
    position: cloneRemotePosition(sample.position),
    revision: sample.revision || 0,
    updatedAt: sample.updatedAt || null,
    animationState: sample.animationState || null,
    moving: sample.moving,
    receivedAt: now,
    receivedAtEpoch: epochNow(now),
    serverSeq: Number(sample.serverSeq) || 0,
    serverTimeMs: serverTimeMs,
    serverReceivedAt: serverReceivedAt,
    serverSentAtMs: serverSentAtMs,
    clientSentAt: clientSentAt,
    snapshotSeq: snapshotSeq,
    serverTick: serverTick,
    lastProcessedInputSeq: lastProcessedInputSeq,
    activeControllerSessionId: sample.activeControllerSessionId || null,
    controllerEpoch: Number(sample.controllerEpoch) || 0,
    teleport: sample.teleport === true,
    velocityX: Number(sample.velocityX) || 0,
    velocityZ: Number(sample.velocityZ) || 0,
    sourceSessionId: sample.sourceSessionId || null,
    sourceDevice: sample.sourceDevice || null
  };
  const previousSample = Array.isArray(entry.interpolationBuffer) && entry.interpolationBuffer.length
    ? entry.interpolationBuffer[entry.interpolationBuffer.length - 1]
    : null;
  const previousPosition = previousSample?.position
    ? cloneRemotePosition(previousSample.position)
    : entry.position
      ? cloneRemotePosition(entry.position)
      : null;
  const distance = remoteSampleDistance(previousPosition, sample.position);
  const shouldSnap = shouldResetBuffer || !previousPosition || !previousSample || distance > REMOTE_TELEPORT_DISTANCE || !Number.isFinite(distance);
  const previousSnapshotAt = Number(entry.lastSnapshotAt) || 0;
  const nextSnapshotAt = now;
  const intervalMs = previousSnapshotAt > 0 ? Math.max(0, nextSnapshotAt - previousSnapshotAt) : 0;
  if (shouldSnap) {
    if (options.type === "world:presence_snapshot" || options.type === "remote_player:joined" || options.reset === true) {
      state.remote.tombstones.delete(sample.playerId);
    }
    entry.position = cloneRemotePosition(sample.position);
    entry.previousPosition = cloneRemotePosition(sample.position);
    entry.targetPosition = cloneRemotePosition(sample.position);
    entry.latestSamplePosition = cloneRemotePosition(sample.position);
    entry.revision = Number(sample.revision) || 0;
    entry.updatedAt = sample.updatedAt || null;
    entry.animationState = sample.animationState || (sample.moving === false ? "idle" : "walk");
    entry.moving = typeof sample.moving === "boolean" ? sample.moving : entry.moving;
    entry.serverSeq = Number(sample.serverSeq || entry.serverSeq || 0) || 0;
    entry.serverTimeMs = serverTimeMs || entry.serverTimeMs || null;
    entry.serverReceivedAt = serverReceivedAt || entry.serverReceivedAt || null;
    entry.serverSentAtMs = serverSentAtMs || entry.serverSentAtMs || null;
    entry.clientSentAt = clientSentAt || entry.clientSentAt || null;
    entry.lastSnapshotSeq = snapshotSeq || entry.lastSnapshotSeq || 0;
    entry.lastSnapshotAt = nextSnapshotAt;
    entry.lastSnapshotServerTimeMs = serverTimeMs || entry.lastSnapshotServerTimeMs || null;
    entry.snapshotIntervalMs = intervalMs ? round(intervalMs) : entry.snapshotIntervalMs || 0;
    entry.maxSnapshotIntervalMs = Math.max(Number(entry.maxSnapshotIntervalMs) || 0, intervalMs || 0);
    if (intervalMs > 0) pushSnapshotInterval(intervalMs);
    entry.lastPacketAt = now;
    entry.snapshots = [sampleEntry];
    entry.interpolationBuffer = entry.snapshots;
    entry.lastTeleportAt = now;
    entry.hardSnapCount = (entry.hardSnapCount || 0) + 1;
    state.remote.hardSnapCount = (state.remote.hardSnapCount || 0) + 1;
    state.remote.lastPacketAt = now;
    state.remote.lastPacketType = options.type || "remote_player:joined";
    state.remote.lastRemoteEventType = options.type || "remote_player:joined";
    if (options.type === "world:presence_snapshot") {
      state.remote.lastSnapshotAt = now;
      if (!Array.isArray(state.remote.lastSnapshotPlayerIds)) state.remote.lastSnapshotPlayerIds = [];
      state.remote.lastSnapshotPlayerIds.push(sample.playerId);
    }
    state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
    return entry;
  }
  if (options.type === "world:presence_snapshot" || options.type === "remote_player:joined") {
    state.remote.tombstones.delete(sample.playerId);
  }
  entry.serverSeq = Number(sample.serverSeq || entry.serverSeq || 0) || 0;
  entry.serverTimeMs = serverTimeMs || entry.serverTimeMs || null;
  entry.serverReceivedAt = serverReceivedAt || entry.serverReceivedAt || null;
  entry.serverSentAtMs = serverSentAtMs || entry.serverSentAtMs || null;
  entry.clientSentAt = clientSentAt || entry.clientSentAt || null;
  entry.interpolationBuffer.push(sampleEntry);
  pruneRemoteInterpolationBuffer(entry, now);
  entry.latestSamplePosition = cloneRemotePosition(sample.position);
  if (!entry.position) entry.position = cloneRemotePosition(sample.position);
  if (!entry.previousPosition) entry.previousPosition = previousPosition ? cloneRemotePosition(previousPosition) : cloneRemotePosition(sample.position);
  entry.targetPosition = cloneRemotePosition(sample.position);
  entry.revision = Number(sample.revision) || entry.revision || 0;
  entry.updatedAt = sample.updatedAt || entry.updatedAt || null;
  entry.animationState = sample.animationState || entry.animationState || (sample.moving === false ? "idle" : "walk");
  entry.moving = typeof sample.moving === "boolean" ? sample.moving : entry.moving;
  entry.serverSeq = Number(sample.serverSeq || entry.serverSeq || 0) || 0;
  entry.lastSnapshotSeq = snapshotSeq || entry.lastSnapshotSeq || 0;
  entry.lastSnapshotAt = nextSnapshotAt;
  entry.lastSnapshotServerTimeMs = serverTimeMs || entry.lastSnapshotServerTimeMs || null;
  entry.snapshotIntervalMs = intervalMs ? round(intervalMs) : entry.snapshotIntervalMs || 0;
  entry.maxSnapshotIntervalMs = Math.max(Number(entry.maxSnapshotIntervalMs) || 0, intervalMs || 0);
  if (intervalMs > 0) pushSnapshotInterval(intervalMs);
  entry.lastPacketAt = now;
  state.remote.lastPacketAt = now;
  state.remote.lastPacketType = options.type || "remote_player:state_changed";
  state.remote.lastRemoteEventType = options.type || "remote_player:state_changed";
  state.remote.normalMovementUsesSnapshot = options.type === "mmo:snapshot" || state.remote.normalMovementUsesSnapshot === true;
  if (options.type === "world:presence_snapshot") {
    state.remote.lastSnapshotAt = now;
    if (!Array.isArray(state.remote.lastSnapshotPlayerIds)) state.remote.lastSnapshotPlayerIds = [];
    state.remote.lastSnapshotPlayerIds.push(sample.playerId);
  }
  state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
  return entry;
}

function removeRemotePlayerEntry(playerId, reason = "left", payload = null) {
  const key = String(playerId || "").trim();
  if (!key) return false;
  state.remote.lastPacketByPlayerId.delete(key);
  state.remote.tombstones.set(key, {
    revision: Number(payload?.revision ?? 0) || 0,
    updatedAt: payload?.updatedAt || null,
    removedAt: performance.now(),
    reason: reason
  });
  const entry = state.remote.players.get(key) || null;
  if (!entry) {
    state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
    state.remote.lastPacketAt = performance.now();
    state.remote.lastPacketType = reason;
    state.remote.lastRemoteEventType = reason;
    updateHud();
    return false;
  }
  removeRemoteEntryRuntime(entry);
  state.remote.players.delete(key);
  state.remote.tombstones.set(key, {
    revision: Number(payload?.revision ?? entry.revision ?? 0) || 0,
    updatedAt: payload?.updatedAt || entry.updatedAt || null,
    removedAt: performance.now(),
    reason: reason
  });
  state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
  state.remote.lastPacketAt = performance.now();
  state.remote.lastPacketType = reason;
  state.remote.lastRemoteEventType = reason;
  updateHud();
  return true;
}

function clearRemotePlayers(reason = "clear") {
  for (const playerId of Array.from(state.remote.players.keys())) {
    removeRemotePlayerEntry(playerId, reason);
  }
  state.remote.players.clear();
  state.remote.remotePlayerIds = [];
  state.remote.lastSnapshotPlayerIds = [];
  state.remote.lastPacketAt = 0;
  state.remote.lastPacketType = reason;
  state.remote.lastRemoteEventType = reason;
  state.remote.lastSnapshotAt = 0;
  state.remote.lastSnapshotSeq = 0;
  state.remote.lastSnapshotServerTimeMs = 0;
  state.remote.lastSnapshotIntervals = [];
  state.remote.avgSnapshotIntervalMs = 0;
  state.remote.maxSnapshotIntervalMs = 0;
  state.remote.maxVisualFreezeMs = 0;
  state.remote.maxObserverLagMs = 0;
  state.remote.maxRemoteJump = 0;
  state.remote.normalMovementUsesSnapshot = false;
  state.remote.droppedStaleUpdates = 0;
  state.remote.droppedRemoteSamples = 0;
  state.remote.hardSnapCount = 0;
  state.remote.smoothFrameCount = 0;
  state.remote.remoteCatchupCount = 0;
  state.remote.remoteRenderDelayMs = REMOTE_INTERPOLATION_BASE_DELAY_MS;
  state.remote.tombstones.clear();
  if (state.runtime && typeof state.runtime.clearRemotePlayers === "function") {
    try { state.runtime.clearRemotePlayers(); } catch {}
  } else if (state.runtime && typeof state.runtime.removeRemotePlayer === "function") {
    for (const playerId of Array.from(state.remote.players.keys())) {
      try { state.runtime.removeRemotePlayer(playerId); } catch {}
    }
  }
}

function remoteSamplesForEntry(entry) {
  const buffer = pruneRemoteInterpolationBuffer(entry);
  return buffer.filter(function (sample) {
    return sample && sample.position;
  }).sort(function (left, right) {
    return remoteSampleTimelineMs(left) - remoteSampleTimelineMs(right);
  });
}

function interpolateRemoteEntry(entry, renderTimelineMs) {
  const samples = remoteSamplesForEntry(entry);
  if (!samples.length) return null;
  if (samples.length === 1) {
    const sample = samples[0];
    return {
      position: cloneRemotePosition(sample.position),
      previousPosition: cloneRemotePosition(sample.position),
      targetPosition: cloneRemotePosition(sample.position),
      animationState: sample.animationState || (sample.moving === false ? "idle" : "walk"),
      moving: typeof sample.moving === "boolean" ? sample.moving : sample.animationState !== "idle",
      revision: Number(sample.revision) || 0,
      updatedAt: sample.updatedAt || null,
      renderMode: "snap"
    };
  }
  const firstSample = samples[0];
  const lastSample = samples[samples.length - 1];
  const firstTimeline = remoteSampleTimelineMs(firstSample);
  const lastTimeline = remoteSampleTimelineMs(lastSample);
  if (renderTimelineMs <= firstTimeline) {
    return {
      position: cloneRemotePosition(firstSample.position),
      previousPosition: cloneRemotePosition(firstSample.position),
      targetPosition: cloneRemotePosition(firstSample.position),
      animationState: firstSample.animationState || (firstSample.moving === false ? "idle" : "walk"),
      moving: typeof firstSample.moving === "boolean" ? firstSample.moving : firstSample.animationState !== "idle",
      revision: Number(firstSample.revision) || 0,
      updatedAt: firstSample.updatedAt || null,
      renderMode: "hold"
    };
  }
  let left = firstSample;
  let right = lastSample;
  for (let index = 0; index < samples.length - 1; index += 1) {
    const current = samples[index];
    const next = samples[index + 1];
    const currentTimeline = remoteSampleTimelineMs(current);
    const nextTimeline = remoteSampleTimelineMs(next);
    if (renderTimelineMs >= currentTimeline && renderTimelineMs <= nextTimeline) {
      left = current;
      right = next;
      break;
    }
  }
  if (renderTimelineMs > lastTimeline) {
    const previous = samples[samples.length - 2] || lastSample;
    const previousPos = cloneRemotePosition(previous.position);
    const lastPos = cloneRemotePosition(lastSample.position);
    const extraMs = clamp(renderTimelineMs - lastTimeline, 0, mmoNetworkSettings().remoteMaxExtrapolationMs);
    if (extraMs <= 0 || lastSample.moving === false || remoteSampleDistance(previousPos, lastPos) <= 0.01) {
      return {
        position: cloneRemotePosition(lastPos),
        previousPosition: cloneRemotePosition(previousPos),
        targetPosition: cloneRemotePosition(lastPos),
        animationState: lastSample.animationState || (lastSample.moving === false ? "idle" : "walk"),
        moving: typeof lastSample.moving === "boolean" ? lastSample.moving : lastSample.animationState !== "idle",
        revision: Number(lastSample.revision) || 0,
        updatedAt: lastSample.updatedAt || null,
        renderMode: "hold"
      };
    }
    const gapMs = Math.max(1, remoteSampleTimelineMs(lastSample) - remoteSampleTimelineMs(previous));
    const velocityX = (lastPos.x - previousPos.x) / gapMs;
    const velocityY = (lastPos.y - previousPos.y) / gapMs;
    const velocityZ = (lastPos.z - previousPos.z) / gapMs;
    const position = {
      x: lastPos.x + velocityX * extraMs,
      y: lastPos.y + velocityY * extraMs,
      z: lastPos.z + velocityZ * extraMs,
      rotationY: lastPos.rotationY
    };
    return {
      position: position,
      previousPosition: cloneRemotePosition(lastPos),
      targetPosition: cloneRemotePosition(position),
      animationState: chooseRemoteAnimationState(entry, previous, lastSample, position, renderTimelineMs),
      moving: typeof lastSample.moving === "boolean" ? lastSample.moving : remoteSampleDistance(previousPos, position) > 0.02,
      revision: Number(lastSample.revision || previous.revision || entry.revision || 0) || 0,
      updatedAt: lastSample.updatedAt || previous.updatedAt || null,
      renderMode: "extrapolate"
    };
  }
  const leftTime = remoteSampleTimelineMs(left) || renderTimelineMs;
  const rightTime = remoteSampleTimelineMs(right) || leftTime;
  const span = Math.max(1, rightTime - leftTime);
  const factor = clamp((renderTimelineMs - leftTime) / span, 0, 1);
  const leftPos = cloneRemotePosition(left.position);
  const rightPos = cloneRemotePosition(right.position);
  const distance = remoteSampleDistance(leftPos, rightPos);
  const rightMoving = typeof right.moving === "boolean" ? right.moving : null;
  if (rightMoving === false && renderTimelineMs >= rightTime) {
    return {
      position: cloneRemotePosition(rightPos),
      previousPosition: cloneRemotePosition(leftPos),
      targetPosition: cloneRemotePosition(rightPos),
      animationState: right.animationState || "idle",
      moving: false,
      revision: Number(right.revision) || 0,
      updatedAt: right.updatedAt || null,
      renderMode: "hold"
    };
  }
  if (distance > REMOTE_TELEPORT_DISTANCE || !Number.isFinite(distance)) {
    return {
      position: cloneRemotePosition(rightPos),
      previousPosition: cloneRemotePosition(leftPos),
      targetPosition: cloneRemotePosition(rightPos),
      animationState: right.animationState || (right.moving === false ? "idle" : "walk"),
      moving: typeof right.moving === "boolean" ? right.moving : right.animationState !== "idle",
      revision: Number(right.revision) || 0,
      updatedAt: right.updatedAt || null,
      renderMode: "snap"
    };
  }
  const position = {
    x: leftPos.x + (rightPos.x - leftPos.x) * factor,
    y: leftPos.y + (rightPos.y - leftPos.y) * factor,
    z: leftPos.z + (rightPos.z - leftPos.z) * factor,
    rotationY: interpolateRemoteAngle(leftPos.rotationY, rightPos.rotationY, factor)
  };
  return {
    position: position,
    previousPosition: cloneRemotePosition(leftPos),
    targetPosition: cloneRemotePosition(rightPos),
    animationState: chooseRemoteAnimationState(entry, left, right, position, renderTimelineMs),
    moving: right.moving === true || left.moving === true || remoteSampleDistance(leftPos, rightPos) > 0.02,
    revision: Number(right.revision || left.revision || entry.revision || 0) || 0,
    updatedAt: right.updatedAt || left.updatedAt || null,
    renderMode: "interpolate"
  };
}

function syncRemotePlayers(now = performance.now()) {
  if (!state.runtime || (typeof state.runtime.setRemotePlayerVisualState !== "function" && typeof state.runtime.setRemotePlayerState !== "function")) return;
  const syncStartedAt = performance.now();
  try {
  const netSettings = mmoNetworkSettings();
  const renderDelay = clamp(Number(state.remote.interpolationDelayMs) || netSettings.remoteInterpolationBaseDelayMs, netSettings.remoteInterpolationMinDelayMs, netSettings.remoteInterpolationMaxDelayMs);
  const serverNowEpoch = estimateServerEpochNow(now);
  state.remote.remoteRenderDelayMs = round(renderDelay);
  for (const entry of state.remote.players.values()) {
    if (!entry || !entry.playerId || remoteWorldMatches(entry.worldId) === false) continue;
    const samples = remoteSamplesForEntry(entry);
    if (!samples.length) continue;
    const newestSample = samples[samples.length - 1];
    const newestTimeline = remoteSampleTimelineMs(newestSample);
    const latestRemoteSampleAgeMs = Number.isFinite(Number(entry.lastSnapshotAt))
      ? Math.max(0, now - Number(entry.lastSnapshotAt))
      : Math.max(0, serverNowEpoch - newestTimeline);
    const renderTimelineMs = serverNowEpoch - renderDelay;
    const interpolated = interpolateRemoteEntry(entry, renderTimelineMs);
    if (!interpolated) continue;
    const nextPosition = interpolated.position ? cloneRemotePosition(interpolated.position) : entry.position;
    const nextPreviousPosition = interpolated.previousPosition ? cloneRemotePosition(interpolated.previousPosition) : entry.previousPosition;
    const nextTargetPosition = interpolated.targetPosition ? cloneRemotePosition(interpolated.targetPosition) : entry.targetPosition;
    const renderMode = interpolated.renderMode || "hold";
    if (renderMode === "interpolate" || renderMode === "extrapolate") {
      entry.smoothFrameCount = (entry.smoothFrameCount || 0) + 1;
      state.remote.smoothFrameCount = (state.remote.smoothFrameCount || 0) + 1;
    }
    entry.previousPosition = nextPreviousPosition;
    entry.targetPosition = nextTargetPosition;
    if (nextPosition) entry.position = nextPosition;
    entry.animationState = interpolated.animationState || entry.animationState || "idle";
    entry.moving = interpolated.moving === true;
    entry.revision = Number(interpolated.revision || entry.revision || 0) || 0;
    entry.updatedAt = interpolated.updatedAt || entry.updatedAt || null;
    entry.lastRenderAt = now;
    entry.latestRemoteSampleAgeMs = round(latestRemoteSampleAgeMs);
    entry.interpolationBacklogMs = round(Math.max(0, latestRemoteSampleAgeMs - renderDelay));
    entry.remoteRenderDelayMs = round(renderDelay);
    entry.clockOffsetMs = round(Number(state.net.clockOffsetMs || 0));
    entry.serverSeq = Number(newestSample.serverSeq || entry.serverSeq || 0) || 0;
    entry.serverTimeMs = Number(newestSample.serverTimeMs || entry.serverTimeMs || 0) || null;
    entry.serverReceivedAt = Number(newestSample.serverReceivedAt || entry.serverReceivedAt || 0) || null;
    entry.serverSentAtMs = Number(newestSample.serverSentAtMs || entry.serverSentAtMs || 0) || null;
    entry.clientSentAt = Number(newestSample.clientSentAt || entry.clientSentAt || 0) || null;
    const renderMetrics = recordRemoteVisualMetrics(entry, nextPosition, renderTimelineMs, serverNowEpoch);
    const renderState = {
      position: nextPosition ? cloneRemotePosition(nextPosition) : null,
      previousPosition: nextPreviousPosition ? cloneRemotePosition(nextPreviousPosition) : null,
      targetPosition: nextTargetPosition ? cloneRemotePosition(nextTargetPosition) : null,
      revision: entry.revision,
      updatedAt: entry.updatedAt,
      animationState: entry.animationState,
      moving: entry.moving,
      snapshotSeq: Number(entry.lastSnapshotSeq || newestSample.snapshotSeq || newestSample.serverSeq || 0) || 0,
      lastSnapshotAt: Number(entry.lastSnapshotAt || 0) || now,
      visualFreezeMs: renderMetrics?.visualFreezeMs || 0,
      observerLagMs: renderMetrics?.observerLagMs || 0,
      visualVelocity: renderMetrics?.visualVelocity || 0,
      maxRemoteJump: renderMetrics?.maxRemoteJump || 0,
      teleport: interpolated.renderMode === "snap" || newestSample.teleport === true
    };
    entry.renderState = renderState;
    const runtimeSetRemotePlayer = typeof state.runtime.setRemotePlayerVisualState === "function"
      ? state.runtime.setRemotePlayerVisualState.bind(state.runtime)
      : state.runtime.setRemotePlayerState.bind(state.runtime);
    syncRemoteGear(entry);
    const runtimeEntry = runtimeSetRemotePlayer(entry.playerId, {
      x: entry.position?.x ?? 0,
      y: entry.position?.y ?? 0,
      z: entry.position?.z ?? 0,
      rotationY: entry.position?.rotationY ?? 0,
      revision: entry.revision,
      updatedAt: entry.updatedAt,
      animationState: entry.animationState,
      moving: entry.moving,
      worldId: entry.worldId,
      sourceSessionId: entry.sourceSessionId,
      sourceDevice: entry.sourceDevice,
      connectedSessionCount: entry.connectedSessionCount,
      lastPacketAt: entry.lastPacketAt,
      serverSeq: entry.serverSeq,
      serverTimeMs: entry.serverTimeMs,
      serverReceivedAt: entry.serverReceivedAt,
      serverSentAtMs: entry.serverSentAtMs,
      clientSentAt: entry.clientSentAt,
      snapshotSeq: Number(entry.lastSnapshotSeq || newestSample.snapshotSeq || newestSample.serverSeq || 0) || 0,
      lastSnapshotAt: Number(entry.lastSnapshotAt || 0) || now,
      activeControllerSessionId: entry.activeControllerSessionId || null,
      controllerEpoch: Math.max(Number(entry.controllerEpoch) || 0, Number(newestSample.controllerEpoch) || 0),
      lastProcessedInputSeq: Math.max(Number(entry.lastProcessedInputSeq) || 0, Number(newestSample.lastProcessedInputSeq) || 0),
      visualFreezeMs: renderState.visualFreezeMs,
      observerLagMs: renderState.observerLagMs,
      visualVelocity: renderState.visualVelocity,
      maxRemoteJump: renderState.maxRemoteJump,
      clockOffsetMs: entry.clockOffsetMs,
      latestRemoteSampleAgeMs: entry.latestRemoteSampleAgeMs,
      interpolationBacklogMs: entry.interpolationBacklogMs,
      remoteRenderDelayMs: entry.remoteRenderDelayMs,
      droppedRemoteSamples: entry.droppedRemoteSamples,
      remoteCatchupCount: entry.remoteCatchupCount,
      teleport: renderState.teleport
    }, {
        immediate: true,
        displayName: entry.displayName,
        worldId: entry.worldId,
        remotePlayer: entry
      });
    if (runtimeEntry) {
      entry.root = runtimeEntry.root || runtimeEntry.object || entry.root || null;
      entry.object = runtimeEntry.object || runtimeEntry.root || entry.object || null;
    }
  }
  state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
  } finally {
    recordGameLoopTiming("remoteSync", performance.now() - syncStartedAt, now);
  }
  if (state.minimapHud.elements) {
    drawGameMinimapIfDue(now);
  }
}

function startRemoteFrameLoop() {
  if (state.remote.rafId) return;
  const tick = function (now) {
    if (!state.remote.rafId) return;
    state.remote.rafId = window.requestAnimationFrame(tick);
    syncRemotePlayers(now);
  };
  state.remote.rafId = window.requestAnimationFrame(tick);
}

function stopRemoteFrameLoop() {
  if (!state.remote.rafId) return;
  window.cancelAnimationFrame(state.remote.rafId);
  state.remote.rafId = 0;
}

function startMovementFrameLoop() {
  state.movementLoopActive = true;
}

function stopMovementFrameLoop() {
  state.movementLoopActive = false;
}

function formatPosition(position) {
  if (!position) return "-";
  const coords = [position.x, position.y, position.z].map((value) => round(value).toFixed(2)).join(", ");
  return coords + " | r " + round(position.rotationY).toFixed(1);
}

function formatDebugTimestamp(at) {
  if (!at) return "-";
  const deltaMs = performance.now() - at;
  if (deltaMs < 0) return "-";
  return (deltaMs / 1000).toFixed(1) + "s geleden";
}

function formatMetricMs(value) {
  if (!Number.isFinite(Number(value))) return "-";
  return Math.round(Number(value)) + " ms";
}

function summarizePingSamples(samples) {
  const values = Array.isArray(samples)
    ? samples.map(function (sample) { return Number(sample); }).filter(function (value) { return Number.isFinite(value) && value >= 0; })
    : [];
  if (!values.length) {
    return {
      pingMs: null,
      avgPingMs: null,
      jitterMs: null,
      maxPingMs: null
    };
  }
  const latest = values[values.length - 1];
  const total = values.reduce(function (sum, value) { return sum + value; }, 0);
  const avg = total / values.length;
  const jitter = values.reduce(function (sum, value) { return sum + Math.abs(value - avg); }, 0) / values.length;
  const max = values.reduce(function (highest, value) { return Math.max(highest, value); }, 0);
  return {
    pingMs: round(latest),
    avgPingMs: round(avg),
    jitterMs: round(jitter),
    maxPingMs: round(max)
  };
}

function applyServerHealth(source, receivedAt = performance.now()) {
  if (!source || typeof source !== "object") return false;
  const readMetric = function (serverKey, plainKey) {
    const raw = source[serverKey] ?? source[plainKey];
    if (raw === null || raw === undefined || raw === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  };
  const tps = readMetric("serverTps", "tps");
  const targetTps = readMetric("serverTargetTps", "targetTps");
  const mspt = readMetric("serverMspt", "mspt");
  const tickBudgetMs = readMetric("serverTickBudgetMs", "tickBudgetMs");
  const cpuPercent = readMetric("serverCpuPercent", "cpuPercent");
  const status = source.serverTickStatus ?? source.tickStatus;
  const hasHealth = tps !== null || targetTps !== null || mspt !== null || tickBudgetMs !== null || cpuPercent !== null || status;
  if (!hasHealth) return false;
  state.net.serverTps = tps;
  state.net.serverTargetTps = targetTps;
  state.net.serverMspt = mspt;
  state.net.serverTickBudgetMs = tickBudgetMs;
  state.net.serverCpuPercent = cpuPercent;
  state.net.serverTickStatus = status ? String(status) : null;
  state.net.lastServerHealthAt = receivedAt;
  return true;
}

function pingProbeLossPercent(nowEpoch = epochNow()) {
  const probes = Array.isArray(state.netPing.probes) ? state.netPing.probes : [];
  const graceMs = Math.max(5000, mmoNetworkSettings().clientPingIntervalMs * 2.5);
  const settled = probes.filter(function (probe) {
    return probe.received === true || nowEpoch - Number(probe.sentAt || 0) >= graceMs;
  }).slice(-PING_SAMPLE_WINDOW_SIZE);
  if (!settled.length) return null;
  const lost = settled.filter(function (probe) { return probe.received !== true; }).length;
  return round((lost / settled.length) * 100);
}

function updateRemoteInterpolationDelay() {
  const netSettings = mmoNetworkSettings();
  const pingStats = summarizePingSamples(state.netPing.samples);
  const jitter = Number.isFinite(pingStats.jitterMs) ? pingStats.jitterMs : 0;
  const targetDelay = clamp(netSettings.remoteInterpolationBaseDelayMs + (jitter * 2), netSettings.remoteInterpolationMinDelayMs, netSettings.remoteInterpolationMaxDelayMs);
  state.remote.interpolationDelayMs = round(targetDelay);
  state.remote.remoteRenderDelayMs = round(targetDelay);
  return pingStats;
}

function clearWsStatusVisibleTimer() {
  if (state.wsVisibleTimer) {
    clearTimeout(state.wsVisibleTimer);
    state.wsVisibleTimer = null;
  }
  state.wsVisibleTimerTarget = null;
  state.wsVisibleTimerAttemptId = 0;
}

function commitWsVisibleStatus(kind, text) {
  const nextKind = kind || "disconnected";
  const nextText = text || nextKind;
  if (state.wsStateVisible === nextKind && state.wsStateVisibleText === nextText) return false;
  state.wsStateVisible = nextKind;
  state.wsStateVisibleText = nextText;
  state.wsState = nextKind;
  state.wsLastStatusReason = nextText;
  state.wsStateVisibleAt = performance.now();
  updateConnectionLight();
  const wsPill = state.debugHud.elements && state.debugHud.elements.wsPill;
  if (wsPill) {
    wsPill.className = "ws-pill ws-pill--" + nextKind;
    wsPill.textContent = nextText;
  }
  return true;
}

function scheduleWsVisibleStatus(kind, text, delayMs = WS_STATUS_HYSTERESIS_MS, attemptId = state.wsConnectionAttemptId) {
  const nextKind = kind || "disconnected";
  const nextText = text || nextKind;
  if (state.wsStateVisible === nextKind && state.wsStateVisibleText === nextText) return;
  if (state.wsVisibleTimer && state.wsVisibleTimerTarget && state.wsVisibleTimerTarget.kind === nextKind && state.wsVisibleTimerTarget.text === nextText && state.wsVisibleTimerAttemptId === attemptId) {
    return;
  }
  clearWsStatusVisibleTimer();
  state.wsVisibleTimerTarget = { kind: nextKind, text: nextText };
  state.wsVisibleTimerAttemptId = attemptId;
  state.wsVisibleTimer = window.setTimeout(function () {
    if (state.wsVisibleTimerAttemptId !== attemptId) return;
    if (attemptId !== state.wsConnectionAttemptId) return;
    state.wsVisibleTimer = null;
    const target = state.wsVisibleTimerTarget;
    state.wsVisibleTimerTarget = null;
    state.wsVisibleTimerAttemptId = 0;
    if (!target) return;
    commitWsVisibleStatus(target.kind, target.text);
    updateHud();
  }, Math.max(0, Math.floor(delayMs)));
}

function updateWsStatus(kind, text = kind, options = {}) {
  const nextKind = kind || "disconnected";
  const nextText = text || nextKind;
  const now = performance.now();
  state.wsRawState = nextKind;
  state.wsRawStateText = nextText;
  state.wsRawStateAt = now;
  state.wsLastStatusReason = nextText;
  if (nextKind === "connected") {
    state.wsConnectedOnce = true;
    state.lastConnectedAt = now;
    state.reconnectAttempt = 0;
    if (state.wsVisibleTimer) {
      const pendingTarget = state.wsVisibleTimerTarget;
      if (pendingTarget && pendingTarget.kind !== "connected") {
        state.reconnectSuppressedCount += 1;
      }
    }
    clearWsStatusVisibleTimer();
    commitWsVisibleStatus("connected", nextText);
    updateHud();
    return;
  }
  if (nextKind === "disconnected") {
    state.lastDisconnectedAt = now;
    if (options.immediate === true || options.final === true || state.wantReconnect === false) {
      clearWsStatusVisibleTimer();
      commitWsVisibleStatus("disconnected", nextText);
    } else {
      scheduleWsVisibleStatus(state.wsConnectedOnce ? "reconnecting" : "connecting", state.wsConnectedOnce ? "reconnecting" : "connecting", options.delayMs ?? mmoNetworkSettings().wsStatusHysteresisMs, options.attemptId || state.wsConnectionAttemptId);
    }
    updateHud();
    return;
  }
  if (nextKind === "connecting") {
    if (state.wsConnectedOnce && options.immediate !== true) {
      scheduleWsVisibleStatus("reconnecting", "reconnecting", options.delayMs ?? mmoNetworkSettings().wsStatusHysteresisMs, options.attemptId || state.wsConnectionAttemptId);
    } else {
      clearWsStatusVisibleTimer();
      commitWsVisibleStatus("connecting", nextText);
    }
    updateHud();
    return;
  }
  if (nextKind === "reconnecting") {
    if (options.immediate === true || state.wsConnectedOnce === false) {
      clearWsStatusVisibleTimer();
      commitWsVisibleStatus(state.wsConnectedOnce ? "reconnecting" : "connecting", state.wsConnectedOnce ? nextText : "connecting");
    } else {
      scheduleWsVisibleStatus("reconnecting", nextText, options.delayMs ?? mmoNetworkSettings().wsStatusHysteresisMs, options.attemptId || state.wsConnectionAttemptId);
    }
    updateHud();
    return;
  }
  clearWsStatusVisibleTimer();
  commitWsVisibleStatus(nextKind, nextText);
  updateHud();
}

function markWsConnected(text = "connected") {
  if (state.wsRawState !== "connected" || state.wsStateVisible !== "connected" || state.wsVisibleTimer) {
    updateWsStatus("connected", text);
  }
}

function recordPingSample(rttMs, serverTimeMs = null, clientSentAtMs = null) {
  if (!Number.isFinite(Number(rttMs)) || Number(rttMs) < 0) return null;
  state.netPing.lastPongAt = performance.now();
  state.netPing.lastRttMs = round(rttMs);
  state.netPing.seq = Math.max(0, state.netPing.seq || 0);
  state.netPing.samples.push(round(rttMs));
  if (state.netPing.samples.length > PING_SAMPLE_WINDOW_SIZE) {
    state.netPing.samples = state.netPing.samples.slice(-PING_SAMPLE_WINDOW_SIZE);
  }
  const pingStats = updateRemoteInterpolationDelay();
  if (Number.isFinite(Number(serverTimeMs)) && Number.isFinite(Number(clientSentAtMs))) {
    const sampleOffset = Number(serverTimeMs) - (Number(clientSentAtMs) + (Number(rttMs) / 2));
    if (Number.isFinite(sampleOffset)) {
      const current = Number(state.net.clockOffsetMs || 0);
      state.net.clockOffsetMs = current ? round((current * 0.85) + (sampleOffset * 0.15)) : round(sampleOffset);
    }
  }
  state.debug.pingMs = pingStats.pingMs;
  state.debug.avgPingMs = pingStats.avgPingMs;
  state.debug.jitterMs = pingStats.jitterMs;
  state.debug.maxPingMs = pingStats.maxPingMs;
  state.debug.lastPongAgeMs = 0;
  state.debug.remoteBufferDelayMs = state.remote.interpolationDelayMs;
  state.debug.remoteRenderDelayMs = state.remote.remoteRenderDelayMs || state.remote.interpolationDelayMs;
  state.debug.clockOffsetMs = round(state.net.clockOffsetMs || 0);
  state.net.lastPongAt = state.netPing.lastPongAt;
  updateHud();
  return pingStats;
}

function startPingLoop(socket, attemptId) {
  stopPingLoop();
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  state.netPing.seq = 0;
  state.netPing.lastSentAt = 0;
  state.netPing.lastPongAt = 0;
  state.netPing.lastRttMs = null;
  state.netPing.probes = [];
  const sendPing = function () {
    if (!state.ws || state.ws !== socket || socket.readyState !== WebSocket.OPEN) return;
    const seq = Math.max(1, Math.floor(Number(state.netPing.seq) || 0) + 1);
    state.netPing.seq = seq;
    const sentAt = epochNow();
    state.netPing.lastSentAt = sentAt;
    state.netPing.probes.push({ seq: seq, sentAt: sentAt, received: false });
    if (state.netPing.probes.length > PING_SAMPLE_WINDOW_SIZE * 3) {
      state.netPing.probes = state.netPing.probes.slice(-(PING_SAMPLE_WINDOW_SIZE * 3));
    }
    try {
      socket.send(JSON.stringify({
        type: "ping",
        clientSentAt: sentAt,
        clientPingSeq: seq
      }));
    } catch {}
  };
  sendPing();
  state.netPing.timerId = window.setInterval(function () {
    if (attemptId !== state.wsConnectionAttemptId) {
      stopPingLoop();
      return;
    }
    sendPing();
  }, mmoNetworkSettings().clientPingIntervalMs);
}

function stopPingLoop() {
  if (state.netPing.timerId) {
    clearInterval(state.netPing.timerId);
    state.netPing.timerId = null;
  }
}

function buildClientDebugState() {
  const now = performance.now();
  const pingStats = summarizePingSamples(state.netPing.samples);
  const remoteBufferSizes = Array.from(state.remote.players.values()).map(function (entry) {
    const snapshots = Array.isArray(entry.snapshots) ? entry.snapshots.map(function (sample) {
      return {
        position: sample.position ? cloneRemotePosition(sample.position) : null,
        revision: Number(sample.revision) || 0,
        updatedAt: sample.updatedAt || null,
        animationState: sample.animationState || null,
        moving: sample.moving === true,
        receivedAt: Number(sample.receivedAt) || 0,
        receivedAtEpoch: Number(sample.receivedAtEpoch) || 0,
        snapshotSeq: Number(sample.snapshotSeq) || 0,
        serverTick: Number(sample.serverTick) || 0,
        serverSeq: Number(sample.serverSeq) || 0,
        serverTimeMs: Number(sample.serverTimeMs) || null,
        serverSentAtMs: Number(sample.serverSentAtMs) || null,
        serverReceivedAt: Number(sample.serverReceivedAt) || null,
        clientSentAt: Number(sample.clientSentAt) || null,
        lastProcessedInputSeq: Number(sample.lastProcessedInputSeq) || 0,
        activeControllerSessionId: sample.activeControllerSessionId || null,
        controllerEpoch: Number(sample.controllerEpoch) || 0,
        teleport: sample.teleport === true,
        velocityX: Number(sample.velocityX) || 0,
        velocityZ: Number(sample.velocityZ) || 0,
        sourceSessionId: sample.sourceSessionId || null,
        sourceDevice: sample.sourceDevice || null
      };
    }) : [];
      return {
        playerId: entry.playerId || null,
        bufferSize: Array.isArray(entry.interpolationBuffer) ? entry.interpolationBuffer.length : 0,
        snapshotsLength: Array.isArray(entry.snapshots) ? entry.snapshots.length : 0,
        snapshots: snapshots,
        interpolationBuffer: snapshots,
      lastPacketAt: Number(entry.lastPacketAt) || 0,
      packetAgeMs: Number(entry.lastPacketAt) ? round(Math.max(0, now - Number(entry.lastPacketAt))) : null,
      latestRemoteSampleAgeMs: Number(entry.latestRemoteSampleAgeMs) || null,
      interpolationBacklogMs: Number(entry.interpolationBacklogMs) || null,
      remoteRenderDelayMs: Number(entry.remoteRenderDelayMs) || null,
      snapshotIntervalMs: Number(entry.snapshotIntervalMs) || 0,
      maxSnapshotIntervalMs: Number(entry.maxSnapshotIntervalMs) || 0,
      visualFreezeMs: Number(entry.visualFreezeMs) || 0,
      maxVisualFreezeMs: Number(entry.maxVisualFreezeMs) || 0,
      observerLagMs: Number(entry.observerLagMs) || 0,
      maxObserverLagMs: Number(entry.maxObserverLagMs) || 0,
      visualVelocity: Number(entry.visualVelocity) || 0,
      maxRemoteJump: Number(entry.maxRemoteJump) || 0,
      droppedRemoteSamples: Number(entry.droppedRemoteSamples) || 0,
      remoteCatchupCount: Number(entry.remoteCatchupCount) || 0,
        lastSnapshotSeq: Number(entry.lastSnapshotSeq) || 0,
        lastSnapshotAt: Number(entry.lastSnapshotAt) || 0,
        lastSnapshotServerTimeMs: Number(entry.lastSnapshotServerTimeMs) || 0,
        activeControllerSessionId: entry.activeControllerSessionId || null,
        controllerEpoch: Math.max(0, Number(entry.controllerEpoch) || 0),
        lastProcessedInputSeq: Math.max(0, Number(entry.lastProcessedInputSeq) || 0),
        renderState: entry.renderState ? {
          position: entry.renderState.position ? cloneRemotePosition(entry.renderState.position) : null,
          previousPosition: entry.renderState.previousPosition ? cloneRemotePosition(entry.renderState.previousPosition) : null,
          targetPosition: entry.renderState.targetPosition ? cloneRemotePosition(entry.renderState.targetPosition) : null,
        revision: Number(entry.renderState.revision) || 0,
        updatedAt: entry.renderState.updatedAt || null,
        animationState: entry.renderState.animationState || "idle",
        moving: entry.renderState.moving === true,
        snapshotSeq: Number(entry.renderState.snapshotSeq) || 0,
        lastSnapshotAt: Number(entry.renderState.lastSnapshotAt) || 0,
        visualFreezeMs: Number(entry.renderState.visualFreezeMs) || 0,
        observerLagMs: Number(entry.renderState.observerLagMs) || 0,
        visualVelocity: Number(entry.renderState.visualVelocity) || 0,
        maxRemoteJump: Number(entry.renderState.maxRemoteJump) || 0,
        teleport: entry.renderState.teleport === true
      } : null
    };
  });
  const remoteMetrics = remoteBufferSizes.reduce(function (acc, item) {
    if (Number.isFinite(Number(item.latestRemoteSampleAgeMs))) acc.latestRemoteSampleAgeMs = Math.max(acc.latestRemoteSampleAgeMs, Number(item.latestRemoteSampleAgeMs));
    if (Number.isFinite(Number(item.interpolationBacklogMs))) acc.interpolationBacklogMs = Math.max(acc.interpolationBacklogMs, Number(item.interpolationBacklogMs));
    if (Number.isFinite(Number(item.remoteRenderDelayMs))) acc.remoteRenderDelayMs = Math.max(acc.remoteRenderDelayMs, Number(item.remoteRenderDelayMs));
    if (Number.isFinite(Number(item.maxVisualFreezeMs))) acc.maxVisualFreezeMs = Math.max(acc.maxVisualFreezeMs, Number(item.maxVisualFreezeMs));
    if (Number.isFinite(Number(item.maxObserverLagMs))) acc.maxObserverLagMs = Math.max(acc.maxObserverLagMs, Number(item.maxObserverLagMs));
    if (Number.isFinite(Number(item.maxRemoteJump))) acc.maxRemoteJump = Math.max(acc.maxRemoteJump, Number(item.maxRemoteJump));
    if (Number.isFinite(Number(item.maxSnapshotIntervalMs))) acc.maxSnapshotIntervalMs = Math.max(acc.maxSnapshotIntervalMs, Number(item.maxSnapshotIntervalMs));
    acc.droppedRemoteSamples += Number(item.droppedRemoteSamples || 0);
    acc.remoteCatchupCount += Number(item.remoteCatchupCount || 0);
    return acc;
  }, {
    latestRemoteSampleAgeMs: null,
    interpolationBacklogMs: null,
    remoteRenderDelayMs: state.remote.remoteRenderDelayMs || state.remote.interpolationDelayMs,
    maxVisualFreezeMs: state.remote.maxVisualFreezeMs || 0,
    maxObserverLagMs: state.remote.maxObserverLagMs || 0,
    maxRemoteJump: state.remote.maxRemoteJump || 0,
    maxSnapshotIntervalMs: state.remote.maxSnapshotIntervalMs || 0,
    droppedRemoteSamples: 0,
    remoteCatchupCount: 0
  });
  const maxSnapshotBufferSize = remoteBufferSizes.reduce(function (max, item) {
    return Math.max(max, Number(item.bufferSize || 0) || 0);
  }, 0);
  const snapshotBufferBounded = remoteBufferSizes.every(function (item) {
    return Number(item.bufferSize || 0) <= REMOTE_INTERPOLATION_BUFFER_LIMIT;
  });
  const snapshotIntervals = Array.isArray(state.remote.lastSnapshotIntervals)
    ? state.remote.lastSnapshotIntervals.map(function (value) { return Number(value); }).filter(function (value) { return Number.isFinite(value) && value >= 0; })
    : [];
  const avgSnapshotIntervalMs = snapshotIntervals.length
    ? round(snapshotIntervals.reduce(function (sum, value) { return sum + value; }, 0) / snapshotIntervals.length)
    : (Number.isFinite(Number(state.remote.avgSnapshotIntervalMs)) ? Number(state.remote.avgSnapshotIntervalMs) : 0);
  const maxSnapshotIntervalMs = snapshotIntervals.length
    ? round(snapshotIntervals.reduce(function (max, value) { return Math.max(max, value); }, 0))
    : (Number.isFinite(Number(state.remote.maxSnapshotIntervalMs)) ? Number(state.remote.maxSnapshotIntervalMs) : 0);
  const activeMmoNetworkSettings = mmoNetworkSettings();
  const minimapFogConfig = resolveMinimapFogConfig();
  const mmoReady = {
    httpSnapshotLoaded: state.mmoReady.httpSnapshotLoaded === true,
    runtimeReady: state.mmoReady.runtimeReady === true,
    socketOpen: state.mmoReady.socketOpen === true,
    bootstrapReceived: state.mmoReady.bootstrapReceived === true,
    connectionReadyReceived: state.mmoReady.connectionReadyReceived === true,
    playerStateReceived: state.mmoReady.playerStateReceived === true,
    presenceSnapshotReceived: state.mmoReady.presenceSnapshotReceived === true,
    onlineReady: state.mmoReady.onlineReady === true,
    readyAt: state.mmoReady.readyAt || 0,
    startedAt: state.mmoReady.startedAt || 0,
    timeoutAt: state.mmoReady.timeoutAt || 0,
    lastBlocker: state.mmoReady.lastBlocker || null,
    blocker: state.mmoReady.onlineReady ? null : (state.mmoReady.lastBlocker || getMmoReadinessBlocker() || "waiting_for_unknown")
  };
  return {
    wsRawState: state.wsRawState,
    wsStateRaw: state.wsRawState,
    wsRawStateText: state.wsStateRawText,
    wsVisibleState: state.wsStateVisible,
    wsStateVisible: state.wsStateVisible,
    wsVisibleStateText: state.wsStateVisibleText,
    reconnectAttempt: state.reconnectAttempt || 0,
    reconnectSuppressedCount: state.reconnectSuppressedCount || 0,
    lastCloseCode: state.lastCloseCode,
    lastCloseReason: state.lastCloseReason,
    lastConnectedAt: state.lastConnectedAt || null,
    lastConnectedAgeMs: state.lastConnectedAt ? round(Math.max(0, now - state.lastConnectedAt)) : null,
    lastDisconnectedAt: state.lastDisconnectedAt || null,
    lastDisconnectedAgeMs: state.lastDisconnectedAt ? round(Math.max(0, now - state.lastDisconnectedAt)) : null,
    pingMs: pingStats.pingMs,
    avgPingMs: pingStats.avgPingMs,
    jitterMs: pingStats.jitterMs,
    maxPingMs: pingStats.maxPingMs,
    lastPongAgeMs: state.netPing.lastPongAt ? round(Math.max(0, now - state.netPing.lastPongAt)) : null,
    packetAgeMs: state.net.lastServerPacketAt ? round(Math.max(0, now - state.net.lastServerPacketAt)) : null,
    mmoNetworkSettings: activeMmoNetworkSettings,
    remoteBufferDelayMs: state.remote.interpolationDelayMs,
    remoteRenderDelayMs: remoteMetrics.remoteRenderDelayMs,
    remotePlayerCount: state.remote.players.size || 0,
    remoteInterpolationDelayMs: state.remote.interpolationDelayMs,
    remotePacketAgeMs: state.remote.lastPacketAt ? round(Math.max(0, now - state.remote.lastPacketAt)) : null,
    movementProtocol: state.remote.normalMovementUsesSnapshot === true ? "mmo:snapshot" : (state.remote.lastPacketType || null),
    normalMovementUsesSnapshot: state.remote.normalMovementUsesSnapshot === true,
    snapshotProtocolVersion: 3,
    lastSnapshotSeq: state.remote.lastSnapshotSeq || 0,
    lastSnapshotAt: state.remote.lastSnapshotAt || 0,
    lastSnapshotServerTimeMs: state.remote.lastSnapshotServerTimeMs || 0,
    snapshotIntervalMs: avgSnapshotIntervalMs,
    avgSnapshotIntervalMs: avgSnapshotIntervalMs,
    maxSnapshotIntervalMs: maxSnapshotIntervalMs,
    maxSnapshotBufferSize: maxSnapshotBufferSize,
    snapshotBufferBounded: snapshotBufferBounded,
    maxVisualFreezeMs: remoteMetrics.maxVisualFreezeMs || state.remote.maxVisualFreezeMs || 0,
    maxObserverLagMs: remoteMetrics.maxObserverLagMs || state.remote.maxObserverLagMs || 0,
    maxRemoteJump: remoteMetrics.maxRemoteJump || state.remote.maxRemoteJump || 0,
    remoteBufferSizes: remoteBufferSizes,
    droppedStaleRemoteUpdates: state.remote.droppedStaleUpdates || 0,
    droppedRemoteSamples: state.remote.droppedRemoteSamples || remoteMetrics.droppedRemoteSamples || 0,
    remoteHardSnapCount: state.remote.hardSnapCount || 0,
    remoteSmoothFrameCount: state.remote.smoothFrameCount || 0,
    remoteCatchupCount: state.remote.remoteCatchupCount || remoteMetrics.remoteCatchupCount || 0,
    latestRemoteSampleAgeMs: remoteMetrics.latestRemoteSampleAgeMs,
    interpolationBacklogMs: remoteMetrics.interpolationBacklogMs,
    minimapFog: {
      enabled: minimapFogConfig.enabled === true,
      configSource: state.gameWorld?.minimap?.game?.fogOfWar ? "published" : (state.gameWorld?.minimap?.game ? "hud_defaults" : "none"),
      fogColor: minimapFogConfig.fogColor,
      fogOpacity: minimapFogConfig.fogOpacity,
      cellSize: minimapFogConfig.cellSize,
      revealRadius: minimapFogConfig.revealRadius,
      saveIntervalMs: minimapFogConfig.saveIntervalMs,
      movementThreshold: minimapFogConfig.movementThreshold,
      smoothFog: minimapFogConfig.smoothFog,
      fogFeatherRadius: minimapFogConfig.fogFeatherRadius,
      revealShape: minimapFogConfig.revealShape,
      loaded: state.minimapFog.loaded === true,
      worldId: state.minimapFog.worldId || null,
      mapLayer: state.minimapFog.mapLayer || "overworld",
      discoveredCount: state.minimapFog.discoveredCells.size || 0,
      lastClientCellKey: state.minimapFog.lastClientCellKey || null,
      saveInFlight: state.minimapFog.saveInFlight === true,
      loadInFlight: state.minimapFog.loadInFlight === true
    },
    clockOffsetMs: round(state.net.clockOffsetMs || 0),
    serverSeq: state.net.lastServerSeq || 0,
    gameLoopTimings: {
      remoteSyncMs: Number(state.gameLoopTimings.remoteSyncMs) || 0,
      remoteSyncAvgMs: Number(state.gameLoopTimings.remoteSyncAvgMs) || 0,
      remoteSyncCalls: Number(state.gameLoopTimings.remoteSyncCalls) || 0,
      remoteSyncLastAt: Number(state.gameLoopTimings.remoteSyncLastAt) || 0,
      movementStepMs: Number(state.gameLoopTimings.movementStepMs) || 0,
      movementStepAvgMs: Number(state.gameLoopTimings.movementStepAvgMs) || 0,
      movementStepCalls: Number(state.gameLoopTimings.movementStepCalls) || 0,
      movementStepLastAt: Number(state.gameLoopTimings.movementStepLastAt) || 0,
      minimapDrawMs: Number(state.gameLoopTimings.minimapDrawMs) || 0,
      minimapDrawAvgMs: Number(state.gameLoopTimings.minimapDrawAvgMs) || 0,
      minimapDrawCalls: Number(state.gameLoopTimings.minimapDrawCalls) || 0,
      minimapDrawLastAt: Number(state.gameLoopTimings.minimapDrawLastAt) || 0,
      minimapHudLastDrawMs: Number(state.minimapHud.lastDrawDurationMs) || 0,
      minimapHudDrawAvgMs: Number(state.minimapHud.drawDurationEmaMs) || 0,
      minimapHudPerformanceMode: state.minimapHud.performanceMode || null,
      minimapHudPerformanceModeUntil: Number(state.minimapHud.performanceModeUntil) || 0
    },
    mmoReady: mmoReady,
    lastRemoteEventType: state.remote.lastRemoteEventType || state.remote.lastPacketType || null
  };
}

function normalizeInputSeq(value) {
  const seq = Math.floor(Number(value));
  return Number.isFinite(seq) && seq >= 1 ? seq : 0;
}

function normalizeControllerEpoch(value) {
  const epoch = Math.floor(Number(value));
  return Number.isFinite(epoch) && epoch >= 0 ? epoch : 0;
}

function syncNetDebugState() {
  state.debug.lastSentSeq = state.net.lastSentInputSeq || 0;
  state.debug.lastAckedSeq = state.net.lastAckedInputSeq || 0;
  state.debug.lastIgnoredReason = state.net.lastIgnoredReason || null;
  state.debug.lastTransport = state.net.lastTransport || null;
  state.debug.lastServerRevision = state.net.lastAppliedServerRevision || 0;
  state.debug.lastServerClientInputSeq = state.net.lastServerClientInputSeq || 0;
  state.debug.lastServerControllerEpoch = state.net.lastServerControllerEpoch || 0;
  state.debug.lastServerSeq = state.net.lastServerSeq || 0;
  state.debug.lastPacketType = state.debug.lastReceivedType || state.remote.lastPacketType || null;
  state.debug.lastPacketAt = state.net.lastServerPacketAt || state.remote.lastPacketAt || null;
  const pingStats = summarizePingSamples(state.netPing.samples);
  state.debug.pingMs = pingStats.pingMs;
  state.debug.avgPingMs = pingStats.avgPingMs;
  state.debug.jitterMs = pingStats.jitterMs;
  state.debug.maxPingMs = pingStats.maxPingMs;
  state.debug.lastPongAgeMs = state.netPing.lastPongAt ? round(Math.max(0, performance.now() - state.netPing.lastPongAt)) : null;
  state.debug.packetAgeMs = state.net.lastServerPacketAt ? round(Math.max(0, performance.now() - state.net.lastServerPacketAt)) : null;
  state.debug.remoteBufferDelayMs = state.remote.interpolationDelayMs;
  state.debug.remoteRenderDelayMs = state.remote.remoteRenderDelayMs || state.remote.interpolationDelayMs;
  state.debug.clockOffsetMs = round(state.net.clockOffsetMs || 0);
  state.debug.latestRemoteSampleAgeMs = null;
  state.debug.interpolationBacklogMs = null;
  state.debug.droppedRemoteSamples = state.remote.droppedRemoteSamples || 0;
  state.debug.remoteCatchupCount = state.remote.remoteCatchupCount || 0;
}

function trimPendingInputs(now = Date.now()) {
  state.net.pendingInputs = appendBufferedInput(state.net.pendingInputs, null, { now: now, ttlMs: 2000, limit: 60 });
}

function queuePendingInput(entry) {
  state.net.pendingInputs = appendBufferedInput(state.net.pendingInputs, {
    seq: normalizeInputSeq(entry.seq),
    position: clonePosition(entry.position),
    input: entry.input && typeof entry.input === "object" ? {
      moveX: clamp(num(entry.input.moveX, 0), -1, 1),
      moveZ: clamp(num(entry.input.moveZ, 0), -1, 1),
      sprint: entry.input.sprint === true,
      pointerTarget: entry.input.pointerTarget && Number.isFinite(Number(entry.input.pointerTarget.x)) && Number.isFinite(Number(entry.input.pointerTarget.z))
        ? { x: num(entry.input.pointerTarget.x, 0), z: num(entry.input.pointerTarget.z, 0) }
        : null,
      pathPoint: entry.input.pathPoint && Number.isFinite(Number(entry.input.pathPoint.x)) && Number.isFinite(Number(entry.input.pathPoint.z))
        ? { x: num(entry.input.pathPoint.x, 0), z: num(entry.input.pathPoint.z, 0) }
        : null,
      settle: entry.input.settle === true,
      stop: entry.input.stop === true
    } : null,
    moving: Boolean(entry.moving),
    animationState: ANIMATION_STATES.has(entry.animationState) ? entry.animationState : "idle",
    sentAt: Number(entry.sentAt) || Date.now(),
    controllerEpoch: normalizeControllerEpoch(entry.controllerEpoch),
    clientSessionId: entry.clientSessionId || null,
    clientIntentId: entry.clientIntentId || null
  }, { now: Date.now(), ttlMs: 2000, limit: 60 });
  persistNetState();
}

function hasNewerPendingInputThanAck(clientInputSeq) {
  const ackSeq = normalizeInputSeq(clientInputSeq);
  if (!ackSeq) return false;
  return state.net.pendingInputs.some(function (item) {
    return Number(item.seq) > ackSeq;
  });
}

// Kevin 20-11 (haperen): waar we de laatste 1,5 s liepen, met de inputSeq van elk verzonden punt. Komt een
// looppunt laat bij de server (ping-piek of trage frame), dan staat de server bij de bevestiging gewoon op onze
// eigen route, maar iets achter. Dat is geen afwijking: de server haalt dat in (PATH_CATCHUP in mmo-service.js).
// Vroeger trok de client zich dan terug naar de server en haperde het beeld. Een echte afwijking (de server staat
// naast de route, of verder achter dan hij kan inhalen) corrigeert nog steeds zoals voorheen.
const OWN_TRAIL_MS = 1500;
const SERVER_CATCHUP_WINDOW_S = 0.75;

function recordOwnTrailPoint(seq, position, at) {
  if (!position || !Number.isFinite(Number(position.x)) || !Number.isFinite(Number(position.z))) return;
  const trail = state.net.ownTrail || (state.net.ownTrail = []);
  trail.push({ seq: seq, x: Number(position.x), z: Number(position.z), at: at });
  while (trail.length > 2 && at - trail[0].at > OWN_TRAIL_MS) trail.shift();
  if (trail.length > 90) trail.splice(0, trail.length - 90);
}

// { offPath, behind }: hoe ver de serverplek naast onze route ligt (tot en met de bevestigde input) en hoe ver
// hij langs die route nog achter de plek bij die input ligt. null = geen route bekend.
function serverLagOnOwnTrail(serverPosition, ackSeq) {
  const points = (state.net.ownTrail || []).filter(function (point) { return point.seq <= ackSeq; });
  if (!points.length || !serverPosition) return null;
  const sx = num(serverPosition.x, 0);
  const sz = num(serverPosition.z, 0);
  let offPath = Math.hypot(sx - points[0].x, sz - points[0].z);
  let bestIndex = 0;
  let bestT = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lengthSq = abx * abx + abz * abz;
    const t = lengthSq > 0 ? clamp(((sx - a.x) * abx + (sz - a.z) * abz) / lengthSq, 0, 1) : 1;
    const distance = Math.hypot(sx - (a.x + abx * t), sz - (a.z + abz * t));
    if (distance <= offPath) {
      offPath = distance;
      bestIndex = index;
      bestT = t;
    }
  }
  let behind = 0;
  if (bestIndex > 0) {
    const a = points[bestIndex - 1];
    const b = points[bestIndex];
    behind += Math.hypot(b.x - a.x, b.z - a.z) * (1 - bestT);
  }
  for (let index = Math.max(1, bestIndex + 1); index < points.length; index += 1) {
    behind += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  }
  return { offPath: offPath, behind: behind };
}

function removeAckedInputs(clientInputSeq) {
  const ackSeq = normalizeInputSeq(clientInputSeq);
  if (!ackSeq) return false;
  state.net.pendingInputs = acknowledgeBufferedInputs(state.net.pendingInputs, ackSeq);
  state.net.lastAckedInputSeq = Math.max(state.net.lastAckedInputSeq || 0, ackSeq);
  syncNetDebugState();
  persistNetState();
  return true;
}

function queueOwnCorrection(deltaX, deltaZ, netSettings) {
  const rawX = Number(deltaX) || 0;
  const rawZ = Number(deltaZ) || 0;
  const maxUnits = clamp(num(netSettings?.ownActiveCorrectionMaxUnits, OWN_ACTIVE_CORRECTION_MAX_UNITS), 0, 2);
  if (maxUnits <= 0) return false;
  const distance = Math.hypot(rawX, rawZ);
  if (!Number.isFinite(distance) || distance <= 0.0001) return false;
  const scale = distance > maxUnits ? maxUnits / distance : 1;
  const nextX = rawX * scale;
  const nextZ = rawZ * scale;
  if (!state.ownCorrection) {
    state.ownCorrection = { x: nextX, z: nextZ };
    return true;
  }
  const merge = clamp(num(netSettings?.ownCorrectionMergeFactor, OWN_CORRECTION_MERGE_FACTOR), 0, 1);
  state.ownCorrection = {
    x: (state.ownCorrection.x * (1 - merge)) + (nextX * merge),
    z: (state.ownCorrection.z * (1 - merge)) + (nextZ * merge)
  };
  if (Math.hypot(state.ownCorrection.x, state.ownCorrection.z) < 0.01) state.ownCorrection = null;
  return true;
}

function postInputPredictionHoldActive(nowMsValue = Date.now()) {
  return Number(state.net.postInputPredictionHoldUntil || 0) > Number(nowMsValue || Date.now());
}

function startPostInputPredictionHold(reason = null) {
  const holdMs = clamp(num(mmoNetworkSettings().ownPostInputHoldMs, OWN_POST_INPUT_HOLD_MS), 0, 2000);
  if (holdMs <= 0) {
    state.net.postInputPredictionHoldUntil = 0;
    return false;
  }
  state.net.postInputPredictionHoldUntil = Date.now() + holdMs;
  state.net.lastIgnoredReason = reason ? "post_input_hold_" + reason : "post_input_hold";
  return true;
}

function noteLocalControlStart(forceEpoch = false, source = null) {
  if (source === "keyboard" || source === "joystick") stopAutoAttack();
  if (!isMmoGameplayReady()) return false;
  if (isNode03Defeated()) return false;
  const now = Date.now();
  const sourceChanged = Boolean(source && state.control.lastControlSource && state.control.lastControlSource !== source);
  if (forceEpoch || sourceChanged || !state.net.localControllerActive || !state.control.isLocalController) {
    state.net.controllerEpoch = normalizeControllerEpoch(state.net.controllerEpoch) + 1;
  }
  state.net.localControllerActive = true;
  state.control.isLocalController = true;
  state.control.lastControlSource = source || state.control.lastControlSource || null;
  state.control.activeControllerSessionId = state.session?.id || state.control.activeControllerSessionId;
  state.control.lastLocalControlAt = now;
  state.control.passiveSince = 0;
  state.net.lastLocalInputAt = now;
  state.net.lastIgnoredReason = null;
  state.net.lastRemoteControllerSessionId = state.control.activeControllerSessionId || state.net.lastRemoteControllerSessionId || null;
  syncNetDebugState();
  persistNetState();
  return true;
}

function notePassiveController(sessionId, reason = null) {
  state.net.localControllerActive = false;
  state.control.isLocalController = false;
  state.control.activeControllerSessionId = sessionId || state.control.activeControllerSessionId || null;
  state.control.passiveSince = Date.now();
  state.net.lastRemoteControllerSessionId = sessionId || state.net.lastRemoteControllerSessionId || null;
  state.net.lastIgnoredReason = reason && reason !== "remote_update" ? reason : null;
  syncNetDebugState();
}

function buildClientIntentId(clientSessionId, clientInputSeq) {
  return String(clientSessionId || "client") + ":" + String(normalizeInputSeq(clientInputSeq));
}

function shouldSendLocalFinalIntent(reason) {
  const recentLocal = state.control.lastLocalControlAt && (Date.now() - state.control.lastLocalControlAt < 1500);
  if (state.control.isLocalController || state.net.localControllerActive || recentLocal) return true;
  return reason === "user-stop";
}

function shouldUseHttpFallback() {
  if (!state.ws) return true;
  return state.ws.readyState === WebSocket.CLOSED || state.ws.readyState === WebSocket.CLOSING;
}

function normalizeIncomingServerPosition(payload, transport = null) {
  const raw = payload && typeof payload === "object" ? payload : {};
  const nested = raw.position && typeof raw.position === "object" ? raw.position : raw;
  return clonePosition({
    playerId: raw.playerId ?? raw.player_id ?? nested.playerId ?? nested.player_id ?? null,
    worldId: raw.worldId ?? raw.world_id ?? nested.worldId ?? nested.world_id ?? null,
    zoneId: raw.zoneId ?? raw.currentZoneId ?? raw.current_zone_id ?? nested.zoneId ?? nested.currentZoneId ?? nested.current_zone_id ?? null,
    spawnId: raw.spawnId ?? raw.currentSpawnId ?? raw.current_spawn_id ?? nested.spawnId ?? nested.currentSpawnId ?? nested.current_spawn_id ?? null,
    x: nested.x,
    y: nested.y,
    z: nested.z,
    rotationY: nested.rotationY,
    revision: raw.revision ?? nested.revision,
    updatedAt: raw.updatedAt ?? raw.updated_at ?? nested.updatedAt ?? nested.updated_at ?? null,
    sourceSessionId: raw.sourceSessionId ?? raw.lastUpdateSourceSessionId ?? nested.sourceSessionId ?? nested.lastUpdateSourceSessionId ?? null,
    sourceDevice: raw.sourceDevice ?? nested.sourceDevice ?? null,
    clientSessionId: raw.clientSessionId ?? raw.client_session_id ?? nested.clientSessionId ?? nested.client_session_id ?? null,
    clientInputSeq: raw.clientInputSeq ?? raw.client_input_seq ?? nested.clientInputSeq ?? nested.client_input_seq ?? 0,
    clientIntentId: raw.clientIntentId ?? raw.client_intent_id ?? nested.clientIntentId ?? nested.client_intent_id ?? null,
    clientSentAt: raw.clientSentAt ?? raw.client_sent_at ?? nested.clientSentAt ?? nested.client_sent_at ?? null,
    serverReceivedAt: raw.serverReceivedAt ?? raw.server_received_at ?? nested.serverReceivedAt ?? nested.server_received_at ?? null,
    serverTimeMs: raw.serverTimeMs ?? raw.server_time_ms ?? nested.serverTimeMs ?? nested.server_time_ms ?? null,
    serverSentAtMs: raw.serverSentAtMs ?? raw.server_sent_at_ms ?? nested.serverSentAtMs ?? nested.server_sent_at_ms ?? null,
    serverSeq: raw.serverSeq ?? raw.server_seq ?? nested.serverSeq ?? nested.server_seq ?? 0,
    snapshotSeq: raw.snapshotSeq ?? raw.snapshot_seq ?? nested.snapshotSeq ?? nested.snapshot_seq ?? 0,
    serverTick: raw.serverTick ?? raw.server_tick ?? nested.serverTick ?? nested.server_tick ?? 0,
    controllerEpoch: raw.controllerEpoch ?? raw.controller_epoch ?? nested.controllerEpoch ?? nested.controller_epoch ?? 0,
    activeControllerSessionId: raw.activeControllerSessionId ?? raw.active_controller_session_id ?? nested.activeControllerSessionId ?? nested.active_controller_session_id ?? null,
    lastProcessedInputSeq: raw.lastProcessedInputSeq ?? raw.last_processed_input_seq ?? nested.lastProcessedInputSeq ?? nested.last_processed_input_seq ?? 0,
    transport: transport || raw.transport || nested.transport || null,
    animationState: raw.animationState ?? nested.animationState ?? null,
    moving: typeof raw.moving === "boolean" ? raw.moving : typeof nested.moving === "boolean" ? nested.moving : null,
    teleport: raw.teleport === true || nested.teleport === true,
    velocityX: raw.velocityX ?? raw.velocity_x ?? nested.velocityX ?? nested.velocity_x ?? 0,
    velocityZ: raw.velocityZ ?? raw.velocity_z ?? nested.velocityZ ?? nested.velocity_z ?? 0
  });
}

function shouldApplyServerUpdate(currentRevision, currentUpdatedAt, nextRevision, nextUpdatedAt) {
  const currentRev = Number(currentRevision || 0);
  const nextRev = Number(nextRevision || 0);
  if (nextRev < currentRev) return false;
  if (nextRev > currentRev) return true;
  const currentTime = currentUpdatedAt ? String(currentUpdatedAt) : "";
  const nextTime = nextUpdatedAt ? String(nextUpdatedAt) : "";
  if (currentTime && nextTime && nextTime <= currentTime) return false;
  return true;
}

function deriveRemoteAnimationState(nextPosition, distance) {
  const incomingAnimationState = ANIMATION_STATES.has(nextPosition.animationState) ? nextPosition.animationState : null;
  const incomingMoving = typeof nextPosition.moving === "boolean" ? nextPosition.moving : null;
  if (incomingMoving === false) return "idle";
  if (incomingMoving === true) {
    if (incomingAnimationState === "run") return "run";
    return "walk";
  }
  const moving = distance > 0.02;
  if (!moving) return "idle";
  if (incomingAnimationState === "run") return "run";
  return "walk";
}

function applyAuthoritativeUpdate(update, options = {}) {
  const nextPosition = normalizeIncomingServerPosition(update, options.transport || update?.transport || null);
  if (!nextPosition) return null;
  const nextTransport = options.transport || nextPosition.transport || null;
  const incomingZoneId = String(nextPosition.zoneId || "").trim();
  const installedZoneId = activeGameWorldZoneId();
  if (
    state.portalTravel.active
    && nextTransport !== "http-zone-link"
    && incomingZoneId
    && installedZoneId
    && incomingZoneId !== installedZoneId
  ) {
    // De server broadcast de nieuwe portalpositie soms eerder dan het HTTP-antwoord
    // met het bijbehorende zonepakket arriveert. Pas die coördinaten nooit toe op de
    // nog actieve oude zone: positie en wereld worden samen geplaatst zodra dat
    // antwoord binnen is, zodat er geen zichtbare reis tussen beide portals ontstaat.
    state.portalTravel.targetZoneId = incomingZoneId;
    state.net.lastIgnoredReason = "portal_world_pending";
    syncNetDebugState();
    return null;
  }
  if (!state.position) {
    state.net.lastAppliedServerRevision = Number(nextPosition.revision) || 0;
    state.net.lastAppliedServerUpdatedAt = nextPosition.updatedAt || "";
  } else if (!shouldApplyServerUpdate(state.net.lastAppliedServerRevision, state.net.lastAppliedServerUpdatedAt, nextPosition.revision, nextPosition.updatedAt)) {
    state.net.lastIgnoredReason = "stale_revision";
    syncNetDebugState();
    return null;
  }

  const localPlayerId = state.player?.id || null;
  const isLocalPlayer = Boolean(localPlayerId && nextPosition.playerId && String(nextPosition.playerId) === String(localPlayerId));
  const snapshotControllerSessionId = nextPosition.activeControllerSessionId || null;
  const isLocalControllerSnapshot = Boolean(state.session && snapshotControllerSessionId && snapshotControllerSessionId === state.session.id);
  const clientInputSeq = normalizeInputSeq(nextPosition.clientInputSeq || nextPosition.lastProcessedInputSeq);
  const controllerEpoch = normalizeControllerEpoch(nextPosition.controllerEpoch);
  const incomingAnimationState = ANIMATION_STATES.has(nextPosition.animationState) ? nextPosition.animationState : null;
  const incomingMoving = typeof nextPosition.moving === "boolean" ? nextPosition.moving : null;
  const authoritativeAnimation = incomingAnimationState || (incomingMoving === false ? "idle" : "walk");
  const previousPosition = state.predictedPosition ? clonePosition(state.predictedPosition) : clonePosition(state.position);
  const distance = previousPosition ? Math.hypot(previousPosition.x - nextPosition.x, previousPosition.z - nextPosition.z) : 0;
  const localInputActive = hasMovementInput();
  const netSettings = mmoNetworkSettings();
  const postInputHoldActive = postInputPredictionHoldActive();
  const localPredictionHoldActive = localInputActive || postInputHoldActive;
  const shouldKeepPrediction = netSettings.predictionEnabled !== false
    && localPredictionHoldActive
    && nextPosition.teleport !== true
    && (options.keepPrediction === true || netSettings.ownKeepPredictionDuringInput !== false);

  state.net.lastAppliedServerRevision = Number(nextPosition.revision) || state.net.lastAppliedServerRevision || 0;
  state.net.lastAppliedServerUpdatedAt = nextPosition.updatedAt || state.net.lastAppliedServerUpdatedAt || "";
  state.net.lastServerPositionAt = Date.now();
  state.net.lastServerClientInputSeq = clientInputSeq;
  state.net.lastServerControllerEpoch = controllerEpoch;
  state.net.lastTransport = nextTransport;
  state.net.lastIgnoredReason = null;
  state.debug.lastSourceSessionId = nextPosition.sourceSessionId || snapshotControllerSessionId || state.debug.lastSourceSessionId;

  if (!state.predictedPosition) {
    state.predictedPosition = clonePosition(nextPosition);
    applyRuntimePosition(nextPosition, { immediate: true, animationState: authoritativeAnimation });
  }

  if (isLocalPlayer) {
    // FIX-10: vergelijk de serverpositie met de positie die WIJ hadden bij
    // dezelfde inputSeq (opgeslagen in pendingInputs), niet met waar we nu
    // zijn. De server loopt altijd ping+tick achter op de prediction, dus de
    // oude vergelijking gaf permanent een "afwijking" tijdens het lopen en
    // trok de speler 20x per seconde een stukje terug -> micro-hapering.
    const ackedPendingEntry = clientInputSeq > 0
      ? state.net.pendingInputs.find(function (item) { return Number(item.seq) === clientInputSeq; })
      : null;
    const hasAckedReferencePosition = Boolean(ackedPendingEntry && ackedPendingEntry.position);
    const referencePosition = hasAckedReferencePosition
      ? ackedPendingEntry.position
      : previousPosition;
    const replayedPrediction = hasAckedReferencePosition && clientInputSeq > 0 && isLocalControllerSnapshot
      ? replayBufferedInputs(nextPosition, ackedPendingEntry, state.net.pendingInputs.filter(function (item) {
          return Number(item.seq) > clientInputSeq;
        }), {
          currentPosition: state.predictedPosition,
          resolve: function (start, desired) {
            return state.runtime && typeof state.runtime.resolvePlayerMovementIntent === "function"
              ? state.runtime.resolvePlayerMovementIntent(start, desired, { radius: currentCollisionRadius() })
              : desired;
          }
        })
      : null;
    if (clientInputSeq > 0 && isLocalControllerSnapshot) removeAckedInputs(clientInputSeq);
    // Kevin 20-11: staat de server op onze eigen route en hooguit zo ver achter als hij kan inhalen, dan niet corrigeren.
    const deadzoneNow = mmoNetworkSettings().ownPredictionDeadzone;
    const trailLag = hasAckedReferencePosition && isLocalControllerSnapshot && nextPosition.teleport !== true
      ? serverLagOnOwnTrail(nextPosition, clientInputSeq)
      : null;
    const serverCatchingUp = Boolean(trailLag && trailLag.offPath <= deadzoneNow
      && trailLag.behind <= currentSpeed() * SERVER_CATCHUP_WINDOW_S + deadzoneNow);
    state.net.lastAckBehind = serverCatchingUp ? trailLag.behind : 0;
    // Serverlampje: hoe ver zat de server naast de plek waar wij waren bij dezelfde input (bevestiging van je plek).
    if (hasAckedReferencePosition) {
      state.net.lastAckError = serverCatchingUp
        ? trailLag.offPath
        : Math.hypot(referencePosition.x - nextPosition.x, referencePosition.z - nextPosition.z);
      state.net.lastAckAt = performance.now();
    }
    state.authoritativePosition = clonePosition(nextPosition);
    if (localPredictionHoldActive && state.predictedPosition) {
      state.position = Object.assign(clonePosition(nextPosition), {
        x: state.predictedPosition.x,
        y: state.predictedPosition.y,
        z: state.predictedPosition.z,
        rotationY: state.predictedPosition.rotationY
      });
    } else {
      state.position = clonePosition(nextPosition);
    }
    maybeRefreshWorldForPositionZone(nextPosition);
    state.net.lastAckedInputSeq = isLocalControllerSnapshot
      ? Math.max(state.net.lastAckedInputSeq || 0, clientInputSeq || 0)
      : state.net.lastAckedInputSeq || 0;
    state.control.activeControllerSessionId = snapshotControllerSessionId || state.control.activeControllerSessionId || null;
    state.control.isLocalController = Boolean(isLocalControllerSnapshot || localInputActive);
    state.net.localControllerActive = Boolean(localInputActive || isLocalControllerSnapshot);
    state.net.lastRemoteControllerSessionId = snapshotControllerSessionId || state.net.lastRemoteControllerSessionId || null;
    if (!localInputActive || isLocalControllerSnapshot) {
      state.net.controllerEpoch = Math.max(state.net.controllerEpoch || 0, controllerEpoch || 0);
      persistNetState();
    }
    syncNetDebugState();

    const animationState = incomingAnimationState || deriveRemoteAnimationState(nextPosition, distance);
    if (netSettings.predictionEnabled === false || netSettings.reconciliationEnabled === false) {
      state.ownCorrection = null;
      state.lastAnimationState = animationState;
      state.position = clonePosition(nextPosition);
      state.predictedPosition = clonePosition(nextPosition);
      applyRuntimePosition(nextPosition, { immediate: true, animationState: animationState });
      syncNetDebugState();
      scheduleMinimapFogDiscovery(nextPosition.teleport === true ? "teleport" : "movement", { force: nextPosition.teleport === true });
      return nextPosition;
    }

    if (shouldKeepPrediction) {
      const replayError = replayedPrediction && state.predictedPosition
        ? Math.hypot(replayedPrediction.x - state.predictedPosition.x, replayedPrediction.z - state.predictedPosition.z)
        : 0;
      if (replayError > netSettings.ownPredictionDeadzone && serverCatchingUp) {
        state.net.lastIgnoredReason = "server_catching_up";
      } else if (replayError > netSettings.ownPredictionDeadzone) {
        queueOwnCorrection(
          replayedPrediction.x - state.predictedPosition.x,
          replayedPrediction.z - state.predictedPosition.z,
          netSettings
        );
        state.net.lastIgnoredReason = "active_input_replayed";
      } else {
        state.net.lastIgnoredReason = postInputHoldActive ? "post_input_kept_prediction" : "active_input_kept_prediction";
      }
      syncNetDebugState();
      scheduleMinimapFogDiscovery(nextPosition.teleport === true ? "teleport" : "movement", { force: nextPosition.teleport === true });
      return nextPosition;
    }

    const predictionError = referencePosition
      ? Math.hypot(referencePosition.x - nextPosition.x, referencePosition.z - nextPosition.z)
      : distance;

    if (nextPosition.teleport === true) {
      // Echte teleport: dit blijft de enige plek waar we tijdens actieve input snappen.
      state.ownCorrection = null;
      state.lastAnimationState = animationState;
      state.position = clonePosition(nextPosition);
      state.predictedPosition = clonePosition(nextPosition);
      applyRuntimePosition(nextPosition, { immediate: true, animationState: animationState });
    } else if (localInputActive) {
      // FIX-10: tijdens actief bewegen raken we predictedPosition en de
      // runtime NOOIT direct aan. Een afwijking boven de deadzone wordt als
      // correctievector opgeslagen en in stepMovement per tick weggesmeerd.
      // Als de ack niet meer in pendingInputs zit, vergelijken we niet met de
      // huidige prediction: dat is gewone netwerk-lag en gaf zichtbaar terugtrekken.
      if (hasAckedReferencePosition && predictionError > netSettings.ownPredictionDeadzone && !serverCatchingUp) {
        const queued = queueOwnCorrection(
          nextPosition.x - referencePosition.x,
          nextPosition.z - referencePosition.z,
          netSettings
        );
        state.net.lastIgnoredReason = queued ? "active_correction_capped" : "active_correction_disabled";
      }
    } else {
      // Speler staat stil: veilig om de serverpositie over te nemen, maar
      // met een deadzone zodat stilstaan niet jittert.
      state.ownCorrection = null;
      // FIX-11: animatie ALTIJD synchroniseren zodra we niet zelf bewegen,
      // óók als de positie binnen de deadzone valt. setMovementAnimationState
      // werkt state.lastAnimationState bij, zodat de movement-settled-vangrail
      // in stepMovement weer kan ingrijpen. Zonder dit kon een laat
      // "walk"-pakketje de animatie permanent op walk/run laten hangen: de
      // server stuurt daarna niets meer (er verandert niets), en de
      // boekhouding dacht al dat het idle was.
      setMovementAnimationState(animationState);
      // Wereld tekenen: de server zet een stilstaande speler op nieuw terrein (heuvel/kuil); die hoogte overnemen.
      const heightChange = previousPosition ? Math.abs((Number(previousPosition.y) || 0) - (Number(nextPosition.y) || 0)) : 0;
      if (distance <= netSettings.ownPredictionDeadzone && heightChange <= 0.05) {
        // Positie laten staan; de animatie is hierboven al gesynct.
      } else if (distance > netSettings.ownSmallCorrectionThreshold) {
        state.predictedPosition = clonePosition(nextPosition);
        applyRuntimePosition(nextPosition, { immediate: false, reconcile: true, reconcileDurationMs: netSettings.ownCorrectionBlendMs || OWN_RECONCILE_MS, animationState: animationState });
      } else {
        state.predictedPosition = clonePosition(nextPosition);
        applyRuntimePosition(nextPosition, { immediate: true, animationState: animationState });
      }
    }
    syncNetDebugState();
    scheduleMinimapFogDiscovery(nextPosition.teleport === true ? "teleport" : "movement", { force: nextPosition.teleport === true });
    return nextPosition;
  }

  state.authoritativePosition = clonePosition(nextPosition);
  state.position = clonePosition(nextPosition);
  state.predictedPosition = clonePosition(nextPosition);
  state.control.isLocalController = Boolean(localInputActive);
  state.net.localControllerActive = Boolean(localInputActive);
  state.control.activeControllerSessionId = snapshotControllerSessionId || state.control.activeControllerSessionId || null;
  state.net.lastRemoteControllerSessionId = snapshotControllerSessionId || state.net.lastRemoteControllerSessionId || null;
  const animationState = deriveRemoteAnimationState(nextPosition, distance);
  applyRuntimePosition(nextPosition, { immediate: true, animationState: animationState });
  syncNetDebugState();
  scheduleMinimapFogDiscovery(nextPosition.teleport === true ? "teleport" : "movement", { force: nextPosition.teleport === true });
  return nextPosition;
}

function setWsStatus(kind, text) {
  updateWsStatus(kind, text);
}

// ---- Debug MMO HUD: fully node-driven (FIX-6/FIX-7), never hardcoded in index.html ----

function defaultMmoDebugConfig() {
  return {
    id: "mmo_debug_hud",
    enabled: true,
    anchor: "left",
    compact: true,
    startCollapsed: true,
    show: {
      wsStatus: true, user: true, player: true, session: true, position: true,
      revision: true, sessions: true, lastSent: true, lastSentSeq: true,
      lastAckedSeq: true, pendingInputs: true, controller: true,
      lastTransport: true, lastReceived: true, lastSource: true,
      lastIgnored: true, serverSeq: true, lastError: true,
      wsRawState: true, wsVisibleState: true, reconnectAttempt: true,
      reconnectSuppressedCount: true, lastClose: true, lastConnected: true,
      lastDisconnected: true, ping: true, avgPing: true, jitter: true,
      lastPongAge: true, packetAge: true, remoteBufferSizes: true,
      remoteHardSnapCount: true, remoteSmoothFrameCount: true,
      lastRemoteEventType: true, mmoSettings: true, mmoHealth: true,
      minimapFog: true
    }
  };
}

function isMmoDebugForced() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("debug") === "mmo";
  } catch {
    return false;
  }
}

function resolveMmoDebugConfig() {
  const nodes = Array.isArray(state.gameWorld?.ui) ? state.gameWorld.ui : [];
  const node = nodes.find(function (item) { return item && item.type === "debug_mmo_hud"; });
  // Nieuwe HUD: geen oud debugpaneel; de prestatie-info (FPS) komt via runtime.setPerformanceHud (zie setDebug).
  if (gkHud) return null;
  if (node) return node;
  return isMmoDebugForced() ? defaultMmoDebugConfig() : null;
}

function computeMmoDebugSignature(config) {
  return JSON.stringify({
    id: config.id,
    enabled: config.enabled !== false,
    anchor: config.anchor,
    compact: config.compact !== false,
    startCollapsed: config.startCollapsed !== false,
    show: config.show || {}
  });
}

function createInfoRow(label, id, wide) {
  const row = document.createElement("div");
  if (wide) row.className = "status-grid-wide";
  const span = document.createElement("span");
  span.textContent = label;
  const strong = document.createElement("strong");
  strong.id = id;
  strong.textContent = "-";
  row.append(span, strong);
  return { row: row, strong: strong };
}

function setMmoDebugExpanded(expanded) {
  const els = state.debugHud.elements;
  if (!els || !els.body || !els.toggle) return;
  els.body.hidden = !expanded;
  els.toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
  els.toggle.textContent = expanded ? "Verberg debug" : "Debug";
  if (expanded) {
    state.debugHud.lastUpdateAt = 0;
    updateHud({ force: true });
  }
}

function buildMmoDebugHudDom(config) {
  const show = config.show || {};
  const anchor = normalizeGameHudAnchor(config.anchor, "left");
  const root = document.createElement("div");
  root.className = "node05Module node05Module--performance" + (config.compact === false ? "" : " node05Module--performanceCompact");
  root.dataset.hudId = config.id || "mmo_debug_hud";
  root.dataset.defaultAnchor = anchor;
  root.dataset.gameHudDrag = "1";
  root.title = "Sleep in HUD Editor om Performance te verplaatsen";

  const elements = { root: root };

  const head = document.createElement("div");
  head.className = "status-head";
  const titleWrap = document.createElement("div");
  const eyebrow = document.createElement("p");
  eyebrow.className = "node05Title";
  eyebrow.textContent = "Performance";
  titleWrap.appendChild(eyebrow);
  head.appendChild(titleWrap);
  if (show.wsStatus !== false) {
    const wsPill = document.createElement("div");
    wsPill.id = "wsPill";
    wsPill.className = "ws-pill ws-pill--disconnected";
    wsPill.textContent = "disconnected";
    head.appendChild(wsPill);
    elements.wsPill = wsPill;
  }
  root.appendChild(head);

  const summary = document.createElement("div");
  summary.className = "status-summary";
  if (show.position !== false) {
    const span = document.createElement("span");
    span.append("Pos ");
    const strong = document.createElement("strong");
    strong.id = "hudPosition";
    strong.textContent = "-";
    span.appendChild(strong);
    summary.appendChild(span);
    elements.hudPosition = strong;
  }
  if (show.revision !== false) {
    const span = document.createElement("span");
    span.append("Rev ");
    const strong = document.createElement("strong");
    strong.id = "hudRevision";
    strong.textContent = "-";
    span.appendChild(strong);
    summary.appendChild(span);
    elements.hudRevision = strong;
  }
  const toggle = document.createElement("button");
  toggle.id = "mmoDebugToggle";
  toggle.type = "button";
  toggle.className = "secondary-button secondary-button--small";
  toggle.setAttribute("aria-expanded", "false");
  toggle.textContent = "Debug";
  summary.appendChild(toggle);
  elements.toggle = toggle;
  root.appendChild(summary);

  const body = document.createElement("div");
  body.id = "mmoDebugBody";
  body.className = "status-body";
  body.hidden = true;
  elements.body = body;

  const grid = document.createElement("div");
  grid.className = "status-grid";
  if (show.user !== false) { const r = createInfoRow("User", "hudUser"); grid.appendChild(r.row); elements.hudUser = r.strong; }
  if (show.player !== false) { const r = createInfoRow("Player", "hudPlayer"); grid.appendChild(r.row); elements.hudPlayer = r.strong; }
  if (show.session !== false) { const r = createInfoRow("Session", "hudSession"); grid.appendChild(r.row); elements.hudSession = r.strong; }
  if (show.sessions !== false) { const r = createInfoRow("Sessions", "hudSessions"); grid.appendChild(r.row); elements.hudSessions = r.strong; }
  if (show.lastSource !== false) { const r = createInfoRow("Last source", "hudLastSource"); grid.appendChild(r.row); elements.hudLastSource = r.strong; }
  if (show.lastSent !== false) { const r = createInfoRow("Last sent", "hudLastSent", true); grid.appendChild(r.row); elements.hudLastSent = r.strong; }
  if (show.lastSentSeq !== false) { const r = createInfoRow("Sent seq", "hudLastSentSeq"); grid.appendChild(r.row); elements.hudLastSentSeq = r.strong; }
  if (show.lastAckedSeq !== false) { const r = createInfoRow("Ack seq", "hudLastAckedSeq"); grid.appendChild(r.row); elements.hudLastAckedSeq = r.strong; }
  if (show.pendingInputs !== false) { const r = createInfoRow("Pending", "hudPendingInputs"); grid.appendChild(r.row); elements.hudPendingInputs = r.strong; }
  if (show.controller !== false) { const r = createInfoRow("Controller", "hudController", true); grid.appendChild(r.row); elements.hudController = r.strong; }
  if (show.lastTransport !== false) { const r = createInfoRow("Transport", "hudLastTransport"); grid.appendChild(r.row); elements.hudLastTransport = r.strong; }
  if (show.lastIgnored !== false) { const r = createInfoRow("Ignored", "hudLastIgnored", true); grid.appendChild(r.row); elements.hudLastIgnored = r.strong; }
  if (show.serverSeq !== false) { const r = createInfoRow("Server seq", "hudServerSeq"); grid.appendChild(r.row); elements.hudServerSeq = r.strong; }
  if (show.lastReceived !== false) { const r = createInfoRow("Last received", "hudLastReceived", true); grid.appendChild(r.row); elements.hudLastReceived = r.strong; }
  if (show.lastError !== false) { const r = createInfoRow("Last error", "hudLastError", true); grid.appendChild(r.row); elements.hudLastError = r.strong; }
  if (show.wsRawState !== false) { const r = createInfoRow("WS raw", "hudWsRawState"); grid.appendChild(r.row); elements.hudWsRawState = r.strong; }
  if (show.wsVisibleState !== false) { const r = createInfoRow("WS visible", "hudWsVisibleState"); grid.appendChild(r.row); elements.hudWsVisibleState = r.strong; }
  if (show.reconnectAttempt !== false) { const r = createInfoRow("Reconnect", "hudReconnectAttempt"); grid.appendChild(r.row); elements.hudReconnectAttempt = r.strong; }
  if (show.reconnectSuppressedCount !== false) { const r = createInfoRow("Suppressed", "hudReconnectSuppressedCount"); grid.appendChild(r.row); elements.hudReconnectSuppressedCount = r.strong; }
  if (show.lastClose !== false) { const r = createInfoRow("Last close", "hudLastClose", true); grid.appendChild(r.row); elements.hudLastClose = r.strong; }
  if (show.lastConnected !== false) { const r = createInfoRow("Connected", "hudLastConnected"); grid.appendChild(r.row); elements.hudLastConnected = r.strong; }
  if (show.lastDisconnected !== false) { const r = createInfoRow("Disconnected", "hudLastDisconnected"); grid.appendChild(r.row); elements.hudLastDisconnected = r.strong; }
  if (show.ping !== false) { const r = createInfoRow("Ping", "hudPingMs"); grid.appendChild(r.row); elements.hudPingMs = r.strong; }
  if (show.avgPing !== false) { const r = createInfoRow("Avg ping", "hudAvgPingMs"); grid.appendChild(r.row); elements.hudAvgPingMs = r.strong; }
  if (show.jitter !== false) { const r = createInfoRow("Jitter", "hudJitterMs"); grid.appendChild(r.row); elements.hudJitterMs = r.strong; }
  if (show.lastPongAge !== false) { const r = createInfoRow("Last pong", "hudLastPongAgeMs"); grid.appendChild(r.row); elements.hudLastPongAgeMs = r.strong; }
  if (show.packetAge !== false) { const r = createInfoRow("Packet age", "hudPacketAgeMs"); grid.appendChild(r.row); elements.hudPacketAgeMs = r.strong; }
  if (show.worldId !== false) { const r = createInfoRow("World", "hudWorldId"); grid.appendChild(r.row); elements.hudWorldId = r.strong; }
  if (show.gameProject !== false) { const r = createInfoRow("Game project", "hudGameProject"); grid.appendChild(r.row); elements.hudGameProject = r.strong; }
  if (show.schemaVersion !== false) { const r = createInfoRow("Schema", "hudSchemaVersion"); grid.appendChild(r.row); elements.hudSchemaVersion = r.strong; }
  if (show.buildId !== false) { const r = createInfoRow("Build", "hudBuildId"); grid.appendChild(r.row); elements.hudBuildId = r.strong; }
  if (show.contentHash !== false) { const r = createInfoRow("Content hash", "hudContentHash", true); grid.appendChild(r.row); elements.hudContentHash = r.strong; }
  if (show.publishedAt !== false) { const r = createInfoRow("Published", "hudPublishedAt", true); grid.appendChild(r.row); elements.hudPublishedAt = r.strong; }
  if (show.localPlayerId !== false) { const r = createInfoRow("Local player", "hudLocalPlayerId", true); grid.appendChild(r.row); elements.hudLocalPlayerId = r.strong; }
  if (show.remoteCount !== false) { const r = createInfoRow("Remote", "hudRemotePlayers"); grid.appendChild(r.row); elements.hudRemotePlayers = r.strong; }
  if (show.worldPlayers !== false) { const r = createInfoRow("World players", "hudWorldPlayers"); grid.appendChild(r.row); elements.hudWorldPlayers = r.strong; }
  if (show.remoteAge !== false) { const r = createInfoRow("Remote age", "hudRemotePacketAge", true); grid.appendChild(r.row); elements.hudRemotePacketAge = r.strong; }
  if (show.remoteDelay !== false) { const r = createInfoRow("Interp delay", "hudRemoteDelay"); grid.appendChild(r.row); elements.hudRemoteDelay = r.strong; }
  if (show.remoteBufferSizes !== false) { const r = createInfoRow("Buffer sizes", "hudRemoteBufferSizes", true); grid.appendChild(r.row); elements.hudRemoteBufferSizes = r.strong; }
  if (show.remoteDropped !== false) { const r = createInfoRow("Remote drops", "hudRemoteDropped"); grid.appendChild(r.row); elements.hudRemoteDropped = r.strong; }
  if (show.remoteHardSnapCount !== false) { const r = createInfoRow("Hard snaps", "hudRemoteHardSnapCount"); grid.appendChild(r.row); elements.hudRemoteHardSnapCount = r.strong; }
  if (show.remoteSmoothFrameCount !== false) { const r = createInfoRow("Smooth frames", "hudRemoteSmoothFrameCount"); grid.appendChild(r.row); elements.hudRemoteSmoothFrameCount = r.strong; }
  if (show.lastRemoteEventType !== false) { const r = createInfoRow("Remote event", "hudLastRemoteEventType", true); grid.appendChild(r.row); elements.hudLastRemoteEventType = r.strong; }
  if (show.remoteIds !== false) { const r = createInfoRow("Remote ids", "hudRemoteIds", true); grid.appendChild(r.row); elements.hudRemoteIds = r.strong; }
  if (show.mmoSettings !== false) {
    const r = createInfoRow("MMO settings", "hudMmoSettings", true);
    grid.appendChild(r.row);
    elements.hudMmoSettings = r.strong;
  }
  if (show.mmoHealth !== false) {
    const r = createInfoRow("MMO health", "hudMmoHealth", true);
    grid.appendChild(r.row);
    elements.hudMmoHealth = r.strong;
  }
  if (show.minimapFog !== false) {
    const r = createInfoRow("Fog of war", "hudMinimapFog", true);
    grid.appendChild(r.row);
    elements.hudMinimapFog = r.strong;
  }
  body.appendChild(grid);

  const actions = document.createElement("div");
  actions.className = "status-actions";
  const refreshButton = document.createElement("button");
  refreshButton.id = "refreshButton";
  refreshButton.type = "button";
  refreshButton.className = "secondary-button";
  refreshButton.textContent = "Refresh state";
  refreshButton.addEventListener("click", function () { refreshState(); });
  const resetFogButton = document.createElement("button");
  resetFogButton.id = "resetFogButton";
  resetFogButton.type = "button";
  resetFogButton.className = "secondary-button";
  resetFogButton.textContent = "Reset fog";
  resetFogButton.addEventListener("click", function () { resetMinimapFogForTesting(); });
  const cleanInventoryButton = document.createElement("button");
  cleanInventoryButton.id = "cleanInventoryButton";
  cleanInventoryButton.type = "button";
  cleanInventoryButton.className = "secondary-button";
  cleanInventoryButton.textContent = "Clean inv + gold";
  cleanInventoryButton.addEventListener("click", function () {
    runNode03Action("debug_inventory_cleanup", null);
  });
  const resetLevelButton = document.createElement("button");
  resetLevelButton.id = "resetLevelButton";
  resetLevelButton.type = "button";
  resetLevelButton.className = "secondary-button";
  resetLevelButton.textContent = "Reset level";
  resetLevelButton.addEventListener("click", function () {
    runNode03Action("debug_level_reset", null);
  });
  const logoutButton = document.createElement("button");
  logoutButton.id = "logoutButton";
  logoutButton.type = "button";
  logoutButton.className = "secondary-button";
  logoutButton.textContent = "Logout";
  logoutButton.addEventListener("click", function () { logout(); });
  actions.append(refreshButton, resetFogButton, cleanInventoryButton, resetLevelButton, logoutButton);
  body.appendChild(actions);

  root.appendChild(body);
  toggle.addEventListener("click", function () {
    setMmoDebugExpanded(Boolean(body.hidden));
  });

  return elements;
}

function removeMmoDebugHud() {
  if (state.debugHud.refreshTimerId) {
    window.clearTimeout(state.debugHud.refreshTimerId);
    state.debugHud.refreshTimerId = 0;
  }
  if (state.debugHud.elements && state.debugHud.elements.frame) {
    state.debugHud.elements.frame.remove();
  } else if (state.debugHud.elements && state.debugHud.elements.root) {
    state.debugHud.elements.root.remove();
  }
  state.debugHud.elements = null;
  state.debugHud.signature = null;
  state.debugHud.lastUpdateAt = 0;
}

function refreshMmoDebugHud() {
  const config = resolveMmoDebugConfig();
  if (!config || config.enabled === false) {
    removeMmoDebugHud();
    return;
  }
  const signature = computeMmoDebugSignature(config);
  if (state.debugHud.elements && state.debugHud.signature === signature) {
    syncMmoDebugHudLayout(config);
    updateHud();
    return;
  }
  const wasExpanded = state.debugHud.elements && state.debugHud.elements.body ? !state.debugHud.elements.body.hidden : null;
  removeMmoDebugHud();
  const elements = buildMmoDebugHudDom(config);
  const module = mmoDebugHudModule(config);
  if (gkHud && gkHudDebug.slot) {
    gkHudDebug.slot.append(elements.root);
    elements.frame = elements.root;
  } else {
    elements.frame = appendGameHudPanel("debug", module, elements.root, module.anchor);
  }
  state.debugHud.elements = elements;
  state.debugHud.signature = signature;
  const expanded = wasExpanded !== null ? wasExpanded : (isMmoDebugForced() || config.startCollapsed === false);
  setMmoDebugExpanded(expanded);
  commitWsVisibleStatus(state.wsStateVisible || state.wsState || "disconnected", state.wsStateVisibleText || state.wsStateVisible || state.wsState || "disconnected");
  updateHud();
}

// ---- NODE-03 runtime HUD: rendered from published hud_* / interaction_hud nodes ----

function node03Modules() {
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const modules = Array.isArray(project?.ui?.modules) ? project.ui.modules : [];
  return modules.filter(function (module) {
    return module && NODE03_HUD_TYPES.has(module.nodeType);
  });
}

function gameMinimapNeedsNode03Runtime(config = resolveGameMinimapConfig()) {
  return gameMinimapHasEnabledMarkerSource(config, ["enemy", "boss", "wildlife", "resource", "item"]);
}

function gameWorldHasNode03RuntimeContent() {
  return gameMinimapZonePackages().some(function (zone) {
    if (Array.isArray(zone?.links) && zone.links.length) return true;
    return (Array.isArray(zone?.spawnControllers) ? zone.spawnControllers : []).some(function (controller) {
      return (Array.isArray(controller?.spawnSets) ? controller.spawnSets : []).some(function (spawnSet) {
        return (Array.isArray(spawnSet?.spawns) ? spawnSet.spawns : []).some(function (spawn) {
          return spawn && ["enemy_spawn_area", "resource_spawn", "pickup_spawn"].includes(spawn.nodeType);
        });
      });
    });
  });
}

function shouldLoadNode03State() {
  return node03Modules().length > 0 || gameMinimapNeedsNode03Runtime() || gameWorldHasNode03RuntimeContent();
}

function node03ModuleSignature(modules) {
  return JSON.stringify(modules.map(function (module) {
    return {
      nodeType: module.nodeType,
      moduleId: module.moduleId,
      anchor: module.anchor,
      resolvedAnchor: hudModuleAnchor(module, defaultNode03Anchor(module.nodeType)),
      layout: module.layout,
      columns: module.columns,
      title: module.title,
      currencyRefs: module.currencyRefs,
      itemRefs: module.itemRefs,
      trackedRefs: module.trackedRefs,
      maxEntries: module.maxEntries,
      sourceStatRef: module.sourceStatRef,
      maxStatRef: module.maxStatRef,
      targetKinds: module.targetKinds,
      maxTargets: module.maxTargets,
      rangeMode: module.rangeMode,
      allowDemoReset: module.allowDemoReset
    };
  }));
}

function removeNode03Hud() {
  clearGameHudFamily("node03");
  state.node03.elements = null;
  state.node03.signature = "";
}

function defaultNode03Anchor(nodeType) {
  return NODE03_DEFAULT_HUD_ANCHORS[nodeType] || "top";
}

function createNode03Root(modules) {
  const root = document.createElement("section");
  root.className = "node03HudRoot";
  root.dataset.hudId = "node03_runtime";
  const anchors = {};
  function ensureAnchor(anchor) {
    const key = normalizeGameHudAnchor(anchor, "top");
    if (anchors[key]) return anchors[key];
    const node = document.createElement("div");
    applyHudDockClass(node, "node03", key);
    root.appendChild(node);
    anchors[key] = node;
    return node;
  }
  for (const module of modules) ensureAnchor(hudModuleAnchor(module, defaultNode03Anchor(module.nodeType)));
  root.addEventListener("click", function (event) {
    const button = event.target && typeof event.target.closest === "function"
      ? event.target.closest("[data-node03-action]")
      : null;
    if (!button || button.disabled) return;
    runNode03Action(button.dataset.node03Action, button.dataset.node03TargetId || null, {
      itemId: button.dataset.node03ItemId || null,
      currencyId: button.dataset.node03CurrencyId || null,
      amount: button.dataset.node03Amount || null,
      itemInstanceId: button.dataset.node03ItemInstanceId || null
    });
  });
  return { root: root, anchors: anchors };
}

function node03AnchorFor(elements, module) {
  const fallback = defaultNode03Anchor(module.nodeType);
  const anchor = hudModuleAnchor(module, fallback);
  return elements.anchors[anchor] || elements.anchors[fallback] || elements.root;
}

function clearNode03Anchors(elements) {
  for (const anchor of Object.values(elements.anchors || {})) anchor.replaceChildren();
}

function node03StatByRef(snapshot, statRef) {
  const byId = snapshot?.stats?.byId || {};
  const row = byId[statRef] || null;
  if (!row) return { current: 0, max: 0, percent: 0 };
  const max = num(row.baseValue, 0) + num(row.earnedValue, 0);
  const current = row.currentValue === null || row.currentValue === undefined ? max : num(row.currentValue, max);
  return { current: current, max: max, percent: max > 0 ? Math.max(0, Math.min(1, current / max)) : 0 };
}

function node03FormatNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? String(Math.round(number)) : "-";
}

function node03ModuleCard(module, className) {
  const node = document.createElement("div");
  node.className = "node03Module " + className;
  node.dataset.moduleId = module.moduleId || module.nodeType || "";
  return node;
}

function renderNode03Bar(module, snapshot) {
  const stat = node03StatByRef(snapshot, module.sourceStatRef);
  const showCombatSummary = module.showCombatSummary === true;
  const card = node03ModuleCard(module, "node03Module--bar" + (showCombatSummary ? " node03Module--combatSummary" : ""));
  const track = document.createElement("div");
  track.className = "node03BarTrack";
  track.style.height = Math.max(8, Math.min(40, num(module.heightPx, 18))) + "px";
  const fill = document.createElement("div");
  fill.className = module.sourceStatRef === "stat.mana" ? "node03BarFill node03BarFill--mana" : "node03BarFill";
  fill.style.width = Math.round(stat.percent * 100) + "%";
  const overlay = document.createElement("div");
  overlay.className = "node03BarOverlay";
  const name = document.createElement("span");
  name.textContent = module.label || module.sourceStatRef || "Stat";
  overlay.appendChild(name);
  const valueText = module.showNumbers === false
    ? (module.showPercent ? Math.round(stat.percent * 100) + "%" : "")
    : node03FormatNumber(stat.current) + " / " + node03FormatNumber(stat.max);
  if (valueText) {
    const value = document.createElement("strong");
    value.textContent = valueText;
    overlay.appendChild(value);
  }
  track.append(fill, overlay);
  card.appendChild(track);
  if (showCombatSummary) {
    const target = node03DecoratedInteractionTargets().find(function (candidate) {
      return candidate.entityKind === "enemy" && candidate.available !== false;
    }) || null;
    const inventoryItems = Array.isArray(snapshot?.inventory?.items) ? snapshot.inventory.items : [];
    const lootCount = inventoryItems.reduce(function (total, item) {
      return total + Math.max(0, num(item.quantity, 0));
    }, 0);
    const quest = state.node04.snapshot?.trackedQuest
      || state.node04.snapshot?.quests?.active?.[0]
      || state.node04.snapshot?.quests?.completed?.[0]
      || state.node04.snapshot?.quests?.available?.[0]
      || null;
    const summary = document.createElement("div");
    summary.className = "node03CombatSummary";
    summary.dataset.combatSummary = "1";
    const parts = [
      "HP " + node03FormatNumber(stat.current) + "/" + node03FormatNumber(stat.max),
      "Target " + (target ? (target.displayName || target.instanceId) + " " + node03FormatNumber(target.healthCurrent) + "/" + node03FormatNumber(target.healthMax) : "—"),
      "Loot " + node03FormatNumber(lootCount),
      "Quest " + (quest ? (quest.displayName || quest.questId) + " · " + String(quest.status || "active").replaceAll("_", " ") : "—")
    ];
    for (const text of parts) {
      const part = document.createElement("span");
      part.textContent = text;
      summary.appendChild(part);
    }
    card.appendChild(summary);
  }
  return card;
}

function renderNode03Xp(module, snapshot) {
  const progress = snapshot?.progression || {};
  const card = node03ModuleCard(module, "node03Module--xp" + (module.compact === false ? "" : " node03Module--compact"));
  const track = document.createElement("div");
  track.className = "node03BarTrack node03BarTrack--xp";
  const fill = document.createElement("div");
  fill.className = "node03BarFill node03BarFill--xp";
  fill.style.width = Math.round(num(progress.progressPercent, 0) * 100) + "%";
  const overlay = document.createElement("div");
  overlay.className = "node03BarOverlay node03BarOverlay--xp";
  const label = document.createElement("span");
  label.textContent = module.showLevel === false ? "XP" : (module.levelLabel || "Level") + " " + (progress.level || 1);
  overlay.appendChild(label);
  const valueText = module.showCurrentXp === false
    ? (module.showPercent ? Math.round(num(progress.progressPercent, 0) * 100) + "%" : "")
    : node03FormatNumber(progress.xp || 0) + (module.showRequiredXp === false ? "" : " / " + node03FormatNumber(progress.requiredXp || 0));
  if (valueText) {
    const value = document.createElement("strong");
    value.textContent = valueText;
    overlay.appendChild(value);
  }
  track.append(fill, overlay);
  card.appendChild(track);
  return card;
}

function appendNode03DebugButton(parent, label, action, payload = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "node03AdjustButton";
  button.dataset.node03Action = action;
  if (payload.itemId) button.dataset.node03ItemId = payload.itemId;
  if (payload.currencyId) button.dataset.node03CurrencyId = payload.currencyId;
  button.dataset.node03Amount = String(Math.max(1, num(payload.amount, 1)));
  button.textContent = label;
  button.disabled = state.node03.actionInFlight;
  parent.appendChild(button);
  return button;
}

function node03CurrencyEntries(snapshot) {
  const owned = new Map((Array.isArray(snapshot?.currencies) ? snapshot.currencies : []).map(function (currency) {
    return [currency.currencyId, currency];
  }));
  const catalog = Array.isArray(snapshot?.catalog?.currencies) ? snapshot.catalog.currencies : [];
  const ids = new Set(catalog.map(function (currency) { return currency.currencyId; }).concat(Array.from(owned.keys())));
  if (!ids.size) ids.add("currency.gold");
  return Array.from(ids).map(function (currencyId) {
    const currency = owned.get(currencyId) || catalog.find(function (entry) { return entry.currencyId === currencyId; }) || {};
    return {
      kind: "currency",
      currencyId,
      displayName: currency.displayName || (currencyId === "currency.gold" ? "Gold" : currencyId),
      quantity: num(currency.amountMinor, 0),
      sortOrder: num(currency.sortOrder, currencyId === "currency.gold" ? 1 : 999)
    };
  }).sort(function (left, right) {
    return left.sortOrder - right.sortOrder || String(left.displayName).localeCompare(String(right.displayName));
  });
}

function node03OwnedItemEntries(snapshot) {
  const ownedItems = Array.isArray(snapshot?.inventory?.items) ? snapshot.inventory.items : [];
  const byItemId = new Map();
  for (const item of ownedItems) {
    const id = item.itemId || item.instanceId || item.stackId;
    if (!id) continue;
    const existing = byItemId.get(item.itemId);
    if (existing) {
      existing.quantity += num(item.quantity, 1);
      continue;
    }
    byItemId.set(item.itemId, Object.assign({}, item, { quantity: num(item.quantity, 1) }));
  }
  return Array.from(byItemId.values()).sort(function (left, right) {
    const leftOwned = num(left.quantity, 0) > 0 ? 0 : 1;
    const rightOwned = num(right.quantity, 0) > 0 ? 0 : 1;
    return leftOwned - rightOwned || String(left.displayName || left.itemId).localeCompare(String(right.displayName || right.itemId));
  });
}

function node03InventoryEntries(snapshot, limit) {
  return node03OwnedItemEntries(snapshot).slice(0, Math.max(1, limit || 16));
}

function node03ModuleOverride(module) {
  return gameHudModuleOverride(hudModuleIdentity(module)) || {};
}

function node03SanitizeTrackedRefs(refs) {
  const seen = new Set();
  const next = [];
  for (const ref of Array.isArray(refs) ? refs : []) {
    const id = String(ref?.ref || ref || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  return next;
}

function node03TrackedRefs(module, snapshot) {
  const override = node03ModuleOverride(module);
  if (Object.prototype.hasOwnProperty.call(override, "trackedRefs")) {
    return node03SanitizeTrackedRefs(override.trackedRefs);
  }
  const refs = [];
  if (Array.isArray(module.trackedRefs)) {
    for (const ref of module.trackedRefs) {
      const id = String(ref?.ref || ref || "").trim();
      if (id) refs.push(id);
    }
  }
  for (const currencyId of Array.isArray(module.currencyRefs) ? module.currencyRefs : []) {
    if (currencyId && !refs.includes(currencyId)) refs.push(currencyId);
  }
  for (const itemId of Array.isArray(module.itemRefs) ? module.itemRefs : []) {
    if (itemId && !refs.includes(itemId)) refs.push(itemId);
  }
  if (refs.length) return refs;
  refs.push("currency.gold");
  const owned = node03OwnedItemEntries(snapshot);
  for (const item of owned) {
    if (refs.length >= Math.max(2, num(module.maxEntries, 5))) break;
    if (item.itemId && !refs.includes(item.itemId)) refs.push(item.itemId);
  }
  return refs;
}

function node03TrackableEntries(module, snapshot) {
  const currentRefs = node03TrackedRefs(module, snapshot);
  const currentSet = new Set(currentRefs);
  const entries = [];
  const byId = new Map();
  function add(entry) {
    const id = String(entry?.id || "").trim();
    if (!id || byId.has(id)) return;
    const normalized = Object.assign({}, entry, { id });
    byId.set(id, normalized);
    entries.push(normalized);
  }
  for (const currency of node03CurrencyEntries(snapshot)) {
    if (num(currency.quantity, 0) > 0 || currentSet.has(currency.currencyId)) {
      add({
        kind: "currency",
        id: currency.currencyId,
        displayName: currency.displayName || currency.currencyId,
        quantity: num(currency.quantity, 0),
        checked: currentSet.has(currency.currencyId)
      });
    }
  }
  for (const item of node03OwnedItemEntries(snapshot)) {
    add({
      kind: "item",
      id: item.itemId,
      displayName: item.displayName || item.itemId,
      quantity: num(item.quantity, 0),
      checked: currentSet.has(item.itemId)
    });
  }
  const catalogCurrencies = new Map((Array.isArray(snapshot?.catalog?.currencies) ? snapshot.catalog.currencies : []).map(function (currency) {
    return [currency.currencyId, currency];
  }));
  const catalogItems = new Map((Array.isArray(snapshot?.catalog?.items) ? snapshot.catalog.items : []).map(function (item) {
    return [item.itemId, item];
  }));
  for (const ref of currentRefs) {
    if (byId.has(ref)) continue;
    if (String(ref).startsWith("currency.")) {
      const currency = catalogCurrencies.get(ref) || {};
      add({ kind: "currency", id: ref, displayName: currency.displayName || ref, quantity: 0, checked: true });
    } else {
      const item = catalogItems.get(ref) || {};
      add({ kind: "item", id: ref, displayName: item.displayName || ref, quantity: 0, checked: true });
    }
  }
  return entries.sort(function (left, right) {
    if (left.checked !== right.checked) return left.checked ? -1 : 1;
    if (left.kind !== right.kind) return left.kind === "currency" ? -1 : 1;
    return String(left.displayName || left.id).localeCompare(String(right.displayName || right.id));
  });
}

function node03TrackedEntries(module, snapshot) {
  const refs = node03TrackedRefs(module, snapshot);
  const override = node03ModuleOverride(module);
  const limit = Object.prototype.hasOwnProperty.call(override, "trackedRefs")
    ? Math.max(0, refs.length)
    : Math.max(1, num(module.maxEntries, 5));
  const currencies = new Map(node03CurrencyEntries(snapshot).map(function (currency) {
    return [currency.currencyId, currency];
  }));
  const catalogCurrencies = new Map((Array.isArray(snapshot?.catalog?.currencies) ? snapshot.catalog.currencies : []).map(function (currency) {
    return [currency.currencyId, currency];
  }));
  const ownedItems = new Map(node03OwnedItemEntries(snapshot).map(function (item) {
    return [item.itemId, item];
  }));
  const catalogItems = new Map((Array.isArray(snapshot?.catalog?.items) ? snapshot.catalog.items : []).map(function (item) {
    return [item.itemId, item];
  }));
  return refs.map(function (ref) {
    if (String(ref).startsWith("currency.")) {
      const currency = currencies.get(ref) || catalogCurrencies.get(ref) || {};
      return {
        kind: "currency",
        id: ref,
        displayName: currency.displayName || (ref === "currency.gold" ? "Gold" : ref),
        quantity: num(currency.quantity || currency.amountMinor, 0)
      };
    }
    const item = ownedItems.get(ref) || catalogItems.get(ref) || {};
    return {
      kind: "item",
      id: ref,
      displayName: item.displayName || ref,
      quantity: num(item.quantity, 0)
    };
  }).slice(0, limit);
}

function renderNode03Wallet(module, snapshot) {
  const card = node03ModuleCard(module, "node03Module--tracked");
  const title = document.createElement("div");
  title.className = "node03Title";
  title.textContent = module.title || "Tracked";
  card.appendChild(title);
  const list = document.createElement("div");
  list.className = "node03TrackedList";
  const entries = node03TrackedEntries(module, snapshot);
  for (const entry of entries) {
    const row = document.createElement("div");
    row.className = "node03TrackedItem";
    row.dataset.trackedKind = entry.kind;
    const label = document.createElement("span");
    label.textContent = entry.displayName || entry.id;
    const value = document.createElement("strong");
    value.textContent = node03FormatNumber(entry.quantity || 0);
    row.append(label, value);
    list.appendChild(row);
  }
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "node03Empty";
    empty.textContent = "No tracked items";
    card.appendChild(empty);
  } else {
    card.appendChild(list);
  }
  if (state.hudLayout.editMode === true) {
    card.appendChild(renderNode03TrackedEditor(module, snapshot));
  }
  return card;
}

function renderNode03TrackedEditor(module, snapshot) {
  const editor = document.createElement("div");
  editor.className = "node03TrackedEditor";
  const head = document.createElement("div");
  head.className = "node03TrackedEditorHead";
  head.textContent = "Track list";
  editor.appendChild(head);
  const entries = node03TrackableEntries(module, snapshot);
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "node03Empty";
    empty.textContent = "Inventory is empty";
    editor.appendChild(empty);
    return editor;
  }
  const list = document.createElement("div");
  list.className = "node03TrackedEditorList";
  for (const entry of entries) {
    const label = document.createElement("label");
    label.className = "node03TrackedOption";
    label.dataset.trackedKind = entry.kind;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = entry.checked === true;
    input.dataset.node03TrackedToggle = "1";
    input.dataset.node03TrackedModuleId = hudModuleIdentity(module);
    input.dataset.node03TrackedRef = entry.id;
    const name = document.createElement("span");
    name.textContent = entry.displayName || entry.id;
    const qty = document.createElement("strong");
    qty.textContent = node03FormatNumber(entry.quantity || 0);
    label.append(input, name, qty);
    list.appendChild(label);
  }
  editor.appendChild(list);
  return editor;
}

function node03ModuleByModuleId(moduleId) {
  const id = String(moduleId || "").trim();
  if (!id) return null;
  return node03Modules().find(function (module) {
    return hudModuleIdentity(module) === id;
  }) || null;
}

function setNode03TrackedRefSelection(moduleId, ref, checked) {
  const id = String(moduleId || "").trim();
  const trackedRef = String(ref || "").trim();
  if (!id || !trackedRef) return;
  const module = node03ModuleByModuleId(id) || { moduleId: id, nodeType: "wallet_hud" };
  const current = new Set(node03TrackedRefs(module, state.node03.snapshot || {}));
  if (checked === true) current.add(trackedRef);
  else current.delete(trackedRef);
  setGameHudModuleOverride(id, { trackedRefs: Array.from(current) });
  renderNode03Hud();
}

function renderNode03Inventory(module, snapshot) {
  const card = node03ModuleCard(module, "node03Module--inventory");
  const title = document.createElement("div");
  title.className = "node03Title";
  title.textContent = "Inventory";
  card.appendChild(title);
  const items = node03InventoryEntries(snapshot, num(module.maxItems, 18));
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "node03Empty";
    empty.textContent = "Empty";
    card.appendChild(empty);
    return card;
  }
  const list = document.createElement("div");
  list.className = module.layout === "list" ? "node03InventoryList" : "node03InventoryGrid";
  list.style.setProperty("--node03-columns", String(Math.max(1, Math.min(12, num(module.columns, 6)))));
  for (const item of items) {
    const cell = document.createElement("div");
    cell.className = "node03Item";
    cell.title = item.displayName || item.itemId;
    const name = document.createElement("span");
    name.textContent = item.displayName || item.itemId;
    const qty = document.createElement("strong");
    qty.textContent = item.quantity > 0 ? "x" + item.quantity : "0";
    cell.append(name, qty);
    // Terugbouw zonder nodes: wapens en kleding kun je hier aandoen.
    if (item.equipSlot) {
      const equip = document.createElement("button");
      equip.type = "button";
      equip.className = "node03AdjustButton";
      equip.dataset.node03Action = "equip";
      if (item.instanceId) equip.dataset.node03ItemInstanceId = item.instanceId;
      else equip.dataset.node03ItemId = item.itemId;
      equip.textContent = "Uitrusten";
      equip.title = "Doe " + (item.displayName || item.itemId) + " aan";
      equip.disabled = state.node03.actionInFlight;
      cell.appendChild(equip);
    }
    list.appendChild(cell);
  }
  card.appendChild(list);
  return card;
}

function renderNode03Equipment(module, snapshot) {
  const card = node03ModuleCard(module, "node03Module--equipment");
  const title = document.createElement("div");
  title.className = "node03Title";
  title.textContent = "Equipment";
  card.appendChild(title);
  const rows = Array.isArray(snapshot?.equipment) ? snapshot.equipment : [];
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "node03Empty";
    empty.textContent = "No equipment";
    card.appendChild(empty);
    return card;
  }
  for (const item of rows) {
    const row = document.createElement("div");
    row.className = "node03Line";
    const slot = document.createElement("span");
    slot.textContent = item.slotName || item.slotId;
    const value = document.createElement("strong");
    value.textContent = item.displayName || item.itemId;
    row.append(slot, value);
    card.appendChild(row);
  }
  return card;
}

function node03TargetById(targetId) {
  const id = String(targetId || "").trim();
  if (!id) return null;
  const targets = Array.isArray(state.node03.snapshot?.interactionTargets) ? state.node03.snapshot.interactionTargets : [];
  return targets.find(function (target) { return String(target?.instanceId || "") === id; })
    || node03RuntimeTargetsForScene().find(function (target) { return String(target?.instanceId || "") === id; })
    || actorPresentation.targetById(id)
    || null;
}

function node03ClientDistance(target) {
  const position = currentLocalPlayerPosition();
  if (!target || !position) return null;
  if (!Number.isFinite(Number(target.x)) || !Number.isFinite(Number(target.z))) return null;
  return Math.hypot(num(position.x, 0) - num(target.x, 0), num(position.z, 0) - num(target.z, 0));
}

function node03TargetWithClientRange(target) {
  if (!target) return null;
  const distance = node03ClientDistance(target);
  if (distance === null) return target;
  const range = Math.max(0, num(target.range, 0));
  const radius = Math.max(0, num(target.radius, 0));
  // Kevin 21-12: de server meet bij een vijand van botsrand tot botsrand (jouw breedte telt mee, 0,5 m). Zonder dat dacht
  // de game "te ver" terwijl de vijand je al raakte, en sloeg je niet terug.
  const own = target.actorTarget === true && target.entityKind === "enemy" ? 0.5 : 0;
  return Object.assign({}, target, {
    distance: round(distance),
    inRange: distance <= range + radius + own
  });
}

function node03DecoratedInteractionTargets() {
  const targets = Array.isArray(state.node03.snapshot?.interactionTargets) ? state.node03.snapshot.interactionTargets : [];
  return targets.filter(function (target) {
    return target && target.available !== false;
  }).map(function (target) {
    const decorated = node03TargetWithClientRange(target);
    return Object.assign({}, decorated, {
      selected: String(decorated?.instanceId || "") === String(state.node03.selectedTargetId || "")
    });
  });
}

function node03RuntimeTargetsForScene() {
  const snapshot = state.node03.snapshot || {};
  const entities = Array.isArray(snapshot.entities?.all) ? snapshot.entities.all : [];
  const interactionTargets = Array.isArray(snapshot.interactionTargets) ? snapshot.interactionTargets : [];
  const byId = new Map();
  for (const entity of entities) {
    if (!entity || !entity.instanceId) continue;
    const action = entity?.interaction?.action || (entity.entityKind === "enemy" ? "attack" : entity.entityKind === "resource" ? "gather" : "pickup");
    byId.set(entity.instanceId, Object.assign({}, entity, {
      action,
      prompt: entity?.interaction?.prompt || action,
      range: num(entity?.interaction?.range, 3),
      available: entity.entityKind === "enemy"
        ? entity.alive !== false && entity.status !== "dead"
        : entity.available !== false && !["depleted", "claimed"].includes(entity.status)
    }));
  }
  for (const target of interactionTargets) {
    if (!target || !target.instanceId) continue;
    byId.set(target.instanceId, Object.assign({}, byId.get(target.instanceId) || {}, target));
  }
  // Keep unavailable targets in the scene sync. The world runtime hides their
  // runtime root and, for authored entities, keeps the linked world mesh
  // suppressed until the target actually respawns. Dropping them here removed
  // that suppression and made defeated enemies and claimed pickups reappear as
  // a non-interactive mesh.
  const selectedId = String(state.node03.selectedTargetId || "");
  return Array.from(byId.values()).filter(Boolean).map(function (target) {
    // target is hierboven al een eigen kopie, dus niet nog een keer kopiëren.
    const decorated = node03TargetWithClientRange(target);
    decorated.selected = String(decorated.instanceId || "") === selectedId;
    return decorated;
  });
}

function syncNode03RuntimeTargets() {
  syncRuntimeTargets();
}

function refreshNode03ClientRanges(now = performance.now(), options = {}) {
  if (!state.node03.snapshot) return;
  if (now - num(state.node03.lastRangeRenderAt, 0) < 200) return;
  state.node03.lastRangeRenderAt = now;
  if (options.deferRuntimeSync !== true) syncNode03RuntimeTargets();
  if (node03Modules().length) updateNode03RangeDom();
  maybeRunPendingNode03TargetAction("range");
  return true;
}

function node03TargetMetaText(target, module = {}) {
  const parts = [target.status || target.entityKind];
  if (module.showDistance !== false && target.distance !== null) parts.push(node03FormatNumber(target.distance) + "m");
  if (module.showHealth !== false && target.healthMax) parts.push(node03FormatNumber(target.healthCurrent) + "/" + node03FormatNumber(target.healthMax));
  if (!target.inRange) parts.push("out of range");
  return parts.join(" · ");
}

function updateNode03RangeDom() {
  const elements = state.hudLayout.elements;
  if (!elements || !state.node03.snapshot) return;
  const targets = node03DecoratedInteractionTargets();
  const byId = new Map(targets.map(function (target) { return [String(target.instanceId || ""), target]; }));
  for (const row of Array.from(elements.root.querySelectorAll("[data-node03-target-row]"))) {
    const target = byId.get(String(row.dataset.node03TargetRow || ""));
    if (!target) continue;
    row.classList.toggle("node03Target--selected", target.selected === true);
    row.classList.toggle("node03Target--outOfRange", target.inRange === false);
    const meta = row.querySelector("[data-node03-target-meta]");
    if (meta) meta.textContent = node03TargetMetaText(target, { showDistance: row.dataset.node03ShowDistance !== "0", showHealth: row.dataset.node03ShowHealth !== "0" });
    const button = row.querySelector("[data-node03-action]");
    if (button) {
      button.dataset.node03Action = target.action;
      button.dataset.node03TargetId = target.instanceId;
      button.textContent = target.inRange === false ? "Move" : (target.prompt || target.action);
      button.disabled = state.node03.actionInFlight || !target.available;
    }
  }
}

function selectNode03Target(targetId) {
  state.node03.selectedTargetId = String(targetId || "").trim();
  syncNode03RuntimeTargets();
}

function setNode03PendingTargetAction(action, target, attemptsOverride = null) {
  const normalizedAction = String(action || "").replace(/^node03:/, "").toLowerCase();
  const targetId = String(target?.instanceId || target?.targetId || target || "").trim();
  if (!normalizedAction || !targetId || normalizedAction.startsWith("debug_")) return;
  const current = state.node03.pendingTargetAction || null;
  const attempts = attemptsOverride !== null && attemptsOverride !== undefined
    ? Math.max(0, Number(attemptsOverride || 0) || 0)
    : current && current.action === normalizedAction && current.targetId === targetId
    ? Math.max(0, Number(current.attempts || 0) || 0)
    : 0;
  state.node03.pendingTargetAction = {
    action: normalizedAction,
    targetId: targetId,
    createdAt: performance.now(),
    attempts
  };
}

function clearNode03PendingTargetAction(targetId = null) {
  if (!state.node03.pendingTargetAction) return;
  const id = String(targetId || "").trim();
  if (id && id !== String(state.node03.pendingTargetAction.targetId || "")) return;
  state.node03.pendingTargetAction = null;
}

function maybeRunPendingNode03TargetAction(reason = "range") {
  const pending = state.node03.pendingTargetAction;
  if (!pending || state.node03.actionInFlight || isNode03Defeated()) return false;
  const node04Action = pending.action.startsWith("node04:");
  const rawTarget = node03TargetById(pending.targetId)
    || (node04Action ? node04TargetById(pending.targetId) : null);
  const target = node04Action
    ? node04TargetWithClientRange(rawTarget)
    : node03TargetWithClientRange(rawTarget);
  if (!target || target.available === false) {
    clearNode03PendingTargetAction(pending.targetId);
    return false;
  }
  if (isWalkingToTarget(target)) pending.createdAt = performance.now();
  if (performance.now() - Number(pending.createdAt || 0) > NODE03_PENDING_TARGET_ACTION_TTL_MS) {
    clearNode03PendingTargetAction();
    return false;
  }
  if (target.inRange === false) return false;
  if (hasMovementInput() && Number.isFinite(Number(target.distance))) {
    const reach = Math.max(0, num(target.range, 0)) + (node04Action ? 0 : Math.max(0, num(target.radius, 0)));
    const margin = Math.min(PENDING_ACTION_RANGE_MARGIN, reach * 0.5);
    if (num(target.distance, 0) > reach - margin) return false;
  }
  const attempt = Math.max(0, Number(pending.attempts || 0) || 0) + 1;
  clearNode03PendingTargetAction(pending.targetId);
  const wasMoving = hasMovementInput();
  suspendPointerMovementForInteraction();
  state.node03.keyboardPausedForAction = true;
  state.node03.keyboardPausedAt = performance.now();
  if (wasMoving) {
    // Binnen bereik op het scherm betekent nog niet binnen bereik op de server (die loopt iets achter).
    // Stuur daarom de huidige plek als laatste doel; de stop volgt pas als vangnet.
    clearMovementInput("node03-target-action", { finalPointerTarget: localStopPointForServer(), preserveKeyboard: true });
  }
  window.setTimeout(async function () {
    try {
      await runNode03Action(pending.action, pending.targetId, {
        skipMoveToTarget: true,
        pendingTargetAction: true,
        pendingAttempt: attempt
      });
    } finally {
      state.node03.keyboardPausedForAction = false;
      if (hasKeyboardMovementInput() && isMmoGameplayReady() && !isNode03Defeated()) {
        noteLocalControlStart(false, "keyboard-resume");
        sendInputState({ force: true });
      }
    }
  }, NODE03_PENDING_TARGET_ACTION_DELAY_MS);
  return true;
}

function renderNode03Interactions(module, snapshot) {
  const card = node03ModuleCard(module, "node03Module--interactions");
  const head = document.createElement("div");
  head.className = "node03TitleRow";
  const title = document.createElement("div");
  title.className = "node03Title";
  title.textContent = module.title || "Targets";
  head.appendChild(title);
  if (module.allowDemoReset === true && debugActionsAllowed()) {
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "node03MiniButton";
    reset.dataset.node03Action = "reset_demo";
    reset.textContent = "Reset";
    reset.disabled = state.node03.actionInFlight;
    head.appendChild(reset);
  }
  card.appendChild(head);
  const targets = node03DecoratedInteractionTargets();
  if (!targets.length) {
    const empty = document.createElement("p");
    empty.className = "node03Empty";
    empty.textContent = "No targets";
    card.appendChild(empty);
  }
  for (const target of targets) {
    const row = document.createElement("div");
    row.className = "node03Target";
    row.dataset.node03TargetRow = target.instanceId || "";
    row.dataset.node03ShowDistance = module.showDistance === false ? "0" : "1";
    row.dataset.node03ShowHealth = module.showHealth === false ? "0" : "1";
    if (target.selected === true) row.classList.add("node03Target--selected");
    if (target.inRange === false) row.classList.add("node03Target--outOfRange");
    const body = document.createElement("div");
    body.className = "node03TargetBody";
    const name = document.createElement("strong");
    name.textContent = target.displayName || target.instanceId;
    const meta = document.createElement("span");
    meta.dataset.node03TargetMeta = "1";
    meta.textContent = node03TargetMetaText(target, module);
    body.append(name, meta);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "node03ActionButton";
    button.dataset.node03Action = target.action;
    button.dataset.node03TargetId = target.instanceId;
    button.textContent = target.inRange === false ? "Move" : (target.prompt || target.action);
    button.disabled = state.node03.actionInFlight || !target.available;
    row.append(body, button);
    card.appendChild(row);
  }
  return card;
}

function renderNode03Death(module, snapshot) {
  // Death/respawn UI is routed through dialogue_hud so it uses the same HUD placement.
  return null;
}

function renderNode03Module(module, snapshot) {
  if (module.nodeType === "hud_bar") return renderNode03Bar(module, snapshot);
  if (module.nodeType === "xp_hud") return renderNode03Xp(module, snapshot);
  if (module.nodeType === "wallet_hud") return renderNode03Wallet(module, snapshot);
  if (module.nodeType === "inventory_hud") return renderNode03Inventory(module, snapshot);
  if (module.nodeType === "equipment_hud") return renderNode03Equipment(module, snapshot);
  // Fase 5: de actiebalk (vak 1, 2 en 3) tekent de nieuwe HUD (gk-hud.js); de oude node-hotbar is weg.
  if (module.nodeType === "interaction_hud") return renderNode03Interactions(module, snapshot);
  if (module.nodeType === "death_respawn_hud") return renderNode03Death(module, snapshot);
  return null;
}

const DEBUG_ACTIONS_DISABLED_HINT = "Alleen voor een admin-account, met DEV_GAME_ACTIONS=1 op de server.";

function debugActionsAllowed() {
  return state.node03.snapshot?.debugActionsAllowed === true;
}

// Debugknoppen alleen bruikbaar als de server ze toestaat (Fase 01); anders uitgeschakeld met uitleg
// in plaats van een foutmelding na het klikken.
function syncDebugActionButtons() {
  const allowed = debugActionsAllowed();
  for (const id of ["cleanInventoryButton", "resetLevelButton"]) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.disabled = !allowed;
    button.title = allowed ? "" : DEBUG_ACTIONS_DISABLED_HINT;
  }
}

// Uitrusting U1b (25-11): wat je aan hebt (de server-snapshot beslist) hangt aan je eigen character: wapenhand =
// rechterhand, andere hand = linkerhand, zoals afgesteld met 🧍 Passen in de editor. De runtime laadt alleen iets
// opnieuw als de lijst echt verandert.
function syncOwnGear() {
  if (!state.runtime || typeof state.runtime.setPlayerGear !== "function") return;
  const rows = Array.isArray(state.node03.snapshot?.equipment) ? state.node03.snapshot.equipment : [];
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const look = state.gameWorld?.player?.modelAssetId || "";
  const classId = state.player?.selectedCharacterId || null;
  const lookPoints = (classId && project?.catalogs?.playableCharacters?.[classId]?.attachPoints?.[look]) || null;
  // U2b: gezicht, kapsel, baard, huidkleur en lengte (Character maken) eerst; een helm kan het kapsel verbergen.
  // Kostuum K1b: knop Hoofddeksel tonen (C) uit = merkje erbij (geen helm, muts of kap), net als bij andere spelers.
  const ids = rows.map((row) => row?.itemId).filter(Boolean);
  if (state.node03.snapshot?.headwearHidden === true) ids.push(HEADWEAR_OFF);
  // M2: de versie van elk kledingstuk voor je eigen lijf (Man of Vrouw).
  const items = gearFromItems(ids, project?.catalogs?.items || {}, lookPoints, look || null);
  state.runtime.setPlayerGear(withLookGear(lookGear(state.player?.look || null), items));
}

// Uitrusting U1c (25-11): wat een andere speler (of bot) draagt, zoals de server het stuurt. Alleen opnieuw
// uitrekenen als zijn lijst, uiterlijk of klasse verandert; de runtime hangt het aan zijn character.
function syncRemoteGear(entry) {
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const ids = Array.isArray(entry.gearIds) ? entry.gearIds : [];
  const key = ids.join(",") + "|" + (entry.modelAssetId || "") + "|" + (entry.selectedCharacterId || "") + "|" + lookKey(entry.look);
  if (entry.gear && entry.gearKey === key && entry.gearProject === project) return;
  const base = state.gameWorld?.player?.defaultModelAssetId !== undefined ? state.gameWorld.player.defaultModelAssetId : state.gameWorld?.player?.modelAssetId;
  const look = entry.modelAssetId || base || "";
  const lookPoints = (entry.selectedCharacterId && project?.catalogs?.playableCharacters?.[entry.selectedCharacterId]?.attachPoints?.[look]) || null;
  const list = withLookGear(lookGear(entry.look || null), ids.length ? gearFromItems(ids, project?.catalogs?.items || {}, lookPoints, look || null) : []);
  entry.gearKey = key;
  entry.gearProject = project;
  entry.gear = { entries: list, sig: JSON.stringify(list) };
}

function renderNode03Hud() {
  const modules = node03Modules();
  const snapshot = state.node03.snapshot;
  syncOwnGear();
  refreshGameDefeatState();
  syncDebugActionButtons();
  // Stap 4: de nieuwe HUD tekent alles; de oude losse panelen komen niet meer.
  if (gkHud) {
    gkHud.render();
    return;
  }
  if (!modules.length || !snapshot) {
    removeNode03Hud();
    return;
  }
  // Signature includes the live snapshot, not just the static module config, so a
  // poll that returns unchanged data is a true no-op. Without this, every poll
  // destroyed and recreated every panel regardless of whether anything changed -
  // shared docks (several node types stacked together) would visibly flash/reflow
  // on that cadence even when nothing to show actually differed.
  const signature = node03ModuleSignature(modules) + "|" + JSON.stringify(snapshot) + "|" + JSON.stringify({
    actionInFlight: state.node03.actionInFlight,
    selectedTargetId: state.node03.selectedTargetId,
    lastError: state.node03.lastError,
    lastActionMessage: state.node03.lastActionMessage
  });
  if (state.node03.elements && state.node03.signature === signature) return;
  if (state.node03.elements && isGameHudLayoutInteractionActive()) {
    deferGameHudPanelRender();
    return;
  }
  state.node03.elements = ensureGameHudRuntimeRoot();
  state.node03.signature = signature;
  beginGameHudFamilyRender("node03");
  for (const module of modules) {
    const node = renderNode03Module(module, snapshot);
    if (!node) continue;
    appendGameHudPanel("node03", module, node, defaultNode03Anchor(module.nodeType));
  }
  endGameHudFamilyRender("node03");
}

// Een medespeler veranderde een gedeeld object: ververs de targets direct (licht gebundeld).
function scheduleNode03ImmediateRefresh() {
  if (state.node03.immediateRefreshTimerId) return;
  state.node03.immediateRefreshTimerId = window.setTimeout(function () {
    state.node03.immediateRefreshTimerId = 0;
    if (state.node03.loadInFlight) {
      state.node03.reloadQueued = true;
      return;
    }
    loadNode03State({ silent: true, force: true });
  }, 60);
}

function scheduleNode03Poll() {
  if (state.node03.pollTimerId) return;
  state.node03.pollTimerId = window.setTimeout(async function () {
    state.node03.pollTimerId = 0;
    await loadNode03State({ silent: true });
    if (shouldLoadNode03State()) scheduleNode03Poll();
  }, 2500);
}

function node03SnapshotMatchesCurrentZone(snapshot) {
  if (!snapshot) return false;
  const expectedZoneId = String(state.position?.zoneId || activeGameWorldZoneId() || "").trim();
  const snapshotZoneId = String(snapshot.zoneId || "").trim();
  return !expectedZoneId || !snapshotZoneId || snapshotZoneId === expectedZoneId;
}

function clearNode03SnapshotForZoneChange(nextZoneId) {
  const currentSnapshotZoneId = String(state.node03.snapshot?.zoneId || "").trim();
  const destinationZoneId = String(nextZoneId || "").trim();
  if (!currentSnapshotZoneId || !destinationZoneId || currentSnapshotZoneId === destinationZoneId) return false;
  state.node03.snapshot = null;
  state.node03.selectedTargetId = "";
  state.node03.pendingTargetAction = null;
  state.node03.signature = "";
  state.node03.reloadQueued = state.node03.loadInFlight === true;
  syncRuntimeTargets();
  return true;
}

async function loadNode03State(options = {}) {
  if (!shouldLoadNode03State()) {
    removeNode03Hud();
    syncNode03RuntimeTargets();
    return false;
  }
  if (state.node03.loadInFlight) {
    if (options.force === true) state.node03.reloadQueued = true;
    return false;
  }
  state.node03.loadInFlight = true;
  try {
    const response = await gameFetch("/api/game/node03/state", { headers: { Accept: "application/json" } });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return false;
    }
    const data = await response.json().catch(function () { return null; });
    if (!response.ok || !data || data.ok !== true) {
      state.node03.lastError = data?.message || "Spelergegevens niet beschikbaar.";
      if (!options.silent) showHudError(state.node03.lastError);
      renderNode03Hud();
      return false;
    }
    if (!node03SnapshotMatchesCurrentZone(data)) {
      if (options.force !== true) state.node03.reloadQueued = true;
      return false;
    }
    state.node03.snapshot = data;
    state.node03.lastLoadedAt = performance.now();
    state.node03.lastError = "";
    if (state.minimapHud.elements) state.minimapHud.dirty = true;
    syncNode03RuntimeTargets();
    renderNode03Hud();
    renderNode04Hud();
    scheduleNode03Poll();
    return true;
  } catch (error) {
    state.node03.lastError = String(error?.message || error || "Spelergegevens laden mislukt.");
    if (!options.silent) showHudError(state.node03.lastError);
    renderNode03Hud();
    return false;
  } finally {
    state.node03.loadInFlight = false;
    if (state.node03.reloadQueued) {
      state.node03.reloadQueued = false;
      window.setTimeout(function () {
        loadNode03State({ silent: true, force: true });
      }, 0);
    }
  }
}

async function waitForServerPositionInRange(target, timeoutMs) {
  if (!target || !Number.isFinite(Number(target.x)) || !Number.isFinite(Number(target.z))) return false;
  const reach = Math.max(0, num(target.range, 0)) + Math.max(0, num(target.radius, 0));
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const position = state.authoritativePosition;
    if (position && Math.hypot(num(position.x, 0) - num(target.x, 0), num(position.z, 0) - num(target.z, 0)) <= reach) return true;
    await new Promise(function (resolve) { setTimeout(resolve, 100); });
  }
  return false;
}

async function runNode03Action(action, targetId, extra = {}) {
  const normalizedAction = String(action || "").replace(/^node03:/, "").toLowerCase();
  const isTravel = normalizedAction === "travel";
  const isUnstuck = normalizedAction === "unstuck";
  // Portals (8-11): reizen binnen dezelfde wereld; direct weg en op de nieuwe plek, zonder glijden.
  // Doorgangen (22-11): door_use is ook direct weg en op de nieuwe plek.
  const isPortalTravel = normalizedAction === "portal_travel" || normalizedAction === "portal_travel_mate" || normalizedAction === "door_use";
  const isRespawn = normalizedAction === "respawn" || normalizedAction === "reset_demo" || normalizedAction === "reset";
  const bypassDefeatState = isRespawn || normalizedAction.startsWith("debug_") || normalizedAction === "inventory_cleanup";
  if (isNode03Defeated() && !bypassDefeatState) {
    clearLocalMovementForDefeat({ force: true, sendStop: true });
    renderNode04Hud();
    return;
  }
  if (String(action || "").startsWith("node04:")) {
    await runNode04Action(action, targetId);
    return;
  }
  if (!action || state.node03.actionInFlight) return;
  // U3b: verdoofd = niets doen; zelf aanvallen stopt het blokken.
  if (normalizedAction === "attack" && extra.autoSwing !== true) {
    if (stunActive()) return;
    if (playerMoveState.blocking) setBlocking(false);
  }
  const currentTarget = node03TargetWithClientRange(node03TargetById(targetId));
  if (normalizedAction === "attack" && extra.autoSwing !== true && currentTarget?.available !== false && currentTarget?.action === "attack") {
    startAutoAttack(targetId);
    selectNode03Target(targetId);
    if (currentTarget.inRange === false) {
      // Kevin 30-11: alleen na je eigen klik (of toets 1) loop je één keer naar de vijand toe.
      state.node03.autoAttack.chase = true;
      updateAutoAttackFollow(performance.now());
      scheduleAutoAttack(120);
      return;
    }
  }
  if (currentTarget?.instanceId) {
    selectNode03Target(currentTarget.instanceId);
    if (extra.skipMoveToTarget !== true && currentTarget.available !== false && currentTarget.inRange === false && Number.isFinite(Number(currentTarget.x)) && Number.isFinite(Number(currentTarget.z))) {
      setNode03PendingTargetAction(normalizedAction || action, currentTarget);
      const started = startClickToMoveTarget(num(currentTarget.x, 0), num(currentTarget.z, 0), "node03-target", { arrivalRadius: targetArrivalRadius(currentTarget, true) });
      state.node03.lastActionMessage = started
        ? "Loop naar " + (currentTarget.displayName || "target") + "."
        : (currentTarget.displayName || "Target") + " is buiten range.";
      showGameHudDialogueNotice(state.node03.lastActionMessage, { title: "Melding" });
      renderNode03Hud();
      return;
    }
  }
  // Fase 5: zelf aanvallen (klik, toets 1) zet de auto-aanval op deze vijand.
  if (normalizedAction === "attack" && extra.autoSwing !== true && targetId) startAutoAttack(targetId);
  state.node03.actionInFlight = true;
  state.node03.lastError = "";
  if (isUnstuck || isPortalTravel) {
    clearLocalMovementForTeleport();
    if (state.session && isMmoGameplayReady()) sendInputState({ force: true, stop: true });
  }
  if (normalizedAction === "attack" && gkHud) gkHud.combat();
  renderNode03Hud();
  // De server beslist of je bij het portal bent; wacht tot de serverpositie (niet alleen je scherm) in bereik is.
  if (isTravel) await waitForServerPositionInRange(currentTarget, PORTAL_SERVER_RANGE_WAIT_MS);
  if (isTravel) beginPortalTravel(currentTarget);
  let gotSnapshot = false;
  try {
    const response = await gameFetch(isTravel ? "/api/game/travel/zone-link" : "/api/game/node03/action", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(isTravel ? {
        linkId: targetId || null
      } : {
        action: normalizedAction || action,
        targetId: targetId || null,
        itemId: extra.itemId || null,
        stackId: extra.stackId || null,
        items: Array.isArray(extra.items) ? extra.items : null,
        currencyId: extra.currencyId || null,
        amount: extra.amount === null || extra.amount === undefined ? null : Number(extra.amount),
        itemInstanceId: extra.itemInstanceId || null,
        slotId: extra.slotId || null,
        slot: extra.slot === null || extra.slot === undefined ? null : Number(extra.slot),
        abilityId: extra.abilityId || null,
        level: extra.level === null || extra.level === undefined ? null : Number(extra.level),
        xp: extra.xp === null || extra.xp === undefined ? null : Number(extra.xp),
        // Fase 8 herstel 2/3: buitvenster (welke soort pakken) en of auto-buit aan staat (de server onthoudt het).
        entryKey: extra.entryKey || null,
        // Fase 9: een beroep vergeten.
        professionId: extra.professionId || null,
        // Kostuum K1b: knop Hoofddeksel tonen (aan/uit).
        show: typeof extra.show === "boolean" ? extra.show : null,
        autoLoot: gkHud && typeof gkHud.autoLoot === "function" ? gkHud.autoLoot() === true : null,
        operationId: "node03:" + state.net.clientSessionId + ":" + Date.now() + ":" + Math.random().toString(36).slice(2, 8)
      })
    });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return;
    }
    const data = await response.json().catch(function () { return null; });
    gotSnapshot = Boolean(data?.snapshot);
    if (!response.ok || !data || data.ok !== true) {
      const serverMessage = data?.message || "Spelactie mislukt.";
      if (normalizedAction === "attack" && state.node03.autoAttack.targetId === String(targetId) && String(serverMessage).toLowerCase().includes("te ver weg")) {
        scheduleAutoAttack(120);
        return;
      }
      const pendingAttempt = Math.max(0, Number(extra.pendingAttempt || 0) || 0);
      if (
        extra.pendingTargetAction === true &&
        pendingAttempt < 3 &&
        currentTarget?.instanceId &&
        currentTarget.available !== false &&
        String(serverMessage).toLowerCase().includes("te ver weg")
      ) {
        setNode03PendingTargetAction(normalizedAction || action, currentTarget, pendingAttempt);
        window.setTimeout(function () {
          maybeRunPendingNode03TargetAction("retry");
        }, NODE03_PENDING_TARGET_ACTION_DELAY_MS);
        return;
      }
      state.node03.lastError = serverMessage;
      if (normalizedAction === "attack") stopAutoAttack();
      if (normalizedAction === "skill" && gkHud && typeof gkHud.skillFailed === "function") gkHud.skillFailed(Number(extra.slot));
      // Een doorslaande klap die net niet mag (even te ver, muur) is geen pop-up waard; de knop stopt met gloeien.
      if (extra.autoSwing === true) showGameHudDialogueNotice(serverMessage, { title: "Melding" });
      else showHudError(state.node03.lastError);
      return;
    }
    if (currentTarget?.instanceId) clearNode03PendingTargetAction(currentTarget.instanceId);
    state.node03.lastActionMessage = data.message || (isTravel ? "Travel complete." : "");
    keepNewestActionMessage("node03");
    // Fase 5: een gewone doorslaande klap toont alleen het getal boven de vijand; verslagen, schild en vaardigheden wel als melding.
    const quietSwing = extra.autoSwing === true && data.stop !== true && !/schild/i.test(String(data.message || ""));
    if (state.node03.lastActionMessage && !quietSwing && !(normalizedAction === "attack" && data.performed !== true && data.cooldownMs)) {
      showGameHudDialogueNotice(state.node03.lastActionMessage, { title: "Melding" });
    }
    if (normalizedAction === "attack") {
      // Kevin 10-11: knop 1 laat zijn wachttijd zien.
      if (data.performed === true && gkHud && typeof gkHud.autoSwung === "function") gkHud.autoSwung(num(data.cooldownMs, 1500));
      if (data.stop === true) stopAutoAttack();
      else scheduleAutoAttack(num(data.cooldownMs, 0) || num(state.node03.snapshot?.skills?.auto?.cooldownMs, 1500));
    }
    if (normalizedAction === "skill" && data.performed === true && data.action !== "heal" && data.targetId && String(data.targetId).startsWith("actor:")) {
      // Een vaardigheid op een vijand zet ook de auto-aanval op hem (zoals in andere MMO's).
      if (!state.node03.autoAttack.targetId && !data.stop) { startAutoAttack(String(data.targetId)); scheduleAutoAttack(num(state.node03.snapshot?.skills?.auto?.cooldownMs, 1500)); }
    }
    if (normalizedAction === "skill" && data.performed === true && data.action === "heal" && state.runtime?.playActionAnimation) {
      state.runtime.playActionAnimation("self", "cast", { priority: 2 });
    }
    if (normalizedAction === "skill" && data.performed !== true && num(data.cooldownMs, 0) > 0 && gkHud && typeof gkHud.skillFailed === "function") gkHud.skillFailed(Number(extra.slot));
    if (isTravel) {
      applyInstantTravelResponse(data);
      await loadSessionState({
        forceWorld: false,
        showLoading: false,
        keepPrediction: false,
        silent: true,
        reason: "zone-link"
      });
      return;
    }
    if (data.snapshot) {
      state.node03.snapshot = data.snapshot;
      syncNode03RuntimeTargets();
    }
    if ((isPortalTravel || isUnstuck) && data.position && state.runtime && typeof state.runtime.beginProgressiveStreaming === "function") state.runtime.beginProgressiveStreaming();
    if ((isRespawn || isUnstuck || isPortalTravel) && data.position) applyInstantRespawnResponse(data);
    else if (data.position) applyFallbackPosition({ ok: true, position: data.position });
    renderNode03Hud();
    renderNode04Hud();
    // Geef de bevestigde stand ook terug aan de knop die de actie startte. Maker-gereedschap
    // kan zo het echte nieuwe level gebruiken in plaats van op een latere HUD-refresh te gokken.
    return data;
  } catch (error) {
    state.node03.lastError = String(error?.message || error || "Spelactie mislukt.");
    showHudError(state.node03.lastError);
  } finally {
    if (isTravel && state.portalTravel.active) finishPortalTravel();
    state.node03.actionInFlight = false;
    // Fase 5: aanvallen en vaardigheden geven de nieuwe stand al mee; geen extra verzoek per klap.
    if (!(gotSnapshot && NODE03_SNAPSHOT_ACTIONS.has(normalizedAction))) await loadNode03State({ silent: true });
    runQueuedSkill();
  }
}

// ---- Fase 5: auto-aanval (vak 1) en vaardigheden (vak 2 en 3) ----
// De client vraagt alleen; de server controleert bereik, muur, wachttijd en schade (zie node03 attack/skill).
const NODE03_SNAPSHOT_ACTIONS = new Set(["attack", "skill", "loadout_set", "maker_level", "maker_xp"]);

// Kevin 10-11: terugslaan op wie jou aanvalt, als je nog geen doel hebt.
// De aanvalsmelding komt van de server; clientposities lopen tijdens bewegen iets vooruit/achter.
// Daarom beslist alleen de server of de tegenaanval werkelijk binnen bereik is.
function retaliateAgainst(actorId, retry = false) {
  if (!actorId || !actorId.startsWith("actor:") || isNode03Defeated()) return;
  // Kevin 21-12: een oud doel telt niet meer als het al verslagen is (bijv. dezelfde vijand die net weer opstond: die
  // heeft een nieuw nummer). Anders bleef je auto-aanval op de dode vijand staan en sloeg je niet terug.
  if (state.node03.autoAttack.targetId && autoAttackTarget()) return;
  const target = node03TargetWithClientRange(actorPresentation.targetById(actorId) || node03TargetById(actorId));
  // Net opgestaan en nog niet bekend in de game: even later nog een keer.
  if (!target && !retry) { window.setTimeout(() => retaliateAgainst(actorId, true), 300); return; }
  if (!target || target.available === false || target.action !== "attack") return;
  if (!state.node03.selectedTargetId) selectNode03Target(actorId);
  startAutoAttack(actorId);
  // Slaat hij van net te ver (langere arm of een schutter), stap dan naar hem toe; WASD gaat altijd voor.
  if (target.inRange === false) { state.node03.autoAttack.chase = true; updateAutoAttackFollow(performance.now()); }
  scheduleAutoAttack(0);
}

// Kevin 10-11: een aanval zonder doel in bereik laat toch de animatie zien (oefenen, of een groepje overvallen).
function playWhiff(style, abilityId = null) {
  if (!state.runtime || typeof state.runtime.playCombatFx !== "function") return false;
  // Kevin 30-11: ook zonder doel de ring, de animatie-namen en het moment van de klap van de vaardigheid (oefenen).
  const info = abilityId ? actorPresentation.ability(abilityId) : null;
  const clips = String(info?.animClips || "").split(",").map((name) => name.trim()).filter(Boolean);
  // Audio ronde 1: ook zonder doel de zwaai (bij start en bij de klap), geen raak.
  playAbilitySounds(abilityId, "self", null, { releaseMs: abilityReleaseMs(abilityId), hit: false });
  return state.runtime.playCombatFx({ from: "self", ahead: style === "slash" ? 2 : 7, style: style || "slash", tone: "damage",
    clips: clips.length ? clips : null, priority: 2, delayMs: abilityReleaseMs(abilityId), ringRadius: abilityRingRadius(abilityId) });
}

function autoAttackTarget() {
  const id = String(state.node03.autoAttack.targetId || "");
  if (!id) return null;
  // De vijand zelf (live) weet het best of hij nog leeft; de oude lijst kan een verslagen vijand nog even als levend tonen.
  if (id.startsWith("actor:")) {
    const live = actorPresentation.targetById(id);
    if (!live || live.available === false) return null;
  }
  const target = node03TargetWithClientRange(node03TargetById(id));
  return target && target.available !== false && target.action === "attack" ? target : null;
}

function startAutoAttack(targetId) {
  const auto = state.node03.autoAttack;
  if (auto.targetId === String(targetId)) return;
  stopAutoAttack();
  if (auto.timer) window.clearTimeout(auto.timer);
  auto.timer = 0;
  auto.targetId = String(targetId);
  auto.followAt = 0;
  auto.followSample = null;
  auto.targetMovingUntil = 0;
  auto.targetSpeed = 0;
  auto.matchingSpeed = false;
  auto.chase = false;
}

function stopAutoAttack(message) {
  const auto = state.node03.autoAttack;
  if (auto.timer) window.clearTimeout(auto.timer);
  auto.timer = 0;
  if (auto.following) clearMovementInput("attack-follow-stopped", { finalPointerTarget: localStopPointForServer() });
  auto.following = false;
  auto.pendingSkill = null;
  if (!auto.targetId) return;
  auto.targetId = "";
  if (message) showGameHudDialogueNotice(message, { title: "Melding" });
}

// ---------- U3b (Kevin 1-12): blokken, rollen en verdoofd ----------
// Pc: Q vasthouden = blokken, Spatie = rollen. Telefoon: de schild- en de rol-knop. De server beslist (player-moves.js);
// de game rekent alvast vooruit met dezelfde regels (combat_rules.moves) en speelt Block, Roll en Stunned af.
const playerMoveState = { blocking: false, rollUntil: 0, rollX: 0, rollZ: 0, rollSpeed: 0, rollReadyAt: 0, stunUntil: 0, rolling: false, stunned: false };
function moveRules() {
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const rules = project?.playerRules?.byType?.combat_rules?.[0]?.moves || {};
  return { blockSpeedPct: num(rules.blockSpeedPct, 50), rollDistanceM: num(rules.rollDistanceM, 3), rollMs: num(rules.rollMs, 400), rollCooldownMs: num(rules.rollCooldownMs, 3000) };
}
function rollActive(now = performance.now()) { return now < playerMoveState.rollUntil; }
function stunActive(now = performance.now()) { return now < playerMoveState.stunUntil; }
function sendPlayerMove(type, payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return false;
  try { state.ws.send(JSON.stringify({ type, payload })); return true; } catch { return false; }
}
function setBlocking(on) {
  const next = on === true && isMmoGameplayReady() && !isNode03Defeated() && !stunActive() && !rollActive();
  if (playerMoveState.blocking === next) return false;
  playerMoveState.blocking = next;
  sendPlayerMove("player:block", { on: next });
  if (next) state.runtime?.playActionAnimation?.("self", "block", { hold: true, priority: 2 });
  else state.runtime?.clearActionAnimation?.("self");
  if (gkHud) gkHud.render();
  return true;
}
// Rollen: de kant op die je loopt; sta je stil, dan naar voren (de kant waar je naar kijkt, Kevin 2-12).
function startRoll() {
  const now = performance.now();
  if (!isMmoGameplayReady() || isNode03Defeated() || stunActive(now) || rollActive(now)) return false;
  if (now < playerMoveState.rollReadyAt) return false;
  const rules = moveRules();
  let dir = hasMovementInput() ? currentMoveVector() : null;
  if (!dir || Math.hypot(dir.x, dir.z) < 0.01) {
    const facing = num(state.runtime?.getPlayerState?.()?.rotationY, 0) * Math.PI / 180;
    dir = { x: Math.sin(facing), z: Math.cos(facing) };
  }
  const length = Math.hypot(dir.x, dir.z) || 1;
  if (playerMoveState.blocking) setBlocking(false);
  playerMoveState.rollX = dir.x / length;
  playerMoveState.rollZ = dir.z / length;
  playerMoveState.rollSpeed = rules.rollDistanceM * 1000 / Math.max(150, rules.rollMs);
  playerMoveState.rollUntil = now + rules.rollMs;
  playerMoveState.rollReadyAt = now + rules.rollMs + rules.rollCooldownMs;
  playerMoveState.rolling = true;
  sendPlayerMove("player:roll", { dx: Math.round(playerMoveState.rollX * 1000) / 1000, dz: Math.round(playerMoveState.rollZ * 1000) / 1000 });
  state.runtime?.playActionAnimation?.("self", "roll", { priority: 3 });
  if (!state.lastFrameAt) state.lastFrameAt = now;
  noteLocalControlStart(false, "roll");
  sendInputState({ force: true });
  if (gkHud) gkHud.render();
  return true;
}
// Elke frame: rol of verdoving voorbij = weer gewoon lopen (of stilstaan).
function settlePlayerMoves(now) {
  if (playerMoveState.rolling && !rollActive(now)) {
    playerMoveState.rolling = false;
    playerMoveState.rollUntil = 0;
    if (hasMovementInput()) sendInputState({ force: true });
    else clearMovementInput("roll-end", { finalPointerTarget: localStopPointForServer() });
  }
  if (playerMoveState.stunned && !stunActive(now)) {
    playerMoveState.stunned = false;
    state.runtime?.clearActionAnimation?.("self");
  }
}
// Een vijand verdooft je: even niet lopen, aanvallen of blokken.
function applyOwnStun(ms) {
  const duration = Math.max(200, Math.min(10000, num(ms, 1500)));
  playerMoveState.stunUntil = Math.max(playerMoveState.stunUntil, performance.now() + duration);
  playerMoveState.stunned = true;
  if (playerMoveState.blocking) setBlocking(false);
  clearMovementInput("stunned", { finalPointerTarget: localStopPointForServer() });
  state.runtime?.playActionAnimation?.("self", "stunned", { hold: true, priority: 3 });
}
// Wat een andere speler doet (of de server terugmeldt): de animatie bij hem.
function handlePlayerMoveFx(message) {
  const mine = String(message.id) === String(state.player?.id || "");
  if (mine) return;
  const key = "player:" + message.id;
  if (message.k === "block") {
    if (message.on) state.runtime?.playActionAnimation?.(key, "block", { hold: true, priority: 2 });
    else state.runtime?.clearActionAnimation?.(key);
  } else if (message.k === "roll") {
    state.runtime?.playActionAnimation?.(key, "roll", { priority: 3 });
  }
}
function showRemoteStun(target, ms) {
  const key = "player:" + target;
  state.runtime?.playActionAnimation?.(key, "stunned", { hold: true, priority: 3 });
  window.setTimeout(() => state.runtime?.clearActionAnimation?.(key), Math.max(200, Math.min(10000, num(ms, 1500))));
}

// Volg de actuele actorpositie; beperk routeberekeningen voor bewegende doelen.
function updateAutoAttackFollow(now) {
  const auto = state.node03.autoAttack;
  if (!auto.targetId || now < auto.followAt) return;
  auto.followAt = now + 150;
  const target = autoAttackTarget();
  if (!target || isNode03Defeated()) { stopAutoAttack(); return; }
  // Kevin 30-11: zelf weglopen = niet meer vanzelf terug naar de vijand (ook niet na terugslaan). Alleen na je eigen
  // klik op een vijand die te ver staat loop je er één keer naartoe (chase).
  if (hasKeyboardMovementInput() || isPointerHoldActive()) {
    if (auto.following && hasKeyboardMovementInput()) clearPointerTarget();
    auto.following = false;
    auto.chase = false;
    return;
  }
  if (!auto.chase) return;
  if (!Number.isFinite(Number(target.x)) || !Number.isFinite(Number(target.z))) return;
  const sample = auto.followSample;
  const travel = sample ? Math.hypot(target.x - sample.x, target.z - sample.z) : 0;
  if (sample && travel > 0.02 && now > sample.at) {
    const measuredSpeed = travel * 1000 / (now - sample.at);
    auto.targetSpeed = auto.targetMovingUntil > now ? auto.targetSpeed * 0.5 + measuredSpeed * 0.5 : measuredSpeed;
    auto.targetMovingUntil = now + 350;
  }
  auto.followSample = { x: Number(target.x), z: Number(target.z), at: now };
  const targetMoving = now < (auto.targetMovingUntil || 0);
  auto.matchingSpeed = targetMoving;
  if (!targetMoving) auto.targetSpeed = 0;
  // Ruim binnen bereik stoppen, zodat een bewegend dier niet alweer buiten
  // bereik is wanneer de aanval de server bereikt.
  const attackArrivalRadius = Math.max(0, targetArrivalRadius(target, true) - 0.5);
  auto.matchDistance = attackArrivalRadius;
  // Aanvalsbereik is geen stopafstand voor een dier dat doorloopt. Volg dan
  // tot vlak achter zijn lichaam, zonder iedere keer uit bereik af te wachten.
  const arrivalRadius = targetMoving
    ? Math.min(attackArrivalRadius, currentCollisionRadius() + Math.max(0, num(target.radius, 0)) + 0.15)
    : attackArrivalRadius;
  if (!targetMoving && target.inRange !== false && (!auto.following || num(target.distance, Infinity) <= arrivalRadius)) {
    if (auto.following) clearMovementInput("attack-follow-in-range", { finalPointerTarget: localStopPointForServer() });
    auto.following = false;
    auto.chase = false;
    return;
  }
  if (auto.following && state.pointer.active && state.pointer.mode === "click_to_move") {
    if (state.pointer.routePending) {
      if (now - state.pointer.routeStartedAt < 1500) return;
      state.pointer.routeRequestId++;
      state.pointer.routePending = false;
      state.pointer.routeGoal = null;
      state.runtime?.cancelPlayerMovementPath?.();
    }
    if (state.pointer.routeGoal && Math.hypot(state.pointer.routeGoal.x - target.x, state.pointer.routeGoal.z - target.z) < 0.05
      && Math.abs(state.pointer.routeArrivalRadius - arrivalRadius) < 0.05) return;
    state.pointer.target = { x: Number(target.x), z: Number(target.z) };
    state.pointer.routeArrivalRadius = arrivalRadius;
    prepareClickMoveRoute({ keepMoving: true });
    return;
  }
  auto.following = startClickToMoveTarget(target.x, target.z, "attack-follow", { arrivalRadius });
}

function scheduleAutoAttack(delayMs) {
  const auto = state.node03.autoAttack;
  if (!auto.targetId) return;
  if (auto.timer) window.clearTimeout(auto.timer);
  auto.timer = window.setTimeout(autoAttackSwing, Math.max(120, Math.round(num(delayMs, 1500)) + 30));
}

function autoAttackSwing() {
  const auto = state.node03.autoAttack;
  auto.timer = 0;
  if (!auto.targetId) return;
  if (isNode03Defeated()) { stopAutoAttack(); return; }
  const target = autoAttackTarget();
  if (!target) { stopAutoAttack(); return; }
  // U3b: blokken, rollen of verdoofd = even niet slaan (het doel blijft).
  if (target.inRange === false || state.node03.actionInFlight || playerMoveState.blocking || rollActive() || stunActive()) { scheduleAutoAttack(150); return; }
  // Kevin 21-12: vak 2/3 gedrukt terwijl je nog naar de vijand liep: eerst die vaardigheid, daarna gewoon doorslaan.
  const pendingSkill = auto.pendingSkill;
  auto.pendingSkill = null;
  if (pendingSkill && performance.now() - pendingSkill.at < 8000) {
    runNode03Action("skill", auto.targetId, { slot: pendingSkill.slot, skipMoveToTarget: true }).finally(() => { if (auto.targetId) scheduleAutoAttack(300); });
    return;
  }
  runNode03Action("attack", auto.targetId, { skipMoveToTarget: true, autoSwing: true });
}

// Vak 2 of 3: bij schade gaat de vaardigheid naar je auto-aanval-doel of de aangeklikte vijand (anders kiest de server);
// bij genezen naar het gekozen teamlid (of de server kiest de meest gewonde).
function useSkillSlot(slot, targetId, kind, info = {}) {
  if (stunActive()) return "stunned";
  if (playerMoveState.blocking) setBlocking(false);
  let target = targetId || null;
  if (kind !== "heal" && !target) {
    // Kevin 21-12: alleen een doel dat nog leeft (geen vijand die al verslagen is of net opnieuw opstond).
    const selected = String(state.node03.selectedTargetId || "");
    const alive = (id) => { const live = id ? actorPresentation.targetById(id) : null; return Boolean(live && live.available !== false && live.action === "attack"); };
    target = alive(state.node03.autoAttack.targetId) ? state.node03.autoAttack.targetId : selected.startsWith("actor:") && alive(selected) ? selected : null;
    // Kevin 21-12: geen doel = de dichtstbijzijnde vijand. Binnen bereik: meteen; iets verder (tot 12 m): erheen lopen en dan.
    if (!target) {
      const rangeM = num(info.rangeM, 2);
      const nearest = nearestEnemyTarget(Math.max(rangeM + 1, SKILL_SEEK_M));
      if (nearest && nearest.distance <= rangeM + 1) {
        target = nearest.instanceId;
        selectNode03Target(target);
        if (!state.node03.autoAttack.targetId || !alive(state.node03.autoAttack.targetId)) { startAutoAttack(target); scheduleAutoAttack(num(state.node03.snapshot?.skills?.auto?.cooldownMs, 1500)); }
      } else if (nearest) {
        selectNode03Target(nearest.instanceId);
        startAutoAttack(nearest.instanceId);
        state.node03.autoAttack.chase = true;
        state.node03.autoAttack.pendingSkill = { slot: Number(slot), at: performance.now() };
        updateAutoAttackFollow(performance.now());
        scheduleAutoAttack(120);
        return "chase";
      }
    }
    // Geen doel en niemand in de buurt: alleen de animatie (de server hoeft niets te doen).
    if (!target && !enemyWithin(num(info.rangeM, 2) + 1)) { playWhiff(info.animStyle || "slash", info.abilityId || null); return "whiff"; }
  }
  if (state.node03.actionInFlight) {
    state.node03.queuedSkill = { slot: Number(slot), targetId: target, at: performance.now() };
    return;
  }
  runNode03Action("skill", target, { slot: Number(slot), skipMoveToTarget: true });
}

// Kevin 21-12: vak 2/3 zonder doel zoekt zelf de dichtstbijzijnde levende vijand (tot zoveel meter, van rand tot rand).
const SKILL_SEEK_M = 12;
function nearestEnemyTarget(maxM) {
  const position = state.predictedPosition || state.position;
  if (!position) return null;
  let best = null;
  for (const target of actorPresentation.targets(state.runtime)) {
    if (target.entityKind !== "enemy" || target.available === false || target.action !== "attack") continue;
    const distance = Math.max(0, Math.hypot(num(position.x, 0) - num(target.x, 0), num(position.z, 0) - num(target.z, 0)) - num(target.radius, 0));
    if (distance <= maxM && (!best || distance < best.distance)) best = { instanceId: target.instanceId, distance };
  }
  return best;
}

function enemyWithin(rangeM) {
  const position = state.predictedPosition || state.position;
  if (!position) return false;
  return actorPresentation.targets(state.runtime).some(function (target) {
    return target.entityKind === "enemy" && target.available !== false && Math.hypot(num(position.x, 0) - num(target.x, 0), num(position.z, 0) - num(target.z, 0)) <= rangeM + num(target.radius, 0);
  });
}

function runQueuedSkill() {
  const queued = state.node03.queuedSkill;
  if (!queued) return;
  state.node03.queuedSkill = null;
  if (performance.now() - queued.at > 1500 || state.node03.actionInFlight) return;
  runNode03Action("skill", queued.targetId, { slot: queued.slot, skipMoveToTarget: true });
}

// Wat iedereen in de buurt ziet: uithaal, spreuk-gloed of schot, plus de naam van de vaardigheid boven wie hem doet.
// Kevin 30-11: veld Moment van de klap op de vaardigheid (ms na het begin van de animatie).
function abilityReleaseMs(abilityId) {
  const info = abilityId ? actorPresentation.ability(abilityId) : null;
  return Math.max(0, Math.min(3000, Number(info?.releaseMs) || 0));
}

// Kevin 30-11: ring-aanval (💥 Raakt iedereen binnen bereik): de hartslag slaat uit tot het Bereik (meters); 0 = geen ring.
function abilityRingRadius(abilityId) {
  const info = abilityId ? actorPresentation.ability(abilityId) : null;
  return info?.hitsAll === true ? Math.max(0.5, Number(info.rangeMm) / 1000 || 2) : 0;
}

function playCombatFxFor(byPlayerId, targetKey, abilityId, isSkill, shieldBroke, tone) {
  if (!state.runtime || typeof state.runtime.playCombatFx !== "function") return;
  const from = byPlayerId && byPlayerId === state.player?.id ? "self" : byPlayerId ? "player:" + byPlayerId : null;
  const info = abilityId ? actorPresentation.ability(abilityId) : null;
  // Kevin 30-11: Animatie-namen van de vaardigheid (bijv. "Attack, Attack2" = elke klap een andere).
  const clips = String(info?.animClips || "").split(",").map((name) => name.trim()).filter(Boolean);
  state.runtime.playCombatFx({ from: from || targetKey, to: targetKey, style: info?.animStyle || (tone === "heal" ? "cast" : "slash"), tone: tone === "heal" ? "heal" : "damage",
    clips: clips.length ? clips : null, priority: isSkill ? 2 : 1, delayMs: abilityReleaseMs(abilityId), ringRadius: abilityRingRadius(abilityId) });
  // Audio ronde 1 (Kevin 20-12): geluid bij start, bij de klap en bij raak (de inslag na de vliegtijd of de ring).
  const style = info?.animStyle || (tone === "heal" ? "cast" : "slash");
  playAbilitySounds(abilityId, from || targetKey, targetKey, { releaseMs: abilityReleaseMs(abilityId),
    impactMs: Number(state.runtime.combatImpactMs?.({ from: from || targetKey, to: targetKey, style, ringRadius: abilityRingRadius(abilityId) })) || 0 });
  if (!gkHud) return;
  if (isSkill && from && info?.displayName) gkHud.worldFloat(from, info.displayName + "!", "skill");
  if (shieldBroke) gkHud.worldFloat(targetKey, "Schild gebroken!", "skill");
}

// ---- NODE-04 quest/dialogue HUD: rendered from published quest_tracker/dialogue/notification nodes ----

// Healing (2-11): de server stuurt na regeneratie, gif of een effect de nieuwe stand; de HUD tekent hem meteen.
function applyVitalsMessage(message) {
  const snapshot = state.node03.snapshot;
  if (!snapshot) return;
  const wasDefeated = isNode03Defeated();
  const bar = function (previous, next) {
    const max = num(next?.max, 0);
    const current = num(next?.current, max);
    return Object.assign({}, previous || {}, { current: current, max: max, percent: max > 0 ? Math.max(0, Math.min(1, current / max)) : 0 });
  };
  snapshot.stats = Object.assign({}, snapshot.stats || {}, { health: bar(snapshot.stats?.health, message.health), mana: bar(snapshot.stats?.mana, message.mana) });
  if (snapshot.stats.byId) {
    const byId = Object.assign({}, snapshot.stats.byId);
    if (byId["stat.health"]) byId["stat.health"] = Object.assign({}, byId["stat.health"], { currentValue: snapshot.stats.health.current });
    if (byId["stat.mana"]) byId["stat.mana"] = Object.assign({}, byId["stat.mana"], { currentValue: snapshot.stats.mana.current });
    snapshot.stats.byId = byId;
  }
  snapshot.effects = Array.isArray(message.effects) ? message.effects : [];
  snapshot.itemCooldowns = message.itemCooldowns && typeof message.itemCooldowns === "object" ? message.itemCooldowns : {};
  snapshot.effectsReceivedAt = performance.now();
  if (!wasDefeated && isNode03Defeated()) scheduleNode03ImmediateRefresh();
  renderNode03Hud();
}

function isNode03Defeated(snapshot = state.node03.snapshot) {
  const health = snapshot?.stats?.health || {};
  // Zonder ingestelde gezondheid (max 0) is de speler niet verslagen; zelfde regel als de server.
  return Boolean(snapshot && num(health.max, 0) > 0 && num(health.current, 1) <= 0);
}

function hasRawGameplayMovementState() {
  return Boolean(
    state.input.move_forward ||
    state.input.move_back ||
    state.input.move_left ||
    state.input.move_right ||
    state.input.sprint ||
    state.pointer.active ||
    state.pointer.target ||
    state.pointer.lastHoldVector ||
    state.net.pendingInputs.length ||
    state.net.localControllerActive ||
    state.control.isLocalController ||
    state.ownCorrection ||
    state.lastAnimationState !== "idle"
  );
}

function clearLocalMovementForDefeat(options = {}) {
  if (!hasRawGameplayMovementState() && options.force !== true) return false;
  clearLocalMovementForTeleport();
  state.lastFrameAt = 0;
  if (options.sendStop !== false && state.session && isMmoGameplayReady()) {
    sendInputState({ force: true, stop: true, defeatedStop: true });
  }
  return true;
}

function refreshGameDefeatState(options = {}) {
  const defeated = isNode03Defeated();
  const changed = state.playerDefeated !== defeated;
  state.playerDefeated = defeated;
  if (gameRoot) gameRoot.classList.toggle("gameRoot--defeated", defeated);
  if (hud) hud.classList.toggle("hud--defeated", defeated);
  if (defeatOverlay) defeatOverlay.hidden = !defeated;
  if (defeated && (changed || options.forceStop === true)) {
    clearLocalMovementForDefeat({ force: true, sendStop: options.sendStop !== false });
    if (changed && state.runtime?.playActionAnimation) state.runtime.playActionAnimation("self", "death", { hold: true });
  }
  if (!defeated && changed && state.runtime?.clearActionAnimation) state.runtime.clearActionAnimation("self");
  return defeated;
}

function gameHudDialogueNoticeSignature(notice) {
  if (!notice) return null;
  return {
    title: notice.title || "",
    text: notice.text || "",
    tone: notice.tone || "info",
    action: notice.action || "",
    actionLabel: notice.actionLabel || ""
  };
}

function currentGameHudDialogueNotice() {
  if (isNode03Defeated()) {
    return {
      title: "Respawn",
      text: "Je bent verslagen.",
      tone: "warning",
      action: "node03:respawn",
      actionLabel: "Respawn",
      dismissible: false
    };
  }
  if (state.node04.dialogueNotice?.text) return state.node04.dialogueNotice;
  const error = state.node04.lastError || state.node03.lastError || state.node05.lastError;
  if (error) return { title: "Error", text: error, tone: "error", dismissible: true };
  const message = [state.node04.lastActionMessage, state.node03.lastActionMessage, state.node05.lastActionMessage]
    .find(function (text) { return text && !GAME_NOTICE_NOISE.test(String(text).trim()); });
  if (message) return { title: "Message", text: message, tone: "info", dismissible: true };
  return null;
}

// De laatste melding blijft staan (bijv. "Vijand verslagen"), niet een oudere van een ander onderdeel (zoals "Dialogue gestart").
function keepNewestActionMessage(source) {
  const text = String(state[source]?.lastActionMessage || "").trim();
  if (!text || GAME_NOTICE_NOISE.test(text)) return;
  for (const other of ["node03", "node04", "node05"]) if (other !== source) state[other].lastActionMessage = "";
}

function hasGameHudDialoguePanelContent() {
  return Boolean(state.node04.dialogue || currentGameHudDialogueNotice() || state.hudLayout.editMode === true);
}

// Technische meldingen (lopen, gesprek gestart, keuze verwerkt) zijn geen spel-informatie: niet tonen.
const GAME_NOTICE_NOISE = /^(Loop naar |Dialogue (gestart|keuze verwerkt)|Dialoog gestart|Move\.?$|Use\.?$)/i;
const GAME_NOTICE_AUTO_CLOSE_MS = 3500;

function showGameHudDialogueNotice(message, options = {}) {
  const text = String(message || "").trim();
  if (!text) return;
  if (options.tone !== "error" && GAME_NOTICE_NOISE.test(text)) return;
  // Gewone meldingen verdwijnen vanzelf; alleen fouten blijven staan tot je ze sluit.
  if (options.tone !== "error" && !options.action) {
    const createdAt = performance.now();
    setTimeout(function () {
      if (state.node04.dialogueNotice && state.node04.dialogueNotice.createdAt === createdAt) {
        state.node04.dialogueNotice = null;
        renderNode04Hud();
      }
    }, GAME_NOTICE_AUTO_CLOSE_MS);
    state.node04.dialogueNotice = { title: options.title || "Melding", text: text, tone: options.tone || "info", action: "", actionLabel: "", dismissible: true, createdAt: createdAt };
    renderNode04Hud();
    return;
  }
  state.node04.dialogueNotice = {
    title: options.title || "Message",
    text: text,
    tone: options.tone || "info",
    action: options.action || "",
    actionLabel: options.actionLabel || "",
    dismissible: options.dismissible !== false,
    createdAt: performance.now()
  };
  renderNode04Hud();
}

function clearGameHudDialogueNotice() {
  state.node04.dialogueNotice = null;
  state.node03.lastActionMessage = "";
  state.node03.lastError = "";
  state.node04.lastActionMessage = "";
  state.node04.lastError = "";
  state.node05.lastActionMessage = "";
  state.node05.lastError = "";
}

function closeNode04DialoguePanel() {
  if (state.node04.dialogue) state.node04.dialogue = null;
  else clearGameHudDialogueNotice();
  renderNode04Hud();
}

function node04Modules() {
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const modules = Array.isArray(project?.ui?.modules) ? project.ui.modules : [];
  const hudModules = modules.filter(function (module) {
    return module && NODE04_HUD_TYPES.has(module.nodeType);
  });
  const hasDialogueHud = hudModules.some(function (module) {
    return module.nodeType === "dialogue_hud";
  });
  if (!hasDialogueHud && hasGameHudDialoguePanelContent()) {
    hudModules.push({
      moduleId: "hud.node04.dialogue",
      nodeType: "dialogue_hud",
      label: "Dialogue",
      anchor: "center",
      widthPx: 520,
      showSpeaker: true
    });
  }
  return hudModules;
}

function gameMinimapNeedsNode04Runtime(config = resolveGameMinimapConfig()) {
  return gameMinimapHasEnabledMarkerSource(config, ["npc", "quest", "teleport"]);
}

function gameWorldHasNode04RuntimeContent() {
  return gameMinimapZonePackages().some(function (zone) {
    if (Array.isArray(zone?.questTargets) && zone.questTargets.length) return true;
    return (Array.isArray(zone?.areas) ? zone.areas : []).some(function (area) {
      return Array.isArray(area?.questTargets) && area.questTargets.length;
    });
  });
}

function shouldLoadNode04State() {
  return node04Modules().length > 0 || gameMinimapNeedsNode04Runtime() || gameWorldHasNode04RuntimeContent();
}

function node04ModuleSignature(modules) {
  return JSON.stringify(modules.map(function (module) {
    return {
      nodeType: module.nodeType,
      moduleId: module.moduleId,
      anchor: module.anchor,
      resolvedAnchor: hudModuleAnchor(module, defaultNode04Anchor(module.nodeType)),
      maxQuests: module.maxQuests,
      showCompleted: module.showCompleted,
      showMarkers: module.showMarkers,
      allowQuestReset: module.allowQuestReset,
      maxVisible: module.maxVisible,
      widthPx: module.widthPx
    };
  }));
}

function removeNode04Hud() {
  clearGameHudFamily("node04");
  state.node04.elements = null;
  state.node04.signature = "";
}

function defaultNode04Anchor(nodeType) {
  return NODE04_DEFAULT_HUD_ANCHORS[nodeType] || "right";
}

function createNode04Root(modules) {
  const root = document.createElement("section");
  root.className = "node04HudRoot";
  root.dataset.hudId = "node04_runtime";
  const anchors = {};
  function ensureAnchor(anchor) {
    const key = normalizeGameHudAnchor(anchor, "right");
    if (anchors[key]) return anchors[key];
    const node = document.createElement("div");
    applyHudDockClass(node, "node04", key);
    root.appendChild(node);
    anchors[key] = node;
    return node;
  }
  for (const module of modules) ensureAnchor(hudModuleAnchor(module, defaultNode04Anchor(module.nodeType)));
  root.addEventListener("click", function (event) {
    const close = event.target && typeof event.target.closest === "function"
      ? event.target.closest("[data-node04-close]")
      : null;
    if (close) {
      closeNode04DialoguePanel();
      return;
    }
    const button = event.target && typeof event.target.closest === "function"
      ? event.target.closest("[data-node04-action]")
      : null;
    if (!button || button.disabled) return;
    runNode04Action(button.dataset.node04Action, button.dataset.node04TargetId || null, {
      questId: button.dataset.node04QuestId || null,
      dialogueId: button.dataset.node04DialogueId || null,
      entryId: button.dataset.node04EntryId || null,
      choiceId: button.dataset.node04ChoiceId || null
    });
  });
  return { root: root, anchors: anchors };
}

function node04AnchorFor(elements, module) {
  const fallback = defaultNode04Anchor(module.nodeType);
  const anchor = hudModuleAnchor(module, fallback);
  return elements.anchors[anchor] || elements.anchors[fallback] || elements.root;
}

function clearNode04Anchors(elements) {
  for (const anchor of Object.values(elements.anchors || {})) anchor.replaceChildren();
}

function node04ModuleCard(module, className) {
  const node = document.createElement("div");
  node.className = "node04Module " + className;
  node.dataset.moduleId = module.moduleId || module.nodeType || "";
  return node;
}

function node04TargetById(targetId) {
  const id = String(targetId || "").trim();
  if (!id) return null;
  return node04RuntimeTargetsForScene().find(function (target) {
    return String(target?.instanceId || "") === id || String(target?.targetId || "") === id;
  }) || null;
}

function node04ClientDistance(target) {
  const position = currentLocalPlayerPosition();
  if (!target || !position) return null;
  if (!Number.isFinite(Number(target.x)) || !Number.isFinite(Number(target.z))) return null;
  return Math.hypot(num(position.x, 0) - num(target.x, 0), num(position.z, 0) - num(target.z, 0));
}

// Werkbank Fase 10: een NPC die rondloopt. Zijn praat-, winkel- en werkplekdoel lopen met hem mee.
function withWalkingNpc(target) {
  const entityId = String(target?.entityRef || target?.linkedEntityId || target?.linkedEntity?.entityId || target?.visualEntityId || "");
  if (!entityId.startsWith("npc_entity.")) return target;
  const pose = actorPresentation.walkerPose(entityId.slice("npc_entity.".length));
  return pose ? Object.assign({}, target, { x: pose.x, y: pose.y, z: pose.z }) : target;
}

// Klik of E op een NPC die rondloopt: hetzelfde als op een NPC die stilstaat (gesprek, Handelen en Maken samen in de HUD).
function walkingNpcServiceTarget(npcId) {
  const entityId = "npc_entity." + npcId;
  const linked = function (target) {
    return [target?.entityRef, target?.linkedEntityId, target?.visualEntityId, target?.linkedEntity?.entityId].some(function (id) { return String(id || "") === entityId; });
  };
  const services = node04RuntimeTargetsForScene().concat(state.node05.snapshot ? node05RuntimeTargetsForScene() : []).filter(linked);
  return services.find(function (target) { return String(target.action || "") === "node04:start_dialogue"; })
    || services.find(function (target) { return String(target.action || "") === "node05:focus_service"; })
    || services[0] || null;
}

function node04TargetWithClientRange(target) {
  if (!target) return null;
  target = withWalkingNpc(target);
  const distance = node04ClientDistance(target);
  if (distance === null) return target;
  const range = Math.max(0, num(target.range, 0));
  return Object.assign({}, target, {
    distance: round(distance),
    // Quest targets expose their authored radius as `range` as well as
    // `radius`; adding both made the client stop twice as far away as the
    // actual dialogue/delivery target.
    inRange: distance <= range
  });
}

function node04RuntimeTargetsForScene() {
  const snapshot = state.node04.snapshot || {};
  const byId = new Map();
  const add = function (target) {
    if (!target || !target.instanceId) return;
    const decorated = node04TargetWithClientRange(Object.assign({
      entityKind: "quest",
      targetKind: "quest",
      available: true,
      action: "node04:move_marker",
      prompt: "Move"
    }, target));
    byId.set(decorated.instanceId, decorated);
  };
  for (const target of Array.isArray(snapshot.questTargets) ? snapshot.questTargets : []) add(target);
  for (const target of Array.isArray(snapshot.dialogueTargets) ? snapshot.dialogueTargets : []) add(target);
  return Array.from(byId.values());
}

// Een tik in de wereld en de HUD-knoppen (aanvallen, 🤝 doen) starten een doel op dezelfde manier.
// Een NPC (gesprek of winkel/werkplaats) gaat via de HUD: daar komen gesprek, Handelen en Maken samen.
function activateRuntimeTarget(target) {
  const action = String(target?.action || "");
  if (action === "npc_walker") {
    const service = walkingNpcServiceTarget(target.npcId);
    if (service) activateRuntimeTarget(service);
    return;
  }
  if (action === "portal_map") { activatePortalTarget(target); return; }
  if (action === "door_use_target") { activateDoorTarget(target); return; }
  if (action === "lore_read") { activateLoreTarget(target); return; }
  if (gkHud && (action === "node04:start_dialogue" || action === "node05:focus_service")) {
    gkHud.talkTo(target);
    return;
  }
  activateRuntimeTargetDirect(target);
}

// Kevin 16-11: een NPC die loopt blijft alleen staan als je met hem praat. Zolang het gesprek (of winkel, werkplek, markt)
// open is, meldt de game dat om de 2 s aan de server; daarna loopt hij verder.
const walkerTalk = { npcId: "", since: 0, sentAt: 0 };
function startWalkerTalk(npcId) {
  walkerTalk.npcId = String(npcId || "");
  walkerTalk.since = performance.now();
  walkerTalk.sentAt = -Infinity;
  maybeWalkerTalk(walkerTalk.since);
}
function maybeWalkerTalk(now = performance.now()) {
  if (!walkerTalk.npcId) return;
  if (!gkHud?.talking?.() && now - walkerTalk.since > 3000) { walkerTalk.npcId = ""; return; }
  if (now - walkerTalk.sentAt < 2000) return;
  if (sendChatSocket("npc:talk", { npcId: walkerTalk.npcId })) walkerTalk.sentAt = now;
}

function activateRuntimeTargetDirect(target) {
  if (!target?.instanceId || !target.action) return;
  const action = String(target.action);
  if (action === "npc_walker") { activateRuntimeTarget(target); return; }
  if (action === "portal_map") { activateRuntimeTarget(target); return; }
  if (action === "door_use_target") { activateDoorTarget(target); return; }
  if (action === "lore_read") { activateLoreTarget(target); return; }
  if (action.startsWith("node04:")) {
    runNode04Action(action, target.instanceId, { questId: target.questId || null, dialogueId: target.dialogueId || null });
  } else if (action.startsWith("node05:")) {
    runNode05Action(action, { targetId: target.instanceId });
  } else {
    runNode03Action(action, target.instanceId);
  }
}

function syncRuntimeTargets() {
  if (!state.runtime || typeof state.runtime.setRuntimeTargets !== "function") return;
  const list = collectRuntimeTargets();
  // De HUD (kaartje, doelvenster) gebruikt dezelfde lijst, dan hoeft hij niet nog een keer gemaakt te worden.
  gkHudCache.targetsAt = performance.now();
  gkHudCache.targets = list;
  if (!list.length) {
    if (typeof state.runtime.clearRuntimeTargets === "function") state.runtime.clearRuntimeTargets();
    return;
  }
  state.runtime.setRuntimeTargets(list);
}

function collectRuntimeTargets() {
  const byId = new Map();
  const addTargets = function (targets) {
    for (const target of targets) {
      const id = String(target?.instanceId || "").trim();
      if (!id || byId.has(id)) continue;
      byId.set(id, target);
    }
  };
  // NODE-03 owns physical interaction targets. Quest/service modules may point
  // at the same target, but must not replace its model attachment and hit area.
  if (state.node03.snapshot) addTargets(node03RuntimeTargetsForScene());
  addTargets(actorPresentation.targets(state.runtime).map(function (target) {
    const decorated = node03TargetWithClientRange(target);
    decorated.selected = String(target.instanceId) === String(state.node03.selectedTargetId || "");
    return decorated;
  }));
  if (state.node04.snapshot) addTargets(node04RuntimeTargetsForScene());
  if (state.node05.snapshot) addTargets(node05RuntimeTargetsForScene());
  addTargets(portalRuntimeTargets());
  addTargets(doorwayRuntimeTargets());
  addTargets(loreRuntimeTargets());
  return withoutEscortedNpcs(Array.from(byId.values()));
}

// Werkbank Fase 10 (10b): een model met een 📕 Verhaal (grafsteen, boek, bord) is aanklikbaar: "Lezen".
function loreRuntimeTargets() {
  const list = Array.isArray(state.gameWorld?.readables) ? state.gameWorld.readables : [];
  const lore = state.gameWorld?.lore || {};
  const read = new Set((Array.isArray(state.chat.loreReads) ? state.chat.loreReads : []).map(function (row) { return row.loreId; }));
  return list.filter(function (entry) { return entry && entry.id && lore[entry.loreId]; }).map(function (entry) {
    const entityId = entry.entityId || "placed." + entry.id;
    return {
      instanceId: "lore_target." + entry.id, readableId: entry.id, loreId: entry.loreId, entityKind: "lore", targetKind: "lore",
      action: "lore_read", prompt: read.has(entry.loreId) ? "Nog eens lezen" : "Lezen", displayName: lore[entry.loreId].title || entry.displayName || "Verhaal",
      x: num(entry.x, 0), y: num(entry.y, 0), z: num(entry.z, 0), radius: Math.max(0.6, num(entry.reach, 1)), range: 4, available: true,
      // Met afstand doet hij mee met de knop "doen" (E) als je ervoor staat (zonder eigen plek: geen afstand).
      distance: Number.isFinite(loreDistance(entry)) ? Math.round(loreDistance(entry) * 100) / 100 : undefined,
      visualEntityId: entityId, linkedEntityId: entityId, entityRef: entityId, linkedEntity: { entityId: entityId, nodeId: entityId },
      // Net als een portal: geen blauw blokje; het model zelf is het klikvlak.
      renderBody: false
    };
  });
}

// Dichtbij: meteen lezen. Verder weg: eerst erheen lopen; daarna leest hij vanzelf (zie maybeReadPendingLore).
const lorePending = { target: null, at: 0, busy: false };
function loreDistance(target) {
  const here = state.predictedPosition;
  return here ? Math.hypot(num(here.x, 0) - num(target.x, 0), num(here.z, 0) - num(target.z, 0)) : Infinity;
}
function loreArrivalRange(target) {
  return Math.max(0, targetArrivalRadius(target, true) - PENDING_ACTION_RANGE_MARGIN);
}
function loreWalkArrivalRange(target) {
  // De looproute telt een punt al binnen 0,15 m als bereikt. Leg het route-eindpunt daarom nog iets
  // binnen de leesgrens, zodat de automatische actie ook bij stoppen vóór het exacte punt afgaat.
  return Math.max(0, loreArrivalRange(target) - CLICK_MOVE_ARRIVAL_RADIUS - 0.1);
}
function activateLoreTarget(target) {
  if (!target?.readableId) return;
  if (loreDistance(target) > loreArrivalRange(target)) {
    lorePending.target = target;
    lorePending.at = performance.now();
    startClickToMoveTarget(num(target.x, 0), num(target.z, 0), "lore-target", { arrivalRadius: loreWalkArrivalRange(target) });
    return;
  }
  lorePending.target = null;
  readLoreTarget(target);
}
function maybeReadPendingLore(now = performance.now()) {
  const target = lorePending.target;
  if (!target) return;
  if (isWalkingToTarget(target)) lorePending.at = now;
  if (now - lorePending.at > 20000 || (!isWalkingToTarget(target) && hasMovementInput())) { lorePending.target = null; return; }
  if (loreDistance(target) <= loreArrivalRange(target)) { lorePending.target = null; readLoreTarget(target); }
}
async function readLoreTarget(target) {
  if (lorePending.busy) return;
  lorePending.busy = true;
  try {
    // De lokale speler bereikt het doel iets eerder dan de serverpositie. Wacht op die serverpositie en
    // probeer een afstandsweigering kort opnieuw, zodat één klik ook na een lange looproute meteen leest.
    await waitForServerPositionInRange(target, LORE_SERVER_RANGE_WAIT_MS);
    let result = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        result = await gkHudJson("/api/game/lore/read", { readableId: target.readableId });
        break;
      } catch (error) {
        if (attempt >= 2 || !/dichterbij|te ver/i.test(String(error?.message || error))) throw error;
        await new Promise(function (resolve) { window.setTimeout(resolve, 180); });
      }
    }
    if (!result) return;
    state.chat.loreReads = Array.isArray(result.reads) ? result.reads : state.chat.loreReads;
    if (gkHud?.readLore) gkHud.readLore(result.loreId || target.loreId, {
      first: result.first === true,
      // Een wereldverhaal blijft alleen open zolang de speler bij de echte bron staat.
      sourceX: num(target.x, 0),
      sourceZ: num(target.z, 0),
      leaveMeters: Math.max(1, num(target.range, 4) + Math.max(0, num(target.radius, 0)))
    });
    syncRuntimeTargets();
  } catch (error) {
    if (gkHud) gkHud.toast(error?.message || "Lezen lukte niet.", { tone: "error", icon: "book-cover" });
  } finally {
    lorePending.busy = false;
  }
}
// Het 📚 kennisboek vraagt op wat je al las (één keer; daarna houdt lezen de lijst bij).
async function loadLoreReads(force = false) {
  if (Array.isArray(state.chat.loreReads) && !force) return state.chat.loreReads;
  try {
    const result = await gkHudJson("/api/game/lore");
    state.chat.loreReads = Array.isArray(result.reads) ? result.reads : [];
  } catch (error) {
    if (!Array.isArray(state.chat.loreReads)) state.chat.loreReads = [];
    if (gkHud) gkHud.toast("Kennisboek laden lukte niet: " + (error?.message || "geen verbinding") + ".", { tone: "error", icon: "open-book" });
  }
  if (gkHud) gkHud.render();
  return state.chat.loreReads;
}

// Een portal blijft ook van ver aanklikbaar. Buiten de ingestelde gebruiksafstand loopt de speler er eerst
// naartoe; zodra hij dichtbij genoeg is opent de kaart vanzelf.
const portalPending = { target: null, at: 0 };
function portalUseRange(target) {
  return Math.max(1, num(target?.interactMeters, 10));
}
function openPortalTarget(target) {
  if (gkHud) gkHud.openPortalMap(target.portalId || String(target.instanceId).replace(/^portal_target\./, ""));
}
function activatePortalTarget(target) {
  if (!target?.instanceId) return;
  const distance = node03ClientDistance(target);
  if (distance !== null && distance > portalUseRange(target)) {
    portalPending.target = target;
    portalPending.at = performance.now();
    const started = startClickToMoveTarget(num(target.x, 0), num(target.z, 0), "portal-target", {
      arrivalRadius: Math.max(0, portalUseRange(target) - 0.25)
    });
    if (started) return;
  }
  portalPending.target = null;
  if (distance === null || distance <= portalUseRange(target)) openPortalTarget(target);
}
function maybeOpenPendingPortal(now = performance.now()) {
  maybeUseDoorways(now);
  const target = portalPending.target;
  if (!target) return;
  if (isWalkingToTarget(target)) portalPending.at = now;
  if (now - portalPending.at > 20000 || (!isWalkingToTarget(target) && hasMovementInput())) { portalPending.target = null; return; }
  const distance = node03ClientDistance(target);
  if (distance !== null && distance <= portalUseRange(target)) {
    portalPending.target = null;
    openPortalTarget(target);
  }
}

function portalRuntimeTargets() {
  const list = state.node03.snapshot?.portals?.list;
  if (!Array.isArray(list) || !list.length) return [];
  return list.map(function (portal) {
    const entityId = "portal_entity." + portal.id;
    return node03TargetWithClientRange({
      instanceId: "portal_target." + portal.id, portalId: portal.id, entityKind: "portal_gate", targetKind: "portal_gate",
      action: "portal_map", prompt: "Reizen", displayName: portal.displayName || "Portal",
      x: num(portal.x, 0), y: num(portal.y, 0), z: num(portal.z, 0), radius: 1.5, range: 3,
      interactMeters: Math.max(1, num(portal.interactMeters, 10)), available: true,
      visualEntityId: entityId, linkedEntityId: entityId, entityRef: entityId, linkedEntity: { entityId: entityId, nodeId: entityId },
      // Kevin 8-11: geen blauw blokje; de portal zelf is het klikvlak (klikvlak meet zich aan het portal-model).
      renderBody: false
    });
  });
}

// ---- Doorgangen (22-11): een deur, grot of trap met twee kanten (A en B). ----
// Klikken (of E): ver weg = eerst erheen lopen, dichtbij = erdoor. Erin lopen: binnen "Gebruiken binnen" ga je er vanzelf door.
// De server beslist en zet je aan de overkant; het beeld is heel even zwart, zodat je niet ziet hoe de wereld wisselt.
const doorState = { pending: null, pendingAt: 0, busy: false, armed: true, lastTriedAt: 0 };
function doorwaysVisible() {
  const list = Array.isArray(state.gameWorld?.doorways) ? state.gameWorld.doorways : [];
  if (!list.length) return [];
  const hidden = new Set(Array.isArray(state.node04.snapshot?.world?.hidden) ? state.node04.snapshot.world.hidden.map(String) : []);
  return list.filter(function (door) { return door && door.id && door.a && door.b && !hidden.has("doorway_entity." + door.id + ".a") && !hidden.has("doorway_entity." + door.id + ".b"); });
}
function doorSides(door) {
  return door.oneWay === true ? ["a"] : ["a", "b"];
}
function doorUseRange(door) {
  return Math.max(1, num(door?.useMeters, 2));
}
function doorwayRuntimeTargets() {
  const out = [];
  for (const door of doorwaysVisible()) {
    for (const side of doorSides(door)) {
      const end = door[side];
      const entityId = "doorway_entity." + door.id + "." + side;
      out.push(node03TargetWithClientRange(Object.assign({
        instanceId: "door_target." + door.id + "." + side, doorwayId: door.id, side: side, entityKind: "doorway", targetKind: "doorway",
        action: "door_use_target", prompt: door.useMode === "walk" ? "Erheen" : "Naar binnen", displayName: end.name || door.displayName || "Doorgang",
        x: num(end.x, 0), y: num(end.y, 0), z: num(end.z, 0), radius: 1, range: doorUseRange(door), useMeters: doorUseRange(door), available: true
      }, {
        visualEntityId: entityId, linkedEntityId: entityId, entityRef: entityId, linkedEntity: { entityId: entityId, nodeId: entityId }
      }, {
        // Net als een portal: geen blauw blokje; het model (of zonder model het pijl-vlak, Kevin 23-11) is het klikvlak.
        renderBody: false
      })));
    }
  }
  return out;
}
function doorDistance(end) {
  const here = currentLocalPlayerPosition();
  return here && end ? Math.hypot(num(here.x, 0) - num(end.x, 0), num(here.z, 0) - num(end.z, 0)) : Infinity;
}
// De doorgang bij een aangeklikt deco-vlak: de dichtstbijzijnde kant binnen 4 m, aan de voorkant van de muur.
function doorTargetAtWallDeco(clientX, clientY) {
  const hit = state.runtime && typeof state.runtime.pickWallDecoAt === "function" ? state.runtime.pickWallDecoAt(clientX, clientY) : null;
  if (!hit) return null;
  let best = null;
  for (const door of doorwaysVisible()) {
    for (const side of doorSides(door)) {
      const end = door[side];
      const dx = num(end.x, 0) - hit.x, dz = num(end.z, 0) - hit.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 4 || dx * hit.nx + dz * hit.nz < -0.3) continue;
      if (!best || distance < best.distance) best = { distance, doorwayId: door.id, side };
    }
  }
  return best ? { doorwayId: best.doorwayId, side: best.side } : null;
}
function activateDoorTarget(target) {
  const door = doorwaysVisible().find(function (entry) { return entry.id === target?.doorwayId; });
  if (!door) return;
  const side = target.side === "b" ? "b" : "a";
  const end = door[side];
  if (doorDistance(end) > doorUseRange(door)) {
    doorState.pending = { doorwayId: door.id, side: side };
    doorState.pendingAt = performance.now();
    startClickToMoveTarget(num(end.x, 0), num(end.z, 0), "door-target", { arrivalRadius: Math.max(0, doorUseRange(door) - 0.4) });
    return;
  }
  doorState.pending = null;
  useDoorway(door, side);
}
function maybeUseDoorways(now = performance.now()) {
  if (doorState.busy || !state.gameWorld?.doorways?.length) return;
  const doors = doorwaysVisible();
  // Lopend naar een deur (geklikt): dichtbij genoeg = erdoor.
  if (doorState.pending) {
    const door = doors.find(function (entry) { return entry.id === doorState.pending.doorwayId; });
    const walking = state.pointer?.active === true || hasMovementInput();
    if (!door || now - doorState.pendingAt > 20000) { doorState.pending = null; }
    else if (doorDistance(door[doorState.pending.side]) <= doorUseRange(door)) {
      const side = doorState.pending.side;
      doorState.pending = null;
      useDoorway(door, side);
      return;
    } else if (!walking && now - doorState.pendingAt > 1500) { doorState.pending = null; }
  }
  // Erin lopen: pas weer "scherp" als je na aankomst eerst uit elke deur bent gestapt (anders meteen terug).
  let inside = null;
  for (const door of doors) {
    if (door.useMode !== "walk") continue;
    for (const side of doorSides(door)) {
      if (doorDistance(door[side]) <= doorUseRange(door)) { inside = { door: door, side: side }; break; }
    }
    if (inside) break;
  }
  if (!inside) { doorState.armed = true; return; }
  if (!doorState.armed || now - doorState.lastTriedAt < 1500) return;
  useDoorway(inside.door, inside.side);
}
function doorFadeElement() {
  let fade = document.getElementById("gkDoorFade");
  if (!fade) {
    fade = document.createElement("div");
    fade.id = "gkDoorFade";
    fade.style.cssText = "position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;transition:opacity 160ms ease;z-index:40";
    document.body.appendChild(fade);
  }
  return fade;
}
async function useDoorway(door, side) {
  if (doorState.busy || state.node03.actionInFlight) return;
  doorState.busy = true;
  doorState.armed = false;
  doorState.lastTriedAt = performance.now();
  const fade = doorFadeElement();
  fade.style.opacity = "1";
  try {
    await new Promise(function (resolve) { window.setTimeout(resolve, 170); });
    await waitForServerPositionInRange({ x: door[side].x, z: door[side].z, range: doorUseRange(door), radius: 0 }, 900);
    const result = await runNode03Action("door_use", door.id + ":" + side, { skipMoveToTarget: true });
    // Even zwart laten terwijl de nieuwe plek dichtbij eerst wordt opgebouwd.
    if (result?.position) await new Promise(function (resolve) { window.setTimeout(resolve, 260); });
  } finally {
    fade.style.opacity = "0";
    doorState.busy = false;
  }
}

// Stap 8: een NPC die met je meeloopt staat niet ook nog op zijn vaste plek: zijn model, naam en praat-/winkelknop zijn daar even weg.
function withoutEscortedNpcs(list) {
  const escortHiddenEntities = withoutEscortedNpcs.hidden || (withoutEscortedNpcs.hidden = new Set());
  const hidden = new Set(Array.from(actorPresentation.escortNpcIds(), function (npcId) { return "npc_entity." + npcId; }));
  // Werkbank Fase 10: een NPC die rondloopt staat niet ook nog op zijn vaste plek (zijn gesprek en winkel lopen met hem mee).
  const walking = new Set(Array.from(actorPresentation.walkerNpcIds(), function (npcId) { return "npc_entity." + npcId; }));
  // Stap 9: NPC's en modellen die er voor jou (door een vlag van een quest) niet zijn: weg, en je loopt er doorheen.
  const flagHidden = Array.isArray(state.node04.snapshot?.world?.hidden) ? state.node04.snapshot.world.hidden : [];
  for (const id of flagHidden) hidden.add(String(id));
  if (state.runtime && typeof state.runtime.setFlagHiddenEntities === "function") state.runtime.setFlagHiddenEntities(flagHidden);
  // Kevin 8-11: en over een loopvlak (brug) met een vlag loop je alleen als die vlag voor jou klopt.
  if (state.runtime && typeof state.runtime.setPlayerFlags === "function" && state.node04.snapshot?.world) state.runtime.setPlayerFlags(state.node04.snapshot.world.flags || []);
  if (state.runtime && typeof state.runtime.setEntityHidden === "function") {
    for (const id of Array.from(escortHiddenEntities)) if (!hidden.has(id) && !walking.has(id)) { state.runtime.setEntityHidden(id, false); escortHiddenEntities.delete(id); }
    for (const id of hidden) { state.runtime.setEntityHidden(id, true); escortHiddenEntities.add(id); }
    for (const id of walking) { state.runtime.setEntityHidden(id, true); escortHiddenEntities.add(id); }
  }
  if (!hidden.size) return list;
  return list.filter(function (target) {
    if (target?.escort) return true;
    const linked = [target?.entityRef, target?.linkedEntityId, target?.visualEntityId, target?.linkedEntity?.entityId, target?.linkedEntity?.nodeId];
    return !linked.some(function (id) { return id && hidden.has(String(id)); });
  });
}

function refreshNode04ClientRanges(now = performance.now(), options = {}) {
  if (!state.node04.snapshot) return;
  if (now - num(state.node04.lastRangeRenderAt, 0) < 250) return;
  state.node04.lastRangeRenderAt = now;
  checkNode04QuestAreas();
  if (options.deferRuntimeSync !== true) syncRuntimeTargets();
  return true;
}

// Quest Builder stap 3: loop je een questgebied in of uit (Ga naar / Verlaat gebied)? Dan meteen de stand opvragen;
// de server kijkt zelf (met zijn eigen positie) of het doel klaar is.
function node04PointInArea(points, x, z) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    if ((num(a.z) > z) !== (num(b.z) > z) && x < ((num(b.x) - num(a.x)) * (z - num(a.z))) / (num(b.z) - num(a.z)) + num(a.x)) inside = !inside;
  }
  return inside;
}
function checkNode04QuestAreas() {
  const position = currentLocalPlayerPosition();
  if (!position) return;
  const quests = state.node04.snapshot?.quests?.active || [];
  const seen = state.node04.areaInside || (state.node04.areaInside = new Map());
  let changed = false;
  for (const quest of quests) {
    for (const area of quest?.activeStep?.watchAreas || []) {
      if (!Array.isArray(area.points) || area.points.length < 3) continue;
      const inside = node04PointInArea(area.points, num(position.x), num(position.z));
      const key = quest.questId + "|" + area.areaId;
      if (seen.has(key) && seen.get(key) !== inside) changed = true;
      seen.set(key, inside);
    }
  }
  // Quest Builder stap 4: een quest die start als je een gebied binnenloopt. Erin = meteen de stand opvragen.
  for (const area of state.node04.snapshot?.startAreas || []) {
    if (!Array.isArray(area.points) || area.points.length < 3) continue;
    const inside = node04PointInArea(area.points, num(position.x), num(position.z));
    const key = "start|" + area.questId + "|" + area.areaId;
    if (seen.has(key) && seen.get(key) !== inside && inside) changed = true;
    seen.set(key, inside);
  }
  if (changed) loadNode04State().catch(function () {});
}

function node04PrimaryTarget() {
  const targets = node04RuntimeTargetsForScene();
  return targets.sort(function (left, right) {
    if (left.inRange !== right.inRange) return left.inRange ? -1 : 1;
    return num(left.distance, 999999) - num(right.distance, 999999);
  })[0] || null;
}

function appendNode04ActionButton(parent, label, action, target, questId, extra = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "node04ActionButton";
  button.dataset.node04Action = action;
  if (target?.instanceId) button.dataset.node04TargetId = target.instanceId;
  if (questId) button.dataset.node04QuestId = questId;
  if (extra.dialogueId) button.dataset.node04DialogueId = extra.dialogueId;
  if (extra.entryId) button.dataset.node04EntryId = extra.entryId;
  if (extra.choiceId) button.dataset.node04ChoiceId = extra.choiceId;
  button.textContent = label;
  button.disabled = state.node04.actionInFlight;
  parent.appendChild(button);
  return button;
}

function renderNode04QuestTracker(module, snapshot) {
  const card = node04ModuleCard(module, "node04Module--tracker");
  const completedFallback = module.showCompleted !== false
    ? (Array.isArray(snapshot?.quests?.completed) ? snapshot.quests.completed[0] : null)
    : null;
  const quest = snapshot?.trackedQuest || completedFallback || null;
  const allowQuestReset = module.allowQuestReset === true && Boolean(quest?.questId);
  const head = document.createElement("div");
  head.className = "node04TitleRow";
  const title = document.createElement("div");
  title.className = "node04Title";
  title.textContent = "Quest";
  head.appendChild(title);
  if (allowQuestReset) {
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "node04MiniButton";
    reset.dataset.node04Action = "reset_quest";
    reset.dataset.node04QuestId = quest.questId;
    reset.textContent = "Reset";
    reset.disabled = state.node04.actionInFlight;
    head.appendChild(reset);
  }
  card.appendChild(head);
  if (!quest) {
    const empty = document.createElement("p");
    empty.className = "node04Empty";
    empty.textContent = "Geen quest";
    card.appendChild(empty);
    return card;
  }
  const name = document.createElement("strong");
  name.className = "node04QuestName";
  name.textContent = quest.displayName || quest.questId;
  card.appendChild(name);
  const step = quest.activeStep || null;
  if (step) {
    const instruction = document.createElement("p");
    instruction.className = "node04Instruction";
    instruction.textContent = step.instruction || step.displayName || "";
    card.appendChild(instruction);
    for (const objective of Array.isArray(step.objectives) ? step.objectives : []) {
      const row = document.createElement("div");
      row.className = objective.complete ? "node04Objective node04Objective--done" : "node04Objective";
      const label = document.createElement("span");
      label.textContent = objective.instruction || objective.displayName || objective.objectiveType || "Objective";
      const value = document.createElement("strong");
      value.textContent = node03FormatNumber(objective.currentValue || 0) + " / " + node03FormatNumber(objective.requiredValue || 1);
      row.append(label, value);
      card.appendChild(row);
    }
    for (const condition of Array.isArray(step.conditions) ? step.conditions : []) {
      const row = document.createElement("div");
      row.className = condition.met ? "node04Condition node04Condition--done" : "node04Condition";
      row.textContent = condition.met ? "Level OK" : (condition.message || step.blockedReason || "Condition nodig");
      card.appendChild(row);
    }
  } else if (quest.status === "available") {
    const available = document.createElement("p");
    available.className = "node04Instruction";
    available.textContent = quest.summary || "Praat met het quest target.";
    card.appendChild(available);
  } else if (quest.status === "completed") {
    const completed = document.createElement("p");
    completed.className = "node04Status";
    completed.textContent = "Voltooid";
    card.appendChild(completed);
  }
  const target = node04PrimaryTarget();
  const actions = document.createElement("div");
  actions.className = "node04Actions";
  if (target) {
    const action = target.action || "node04:move_marker";
    const label = target.inRange === false ? "Move" : (target.prompt || (action === "travel" ? "Travel" : "Use"));
    appendNode04ActionButton(actions, label, action, target, target.questId || quest.questId, { dialogueId: target.dialogueId || null });
  }
  if ((quest.status === "active" || quest.status === "ready_to_turn_in") && step?.canTurnIn) {
    appendNode04ActionButton(actions, "Turn in", "node04:turn_in", null, quest.questId);
  }
  if (quest.status === "active" && step?.canReach) {
    appendNode04ActionButton(actions, "Complete", "node04:reach", null, quest.questId);
  }
  if (actions.children.length) card.appendChild(actions);
  return card;
}

function renderNode04Dialogue(module) {
  const dialogue = state.node04.dialogue;
  const notice = isNode03Defeated()
    ? currentGameHudDialogueNotice()
    : (dialogue ? state.node04.dialogueNotice : currentGameHudDialogueNotice());
  const hasNotice = Boolean(notice?.text);
  const isEditorPreview = !dialogue && !hasNotice && state.hudLayout.editMode === true;
  if (!dialogue && !hasNotice && !isEditorPreview) return null;
  const classes = ["node04Module--dialogue"];
  if (isEditorPreview) classes.push("node04Module--dialoguePreview");
  if (hasNotice && notice.tone === "error") classes.push("node04Module--dialogueError");
  if (hasNotice && notice.tone === "warning") classes.push("node04Module--dialogueWarning");
  const card = node04ModuleCard(module, classes.join(" "));
  card.style.width = Math.max(280, Math.min(900, num(module.widthPx, 520))) + "px";
  const head = document.createElement("div");
  head.className = "node04DialogueHead";
  if (module.showSpeaker !== false || hasNotice) {
    const speaker = document.createElement("strong");
    speaker.textContent = dialogue
      ? (dialogue.speakerName || dialogue.displayName || "Dialogue")
      : (isEditorPreview ? "Dialogue" : (notice.title || "Message"));
    head.appendChild(speaker);
  }
  if (!isEditorPreview && (dialogue || notice?.dismissible !== false)) {
    const close = document.createElement("button");
    close.type = "button";
    close.className = "node04CloseButton";
    close.dataset.node04Close = "1";
    close.textContent = "Close";
    head.appendChild(close);
  }
  const text = document.createElement("p");
  text.className = "node04DialogueText";
  text.textContent = dialogue
    ? (dialogue.text || "")
    : (isEditorPreview ? "Geen actieve dialoog" : (notice.text || ""));
  const choices = document.createElement("div");
  choices.className = "node04Choices";
  if (dialogue) {
    for (const choice of Array.isArray(dialogue.choices) ? dialogue.choices : []) {
      appendNode04ActionButton(choices, choice.label || "Continue", "node04:choose_dialogue", null, choice.questRef || null, {
        dialogueId: dialogue.dialogueId,
        entryId: dialogue.entryId,
        choiceId: choice.choiceId
      });
    }
  }
  card.append(head, text);
  if (choices.children.length) card.appendChild(choices);
  if (hasNotice && dialogue) {
    const noticeText = document.createElement("p");
    noticeText.className = notice.tone === "error"
      ? "node04DialogueNotice node04DialogueNotice--error"
      : (notice.tone === "warning" ? "node04DialogueNotice node04DialogueNotice--warning" : "node04DialogueNotice");
    noticeText.textContent = notice.text || "";
    card.appendChild(noticeText);
  }
  if (hasNotice && notice.action) {
    const actions = document.createElement("div");
    actions.className = "node04Actions";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "node04ActionButton";
    button.textContent = notice.actionLabel || "OK";
    if (String(notice.action).startsWith("node03:")) {
      button.dataset.node03Action = String(notice.action).replace(/^node03:/, "");
      button.disabled = state.node03.actionInFlight;
    } else if (String(notice.action).startsWith("node04:")) {
      button.dataset.node04Action = notice.action;
      button.disabled = state.node04.actionInFlight;
    }
    actions.appendChild(button);
    card.appendChild(actions);
  }
  return card;
}

function renderNode04Notifications(module, snapshot) {
  // Notifications/messages are routed through dialogue_hud instead of a separate panel.
  return null;
}

function renderNode04Module(module, snapshot) {
  if (module.nodeType === "quest_tracker_hud") return renderNode04QuestTracker(module, snapshot);
  if (module.nodeType === "dialogue_hud") return renderNode04Dialogue(module, snapshot);
  if (module.nodeType === "notification_hud") return renderNode04Notifications(module, snapshot);
  return null;
}

function renderNode04Hud() {
  if (gkHud) {
    if (!state.node04.snapshot) syncRuntimeTargets();
    gkHud.render();
    return;
  }
  const modules = node04Modules();
  const snapshot = state.node04.snapshot;
  const dialogueNotice = currentGameHudDialogueNotice();
  const hasDialogueContent = Boolean(state.node04.dialogue || dialogueNotice || state.hudLayout.editMode === true);
  if (!modules.length || (!snapshot && !hasDialogueContent)) {
    removeNode04Hud();
    syncRuntimeTargets();
    return;
  }
  // Signature includes the live snapshot (+ the bits of state.node04 the renderer
  // reads), not just the static module config, so a poll/action that returns
  // unchanged data is a true no-op. Without this, every call destroyed and
  // recreated every panel regardless of whether anything changed - with several
  // node types now sharing one dock, that made a persistent panel (e.g. the quest
  // tracker) visibly jump every poll as siblings got torn down and rebuilt around it.
  const signature = node04ModuleSignature(modules) + "|" + JSON.stringify(snapshot) + "|" + JSON.stringify({
    actionInFlight: state.node04.actionInFlight,
    lastError: state.node04.lastError,
    lastActionMessage: state.node04.lastActionMessage,
    dialogueNotice: gameHudDialogueNoticeSignature(dialogueNotice),
    dialogue: state.node04.dialogue,
    editMode: state.hudLayout.editMode === true
  });
  if (state.node04.elements && state.node04.signature === signature) return;
  if (state.node04.elements && isGameHudLayoutInteractionActive()) {
    deferGameHudPanelRender();
    return;
  }
  state.node04.elements = ensureGameHudRuntimeRoot();
  state.node04.signature = signature;
  beginGameHudFamilyRender("node04");
  for (const module of modules) {
    if (!snapshot && module.nodeType !== "dialogue_hud") continue;
    const node = renderNode04Module(module, snapshot || {});
    if (!node) continue;
    appendGameHudPanel("node04", module, node, defaultNode04Anchor(module.nodeType));
  }
  endGameHudFamilyRender("node04");
}

function scheduleNode04Poll() {
  if (state.node04.pollTimerId) return;
  state.node04.pollTimerId = window.setTimeout(async function () {
    state.node04.pollTimerId = 0;
    await loadNode04State({ silent: true });
    if (shouldLoadNode04State()) scheduleNode04Poll();
  }, 2500);
}

async function loadNode04State(options = {}) {
  if (!shouldLoadNode04State()) {
    removeNode04Hud();
    syncRuntimeTargets();
    return false;
  }
  if (state.node04.loadInFlight) return false;
  state.node04.loadInFlight = true;
  try {
    const response = await gameFetch("/api/game/node04/state", { headers: { Accept: "application/json" } });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return false;
    }
    const data = await response.json().catch(function () { return null; });
    if (!response.ok || !data || data.ok !== true) {
      state.node04.lastError = data?.message || "Questgegevens niet beschikbaar.";
      if (!options.silent) showHudError(state.node04.lastError);
      renderNode04Hud();
      return false;
    }
    state.node04.snapshot = data;
    state.node04.lastLoadedAt = performance.now();
    state.node04.lastError = "";
    if (state.minimapHud.elements) state.minimapHud.dirty = true;
    syncRuntimeTargets();
    renderNode03Hud();
    renderNode04Hud();
    scheduleNode04Poll();
    return true;
  } catch (error) {
    state.node04.lastError = String(error?.message || error || "Questgegevens laden mislukt.");
    if (!options.silent) showHudError(state.node04.lastError);
    renderNode04Hud();
    return false;
  } finally {
    state.node04.loadInFlight = false;
  }
}

async function runNode04Action(action, targetId, extra = {}) {
  const normalized = String(action || "").replace(/^node04:/, "");
  if (!normalized || state.node04.actionInFlight) return;
  if (isNode03Defeated()) {
    clearLocalMovementForDefeat({ force: true, sendStop: true });
    renderNode04Hud();
    return;
  }
  if (normalized === "close_dialogue") {
    closeNode04DialoguePanel();
    return;
  }
  if (action === "travel" || normalized === "travel") {
    await runNode03Action("travel", targetId);
    await loadNode04State({ silent: true });
    return;
  }
  const currentTarget = node04TargetWithClientRange(node04TargetById(targetId));
  if (currentTarget?.instanceId && currentTarget.available !== false && currentTarget.inRange === false && Number.isFinite(Number(currentTarget.x)) && Number.isFinite(Number(currentTarget.z))) {
    setNode03PendingTargetAction(action, currentTarget);
    const started = startClickToMoveTarget(num(currentTarget.x, 0), num(currentTarget.z, 0), "node04-target", { arrivalRadius: targetArrivalRadius(currentTarget) });
    state.node04.lastActionMessage = started
      ? "Loop naar " + (currentTarget.displayName || "quest target") + "."
      : (currentTarget.displayName || "Quest target") + " is buiten range.";
    showGameHudDialogueNotice(state.node04.lastActionMessage, { title: "Melding" });
    renderNode04Hud();
    return;
  }
  if (normalized === "move_marker") {
    if (currentTarget && Number.isFinite(Number(currentTarget.x)) && Number.isFinite(Number(currentTarget.z))) {
      startClickToMoveTarget(num(currentTarget.x, 0), num(currentTarget.z, 0), "node04-marker");
    }
    return;
  }
  state.node04.actionInFlight = true;
  state.node04.lastError = "";
  renderNode04Hud();
  try {
    const response = await gameFetch("/api/game/node04/action", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        action: normalized,
        targetId: currentTarget?.targetId || targetId || null,
        questId: extra.questId || currentTarget?.questId || state.node04.snapshot?.trackedQuest?.questId || null,
        dialogueId: extra.dialogueId || currentTarget?.dialogueId || null,
        entryId: extra.entryId || null,
        choiceId: extra.choiceId || null,
        operationId: "node04:" + state.net.clientSessionId + ":" + Date.now() + ":" + Math.random().toString(36).slice(2, 8)
      })
    });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return;
    }
    const data = await response.json().catch(function () { return null; });
    if (!response.ok || !data || data.ok !== true) {
      state.node04.lastError = data?.message || "Questactie mislukt.";
      showHudError(state.node04.lastError);
      return;
    }
    state.node04.lastActionMessage = data.message || "";
    keepNewestActionMessage("node04");
    if (state.node04.lastActionMessage) showGameHudDialogueNotice(state.node04.lastActionMessage, { title: "Melding" });
    if (Object.prototype.hasOwnProperty.call(data, "dialogue")) state.node04.dialogue = data.dialogue || null;
    if (data.snapshot) {
      state.node04.snapshot = data.snapshot;
      if (state.minimapHud.elements) state.minimapHud.dirty = true;
      syncRuntimeTargets();
    }
    renderNode03Hud();
    renderNode04Hud();
  } catch (error) {
    state.node04.lastError = String(error?.message || error || "Questactie mislukt.");
    showHudError(state.node04.lastError);
  } finally {
    state.node04.actionInFlight = false;
    await loadNode04State({ silent: true });
    await loadNode03State({ silent: true });
  }
}

// ---- NODE-05 runtime HUD: economy, crafting, party, market and mail ----

function node05Modules() {
  const snapshotModules = Array.isArray(state.node05.snapshot?.ui?.modules) ? state.node05.snapshot.ui.modules : null;
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const projectModules = Array.isArray(project?.ui?.modules) ? project.ui.modules : [];
  const modules = snapshotModules || projectModules;
  return modules.filter(function (module) {
    return module && NODE05_HUD_TYPES.has(module.nodeType);
  });
}

function shouldLoadNode05State() {
  // Fase 8b: winkel, ruilen, markt en post lopen allemaal via node05, dus de game houdt dit altijd bij.
  return true;
}

function node05ModuleSignature(modules) {
  return JSON.stringify(modules.map(function (module) {
    return {
      nodeType: module.nodeType,
      moduleId: module.moduleId,
      anchor: module.anchor,
      maxOffers: module.maxOffers,
      maxRecipes: module.maxRecipes,
      pageSize: module.pageSize,
      maxMessages: module.maxMessages,
      showInvite: module.showInvite,
      showJobs: module.showJobs,
      showMyOrders: module.showMyOrders,
      showClaimAll: module.showClaimAll
    };
  }));
}

function defaultNode05Anchor(nodeType) {
  return NODE05_DEFAULT_HUD_ANCHORS[nodeType] || "center";
}

function removeNode05Hud() {
  clearGameHudFamily("node05");
  state.node05.elements = null;
  state.node05.signature = "";
}

function node05ModuleCard(module, className) {
  const node = document.createElement("div");
  node.className = "node05Module " + className;
  node.dataset.moduleId = module.moduleId || module.nodeType || "";
  return node;
}

function appendNode05Title(card, title) {
  const node = document.createElement("div");
  node.className = "node05Title";
  node.textContent = title;
  card.appendChild(node);
  return node;
}

function appendNode05Empty(card, text) {
  const node = document.createElement("p");
  node.className = "node05Empty";
  node.textContent = text;
  card.appendChild(node);
  return node;
}

function appendNode05Status(card) {
  // Node05 status/errors are routed through dialogue_hud instead of each Node05 panel.
}

function node05CurrencyLabel(amount, currencyName) {
  return node03FormatNumber(amount || 0) + (currencyName ? " " + currencyName : "");
}

function node05DistanceLabel(target) {
  if (!target) return "";
  const parts = [];
  if (target.distance !== null && target.distance !== undefined) parts.push(node03FormatNumber(target.distance) + "m");
  parts.push(target.inRange === false ? "out of range" : "in range");
  return parts.join(" - ");
}

function node05ServiceInstanceId(target) {
  if (!target) return "";
  return "node05:" + String(target.kind || target.targetKind || "service") + ":" + String(target.id || target.targetId || "");
}

function node05ClientDistance(target) {
  if (!target || !state.position) return null;
  if (!Number.isFinite(Number(target.x)) || !Number.isFinite(Number(target.z))) return null;
  return Math.hypot(num(state.position.x, 0) - num(target.x, 0), num(state.position.z, 0) - num(target.z, 0));
}

function node05TargetWithClientRange(target) {
  if (!target) return null;
  target = withWalkingNpc(target);
  const distance = node05ClientDistance(target);
  if (distance === null) return target;
  const range = Math.max(0, num(target.range, 0));
  const radius = Math.max(0, num(target.radius, 0));
  return Object.assign({}, target, {
    distance: round(distance),
    inRange: distance <= range + radius
  });
}

function node05CraftingStations() {
  const stations = Array.isArray(state.node05.snapshot?.crafting?.stations) ? state.node05.snapshot.crafting.stations : [];
  return stations.map(function (station) {
    return node05TargetWithClientRange(Object.assign({
      kind: "crafting",
      targetKind: "crafting",
      id: station.stationId,
      targetId: station.stationId,
      label: station.linkedEntity?.label || station.displayName || station.stationId,
      prompt: station.interactionPrompt || "Craft"
    }, station));
  }).filter(Boolean);
}

function node05Vendors() {
  const vendors = Array.isArray(state.node05.snapshot?.vendors?.vendors) ? state.node05.snapshot.vendors.vendors : [];
  return vendors.map(function (vendor) {
    return node05TargetWithClientRange(Object.assign({
      kind: "vendor",
      targetKind: "vendor",
      id: vendor.vendorId,
      targetId: vendor.vendorId,
      label: vendor.linkedEntity?.label || vendor.displayName || vendor.vendorId,
      prompt: vendor.interactionPrompt || "Trade"
    }, vendor));
  }).filter(Boolean);
}

function node05MarketAccesses() {
  const accesses = Array.isArray(state.node05.snapshot?.market?.accesses) ? state.node05.snapshot.market.accesses : [];
  return accesses.map(function (access) {
    return node05TargetWithClientRange(Object.assign({
      kind: "market",
      targetKind: "market",
      id: access.marketAccessId,
      targetId: access.marketAccessId,
      label: access.linkedEntity?.label || access.marketAccessId,
      prompt: access.interactionPrompt || "Market"
    }, access));
  }).filter(Boolean);
}

function node05Nearest(entries) {
  return entries.slice().sort(function (left, right) {
    if (left.inRange !== right.inRange) return left.inRange ? -1 : 1;
    return num(left.distance, 999999) - num(right.distance, 999999);
  })[0] || null;
}

function node05RuntimeTargetsForScene() {
  const targets = node05CraftingStations().concat(node05Vendors(), node05MarketAccesses());
  return targets.map(function (target) {
    return Object.assign({}, target, {
      instanceId: node05ServiceInstanceId(target),
      entityKind: "service",
      available: true,
      action: "node05:focus_service",
      displayName: target.label || target.id,
      prompt: target.inRange === false ? "Move" : (target.prompt || "Use"),
      radius: 0,
      // De NPC zelf is het klikdoel (praten); winkel en crafting staan in hun venster.
      // Kleinste klikvlak: anders pakt een klik in de buurt van de NPC dit onzichtbare doel en loop je terug.
      // Fase 9: een model als werkplek (aambeeld) heeft geen NPC om op te klikken: dan het model zelf (clickRadius uit de build).
      clickRadius: num(target.clickRadius, 0) > 0 ? num(target.clickRadius, 0.4) : 0.4,
      renderBody: false
    });
  });
}

function node05TargetById(targetId) {
  const id = String(targetId || "").trim();
  if (!id) return null;
  return node05RuntimeTargetsForScene().find(function (target) {
    return String(target.instanceId || "") === id || String(target.targetId || "") === id || String(target.id || "") === id;
  }) || null;
}

function appendNode05ActionButton(parent, label, action, payload = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "node05ActionButton";
  button.dataset.node05Action = action;
  const datasetMap = {
    targetId: "node05TargetId",
    stationId: "node05StationId",
    recipeId: "node05RecipeId",
    jobId: "node05JobId",
    vendorId: "node05VendorId",
    offerId: "node05OfferId",
    orderId: "node05OrderId",
    mailId: "node05MailId",
    inviteId: "node05InviteId",
    targetPlayerId: "node05TargetPlayerId",
    itemId: "node05ItemId",
    currencyId: "node05CurrencyId",
    quantity: "node05Quantity",
    unitPriceMinor: "node05UnitPriceMinor"
  };
  for (const [key, dataKey] of Object.entries(datasetMap)) {
    if (payload[key] !== null && payload[key] !== undefined && payload[key] !== "") button.dataset[dataKey] = String(payload[key]);
  }
  button.textContent = label;
  button.disabled = state.node05.actionInFlight || payload.disabled === true;
  parent.appendChild(button);
  return button;
}

function appendNode05MoveButton(parent, target, label = "Move") {
  if (!target) return null;
  return appendNode05ActionButton(parent, label, "node05:move_target", { targetId: node05ServiceInstanceId(target) });
}

function renderNode05Party(module, snapshot) {
  const card = node05ModuleCard(module, "node05Module--party");
  appendNode05Title(card, "Party");
  const partySnapshot = snapshot.party || {};
  const party = partySnapshot.party || null;
  const invites = Array.isArray(partySnapshot.invites) ? partySnapshot.invites : [];
  const onlinePlayers = Array.isArray(partySnapshot.onlinePlayers) ? partySnapshot.onlinePlayers : [];

  const actions = document.createElement("div");
  actions.className = "node05Actions";
  if (!party) {
    appendNode05Empty(card, "Geen party");
    appendNode05ActionButton(actions, "Create", "party_create");
  } else {
    const list = document.createElement("div");
    list.className = "node05List";
    for (const member of Array.isArray(party.members) ? party.members : []) {
      const row = document.createElement("div");
      row.className = "node05Row";
      const body = document.createElement("div");
      body.className = "node05RowBody";
      const name = document.createElement("strong");
      name.textContent = member.displayName || member.playerId;
      const meta = document.createElement("span");
      meta.textContent = (member.role || "member") + " - " + (member.online ? "online" : "offline");
      body.append(name, meta);
      row.appendChild(body);
      list.appendChild(row);
    }
    card.appendChild(list);
    appendNode05ActionButton(actions, "Leave", "party_leave");
  }
  if (actions.children.length) card.appendChild(actions);

  if (invites.length) {
    const title = document.createElement("div");
    title.className = "node05SubTitle";
    title.textContent = "Invites";
    card.appendChild(title);
    for (const invite of invites) {
      const row = document.createElement("div");
      row.className = "node05Row";
      const body = document.createElement("div");
      body.className = "node05RowBody";
      const name = document.createElement("strong");
      name.textContent = invite.inviterName || invite.inviterPlayerId;
      const meta = document.createElement("span");
      meta.textContent = "party invite";
      body.append(name, meta);
      const rowActions = document.createElement("div");
      rowActions.className = "node05InlineActions";
      appendNode05ActionButton(rowActions, "Accept", "party_accept", { mailId: null, targetId: null, orderId: null, jobId: null, inviteId: invite.inviteId });
      const button = rowActions.querySelector("[data-node05-action]");
      if (button) button.dataset.node05InviteId = invite.inviteId;
      row.append(body, rowActions);
      card.appendChild(row);
    }
  }

  if (module.showInvite !== false) {
    const title = document.createElement("div");
    title.className = "node05SubTitle";
    title.textContent = "Online";
    card.appendChild(title);
    if (!onlinePlayers.length) {
      appendNode05Empty(card, "Geen andere online spelers");
    }
    for (const player of onlinePlayers.slice(0, 5)) {
      const row = document.createElement("div");
      row.className = "node05Row";
      const body = document.createElement("div");
      body.className = "node05RowBody";
      const name = document.createElement("strong");
      name.textContent = player.displayName || player.playerId;
      const meta = document.createElement("span");
      meta.textContent = player.zoneId || "online";
      body.append(name, meta);
      const rowActions = document.createElement("div");
      rowActions.className = "node05InlineActions";
      appendNode05ActionButton(rowActions, "Invite", "party_invite", { targetPlayerId: player.playerId });
      row.append(body, rowActions);
      card.appendChild(row);
    }
  }
  appendNode05Status(card);
  return card;
}

function renderNode05Crafting(module, snapshot) {
  const card = node05ModuleCard(module, "node05Module--crafting");
  appendNode05Title(card, "Crafting");
  const station = node05Nearest(node05CraftingStations());
  if (!station) {
    appendNode05Empty(card, "Geen crafting station in deze zone");
    appendNode05Status(card);
    return card;
  }
  const stationLine = document.createElement("p");
  stationLine.className = "node05Meta";
  stationLine.textContent = (station.label || station.stationId) + " - " + node05DistanceLabel(station);
  card.appendChild(stationLine);
  if (station.inRange === false) {
    const actions = document.createElement("div");
    actions.className = "node05Actions";
    appendNode05MoveButton(actions, station);
    card.appendChild(actions);
  }
  const recipes = Array.isArray(station.recipes) ? station.recipes.slice(0, Math.max(1, Math.min(20, num(module.maxRecipes, 8)))) : [];
  if (!recipes.length) appendNode05Empty(card, "Geen recipes");
  for (const recipe of recipes) {
    const row = document.createElement("div");
    row.className = "node05Row node05Row--stack";
    const body = document.createElement("div");
    body.className = "node05RowBody";
    const name = document.createElement("strong");
    name.textContent = recipe.displayName || recipe.recipeId;
    const ingredients = document.createElement("span");
    ingredients.textContent = (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).map(function (ingredient) {
      return (ingredient.displayName || ingredient.itemRef || ingredient.currencyRef || "Ingredient") + " " + node03FormatNumber(ingredient.owned || 0) + "/" + node03FormatNumber(ingredient.required || 1);
    }).join(", ") || "no inputs";
    const outputs = document.createElement("span");
    outputs.textContent = "-> " + ((Array.isArray(recipe.outputs) ? recipe.outputs : []).map(function (output) {
      return node03FormatNumber(output.amount || output.amountMinor || 0) + " " + (output.displayName || output.itemId || output.currencyId);
    }).join(", ") || "output");
    body.append(name, ingredients, outputs);
    const rowActions = document.createElement("div");
    rowActions.className = "node05InlineActions";
    if (station.inRange === false) {
      appendNode05MoveButton(rowActions, station);
    } else {
      appendNode05ActionButton(rowActions, "Craft", "craft", {
        stationId: station.stationId,
        recipeId: recipe.recipeId,
        disabled: !recipe.canCraft
      });
    }
    row.append(body, rowActions);
    card.appendChild(row);
  }
  if (module.showJobs !== false) {
    const jobs = Array.isArray(snapshot.crafting?.jobs) ? snapshot.crafting.jobs : [];
    if (jobs.length) {
      const title = document.createElement("div");
      title.className = "node05SubTitle";
      title.textContent = "Jobs";
      card.appendChild(title);
      for (const job of jobs.slice(0, 4)) {
        const row = document.createElement("div");
        row.className = "node05Row";
        const body = document.createElement("div");
        body.className = "node05RowBody";
        const name = document.createElement("strong");
        name.textContent = job.recipeId;
        const meta = document.createElement("span");
        meta.textContent = job.state + (job.canClaim ? " - ready" : "");
        body.append(name, meta);
        const rowActions = document.createElement("div");
        rowActions.className = "node05InlineActions";
        appendNode05ActionButton(rowActions, "Claim", "crafting:claim", { jobId: job.jobId, disabled: !job.canClaim });
        row.append(body, rowActions);
        card.appendChild(row);
      }
    }
  }
  appendNode05Status(card);
  return card;
}

function renderNode05Vendor(module) {
  const card = node05ModuleCard(module, "node05Module--vendor");
  appendNode05Title(card, "Vendor");
  const vendor = node05Nearest(node05Vendors());
  if (!vendor) {
    appendNode05Empty(card, "Geen vendor in deze zone");
    appendNode05Status(card);
    return card;
  }
  const meta = document.createElement("p");
  meta.className = "node05Meta";
  meta.textContent = (vendor.label || vendor.displayName || vendor.vendorId) + " - " + node05DistanceLabel(vendor);
  card.appendChild(meta);
  if (vendor.inRange === false) {
    const actions = document.createElement("div");
    actions.className = "node05Actions";
    appendNode05MoveButton(actions, vendor);
    card.appendChild(actions);
  }
  const offers = Array.isArray(vendor.offers) ? vendor.offers.slice(0, Math.max(1, Math.min(30, num(module.maxOffers, 8)))) : [];
  if (!offers.length) appendNode05Empty(card, "Geen offers");
  for (const offer of offers) {
    const row = document.createElement("div");
    row.className = "node05Row";
    const body = document.createElement("div");
    body.className = "node05RowBody";
    const name = document.createElement("strong");
    name.textContent = offer.displayName || offer.itemRef;
    const parts = [];
    if (["sell_to_player", "both"].includes(offer.mode)) parts.push("buy " + node05CurrencyLabel(offer.sellPriceMinor, offer.sellCurrencyRef));
    if (["buy_from_player", "both"].includes(offer.mode)) parts.push("sell " + node05CurrencyLabel(offer.buyPriceMinor, offer.buyCurrencyRef));
    if (offer.owned) parts.push("own " + node03FormatNumber(offer.owned));
    if (offer.stock !== null && offer.stock !== undefined) parts.push("stock " + node03FormatNumber(offer.stock));
    const detail = document.createElement("span");
    detail.textContent = parts.join(" - ") || offer.mode;
    body.append(name, detail);
    const rowActions = document.createElement("div");
    rowActions.className = "node05InlineActions";
    if (vendor.inRange === false) {
      appendNode05MoveButton(rowActions, vendor);
    } else {
      if (["sell_to_player", "both"].includes(offer.mode)) {
        appendNode05ActionButton(rowActions, "Buy", "vendor_buy", {
          vendorId: vendor.vendorId,
          offerId: offer.offerId,
          quantity: 1,
          disabled: !offer.canBuy
        });
      }
      if (module.showSellTab !== false && ["buy_from_player", "both"].includes(offer.mode)) {
        appendNode05ActionButton(rowActions, "Sell", "vendor_sell", {
          vendorId: vendor.vendorId,
          offerId: offer.offerId,
          quantity: 1,
          disabled: !offer.canSell
        });
      }
    }
    row.append(body, rowActions);
    card.appendChild(row);
  }
  appendNode05Status(card);
  return card;
}

function renderNode05Market(module, snapshot) {
  const card = node05ModuleCard(module, "node05Module--market");
  appendNode05Title(card, "Market");
  const access = node05Nearest(node05MarketAccesses());
  const hasRemoteAccess = access?.remoteAccessAllowed === true;
  const canAccess = !access || hasRemoteAccess || access.inRange !== false;
  if (access) {
    const meta = document.createElement("p");
    meta.className = "node05Meta";
    meta.textContent = (access.label || access.marketAccessId) + " - " + (hasRemoteAccess ? "remote" : node05DistanceLabel(access));
    card.appendChild(meta);
    if (!canAccess) {
      const actions = document.createElement("div");
      actions.className = "node05Actions";
      appendNode05MoveButton(actions, access);
      card.appendChild(actions);
    }
  } else {
    appendNode05Empty(card, "Geen market board in deze zone");
  }

  const sellable = Array.isArray(snapshot.market?.sellableItems) ? snapshot.market.sellableItems.slice(0, 4) : [];
  if (sellable.length) {
    const title = document.createElement("div");
    title.className = "node05SubTitle";
    title.textContent = "Sell";
    card.appendChild(title);
    for (const item of sellable) {
      const row = document.createElement("div");
      row.className = "node05Row";
      const body = document.createElement("div");
      body.className = "node05RowBody";
      const name = document.createElement("strong");
      name.textContent = item.displayName || item.itemId;
      const detail = document.createElement("span");
      detail.textContent = "own " + node03FormatNumber(item.quantity) + " - price " + node03FormatNumber(item.suggestedPriceMinor || 1);
      body.append(name, detail);
      const rowActions = document.createElement("div");
      rowActions.className = "node05InlineActions";
      appendNode05ActionButton(rowActions, "List", "market_list", {
        itemId: item.itemId,
        quantity: 1,
        unitPriceMinor: item.suggestedPriceMinor || 1,
        disabled: !canAccess
      });
      row.append(body, rowActions);
      card.appendChild(row);
    }
  }

  const orders = Array.isArray(snapshot.market?.orders) ? snapshot.market.orders.slice(0, Math.max(1, Math.min(30, num(module.pageSize, 8)))) : [];
  const visibleOrders = orders.filter(function (order) { return !order.mine; });
  if (visibleOrders.length) {
    const title = document.createElement("div");
    title.className = "node05SubTitle";
    title.textContent = "Buy";
    card.appendChild(title);
    for (const order of visibleOrders) {
      const row = document.createElement("div");
      row.className = "node05Row";
      const body = document.createElement("div");
      body.className = "node05RowBody";
      const name = document.createElement("strong");
      name.textContent = order.displayName || order.itemId;
      const detail = document.createElement("span");
      detail.textContent = node03FormatNumber(order.quantityRemaining) + "x - " + node05CurrencyLabel(order.unitPriceMinor, order.currencyName);
      body.append(name, detail);
      const rowActions = document.createElement("div");
      rowActions.className = "node05InlineActions";
      appendNode05ActionButton(rowActions, "Buy", "market_buy", {
        orderId: order.orderId,
        quantity: 1,
        disabled: !canAccess
      });
      row.append(body, rowActions);
      card.appendChild(row);
    }
  }

  if (module.showMyOrders !== false) {
    const mine = Array.isArray(snapshot.market?.myOrders) ? snapshot.market.myOrders : [];
    if (mine.length) {
      const title = document.createElement("div");
      title.className = "node05SubTitle";
      title.textContent = "My Orders";
      card.appendChild(title);
      for (const order of mine.slice(0, 4)) {
        const row = document.createElement("div");
        row.className = "node05Row";
        const body = document.createElement("div");
        body.className = "node05RowBody";
        const name = document.createElement("strong");
        name.textContent = order.displayName || order.itemId;
        const detail = document.createElement("span");
        detail.textContent = node03FormatNumber(order.quantityRemaining) + "x listed";
        body.append(name, detail);
        const rowActions = document.createElement("div");
        rowActions.className = "node05InlineActions";
        appendNode05ActionButton(rowActions, "Cancel", "market_cancel", { orderId: order.orderId });
        row.append(body, rowActions);
        card.appendChild(row);
      }
    }
  }
  if (!sellable.length && !visibleOrders.length) appendNode05Empty(card, "Geen market items");
  appendNode05Status(card);
  return card;
}

function renderNode05Mail(module, snapshot) {
  const card = node05ModuleCard(module, "node05Module--mail");
  appendNode05Title(card, "Mail");
  const messages = Array.isArray(snapshot.mail?.messages) ? snapshot.mail.messages.slice(0, Math.max(1, Math.min(30, num(module.maxMessages, 5)))) : [];
  const claimable = messages.some(function (message) { return message.canClaim; });
  if (module.showClaimAll !== false && claimable) {
    const actions = document.createElement("div");
    actions.className = "node05Actions";
    appendNode05ActionButton(actions, "Claim all", "mail_claim_all");
    card.appendChild(actions);
  }
  if (!messages.length) {
    appendNode05Empty(card, "Geen mail");
    appendNode05Status(card);
    return card;
  }
  for (const message of messages) {
    const row = document.createElement("div");
    row.className = "node05Row node05Row--stack";
    const body = document.createElement("div");
    body.className = "node05RowBody";
    const subject = document.createElement("strong");
    subject.textContent = message.subject || message.mailType || "Mail";
    const attachments = document.createElement("span");
    attachments.textContent = (Array.isArray(message.attachments) ? message.attachments : []).filter(function (attachment) {
      return attachment.state === "available";
    }).map(function (attachment) {
      return node03FormatNumber(attachment.quantityMinor || 0) + " " + (attachment.displayName || attachment.assetId);
    }).join(", ") || message.state;
    body.append(subject, attachments);
    const rowActions = document.createElement("div");
    rowActions.className = "node05InlineActions";
    appendNode05ActionButton(rowActions, "Claim", "mail_claim", { mailId: message.mailId, disabled: !message.canClaim });
    row.append(body, rowActions);
    card.appendChild(row);
  }
  appendNode05Status(card);
  return card;
}

function renderNode05Trade(module, snapshot) {
  const card = node05ModuleCard(module, "node05Module--trade");
  appendNode05Title(card, "Trade");
  const sessions = Array.isArray(snapshot.trade?.sessions) ? snapshot.trade.sessions : [];
  if (!sessions.length) {
    appendNode05Empty(card, snapshot.trade?.message || "Geen actieve trade");
    appendNode05Status(card);
    return card;
  }
  for (const session of sessions) {
    const row = document.createElement("div");
    row.className = "node05Row";
    const body = document.createElement("div");
    body.className = "node05RowBody";
    const name = document.createElement("strong");
    name.textContent = session.tradeId;
    const meta = document.createElement("span");
    meta.textContent = session.state;
    body.append(name, meta);
    row.appendChild(body);
    card.appendChild(row);
  }
  appendNode05Status(card);
  return card;
}

function renderNode05Module(module, snapshot) {
  if (module.nodeType === "party_hud") return renderNode05Party(module, snapshot);
  if (module.nodeType === "crafting_hud") return renderNode05Crafting(module, snapshot);
  if (module.nodeType === "vendor_hud") return renderNode05Vendor(module, snapshot);
  if (module.nodeType === "market_hud") return renderNode05Market(module, snapshot);
  if (module.nodeType === "mail_hud") return renderNode05Mail(module, snapshot);
  if (module.nodeType === "trade_hud") return renderNode05Trade(module, snapshot);
  return null;
}

function renderNode05Hud() {
  if (gkHud) {
    if (!state.node05.snapshot) syncRuntimeTargets();
    gkHud.render();
    return;
  }
  const modules = node05Modules();
  const snapshot = state.node05.snapshot;
  if (!modules.length || !snapshot) {
    removeNode05Hud();
    syncRuntimeTargets();
    return;
  }
  // See renderNode03Hud/renderNode04Hud: signature includes the live snapshot (+
  // the state.node05 bits the renderer reads), so an unchanged poll/action skips
  // the destroy+rebuild instead of always tearing down every panel.
  const signature = node05ModuleSignature(modules) + "|" + JSON.stringify(snapshot) + "|" + JSON.stringify({
    actionInFlight: state.node05.actionInFlight,
    lastError: state.node05.lastError,
    lastActionMessage: state.node05.lastActionMessage
  });
  if (!state.node05.elements || state.node05.signature !== signature) {
    if (state.node05.elements && isGameHudLayoutInteractionActive()) {
      deferGameHudPanelRender();
      syncRuntimeTargets();
      return;
    }
    state.node05.elements = ensureGameHudRuntimeRoot();
    state.node05.signature = signature;
    beginGameHudFamilyRender("node05");
    for (const module of modules) {
      const node = renderNode05Module(module, snapshot);
      if (!node) continue;
      appendGameHudPanel("node05", module, node, defaultNode05Anchor(module.nodeType));
    }
    endGameHudFamilyRender("node05");
  }
  syncRuntimeTargets();
}

function scheduleNode05Poll() {
  if (state.node05.pollTimerId) return;
  state.node05.pollTimerId = window.setTimeout(async function () {
    state.node05.pollTimerId = 0;
    await loadNode05State({ silent: true });
    if (shouldLoadNode05State()) scheduleNode05Poll();
  }, 3500);
}

async function loadNode05State(options = {}) {
  if (state.node05.loadInFlight) return false;
  state.node05.loadInFlight = true;
  try {
    const response = await gameFetch("/api/game/node05/state", { headers: { Accept: "application/json" } });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return false;
    }
    const data = await response.json().catch(function () { return null; });
    if (!response.ok || !data || data.ok !== true) {
      state.node05.lastError = data?.message || "Handelsgegevens niet beschikbaar.";
      if (!options.silent) showHudError(state.node05.lastError);
      renderNode05Hud();
      return false;
    }
    state.node05.snapshot = data;
    state.node05.lastLoadedAt = performance.now();
    state.node05.lastError = "";
    if (state.minimapHud.elements) state.minimapHud.dirty = true;
    syncRuntimeTargets();
    renderNode03Hud();
    renderNode04Hud();
    renderNode05Hud();
    if (shouldLoadNode05State()) scheduleNode05Poll();
    return true;
  } catch (error) {
    state.node05.lastError = String(error?.message || error || "Handelsgegevens laden mislukt.");
    if (!options.silent) showHudError(state.node05.lastError);
    renderNode05Hud();
    return false;
  } finally {
    state.node05.loadInFlight = false;
  }
}

function refreshNode05ClientRanges(now = performance.now(), options = {}) {
  if (!state.node05.snapshot) return;
  if (now - num(state.node05.lastRangeRenderAt, 0) < 350) return;
  state.node05.lastRangeRenderAt = now;
  if (options.deferRuntimeSync !== true) syncRuntimeTargets();
  return true;
}

let gameplayRangesAt = -Infinity;
function refreshGameplayClientRanges(now = performance.now()) {
  // All three systems feed the same runtime target collection. During movement
  // they used to rebuild it independently in one frame (200/250/350 ms).
  // Laptop (Kevin 21-12): die drie klokken liepen uit de pas, dus bij een traag beeld werd de lijst bijna elk beeld opnieuw
  // gemaakt. Nu 1 klok: alle drie tegelijk, hooguit 4 keer per seconde.
  if (now - gameplayRangesAt >= 250) {
    gameplayRangesAt = now;
    const options = { deferRuntimeSync: true };
    state.node03.lastRangeRenderAt = 0;
    state.node04.lastRangeRenderAt = 0;
    state.node05.lastRangeRenderAt = 0;
    const node03Due = refreshNode03ClientRanges(now, options) === true;
    const node04Due = refreshNode04ClientRanges(now, options) === true;
    const node05Due = refreshNode05ClientRanges(now, options) === true;
    if (node03Due || node04Due || node05Due) syncRuntimeTargets();
  }
  maybeRunPendingNode03TargetAction("gameplay-range");
  maybeOpenPendingPortal(now);
  maybeReadPendingLore(now);
  maybeNpcChatter(now);
}

// Werkbank Fase 10: een NPC zegt soms een praatje (ballon boven zijn hoofd) als je binnen 12 m bent, om de 25-50 s.
// Niet tijdens een gesprek of in de winkel. Alleen in je eigen game (geen serverwerk).
const npcChatterState = { checkAt: 0, next: new Map() };
// Werkbank Fase 10 (Kevin 16-11): geluid van lopende NPC's en vliegers, 4× per seconde bijgewerkt. Uit met Muziek en geluid.
var worldSoundsPlayer = null;
var worldSoundsAt = 0;
let assetAudioVolumes = {};
let assetAudioVolumesSignature = "";
function assetAudioGain(url) {
  try {
    const value = assetAudioVolumes[new URL(url, window.location.href).pathname];
    return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
  } catch { return 1; }
}
function applyAssetAudioVolumes(volumes) {
  if (!volumes || typeof volumes !== "object" || Array.isArray(volumes)) return;
  const signature = JSON.stringify(volumes);
  if (signature === assetAudioVolumesSignature) return;
  assetAudioVolumes = volumes;
  assetAudioVolumesSignature = signature;
  worldSpatial.music?.refreshVolume();
  worldSoundsPlayer?.refreshVolume();
}
// Audio ronde 1 (Kevin 20-12): korte geluiden (stappen, geraakt, sterven, aanval, vaardigheden) via WebAudio.
// Uit met Muziek en geluid; hard/zacht met het schuifje Effecten. Profielen en geluiden komen uit world.sfx.
// Audio A4: vier schuifjes (Muziek, Effecten, Omgeving, Knoppen): keuze van de speler, anders de standaard uit de editor.
const AUDIO_VOLUME_KEYS = { music: ["musicVolumePct", 45], effects: ["soundVolumePct", 50], ambient: ["ambientVolumePct", 50], ui: ["uiVolumePct", 50] };
function audioVolume(name) {
  const [key, fallback] = AUDIO_VOLUME_KEYS[name];
  return Math.max(0, Math.min(100, Number(worldSpatial[key] ?? state.gameWorld?.audio?.[key] ?? fallback))) / 100;
}
let gameSfxPlayer = null;
let gameSfxPreloaded = null;
function gameSfx() {
  if (!gameSfxPlayer) {
    gameSfxPlayer = createGameSfx({ getAssetGain: assetAudioGain, maxVoices: 10,
      volume: audioVolume("effects"), uiVolume: audioVolume("ui"), muted: worldSpatial.musicMuted === true });
    const unlock = function () { gameSfxPlayer.unlock(); preloadGameSfx(); };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
  }
  return gameSfxPlayer;
}
function preloadGameSfx() {
  const sfx = state.gameWorld?.sfx || null;
  if (!sfx || sfx === gameSfxPreloaded) return sfx;
  gameSfxPreloaded = sfx;
  gameSfx().preload(sfxUrls(sfx));
  return sfx;
}
// Audio A4: knopgeluid ("click", "open", "close" of "deny"); de HUD zegt wanneer. Geen bestanden in die rij = stil.
function playUiSound(kind) {
  const ui = preloadGameSfx()?.ui || null;
  const list = ui?.rows?.[kind];
  if (list?.length) gameSfx().play(list, { volumePct: ui.volumePct, variationPct: ui.variationPct, bus: "ui" }, null, "ui:" + kind);
}
// Kevin 22-12: "pickup" (iets in je tas), "level" of "quest": schuifje Effecten, ook midden in een druk gevecht.
// Een item met een eigen Geluid bij oppakken gaat voor de rij Item oppakken.
function playMomentSound(kind, itemIds = []) {
  const sfx = preloadGameSfx();
  if (!sfx) return;
  const own = kind === "pickup" ? itemIds.map(function (itemId) { return sfx.items?.[itemId]; }).find(function (ref) { return sfx.sounds?.[ref]?.files?.length; }) : null;
  const sound = own ? sfx.sounds[own] : sfx.ui;
  const list = own ? sound.files : sfx.ui?.rows?.[kind];
  if (list?.length) gameSfx().play(list, { volumePct: sound.volumePct, variationPct: sound.variationPct, always: true }, null, own || "ui:" + kind);
}
function sfxListener(at) {
  const here = state.predictedPosition;
  if (!here) return null;
  return { x: Number(here.x) || 0, y: Number.isFinite(Number(here.y)) ? Number(here.y) : Number(at?.y) || 0, z: Number(here.z) || 0 };
}
// De runtime meldt een stap of actie (stap, geraakt, sterven, aanval, spreuk, blokken, rollen, verdoofd).
function onCharacterSound(event) {
  const sfx = preloadGameSfx();
  if (!sfx || !event) return;
  // Kevin 21-12: blokken klinkt pas als er echt een klap op het schild komt (bl in het aanval-bericht), niet bij Q.
  if (event.state === "block" && !event.fromEvent) return;
  const key = String(event.key || "");
  const who = key === "self" ? { modelAssetId: event.modelAssetId, fallbackModelAssetId: state.gameWorld?.player?.modelAssetId || null }
    : key.startsWith("player:") || !key ? { modelAssetId: event.modelAssetId }
      : Object.assign({ modelAssetId: event.modelAssetId }, actorPresentation.soundIdentity(key));
  const profile = sfxProfileFor(sfx, who);
  let list = profile?.rows?.[event.state];
  // Audio A2 (Kevin 22-12): stappen klinken naar de 👣 ondergrond onder de voet (lege rij = de gewone stappen).
  if (event.state === "step" && profile?.surfaces) {
    const surface = stepSurfaceAt(sfx.ground || null, event, {
      walks: state.gameWorld?.collision?.walkableSurfaces || [],
      floors: state.gameWorld?.indoorFloors || [],
      waters: state.gameWorld?.terrain?.water || [],
      paintAt: function (x, z) { const pf = state.runtime?.terrainPaintfield?.(); return pf ? terrainPaintAt(pf, x, z) : null; },
      inPolygon: pointInPolygon2D,
      inFloor: function (floor, x, z) {
        const outline = Array.isArray(floor?.outline) ? floor.outline.map(function (point) { return { x: Number(point?.[0]), z: Number(point?.[1]) }; }) : [];
        return pointInPolygon2D(x, z, outline);
      },
      inWater: waterContains
    });
    if (surface && profile.surfaces[surface]?.length) list = profile.surfaces[surface];
  }
  if (!list || !list.length) return;
  gameSfx().play(list, profile, { at: event, listener: sfxListener(event) }, (profile.name || "") + ":" + event.state);
}
// Vaardigheid: geluid bij start (meteen), bij de klap (Moment van de klap) en bij raak (als het doel geraakt is).
function playAbilitySounds(abilityId, fromKey, toKey, options = {}) {
  const sfx = preloadGameSfx();
  const entry = sfx && abilityId ? sfx.abilities?.[abilityId] : null;
  if (!entry || !state.runtime || typeof state.runtime.characterPoint !== "function") return;
  const play = function (moment, key) {
    const sound = entry[moment] ? sfx.sounds?.[entry[moment]] : null;
    const at = key ? state.runtime.characterPoint(key) : null;
    if (sound && sound.files?.length && at) gameSfx().play(sound.files, sound, { at, listener: sfxListener(at) }, entry[moment]);
  };
  const releaseMs = Math.max(0, Number(options.releaseMs) || 0);
  // Kevin 21-12: 🎬 Tijdlijn: elk geluid op zijn eigen tijd (ms vanaf het begin van de animatie); leeg = start op 0,
  // zwaai op het Moment van de klap, raak als het doel geraakt is (bij een schot of spreuk na de vlucht).
  const at = entry.at || {};
  const later = (ms, fn) => { if (ms > 0) window.setTimeout(fn, ms); else fn(); };
  if (entry.start) later(Math.max(0, Number(at.start) || 0), () => play("start", fromKey));
  if (entry.release) later(Number.isFinite(Number(at.release)) ? Math.max(0, Number(at.release)) : releaseMs, () => play("release", fromKey));
  if (entry.hit && toKey && options.hit !== false) {
    const shift = Number.isFinite(Number(at.hit)) ? Number(at.hit) - releaseMs : 0;
    later(Math.max(0, releaseMs + Math.max(0, Number(options.impactMs) || 0) + shift), () => play("hit", toKey));
  }
}

function worldSounds() {
  if (!worldSoundsPlayer) worldSoundsPlayer = createWorldSounds({ getAssetGain: assetAudioGain, maxPlaying: 4, range: 25, createAudio: function (url) { return gameSfx().clip(url); }, volume: audioVolume("ambient"), muted: worldSpatial.musicMuted === true });
  return worldSoundsPlayer;
}
function maybeWorldSounds(now = performance.now()) {
  if (now < worldSoundsAt) return;
  worldSoundsAt = now + 250;
  const here = state.predictedPosition;
  const listener = here ? { x: Number(here.x) || 0, y: Number(here.y) || 0, z: Number(here.z) || 0 } : null;
  const flyers = state.runtime && typeof state.runtime.flyerSounds === "function" ? state.runtime.flyerSounds() : [];
  worldSounds().update(actorPresentation.walkerSounds(now).concat(flyers), listener);
  // Kevin 16-11: een vlieger kwam op een routepunt: zijn geluid en (dichtbij) zijn zin in de chat.
  const events = state.runtime && typeof state.runtime.flyerEvents === "function" ? state.runtime.flyerEvents() : [];
  for (const event of events) {
    if (event.soundUrl) worldSounds().once(event.soundUrl, event, listener, 60);
    if (event.say && listener && gkHud && Math.hypot(event.x - listener.x, event.z - listener.z) <= 40) gkHud.npcSay(event.key, event.say, event.name);
  }
}

// Kevin 16-11: een NPC of vijand op zijn route kwam op een punt met een geluid (de server stuurt "sound").
function playActorPointSound(message) {
  const url = actorPresentation.assetUrl(String(message.snd || ""));
  const here = state.predictedPosition;
  if (!url || !here) return;
  worldSounds().once(url, { x: Number(message.x) || 0, y: Number(message.y) || 0, z: Number(message.z) || 0 }, { x: Number(here.x) || 0, y: Number(here.y) || 0, z: Number(here.z) || 0 }, 60);
}

function maybeNpcChatter(now = performance.now()) {
  if (!gkHud || now < npcChatterState.checkAt) return;
  npcChatterState.checkAt = now + 2000;
  const list = actorPresentation.npcChatter();
  const here = state.predictedPosition;
  if (!list.length || !here || state.node04.dialogue) return;
  const hidden = new Set(Array.isArray(state.node04.snapshot?.world?.hidden) ? state.node04.snapshot.world.hidden.map(String) : []);
  let anchors = null;
  for (const npc of list) {
    const entityId = "npc_entity." + npc.npcId;
    if (hidden.has(entityId)) continue;
    const pose = actorPresentation.walkerPose(npc.npcId, now);
    const entity = pose ? null : (state.gameWorld?.entities || []).find(function (entry) { return entry.id === entityId; });
    const at = pose || entity?.transform?.position || null;
    if (!at) continue;
    const distance = Math.hypot(num(here.x, 0) - num(at.x, 0), num(here.z, 0) - num(at.z, 0));
    const next = npcChatterState.next.get(npc.npcId);
    if (distance > 12) { if (next && next < now) npcChatterState.next.delete(npc.npcId); continue; }
    // Net binnen: eerst even wachten (5-15 s), daarna om de 25-50 s.
    if (!next) { npcChatterState.next.set(npc.npcId, now + 5000 + Math.random() * 10000); continue; }
    if (now < next) continue;
    npcChatterState.next.set(npc.npcId, now + 25000 + Math.random() * 25000);
    if (!anchors) anchors = state.runtime?.getRuntimeTargetLabelAnchors?.() || [];
    // De ballon hangt aan de naam boven zijn hoofd (dezelfde naam en ongeveer even ver weg).
    const anchor = anchors.filter(function (entry) { return entry.name === String(npc.name).slice(0, 34); })
      .sort(function (a, b) { return Math.abs(a.distance - distance) - Math.abs(b.distance - distance); })[0];
    if (!anchor || Math.abs(anchor.distance - distance) > 3) continue;
    const line = npc.lines[Math.floor(Math.random() * npc.lines.length)];
    gkHud.npcSay(anchor.id, line, npc.name, true);
  }
}

async function runNode05Action(action, payload = {}) {
  const normalized = String(action || "").replace(/^node05:/, "").toLowerCase();
  if (!normalized || state.node05.actionInFlight) return;
  if (isNode03Defeated()) {
    clearLocalMovementForDefeat({ force: true, sendStop: true });
    renderNode04Hud();
    return;
  }
  const currentTarget = node05TargetWithClientRange(node05TargetById(payload.targetId));
  if (normalized === "focus_service" || normalized === "move_target") {
    if (currentTarget && Number.isFinite(Number(currentTarget.x)) && Number.isFinite(Number(currentTarget.z))) {
      const started = startClickToMoveTarget(num(currentTarget.x, 0), num(currentTarget.z, 0), "node05-target", { arrivalRadius: targetArrivalRadius(currentTarget) });
      state.node05.lastActionMessage = started
        ? "Loop naar " + (currentTarget.displayName || currentTarget.label || "service") + "."
        : (currentTarget.displayName || currentTarget.label || "Service") + " is al dichtbij.";
      showGameHudDialogueNotice(state.node05.lastActionMessage, { title: "Melding" });
      renderNode05Hud();
    }
    return;
  }
  if (currentTarget?.instanceId && currentTarget.inRange === false && Number.isFinite(Number(currentTarget.x)) && Number.isFinite(Number(currentTarget.z))) {
    const started = startClickToMoveTarget(num(currentTarget.x, 0), num(currentTarget.z, 0), "node05-target", { arrivalRadius: targetArrivalRadius(currentTarget) });
    state.node05.lastActionMessage = started
      ? "Loop naar " + (currentTarget.displayName || currentTarget.label || "service") + "."
      : (currentTarget.displayName || currentTarget.label || "Service") + " is buiten range.";
    showGameHudDialogueNotice(state.node05.lastActionMessage, { title: "Melding" });
    renderNode05Hud();
    return;
  }

  state.node05.actionInFlight = true;
  state.node05.lastError = "";
  renderNode05Hud();
  try {
    const response = await gameFetch("/api/game/node05/action", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      // Eén gedeelde lijst met velden (node05-request.js), zodat er onderweg niets wegvalt.
      body: JSON.stringify(node05ActionBody(normalized, payload, node05OperationId(state.net.clientSessionId)))
    });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return;
    }
    const data = await response.json().catch(function () { return null; });
    if (!response.ok || !data || data.ok !== true) {
      state.node05.lastError = data?.message || "Handelsactie mislukt.";
      showHudError(state.node05.lastError);
      return;
    }
    state.node05.lastActionMessage = data.message || "";
    keepNewestActionMessage("node05");
    if (state.node05.lastActionMessage) showGameHudDialogueNotice(state.node05.lastActionMessage, { title: "Melding" });
    if (data.snapshot) {
      state.node05.snapshot = data.snapshot;
      if (state.minimapHud.elements) state.minimapHud.dirty = true;
      syncRuntimeTargets();
    }
    renderNode03Hud();
    renderNode04Hud();
    renderNode05Hud();
    // Fase 8 herstel: de HUD wil weten of het lukte (dan maakt hij bijv. het postformulier leeg).
    return data;
  } catch (error) {
    state.node05.lastError = String(error?.message || error || "Handelsactie mislukt.");
    showHudError(state.node05.lastError);
  } finally {
    state.node05.actionInFlight = false;
    await loadNode05State({ silent: true });
    await loadNode03State({ silent: true });
  }
}

function resetMmoDebugRuntimeState() {
  state.debug.lastSentType = null;
  state.debug.lastSentAt = null;
  state.debug.lastSentSeq = 0;
  state.debug.lastReceivedType = null;
  state.debug.lastReceivedAt = null;
  state.debug.lastPacketType = null;
  state.debug.lastPacketAt = null;
  state.debug.lastSourceSessionId = null;
  state.debug.lastAckedSeq = 0;
  state.debug.lastIgnoredReason = null;
  state.debug.lastTransport = null;
  state.debug.lastServerRevision = 0;
  state.debug.lastServerClientInputSeq = 0;
  state.debug.lastServerControllerEpoch = 0;
  state.debug.lastServerSeq = 0;
  state.debug.lastError = null;
  state.debug.pingMs = null;
  state.debug.avgPingMs = null;
  state.debug.jitterMs = null;
  state.debug.maxPingMs = null;
  state.debug.lastPongAgeMs = null;
  state.debug.packetAgeMs = null;
  state.debug.remoteBufferDelayMs = null;
  state.net.lastSentInputSeq = 0;
  state.net.lastAckedInputSeq = 0;
  state.net.lastAppliedServerRevision = 0;
  state.net.lastAppliedServerUpdatedAt = "";
  state.net.pendingInputs = [];
  state.net.lastLocalInputAt = 0;
  state.net.postInputPredictionHoldUntil = 0;
  state.net.lastServerPositionAt = 0;
  state.net.lastServerClientInputSeq = 0;
  state.net.lastServerControllerEpoch = 0;
  state.net.lastServerSeq = 0;
  state.net.lastServerPacketAt = 0;
  state.net.clockOffsetMs = 0;
  state.net.lastTransport = null;
  state.net.lastIgnoredReason = null;
  state.net.serverTps = null;
  state.net.serverTargetTps = null;
  state.net.serverMspt = null;
  state.net.serverTickBudgetMs = null;
  state.net.serverCpuPercent = null;
  state.net.serverTickStatus = null;
  state.net.lastServerHealthAt = 0;
  state.netPing.samples = [];
  state.netPing.probes = [];
  state.netPing.lastSentAt = 0;
  state.netPing.lastPongAt = 0;
  state.netPing.lastRttMs = null;
  state.remote.players.clear();
  state.remote.tombstones.clear();
  state.remote.interpolationDelayMs = mmoNetworkSettings().remoteInterpolationBaseDelayMs;
  state.remote.remoteRenderDelayMs = mmoNetworkSettings().remoteInterpolationBaseDelayMs;
  state.remote.lastPacketAt = 0;
  state.remote.lastPacketType = null;
  state.remote.lastRemoteEventType = null;
  state.remote.droppedStaleUpdates = 0;
  state.remote.droppedRemoteSamples = 0;
  state.remote.hardSnapCount = 0;
  state.remote.smoothFrameCount = 0;
  state.remote.remoteCatchupCount = 0;
  state.remote.lastSnapshotAt = 0;
  state.remote.lastSnapshotSeq = 0;
  state.remote.lastSnapshotServerTimeMs = 0;
  state.remote.lastSnapshotIntervals = [];
  state.remote.avgSnapshotIntervalMs = 0;
  state.remote.maxSnapshotIntervalMs = 0;
  state.remote.maxVisualFreezeMs = 0;
  state.remote.maxObserverLagMs = 0;
  state.remote.maxRemoteJump = 0;
  state.remote.lastSnapshotPlayerIds = [];
  state.remote.remotePlayerIds = [];
  state.remote.lastPacketAgeMs = 0;
  updateHud();
}

async function resetPersistedMinimapFogDiscovery() {
  try {
    const response = await gameFetch("/api/game/fog/discovery", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ reset: true })
    });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return false;
    }
    return response.ok;
  } catch {
    state.debug.lastError = "Kon minimap fog discovery niet resetten.";
    updateHud();
    return false;
  }
}

async function resetMinimapFogForTesting() {
  const ok = await resetPersistedMinimapFogDiscovery();
  if (!ok) return;
  resetMinimapFogState({ keepCells: false });
  state.minimapFog.suppressDiscoveryUntil = 0;
  const fog = syncMinimapFogWorld(resolveGameMinimapConfig());
  revealLocalMinimapFogCells(currentLocalPlayerPosition(), fog);
  scheduleMinimapFogDiscovery("reset", { force: true });
  if (state.minimapHud.elements) state.minimapHud.dirty = true;
  drawGameMinimapIfDue(performance.now());
  updateHud();
}

function resolveMinimapFogConfig(config = resolveGameMinimapConfig()) {
  const raw = config?.fogOfWar && typeof config.fogOfWar === "object" ? config.fogOfWar : null;
  if (!config) {
    return {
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
      mapLayer: minimapFogMapLayer(null, null, 24)
    };
  }
  if (!raw) {
    return {
      enabled: true,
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
      mapLayer: minimapFogMapLayer(null, config.sourceMinimapId, 24)
    };
  }
  const cellSize = Math.max(1, Math.min(1000, Math.round(num(raw.cellSize ?? raw.fogChunkSize, 24))));
  return {
    enabled: raw.enabled !== false,
    fogColor: typeof raw.fogColor === "string" && raw.fogColor.trim() ? raw.fogColor.trim() : "#05070a",
    fogOpacity: clamp(num(raw.fogOpacity, 0.72), 0, 1),
    cellSize: cellSize,
    fogChunkSize: cellSize,
    revealRadius: Math.max(0, Math.min(64, Math.floor(num(raw.revealRadius, 3)))),
    saveIntervalMs: Math.max(250, Math.min(60000, Math.floor(num(raw.saveIntervalMs, 1500)))),
    movementThreshold: Math.max(1, Math.min(64, Math.floor(num(raw.movementThreshold, 1)))),
    smoothFog: raw.smoothFog !== false,
    fogFeatherRadius: clamp(num(raw.fogFeatherRadius, 1.5), 0, 8),
    revealShape: ["circle", "roundedCells", "hardCells"].includes(raw.revealShape) ? raw.revealShape : "circle",
    debugOverlay: raw.debugOverlay === true,
    mapLayer: minimapFogMapLayer(raw.mapLayer, config.sourceMinimapId, cellSize),
    heightThreshold: num(raw.heightThreshold ?? raw.revealHeight, 0)
  };
}

function minimapFogMapLayer(rawLayer, sourceMinimapId, cellSize) {
  const base = String(rawLayer || "overworld").trim() || "overworld";
  if (base.includes(":minimap:")) return base;
  const source = String(sourceMinimapId || "main_minimap").trim() || "main_minimap";
  const safeSource = source.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 64) || "main_minimap";
  const safeCellSize = Math.max(1, Math.min(1000, Math.round(num(cellSize, 24))));
  return base + ":minimap:" + safeSource + ":cell:" + safeCellSize;
}

function minimapFogConfigKey(config) {
  const fog = resolveMinimapFogConfig(config);
  return JSON.stringify({
    enabled: fog.enabled,
    fogColor: fog.fogColor,
    fogOpacity: fog.fogOpacity,
    cellSize: fog.cellSize,
    revealRadius: fog.revealRadius,
    saveIntervalMs: fog.saveIntervalMs,
    movementThreshold: fog.movementThreshold,
    smoothFog: fog.smoothFog,
    fogFeatherRadius: fog.fogFeatherRadius,
    revealShape: fog.revealShape,
    debugOverlay: fog.debugOverlay,
    mapLayer: fog.mapLayer,
    worldId: state.worldId || null
  });
}

function parseMinimapFogCellKey(cellKey) {
  const value = String(cellKey || "").trim();
  if (!/^-?\d+:-?\d+$/.test(value)) return null;
  const parts = value.split(":");
  return { x: Math.floor(Number(parts[0]) || 0), z: Math.floor(Number(parts[1]) || 0), key: value };
}

function minimapFogCellForPosition(position, fogConfig) {
  const cellSize = Math.max(1, num(fogConfig?.cellSize ?? fogConfig?.fogChunkSize, 24));
  return {
    x: Math.floor(num(position?.x, 0) / cellSize),
    z: Math.floor(num(position?.z, 0) / cellSize)
  };
}

function revealLocalMinimapFogCells(position, fogConfig) {
  if (!position || !fogConfig?.enabled) return false;
  const center = minimapFogCellForPosition(position, fogConfig);
  const radius = Math.max(0, Math.min(64, Math.floor(num(fogConfig.revealRadius, 3))));
  const shape = fogConfig.revealShape || "circle";
  let changed = false;
  for (let dz = -radius; dz <= radius; dz += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (shape === "circle" && (dx * dx + dz * dz) > ((radius + 0.35) * (radius + 0.35))) continue;
      const key = (center.x + dx) + ":" + (center.z + dz);
      if (state.minimapFog.discoveredCells.has(key)) continue;
      state.minimapFog.discoveredCells.add(key);
      state.minimapFog.pendingDiscoveredCells.add(key);
      changed = true;
    }
  }
  if (changed) {
    state.minimapFog.dirty = true;
    state.minimapFog.lastDiscoveredCount = state.minimapFog.discoveredCells.size;
    if (state.minimapHud.elements) state.minimapHud.dirty = true;
  }
  return changed;
}

function resetMinimapFogState(options = {}) {
  if (state.minimapFog.pendingSaveTimerId) {
    window.clearTimeout(state.minimapFog.pendingSaveTimerId);
    state.minimapFog.pendingSaveTimerId = 0;
  }
  if (options.keepCells !== true) {
    state.minimapFog.discoveredCells = new Set();
    state.minimapFog.pendingDiscoveredCells = new Set();
    state.minimapFog.resetGeneration = (Number(state.minimapFog.resetGeneration || 0) || 0) + 1;
  }
  state.minimapFog.loaded = false;
  state.minimapFog.loadInFlight = false;
  state.minimapFog.saveInFlight = false;
  state.minimapFog.lastLoadAttemptAt = 0;
  state.minimapFog.dirty = true;
  state.minimapFog.lastDrawKey = "";
  state.minimapFog.lastClientCellKey = null;
  state.minimapFog.lastClientCellX = null;
  state.minimapFog.lastClientCellZ = null;
  state.minimapFog.lastSaveAt = 0;
  state.minimapFog.lastDiscoveredCount = state.minimapFog.discoveredCells.size;
}

function syncMinimapFogWorld(config = resolveGameMinimapConfig()) {
  const fog = resolveMinimapFogConfig(config);
  const worldId = state.worldId || null;
  const mapLayer = fog.mapLayer || "overworld";
  const configKey = minimapFogConfigKey(config);
  const worldChanged = state.minimapFog.worldId !== worldId || state.minimapFog.mapLayer !== mapLayer;
  if (worldChanged) {
    state.minimapFog.worldId = worldId;
    state.minimapFog.mapLayer = mapLayer;
    state.minimapFog.configKey = configKey;
    resetMinimapFogState({ keepCells: false });
    return fog;
  }
  if (state.minimapFog.configKey !== configKey) {
    state.minimapFog.configKey = configKey;
    state.minimapFog.dirty = true;
    if (state.minimapHud.elements) state.minimapHud.dirty = true;
  }
  if (!fog.enabled && state.minimapFog.pendingSaveTimerId) {
    window.clearTimeout(state.minimapFog.pendingSaveTimerId);
    state.minimapFog.pendingSaveTimerId = 0;
  }
  return fog;
}

function applyMinimapFogDiscoveryPayload(payload, options = {}) {
  if (!payload || typeof payload !== "object") return false;
  const worldId = payload.worldId || payload.world_id || state.worldId || null;
  if (worldId && state.worldId && String(worldId) !== String(state.worldId)) return false;
  const mapLayer = payload.mapLayer || payload.map_layer || state.minimapFog.mapLayer || "overworld";
  if (mapLayer && state.minimapFog.mapLayer && String(mapLayer) !== String(state.minimapFog.mapLayer)) return false;
  const replace = options.replace === true;
  const incoming = replace
    ? (Array.isArray(payload.discoveredCellKeys) ? payload.discoveredCellKeys : [])
    : (Array.isArray(payload.newlyDiscoveredCellKeys) ? payload.newlyDiscoveredCellKeys : []);
  const localCells = replace ? Array.from(state.minimapFog.discoveredCells) : [];
  if (replace) state.minimapFog.discoveredCells = new Set();
  let changed = replace;
  for (const key of incoming) {
    const parsed = parseMinimapFogCellKey(key);
    if (!parsed) continue;
    if (!state.minimapFog.discoveredCells.has(parsed.key)) {
      state.minimapFog.discoveredCells.add(parsed.key);
      changed = true;
    }
    state.minimapFog.pendingDiscoveredCells.delete(parsed.key);
  }
  for (const key of localCells) {
    const parsed = parseMinimapFogCellKey(key);
    if (!parsed || state.minimapFog.discoveredCells.has(parsed.key)) continue;
    state.minimapFog.discoveredCells.add(parsed.key);
    changed = true;
  }
  state.minimapFog.worldId = worldId || state.minimapFog.worldId || null;
  state.minimapFog.mapLayer = mapLayer || state.minimapFog.mapLayer || "overworld";
  state.minimapFog.loaded = true;
  state.minimapFog.lastDiscoveredCount = state.minimapFog.discoveredCells.size;
  if (changed) {
    state.minimapFog.dirty = true;
    if (state.minimapHud.elements) state.minimapHud.dirty = true;
    drawGameMinimapIfDue(performance.now());
  }
  return changed;
}

async function loadMinimapFogDiscovery(config = resolveGameMinimapConfig()) {
  const fog = syncMinimapFogWorld(config);
  if (performance.now() < Number(state.minimapFog.suppressDiscoveryUntil || 0)) return;
  if (!fog.enabled || state.minimapFog.loaded || state.minimapFog.loadInFlight || !state.worldId) return;
  const now = performance.now();
  if (state.minimapFog.lastLoadAttemptAt && now - state.minimapFog.lastLoadAttemptAt < 5000) return;
  state.minimapFog.lastLoadAttemptAt = now;
  state.minimapFog.loadInFlight = true;
  const loadGeneration = Number(state.minimapFog.resetGeneration || 0) || 0;
  try {
    const response = await gameFetch("/api/game/fog/discovery", { headers: { Accept: "application/json" } });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return;
    }
    const payload = await response.json().catch(function () { return null; });
    if (response.ok && payload && payload.ok === true) {
      if (loadGeneration !== (Number(state.minimapFog.resetGeneration || 0) || 0)) return;
      applyMinimapFogDiscoveryPayload(payload, { replace: true });
    }
  } catch {
    state.debug.lastError = "Kon minimap fog discovery niet laden.";
    updateHud();
  } finally {
    state.minimapFog.loadInFlight = false;
  }
}

async function flushMinimapFogDiscovery(reason = "movement", options = {}) {
  const config = resolveGameMinimapConfig();
  const fog = syncMinimapFogWorld(config);
  if (!fog.enabled || state.minimapFog.saveInFlight || !state.worldId || !state.player) return;
  const pendingCellKeys = Array.from(state.minimapFog.pendingDiscoveredCells);
  const saveGeneration = Number(state.minimapFog.resetGeneration || 0) || 0;
  state.minimapFog.saveInFlight = true;
  state.minimapFog.lastSaveAt = performance.now();
  try {
    const response = await gameFetch("/api/game/fog/discovery", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        reason: reason,
        force: options.force === true,
        mapLayer: fog.mapLayer || "overworld",
        discoveredCellKeys: pendingCellKeys
      })
    });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return;
    }
    const payload = await response.json().catch(function () { return null; });
    if (response.ok && payload && payload.ok === true) {
      if (saveGeneration !== (Number(state.minimapFog.resetGeneration || 0) || 0)) return;
      for (const key of pendingCellKeys) state.minimapFog.pendingDiscoveredCells.delete(key);
      applyMinimapFogDiscoveryPayload(payload, { replace: false });
    }
  } catch {
    state.debug.lastError = "Kon minimap fog discovery niet opslaan.";
    updateHud();
  } finally {
    state.minimapFog.saveInFlight = false;
  }
}

function scheduleMinimapFogDiscovery(reason = "movement", options = {}) {
  const config = resolveGameMinimapConfig();
  const fog = syncMinimapFogWorld(config);
  if (!fog.enabled || !state.worldId || !state.player) return;
  const position = currentLocalPlayerPosition();
  if (!position) return;
  revealLocalMinimapFogCells(position, fog);
  if (performance.now() < Number(state.minimapFog.suppressDiscoveryUntil || 0)) return;
  const cell = minimapFogCellForPosition(position, fog);
  const cellKey = cell.x + ":" + cell.z;
  const previousCellKey = state.minimapFog.lastClientCellKey;
  const previousX = Number(state.minimapFog.lastClientCellX);
  const previousZ = Number(state.minimapFog.lastClientCellZ);
  const movedCells = previousCellKey
    ? Math.max(Math.abs(cell.x - previousX), Math.abs(cell.z - previousZ))
    : Infinity;
  if (options.force !== true && previousCellKey && movedCells < fog.movementThreshold) return;
  state.minimapFog.lastClientCellKey = cellKey;
  state.minimapFog.lastClientCellX = cell.x;
  state.minimapFog.lastClientCellZ = cell.z;
  const elapsed = performance.now() - Number(state.minimapFog.lastSaveAt || 0);
  const delay = options.force === true ? 0 : Math.max(0, fog.saveIntervalMs - elapsed);
  if (state.minimapFog.pendingSaveTimerId) {
    if (options.force !== true) return;
    window.clearTimeout(state.minimapFog.pendingSaveTimerId);
    state.minimapFog.pendingSaveTimerId = 0;
  }
  state.minimapFog.pendingSaveTimerId = window.setTimeout(function () {
    state.minimapFog.pendingSaveTimerId = 0;
    flushMinimapFogDiscovery(reason, options);
  }, delay);
}

function resolveGameMinimapConfig() {
  const config = state.gameWorld?.minimap?.game;
  return config && config.enabled !== false ? config : null;
}

function resolveGameMinimapBake(config) {
  if (!config) return null;
  const bakes = resolveGameMinimapBakes(config);
  const localPosition = currentLocalPlayerPosition();
  return bakes.find(function (bake) {
    const bounds = minimapBakeBounds(bake);
    return localPosition && boundsContainsPoint(bounds, localPosition.x, localPosition.z);
  })
    || bakes.find(function (bake) { return bake.minimapId === config.sourceMinimapId; })
    || bakes.find(function (bake) { return bake.enabled !== false && bake.bakedImageUrl; })
    || bakes.find(function (bake) { return bake.enabled !== false; })
    || null;
}

function minimapBakeBounds(bake) {
  return bake?.bounds || bake?.bakedBounds || null;
}

function resolveGameMinimapBakes(config) {
  if (!config) return [];
  const bakes = Array.isArray(state.gameWorld?.minimap?.bakes) ? state.gameWorld.minimap.bakes : [];
  const enabled = bakes.filter(function (bake) {
    return bake && bake.enabled !== false && minimapBakeBounds(bake);
  });
  const sourceId = String(config.sourceMinimapId || "").trim();
  if (!sourceId) return enabled;
  return enabled.slice().sort(function (left, right) {
    const leftMatch = String(left?.minimapId || "") === sourceId ? 0 : 1;
    const rightMatch = String(right?.minimapId || "") === sourceId ? 0 : 1;
    return leftMatch - rightMatch;
  });
}

function boundsContainsPoint(bounds, x, z) {
  if (!bounds) return false;
  const px = Number(x);
  const pz = Number(z);
  return Number.isFinite(px) && Number.isFinite(pz)
    && px >= Number(bounds.minX) && px <= Number(bounds.maxX)
    && pz >= Number(bounds.minZ) && pz <= Number(bounds.maxZ);
}

function unionMinimapBounds(boundsList) {
  const valid = boundsList.filter(function (bounds) {
    return bounds
      && Number.isFinite(Number(bounds.minX))
      && Number.isFinite(Number(bounds.maxX))
      && Number.isFinite(Number(bounds.minZ))
      && Number.isFinite(Number(bounds.maxZ))
      && Number(bounds.maxX) > Number(bounds.minX)
      && Number(bounds.maxZ) > Number(bounds.minZ);
  });
  if (!valid.length) return null;
  let minX = Number(valid[0].minX);
  let maxX = Number(valid[0].maxX);
  let minZ = Number(valid[0].minZ);
  let maxZ = Number(valid[0].maxZ);
  for (const bounds of valid.slice(1)) {
    minX = Math.min(minX, Number(bounds.minX));
    maxX = Math.max(maxX, Number(bounds.maxX));
    minZ = Math.min(minZ, Number(bounds.minZ));
    maxZ = Math.max(maxZ, Number(bounds.maxZ));
  }
  return { minX, maxX, minZ, maxZ, width: maxX - minX, depth: maxZ - minZ };
}

const GAME_MINIMAP_MARKER_SOURCE_SET = new Set([
  "character", "users", "enemy", "boss", "wildlife", "npc", "quest", "spawn", "teleport",
  "settlement", "crafting", "cooking", "vendor", "market", "resource", "item",
  "object", "custom"
]);
const GAME_MINIMAP_MARKER_SHAPE_SET = new Set(["dot", "square", "diamond", "triangle", "cross", "star", "label"]);
const GAME_MINIMAP_MARKER_ANIMATION_SET = new Set(["none", "pulse", "blink", "glow"]);

function gameMinimapCategoryId(value, fallback = "custom") {
  if ((value === null || value === undefined || String(value).trim() === "") && fallback === "") return "";
  const raw = String(value || fallback || "custom").trim().toLowerCase();
  const id = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_:-]+/g, "_")
    .replace(/[.:]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return id || fallback || "custom";
}

function normalizeGameMinimapMarkerCategory(raw, index = 0) {
  const source = GAME_MINIMAP_MARKER_SOURCE_SET.has(String(raw?.source || "")) ? String(raw.source) : "custom";
  const id = gameMinimapCategoryId(raw?.id || raw?.categoryId || raw?.source || source, "category_" + (index + 1));
  const shape = GAME_MINIMAP_MARKER_SHAPE_SET.has(String(raw?.shape || "")) ? String(raw.shape) : "dot";
  const animation = GAME_MINIMAP_MARKER_ANIMATION_SET.has(String(raw?.animation || "")) ? String(raw.animation) : "none";
  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw?.color || "")) ? String(raw.color) : "#ffffff";
  return {
    id,
    label: String(raw?.label || id).trim() || id,
    source,
    enabled: raw?.enabled !== false,
    color,
    shape,
    iconAssetId: String(raw?.iconAssetId || "").trim() || null,
    showLabel: raw?.showLabel === true,
    clampOutside: raw?.clampOutside === true,
    showThroughFog: raw?.showThroughFog === true,
    fixedSizeOnZoom: raw?.fixedSizeOnZoom === true,
    iconSizePx: Math.max(3, Math.min(64, num(raw?.iconSizePx, 9))),
    fontSizePx: Math.max(6, Math.min(32, num(raw?.fontSizePx, 10))),
    nameMaxLength: Math.max(3, Math.min(64, num(raw?.nameMaxLength, 14))),
    animation
  };
}

function legacyGameMinimapMarkerCategories(config) {
  return [
    { id: "character", label: "Character/User", source: "character", enabled: config?.showLocalPlayer !== false, color: "#ffe08a", shape: "triangle", showLabel: config?.showPlayerName !== false, clampOutside: true, showThroughFog: true, iconSizePx: num(config?.iconSizePx, 9), fontSizePx: num(config?.fontSizePx, 10), nameMaxLength: num(config?.nameMaxLength, 14), animation: "none" },
    { id: "users", label: "Users", source: "users", enabled: config?.showRemotePlayers !== false, color: "#ffe08a", shape: "triangle", showLabel: config?.showPlayerName !== false, clampOutside: true, showThroughFog: true, iconSizePx: num(config?.iconSizePx, 9), fontSizePx: num(config?.fontSizePx, 10), nameMaxLength: num(config?.nameMaxLength, 14), animation: "none" },
    { id: "enemy", label: "Enemy", source: "enemy", enabled: config?.showEnemies === true, color: "#ef4444", shape: "square", showLabel: false, clampOutside: false, showThroughFog: false, iconSizePx: num(config?.iconSizePx, 9), fontSizePx: num(config?.fontSizePx, 10), nameMaxLength: num(config?.nameMaxLength, 14), animation: "none" },
    { id: "npc", label: "NPC", source: "npc", enabled: config?.showNpcEntities !== false, color: "#c084fc", shape: "diamond", showLabel: config?.showNpcEntityNames === true, clampOutside: false, showThroughFog: false, iconSizePx: num(config?.iconSizePx, 9), fontSizePx: num(config?.fontSizePx, 10), nameMaxLength: num(config?.nameMaxLength, 14), animation: "none" },
    { id: "quest", label: "Quest", source: "quest", enabled: config?.showQuestMarkers === true, color: "#facc15", shape: "dot", showLabel: true, clampOutside: true, showThroughFog: true, iconSizePx: Math.max(5, num(config?.iconSizePx, 9) + 2), fontSizePx: num(config?.fontSizePx, 10), nameMaxLength: num(config?.nameMaxLength, 14), animation: "glow" },
    { id: "spawn", label: "Spawn", source: "spawn", enabled: config?.showSpawn === true, color: "#9be870", shape: "cross", showLabel: false, clampOutside: false, showThroughFog: false, iconSizePx: num(config?.iconSizePx, 9), fontSizePx: num(config?.fontSizePx, 10), nameMaxLength: num(config?.nameMaxLength, 14), animation: "none" },
    { id: "object", label: "Objects", source: "object", enabled: config?.showInteractables === true, color: "#94a3b8", shape: "dot", showLabel: false, clampOutside: false, showThroughFog: false, iconSizePx: num(config?.iconSizePx, 9), fontSizePx: num(config?.fontSizePx, 10), nameMaxLength: num(config?.nameMaxLength, 14), animation: "none" }
  ];
}

// De categorielijst hangt alleen van het (onveranderlijke) minimapconfig-object af, maar werd per marker
// opnieuw genormaliseerd: honderden keren per tekenbeurt. Onthoud hem per config-object.
const gameMinimapMarkerCategoryCache = new WeakMap();

function gameMinimapMarkerCategories(config = resolveGameMinimapConfig()) {
  const cacheable = Boolean(config && typeof config === "object");
  if (cacheable) {
    const cached = gameMinimapMarkerCategoryCache.get(config);
    if (cached && cached.source === config.markerCategories) return cached.categories;
  }
  const categories = buildGameMinimapMarkerCategories(config);
  if (cacheable) gameMinimapMarkerCategoryCache.set(config, { source: config.markerCategories, categories: categories });
  return categories;
}

function buildGameMinimapMarkerCategories(config) {
  const raw = Array.isArray(config?.markerCategories) && config.markerCategories.length
    ? config.markerCategories
    : legacyGameMinimapMarkerCategories(config || {});
  const seen = new Set();
  const categories = raw.map(normalizeGameMinimapMarkerCategory).filter(function (category) {
    if (!category.id || seen.has(category.id)) return false;
    seen.add(category.id);
    return true;
  });
  const hasCharacter = categories.some(function (category) {
    return category.id === "character" || category.source === "character";
  });
  if (!hasCharacter) {
    const usersCategory = categories.find(function (category) {
      return category.id === "users" || category.source === "users";
    });
    const character = normalizeGameMinimapMarkerCategory(Object.assign({
      id: "character",
      label: "Character/User",
      source: "character",
      enabled: config?.showLocalPlayer !== false,
      color: "#ffe08a",
      shape: "triangle",
      showLabel: config?.showPlayerName !== false,
      clampOutside: true,
      showThroughFog: true,
      iconSizePx: num(config?.iconSizePx, 9),
      fontSizePx: num(config?.fontSizePx, 10),
      nameMaxLength: num(config?.nameMaxLength, 14),
      animation: "none"
    }, usersCategory || {}, {
      id: "character",
      label: "Character/User",
      source: "character",
      enabled: usersCategory ? usersCategory.enabled !== false : config?.showLocalPlayer !== false
    }));
    return [character].concat(categories);
  }
  return categories;
}

function gameMinimapHasEnabledMarkerSource(config, sources) {
  if (!config) return false;
  const set = new Set((Array.isArray(sources) ? sources : [sources]).map(String));
  return gameMinimapMarkerCategories(config).some(function (category) {
    return category.enabled !== false && set.has(category.source);
  });
}

function gameMinimapHasThroughFogMarkers(config) {
  return gameMinimapMarkerCategories(config).some(function (category) {
    return category.enabled !== false && category.showThroughFog === true;
  });
}

function computeGameMinimapSignature(config, bake) {
  const bakes = resolveGameMinimapBakes(config).map(function (item) {
    return {
      minimapId: item.minimapId || item.id || null,
      bakedImageUrl: item.bakedImageUrl || null,
      bounds: minimapBakeBounds(item)
    };
  });
  return JSON.stringify({
    hudId: config.hudId,
    anchor: config.anchor,
    sizePx: config.sizePx,
    marginPx: config.marginPx,
    borderRadiusPx: config.borderRadiusPx,
    backgroundOpacity: config.backgroundOpacity,
    zIndex: config.zIndex,
    startDistance: config.startDistance,
    minDistance: config.minDistance,
    maxDistance: config.maxDistance,
    followPlayer: config.followPlayer,
    allowZoom: config.allowZoom,
    allowPan: config.allowPan,
    allowPinchZoom: config.allowPinchZoom,
    fogOfWar: config.fogOfWar || null,
    markerSettings: {
      debugMode: config.debugMode,
      liteMode: config.liteMode,
      markerUpdateMs: config.markerUpdateMs,
      runtimeTargetScope: config.runtimeTargetScope,
      markerCategories: gameMinimapMarkerCategories(config),
      showLocalPlayer: config.showLocalPlayer,
      showRemotePlayers: config.showRemotePlayers,
      showRemotePlayerNames: config.showRemotePlayerNames,
      showPlayerName: config.showPlayerName,
      showSpawn: config.showSpawn,
      showNpcEntities: config.showNpcEntities,
      showNpcEntityNames: config.showNpcEntityNames,
      showScatterInstances: config.showScatterInstances,
      showScatterNames: config.showScatterNames,
      showInteractables: config.showInteractables,
      showQuestMarkers: config.showQuestMarkers,
      showEnemies: config.showEnemies,
      showViewportCone: config.showViewportCone,
      clampOutsideMarkers: config.clampOutsideMarkers,
      iconSizePx: config.iconSizePx,
      fontSizePx: config.fontSizePx,
      nameMaxLength: config.nameMaxLength
    },
    bakedImageUrl: bake ? bake.bakedImageUrl : null,
    bounds: resolveGameMinimapBakeBounds(bake),
    bakes: bakes
  });
}

function resolveGameMinimapBakeBounds(bake) {
  const config = resolveGameMinimapConfig();
  const unionBounds = unionMinimapBounds(resolveGameMinimapBakes(config).map(minimapBakeBounds));
  return unionBounds || minimapBakeBounds(bake);
}

function normalizeMinimapImageUrl(url) {
  const value = String(url || "").trim();
  if (!value) return "";
  if (/^(https?:)?\/\//i.test(value) || value.startsWith("/")) return value;
  return "/" + value;
}

function minimapImageForBake(bake) {
  const url = normalizeMinimapImageUrl(bake?.bakedImageUrl || "");
  if (!url) return null;
  if (!state.minimapHud.images) state.minimapHud.images = new Map();
  let image = state.minimapHud.images.get(url) || null;
  if (image) return image;
  image = new Image();
  image.addEventListener("load", function () {
    state.minimapHud.dirty = true;
    drawGameMinimapIfDue(performance.now());
  });
  image.addEventListener("error", function () {
    state.minimapHud.dirty = true;
    drawGameMinimapIfDue(performance.now());
  });
  image.src = url;
  state.minimapHud.images.set(url, image);
  return image;
}

function gameMinimapAssetById(assetId) {
  const id = String(assetId || "").trim();
  if (!id) return null;
  return (Array.isArray(state.gameWorld?.assets) ? state.gameWorld.assets : []).find(function (asset) {
    return asset && String(asset.id || "") === id;
  }) || null;
}

function gameMinimapIconImage(assetId) {
  const asset = gameMinimapAssetById(assetId);
  const url = normalizeMinimapImageUrl(asset?.thumbnailPath || asset?.url || "");
  if (!url) return null;
  if (!state.minimapHud.images) state.minimapHud.images = new Map();
  const key = "icon:" + url;
  let image = state.minimapHud.images.get(key) || null;
  if (image) return image;
  image = new Image();
  image.addEventListener("load", function () {
    state.minimapHud.dirty = true;
    drawGameMinimapIfDue(performance.now());
  });
  image.addEventListener("error", function () {
    state.minimapHud.dirty = true;
    drawGameMinimapIfDue(performance.now());
  });
  image.src = url;
  state.minimapHud.images.set(key, image);
  return image;
}

function intersectMinimapBounds(a, b) {
  if (!a || !b) return null;
  const minX = Math.max(Number(a.minX), Number(b.minX));
  const maxX = Math.min(Number(a.maxX), Number(b.maxX));
  const minZ = Math.max(Number(a.minZ), Number(b.minZ));
  const maxZ = Math.min(Number(a.maxZ), Number(b.maxZ));
  if (![minX, maxX, minZ, maxZ].every(Number.isFinite) || maxX <= minX || maxZ <= minZ) return null;
  return { minX, maxX, minZ, maxZ };
}

function drawMinimapBakeIntoView(ctx, image, bakeBounds, viewBounds, size) {
  if (!ctx || !image || !bakeBounds || !viewBounds || !image.complete || !image.naturalWidth) return false;
  const visibleBounds = intersectMinimapBounds(bakeBounds, viewBounds);
  if (!visibleBounds) return false;
  const imageWidth = image.naturalWidth || image.width || 1;
  const imageHeight = image.naturalHeight || image.height || 1;
  const sourceA = worldToMinimapPoint(visibleBounds.minX, visibleBounds.minZ, bakeBounds, imageWidth, imageHeight);
  const sourceB = worldToMinimapPoint(visibleBounds.maxX, visibleBounds.maxZ, bakeBounds, imageWidth, imageHeight);
  const destA = worldToMinimapPoint(visibleBounds.minX, visibleBounds.minZ, viewBounds, size, size);
  const destB = worldToMinimapPoint(visibleBounds.maxX, visibleBounds.maxZ, viewBounds, size, size);
  const sx = Math.min(sourceA.x, sourceB.x);
  const sy = Math.min(sourceA.y, sourceB.y);
  const sw = Math.abs(sourceB.x - sourceA.x);
  const sh = Math.abs(sourceB.y - sourceA.y);
  const dx = Math.min(destA.x, destB.x);
  const dy = Math.min(destA.y, destB.y);
  const dw = Math.abs(destB.x - destA.x);
  const dh = Math.abs(destB.y - destA.y);
  if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return false;
  ctx.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh);
  return true;
}

function shouldShowRemotePlayerNames(config, performanceMode) {
  if (!config || config.showRemotePlayerNames === false) return false;
  return performanceMode !== "ultra";
}

function removeGameMinimapHud() {
  if (state.minimapHud.refreshTimerId) {
    window.clearTimeout(state.minimapHud.refreshTimerId);
    state.minimapHud.refreshTimerId = 0;
  }
  if (state.minimapFog.pendingSaveTimerId) {
    window.clearTimeout(state.minimapFog.pendingSaveTimerId);
    state.minimapFog.pendingSaveTimerId = 0;
  }
  if (state.minimapHud.interactions) {
    state.minimapHud.interactions.destroy();
    state.minimapHud.interactions = null;
  }
  if (state.minimapHud.resizeObserver) {
    state.minimapHud.resizeObserver.disconnect();
    state.minimapHud.resizeObserver = null;
  }
  if (state.minimapHud.elements && state.minimapHud.elements.frame) {
    state.minimapHud.elements.frame.remove();
  }
  if (state.minimapHud.elements && state.minimapHud.elements.root) {
    state.minimapHud.elements.root.remove();
  }
  clearGameHudFamily("minimap");
  state.minimapHud.elements = null;
  state.minimapHud.signature = null;
  state.minimapHud.image = null;
  if (state.minimapHud.images) state.minimapHud.images.clear();
  else state.minimapHud.images = new Map();
  state.minimapHud.lastDrawKey = null;
  state.minimapHud.lastDrawDurationMs = 0;
  state.minimapHud.drawDurationEmaMs = 0;
  state.minimapHud.performanceMode = null;
  state.minimapHud.performanceModeUntil = 0;
  state.minimapHud.fitSize = 0;
  state.minimapFog.dirty = true;
  state.minimapFog.lastDrawKey = "";
}

function currentLocalPlayerPosition() {
  return state.predictedPosition || state.position || state.authoritativePosition || null;
}

function gameMinimapRefreshInterval(config, performanceMode = null) {
  const configured = Number(config?.markerUpdateMs);
  const liteMode = performanceMode !== "full" || isGameMinimapLite(config);
  const baseInterval = Number.isFinite(configured)
    ? (liteMode ? Math.max(250, configured) : configured)
    : (liteMode ? 250 : 120);
  const floor = performanceMode === "ultra"
    ? 120
    : performanceMode === "lite"
      ? 50
      : 33;
  return Math.max(floor, baseInterval);
}

function isGameMinimapLite(config) {
  // `debugMode` is the visible checkbox; `liteMode` remains as a legacy fallback.
  if (config?.debugMode !== undefined) return config.debugMode !== true;
  return config?.liteMode !== false;
}

function resolveGameMinimapPerformanceMode(config, now = performance.now()) {
  const hudState = state.minimapHud;
  if (hudState.performanceMode && Number(hudState.performanceModeUntil) > now) {
    return hudState.performanceMode;
  }
  return isGameMinimapLite(config) ? "lite" : "full";
}

function noteGameMinimapPerformance(drawDurationMs, now = performance.now()) {
  const hudState = state.minimapHud;
  const duration = Math.max(0, Number(drawDurationMs) || 0);
  const previousEma = Number(hudState.drawDurationEmaMs) || 0;
  const nextEma = previousEma > 0 ? previousEma * 0.8 + duration * 0.2 : duration;
  hudState.lastDrawDurationMs = round(duration);
  hudState.drawDurationEmaMs = round(nextEma);

  // If the minimap draw starts eating frame budget, back off for a few seconds and draw a much
  // cheaper version. This keeps the HUD from repeatedly hitting a half-second stall on weaker
  // machines or on worlds that still have debug-heavy minimap settings.
  if (duration >= 80 || nextEma >= 50) {
    hudState.performanceMode = "ultra";
    hudState.performanceModeUntil = now + 8000;
    return;
  }
  if (duration >= 24 || nextEma >= 16) {
    hudState.performanceMode = "lite";
    hudState.performanceModeUntil = now + 5000;
    return;
  }
  if (hudState.performanceMode && now >= Number(hudState.performanceModeUntil) && nextEma < 12) {
    hudState.performanceMode = null;
    hudState.performanceModeUntil = 0;
  }
}

function buildGameMinimapDrawKey(bake, view, performanceMode) {
  const localPosition = currentLocalPlayerPosition();
  const config = resolveGameMinimapConfig();
  const liteMode = performanceMode !== "full";
  const positionQuantum = performanceMode === "ultra" ? 1.5 : liteMode ? 0.5 : 0.05;
  const viewQuantum = performanceMode === "ultra" ? 1.5 : liteMode ? 0.5 : 0.05;
  const viewKey = view
    ? [
        Math.round((Number(view.centerX) || 0) / viewQuantum),
        Math.round((Number(view.centerZ) || 0) / viewQuantum),
        Math.round((Number(view.worldDistance) || 0) / viewQuantum)
      ].join(",")
    : "noview";
  const localKey = localPosition
    ? [
        Math.round((Number(localPosition.x) || 0) / positionQuantum),
        Math.round((Number(localPosition.z) || 0) / positionQuantum)
      ].join(",")
    : "nolocal";
  // Remote players must factor into the key too - otherwise a standing-still local player with
  // moving remote players never redraws in lite mode and their dots go stale on the minimap.
  const remoteKey = state.remote.players.size
    ? Array.from(state.remote.players.entries())
        .map(function ([playerId, entry]) {
          const position = entry.renderState?.position || entry.position;
          if (!position) return playerId + ":none";
          return playerId + ":" + Math.round((Number(position.x) || 0) / positionQuantum) + "," + Math.round((Number(position.z) || 0) / positionQuantum);
        })
        .sort()
        .join(";")
    : "noremote";
  const bakesKey = resolveGameMinimapBakes(config).map(function (item) {
    const bounds = minimapBakeBounds(item) || {};
    return [
      item?.minimapId || item?.id || "",
      item?.bakedImageUrl || "",
      Math.round(Number(bounds.minX) || 0),
      Math.round(Number(bounds.maxX) || 0),
      Math.round(Number(bounds.minZ) || 0),
      Math.round(Number(bounds.maxZ) || 0)
    ].join(",");
  }).join(";");
  const markerKey = gameMinimapCategorizedMarkerSignature(config, positionQuantum);
  return [
    liteMode ? "lite" : "debug",
    bake?.bakedImageUrl || "",
    bake?.bakedImageWidth || 0,
    bake?.bakedImageHeight || 0,
    viewKey,
    localKey,
    remoteKey,
    bakesKey,
    markerKey
  ].join("|");
}

function minimapMarkerPosition(source) {
  const position = source?.transform?.position || source?.position || source;
  const x = Number(position?.x);
  const z = Number(position?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  return { x, z };
}

function minimapMarkerSignature(markers, quantum = 0.5) {
  const q = Math.max(0.05, Number(quantum) || 0.5);
  return markers.map(function (marker) {
    const position = minimapMarkerPosition(marker);
    if (!position) return null;
    return [
      marker.instanceId || marker.entityId || marker.targetId || marker.id || "",
      marker.entityKind || marker.targetKind || marker.kind || marker.type || "",
      marker.action || "",
      marker.displayName || marker.label || marker.prompt || "",
      marker.alive === false || marker.status === "dead" || marker.available === false ? "0" : "1",
      Math.round(position.x / q),
      Math.round(position.z / q)
    ].join(",");
  }).filter(Boolean).sort().join(";");
}

function gameMinimapEntityCategoryId(entity) {
  return gameMinimapCategoryId(
    entity?.minimapCategoryRef || entity?.markerCategoryRef || entity?.markerCategory || entity?.categoryId || "",
    ""
  );
}

function gameMinimapMarkerSourceForEnemy(enemy) {
  const role = String(enemy?.role || enemy?.enemyRole || enemy?.networkProfile || enemy?.bestiaryCategory || "").toLowerCase();
  if (role.includes("boss")) return "boss";
  if (role.includes("ambient") || role.includes("wild")) return "wildlife";
  return "enemy";
}

function node03MinimapEntities(kind) {
  if (!state.node03.snapshot) return [];
  const snapshot = state.node03.snapshot || {};
  const bucket = Array.isArray(snapshot.entities?.[kind + "s"]) ? snapshot.entities[kind + "s"] : [];
  const all = bucket.length
    ? bucket
    : (Array.isArray(snapshot.entities?.all) ? snapshot.entities.all.filter(function (entity) {
        return entity && entity.entityKind === kind;
      }) : []);
  return all.filter(function (entity) {
    if (!entity || entity.available === false) return false;
    if (entity.alive === false || entity.status === "dead") return false;
    if (["depleted", "claimed"].includes(entity.status)) return false;
    return Boolean(minimapMarkerPosition(entity));
  });
}

function node03MinimapEnemies() {
  return node03MinimapEntities("enemy");
}

function gameMinimapProject() {
  return state.gameProject || state.gameWorld?.gameProject || null;
}

function gameMinimapZonePackages() {
  const project = gameMinimapProject();
  const zones = project?.zones || {};
  const list = Array.isArray(zones.packages) ? zones.packages.slice() : [];
  if (zones.byId && typeof zones.byId === "object") list.push.apply(list, Object.values(zones.byId));
  const seen = new Set();
  return list.filter(function (zone) {
    const zoneId = String(zone?.zoneId || zone?.id || "").trim();
    if (!zoneId || seen.has(zoneId)) return false;
    seen.add(zoneId);
    return true;
  });
}

function gameMinimapCurrentZoneId() {
  return String(
    state.position?.zoneId
    || state.gameWorld?.activeZoneId
    || state.gameWorld?.zonePackage?.zoneId
    || gameMinimapProject()?.runtime?.activeZoneId
    || ""
  ).trim();
}

function gameMinimapCatalogDisplayName(sectionName, id, fallback) {
  const key = String(id || "").trim();
  if (!key) return fallback || "";
  const catalog = gameMinimapProject()?.catalogs || {};
  const entry = catalog?.[sectionName]?.[key] || null;
  return String(entry?.displayName || entry?.label || entry?.name || fallback || key);
}

function gameMinimapPublishedSpawnMarkers(config) {
  if (config?.runtimeTargetScope !== "all_published_zones") return [];
  if (!gameMinimapHasEnabledMarkerSource(config, ["resource", "item"])) return [];
  const markers = [];
  for (const zone of gameMinimapZonePackages()) {
    const zoneId = String(zone?.zoneId || zone?.id || "").trim();
    if (!zoneId) continue;
    for (const controller of Array.isArray(zone?.spawnControllers) ? zone.spawnControllers : []) {
      for (const spawnSet of Array.isArray(controller?.spawnSets) ? controller.spawnSets : []) {
        for (const spawn of Array.isArray(spawnSet?.spawns) ? spawnSet.spawns : []) {
          if (!spawn || (spawn.nodeType !== "resource_spawn" && spawn.nodeType !== "pickup_spawn")) continue;
          const x = Number(spawn.x);
          const z = Number(spawn.z);
          if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
          const isResource = spawn.nodeType === "resource_spawn";
          const source = isResource ? "resource" : "item";
          const ref = isResource
            ? spawn.resourceRef
            : (spawn.pickupKind === "currency" ? spawn.currencyRef : spawn.itemRef);
          const label = isResource
            ? gameMinimapCatalogDisplayName("resources", ref, "Resource")
            : spawn.pickupKind === "currency"
              ? gameMinimapCatalogDisplayName("currencies", ref, "Currency")
              : gameMinimapCatalogDisplayName("items", ref, "Item");
          const spawnId = String(spawn.spawnEntryId || spawn.nodeId || ref || source).trim();
          markers.push({
            source,
            id: "published_spawn:" + zoneId + ":" + spawnId,
            label,
            x,
            y: Number(spawn.y) || 0,
            z,
            zoneId,
            spawnEntryId: spawnId,
            categoryId: source,
            markerKind: isResource ? "published_resource_spawn" : "published_pickup_spawn"
          });
        }
      }
    }
  }
  return markers;
}

function node03MinimapEnemySignature(quantum = 0.5) {
  return minimapMarkerSignature(node03MinimapEnemies(), quantum);
}

function node04MinimapTargets(targetGroup = "all") {
  if (!state.node04.snapshot) return [];
  const includeAll = targetGroup === "all";
  return node04RuntimeTargetsForScene().filter(function (target) {
    if (!includeAll) {
      const isDialogue = String(target.action || "").includes("start_dialogue") || Boolean(target.dialogueId);
      if (targetGroup === "dialogue" && !isDialogue) return false;
      if (targetGroup === "quest" && isDialogue) return false;
    }
    return target && Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.z));
  });
}

function node04MinimapTargetSignature(quantum = 0.5) {
  const q = Math.max(0.05, Number(quantum) || 0.5);
  return node04MinimapTargets().map(function (target) {
    return [
      target.instanceId || target.targetId || "",
      target.action || "",
      target.displayName || "",
      Math.round((Number(target.x) || 0) / q),
      Math.round((Number(target.z) || 0) / q),
      target.available === false ? "0" : "1"
    ].join(",");
  }).sort().join(";");
}

function drawNode04MinimapMarkers(ctx, config, viewBounds, size, clampOutside, performanceMode) {
  if (config.showQuestMarkers !== true) return;
  const targets = node04MinimapTargets();
  if (!targets.length) return;
  const iconSize = Math.max(5, Number(config.iconSizePx) || 9);
  const fontSize = Math.max(6, Number(config.fontSizePx) || 10);
  const nameMaxLength = Math.max(3, Number(config.nameMaxLength) || 14);
  const showLabels = performanceMode !== "ultra";
  for (const target of targets) {
    const point = resolveMinimapPoint(target.x, target.z, viewBounds, size, size, clampOutside);
    if (!point) continue;
    const action = String(target.action || "");
    const fill = action.includes("start_dialogue")
      ? "#facc15"
      : action.includes("travel")
        ? "#22d3ee"
        : "#84cc16";
    if (action.includes("travel")) {
      drawDiamondMarker(ctx, point.x, point.y, iconSize + 2, { fill, stroke: "rgba(0,0,0,0.7)" });
    } else {
      drawDotMarker(ctx, point.x, point.y, iconSize + 2, { fill, stroke: "rgba(0,0,0,0.75)" });
    }
    if (showLabels) {
      drawMarkerLabel(ctx, target.displayName || target.prompt || "Quest", point.x, point.y, fontSize, nameMaxLength, iconSize + 5);
    }
  }
}

function gameMinimapNpcMarkerSources(config) {
  if (!config) return [];
  const markers = [];
  if (Array.isArray(state.gameWorld?.entities)) {
    for (const entity of state.gameWorld.entities) {
      if (!entity) continue;
      const position = minimapMarkerPosition(entity);
      if (!position) continue;
      const isScatter = entity.kind === "scatter" || entity.type === "scatter" || Boolean(entity.scatterId);
      if (isScatter && config.showScatterInstances !== true) continue;
      if (!isScatter && config.showNpcEntities === false) continue;
      markers.push({
        id: entity.entityId || entity.id || entity.instanceId || "",
        kind: isScatter ? "scatter" : "npc",
        x: position.x,
        z: position.z,
        label: entity.label || entity.displayName || entity.entityId || entity.id || "",
        showName: isScatter ? config.showScatterNames === true : config.showNpcEntityNames === true
      });
    }
  }
  if (config.showNpcEntities !== false && config.showQuestMarkers !== true) {
    for (const target of node04MinimapTargets("dialogue")) {
      markers.push({
        id: target.instanceId || target.targetId || target.dialogueId || "",
        kind: "dialogue",
        x: num(target.x, 0),
        z: num(target.z, 0),
        label: target.displayName || target.prompt || "NPC",
        showName: config.showNpcEntityNames === true
      });
    }
  }
  return markers;
}

function gameMinimapNpcMarkerSignature(quantum = 0.5, config = resolveGameMinimapConfig()) {
  return minimapMarkerSignature(gameMinimapNpcMarkerSources(config), quantum);
}

function drawGameMinimapNpcMarkers(ctx, config, viewBounds, size, clampOutside, performanceMode) {
  const markers = gameMinimapNpcMarkerSources(config);
  if (!markers.length) return;
  const iconSize = Math.max(3, Number(config.iconSizePx) || 9);
  const fontSize = Math.max(6, Number(config.fontSizePx) || 10);
  const nameMaxLength = Math.max(3, Number(config.nameMaxLength) || 14);
  const showLabels = performanceMode !== "ultra";
  for (const marker of markers) {
    const point = resolveMinimapPoint(marker.x, marker.z, viewBounds, size, size, clampOutside);
    if (!point) continue;
    const fill = marker.kind === "scatter" ? "#7ccf6b" : marker.kind === "dialogue" ? "#d59bff" : "#c084fc";
    drawDiamondMarker(ctx, point.x, point.y, iconSize, { fill, stroke: "rgba(0,0,0,0.6)" });
    if (showLabels && marker.showName) {
      drawMarkerLabel(ctx, marker.label, point.x, point.y, fontSize, nameMaxLength, iconSize + 3);
    }
  }
}

function drawNode03MinimapEnemyMarkers(ctx, config, viewBounds, size, clampOutside) {
  if (config.showEnemies !== true) return;
  const enemies = node03MinimapEnemies();
  if (!enemies.length) return;
  const iconSize = Math.max(4, Number(config.iconSizePx) || 9);
  for (const enemy of enemies) {
    const position = minimapMarkerPosition(enemy);
    if (!position) continue;
    const point = resolveMinimapPoint(position.x, position.z, viewBounds, size, size, clampOutside);
    if (!point) continue;
    drawSquareMarker(ctx, point.x, point.y, iconSize, { fill: "#ef4444", stroke: "rgba(0,0,0,0.72)" });
  }
}

function gameMinimapSourceFromMarkerType(type) {
  const value = String(type || "").trim().toLowerCase();
  if (["portal", "zone_link", "teleport", "travel"].includes(value)) return "teleport";
  if (["checkpoint", "spawn"].includes(value)) return "spawn";
  if (["vendor", "market", "crafting", "cooking", "enemy", "npc", "quest", "resource", "item", "object", "boss", "wildlife", "settlement"].includes(value)) return value;
  return "custom";
}

function gameMinimapCategorizedMarkers(config = resolveGameMinimapConfig()) {
  const markers = [];
  const markerIds = new Set();
  const physicalMarkerKeys = new Set();
  const enabledCategories = gameMinimapMarkerCategories(config).filter(function (category) {
    return category.enabled !== false;
  });
  const visibleCategoryIds = new Set(enabledCategories.map(function (category) { return category.id; }));
  const visibleCategorySources = new Set(enabledCategories.map(function (category) { return category.source; }));
  const addMarker = function (source, id, label, position, extra = {}) {
    const resolved = minimapMarkerPosition(position);
    if (!resolved) return;
    const markerId = String(id || source || "marker");
    const marker = Object.assign({
      source,
      id: markerId,
      label: String(label || id || source || "Marker"),
      x: resolved.x,
      z: resolved.z
    }, extra);
    // Een verborgen categorie mag de fysieke plek niet reserveren; een tweede,
    // werkelijk zichtbare componentrol op hetzelfde object moet nog kunnen tekenen.
    const categoryId = gameMinimapCategoryId(marker.categoryId || "", "");
    if (!visibleCategoryIds.has(categoryId) && !visibleCategorySources.has(source)) return;
    const dedupeKey = String(extra.markerKind || source || "marker") + ":" + markerId;
    if (markerIds.has(dedupeKey)) return;
    const physicalKey = extra.allowPhysicalOverlap === true
      ? ""
      : minimapPhysicalMarkerKey(Object.assign({}, position, resolved, { zoneId: extra.zoneId || position?.zoneId }), gameMinimapCurrentZoneId());
    if (physicalKey && physicalMarkerKeys.has(physicalKey)) return;
    markerIds.add(dedupeKey);
    if (physicalKey) physicalMarkerKeys.add(physicalKey);
    markers.push(marker);
  };
  const localPosition = currentLocalPlayerPosition();
  if (localPosition) {
    addMarker("character", state.player?.id || "local_player", state.player?.displayName || state.player?.id || "Player", localPosition, {
      categoryId: "character",
      markerKind: "local_player",
      allowPhysicalOverlap: true,
      rotationY: num(localPosition.rotationY, 0)
    });
  }
  for (const entry of state.remote.players.values()) {
    const position = entry.renderState?.position || entry.position;
    addMarker("users", entry.playerId, entry.displayName || entry.playerId, position, { markerKind: "remote_player", allowPhysicalOverlap: true });
  }
  const zonePackage = state.gameWorld?.zonePackage || null;
  const markerLists = [state.gameWorld?.markers, zonePackage?.markers].filter(Array.isArray);
  for (const list of markerLists) {
    for (const marker of list) {
      const explicitCategory = gameMinimapEntityCategoryId(marker);
      const source = GAME_MINIMAP_MARKER_SOURCE_SET.has(explicitCategory)
        ? explicitCategory
        : gameMinimapSourceFromMarkerType(marker.markerType || marker.type || marker.source);
      addMarker(source, marker.markerId || marker.id || marker.nodeId, marker.label || marker.displayName || marker.markerId || marker.id, marker, {
        categoryId: explicitCategory,
        markerKind: "map_marker"
      });
    }
  }
  for (const enemy of node03MinimapEnemies()) {
    const source = gameMinimapMarkerSourceForEnemy(enemy);
    addMarker(source, enemy.instanceId, enemy.displayName || enemy.instanceId, enemy, {
      categoryId: gameMinimapEntityCategoryId(enemy),
      markerKind: "enemy"
    });
  }
  for (const resource of node03MinimapEntities("resource")) {
    addMarker("resource", resource.instanceId, resource.displayName || resource.instanceId, resource, {
      categoryId: gameMinimapEntityCategoryId(resource),
      markerKind: "resource"
    });
  }
  for (const pickup of node03MinimapEntities("pickup")) {
    addMarker("item", pickup.instanceId, pickup.displayName || pickup.instanceId, pickup, {
      categoryId: gameMinimapEntityCategoryId(pickup),
      markerKind: "item"
    });
  }
  for (const marker of gameMinimapPublishedSpawnMarkers(config)) {
    addMarker(marker.source, marker.id, marker.label, marker, marker);
  }
  for (const target of node03RuntimeTargetsForScene()) {
    if (target.entityKind !== "zone_link" && target.targetKind !== "zone_link" && String(target.action || "") !== "travel") continue;
    addMarker("teleport", target.instanceId || target.targetId, target.displayName || target.prompt || "Teleport", target, {
      markerKind: "teleport",
      visualEntityId: target.visualEntityId || null
    });
  }
  for (const target of node04MinimapTargets()) {
    const action = String(target.action || "");
    const isTravel = action.includes("travel") || target.entityKind === "zone_link" || target.targetKind === "zone_link";
    const isDialogue = action.includes("start_dialogue") || Boolean(target.dialogueId);
    const source = isTravel ? "teleport" : target.questId ? "quest" : isDialogue ? "npc" : "quest";
    addMarker(source, target.instanceId || target.targetId, target.displayName || target.prompt || source, target, {
      categoryId: gameMinimapEntityCategoryId(target),
      markerKind: source
    });
  }
  if (state.node05.snapshot) {
    for (const target of node05RuntimeTargetsForScene()) {
      const label = target.displayName || target.label || target.id;
      const text = String(label || target.kind || "").toLowerCase();
      const source = target.kind === "crafting" && text.includes("cook") ? "cooking" : String(target.kind || target.targetKind || "object");
      addMarker(GAME_MINIMAP_MARKER_SOURCE_SET.has(source) ? source : "object", target.instanceId || target.id, label, target, {
        categoryId: gameMinimapEntityCategoryId(target),
        markerKind: source
      });
    }
  }
  if (Array.isArray(state.gameWorld?.entities)) {
    for (const entity of state.gameWorld.entities) {
      const explicitCategory = gameMinimapEntityCategoryId(entity);
      const isScatter = entity.kind === "scatter" || entity.type === "scatter" || Boolean(entity.scatterId);
      // A flattened published scatter can contain hundreds or thousands of instances. When
      // scatter markers are disabled, do not keep resolving/category-matching every instance on
      // each moving-minimap refresh just to discard it as a hidden "object" category later.
      if (isScatter && config.showScatterInstances !== true) continue;
      const componentRole = minimapEntityRole(entity);
      const source = GAME_MINIMAP_MARKER_SOURCE_SET.has(explicitCategory)
        ? explicitCategory
        : componentRole || "object";
      addMarker(source, entity.entityId || entity.id || entity.instanceId, entity.label || entity.displayName || entity.entityId || entity.id, entity, {
        categoryId: explicitCategory,
        markerKind: isScatter ? "scatter" : componentRole || "entity"
      });
    }
  }
  if (Array.isArray(state.gameWorld?.interactables)) {
    for (const item of state.gameWorld.interactables) {
      const role = minimapEntityRole(item) || "object";
      addMarker(role, item.interactableId || item.id, item.label || item.displayName || item.prompt || item.id, item.position || item, {
        categoryId: gameMinimapEntityCategoryId(item),
        markerKind: role
      });
    }
  }
  if (state.gameWorld?.spawn) {
    addMarker("spawn", state.gameWorld.spawn.spawnId || "spawn", "Spawn", state.gameWorld.spawn, { markerKind: "spawn" });
  }
  return markers;
}

function gameMinimapCategoryForMarker(config, marker) {
  const categories = gameMinimapMarkerCategories(config).filter(function (category) {
    return category.enabled !== false;
  });
  const categoryId = gameMinimapCategoryId(marker?.categoryId || "", "");
  if (categoryId) {
    const explicit = categories.find(function (category) { return category.id === categoryId; });
    if (explicit) return explicit;
  }
  return categories.find(function (category) {
    return category.source === marker.source;
  }) || null;
}

function gameMinimapCategorizedMarkerSignature(config, quantum = 0.5) {
  const q = Math.max(0.05, Number(quantum) || 0.5);
  return gameMinimapCategorizedMarkers(config).map(function (marker) {
    const category = gameMinimapCategoryForMarker(config, marker);
    if (!category) return null;
    return [
      marker.id || "",
      marker.source || "",
      category.id || "",
      category.enabled === false ? "0" : "1",
      marker.label || "",
      Math.round((Number(marker.x) || 0) / q),
      Math.round((Number(marker.z) || 0) / q)
    ].join(",");
  }).filter(Boolean).sort().join(";");
}

function gameMinimapAnimatedMarkerStyle(ctx, category, x, y, iconSize, now) {
  const animation = String(category.animation || "none");
  if (animation === "none") return { alpha: 1, scale: 1 };
  const phase = (Number(now) || performance.now()) / 1000;
  if (animation === "blink") return { alpha: Math.sin(phase * Math.PI * 2) > 0 ? 1 : 0.35, scale: 1 };
  const pulse = (Math.sin(phase * Math.PI * 2) + 1) / 2;
  const glowAlpha = animation === "glow" ? 0.28 + pulse * 0.16 : 0.16 + pulse * 0.18;
  const glowRadius = iconSize * (animation === "glow" ? 1.8 + pulse * 0.45 : 1.35 + pulse * 0.45);
  ctx.save();
  ctx.globalAlpha = glowAlpha;
  ctx.fillStyle = category.color || "#ffffff";
  ctx.beginPath();
  ctx.arc(x, y, glowRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  return { alpha: 1, scale: animation === "pulse" ? 0.92 + pulse * 0.18 : 1 };
}

function drawGameMinimapCategoryShape(ctx, category, marker, x, y, iconSize, scale) {
  const size = iconSize * scale;
  const lineWidth = clamp(size * 0.18, 0.5, 1.5);
  const style = { fill: category.color || "#ffffff", stroke: "rgba(0,0,0,0.68)", lineWidth };
  if (category.shape === "square") drawSquareMarker(ctx, x, y, size, style);
  else if (category.shape === "diamond") drawDiamondMarker(ctx, x, y, size, style);
  else if (category.shape === "triangle") drawTriangleMarker(ctx, x, y, size, worldHeadingToMinimapRotation(num(marker.rotationY, 0)), style);
  else if (category.shape === "cross") drawCrossMarker(ctx, x, y, size, { stroke: category.color || "#ffffff", lineWidth: clamp(size * 0.22, 0.5, 2) });
  else if (category.shape === "star") drawStarMarker(ctx, x, y, size, style);
  else if (category.shape !== "label") drawDotMarker(ctx, x, y, size, style);
}

function gameMinimapMapPixelsPerWorldUnit(config) {
  let best = 0;
  for (const item of resolveGameMinimapBakes(config)) {
    const bounds = minimapBakeBounds(item);
    if (!bounds) continue;
    const width = Number(item?.bakedImageWidth) || Number(item?.resolution) || 0;
    const height = Number(item?.bakedImageHeight) || Number(item?.resolution) || 0;
    const spanX = Math.max(0.01, Number(bounds.maxX) - Number(bounds.minX));
    const spanZ = Math.max(0.01, Number(bounds.maxZ) - Number(bounds.minZ));
    if (width > 0) best = Math.max(best, width / spanX);
    if (height > 0) best = Math.max(best, height / spanZ);
  }
  return best;
}

function gameMinimapMarkerPixelScale(config, viewBounds, canvasSize) {
  const viewWidth = Number(viewBounds?.maxX) - Number(viewBounds?.minX);
  const viewDepth = Number(viewBounds?.maxZ) - Number(viewBounds?.minZ);
  const viewWorldDistance = Math.max(
    1,
    Number.isFinite(viewWidth) ? viewWidth : 0,
    Number.isFinite(viewDepth) ? viewDepth : 0
  );
  const mapPixelsPerWorldUnit = gameMinimapMapPixelsPerWorldUnit(config);
  if (mapPixelsPerWorldUnit > 0) {
    const visibleMapPixels = viewWorldDistance * mapPixelsPerWorldUnit;
    const scale = Number(canvasSize) / Math.max(1, visibleMapPixels);
    if (Number.isFinite(scale)) return clamp(scale, 0.18, 2.4);
  }
  const referenceDistance = Math.max(1, num(config?.startDistance, viewWorldDistance));
  return clamp(referenceDistance / viewWorldDistance, 0.18, 2.4);
}

function drawGameMinimapCategoryMarker(ctx, category, marker, viewBounds, size, performanceMode, now, markerScale) {
  const point = resolveMinimapPoint(marker.x, marker.z, viewBounds, size, size, category.clampOutside === true);
  if (!point) return;
  const categoryScale = category.fixedSizeOnZoom === true ? 1 : markerScale;
  const iconWidth = clamp(num(category.iconSizePx, 9) * categoryScale, 1.5, 64);
  const iconSize = iconWidth / 2;
  const fontSize = clamp(num(category.fontSizePx, 10) * categoryScale, 2, 32);
  const nameMaxLength = Math.max(3, num(category.nameMaxLength, 14));
  const animationStyle = gameMinimapAnimatedMarkerStyle(ctx, category, point.x, point.y, iconSize, now);
  ctx.save();
  ctx.globalAlpha *= animationStyle.alpha;
  const image = category.iconAssetId ? gameMinimapIconImage(category.iconAssetId) : null;
  if (image && image.complete && image.naturalWidth) {
    const imageSize = iconWidth * animationStyle.scale;
    ctx.drawImage(image, point.x - imageSize / 2, point.y - imageSize / 2, imageSize, imageSize);
  } else {
    drawGameMinimapCategoryShape(ctx, category, marker, point.x, point.y, iconSize, animationStyle.scale);
  }
  ctx.restore();
  if ((category.showLabel === true || category.shape === "label") && performanceMode !== "ultra" && fontSize >= 4) {
    drawMarkerLabel(ctx, marker.label || category.label || marker.id, point.x, point.y, fontSize, nameMaxLength, iconSize + Math.max(2, 3 * categoryScale), 2);
  }
}

function drawGameMinimapCategorizedMarkers(ctx, config, viewBounds, size, throughFog, performanceMode, now, preparedMarkers = null) {
  const markers = Array.isArray(preparedMarkers) ? preparedMarkers : gameMinimapCategorizedMarkers(config);
  if (!markers.length) return;
  const markerScale = gameMinimapMarkerPixelScale(config, viewBounds, size);
  for (const marker of markers) {
    const category = gameMinimapCategoryForMarker(config, marker);
    if (!category || category.enabled === false) continue;
    if ((category.showThroughFog === true) !== throughFog) continue;
    drawGameMinimapCategoryMarker(ctx, category, marker, viewBounds, size, performanceMode, now, markerScale);
  }
}

function drawGameMinimapFogCategoryMarkers(config, activeView, size, dpr, performanceMode, now, preparedMarkers = null) {
  const elements = state.minimapHud.elements;
  if (!elements?.fogCanvas || !elements?.fogCtx || !activeView) return;
  const ctx = elements.fogCtx;
  const backing = Math.round(size * dpr);
  if (elements.fogCanvas.width !== backing || elements.fogCanvas.height !== backing) {
    elements.fogCanvas.width = backing;
    elements.fogCanvas.height = backing;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  drawGameMinimapCategorizedMarkers(ctx, config, minimapViewBounds(activeView), size, true, performanceMode, now, preparedMarkers);
}

// The root HUD owns zoom across zones. A zone switch changes only the bake/source and must not
// reset the player's zoom. Author changes to start/min/max do deliberately establish a new base.
function ensureGameMinimapView(config, groundBounds) {
  const hudState = state.minimapHud;
  const userId = String(state.user?.id || state.user?.username || state.player?.id || "anonymous").trim() || "anonymous";
  const configKey = gameHudProjectId() + "|" + userId + "|" + (config.hudId || "game_minimap");
  const defaultsKey = gameMinimapZoomDefaultsKey(config);
  const groundMax = groundBounds
    ? Math.max(1, Number(groundBounds.maxX) - Number(groundBounds.minX), Number(groundBounds.maxZ) - Number(groundBounds.minZ))
    : Infinity;
  const configuredMax = Math.max(1, num(config.maxDistance, 1000));
  const maxDistance = Math.min(configuredMax, groundMax);
  const minDistance = Math.min(maxDistance, Math.max(1, num(config.minDistance, 20)));
  const startDistance = clamp(num(config.startDistance, 120), minDistance, maxDistance);
  if (!hudState.view || hudState.configKey !== configKey || hudState.defaultsKey !== defaultsKey) {
    hudState.configKey = configKey;
    hudState.defaultsKey = defaultsKey;
    hudState.userOverride = false;
    const localPos = currentLocalPlayerPosition();
    const savedDistance = readGameMinimapZoomPreference(config);
    const initialDistance = clamp(savedDistance === null ? startDistance : savedDistance, minDistance, maxDistance);
    hudState.view = createMinimapView(localPos ? localPos.x : 0, localPos ? localPos.z : 0, initialDistance);
  }
  if (config.followPlayer !== false && !hudState.userOverride) {
    const localPos = currentLocalPlayerPosition();
    if (localPos) {
      hudState.view = { centerX: localPos.x, centerZ: localPos.z, worldDistance: hudState.view.worldDistance };
    }
  }
  hudState.view = clampMinimapView(hudState.view, groundBounds);
  updateGameMinimapRecenterVisibility(config);
  return hudState.view;
}

// Shows the "recenter on character" button only while the map is out of follow mode - i.e. the
// user panned/zoomed away (userOverride) on a minimap that would otherwise be following them.
function updateGameMinimapRecenterVisibility(config) {
  const hudState = state.minimapHud;
  const btn = hudState.elements?.recenterBtn;
  if (!btn) return;
  const visible = config.followPlayer !== false && hudState.userOverride === true;
  btn.classList.toggle("visible", visible);
}

function recenterGameMinimap() {
  const hudState = state.minimapHud;
  const localPos = currentLocalPlayerPosition();
  if (hudState.view && localPos) {
    const config = resolveGameMinimapConfig();
    const bake = config ? resolveGameMinimapBake(config) : null;
    const nextView = { centerX: localPos.x, centerZ: localPos.z, worldDistance: hudState.view.worldDistance };
    const bounds = resolveGameMinimapBakeBounds(bake);
    hudState.view = bounds ? clampMinimapView(nextView, bounds) : nextView;
  }
  hudState.userOverride = false;
  hudState.dirty = true;
  drawGameMinimapIfDue(performance.now());
}

function buildGameMinimapDom(config, bake) {
  const size = Math.max(64, Number(config.sizePx) || 180);
  const root = document.createElement("section");
  root.className = "gameMinimapRoot";
  root.dataset.hudId = config.hudId || "game_minimap";
  root.style.width = size + "px";
  root.style.height = size + "px";
  root.style.setProperty("--game-minimap-fit-size", size + "px");
  root.style.margin = Math.max(0, Number(config.marginPx) || 12) + "px";
  root.style.borderRadius = Math.max(0, Number(config.borderRadiusPx) || 14) + "px";
  const canvas = document.createElement("canvas");
  canvas.className = "gameMinimapCanvas";
  root.appendChild(canvas);
  const fogCanvas = document.createElement("canvas");
  fogCanvas.className = "gameMinimapFogCanvas";
  fogCanvas.setAttribute("aria-hidden", "true");
  root.appendChild(fogCanvas);
  const recenterBtn = document.createElement("button");
  recenterBtn.type = "button";
  recenterBtn.className = "gameMinimapRecenter";
  recenterBtn.title = "Centreer op personage";
  recenterBtn.setAttribute("aria-label", "Centreer minimap op personage");
  recenterBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14"><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  recenterBtn.addEventListener("click", function (event) {
    event.stopPropagation();
    recenterGameMinimap();
  });
  root.appendChild(recenterBtn);
  const elements = { root: root, canvas: canvas, ctx: canvas.getContext("2d"), fogCanvas: fogCanvas, fogCtx: fogCanvas.getContext("2d"), recenterBtn: recenterBtn };
  for (const item of resolveGameMinimapBakes(config)) minimapImageForBake(item);
  state.minimapHud.image = minimapImageForBake(bake);
  state.minimapHud.interactions = attachMinimapInteractions(canvas, {
    getView: function () { return state.minimapHud.view; },
    setView: function (view) {
      const previousDistance = Number(state.minimapHud.view?.worldDistance);
      state.minimapHud.view = view;
      state.minimapHud.userOverride = true;
      state.minimapHud.dirty = true;
      if (Number(view?.worldDistance) !== previousDistance) {
        persistGameMinimapZoomPreference(resolveGameMinimapConfig(), view?.worldDistance);
      }
    },
    getGroundBounds: function () {
      const liveConfig = resolveGameMinimapConfig();
      return liveConfig ? resolveGameMinimapBakeBounds(resolveGameMinimapBake(liveConfig)) : null;
    },
    getCanvasSize: function () {
      return gameMinimapDisplaySize(resolveGameMinimapConfig());
    },
    getMinDistance: function () { return resolveGameMinimapConfig()?.minDistance || 20; },
    getMaxDistance: function () {
      const liveConfig = resolveGameMinimapConfig();
      return liveConfig?.maxDistance || 1000;
    },
    allowZoom: function () { return resolveGameMinimapConfig()?.allowZoom !== false; },
    allowPan: function () { return resolveGameMinimapConfig()?.allowPan !== false; },
    allowPinchZoom: function () { return resolveGameMinimapConfig()?.allowPinchZoom !== false; },
    onClick: function (worldX, worldZ) {
      const clickConfig = resolveGameMinimapConfig();
      if (!clickConfig || clickConfig.clickToMove === false || !isMmoGameplayReady()) return;
      const clickBounds = resolveGameMinimapBakeBounds(resolveGameMinimapBake(clickConfig));
      const clampedX = clickBounds ? Math.max(clickBounds.minX, Math.min(clickBounds.maxX, worldX)) : worldX;
      const clampedZ = clickBounds ? Math.max(clickBounds.minZ, Math.min(clickBounds.maxZ, worldZ)) : worldZ;
      if (!startClickToMoveTarget(clampedX, clampedZ, "minimap-click")) return;
      sendInputState({ force: true });
    }
  });
  return elements;
}

function gameMinimapDockSlotSize(frame, config = null) {
  if (!frame || frame.dataset.layoutMode === "float") return null;
  const anchor = normalizeGameHudAnchor(frame.dataset.hudDock || frame.dataset.defaultAnchor, "left");
  const dock = state.hudLayout.elements?.anchors?.[anchor] || null;
  if (!dock || typeof dock.getBoundingClientRect !== "function") return null;
  const slotNode = frame.parentElement?.classList?.contains("gameHudTabGroup") ? frame.parentElement : frame;
  const dockRect = dock.getBoundingClientRect();
  const slotRect = slotNode.getBoundingClientRect();
  const frameRect = frame.getBoundingClientRect();
  const body = frame.querySelector(".gameHudPanelBody--minimap");
  const bodyRect = body && typeof body.getBoundingClientRect === "function" ? body.getBoundingClientRect() : null;
  const width = Math.max(0, bodyRect?.width || frameRect.width || slotRect.width || dockRect.width);
  const slots = gameHudDockSlots(dock, anchor);
  const slotCount = Math.max(1, slots.length);
  const basisRaw = String(slotNode.style.getPropertyValue("--hud-panel-basis") || "").replace("%", "");
  const basisPct = clamp(num(basisRaw, 100 / slotCount), GAME_HUD_DOCK_STACK_MIN_PCT, 100);
  let gapPx = 0;
  try {
    const style = window.getComputedStyle(dock);
    gapPx = Math.max(0, num(style.rowGap || style.gap, 0));
  } catch {}
  const mainSize = Math.max(0, dockRect.height - Math.max(0, slotCount - 1) * gapPx);
  const height = mainSize > 0 ? mainSize * (basisPct / 100) : Math.max(0, bodyRect?.height || frameRect.height || slotRect.height);
  const square = Math.min(width || Number(config?.sizePx) || 180, height || Number(config?.sizePx) || 180);
  return Number.isFinite(square) && square > 0 ? Math.round(square) : null;
}

function gameMinimapDisplaySize(config = null) {
  const root = state.minimapHud.elements?.root || null;
  const configuredSize = Math.max(64, Math.round(Number(config?.sizePx) || Number(resolveGameMinimapConfig()?.sizePx) || 180));
  const frame = state.minimapHud.elements?.frame || null;
  const slotSize = gameMinimapDockSlotSize(frame, config);
  if (slotSize !== null) return Math.max(64, slotSize);
  const fitBox = frame?.querySelector(".gameHudPanelBody--minimap") || frame || root?.parentElement || root;
  const rect = fitBox && typeof fitBox.getBoundingClientRect === "function" ? fitBox.getBoundingClientRect() : null;
  const rectWidth = rect && Number.isFinite(rect.width) ? rect.width : 0;
  const rectHeight = rect && Number.isFinite(rect.height) ? rect.height : 0;
  const clientWidth = Number(fitBox?.clientWidth) || Number(root?.clientWidth) || 0;
  const clientHeight = Number(fitBox?.clientHeight) || Number(root?.clientHeight) || 0;
  const boxWidth = rectWidth || clientWidth;
  const boxHeight = rectHeight || clientHeight;
  const square = boxWidth > 0 && boxHeight > 0 ? Math.min(boxWidth, boxHeight) : Math.max(boxWidth, boxHeight);
  if (square >= 16) return Math.max(64, Math.round(square));
  const rootRect = root && typeof root.getBoundingClientRect === "function" ? root.getBoundingClientRect() : null;
  const rootSize = rootRect && rootRect.width > 0 && rootRect.height > 0 ? Math.min(rootRect.width, rootRect.height) : 0;
  if (rootSize >= 16) return Math.max(64, Math.round(rootSize));
  return Math.max(64, Number(state.minimapHud.fitSize) || configuredSize);
}

function syncGameMinimapFitSize(config = null) {
  const size = gameMinimapDisplaySize(config);
  const root = state.minimapHud.elements?.root || null;
  if (root) root.style.setProperty("--game-minimap-fit-size", size + "px");
  state.minimapHud.fitSize = size;
  return size;
}

function observeGameMinimapHudSize(elements) {
  if (state.minimapHud.resizeObserver) {
    state.minimapHud.resizeObserver.disconnect();
    state.minimapHud.resizeObserver = null;
  }
  syncGameMinimapFitSize(resolveGameMinimapConfig());
  if (!elements?.frame || typeof ResizeObserver === "undefined") return;
  let queued = false;
  const observer = new ResizeObserver(function () {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(function () {
      queued = false;
      if (!state.minimapHud.elements) return;
      const previousSize = Number(state.minimapHud.fitSize) || 0;
      syncGameMinimapFitSize(resolveGameMinimapConfig());
      if (previousSize === state.minimapHud.fitSize) return;
      state.minimapHud.dirty = true;
      // Een nieuw canvasformaat wist de inhoud: direct tekenen, niet wachten op de interval.
      drawGameMinimapIfDue(performance.now(), { force: true });
    });
  });
  observer.observe(elements.frame);
  const body = elements.frame.querySelector(".gameHudPanelBody--minimap");
  if (body) observer.observe(body);
  state.minimapHud.resizeObserver = observer;
}

function refreshGameMinimapHud() {
  // Stap 4: de nieuwe HUD heeft een eigen minimap zonder bake.
  if (gkHud) {
    removeGameMinimapHud();
    return;
  }
  const config = resolveGameMinimapConfig();
  if (!config) {
    removeGameMinimapHud();
    return;
  }
  const bake = resolveGameMinimapBake(config);
  const signature = computeGameMinimapSignature(config, bake);
  if (state.minimapHud.elements && state.minimapHud.signature === signature) return;
  removeGameMinimapHud();
  const elements = buildGameMinimapDom(config, bake);
  const minimapModule = {
    moduleId: config.hudId || "game_minimap",
    nodeType: "game_minimap",
    label: "Minimap",
    anchor: config.anchor || "left"
  };
  elements.frame = appendGameHudPanel("minimap", minimapModule, elements.root, minimapModule.anchor);
  state.minimapHud.elements = elements;
  observeGameMinimapHudSize(elements);
  state.minimapHud.signature = signature;
  state.minimapHud.dirty = true;
  state.minimapHud.lastDrawAt = 0;
  state.minimapHud.lastDrawKey = null;
  state.minimapHud.lastDrawDurationMs = 0;
  state.minimapHud.drawDurationEmaMs = 0;
  state.minimapHud.performanceMode = null;
  state.minimapHud.performanceModeUntil = 0;
  drawGameMinimapIfDue(performance.now());
}

function scheduleGameMinimapRefresh() {
  const hudState = state.minimapHud;
  if (!hudState.elements) return;
  if (hudState.refreshTimerId) return;
  const config = resolveGameMinimapConfig();
  if (!config) return;
  hudState.refreshTimerId = window.setTimeout(function () {
    hudState.refreshTimerId = 0;
    if (!hudState.elements) return;
    drawGameMinimapIfDue(performance.now());
    scheduleGameMinimapRefresh();
  }, gameMinimapRefreshInterval(config));
}

function clearGameMinimapFogCanvas() {
  const elements = state.minimapHud.elements;
  if (!elements?.fogCanvas || !elements?.fogCtx) return;
  const canvas = elements.fogCanvas;
  const ctx = elements.fogCtx;
  const width = canvas.width || 0;
  const height = canvas.height || 0;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  state.minimapFog.dirty = false;
  state.minimapFog.lastDrawKey = "";
}

function ensureMinimapFogMask(size) {
  const maskSize = Math.max(1, Math.ceil(Number(size) || 1));
  let canvas = state.minimapFog.maskCanvas;
  let ctx = state.minimapFog.maskCtx;
  if (!canvas || !ctx) {
    canvas = document.createElement("canvas");
    ctx = canvas.getContext("2d");
    state.minimapFog.maskCanvas = canvas;
    state.minimapFog.maskCtx = ctx;
  }
  if (canvas.width !== maskSize || canvas.height !== maskSize) {
    canvas.width = maskSize;
    canvas.height = maskSize;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, maskSize, maskSize);
  return { canvas: canvas, ctx: ctx, size: maskSize };
}

function drawMinimapFogDebug(ctx, fogConfig, viewBounds, size) {
  const cellSize = Math.max(1, num(fogConfig.cellSize, 24));
  const spanX = viewBounds.maxX - viewBounds.minX || 1;
  const spanZ = viewBounds.maxZ - viewBounds.minZ || 1;
  const minCellX = Math.floor(viewBounds.minX / cellSize);
  const maxCellX = Math.floor(viewBounds.maxX / cellSize);
  const minCellZ = Math.floor(viewBounds.minZ / cellSize);
  const maxCellZ = Math.floor(viewBounds.maxZ / cellSize);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = "rgba(125, 211, 252, 0.32)";
  ctx.lineWidth = 1;
  ctx.font = "8px sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  for (let z = minCellZ; z <= maxCellZ; z += 1) {
    for (let x = minCellX; x <= maxCellX; x += 1) {
      const px = ((x * cellSize) - viewBounds.minX) / spanX * size;
      const py = ((z * cellSize) - viewBounds.minZ) / spanZ * size;
      const pw = cellSize / spanX * size;
      const ph = cellSize / spanZ * size;
      if (px > size || py > size || px + pw < 0 || py + ph < 0) continue;
      ctx.strokeRect(px, py, pw, ph);
      if (pw >= 28 && ph >= 16) {
        const key = x + ":" + z;
        ctx.fillStyle = state.minimapFog.discoveredCells.has(key) ? "rgba(134, 239, 172, 0.88)" : "rgba(248, 250, 252, 0.62)";
        ctx.fillText(key, px + 2, py + 2);
      }
    }
  }
  ctx.restore();
}

function minimapFogCellRect(cell, fogConfig, viewBounds, size) {
  const cellSize = Math.max(1, num(fogConfig.cellSize, 24));
  const spanX = viewBounds.maxX - viewBounds.minX || 1;
  const spanZ = viewBounds.maxZ - viewBounds.minZ || 1;
  const minX = cell.x * cellSize;
  const minZ = cell.z * cellSize;
  const maxX = minX + cellSize;
  const maxZ = minZ + cellSize;
  if (maxX < viewBounds.minX || minX > viewBounds.maxX || maxZ < viewBounds.minZ || minZ > viewBounds.maxZ) return null;
  return {
    x: (minX - viewBounds.minX) / spanX * size,
    y: (minZ - viewBounds.minZ) / spanZ * size,
    w: cellSize / spanX * size,
    h: cellSize / spanZ * size
  };
}

function drawRoundedFogRect(ctx, x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2));
  if (r <= 0.25) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  if (typeof ctx.roundRect === "function") {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.fill();
}

function drawSmoothMinimapFogCells(ctx, fogConfig, viewBounds, size, allowBlur = true) {
  const cellSize = Math.max(1, num(fogConfig.cellSize, 24));
  const spanX = viewBounds.maxX - viewBounds.minX || 1;
  const spanZ = viewBounds.maxZ - viewBounds.minZ || 1;
  const pxPerCellX = cellSize / spanX * size;
  const pxPerCellZ = cellSize / spanZ * size;
  const pxPerCell = Math.max(pxPerCellX, pxPerCellZ);
  const baseRadius = pxPerCell * 0.72;
  const featherPx = Math.max(0, num(fogConfig.fogFeatherRadius, 1.5)) * Math.max(pxPerCellX, pxPerCellZ);
  const shape = fogConfig.smoothFog === false ? "hardCells" : (fogConfig.revealShape || "circle");
  const mask = !allowBlur || shape === "hardCells" || fogConfig.debugOverlay === true
    ? null
    : ensureMinimapFogMask(size);
  const targetCtx = mask ? mask.ctx : ctx;
  targetCtx.save();
  targetCtx.globalAlpha = 1;
  // The caller uses destination-out to reveal discovered cells. Only the
  // intermediate blur mask needs normal source-over drawing.
  if (mask) targetCtx.globalCompositeOperation = "source-over";
  targetCtx.fillStyle = "rgba(0,0,0,1)";

  const featherCells = shape === "hardCells" ? 0 : Math.ceil(Math.max(0, num(fogConfig.fogFeatherRadius, 1.5)));
  const minCellX = Math.floor(viewBounds.minX / cellSize) - featherCells - 1;
  const maxCellX = Math.floor(viewBounds.maxX / cellSize) + featherCells + 1;
  const minCellZ = Math.floor(viewBounds.minZ / cellSize) - featherCells - 1;
  const maxCellZ = Math.floor(viewBounds.maxZ / cellSize) + featherCells + 1;
  for (let z = minCellZ; z <= maxCellZ; z += 1) {
    for (let x = minCellX; x <= maxCellX; x += 1) {
      const cellKey = x + ":" + z;
      if (!state.minimapFog.discoveredCells.has(cellKey)) continue;
      const rect = minimapFogCellRect({ x: x, z: z }, fogConfig, viewBounds, size);
      if (!rect) continue;
      if (shape === "circle") {
        const cx = rect.x + rect.w / 2;
        const cy = rect.y + rect.h / 2;
        if (pxPerCell < 3) {
          targetCtx.fillRect(rect.x - 0.5, rect.y - 0.5, rect.w + 1, rect.h + 1);
        } else {
          targetCtx.beginPath();
          targetCtx.arc(cx, cy, Math.max(0.5, baseRadius), 0, Math.PI * 2);
          targetCtx.fill();
        }
      } else if (shape === "roundedCells") {
        const expand = Math.min(featherPx * 0.15, pxPerCell * 0.35);
        drawRoundedFogRect(targetCtx, rect.x - expand, rect.y - expand, rect.w + expand * 2, rect.h + expand * 2, Math.max(1, Math.min(rect.w, rect.h) * 0.45 + expand));
      } else {
        targetCtx.fillRect(rect.x - 0.5, rect.y - 0.5, rect.w + 1, rect.h + 1);
      }
    }
  }
  targetCtx.restore();
  if (mask) {
    ctx.save();
    if (featherPx > 0.25 && typeof ctx.filter === "string") ctx.filter = "blur(" + Math.min(16, Math.round(featherPx * 10) / 10) + "px)";
    ctx.drawImage(mask.canvas, 0, 0, size, size);
    ctx.filter = "none";
    ctx.restore();
  }
}

function drawGameMinimapFogOverlay(config, activeView, size, dpr, forceRedraw = false, performanceMode = "full") {
  const elements = state.minimapHud.elements;
  if (!elements?.fogCanvas || !elements?.fogCtx) return;
  const fogConfig = syncMinimapFogWorld(config);
  const canvas = elements.fogCanvas;
  const ctx = elements.fogCtx;
  const backing = Math.round(size * dpr);
  if (canvas.width !== backing || canvas.height !== backing) {
    canvas.width = backing;
    canvas.height = backing;
    state.minimapFog.dirty = true;
  }
  if (!fogConfig.enabled || !activeView) {
    clearGameMinimapFogCanvas();
    return;
  }
  loadMinimapFogDiscovery(config);
  revealLocalMinimapFogCells(currentLocalPlayerPosition(), fogConfig);
  const viewBounds = minimapViewBounds(activeView);
  const drawKey = [
    state.worldId || "",
    fogConfig.mapLayer || "overworld",
    fogConfig.fogColor,
    Math.round(fogConfig.fogOpacity * 1000),
    fogConfig.cellSize,
    fogConfig.smoothFog ? "smooth" : "flat",
    Math.round(num(fogConfig.fogFeatherRadius, 0) * 100),
    fogConfig.revealShape || "circle",
    fogConfig.debugOverlay ? "debug" : "normal",
    performanceMode,
    state.minimapFog.discoveredCells.size,
    Math.round(viewBounds.minX * 100) / 100,
    Math.round(viewBounds.maxX * 100) / 100,
    Math.round(viewBounds.minZ * 100) / 100,
    Math.round(viewBounds.maxZ * 100) / 100,
    size,
    dpr
  ].join("|");
  if (!forceRedraw && !state.minimapFog.dirty && state.minimapFog.lastDrawKey === drawKey) return;
  state.minimapFog.lastDrawKey = drawKey;
  state.minimapFog.dirty = false;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = clamp(fogConfig.fogOpacity, 0, 1);
  ctx.fillStyle = fogConfig.fogColor || "#05070a";
  ctx.fillRect(0, 0, size, size);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "destination-out";

  drawSmoothMinimapFogCells(ctx, fogConfig, viewBounds, size, performanceMode === "full");
  ctx.globalCompositeOperation = "source-over";
  if (fogConfig.debugOverlay) drawMinimapFogDebug(ctx, fogConfig, viewBounds, size);
}

function drawGameMinimap(config, bake, view, performanceMode) {
  const elements = state.minimapHud.elements;
  if (!elements) return;
  const liteMode = performanceMode !== "full";
  const size = syncGameMinimapFitSize(config);
  const canvas = elements.canvas;
  // Backing store at devicePixelRatio, all drawing math in logical px: without this the canvas is
  // blurry on HiDPI screens no matter how high the bake resolution is.
  const dprCap = liteMode ? 1 : 2;
  const dpr = Math.max(1, Math.min(dprCap, Number(window.devicePixelRatio) || 1));
  const backing = Math.round(size * dpr);
  if (canvas.width !== backing || canvas.height !== backing) {
    canvas.width = backing;
    canvas.height = backing;
  }
  const ctx = elements.ctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = liteMode ? "low" : "high";
  ctx.clearRect(0, 0, size, size);
  ctx.globalAlpha = Math.max(0, Math.min(1, config.backgroundOpacity === undefined || config.backgroundOpacity === null ? 1 : Number(config.backgroundOpacity)));
  ctx.fillStyle = "#0b131c";
  ctx.fillRect(0, 0, size, size);
  const bounds = resolveGameMinimapBakeBounds(bake);
  if (!bounds) {
    ctx.globalAlpha = 1;
    clearGameMinimapFogCanvas();
    return;
  }
  const activeView = view || ensureGameMinimapView(config, bounds);
  const viewBounds = minimapViewBounds(activeView);
  let drewBakeImage = false;
  for (const item of resolveGameMinimapBakes(config)) {
    if (!item?.bakedImageUrl) continue;
    const itemBounds = minimapBakeBounds(item);
    const image = minimapImageForBake(item);
    if (drawMinimapBakeIntoView(ctx, image, itemBounds, viewBounds, size)) drewBakeImage = true;
  }
  if (!drewBakeImage && bake?.bakedImageUrl) {
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.font = "11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Minimap laden", size / 2, size / 2);
  }
  ctx.globalAlpha = 1;
  drawGameMinimapWorldRegions(ctx, viewBounds, size);
  const categorizedMarkers = gameMinimapCategorizedMarkers(config);
  drawGameMinimapCategorizedMarkers(ctx, config, viewBounds, size, false, performanceMode, performance.now(), categorizedMarkers);
  drawGameMinimapFogOverlay(config, activeView, size, dpr, gameMinimapHasThroughFogMarkers(config), performanceMode);
  drawGameMinimapFogCategoryMarkers(config, activeView, size, dpr, performanceMode, performance.now(), categorizedMarkers);
}

// Fase 04: Region-randen uit de canonieke build op de minimap (licht: alleen rechthoeken). De huidige Region is feller.
function drawGameMinimapWorldRegions(ctx, viewBounds, size) {
  const regions = canonicalClientWorld?.regions;
  if (!Array.isArray(regions) || !regions.length) return;
  ctx.save();
  ctx.lineWidth = 1;
  for (const region of regions) {
    const a = worldToMinimapPoint(region.minXMm / 1000, region.minZMm / 1000, viewBounds, size, size);
    const b = worldToMinimapPoint(region.maxXMm / 1000, region.maxZMm / 1000, viewBounds, size, size);
    const current = region.regionId === worldSpatial.regionId;
    ctx.strokeStyle = current ? "rgba(250,204,21,0.9)" : "rgba(226,232,240,0.35)";
    ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }
  ctx.restore();
}

function drawGameMinimapIfDue(now, options = {}) {
  const hudState = state.minimapHud;
  if (!hudState.elements) return;

  const config = resolveGameMinimapConfig();
  if (!config) return;

  const performanceMode = resolveGameMinimapPerformanceMode(config, now);
  const intervalMs = gameMinimapRefreshInterval(config, performanceMode);
  const fogDirty = state.minimapFog.dirty === true;
  // Ook een gewijzigde minimap tekent hooguit één keer per interval. Lopen markeerde hem elk frame
  // als gewijzigd, waardoor hij elk frame volledig opnieuw werd getekend (grootste FPS-kostenpost).
  // De markering blijft staan; de beweeglus tekent hem bij de eerstvolgende beurt.
  if (options.force !== true && now - hudState.lastDrawAt < intervalMs) {
    return;
  }
  const bake = resolveGameMinimapBake(config);
  const bounds = resolveGameMinimapBakeBounds(bake);
  const view = bounds ? ensureGameMinimapView(config, bounds) : null;
  const drawKey = performanceMode === "full" ? null : buildGameMinimapDrawKey(bake, view, performanceMode);
  if (!hudState.dirty && !fogDirty && performanceMode !== "full" && hudState.lastDrawKey === drawKey) {
    return;
  }

  const drawStartedAt = performance.now();
  hudState.lastDrawAt = now;
  hudState.lastDrawKey = drawKey;
  hudState.dirty = false;

  drawGameMinimap(config, bake, view, performanceMode);
  const drawFinishedAt = performance.now();
  hudState.lastDrawAt = drawFinishedAt;
  noteGameMinimapPerformance(drawFinishedAt - drawStartedAt, drawFinishedAt);
  recordGameLoopTiming("minimapDraw", drawFinishedAt - drawStartedAt, drawFinishedAt);
}

function updateHud(options = {}) {
  const els = state.debugHud.elements;
  if (!els) return;
  const now = performance.now();
  const expanded = Boolean(els.body && els.body.hidden === false);
  const refreshInterval = expanded ? DEBUG_HUD_EXPANDED_REFRESH_MS : DEBUG_HUD_COLLAPSED_REFRESH_MS;
  const elapsed = now - Number(state.debugHud.lastUpdateAt || 0);
  if (options.force !== true && elapsed < refreshInterval) {
    if (!state.debugHud.refreshTimerId) {
      state.debugHud.refreshTimerId = window.setTimeout(function () {
        state.debugHud.refreshTimerId = 0;
        updateHud({ force: true });
      }, Math.max(0, refreshInterval - elapsed));
    }
    return;
  }
  if (state.debugHud.refreshTimerId) {
    window.clearTimeout(state.debugHud.refreshTimerId);
    state.debugHud.refreshTimerId = 0;
  }
  state.debugHud.lastUpdateAt = now;
  if (els.hudPosition) els.hudPosition.textContent = state.position ? formatPosition(state.position) : "-";
  if (els.hudRevision) els.hudRevision.textContent = state.position ? String(state.position.revision) : "-";
  // The collapsed panel only displays this summary. Building the complete
  // network snapshot and touching dozens of hidden nodes was pure overhead.
  if (!expanded) return;
  const debugState = buildClientDebugState();
  if (els.hudUser) els.hudUser.textContent = state.user ? (state.user.username || state.user.email || state.user.id) : "-";
  if (els.hudPlayer) els.hudPlayer.textContent = state.player ? ((state.player.displayName || state.player.id) + " · " + state.player.id.slice(0, 8)) : "-";
  if (els.hudSession) els.hudSession.textContent = state.session ? ((state.session.deviceLabel || "unknown device") + " · " + state.session.id.slice(0, 8)) : "-";
  if (els.hudPosition) els.hudPosition.textContent = state.position ? formatPosition(state.position) : "-";
  if (els.hudSessions) els.hudSessions.textContent = `${state.connectedSessionCount || 0} live / ${state.activeSessionCount || 0} total`;
  if (els.hudRevision) els.hudRevision.textContent = state.position ? String(state.position.revision) : "-";
  if (els.hudLastSent) els.hudLastSent.textContent = state.debug.lastSentType ? (state.debug.lastSentType + " · " + formatDebugTimestamp(state.debug.lastSentAt)) : "-";
  if (els.hudLastSentSeq) els.hudLastSentSeq.textContent = String(state.net.lastSentInputSeq || 0);
  if (els.hudLastAckedSeq) els.hudLastAckedSeq.textContent = String(state.net.lastAckedInputSeq || 0);
  if (els.hudPendingInputs) els.hudPendingInputs.textContent = String(state.net.pendingInputs.length || 0);
  if (els.hudController) {
    const controllerSession = state.control.activeControllerSessionId || state.net.lastRemoteControllerSessionId || "-";
    const controllerLabel = state.control.isLocalController ? "local" : "passive";
    els.hudController.textContent = controllerLabel + " · " + String(controllerSession || "-").slice(0, 8);
  }
  if (els.hudLastTransport) els.hudLastTransport.textContent = state.net.lastTransport || "-";
  if (els.hudLastIgnored) els.hudLastIgnored.textContent = state.net.lastIgnoredReason || "-";
  if (els.hudServerSeq) els.hudServerSeq.textContent = String(state.net.lastServerSeq || 0);
  if (els.hudLastReceived) els.hudLastReceived.textContent = state.debug.lastReceivedType ? (state.debug.lastReceivedType + " · " + formatDebugTimestamp(state.debug.lastReceivedAt)) : "-";
  if (els.hudLastSource) els.hudLastSource.textContent = state.debug.lastSourceSessionId ? state.debug.lastSourceSessionId.slice(0, 8) : "-";
  if (els.hudLastError) els.hudLastError.textContent = state.debug.lastError || "-";
  if (els.hudWsRawState) els.hudWsRawState.textContent = debugState.wsRawState || "-";
  if (els.hudWsVisibleState) els.hudWsVisibleState.textContent = debugState.wsVisibleState || "-";
  if (els.hudReconnectAttempt) els.hudReconnectAttempt.textContent = String(debugState.reconnectAttempt || 0);
  if (els.hudReconnectSuppressedCount) els.hudReconnectSuppressedCount.textContent = String(debugState.reconnectSuppressedCount || 0);
  if (els.hudLastClose) {
    const code = debugState.lastCloseCode !== null && debugState.lastCloseCode !== undefined ? String(debugState.lastCloseCode) : "-";
    const reason = debugState.lastCloseReason ? String(debugState.lastCloseReason).slice(0, 36) : "-";
    els.hudLastClose.textContent = code + " · " + reason;
  }
  if (els.hudLastConnected) els.hudLastConnected.textContent = formatMetricMs(debugState.lastConnectedAgeMs);
  if (els.hudLastDisconnected) els.hudLastDisconnected.textContent = formatMetricMs(debugState.lastDisconnectedAgeMs);
  if (els.hudPingMs) els.hudPingMs.textContent = formatMetricMs(debugState.pingMs);
  if (els.hudAvgPingMs) els.hudAvgPingMs.textContent = formatMetricMs(debugState.avgPingMs);
  if (els.hudJitterMs) els.hudJitterMs.textContent = formatMetricMs(debugState.jitterMs);
  if (els.hudLastPongAgeMs) els.hudLastPongAgeMs.textContent = formatMetricMs(debugState.lastPongAgeMs);
  if (els.hudPacketAgeMs) els.hudPacketAgeMs.textContent = formatMetricMs(debugState.packetAgeMs);
  if (els.hudWorldId) els.hudWorldId.textContent = state.worldId || "-";
  if (els.hudLocalPlayerId) els.hudLocalPlayerId.textContent = state.player?.id || "-";
  if (els.hudRemotePlayers) els.hudRemotePlayers.textContent = String(debugState.remotePlayerCount || 0);
  if (els.hudWorldPlayers) els.hudWorldPlayers.textContent = String((debugState.remotePlayerCount || 0) + (state.player ? 1 : 0));
  if (els.hudRemotePacketAge) els.hudRemotePacketAge.textContent = formatMetricMs(debugState.remotePacketAgeMs);
  if (els.hudRemoteDelay) els.hudRemoteDelay.textContent = formatMetricMs(debugState.remoteInterpolationDelayMs);
  if (els.hudGameProject) {
    const projectName = state.gameProject?.project?.gameName || state.gameProject?.project?.id || state.gameProject?.projectId || "-";
    const schema = state.gameProject?.schemaVersion || state.schemaVersion || "-";
    els.hudGameProject.textContent = projectName === "-" ? schema : projectName + " · " + schema;
  }
  if (els.hudSchemaVersion) els.hudSchemaVersion.textContent = state.schemaVersion || state.gameProject?.schemaVersion || "-";
  if (els.hudBuildId) els.hudBuildId.textContent = state.buildId || "-";
  if (els.hudContentHash) els.hudContentHash.textContent = state.contentHash || "-";
  if (els.hudPublishedAt) els.hudPublishedAt.textContent = state.publishedAt || state.lastPublishedAt || "-";
  if (els.hudRemoteBufferSizes) {
    const bufferSizes = Array.isArray(debugState.remoteBufferSizes) ? debugState.remoteBufferSizes : [];
    const display = bufferSizes.length
      ? bufferSizes.slice(0, 6).map(function (item) {
        const playerId = String(item.playerId || "").slice(0, 8) || "unknown";
        return playerId + ":" + String(item.bufferSize || 0);
      }).join(", ") + (bufferSizes.length > 6 ? " +" + (bufferSizes.length - 6) : "")
      : "-";
    els.hudRemoteBufferSizes.textContent = display;
  }
  if (els.hudRemoteDropped) els.hudRemoteDropped.textContent = String(debugState.droppedStaleRemoteUpdates || 0);
  if (els.hudRemoteHardSnapCount) els.hudRemoteHardSnapCount.textContent = String(debugState.remoteHardSnapCount || 0);
  if (els.hudRemoteSmoothFrameCount) els.hudRemoteSmoothFrameCount.textContent = String(debugState.remoteSmoothFrameCount || 0);
  if (els.hudLastRemoteEventType) els.hudLastRemoteEventType.textContent = debugState.lastRemoteEventType || "-";
  if (els.hudRemoteIds) {
    const ids = Array.from(state.remote.players.keys());
    const display = ids.length ? ids.slice(0, 6).join(", ") + (ids.length > 6 ? " +" + (ids.length - 6) : "") : "-";
    els.hudRemoteIds.textContent = display;
  }
  if (els.hudMmoSettings) {
    const settings = debugState.mmoNetworkSettings || {};
    els.hudMmoSettings.textContent = [
      "preset " + (settings.networkPreset || "custom"),
      "tick " + Math.round(num(settings.serverTickRateHz, 0)) + "hz",
      "snap " + Math.round(num(settings.snapshotRateHz, 0)) + "hz",
      "input " + Math.round(num(settings.inputSendRateHz, 0)) + "hz",
      "send " + Math.round(num(settings.moveSendIntervalMs, 0)) + "ms",
      "interp " + Math.round(num(settings.remoteInterpolationBaseDelayMs, 0)) + "ms (" + Math.round(num(settings.remoteInterpolationMinDelayMs, 0)) + "-" + Math.round(num(settings.remoteInterpolationMaxDelayMs, 0)) + ")",
      "extra " + Math.round(num(settings.remoteMaxExtrapolationMs, 0)) + "ms",
      "reconcile " + (settings.reconciliationEnabled !== false ? "aan" : "uit") + " / pred " + (settings.predictionEnabled !== false ? "aan" : "uit"),
      "hold " + (settings.ownKeepPredictionDuringInput !== false ? "aan" : "uit"),
      "post " + Math.round(num(settings.ownPostInputHoldMs, 0)) + "ms",
      "stop " + Math.round(num(settings.ownStopResyncMaxUnits, 0)),
      "cap " + num(settings.ownActiveCorrectionMaxUnits, 0).toFixed(2),
      "smooth " + Math.round(num(settings.ownCorrectionBlendMs, 0)) + "ms",
      "snap " + num(settings.ownHardCorrectionThreshold, 0).toFixed(1)
    ].join(" · ");
  }
  if (els.hudMmoHealth) {
    const ready = debugState.mmoReady || {};
    els.hudMmoHealth.textContent = [
      "ready " + (ready.onlineReady ? "ja" : "nee"),
      "blocker " + (ready.blocker || "geen"),
      "protocol " + (debugState.movementProtocol || "geen"),
      "snap avg " + Math.round(num(debugState.avgSnapshotIntervalMs, 0)) + "ms",
      "max " + Math.round(num(debugState.maxSnapshotIntervalMs, 0)) + "ms",
      "backlog " + formatMetricMs(debugState.interpolationBacklogMs),
      "lag " + formatMetricMs(debugState.maxObserverLagMs),
      "jump " + num(debugState.maxRemoteJump, 0).toFixed(2),
      "drops " + String(debugState.droppedRemoteSamples || 0)
    ].join(" · ");
  }
  if (els.hudMinimapFog) {
    const fog = debugState.minimapFog || {};
    els.hudMinimapFog.textContent = [
      fog.enabled ? "aan" : "uit",
      "bron " + (fog.configSource || "geen"),
      "cells " + String(fog.discoveredCount || 0),
      "loaded " + (fog.loaded ? "ja" : "nee"),
      "cell " + String(fog.cellSize || 0),
      "radius " + String(fog.revealRadius || 0),
      "save " + String(fog.saveIntervalMs || 0) + "ms",
      "layer " + (fog.mapLayer || "overworld")
    ].join(" · ");
  }
}

function ensureRuntime(world) {
  const desiredAntialias = world?.world?.performance?.game?.antialias !== false;
  if (state.runtime && state.runtimeAntialias !== desiredAntialias) {
    state.runtime.destroy();
    state.runtime = null;
    window.__GK_GAME_RUNTIME = null;
  }
  if (!state.runtime) {
    state.runtime = createGkWorldRuntime(canvas, {
      mode: "game",
      antialias: desiredAntialias,
      hud: hud,
      hudPanelAdapter: createRuntimeHudPanelAdapter(),
      externalPlayerAuthority: true,
      localPlayerDisplayName: state.player?.displayName || state.player?.id || "",
      // Kevin 1-12: portret linksboven opnieuw na inladen en na omkleden (het oude plaatje gaat weg).
      onPlayerPortrait: function (url) {
        const old = gkPlayerPortrait;
        gkPlayerPortrait = url;
        if (old) window.setTimeout(() => URL.revokeObjectURL(old), 2000);
      },
      // Kevin 1-12: een portret van een teamgenoot/bot is klaar: HUD 1x opnieuw (de rij leest het plaatje zelf).
      onLookPortrait: function () { if (gkHud) gkHud.render(); },
      // Eerst de vijanden/NPC's en HUD-indeling, dan de camera en het 3D-beeld.
      onBeforeRenderFrame: function ({ now, note }) {
        // note = hoeveel ms elk deel kost, voor "cpu waar" in het meetpaneel (Kevin 21-12, laptop).
        const start = performance.now();
        if (state.movementLoopActive) stepMovement(now);
        const walked = performance.now();
        if (actorPresentation.frame(state.runtime, now)) syncRuntimeTargets();
        // Kevin 21-12: ook als je zelf stilstaat (eerst alleen tijdens jouw lopen: dan bleef een geluid doorlopen en even hard).
        maybeWorldSounds(now);
        const actors = performance.now();
        if (gkHud) gkHud.prepareFrame(now);
        if (note) { note("lopen", walked - start); note("wezens", actors - walked); note("hud", performance.now() - actors); }
      },
      // Alleen schermprojectie na het tekenen; hier geen camera of indeling meer wijzigen.
      onRenderFrame: function ({ now, note }) {
        const start = performance.now();
        if (gkHud) gkHud.frame(now);
        if (note) note("namen", performance.now() - start);
      },
      onLoadErrors: function (errors) {
        if (errors.length) showHudError("Asset kon niet laden: " + errors[0]);
      }
    });
    state.runtimeAntialias = desiredAntialias;
    window.__GK_GAME_RUNTIME = state.runtime;
    // Audio ronde 1 (Kevin 20-12): stappen en acties van characters (vóór het laden van modellen, dan worden de staptijden gemeten).
    if (typeof state.runtime.setCharacterSoundHook === "function") state.runtime.setCharacterSoundHook(onCharacterSound, 80);
    gameSfx();
    // Nieuwe HUD: scherpe 2D-namen in plaats van de 3D-bordjes boven NPC's, vijanden en items.
    if (typeof state.runtime.setRuntimeTargetNameplatesVisible === "function") state.runtime.setRuntimeTargetNameplatesVisible(false);
    if (gkHudDebug.on && typeof state.runtime.setPerformanceHud === "function") state.runtime.setPerformanceHud(gkHudDebug.slot, gkHudDebug.detail);
    if (typeof state.runtime.setPlayerPixelRatio === "function") state.runtime.setPlayerPixelRatio(gkHudPixels);
    if (typeof state.runtime.setLampLimit === "function") state.runtime.setLampLimit(gkHudLamps);
    if (typeof state.runtime.setRealLampCount === "function") state.runtime.setRealLampCount(gkHudRealLamps);
    if (typeof state.runtime.setFootIkRange === "function") state.runtime.setFootIkRange(gkHudFeet);
    if (typeof state.runtime.setGearMerge === "function") state.runtime.setGearMerge(gkHudMerge);
    if (typeof state.runtime.setBlobShadows === "function") state.runtime.setBlobShadows(gkHudBlobs);
    if (typeof state.runtime.setGearRange === "function") state.runtime.setGearRange(gkHudGearRange);
    if (typeof state.runtime.setShadowRange === "function") state.runtime.setShadowRange(gkHudShadow);
    if (typeof state.runtime.setTreeRange === "function") state.runtime.setTreeRange(gkHudTrees);
    if (typeof state.runtime.setDownloadRange === "function") state.runtime.setDownloadRange(gkHudDownload);
    if (typeof state.runtime.setViewRange === "function") state.runtime.setViewRange(gkHudView);
    if (typeof state.runtime.setFullPlayers === "function") state.runtime.setFullPlayers(gkHudFull);
    watchDownloads();
  }
  return state.runtime;
}

function currentLocalPlayerDisplayName() {
  return state.player?.displayName || state.player?.id || "";
}

function syncLocalPlayerNameplate() {
  if (!state.runtime || typeof state.runtime.setLocalPlayerDisplayName !== "function") return;
  state.runtime.setLocalPlayerDisplayName(currentLocalPlayerDisplayName());
}

function gameHudAnchorFromRuntimeAnchor(anchor, fallback = "right") {
  const value = String(anchor || "").trim();
  if (GAME_HUD_ANCHOR_SET.has(value)) return value;
  if (value.includes("left")) return "left";
  if (value.includes("right")) return "right";
  if (value.includes("top")) return "top";
  if (value.includes("bottom")) return "bottom";
  if (value.includes("center")) return "center";
  return normalizeGameHudAnchor(fallback, "right");
}

function createRuntimeHudPanelAdapter() {
  return {
    appendPanel: function (module, contentNode) {
      const anchor = gameHudAnchorFromRuntimeAnchor(module?.anchor, "right");
      const normalizedModule = {
        moduleId: hudModuleIdentity(module) || module?.hudId || module?.id || "runtime_hud_panel",
        nodeType: module?.nodeType || module?.type || "runtime_hud_panel",
        label: module?.label || module?.title || "",
        anchor: anchor
      };
      const frame = appendGameHudPanel("runtime", normalizedModule, contentNode, anchor);
      return {
        frame: frame,
        dispose: function () {
          if (frame && frame.isConnected) {
            captureGameHudFrameScroll(frame);
            frame.remove();
            scheduleGameHudDockRefresh();
          }
        }
      };
    }
  };
}

function showHudError(message) {
  const node = hud.querySelector(".hud-prompt");
  window.clearTimeout(state.hudErrorTimer);
  if (node) {
    node.textContent = "";
    node.style.display = "none";
  }
  showGameHudDialogueNotice(message, { title: "Error", tone: "error" });
}

// Bewaar de loopopdracht apart van de tijdelijke route naar een interactie.
function suspendPointerMovementForInteraction() {
  if (state.node03.suspendedPointerMovement || !state.pointer.active || state.pointer.interactionRoute) return;
  state.node03.suspendedPointerMovement = {
    held: isPointerHoldActive(),
    pointerId: state.pointer.pointerId,
    screenX: state.pointer.screenX,
    screenY: state.pointer.screenY,
    downAt: state.pointer.downAt,
    target: state.pointer.target ? { ...state.pointer.target } : null
  };
}

function resumePointerMovementAfterInteraction() {
  const saved = state.node03.suspendedPointerMovement;
  if (!saved || interactionOwnsMovement() || state.node03.pendingTargetAction || state.pointer.active) return;
  state.node03.suspendedPointerMovement = null;
  if (hasKeyboardMovementInput() || !isMmoGameplayReady() || isNode03Defeated()) return;
  if (saved.held) {
    state.pointer.active = true;
    state.pointer.pointerId = saved.pointerId;
    state.pointer.mode = "drag_to_move";
    state.pointer.moved = true;
    state.pointer.dragged = true;
    state.pointer.downAt = saved.downAt;
    state.pointer.screenX = saved.screenX;
    state.pointer.screenY = saved.screenY;
    refreshPointerTargetFromScreenPosition(saved.screenX, saved.screenY);
    noteLocalControlStart(false, "pointer-resume");
  } else if (saved.target) {
    startClickToMoveTarget(saved.target.x, saved.target.z, "interaction-resume");
  }
  if (hasMovementInput()) sendInputState({ force: true });
}

function interactionOwnsMovement() {
  // Kevin 9-12: de korte pauze rond een actie (klap, oppakken) duurt hooguit 2 s, ook als het antwoord van de server uitblijft.
  const paused = state.node03.keyboardPausedForAction && performance.now() - num(state.node03.keyboardPausedAt, 0) < 2000;
  return paused || (state.pointer.active && state.pointer.interactionRoute === true);
}

function cancelInteractionRouteForKeys() {
  const auto = state.node03.autoAttack;
  auto.chase = false;
  auto.following = false;
  clearNode03PendingTargetAction();
  state.node03.suspendedPointerMovement = null;
  clearPointerTarget(false);
}

function hasKeyboardMovementInput() {
  if (interactionOwnsMovement()) return false;
  return state.input.move_forward || state.input.move_back || state.input.move_left || state.input.move_right || hasStickMovementInput();
}

function pointerTargetDistance() {
  if (!state.pointer.target || !state.predictedPosition) return -1;
  return Math.hypot(state.pointer.target.x - state.predictedPosition.x, state.pointer.target.z - state.predictedPosition.z);
}

function clickMoveSelfRadius() {
  return Math.max(CLICK_MOVE_START_RADIUS, currentCollisionRadius() * CLICK_MOVE_SELF_RADIUS_MULTIPLIER);
}

function clickMoveArrivalRadius() {
  return CLICK_MOVE_ARRIVAL_RADIUS;
}

function hasMovementInput() {
  if (isNode03Defeated()) return false;
  if (rollActive()) return true;
  if (stunActive()) return false;
  if (hasKeyboardMovementInput()) return true;
  return state.pointer.active && state.pointer.moved && (state.pointer.target || state.pointer.lastHoldVector);
}

function refreshPointerTargetFromScreenPosition(screenX, screenY) {
  if (!state.runtime || typeof state.runtime.screenToGround !== "function") return false;
  if (!Number.isFinite(Number(screenX)) || !Number.isFinite(Number(screenY))) return false;
  const ground = state.runtime.screenToGround(screenX, screenY);
  if (!ground) return false;
  state.pointer.target = { x: ground.x, z: ground.z };
  if (state.predictedPosition) {
    const dx = state.pointer.target.x - state.predictedPosition.x;
    const dz = state.pointer.target.z - state.predictedPosition.z;
    const length = Math.hypot(dx, dz);
    if (length > 0.0001) {
      state.pointer.lastHoldVector = { x: dx / length, z: dz / length };
    }
  }
  return true;
}

function isPointerHoldActive() {
  return state.pointer.active
    && state.pointer.pointerId !== null
    && state.pointer.pointerId !== -1
    && state.pointer.downAt > 0;
}

// Een nieuwe klikroute vervangt de vorige. Laat de server eerst zijn opgebouwde rij met
// tussenpunten vergeten; anders werkt hij nog de oude route (bijvoorbeeld via een brug) af.
function interruptActiveClickRoute(reason = "click-route-replaced") {
  if (!state.pointer.active || state.pointer.mode !== "click_to_move" || isPointerHoldActive()) return false;
  sendInputState({ force: true, stop: true, reason: reason });
  return true;
}

function refreshPointerTargetFromActivePointer(options = {}) {
  if (!state.pointer.active) return false;
  if (state.pointer.mode === "click_to_move" && options.allowClickToMove !== true) return false;
  return refreshPointerTargetFromScreenPosition(state.pointer.screenX, state.pointer.screenY);
}

function shouldSendPointerTargetToServer() {
  if (!state.pointer.target) return false;
  if (state.pointer.routePending) return false;
  // While the mouse/finger is held down the client uses the pointer as a
  // direction hold. Sending the ground point would make the server walk to a
  // stale target and stop there while local prediction keeps moving.
  if (state.pointer.active && state.pointer.moved && isPointerHoldActive()) return false;
  return true;
}

function prepareClickMoveRoute(options = {}) {
  if (!state.pointer.target || !state.predictedPosition || !state.runtime?.findPlayerMovementPath) return false;
  const worldKey = state.runtimeWorldKey;
  if (state.pointer.routePending && state.pointer.routeWorldKey === worldKey) return true;
  const requestId = ++state.pointer.routeRequestId;
  const keepMoving = options.keepMoving === true && state.pointer.routeWorldKey === worldKey && state.pointer.route?.length > 0;
  if (!keepMoving) state.pointer.route = null;
  state.pointer.routePending = true;
  state.pointer.routeStartedAt = performance.now();
  state.pointer.routeGoal = null;
  state.pointer.routeWorldKey = worldKey;
  const goal = { ...state.pointer.target };
  state.runtime.findPlayerMovementPath({ ...state.predictedPosition }, goal, {
    radius: currentCollisionRadius(), arrivalRadius: state.pointer.routeArrivalRadius
  }).then(function (route) {
    if (requestId !== state.pointer.routeRequestId || !state.pointer.active) return;
    state.pointer.routePending = false;
    if (worldKey !== state.runtimeWorldKey || route.reason === "cancelled") return;
    if (!route.ok || !route.points.length) {
      if (keepMoving) return;
      clearMovementInput("click-route-unavailable");
      return;
    }
    state.pointer.route = route.points;
    state.pointer.routeGoal = goal;
    sendInputState({ force: true });
  });
  return true;
}

function clickMoveWaypoint(position = state.predictedPosition) {
  if (isPointerHoldActive()) return state.pointer.target;
  if ((!state.pointer.route || state.pointer.routeWorldKey !== state.runtimeWorldKey) && !prepareClickMoveRoute()) return null;
  if (state.pointer.routePending && !state.pointer.route?.length) return null;
  return nextPlayerRouteWaypoint(state.pointer.route, position, clickMoveArrivalRadius()) || state.pointer.target;
}

function targetArrivalRadius(target, includeRadius = false) {
  const reach = Math.max(0, num(target?.range, 0)) + (includeRadius ? Math.max(0, num(target?.radius, 0)) : 0);
  return Math.max(0, reach - 0.25);
}

function isWalkingToTarget(target) {
  return Boolean(target && state.pointer.active && state.pointer.mode === "click_to_move" && !isPointerHoldActive()
    && state.pointer.target && Math.hypot(state.pointer.target.x - num(target.x, 0), state.pointer.target.z - num(target.z, 0)) < 0.1);
}

function startClickToMoveTarget(worldX, worldZ, source = null, options = {}) {
  if (!isMmoGameplayReady()) return false;
  if (isNode03Defeated()) {
    clearLocalMovementForDefeat({ force: true, sendStop: true });
    renderNode04Hud();
    return false;
  }
  const interactionRoute = ["node03-target", "node04-target", "node05-target", "hud-talk", "attack-follow", "lore-target", "portal-target"].includes(source);
  if (interactionRoute) suspendPointerMovementForInteraction();
  else state.node03.suspendedPointerMovement = null;
  if (source !== "attack-follow") stopAutoAttack();
  interruptActiveClickRoute(source ? source + "-replaced" : "click-route-replaced");
  clearPointerTarget(false);
  state.pointer.active = true;
  state.pointer.pointerId = null;
  state.pointer.mode = "click_to_move";
  state.pointer.downX = 0;
  state.pointer.downY = 0;
  state.pointer.screenX = 0;
  state.pointer.screenY = 0;
  state.pointer.downAt = performance.now();
  state.pointer.blockedSince = 0;
  state.pointer.lastDistanceToTarget = -1;
  state.pointer.moved = true;
  state.pointer.dragged = false;
  state.pointer.lastHoldVector = null;
  state.pointer.target = { x: Number(worldX) || 0, z: Number(worldZ) || 0 };
  state.pointer.interactionRoute = interactionRoute;
  state.pointer.routeArrivalRadius = Math.max(0, num(options.arrivalRadius, 0));
  if (pointerTargetDistance() <= clickMoveSelfRadius()) {
    clearPointerTarget(false);
    return false;
  }
  if (!prepareClickMoveRoute()) return false;
  noteLocalControlStart(true, source || "click-to-move");
  return true;
}

function currentMoveVector() {
  // U3b: rollen gaat de rolrichting op, verdoofd staat stil.
  if (rollActive()) return { x: playerMoveState.rollX, z: playerMoveState.rollZ };
  if (stunActive()) return { x: 0, z: 0 };
  const basis = state.runtime && typeof state.runtime.getCameraGroundBasis === "function"
    ? state.runtime.getCameraGroundBasis()
    : null;
  const forward = basis?.forward || { x: 0, z: -1 };
  const right = basis?.right || { x: -1, z: 0 };
  let x = 0;
  let z = 0;
  if (hasKeyboardMovementInput()) {
    // Stuur ten opzichte van de huidige camera: zijwaarts vasthouden blijft
    // een bocht maken; terug naar boven loopt verder in de nieuwe kijkrichting.
    if (hasStickMovementInput()) {
      const stick = cameraInput.stick;
      return { x: forward.x * -stick.y + right.x * stick.x, z: forward.z * -stick.y + right.z * stick.x };
    }
    if (state.input.move_forward) { x += forward.x; z += forward.z; }
    if (state.input.move_back) { x -= forward.x; z -= forward.z; }
    if (state.input.move_left) { x -= right.x; z -= right.z; }
    if (state.input.move_right) { x += right.x; z += right.z; }
    return { x, z };
  }
  if (state.pointer.active && state.pointer.moved) {
    const pointerHeld = isPointerHoldActive();
    if (pointerHeld && state.pointer.mode === "click_to_move") {
      refreshPointerTargetFromActivePointer({ allowClickToMove: true });
    }
    if (state.pointer.mode === "click_to_move") {
      if (!state.pointer.target || !state.predictedPosition) return { x: 0, z: 0 };
      const waypoint = clickMoveWaypoint();
      if (!waypoint) return { x: 0, z: 0 };
      x = waypoint.x - state.predictedPosition.x;
      z = waypoint.z - state.predictedPosition.z;
      const length = Math.hypot(x, z);
      if (length <= clickMoveArrivalRadius() && (!state.pointer.route || state.pointer.route.length <= 1)) {
        if (pointerHeld && state.pointer.lastHoldVector) {
          return { x: state.pointer.lastHoldVector.x, z: state.pointer.lastHoldVector.z };
        }
        if (state.node03.autoAttack.following && state.node03.autoAttack.targetId) {
          // Een oud route-eindpunt is geen einde van de achtervolging.
          state.pointer.routeGoal = null;
          state.node03.autoAttack.followAt = 0;
          return { x: 0, z: 0 };
        }
        clearMovementInput("click-target-arrived", { finalPointerTarget: localStopPointForServer() });
        maybeRunPendingNode03TargetAction("arrived");
        // Client-only interacties (verhaal/portal) hebben geen node-actie die de aankomst opvangt.
        // Voer ze hier direct uit voordat stepMovement door de nulvector vroegtijdig terugkeert.
        maybeOpenPendingPortal(performance.now());
        maybeReadPendingLore(performance.now());
        return { x: 0, z: 0 };
      }
      if (length > 0.0001) {
        state.pointer.lastHoldVector = { x: x / length, z: z / length };
      }
      return { x, z };
    }
    refreshPointerTargetFromActivePointer();
    if (state.pointer.target && state.predictedPosition) {
      x = state.pointer.target.x - state.predictedPosition.x;
      z = state.pointer.target.z - state.predictedPosition.z;
      const length = Math.hypot(x, z);
      if (length > 0.0001) {
        state.pointer.lastHoldVector = { x: x / length, z: z / length };
        return { x, z };
      }
    }
    if (state.pointer.lastHoldVector) {
      return { x: state.pointer.lastHoldVector.x, z: state.pointer.lastHoldVector.z };
    }
  }
  return { x, z };
}

function currentSpeed() {
  const player = state.gameWorld?.player || {};
  const moveSpeed = Math.max(0.1, num(player.moveSpeed, 6));
  const sprintMultiplier = Math.min(10, Math.max(1, num(player.sprintMultiplier, 1.6)));
  if (rollActive()) return playerMoveState.rollSpeed;
  const maximum = moveSpeed * (sprintActive() ? sprintMultiplier : 1) * (playerMoveState.blocking ? moveRules().blockSpeedPct / 100 : 1);
  const auto = state.node03.autoAttack;
  if (!auto.following || !auto.matchingSpeed || !state.pointer.active || hasKeyboardMovementInput()
    || isPointerHoldActive() || state.pointer.route?.length > 1) return maximum;
  const target = autoAttackTarget();
  if (!target || !state.predictedPosition) return maximum;
  const distance = Math.hypot(target.x - state.predictedPosition.x, target.z - state.predictedPosition.z);
  const gap = distance - auto.matchDistance;
  if (gap > 1.5) return maximum;
  // Op de gewenste afstand dezelfde snelheid; afstandsfouten rustig inlopen.
  // De server volgt de werkelijk gelopen routepunten en blijft zijn eigen snelheidslimiet gebruiken.
  return Math.min(maximum, Math.max(0, auto.targetSpeed + gap * 2.5));
}

function sprintActive() {
  return state.gameWorld?.player?.alwaysRun === true || state.input.sprint === true;
}

function currentCollisionRadius() {
  return Math.max(0.05, num(state.gameWorld?.player?.collisionRadius, 0.5));
}

function snapshotWorldKey(snapshot) {
  const world = snapshot?.gameWorld || null;
  const baseKey = String(
    snapshot?.worldPublishedAt
    || snapshot?.publishedAt
    || world?.publishedAt
    || snapshot?.contentHash
    || world?.contentHash
    || snapshot?.buildId
    || world?.buildId
    || snapshot?.worldId
    || ""
  );
  const zoneKey = String(
    world?.activeZoneId
    || world?.zonePackage?.zoneId
    || snapshot?.position?.zoneId
    || ""
  );
  return baseKey + "|zone:" + zoneKey;
}

function activeGameWorldZoneId() {
  return String(
    state.gameWorld?.activeZoneId
    || state.gameWorld?.zonePackage?.zoneId
    || state.gameProject?.runtime?.activeZoneId
    || ""
  ).trim();
}

function maybeRefreshWorldForPositionZone(position) {
  const nextZoneId = String(position?.zoneId || "").trim();
  if (!nextZoneId) return;
  if (state.portalTravel.active) {
    state.portalTravel.targetZoneId = nextZoneId;
    return;
  }
  const currentZoneId = activeGameWorldZoneId();
  const node03ZoneId = String(state.node03.snapshot?.zoneId || "").trim();
  if ((!currentZoneId || currentZoneId === nextZoneId) && (!node03ZoneId || node03ZoneId === nextZoneId)) return;
  if ((!currentZoneId || currentZoneId === nextZoneId) && node03ZoneId && node03ZoneId !== nextZoneId) {
    // De wereld klopt al; alleen de targets lopen achter. Herlaad die, niet de hele wereld (dat gaf een
    // tweede herbouw met een wit scherm en een hapering, telkens opnieuw zolang de targets achterliepen).
    if (!state.node03.loadInFlight) loadNode03State({ silent: true });
    return;
  }
  if (state.sync.zoneRefreshInFlight && state.sync.pendingZoneId === nextZoneId) return;
  state.sync.zoneRefreshInFlight = true;
  state.sync.pendingZoneId = nextZoneId;
  state.sync.zoneRefreshTimerId = window.setTimeout(async function () {
    state.sync.zoneRefreshTimerId = 0;
    if (state.portalTravel.active) {
      state.sync.pendingZoneId = null;
      state.sync.zoneRefreshInFlight = false;
      return;
    }
    try {
      await loadSessionState({
        forceWorld: true,
        showLoading: false,
        keepPrediction: true,
        reason: "zone-change"
      });
    } finally {
      if (state.sync.pendingZoneId === nextZoneId) state.sync.pendingZoneId = null;
      state.sync.zoneRefreshInFlight = false;
    }
  }, 0);
}

function applyRuntimePosition(position, options = {}) {
  if (!state.runtime || !position) return;
  state.runtime.setPlayerState(position, {
    immediate: options.immediate !== false && options.reconcile !== true,
    reconcile: options.reconcile === true,
    smoothFacing: options.smoothFacing === true,
    animationState: options.animationState,
    reconcileDurationMs: options.reconcileDurationMs
  });
}

function animationProfileForCharacter(gameWorld, player, modelAssetId) {
  const classId = player?.selectedCharacterId || null;
  const characters = gameWorld?.gameProject?.catalogs?.playableCharacters || {};
  const character = classId ? characters[classId] : null;
  const profile = character?.animationProfiles?.[modelAssetId];
  return profile && typeof profile === "object" ? Object.assign({}, profile) : null;
}

// Klassen: je eigen character heeft zijn eigen uiterlijk én animatieprofiel. Het spelermodel van de
// wereld blijft de standaard voor spelers zonder eigen model.
function withOwnCharacterModel(gameWorld, player) {
  const own = player?.modelAssetId || null;
  if (!gameWorld?.player || !own) return gameWorld;
  const base = gameWorld.player.defaultModelAssetId !== undefined ? gameWorld.player.defaultModelAssetId : (gameWorld.player.modelAssetId || null);
  const profile = animationProfileForCharacter(gameWorld, player, own);
  const animation = profile ? {
    animationProfile: profile,
    idleAnimation: profile.idle || gameWorld.player.idleAnimation || null,
    walkAnimation: profile.walk || gameWorld.player.walkAnimation || null,
    runAnimation: profile.run || gameWorld.player.runAnimation || null
  } : {};
  return Object.assign({}, gameWorld, { player: Object.assign({}, gameWorld.player, animation, { modelAssetId: own, defaultModelAssetId: base }) });
}

function primeHttpSnapshotState(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return;
  applyServerHealth(snapshot.serverPerf);
  state.user = snapshot.user || state.user;
  state.session = snapshot.session || state.session;
  state.csrfToken = snapshot.csrfToken || state.csrfToken;
  state.player = snapshot.player || state.player;
  state.spawn = clonePosition(snapshot.spawn || state.spawn);
  state.activeSessionCount = snapshot.activeSessionCount || 0;
  state.connectedSessionCount = snapshot.connectedSessionCount || 0;
  state.worldId = snapshot.worldId || state.worldId;
  state.gameWorld = withOwnCharacterModel(snapshot.gameWorld || state.gameWorld, state.player);
  state.gameProject = snapshot.gameProject || state.gameWorld?.gameProject || state.gameProject;
  if (gkHud && typeof gkHud.setMapPresentation === "function") {
    gkHud.setMapPresentation(state.gameWorld?.minimap?.game?.presentation || null);
  }
  state.remote.interpolationDelayMs = mmoNetworkSettings().remoteInterpolationBaseDelayMs;
  state.remote.remoteRenderDelayMs = state.remote.interpolationDelayMs;
  state.schemaVersion = snapshot.schemaVersion || state.gameWorld?.schemaVersion || state.gameProject?.schemaVersion || state.schemaVersion;
  state.buildId = snapshot.buildId || state.gameWorld?.buildId || state.gameProject?.buildId || state.buildId;
  state.contentHash = snapshot.contentHash || state.gameWorld?.contentHash || state.gameProject?.contentHash || state.contentHash;
  state.publishedAt = snapshot.publishedAt || snapshot.worldPublishedAt || state.gameWorld?.publishedAt || state.publishedAt;
  state.remote.worldId = state.worldId;
  state.mmoReady.httpSnapshotLoaded = true;
}

// FIX-9: ignore anything older than what we already know, so a delayed WS frame or a stale
// HTTP fallback response can never rubber-band the player back to an earlier place.
function shouldApplyServerPosition(next) {
  return shouldApplyServerRevision(state.position?.revision, next?.revision);
}

function applySnapshotToRuntime(snapshot, options = {}) {
  const snapshotTransport = options.transport || "snapshot";
  const incomingPosition = normalizeIncomingServerPosition(snapshot?.position || snapshot?.spawn || state.position, snapshotTransport);
  primeHttpSnapshotState(snapshot);
  if (state.gameWorld) {
    const runtime = ensureRuntime(state.gameWorld);
    syncLocalPlayerNameplate();
    const nextWorldKey = snapshotWorldKey(snapshot);
    if (!state.runtimeWorldKey || state.runtimeWorldKey !== nextWorldKey || options.forceWorld === true) {
      clearRemotePlayers("world-reset");
      const keepLocalPosition = options.keepPrediction === true && state.predictedPosition && incomingPosition?.teleport !== true;
      runtime.setWorld(state.gameWorld, {
        // Bij een zonewissel te voet blijft de speler op zijn voorspelde plek (geen frame terug naar de server).
        playerState: keepLocalPosition ? Object.assign({}, incomingPosition, clonePosition(state.predictedPosition)) : incomingPosition,
        // Ook bij een zonewissel te voet eerst de chunks rond de speler opbouwen en de rest spreiden, in plaats
        // van alles in één frame (dat gaf een seconde stilstand op de grens).
        progressiveChunkBootstrap: incomingPosition?.teleport === true || options.reason === "zone-change"
      });
      state.runtimeWorldKey = nextWorldKey;
      state.debug.worldRebuilds = (Number(state.debug.worldRebuilds) || 0) + 1;
      restoreRemotePlayersForZone();
    }
    syncLocalPlayerNameplate();
    syncRuntimeTargets();
  }
  state.mmoReady.runtimeReady = Boolean(state.runtime);
  if (incomingPosition) {
    applyAuthoritativeUpdate(incomingPosition, {
      transport: snapshotTransport,
      keepPrediction: options.keepPrediction === true
    });
  }
  refreshMmoDebugHud();
  refreshGameMinimapHud();
  loadMinimapFogDiscovery(resolveGameMinimapConfig());
  maybeMarkMmoOnlineReady("snapshot");
}

function applyMmoBootstrap(snapshot) {
  const payload = snapshot && typeof snapshot === "object" ? snapshot : {};
  const localPlayer = payload.localPlayer && typeof payload.localPlayer === "object" ? payload.localPlayer : null;
  const connection = payload.connection && typeof payload.connection === "object" ? payload.connection : null;
  const presence = payload.presence && typeof payload.presence === "object" ? payload.presence : null;
  state.mmoReady.bootstrapReceived = true;
  if (connection) {
    if (connection.worldId) state.worldId = connection.worldId;
  }
  if (localPlayer) {
    updateFromConnectionSnapshot({
      player: localPlayer.player || null,
      position: localPlayer.position || null,
      activeSessionCount: localPlayer.activeSessionCount,
      connectedSessionCount: localPlayer.connectedSessionCount
    });
  }
  if (presence) {
    applyRemotePresenceSnapshot(Object.assign({}, presence, {
      serverTimeMs: payload.serverTimeMs ?? presence.serverTimeMs ?? null,
      serverSeq: payload.serverSeq ?? presence.serverSeq ?? 0,
      serverSentAtMs: payload.serverSentAtMs ?? payload.serverTimeMs ?? presence.serverSentAtMs ?? null
    }));
  }
  state.mmoReady.connectionReadyReceived = true;
  state.mmoReady.playerStateReceived = true;
  maybeMarkMmoOnlineReady("bootstrap");
}

function updateServerPositionFromBroadcast(payload) {
  // player:state_changed nests only x/y/z/rotationY under `.position`; revision/updatedAt/
  // sourceSessionId/sourceDevice/animationState/moving are siblings at the top level.
  const nextPosition = normalizeIncomingServerPosition(payload, "ws");
  if (!nextPosition) return;
  const applied = applyAuthoritativeUpdate(nextPosition, { transport: "ws" });
  if (!applied) {
    updateHud();
    return;
  }
  updateHud();
}

function updateFromConnectionSnapshot(snapshot) {
  if (!snapshot) return;
  if (snapshot.user) state.user = snapshot.user;
  if (snapshot.session) state.session = snapshot.session;
  if (snapshot.player) state.player = snapshot.player;
  if (typeof snapshot.activeSessionCount === "number") state.activeSessionCount = snapshot.activeSessionCount;
  if (typeof snapshot.connectedSessionCount === "number") state.connectedSessionCount = snapshot.connectedSessionCount;
  if (snapshot.position || snapshot.spawn) {
    applyAuthoritativeUpdate(normalizeIncomingServerPosition(snapshot.position || snapshot.spawn, "ws-state"), {
      transport: "ws",
      keepPrediction: hasMovementInput()
    });
  }
  updateHud();
  syncLocalPlayerNameplate();
}

function applyRemotePresenceSnapshot(snapshot) {
  const payload = snapshot && typeof snapshot === "object" ? snapshot : {};
  const worldId = payload.worldId || payload.world_id || state.worldId || null;
  if (!remoteWorldMatches(worldId)) {
    state.remote.droppedStaleUpdates += 1;
    return;
  }
  const players = Array.isArray(payload.players) ? payload.players : [];
  const seen = new Set();
  state.remote.worldId = worldId || state.remote.worldId || null;
  state.remote.lastSnapshotAt = performance.now();
  state.remote.lastPacketAt = state.remote.lastSnapshotAt;
  state.remote.lastPacketType = "world:presence_snapshot";
  state.remote.lastRemoteEventType = "world:presence_snapshot";
  state.remote.lastSnapshotPlayerIds = [];
  for (const player of players) {
    if (!player || typeof player !== "object") continue;
    if (player.isSelfAccount === true) continue;
    if (!player.playerId || !remoteWorldMatches(player.worldId || worldId)) continue;
    seen.add(String(player.playerId));
    state.remote.lastSnapshotPlayerIds.push(String(player.playerId));
    upsertRemotePlayerEntry(Object.assign({}, player, {
      serverTimeMs: payload.serverTimeMs ?? player.serverTimeMs ?? null,
      serverSeq: payload.serverSeq ?? player.serverSeq ?? 0,
      serverSentAtMs: payload.serverSentAtMs ?? payload.serverTimeMs ?? player.serverSentAtMs ?? null
    }), { reset: true, type: "world:presence_snapshot" });
  }
  for (const existingId of Array.from(state.remote.players.keys())) {
    const entry = state.remote.players.get(existingId);
    if (!entry) continue;
    if (entry.worldId && worldId && entry.worldId !== worldId) continue;
    if (!seen.has(existingId)) {
      removeRemotePlayerEntry(existingId, "snapshot-prune", { revision: entry.revision, updatedAt: entry.updatedAt });
    }
  }
  state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
  state.mmoReady.presenceSnapshotReceived = true;
  maybeMarkMmoOnlineReady("presence_snapshot");
  updateHud();
  syncRemotePlayers(performance.now());
}

function applyRemotePlayerJoined(payload) {
  const sample = normalizeRemotePlayerPayload(payload);
  if (!sample.playerId || !sample.worldId) return;
  if (!remoteWorldMatches(sample.worldId)) {
    state.remote.droppedStaleUpdates += 1;
    return;
  }
  state.remote.worldId = sample.worldId || state.remote.worldId || null;
  state.remote.lastPacketAt = performance.now();
  state.remote.lastPacketType = "remote_player:joined";
  state.remote.lastRemoteEventType = "remote_player:joined";
  upsertRemotePlayerEntry(payload, { reset: true, type: "remote_player:joined" });
  state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
  updateHud();
  syncRemotePlayers(performance.now());
}

function applyRemotePlayerStateChanged(payload) {
  const sample = normalizeRemotePlayerPayload(payload);
  if (!sample.playerId || !sample.worldId) return;
  if (!remoteWorldMatches(sample.worldId)) {
    state.remote.droppedStaleUpdates += 1;
    return;
  }
  state.remote.worldId = sample.worldId || state.remote.worldId || null;
  state.remote.lastPacketAt = performance.now();
  state.remote.lastPacketType = "remote_player:state_changed";
  state.remote.lastRemoteEventType = "remote_player:state_changed";
  upsertRemotePlayerEntry(payload, { type: "remote_player:state_changed" });
  state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
  updateHud();
}

function applyRemotePlayerLeft(payload) {
  const sample = normalizeRemotePlayerPayload(payload);
  if (!sample.playerId) return;
  if (!remoteWorldMatches(sample.worldId)) {
    state.remote.droppedStaleUpdates += 1;
    return;
  }
  state.remote.worldId = sample.worldId || state.remote.worldId || null;
  state.remote.lastPacketAt = performance.now();
  state.remote.lastPacketType = "remote_player:left";
  state.remote.lastRemoteEventType = "remote_player:left";
  removeRemotePlayerEntry(sample.playerId, "remote_player:left", sample);
  state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
  updateHud();
}

function applyRemotePlayerDespawn(payload) {
  const playerId = String(payload?.playerId || "").trim();
  if (!playerId) return;
  hideRemotePlayerEntry(playerId);
  state.remote.lastRemoteEventType = "remote_player:despawn";
  updateHud();
}

// 100 spelers (Kevin 20-11): de server stuurt een volledige spelersupdate als iemand in beeld komt (of als naam, model
// of zone verandert) en daarna een kleine: i = kort nummer, r = draaiing, m = loopt, a = animatie (0 stil, 1 lopen,
// 2 rennen), v = revisie, q = laatst verwerkte invoer, t = teleport. Hier wordt de kleine weer volledig gemaakt.
const SNAPSHOT_ANIMATIONS = ["idle", "walk", "run"];

function rememberFullSnapshotRecord(record) {
  const netId = Number(record?.n);
  if (record?.playerId && Number.isFinite(netId) && netId > 0) state.remote.fullRecordByNetId.set(netId, record);
}

function expandSnapshotRecord(record) {
  if (!record || typeof record !== "object") return null;
  if (record.playerId) {
    rememberFullSnapshotRecord(record);
    return record;
  }
  const netId = Number(record.i);
  const base = Number.isFinite(netId) ? state.remote.fullRecordByNetId.get(netId) : null;
  if (!base) {
    // Onbekend nummer (zou niet mogen): vraag de stand opnieuw, dan stuurt de server iedereen weer volledig.
    const nowAt = performance.now();
    if (nowAt - state.remote.lastMissingRecordRequestAt > 2000 && state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.remote.lastMissingRecordRequestAt = nowAt;
      try { state.ws.send(JSON.stringify({ type: "player:request_state" })); } catch {}
    }
    return null;
  }
  const full = Object.assign({}, base, {
    x: record.x,
    y: record.y,
    z: record.z,
    rotationY: record.r,
    moving: record.m === 1,
    animationState: SNAPSHOT_ANIMATIONS[Number(record.a) || 0] || "idle",
    revision: record.v,
    lastProcessedInputSeq: record.q,
    teleport: record.t === 1
  });
  state.remote.fullRecordByNetId.set(netId, Object.assign({}, full, { teleport: false }));
  return full;
}

function applyRemotePlayerSpawn(payload) {
  const playerId = String(payload?.playerId || "").trim();
  if (!playerId) return;
  rememberFullSnapshotRecord(payload);
  const remembered = state.remote.lastPacketByPlayerId.get(playerId) || {};
  upsertRemotePlayerEntry(Object.assign({}, remembered, payload), { reset: true, type: "remote_player:spawn" });
  state.remote.lastRemoteEventType = "remote_player:spawn";
  updateHud();
  syncRemotePlayers(performance.now());
}

function scheduleInitialSocketStateFallback(socket) {
  if (!socket) return;
  if (socket._gkInitialStateTimer) window.clearTimeout(socket._gkInitialStateTimer);
  socket._gkInitialStateTimer = window.setTimeout(function () {
    socket._gkInitialStateTimer = null;
    if (socket !== state.ws || socket.readyState !== WebSocket.OPEN) return;
    const missingInitialState = !state.mmoReady.connectionReadyReceived
      || !state.mmoReady.playerStateReceived
      || !state.mmoReady.presenceSnapshotReceived;
    if (!missingInitialState) return;
    try { socket.send(JSON.stringify({ type: "player:request_state" })); } catch {}
  }, 750);
}

async function openWebSocket() {
  if (!state.session || !state.wantReconnect) return;
  if (state.wsTicketInFlight) return;
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  resetMmoConnectionReadiness("open");
  const attemptId = state.wsConnectionAttemptId + 1;
  state.wsConnectionAttemptId = attemptId;
  state.wsTicketInFlight = true;
  updateWsStatus(state.wsConnectedOnce ? "reconnecting" : "connecting", state.wsConnectedOnce ? "reconnecting" : "connecting", {
    attemptId: attemptId,
    immediate: state.wsConnectedOnce !== true
  });
  let ticket = "";
  let useLegacySocket = state.wsUseLegacy === true;
  if (!useLegacySocket) {
    try {
      const response = await gameFetch(JOIN_TICKET_PATH, {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" }
      });
      if (response.status === 401) {
        state.wsTicketInFlight = false;
        state.wantReconnect = false;
        window.location.href = "/login/?next=%2Fgame%2F";
        return;
      }
      const payload = await response.json().catch(function () { return null; });
      if (!response.ok || !payload?.ticket) throw new Error(payload?.message || "Join-ticket kon niet worden opgehaald.");
      ticket = payload.ticket;
    } catch (error) {
      if (attemptId !== state.wsConnectionAttemptId) {
        state.wsTicketInFlight = false;
        return;
      }
      // Rolling deploy/proxy-compatibiliteit: de server houdt deze route tot F6 beschikbaar.
      // Eén mislukte v1-bootstrap mag de speler niet permanent op waiting_for_socket laten staan.
      state.wsUseLegacy = true;
      useLegacySocket = true;
      state.debug.lastError = "Protocol-v1 bootstrap mislukt; legacy WebSocket wordt gebruikt: " + String(error?.message || error || "join-ticket mislukt");
    }
  }
  state.wsTicketInFlight = false;
  if (!state.wantReconnect || attemptId !== state.wsConnectionAttemptId) return;
  let socket;
  try {
    socket = useLegacySocket
      ? new WebSocket(buildLegacyGameWsUrl())
      : new WebSocket(buildGameWsUrl(), PROTOCOL_NAME);
  } catch (error) {
    state.wsUseLegacy = true;
    state.debug.lastError = String(error?.message || error || "WebSocket openen mislukt.");
    scheduleReconnect();
    return;
  }
  socket._gkConnectionAttemptId = attemptId;
  socket._gkLegacy = useLegacySocket;
  socket._gkAuthenticated = useLegacySocket;
  socket._gkJoinTicket = ticket;
  state.ws = socket;
  // Kevin 20-11: tel het verkeer (berichten en bytes per seconde), zichtbaar in de tooltip van het serverlampje.
  const rawSend = socket.send.bind(socket);
  socket.send = function (data) {
    netTraffic.outCount += 1;
    netTraffic.outBytes += typeof data === "string" ? data.length : Number(data?.byteLength || 0);
    return rawSend(data);
  };
  // Een verbindingspoging die blijft hangen (proxy of server antwoordt niet) gaf minutenlang "waiting_for_socket":
  // de browser heeft geen eigen time-out en er kwam geen nieuwe poging. Na een paar seconden opnieuw proberen.
  socket._gkConnectTimer = window.setTimeout(function () {
    if (socket.readyState !== WebSocket.CONNECTING || socket._gkConnectionAttemptId !== state.wsConnectionAttemptId) return;
    state.debug.lastError = "WS connect timeout";
    if (!socket._gkLegacy) state.wsUseLegacy = true;
    try { socket.close(); } catch {}
    if (state.ws === socket) state.ws = null;
    scheduleReconnect();
  }, WS_CONNECT_TIMEOUT_MS);
  socket.addEventListener("open", function () {
    if (socket._gkConnectionAttemptId !== state.wsConnectionAttemptId) return;
    if (socket._gkLegacy) {
      window.clearTimeout(socket._gkConnectTimer);
      state.reconnectAttempt = 0;
      state.net.lastWsOpenAt = performance.now();
      state.mmoReady.socketOpen = true;
      markWsConnected();
      startPingLoop(socket, socket._gkConnectionAttemptId);
      scheduleInitialSocketStateFallback(socket);
      maybeMarkMmoOnlineReady("legacy_open");
      return;
    }
    try {
      socket.send(JSON.stringify({ type: "auth", v: PROTOCOL_VERSION, ticket: socket._gkJoinTicket }));
      socket._gkJoinTicket = "";
    } catch (error) {
      state.debug.lastError = String(error?.message || error || "socket auth send failed");
    }
  });

  socket.addEventListener("message", function (event) {
    if (socket._gkConnectionAttemptId !== state.wsConnectionAttemptId) return;
    netTraffic.inCount += 1;
    netTraffic.inBytes += typeof event.data === "string" ? event.data.length : Number(event.data?.byteLength || 0);
    handleSocketMessage(event.data);
  });

  socket.addEventListener("close", function (event) {
    if (!socket._gkLegacy && !socket._gkAuthenticated && !socket._gkIntentionalClose) {
      state.wsUseLegacy = true;
    }
    handleSocketClose(socket, event);
  });

  socket.addEventListener("error", function () {
    if (socket._gkConnectionAttemptId !== state.wsConnectionAttemptId) return;
    if (socket.readyState !== WebSocket.CLOSED) {
      updateWsStatus(state.wsConnectedOnce ? "reconnecting" : "connecting", state.wsConnectedOnce ? "reconnecting" : "connecting", {
        attemptId: attemptId
      });
    }
  });
}

function closeWebSocket(intentional = true) {
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  stopPingLoop();
  if (!state.ws) return;
  const socket = state.ws;
  socket._gkIntentionalClose = intentional;
  try {
    socket.close(1000, intentional ? "client-close" : "disconnect");
  } catch {
    try { socket.terminate(); } catch {}
  }
}

function handleSocketClose(socket, event) {
  if (socket) window.clearTimeout(socket._gkConnectTimer);
  if (socket?._gkInitialStateTimer) window.clearTimeout(socket._gkInitialStateTimer);
  if (!socket || socket._gkConnectionAttemptId !== state.wsConnectionAttemptId) return;
  if (state.ws === socket) state.ws = null;
  stopPingLoop();
  resetMmoConnectionReadiness("close");
  state.lastCloseCode = Number(event?.code) || null;
  state.lastCloseReason = String(event?.reason || "");
  state.debug.lastError = "WS close " + event.code + " " + (event.reason || "");
  clearMovementInput("ws-close", { resetSprint: true });
  if (socket._gkIntentionalClose) {
    updateWsStatus("disconnected", "disconnected", { immediate: true, final: true });
    return;
  }
  if (event.code === 4001) {
    state.wantReconnect = false;
    stopRemoteFrameLoop();
    clearRemotePlayers("session-ended");
    updateWsStatus("disconnected", "session ended", { immediate: true, final: true });
    window.location.href = "/login/?next=%2Fgame%2F";
    return;
  }
  if (event.code === 4408) {
    state.wantReconnect = false;
    stopRemoteFrameLoop();
    clearRemotePlayers("rate-limited");
    updateWsStatus("disconnected", "rate limited", { immediate: true, final: true });
    showOverlay("WebSocket rate limit overschreden. Herlaad de pagina om opnieuw te verbinden.");
    return;
  }
  updateWsStatus("reconnecting", "reconnecting", {
    attemptId: socket._gkConnectionAttemptId,
    delayMs: mmoNetworkSettings().wsStatusHysteresisMs
  });
  scheduleReconnect();
}

function scheduleReconnect() {
  if (!state.wantReconnect || !state.session) return;
  if (state.reconnectTimer) return;
  // FIX-12: zolang we nog nooit verbonden zijn geweest (eerste page load),
  // snel opnieuw proberen: 150ms, 300, 450... De trage backoff (tot 5s) is
  // alleen bedoeld voor verbroken verbindingen ná een geslaagde connectie,
  // om de server niet te hameren bij een echte storing.
  const delay = state.wsConnectedOnce
    ? Math.min(5000, 500 + (state.reconnectAttempt * 500))
    : Math.min(1000, 150 + (state.reconnectAttempt * 150));
  state.reconnectAttempt += 1;
  state.reconnectTimer = window.setTimeout(function () {
    state.reconnectTimer = null;
    openWebSocket();
  }, delay);
}

function handleSocketMessage(raw) {
  let message = null;
  try {
    message = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
  } catch {
    return;
  }
  if (!message || typeof message.type !== "string") return;
  state.net.lastMessageAt = performance.now();

  if (message.type === "auth_ok") {
    const socket = state.ws;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    window.clearTimeout(socket._gkConnectTimer);
    socket._gkAuthenticated = true;
    state.reconnectAttempt = 0;
    state.net.lastWsOpenAt = performance.now();
    state.mmoReady.socketOpen = true;
    markWsConnected();
    startPingLoop(socket, socket._gkConnectionAttemptId);
    scheduleInitialSocketStateFallback(socket);
    maybeMarkMmoOnlineReady("auth_ok");
    return;
  }

  const packetAt = performance.now();
  state.net.lastServerPacketAt = packetAt;
  if (Number.isFinite(Number(message.serverSeq))) {
    state.net.lastServerSeq = Math.max(Number(state.net.lastServerSeq || 0), Math.floor(Number(message.serverSeq)));
  }
  state.debug.lastPacketType = message.type;
  state.debug.lastPacketAt = packetAt;
  updateClockOffsetFromServerMessage(message, packetAt);
  applyServerHealth(message, packetAt);

  if (message.type !== "ping" && message.type !== "pong") {
    state.debug.lastReceivedType = message.type;
    state.debug.lastReceivedAt = packetAt;
    if (message.sourceSessionId) state.debug.lastSourceSessionId = message.sourceSessionId;
  }

  if (message.type === "ping") {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      try {
        state.ws.send(JSON.stringify({ type: "pong", clientPingSeq: message.clientPingSeq || null, clientSentAt: message.clientSentAt || null }));
      } catch {}
    }
    return;
  }
  if (message.type === "pong") {
    const pongSeq = Number(message.clientPingSeq);
    if (Number.isFinite(pongSeq)) {
      const probe = state.netPing.probes.slice().reverse().find(function (entry) { return Number(entry.seq) === pongSeq; });
      if (probe) probe.received = true;
    }
    const sentAt = Number(message.clientSentAt);
    if (Number.isFinite(sentAt) && sentAt > 0) {
      recordPingSample(epochNow(packetAt) - sentAt, message.serverTimeMs ?? null, sentAt);
    }
    markWsConnected();
    return;
  }
  if (message.type === "error") {
    state.debug.lastError = String(message.message || message.code || "onbekende fout");
    if (message.code === "unauthorized") {
      state.wantReconnect = false;
      stopRemoteFrameLoop();
      clearRemotePlayers("unauthorized");
      window.location.href = "/login/?next=%2Fgame%2F";
      return;
    }
    markWsConnected();
    return;
  }
  if (message.type === "connection:ready" || message.type === "player:state") {
    updateFromConnectionSnapshot(message);
    if (message.type === "connection:ready") state.mmoReady.connectionReadyReceived = true;
    if (message.type === "player:state") state.mmoReady.playerStateReceived = true;
    maybeMarkMmoOnlineReady(message.type);
    markWsConnected();
    return;
  }
  if (message.type === "mmo:bootstrap") {
    applyMmoBootstrap(message);
    markWsConnected();
    return;
  }
  // U3b: de server zegt nee tegen een rol (wachttijd, verdoofd): niet verder rollen; de server-positie geldt.
  if (message.type === "player:move_denied") {
    playerMoveState.rollUntil = 0;
    return;
  }
  if (message.type === "player:input_ignored") {
    state.net.lastIgnoredReason = message.reason || "input_ignored";
    if (typeof message.clientInputSeq === "number") state.net.lastServerClientInputSeq = message.clientInputSeq;
    if (typeof message.controllerEpoch === "number") state.net.lastServerControllerEpoch = message.controllerEpoch;
    if (typeof message.transport === "string") state.net.lastTransport = message.transport;
    if (typeof message.activeControllerSessionId === "string") state.control.activeControllerSessionId = message.activeControllerSessionId;
    if (typeof message.clientInputSeq === "number" && message.clientInputSeq > 0 && message.activeControllerSessionId === state.session?.id) {
      removeAckedInputs(message.clientInputSeq);
    }
    const localStillActive = Boolean(hasMovementInput() || (message.activeControllerSessionId && message.activeControllerSessionId === state.session?.id));
    state.net.localControllerActive = localStillActive;
    state.control.isLocalController = localStillActive;
    if (localStillActive) state.control.passiveSince = 0;
    syncNetDebugState();
    updateHud();
    return;
  }
  if (message.type === "world:membership") {
    applyWorldMembership(message);
    markWsConnected();
    return;
  }
  if (message.type === "fog:discovery") {
    if (gkHud) gkHud.fogDiscovered(message);
    applyMinimapFogDiscoveryPayload(message, { replace: false });
    markWsConnected();
    return;
  }
  if (message.type === "hud_layout:defaults_updated") {
    loadGameHudDefaultProfiles({ force: true, rerender: true });
    markWsConnected();
    return;
  }
  if (message.type === "actor:snapshot" || message.type === "actor:event") {
    handleActorMessage(message);
    return;
  }
  // Healing (2-11): levens, mana, effecten en wachttijden van jezelf (1x per seconde als er iets verandert).
  if (message.type === "vitals") {
    applyVitalsMessage(message);
    return;
  }
  // Quest Builder stap 2: een teamgenoot telde mee of deelde een quest; haal de queststand meteen op.
  if (message.type === "quest:refresh") {
    loadNode04State().catch(function () {});
    return;
  }
  // Fase 8 herstel: iemand ruilde met je, stuurde je post of kocht iets van je op de markt; haal de stand meteen op.
  if (message.type === "node05:refresh") {
    loadNode05State({ silent: true }).then(function () { return loadNode03State({ silent: true }); }).catch(function () {});
    return;
  }
  // Kevin 6-11: quest gehaald = feestelijke melding in beeld (zoals level omhoog).
  if (message.type === "quest:completed") {
    if (gkHud?.questDone) gkHud.questDone(message);
    else showGameHudDialogueNotice("Quest voltooid: " + String(message.title || ""), { title: "Quest" });
    return;
  }
  // Quest Builder stap 5: Als → Dan: Bericht in beeld.
  if (message.type === "quest:message") {
    if (gkHud && message.text) gkHud.questBanner(String(message.text), message.title ? String(message.title) : "", message.questId ? String(message.questId) : "");
    else if (message.text) showGameHudDialogueNotice(String(message.text), { title: message.title || "Quest" });
    return;
  }
  // MMO (3-11): je groep (leden, level, levens, mana, online), uitnodigingen en korte meldingen.
  if (message.type === "party:state") {
    applyPartyState(message.party || null);
    return;
  }
  if (message.type === "party:invite") {
    addPartyInvite(message.invite);
    return;
  }
  if (message.type === "party:notice") {
    if (gkHud && message.text) {
      gkHud.toast(String(message.text), { icon: "three-friends", ms: 3500 });
      gkHud.chatNotice(String(message.text), "", true);
    }
    return;
  }
  // MMO stap 2 (3-11): chat. De server kiest wie een bericht krijgt; de HUD toont het (en de ballon boven het hoofd).
  if (message.type === "chat:message") {
    if (gkHud && message.message) gkHud.chatMessage(message.message, message.heard);
    return;
  }
  if (message.type === "chat:error" || message.type === "chat:notice") {
    if (gkHud && message.text) gkHud.chatNotice(String(message.text), message.type === "chat:error" ? "error" : "");
    return;
  }
  if (message.type === "chat:blocks") {
    state.chat.blocks = Array.isArray(message.blocks) ? message.blocks : [];
    if (gkHud) gkHud.render();
    return;
  }
  // Werkbank Fase 10: dempen en de vriendenlijst (de server stuurt de hele lijst bij elke verandering).
  if (message.type === "chat:mutes") {
    state.chat.mutes = Array.isArray(message.mutes) ? message.mutes : [];
    if (gkHud) gkHud.render();
    return;
  }
  if (message.type === "friends:list") {
    state.chat.friends = Array.isArray(message.friends) ? message.friends : [];
    if (gkHud) gkHud.render();
    return;
  }
  if (message.type === "friends:notice") {
    if (gkHud && message.text) {
      gkHud.toast(String(message.text), { icon: "three-friends", tone: message.tone === "error" ? "error" : "info", ms: 4000 });
      gkHud.chatNotice(String(message.text), message.tone === "error" ? "error" : "", true);
    }
    return;
  }
  // Healing (2-11): een speler geneest een ander: groen getal boven die speler.
  if (message.type === "fx") {
    // Fase 6: iemand gaat een level omhoog: gouden ringen om die speler (jijzelf of een ander in de buurt).
    if (message.target && message.tone === "levelup") {
      const mine = message.target === state.player?.id;
      state.runtime?.playLevelUpFx?.(mine ? "self" : "player:" + message.target);
      if (mine) {
        const newLevel = Number(message.level);
        if (Number.isFinite(newLevel) && newLevel >= 1 && gkHud?.levelUp) gkHud.levelUp(newLevel, num(state.node03.snapshot?.progression?.level, newLevel - 1));
        scheduleNode03ImmediateRefresh();
      }
      return;
    }
    if (message.target && message.tone === "heal" && message.by) {
      playCombatFxFor(String(message.by), message.target === state.player?.id ? "self" : "player:" + message.target, message.ab || null, Boolean(message.ab), false, "heal");
    }
    if (message.target && Number(message.amount) > 0 && message.tone === "heal") nudgePartyHp(message.target, Number(message.amount));
    if (gkHud && message.target && message.target !== state.player?.id && Number(message.amount) > 0) {
      gkHud.worldFloat("player:" + message.target, "+" + Math.round(Number(message.amount)), message.tone === "heal" ? "heal" : "dmg");
    }
    return;
  }
  if (message.type === "node03:entities_changed") {
    const changedZoneId = String(message.zoneId || "").trim();
    const localZoneId = activeGameWorldZoneId();
    if (!changedZoneId || !localZoneId || changedZoneId === localZoneId) scheduleNode03ImmediateRefresh();
    return;
  }
  if (message.type === "mmo:snapshot") {
    if (!remoteWorldMatches(message.worldId)) {
      state.remote.droppedStaleUpdates += 1;
      return;
    }
    const previousSnapshotAt = Number(state.remote.lastSnapshotAt || 0) || 0;
    const snapshotSeq = Math.max(0, Math.floor(Number(message.snapshotSeq || 0))) || 0;
    state.remote.worldId = message.worldId || state.remote.worldId || null;
    state.remote.lastPacketAt = packetAt;
    state.remote.lastPacketType = "mmo:snapshot";
    state.remote.lastRemoteEventType = "mmo:snapshot";
    state.remote.normalMovementUsesSnapshot = true;
    state.remote.lastSnapshotAt = packetAt;
    state.remote.lastSnapshotSeq = snapshotSeq || state.remote.lastSnapshotSeq || 0;
    state.remote.lastSnapshotServerTimeMs = Number.isFinite(Number(message.serverTimeMs)) ? num(message.serverTimeMs, 0) : state.remote.lastSnapshotServerTimeMs || 0;
    state.remote.lastSnapshotPlayerIds = [];
    if (previousSnapshotAt > 0) {
      pushSnapshotInterval(Math.max(0, packetAt - previousSnapshotAt));
    }
    const players = (Array.isArray(message.players) ? message.players : []).map(expandSnapshotRecord);
    for (const player of players) {
      if (!player || typeof player !== "object" || !player.playerId) continue;
      state.remote.lastSnapshotPlayerIds.push(String(player.playerId));
      const playerPacket = Object.assign({}, player, {
        worldId: message.worldId || player.worldId || state.worldId || null,
        snapshotSeq: snapshotSeq || player.snapshotSeq || player.serverSeq || 0,
        serverTick: message.serverTick || player.serverTick || 0,
        serverTimeMs: message.serverTimeMs ?? player.serverTimeMs ?? null,
        serverSentAtMs: message.serverSentAtMs ?? player.serverSentAtMs ?? null,
        serverReceivedAt: packetAt,
        transport: "ws"
      });
      if (state.player && String(player.playerId) === String(state.player.id)) {
        applyAuthoritativeUpdate(playerPacket, { transport: "ws" });
      } else {
        upsertRemotePlayerEntry(playerPacket, { type: "mmo:snapshot" });
      }
    }
    state.remote.remotePlayerIds = Array.from(state.remote.players.keys());
    syncNetDebugState();
    updateHud();
    maybeMarkMmoOnlineReady("mmo_snapshot");
    markWsConnected();
    return;
  }
  if (message.type === "player:state_changed") {
    if (!remoteWorldMatches(message.worldId)) {
      state.remote.droppedStaleUpdates += 1;
      return;
    }
    updateServerPositionFromBroadcast(message);
    markWsConnected();
    return;
  }
  if (message.type === "world:presence_snapshot") {
    applyRemotePresenceSnapshot(message);
    markWsConnected();
    return;
  }
  if (message.type === "remote_player:joined") {
    applyRemotePlayerJoined(message);
    markWsConnected();
    return;
  }
  if (message.type === "remote_player:state_changed") {
    applyRemotePlayerStateChanged(message);
    markWsConnected();
    return;
  }
  if (message.type === "remote_player:left") {
    applyRemotePlayerLeft(message);
    markWsConnected();
    return;
  }
  if (message.type === "remote_player:despawn") {
    applyRemotePlayerDespawn(message);
    markWsConnected();
    return;
  }
  if (message.type === "remote_player:spawn") {
    applyRemotePlayerSpawn(message);
    markWsConnected();
    return;
  }
  if (message.type === "player:presence") {
    if (typeof message.activeSessionCount === "number") state.activeSessionCount = message.activeSessionCount;
    if (typeof message.connectedSessionCount === "number") state.connectedSessionCount = message.connectedSessionCount;
    updateHud();
  }
}

async function loadSessionState(options = {}) {
  state.wantReconnect = true;
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  const showLoading = options.showLoading !== false;
  if (showLoading) {
    resetMmoReadiness(options.reason || (options.forceWorld ? "world-change" : "load"));
  }
  const response = await gameFetch("/api/game/player", { headers: { Accept: "application/json" } });
  if (response.status === 401) {
    clearMmoReadyTimeout();
    window.location.href = "/login/?next=%2Fgame%2F";
    return false;
  }
  if (response.status === 404) {
    if (showLoading) {
      clearMmoReadyTimeout();
      showOverlay("Er is nog geen wereld gepubliceerd. Bouw de wereld in de editor en publiceer opnieuw.");
    } else {
      state.debug.lastError = "Er is nog geen wereld gepubliceerd.";
      updateHud();
    }
    return false;
  }
  if (!response.ok) {
    if (showLoading) {
      clearMmoReadyTimeout();
      showOverlay("Kon de game state niet laden.");
    } else {
      state.debug.lastError = "Kon de game state niet laden.";
      updateHud();
    }
    return false;
  }
  const snapshot = await response.json();
  const nextWorldKey = snapshotWorldKey(snapshot);
  const worldChanged = options.forceWorld === true || !state.runtimeWorldKey || state.runtimeWorldKey !== nextWorldKey;
  state.lastPublishedAt = snapshot.worldPublishedAt || snapshot.publishedAt || snapshot.gameWorld?.publishedAt || state.lastPublishedAt;
  primeHttpSnapshotState(snapshot);
  // Nu pas is de gepubliceerde minimap-presentatie bekend. Voorheen werd de HUD
  // vóór deze response gemaakt en bleef hij daardoor de ingebouwde defaults tonen.
  ensureGkHud();
  // HUD-voorkeuren zijn niet nodig om de wereld te bouwen of de multiplayer-
  // verbinding te openen. Laat dit kleine request parallel lopen; bij een trage
  // response mag het de eerste speelbare frame en de join-ticket niet blokkeren.
  loadGameHudDefaultProfiles({ silent: true, force: worldChanged, rerender: true });
  primeConnectedSocketReadiness();
  if (!state.ws || state.ws.readyState === WebSocket.CLOSED || state.ws.readyState === WebSocket.CLOSING) {
    openWebSocket();
  } else if (state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "player:request_state" }));
  }
  applySnapshotToRuntime(snapshot, { forceWorld: worldChanged, keepPrediction: Boolean(options.keepPrediction), reason: options.reason || null });
  loadNode03State({ silent: true, force: options.forceWorld === true });
  loadNode04State({ silent: true });
  loadNode05State({ silent: true });
  maybeMarkMmoOnlineReady("http_snapshot");
  return true;
}

async function refreshState() {
  try {
    resetMmoDebugRuntimeState();
    await loadSessionState({ forceWorld: false, showLoading: true });
  } catch {
    clearMmoReadyTimeout();
    showOverlay("Kon de server-state niet ophalen.");
  }
}

function applyFallbackPosition(response) {
  const payload = response && typeof response === "object" ? response : { position: response };
  const nextPosition = normalizeIncomingServerPosition(payload, "http");
  if (!nextPosition) return;
  if (response && response.ignored && response.reason) {
    state.net.lastIgnoredReason = response.reason;
    syncNetDebugState();
  }
  const applied = applyAuthoritativeUpdate(nextPosition, { transport: "http" });
  if (response && response.ignored && response.reason) {
    state.net.lastIgnoredReason = response.reason;
    syncNetDebugState();
  }
  if (!applied) {
    updateHud();
    return;
  }
  updateHud();
}

function clearLocalMovementForTeleport() {
  state.node03.suspendedPointerMovement = null;
  state.node03.keyboardPausedForAction = false;
  state.ownCorrection = null;
  state.net.pendingInputs = [];
  state.net.postInputPredictionHoldUntil = 0;
  state.input.move_forward = false;
  state.input.move_back = false;
  state.input.move_left = false;
  state.input.move_right = false;
  state.input.sprint = false;
  state.net.localControllerActive = false;
  state.control.isLocalController = false;
  state.control.passiveSince = 0;
  clearPointerTarget(false);
  setMovementAnimationState("idle");
  persistNetState();
  syncNetDebugState();
}

function applyInstantTravelResponse(response) {
  if (!response || !response.position) return false;
  const nextPosition = normalizeIncomingServerPosition({
    position: Object.assign({}, response.position, {
      teleport: true,
      moving: false,
      animationState: "idle",
      velocityX: 0,
      velocityZ: 0
    })
  }, "http-zone-link");
  if (!nextPosition) return false;
  clearNode03SnapshotForZoneChange(nextPosition.zoneId);
  clearLocalMovementForTeleport();
  if (response.gameWorld) {
    applySnapshotToRuntime({
      gameWorld: response.gameWorld,
      gameProject: response.gameWorld.gameProject || state.gameProject,
      position: nextPosition,
      worldPublishedAt: response.gameWorld.publishedAt || state.lastPublishedAt || state.publishedAt,
      publishedAt: response.gameWorld.publishedAt || state.publishedAt
    }, { forceWorld: true, keepPrediction: false, transport: "http-zone-link" });
  } else {
    applyAuthoritativeUpdate(nextPosition, { transport: "http-zone-link", keepPrediction: false });
  }
  state.position = clonePosition(nextPosition);
  state.predictedPosition = clonePosition(nextPosition);
  state.authoritativePosition = clonePosition(nextPosition);
  applyRuntimePosition(nextPosition, { immediate: true, animationState: "idle" });
  refreshGameMinimapHud();
  if (state.minimapHud.elements) state.minimapHud.dirty = true;
  updateHud();
  return true;
}

function applyInstantRespawnResponse(response) {
  if (!response || !response.position) return false;
  const nextPosition = normalizeIncomingServerPosition({
    position: Object.assign({}, response.position, {
      teleport: true,
      moving: false,
      animationState: "idle",
      velocityX: 0,
      velocityZ: 0
    })
  }, "http-respawn");
  if (!nextPosition) return false;
  clearNode03SnapshotForZoneChange(nextPosition.zoneId);
  clearLocalMovementForTeleport();
  if (response.gameWorld) {
    applySnapshotToRuntime({
      gameWorld: response.gameWorld,
      gameProject: response.gameWorld.gameProject || state.gameProject,
      position: nextPosition,
      worldPublishedAt: response.gameWorld.publishedAt || state.lastPublishedAt || state.publishedAt,
      publishedAt: response.gameWorld.publishedAt || state.publishedAt
    }, { forceWorld: true, keepPrediction: false, transport: "http-respawn" });
  } else {
    applyAuthoritativeUpdate(nextPosition, { transport: "http-respawn", keepPrediction: false });
  }
  if (response.snapshot) state.node03.snapshot = response.snapshot;
  state.position = clonePosition(nextPosition);
  state.predictedPosition = clonePosition(nextPosition);
  state.authoritativePosition = clonePosition(nextPosition);
  applyRuntimePosition(nextPosition, { immediate: true, animationState: "idle" });
  refreshGameDefeatState({ sendStop: false });
  refreshGameMinimapHud();
  if (state.minimapHud.elements) state.minimapHud.dirty = true;
  updateHud();
  if (state.session && isMmoGameplayReady()) sendInputState({ force: true, stop: true, respawnStop: true });
  return true;
}

async function sendInputStateViaHttp(inputStatePayload) {
  if (state.httpFallbackInFlight) return;
  state.httpFallbackInFlight = true;
  try {
    const response = await gameFetch("/api/game/player/position", {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(inputStatePayload)
    });
    if (response.status === 401) {
      state.wantReconnect = false;
      window.location.href = "/login/?next=%2Fgame%2F";
      return;
    }
    const result = await response.json().catch(function () { return null; });
    if (!response.ok || !result || result.ok !== true) {
      state.debug.lastError = (result && result.message) || "HTTP input-state fallback mislukt.";
      updateHud();
      return;
    }
    state.debug.lastReceivedType = "player:input_state (http)";
    state.debug.lastReceivedAt = performance.now();
    applyFallbackPosition(result);
  } catch {
    state.debug.lastError = "HTTP input-state fallback mislukt (netwerkfout).";
    updateHud();
  } finally {
    state.httpFallbackInFlight = false;
  }
}

function buildCurrentInputState(options = {}) {
  if (isNode03Defeated()) {
    return {
      moveX: 0,
      moveZ: 0,
      sprint: false,
      pointerTarget: null,
      stop: true
    };
  }
  const override = options.inputOverride && typeof options.inputOverride === "object" ? options.inputOverride : null;
  const stop = options.stop === true || override?.stop === true;
  const currentVector = override && Number.isFinite(Number(override.moveX)) && Number.isFinite(Number(override.moveZ))
    ? { x: num(override.moveX, 0), z: num(override.moveZ, 0) }
    : currentMoveVector();
  const sprint = state.gameWorld?.player?.alwaysRun === true
    || (override && typeof override.sprint === "boolean" ? override.sprint : state.input.sprint === true);
  const pointerTarget = stop
    ? null
    : override && override.pointerTarget !== undefined
      ? normalizePointerTarget(override.pointerTarget)
      : shouldSendPointerTargetToServer()
        ? normalizePointerTarget(state.pointer.target)
        : null;
  const stopNow = stop || (!hasMovementInput() && options.force !== true);
  // Padvolgen: de huidige (voorspelde) positie gaat mee als tussenpunt. De server loopt deze punten af en
  // volgt zo exact de route van de speler, in plaats van bochten af te snijden naar richting of eindpunt.
  // Alleen bij echte beweging (geen kunstmatige override uit tests) en bij een stoppunt.
  const pathPoint = !stopNow && state.predictedPosition && (!override || (override.settle === true && pointerTarget))
    ? normalizePointerTarget(override?.settle === true && pointerTarget ? pointerTarget : state.predictedPosition)
    : null;
  return {
    moveX: clamp(currentVector.x, -1, 1),
    moveZ: clamp(currentVector.z, -1, 1),
    sprint: sprint === true,
    pointerTarget: pointerTarget,
    settle: override?.settle === true && Boolean(pointerTarget),
    pathPoint: pathPoint,
    stop: stopNow
  };
}

function sendInputState(options = {}) {
  if (!state.session || !isMmoGameplayReady()) return null;
  const nowPerf = performance.now();
  const nowWall = Date.now();
  const seq = Math.max(1, normalizeInputSeq(state.net.nextInputSeq) || 1);
  state.net.nextInputSeq = seq + 1;
  const input = buildCurrentInputState(options);
  const moving = input.stop !== true;
  if (moving && (!state.net.localControllerActive || !state.control.isLocalController)) {
    noteLocalControlStart(false, "send-input");
  }
  const clientSessionId = state.net.clientSessionId || createClientSessionId();
  state.net.clientSessionId = clientSessionId;
  const clientIntentId = buildClientIntentId(clientSessionId, seq);
  const controllerEpoch = normalizeControllerEpoch(state.net.controllerEpoch);
  state.net.lastSentInputSeq = seq;
  state.net.lastLocalInputAt = nowWall;
  state.net.localControllerActive = moving;
  if (moving) {
    state.control.isLocalController = true;
    state.control.activeControllerSessionId = state.session.id || state.control.activeControllerSessionId;
    state.control.passiveSince = 0;
  }
  state.debug.lastSentType = "player:input_state";
  state.debug.lastSentAt = nowPerf;
  state.debug.lastSentSeq = seq;
  // 100 spelers (Kevin 20-11): kleiner bericht. Velden die uit/leeg zijn gaan niet mee (de server leest ontbrekend als
  // uit/leeg) en het apparaat haalt de server uit de sessie.
  const wireInput = { moveX: round(input.moveX), moveZ: round(input.moveZ) };
  if (input.sprint === true) wireInput.sprint = true;
  if (input.pointerTarget) wireInput.pointerTarget = { x: round(input.pointerTarget.x), z: round(input.pointerTarget.z) };
  if (input.settle === true) wireInput.settle = true;
  if (input.pathPoint) wireInput.pathPoint = { x: round(input.pathPoint.x), z: round(input.pathPoint.z) };
  if (input.stop === true) wireInput.stop = true;
  const inputStatePayload = {
    clientSessionId: clientSessionId,
    inputSeq: seq,
    clientSentAt: nowWall,
    controllerEpoch: controllerEpoch,
    input: wireInput
  };
  const queueSentInput = function (sentAt) {
    if (moving) recordOwnTrailPoint(seq, state.predictedPosition || state.position, nowPerf);
    queuePendingInput({
      seq: seq,
      position: clonePosition(state.predictedPosition || state.position || state.authoritativePosition),
      input: {
        moveX: input.moveX,
        moveZ: input.moveZ,
        sprint: input.sprint === true,
        pointerTarget: input.pointerTarget ? { x: input.pointerTarget.x, z: input.pointerTarget.z } : null,
        pathPoint: input.pathPoint ? { x: input.pathPoint.x, z: input.pathPoint.z } : null,
        settle: input.settle === true,
        stop: input.stop === true
      },
      moving: moving,
      animationState: moving ? (sprintActive() ? "run" : "walk") : "idle",
      sentAt: sentAt || nowWall,
      controllerEpoch: controllerEpoch,
      clientSessionId: clientSessionId,
      clientIntentId: clientIntentId
    });
  };
  const canSendNow = options.force === true || nowPerf - state.lastSendAt >= mmoNetworkSettings().moveSendIntervalMs;
  if (!canSendNow) {
    state.net.lastTransport = state.net.lastTransport || "queued";
    syncNetDebugState();
    updateHud();
    return inputStatePayload;
  }
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.lastSendAt = nowPerf;
    state.net.lastTransport = "ws";
    queueSentInput(nowWall);
    syncNetDebugState();
    state.ws.send(JSON.stringify({ type: "player:input_state", payload: inputStatePayload }));
    updateHud();
    return inputStatePayload;
  }
  if (shouldUseHttpFallback()) {
    state.lastSendAt = nowPerf;
    state.net.lastTransport = "http";
    queueSentInput(nowWall);
    syncNetDebugState();
    sendInputStateViaHttp(inputStatePayload);
    updateHud();
    return inputStatePayload;
  }
  state.net.lastTransport = "queued";
  syncNetDebugState();
  updateHud();
  return inputStatePayload;
}

function sendMovementIntent(position, options = {}) {
  return sendInputState(options);
}

function setMovementAnimationState(nextState) {
  if (state.lastAnimationState === nextState) return;
  state.lastAnimationState = nextState;
  if (state.runtime && typeof state.runtime.setPlayerAnimationState === "function") {
    state.runtime.setPlayerAnimationState(nextState);
  } else if (state.predictedPosition) {
    applyRuntimePosition(state.predictedPosition, { immediate: true, animationState: nextState });
  }
}

// FIX-5: single choke point that clears every movement input source and notifies the server
// immediately, so nothing (alt-tab, pointer loss, ws drop, logout) can leave movement "stuck".
// Sprint is intentionally left alone here: it tracks the physical Shift key via its own
// keydown/keyup handlers, and this function also fires on routine "stopped moving for a
// moment" transitions (keyup, pointer arrival, a single idle frame between releasing one
// direction key and pressing the opposite one) - resetting sprint there dropped it even
// though Shift was still held. Only the true can't-trust-key-state resets (blur, ws drop,
// logout) opt back in via resetSprint.
// Waar de client stopte, als laatste punt van de route voor de server. Een directe stop liet de server (die
// iets achterloopt) te vroeg stoppen, waarna de client terugschoof. De server loopt de route af via de
// tussenpunten (padvolgen), dus ook een groot verschil is veilig: hij volgt alleen waar de speler echt liep.
function localStopPointForServer() {
  const predicted = state.predictedPosition;
  if (!predicted) return null;
  return { x: num(predicted.x, 0), z: num(predicted.z, 0) };
}

function clearMovementInput(reason, options = {}) {
  const sendFinalIntent = shouldSendLocalFinalIntent(reason);
  // Met een eindpunt loopt de server zelf naar de plek waar de client stopte en stopt daar (aankomst binnen
  // 0,15, of geen voortgang meer). Een losse stop zou hem te vroeg laten stoppen omdat hij iets achterloopt.
  const settleTarget = sendFinalIntent && options.finalPointerTarget ? options.finalPointerTarget : null;
  if (settleTarget) {
    sendInputState({ force: true, inputOverride: { moveX: 0, moveZ: 0, pointerTarget: settleTarget, settle: true } });
  }
  if (sendFinalIntent && options.resetSprint !== true) startPostInputPredictionHold(reason);
  state.ownCorrection = null;
  // Een interactie onderbreekt de besturing tijdelijk; keyup blijft de echte toetsstand bijhouden.
  const preserveKeyboard = options.preserveKeyboard === true || (
    state.pointer.interactionRoute === true && ["click-target-arrived", "click-target-blocked", "click-route-unavailable", "attack-follow-in-range", "attack-follow-stopped"].includes(reason)
  );
  if (!preserveKeyboard) {
    state.input.move_forward = false;
    state.input.move_back = false;
    state.input.move_left = false;
    state.input.move_right = false;
    state.node03.keyboardPausedForAction = false;
    state.node03.suspendedPointerMovement = null;
  }
  // Camera-keuze: ook de joystick staat dan stil (de vinger mag blijven liggen; opnieuw duwen loopt weer).
  if (!preserveKeyboard && (cameraInput.stick.x || cameraInput.stick.y)) {
    cameraInput.stick.x = 0;
    cameraInput.stick.y = 0;
    const knob = cameraInput.joystick?.firstChild;
    if (knob) knob.style.transform = "translate(-50%, -50%)";
  }
  if (!preserveKeyboard && cameraInput.stick.sprinting) {
    cameraInput.stick.sprinting = false;
    state.input.sprint = false;
  }
  if (options.resetSprint) state.input.sprint = false;
  state.net.localControllerActive = false;
  state.control.passiveSince = 0;
  state.control.collisionBlockedSince = 0;
  state.control.collisionStopSent = false;
  clearPointerTarget(false);
  setMovementAnimationState("idle");
  if (sendFinalIntent && !settleTarget) {
    sendInputState({ force: true, stop: true, reason: reason });
  }
  syncNetDebugState();
  updateHud();
}

// Server-authority (Fase 01): de server neemt bij stilstaan geen clientpositie meer over. Het laatste
// serverbericht kan binnen de post-input-hold vallen en is dan genegeerd, en de server stuurt daarna niets
// meer. Schuif daarom na de hold zelf naar de laatst bekende serverpositie; anders blijven client en server
// (portals, medespelers) blijvend uit elkaar liggen.
function settleOnAuthoritativePositionWhenIdle() {
  const netSettings = mmoNetworkSettings();
  if (netSettings.predictionEnabled === false || netSettings.reconciliationEnabled === false) return false;
  if (postInputPredictionHoldActive()) return false;
  const authoritative = state.authoritativePosition;
  const predicted = state.predictedPosition;
  if (!authoritative || !predicted) return false;
  // Loopt de server nog naar ons stoppunt, dan niet meebewegen: anders volgde de client een kort doorschieten
  // van de server en schoof hij daarna weer terug. Corrigeer pas als de server zelf stilstaat.
  if (authoritative.moving === true && state.control.isLocalController) return false;
  const distance = Math.hypot(num(authoritative.x, 0) - num(predicted.x, 0), num(authoritative.z, 0) - num(predicted.z, 0));
  if (distance <= num(netSettings.ownPredictionDeadzone, 0.05)) return false;
  // Altijd een korte vloeiende overgang (geen sprong in één frame); alleen bij een enorme afwijking direct.
  const hardCorrection = distance > num(netSettings.ownHardCorrectionThreshold, 5);
  state.ownCorrection = null;
  state.predictedPosition = clonePosition(authoritative);
  state.position = clonePosition(authoritative);
  state.net.lastIgnoredReason = "idle_settled_to_server";
  applyRuntimePosition(authoritative, {
    immediate: hardCorrection,
    reconcile: !hardCorrection,
    // Kort houden: een lange blend in stilstand ziet eruit als een karakter dat vanzelf wegloopt.
    reconcileDurationMs: Math.min(IDLE_SETTLE_RECONCILE_MS, num(netSettings.ownCorrectionBlendMs, OWN_RECONCILE_MS)),
    animationState: "idle"
  });
  syncNetDebugState();
  return true;
}

function stepMovement(now) {
  syncGameCameraControls(now);
  if (!isMmoGameplayReady() || !state.runtime || !state.session || !state.predictedPosition) {
    state.lastFrameAt = now;
    return;
  }
  // De joystick mag ook voorbij zijwaarts blijven sturen. Geen harde
  // hoekgrens die het meedraaien midden in een bocht uitschakelt.
  if (typeof state.runtime.setGameCameraFollowLimit === "function") {
    state.runtime.setGameCameraFollowLimit(hasStickMovementInput() ? 180 : hasKeyboardMovementInput() ? 0 : state.pointer.active ? 150 : 0);
  }
  if (!state.lastFrameAt) state.lastFrameAt = now;
  // On a slow laptop a 50 ms cap made local prediction run at half speed (or
  // worse), while the authoritative server continued in real time. Allow a
  // larger, still bounded catch-up step; resolveMovement performs collision
  // substeps internally.
  const dt = clamp((now - state.lastFrameAt) / 1000, 0, MAX_MOVEMENT_FRAME_DELTA_SECONDS);
  // Een input-event kan later liggen dan de timestamp van het volgende RAF.
  // De klok niet terugzetten: anders tellen we dat stukje looptijd dubbel.
  state.lastFrameAt = Math.max(state.lastFrameAt, now);
  const netSettings = mmoNetworkSettings();

  if (isNode03Defeated()) {
    const changed = state.playerDefeated !== true;
    refreshGameDefeatState({ sendStop: false });
    clearLocalMovementForDefeat({ sendStop: false });
    if (changed) renderNode04Hud();
    return;
  }

  resumePointerMovementAfterInteraction();
  settlePlayerMoves(now);
  updateAutoAttackFollow(now);

  // Ook zonder loopinput moet het gesprek de wachtstand van de NPC blijven vernieuwen.
  maybeWalkerTalk(now);
  if (state.minimapHud.elements && (state.minimapHud.dirty || state.minimapFog.dirty === true)) {
    drawGameMinimapIfDue(now);
  }
  if (!hasMovementInput()) {
    if (maybeRunPendingNode03TargetAction("idle")) return;
    maybeOpenPendingPortal(now);
    maybeReadPendingLore(now);
    if (state.lastAnimationState !== "idle") {
      clearMovementInput("movement-settled");
    }
    settleOnAuthoritativePositionWhenIdle();
    return;
  }
  if (!state.control.isLocalController) {
    if (state.pointer.active && !hasKeyboardMovementInput()) {
      clearMovementInput("controller-lost-with-pointer");
    }
    return;
  }

// FIX-10: openstaande servercorrectie geleidelijk toepassen (15% per update).
  // Zo convergeert de prediction onzichtbaar naar de serverpositie zonder
  // ooit te snappen of terug te trekken.
  const stepStartedAt = performance.now();
  try {
  if (state.ownCorrection && state.predictedPosition && netSettings.reconciliationEnabled !== false) {
    const correctionBlend = clamp(1 - Math.pow(1 - netSettings.ownCorrectionBlendRate, dt / 0.05), 0, 1);
    const blendX = state.ownCorrection.x * correctionBlend;
    const blendZ = state.ownCorrection.z * correctionBlend;
    state.predictedPosition.x += blendX;
    state.predictedPosition.z += blendZ;
    state.ownCorrection.x -= blendX;
    state.ownCorrection.z -= blendZ;
    if (Math.hypot(state.ownCorrection.x, state.ownCorrection.z) < 0.01) {
      state.ownCorrection = null;
    }
  } else if (state.ownCorrection && netSettings.reconciliationEnabled === false) {
    state.ownCorrection = null;
  }

  const vector = currentMoveVector();
  const length = Math.hypot(vector.x, vector.z);
  if (length < 0.0001) {
    setMovementAnimationState("idle");
    return;
  }
  const nx = vector.x / length;
  const nz = vector.z / length;
  const speed = currentSpeed();
  if (speed <= 0.001) {
    setMovementAnimationState("idle");
    if (now - state.lastSendAt >= netSettings.moveSendIntervalMs) sendInputState({ force: true });
    return;
  }
  // Zelfde stapgrootte als de server (één servertick per stap) en geen verloren tijd bij een trage frame.
  // Zo lopen client en server ook langs obstakels dezelfde route en even snel; anders liep de server voor of
  // een andere kant om en volgde er een correctie.
  const tickSeconds = 1 / clamp(num(netSettings.serverTickRateHz, 30), 10, 60);
  const followsRoute = state.pointer.active && state.pointer.mode === "click_to_move" && !isPointerHoldActive();
  const radius = currentCollisionRadius();
  let stepPosition = { x: state.predictedPosition.x, y: state.predictedPosition.y, z: state.predictedPosition.z };
  let resolved = { x: stepPosition.x, y: stepPosition.y, z: stepPosition.z, collided: false };
  let facingX = nx;
  let facingZ = nz;
  let remainingDt = dt;
  let movementSteps = 0;
  while (remainingDt > 0.000001 && movementSteps++ < 64) {
    const stepDt = Math.min(tickSeconds, remainingDt);
    let dirX = nx;
    let dirZ = nz;
    let stepDistance = speed * stepDt;
    const clickTarget = followsRoute ? clickMoveWaypoint(stepPosition) : null;
    if (followsRoute && !clickTarget) break;
    if (clickTarget) {
      // Nooit voorbij het klikpunt schieten: bij een trage frame liep de speler eroverheen en weer terug.
      const toX = clickTarget.x - stepPosition.x;
      const toZ = clickTarget.z - stepPosition.z;
      const remaining = Math.hypot(toX, toZ);
      if (remaining <= 0.0001) break;
      dirX = toX / remaining;
      dirZ = toZ / remaining;
      stepDistance = Math.min(stepDistance, remaining);
    }
    remainingDt -= stepDistance / speed;
    const desiredStep = { x: stepPosition.x + dirX * stepDistance, y: stepPosition.y, z: stepPosition.z + dirZ * stepDistance };
    resolved = state.runtime && typeof state.runtime.resolvePlayerMovementIntent === "function"
      ? state.runtime.resolvePlayerMovementIntent(stepPosition, desiredStep, { radius: radius })
      : Object.assign({ collided: false }, desiredStep);
    const actualX = resolved.x - stepPosition.x;
    const actualZ = resolved.z - stepPosition.z;
    if (Math.hypot(actualX, actualZ) > 0.00001) {
      facingX = actualX;
      facingZ = actualZ;
    }
    stepPosition = { x: resolved.x, y: Number.isFinite(resolved.y) ? resolved.y : stepPosition.y, z: resolved.z };
  }
  const nextPosition = {
    x: stepPosition.x,
    y: stepPosition.y,
    z: stepPosition.z,
    rotationY: Math.atan2(facingX, facingZ) * 180 / Math.PI
  };
  const movedDistance = Math.hypot(nextPosition.x - state.predictedPosition.x, nextPosition.z - state.predictedPosition.z);
  const collisionBlocked = resolved.collided === true && movedDistance <= CLICK_MOVE_BLOCKED_RADIUS;
  if (collisionBlocked) {
    state.control.collisionBlockedSince = state.control.collisionBlockedSince || now;
  } else {
    state.control.collisionBlockedSince = 0;
    state.control.collisionStopSent = false;
  }
  if (state.pointer.active && state.pointer.mode === "click_to_move" && !isPointerHoldActive() && state.pointer.target) {
    const remainingDistance = Math.hypot(state.pointer.target.x - nextPosition.x, state.pointer.target.z - nextPosition.z);
    const previousRemainingDistance = Number.isFinite(Number(state.pointer.lastDistanceToTarget))
      ? Number(state.pointer.lastDistanceToTarget)
      : remainingDistance;
    const madeProgress = movedDistance > CLICK_MOVE_BLOCKED_RADIUS || remainingDistance < previousRemainingDistance - CLICK_MOVE_BLOCKED_RADIUS;
    if (madeProgress) {
      state.pointer.blockedSince = 0;
    } else {
      state.pointer.blockedSince = state.pointer.blockedSince || now;
    }
    state.pointer.lastDistanceToTarget = remainingDistance;
    if (state.pointer.blockedSince && now - state.pointer.blockedSince >= CLICK_MOVE_BLOCKED_TIMEOUT_MS) {
      if (maybeRunPendingNode03TargetAction("blocked")) return;
      clearMovementInput("click-target-blocked");
      maybeOpenPendingPortal(now);
      maybeReadPendingLore(now);
      return;
    }
  }
  if (netSettings.predictionEnabled !== false) {
    state.predictedPosition = clonePosition(nextPosition);
  }
  scheduleMinimapFogDiscovery("movement");
  setMovementAnimationState(collisionBlocked ? "idle" : (sprintActive() ? "run" : "walk"));
  if (netSettings.predictionEnabled !== false) {
    applyRuntimePosition(nextPosition, { immediate: true, smoothFacing: true, animationState: state.lastAnimationState });
  }
  if (state.minimapHud.elements) state.minimapHud.dirty = true;
  refreshGameplayClientRanges(now);
  // A held keyboard direction against a local solid must never keep the server
  // walking through that object. Send one authoritative stop at the visible
  // position and suppress repeated move packets until movement is possible
  // again. Input itself stays held, so changing direction resumes normally.
  if (
    collisionBlocked
    && !state.control.collisionStopSent
    && now - state.control.collisionBlockedSince >= LOCAL_COLLISION_STOP_DELAY_MS
  ) {
    state.control.collisionStopSent = true;
    // Tegen een obstakel: de server loopt de route af tot dit punt en stopt daar (geen directe stop, die liet
    // de server iets achter de client stoppen).
    sendInputState({ force: true, inputOverride: { moveX: 0, moveZ: 0, pointerTarget: { x: state.predictedPosition.x, z: state.predictedPosition.z }, settle: true } });
  } else if (!collisionBlocked && now - state.lastSendAt >= netSettings.moveSendIntervalMs) {
    sendInputState({ force: true });
  }
  } finally {
    recordGameLoopTiming("movementStep", performance.now() - stepStartedAt, now);
  }
}

function keyboardMovementSignature() {
  return (state.input.move_forward ? "w" : "") + (state.input.move_back ? "s" : "") + (state.input.move_left ? "a" : "") + (state.input.move_right ? "d" : "");
}

function setInput(action, pressed) {
  if (!(action in state.input)) return;
  state.input[action] = Boolean(pressed);
}

function bindKeyboardControls() {
  // Kevin 21-12: terug van een ander tabblad of programma deed het toetsenbord niets tot je een knop aanklikte. Een klik in
  // de wereld haalde de focus niet weg uit een tekstvak (chat) en gaf hem niet terug aan de game (ook in het 🎮-paneel van de
  // editor). Nu: elke klik buiten een tekstvak geeft het toetsenbord weer aan de game.
  window.addEventListener("pointerdown", function (event) {
    if (isEditableTarget(event.target)) return;
    const active = document.activeElement;
    if (active && active !== document.body && isEditableTarget(active)) active.blur();
    if (!document.hasFocus()) { try { window.focus(); } catch {} }
  }, true);
  window.addEventListener("keydown", function (event) {
    if (isEditableTarget(event.target)) return;
    if (gkHud && gkHud.handleKey(event)) {
      event.preventDefault();
      return;
    }
    // U3b: Q vasthouden = blokken, Spatie = rollen.
    if (event.code === "KeyQ") { event.preventDefault(); if (!event.repeat) setBlocking(true); return; }
    if (event.code === "Space") { event.preventDefault(); if (!event.repeat) startRoll(); return; }
    // Fase 5: toetsen 1, 2 en 3 regelt de HUD (vak 1 auto-aanval, vak 2 en 3 vaardigheden); hier alleen: niet bij verslagen.
    const hotbarSlot = /^(Digit|Numpad)[1-3]$/.test(String(event.code || "")) ? 1 : -1;
    const sprintKey = event.code === "ShiftLeft" || event.code === "ShiftRight";
    const movementKey = event.code === "KeyW" || event.code === "ArrowUp"
      || event.code === "KeyS" || event.code === "ArrowDown"
      || event.code === "KeyA" || event.code === "ArrowLeft"
      || event.code === "KeyD" || event.code === "ArrowRight";
    if (isNode03Defeated() && (hotbarSlot >= 0 || sprintKey || movementKey)) {
      event.preventDefault();
      clearLocalMovementForDefeat({ force: true, sendStop: true });
      renderNode04Hud();
      return;
    }
    if (sprintKey) {
      event.preventDefault();
      if (!isMmoGameplayReady()) return;
      // Kevin 20-11 (websocket-verkeer): een ingedrukte toets herhaalt keydown ~30x per seconde. Verandert er niets,
      // dan niets extra sturen; de gewone verzendtik loopt gewoon door.
      if (event.repeat && state.input.sprint === true) return;
      state.input.sprint = true;
      if (hasMovementInput()) sendInputState({ force: true });
      return;
    }
    if (!movementKey) return;
    event.preventDefault();
    if (!isMmoGameplayReady()) return;
    // Kevin 9-12: lopen naar een vijand of NPC (klik of toets 1) liep vast als de route niet aankwam (trage lijn):
    // dan deed WASD niets meer. Nu wint WASD altijd van zo'n looproute; de auto-aanval houdt zijn doel.
    if (interactionOwnsMovement() && !state.node03.keyboardPausedForAction && state.pointer.active && state.pointer.interactionRoute === true) {
      cancelInteractionRouteForKeys();
    }
    if (interactionOwnsMovement()) {
      if (event.code === "KeyW" || event.code === "ArrowUp") setInput("move_forward", true);
      if (event.code === "KeyS" || event.code === "ArrowDown") setInput("move_back", true);
      if (event.code === "KeyA" || event.code === "ArrowLeft") setInput("move_left", true);
      if (event.code === "KeyD" || event.code === "ArrowRight") setInput("move_right", true);
      return;
    }
    const keysBefore = keyboardMovementSignature();
    if (!event.repeat && !hasKeyboardMovementInput()) {
      noteLocalControlStart(false, "keyboard");
    }
    // Vanaf stilstand telt de beweging vanaf het moment van indrukken, niet vanaf de vorige frame (de server
    // begint ook pas bij dit bericht); anders liep de client een frame voor.
    if (!event.repeat && !hasMovementInput()) state.lastFrameAt = performance.now();
    if (event.code === "KeyW" || event.code === "ArrowUp") { setInput("move_forward", true); clearPointerTarget(false); }
    if (event.code === "KeyS" || event.code === "ArrowDown") { setInput("move_back", true); clearPointerTarget(false); }
    if (event.code === "KeyA" || event.code === "ArrowLeft") { setInput("move_left", true); clearPointerTarget(false); }
    if (event.code === "KeyD" || event.code === "ArrowRight") { setInput("move_right", true); clearPointerTarget(false); }
    if (hasMovementInput() && (!event.repeat || keyboardMovementSignature() !== keysBefore)) {
      sendInputState({ force: true });
    }
  });
  window.addEventListener("keyup", function (event) {
    if (event.code === "KeyQ") { setBlocking(false); return; }
    const sprintKey = event.code === "ShiftLeft" || event.code === "ShiftRight";
    const movementKey = event.code === "KeyW" || event.code === "ArrowUp"
      || event.code === "KeyS" || event.code === "ArrowDown"
      || event.code === "KeyA" || event.code === "ArrowLeft"
      || event.code === "KeyD" || event.code === "ArrowRight";
    if (isNode03Defeated() && (sprintKey || movementKey)) {
      event.preventDefault();
      clearLocalMovementForDefeat({ force: true, sendStop: true });
      renderNode04Hud();
      return;
    }
    if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
      state.input.sprint = false;
      if (hasMovementInput()) sendInputState({ force: true });
      return;
    }
    // Reken de beweging eerst door tot dit moment: de server loopt ook tot hij dit bericht krijgt. Anders
    // eindigde de client tot een frame te vroeg en liep de server voorbij het stoppunt (en weer terug).
    if (movementKey && hasKeyboardMovementInput() && !state.pointer.active) stepMovement(performance.now());
    let handled = true;
    if (event.code === "KeyW" || event.code === "ArrowUp") setInput("move_forward", false);
    else if (event.code === "KeyS" || event.code === "ArrowDown") setInput("move_back", false);
    else if (event.code === "KeyA" || event.code === "ArrowLeft") setInput("move_left", false);
    else if (event.code === "KeyD" || event.code === "ArrowRight") setInput("move_right", false);
    else handled = false;
    if (handled && interactionOwnsMovement()) return;
    if (handled && !hasKeyboardMovementInput() && !state.pointer.active) {
      clearMovementInput("keyup", { finalPointerTarget: localStopPointForServer() });
    } else if (handled) {
      sendInputState({ force: true });
    }
  });
}

function clearPointerTarget(keepTarget = false) {
  state.runtime?.cancelPlayerMovementPath?.();
  state.pointer.routeRequestId += 1;
  state.pointer.routePending = false;
  state.pointer.routeArrivalRadius = 0;
  state.pointer.routeGoal = null;
  state.pointer.route = null;
  state.pointer.routeWorldKey = null;
  state.pointer.active = false;
  state.pointer.interactionRoute = false;
  state.pointer.pointerId = null;
  state.pointer.mode = "none";
  state.pointer.downX = 0;
  state.pointer.downY = 0;
  state.pointer.screenX = 0;
  state.pointer.screenY = 0;
  state.pointer.downAt = 0;
  state.pointer.blockedSince = 0;
  state.pointer.lastDistanceToTarget = -1;
  state.pointer.moved = false;
  state.pointer.dragged = false;
  state.pointer.lastHoldVector = null;
  if (!keepTarget) state.pointer.target = null;
}

function updatePointerTargetFromEvent(event) {
  state.pointer.screenX = Number(event?.clientX) || 0;
  state.pointer.screenY = Number(event?.clientY) || 0;
  refreshPointerTargetFromScreenPosition(state.pointer.screenX, state.pointer.screenY);
}

function handleGamePointerDown(event, source = "pointer") {
  // MMO (3-11): rechtsklik op een andere speler = spelermenu (uitnodigen, doel kiezen).
  if (event.pointerType === "mouse" && event.button === 2) {
    const picked = isMmoGameplayReady() ? remotePlayerAtPointer(event) : null;
    // Camera-keuze: rechtermuisknop slepen = camera draaien; zonder slepen op een speler = spelermenu.
    if (gameCameraState()?.orbit) {
      event.preventDefault();
      beginCameraOrbit(event, { picked });
      return;
    }
    if (picked) {
      event.preventDefault();
      openPlayerMenuFor(picked, event.clientX, event.clientY);
    }
    return;
  }
  if (event.pointerType !== "touch" && event.button !== 0) return;
  event.preventDefault();
  if (!isMmoGameplayReady()) return;
  if (isNode03Defeated()) {
    clearLocalMovementForDefeat({ force: true, sendStop: true });
    renderNode04Hud();
    return;
  }
  // Camera-keuze: tweede vinger terwijl de eerste de camera draait = knijpen (zoomen).
  if (event.pointerType === "touch" && beginCameraPinch(event)) return;
  const pickedNode03Target = state.runtime && typeof state.runtime.pickRuntimeTargetAt === "function"
    ? state.runtime.pickRuntimeTargetAt(event.clientX, event.clientY)
    : null;
  // Kevin 1-12 (mobiel): tikken of vasthouden op de vijand waar je al tegen vecht = weglopen, niet nog eens aanvallen.
  // Een grote vijand naast je bedekt veel van het scherm; zo kun je toch van hem weg lopen.
  const fightingPicked = event.pointerType === "touch" && Boolean(pickedNode03Target?.instanceId) && String(pickedNode03Target.instanceId) === String(state.node03.autoAttack.targetId || "");
  if (pickedNode03Target?.instanceId && pickedNode03Target?.action && !fightingPicked) {
    activateRuntimeTarget(pickedNode03Target);
    return;
  }
  // Kevin 23-11 (9): klik of tik op een deur-plaatje op de muur = naar de doorgang die daar staat lopen (en erdoor).
  const decoDoor = doorTargetAtWallDeco(event.clientX, event.clientY);
  if (decoDoor) {
    activateDoorTarget(decoDoor);
    return;
  }
  // Alleen een tweede vinger terwijl de eerste nog echt op het scherm staat betekent sprint.
  // Een nieuwe tik na een eerdere klikroute moet die route juist vervangen.
  if (event.pointerType === "touch" && isPointerHoldActive() && event.pointerId !== state.pointer.pointerId) {
    state.pointer.sprintPointerId = event.pointerId;
    state.input.sprint = true;
    if (typeof canvas.setPointerCapture === "function") {
      try { canvas.setPointerCapture(event.pointerId); } catch {}
    }
    if (hasMovementInput()) sendInputState({ force: true });
    return;
  }
  // MMO (3-11): vinger op een andere speler: lang drukken = menu. Kort tikken loopt gewoon (hieronder).
  const heldPlayer = event.pointerType !== "mouse" ? remotePlayerAtPointer(event) : null;
  if (heldPlayer) startPlayerHold(event, heldPlayer);
  else cancelPlayerHold();
  // Camera-keuze: in third-person sleept een vinger de camera (tik = lopen). Met de muis ook, als klikken om te
  // lopen uit staat (linkermuisknop slepen = draaien, klik = alleen iets kiezen).
  const cameraNow = gameCameraState();
  if (cameraNow?.mode === "third-person" && (event.pointerType !== "mouse" || !cameraNow.clickToMove)) {
    beginCameraOrbit(event, { tapToMove: cameraNow.clickToMove, hold: state.pointer.playerHold });
    return;
  }
  state.node03.suspendedPointerMovement = null;
  stopAutoAttack();
  clearNode03PendingTargetAction();
  interruptActiveClickRoute("world-click-route-replaced");
  clearPointerTarget(false);
  state.input.move_forward = false;
  state.input.move_back = false;
  state.input.move_left = false;
  state.input.move_right = false;
  state.pointer.active = true;
  state.pointer.pointerId = event.pointerId;
  state.pointer.mode = "click_to_move";
  state.pointer.downX = event.clientX;
  state.pointer.downY = event.clientY;
  state.pointer.screenX = event.clientX;
  state.pointer.screenY = event.clientY;
  state.pointer.downAt = performance.now();
  state.pointer.moved = false;
  state.pointer.dragged = false;
  state.pointer.lastHoldVector = null;
  if (typeof canvas.setPointerCapture === "function") {
    try { canvas.setPointerCapture(event.pointerId); } catch {}
  }
  updatePointerTargetFromEvent(event);
  state.pointer.moved = pointerTargetDistance() > clickMoveSelfRadius();
  if (hasMovementInput()) {
    noteLocalControlStart(true, source || "pointer");
    sendInputState({ force: true });
  } else {
    clearPointerTarget(false);
  }
}

function handleGamePointerMove(event) {
  const suspended = state.node03.suspendedPointerMovement;
  if (suspended?.held && suspended.pointerId === event.pointerId) {
    suspended.screenX = event.clientX;
    suspended.screenY = event.clientY;
    event.preventDefault();
    return;
  }
  if (moveCameraGesture(event)) return;
  const hold = state.pointer.playerHold;
  if (hold && event.pointerId === hold.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > PLAYER_HOLD_SLOP_PX) cancelPlayerHold();
  if (!state.pointer.active || event.pointerId !== state.pointer.pointerId) return;
  event.preventDefault();
  if (isNode03Defeated()) {
    clearLocalMovementForDefeat({ force: true, sendStop: true });
    renderNode04Hud();
    return;
  }
  state.pointer.screenX = event.clientX;
  state.pointer.screenY = event.clientY;
  const deltaX = Math.abs(event.clientX - state.pointer.downX);
  const deltaY = Math.abs(event.clientY - state.pointer.downY);
  if (!state.pointer.dragged && (deltaX > POINTER_DRAG_THRESHOLD_PX || deltaY > POINTER_DRAG_THRESHOLD_PX)) {
    state.pointer.dragged = true;
    state.pointer.moved = true;
    state.pointer.mode = "drag_to_move";
  }
  updatePointerTargetFromEvent(event);
}

function releaseGamePointer(event) {
  // Kevin 9-12: muisknop los = camera draaien altijd klaar. Dit stond onder de vroege stops hieronder; tijdens het lopen
  // naar een vijand (toets 1) bleef de camera dan aan de muis hangen alsof de rechtermuisknop nog ingedrukt was.
  if (event && endCameraGesture(event)) return;
  const suspended = state.node03.suspendedPointerMovement;
  if (suspended?.held && (!event || event.pointerId === suspended.pointerId)) {
    state.node03.suspendedPointerMovement = null;
    if (event) event.preventDefault();
    return;
  }
  // Het loslaten van de tik op een item mag de automatische interactieroute niet stoppen.
  if (state.pointer.interactionRoute && state.pointer.pointerId === null) return;
  if (state.pointer.playerHold && (!event || event.pointerId === undefined || event.pointerId === state.pointer.playerHold.pointerId)) cancelPlayerHold();
  if (endCameraGesture(event)) return;
  if (!state.pointer.active && state.pointer.pointerId === null && state.pointer.sprintPointerId === null) return;
  if (isNode03Defeated()) {
    if (event) event.preventDefault();
    clearLocalMovementForDefeat({ force: true, sendStop: true });
    renderNode04Hud();
    return;
  }
  if (event && event.pointerId !== undefined && state.pointer.sprintPointerId !== null && event.pointerId === state.pointer.sprintPointerId) {
    event.preventDefault();
    state.pointer.sprintPointerId = null;
    state.input.sprint = false;
    if (hasMovementInput()) sendInputState({ force: true });
    return;
  }
  if (event && event.pointerId !== undefined && state.pointer.pointerId !== null && event.pointerId !== state.pointer.pointerId) return;
  if (event) event.preventDefault();
  const hadKeyboardMovement = hasKeyboardMovementInput();
  const heldMs = state.pointer.downAt ? performance.now() - state.pointer.downAt : Infinity;
  const keepClickMove = state.pointer.mode === "click_to_move" && state.pointer.moved && !state.pointer.dragged && heldMs < POINTER_HOLD_RELEASE_THRESHOLD_MS;
  if (keepClickMove) {
    // Sentinel zodat de opvolgende lostpointercapture van dezelfde klik dit niet nog eens loslaat.
    state.pointer.pointerId = -1;
    state.pointer.downX = 0;
    state.pointer.downY = 0;
    state.pointer.screenX = 0;
    state.pointer.screenY = 0;
    state.pointer.downAt = 0;
    state.pointer.lastHoldVector = null;
    if (prepareClickMoveRoute()) sendInputState({ force: true });
    return;
  }
  if (hasMovementInput()) stepMovement(performance.now());
  clearPointerTarget(false);
  if (hadKeyboardMovement) {
    sendInputState({ force: true });
  } else {
    clearMovementInput("pointer-release", { finalPointerTarget: localStopPointForServer() });
  }
}

// MMO (3-11): lang drukken (vinger) of rechtsklik (muis) op een andere speler = spelermenu.
// Kort tikken blijft gewoon lopen, zodat je in een drukte met veel spelers nergens last van hebt.
const PLAYER_HOLD_SLOP_PX = 12;

function remotePlayerAtPointer(event) {
  const picked = state.runtime && typeof state.runtime.pickRemotePlayerAt === "function"
    ? state.runtime.pickRemotePlayerAt(event.clientX, event.clientY)
    : null;
  if (!picked || !picked.playerId || String(picked.playerId) === String(state.player?.id || "")) return null;
  return picked;
}

function openPlayerMenuFor(picked, x, y) {
  if (!gkHud || !picked || typeof gkHud.playerMenu !== "function") return false;
  gkHud.playerMenu({ id: String(picked.playerId), name: picked.displayName || "Speler", x, y });
  return true;
}

function cancelPlayerHold() {
  const hold = state.pointer.playerHold;
  if (hold?.timer) window.clearTimeout(hold.timer);
  state.pointer.playerHold = null;
}

function startPlayerHold(event, picked) {
  cancelPlayerHold();
  const hold = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, picked, timer: 0 };
  hold.timer = window.setTimeout(function () {
    if (state.pointer.playerHold !== hold) return;
    state.pointer.playerHold = null;
    hold.fired = true;
    // Stilstaan en het menu openen (de vinger blijft nog even liggen; loslaten doet daarna niets meer).
    if (state.pointer.active && state.pointer.pointerId === hold.pointerId) {
      clearPointerTarget(false);
      clearMovementInput("player-menu", { finalPointerTarget: localStopPointForServer() });
    }
    try { if (typeof navigator.vibrate === "function") navigator.vibrate(15); } catch {}
    openPlayerMenuFor(picked, hold.x, hold.y);
  }, partyRules().holdMs);
  state.pointer.playerHold = hold;
}

// MMO (3-11): Instellingen > Groep staat in de wereld; oudere builds zonder: dezelfde standaard als de kaart.
function partyRules() {
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const rules = project?.playerRules?.byType?.party_rules?.[0] || {};
  return {
    holdMs: Math.max(250, Math.min(1500, num(rules.holdMs, 500))),
    farMeters: Math.max(10, num(rules.farMeters, 60))
  };
}

// MMO stap 2 (3-11): chat-regels uit Instellingen > Chat (zonder kaart de standaard).
function chatRules() {
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const rules = project?.playerRules?.byType?.chat_rules?.[0] || {};
  const quick = typeof rules.quickMessages === "string" ? rules.quickMessages : "👋 Hoi! | Help! | Bedankt! | Kom hier! | Volg mij!";
  return {
    maxLength: Math.max(20, Math.min(500, num(rules.maxLength, 160))),
    bubbleSeconds: Math.max(0, Math.min(30, num(rules.bubbleSeconds, 6))),
    quick: quick.split("|").map(function (entry) { return entry.trim().slice(0, 40); }).filter(Boolean).slice(0, 8)
  };
}

// Een chatbericht of blokkeren via de verbinding. false = geen verbinding.
function sendChatSocket(type, payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return false;
  try {
    state.ws.send(JSON.stringify({ type, payload }));
    return true;
  } catch {
    return false;
  }
}

function applyPartyState(view) {
  state.party.view = view && Array.isArray(view.members) ? view : null;
  // In een groep zijn andere uitnodigingen niet meer nodig.
  if (state.party.view) state.party.invites = [];
  if (gkHud) gkHud.render();
}

function addPartyInvite(invite) {
  if (!invite || !invite.inviteId) return;
  const at = performance.now();
  const entry = {
    inviteId: String(invite.inviteId),
    fromId: String(invite.fromId || ""),
    fromName: String(invite.fromName || "Speler"),
    at,
    until: at + Math.max(1000, num(invite.leftMs, 60000))
  };
  state.party.invites = state.party.invites
    .filter(function (other) { return other.until > at && other.inviteId !== entry.inviteId && (!entry.fromId || other.fromId !== entry.fromId); })
    .concat(entry)
    .slice(-3);
  if (gkHud) gkHud.render();
}

// Meteen zichtbaar maken wat het netwerk al vertelt (klap of genezing); de server stuurt elke seconde de echte stand.
function nudgePartyHp(playerId, delta) {
  const view = state.party.view;
  const member = view && Array.isArray(view.members) ? view.members.find(function (entry) { return entry.id === String(playerId); }) : null;
  if (!member || member.id === state.player?.id || !Number.isFinite(delta) || delta === 0) return;
  member.hp = Math.max(0, Math.min(num(member.hpMax, 0), num(member.hp, 0) + Math.round(delta)));
  if (gkHud) gkHud.render();
}

// Groepsacties (uitnodigen, meedoen, nee, verlaten) via de lichte route: het antwoord is alleen de groep.
async function runPartyAction(action, payload = {}) {
  const inviteId = payload.inviteId || null;
  if ((action === "accept" || action === "decline") && inviteId) {
    state.party.invites = state.party.invites.filter(function (entry) { return entry.inviteId !== inviteId; });
  }
  try {
    const response = await gameFetch("/api/game/party/action", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(Object.assign({}, payload, {
        action,
        operationId: "party:" + state.net.clientSessionId + ":" + Date.now() + ":" + Math.random().toString(36).slice(2, 8)
      }))
    });
    if (response.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return { ok: false, message: "" };
    }
    const data = await response.json().catch(function () { return null; });
    if (!response.ok || !data || data.ok !== true) return { ok: false, message: data?.message || "Dat lukte niet." };
    if (Object.prototype.hasOwnProperty.call(data, "party")) applyPartyState(data.party);
    return { ok: true, message: data.message || "" };
  } catch (error) {
    return { ok: false, message: String(error?.message || "Geen verbinding met de server.") };
  } finally {
    if (gkHud) gkHud.render();
  }
}

function partyPlayerPosition(playerId) {
  const entry = state.remote.players.get(String(playerId || ""));
  // Kevin 8-11: renderState is { position: {x, z} } (zelfde fout als bij de minimap-stipjes).
  const position = entry?.renderState?.position || entry?.position || null;
  return position && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.z)) ? { x: Number(position.x), z: Number(position.z) } : null;
}

// ---------- Camera-keuze (Kevin 19-11): draaien, knijpen en joystick ----------
// De camera zelf zit in de runtime (top-down of third-person, kaart Project). Hier alleen de invoer:
// rechtermuisknop slepen (pc), vinger slepen en knijpen (mobiel), en de joystick (mobiel, third-person).
function gameCameraState() {
  return state.runtime && typeof state.runtime.getGameCameraState === "function" ? state.runtime.getGameCameraState() : null;
}

function hasStickMovementInput() {
  return cameraInput.stick.active === true && Math.hypot(cameraInput.stick.x, cameraInput.stick.y) > 0.15;
}

function beginCameraOrbit(event, options = {}) {
  cameraInput.orbit = {
    pointerId: event.pointerId,
    touch: event.pointerType === "touch",
    downX: event.clientX,
    downY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    downAt: performance.now(),
    moved: false,
    picked: options.picked || null,
    tapToMove: options.tapToMove === true,
    hold: options.hold || null
  };
  if (typeof canvas?.setPointerCapture === "function") {
    try { canvas.setPointerCapture(event.pointerId); } catch {}
  }
}

function beginCameraPinch(event) {
  const orbit = cameraInput.orbit;
  if (!orbit || !orbit.touch || orbit.pointerId === event.pointerId || cameraInput.pinch) return false;
  event.preventDefault();
  cancelPlayerHold();
  cameraInput.pinch = {
    a: orbit.pointerId,
    b: event.pointerId,
    points: new Map([[orbit.pointerId, { x: orbit.lastX, y: orbit.lastY }], [event.pointerId, { x: event.clientX, y: event.clientY }]]),
    distance: Math.max(1, Math.hypot(orbit.lastX - event.clientX, orbit.lastY - event.clientY))
  };
  orbit.moved = true;
  if (typeof canvas?.setPointerCapture === "function") {
    try { canvas.setPointerCapture(event.pointerId); } catch {}
  }
  return true;
}

function moveCameraGesture(event) {
  const pinch = cameraInput.pinch;
  if (pinch && (event.pointerId === pinch.a || event.pointerId === pinch.b)) {
    event.preventDefault();
    pinch.points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const a = pinch.points.get(pinch.a);
    const b = pinch.points.get(pinch.b);
    const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    // Vingers uit elkaar = dichterbij (kleinere afstand).
    if (state.runtime && typeof state.runtime.zoomGameCamera === "function") state.runtime.zoomGameCamera(pinch.distance / distance);
    pinch.distance = distance;
    return true;
  }
  const orbit = cameraInput.orbit;
  if (!orbit || event.pointerId !== orbit.pointerId) return false;
  event.preventDefault();
  if (!orbit.moved && Math.hypot(event.clientX - orbit.downX, event.clientY - orbit.downY) > CAMERA_DRAG_THRESHOLD_PX) {
    orbit.moved = true;
    cancelPlayerHold();
  }
  if (orbit.moved && state.runtime && typeof state.runtime.orbitGameCamera === "function") {
    state.runtime.orbitGameCamera(event.clientX - orbit.lastX, event.clientY - orbit.lastY, orbit.touch ? "touch" : "mouse");
    if (state.minimapHud.elements) state.minimapHud.dirty = true;
  }
  orbit.lastX = event.clientX;
  orbit.lastY = event.clientY;
  return true;
}

function endCameraGesture(event) {
  if (!event) {
    const had = Boolean(cameraInput.orbit || cameraInput.pinch);
    cameraInput.orbit = null;
    cameraInput.pinch = null;
    return had;
  }
  const pointerId = event.pointerId;
  const pinch = cameraInput.pinch;
  if (pinch && (pointerId === pinch.a || pointerId === pinch.b || pointerId === undefined)) {
    if (event) event.preventDefault();
    // Na knijpen niets meer met de overgebleven vinger (geen tik-lopen, geen schok in de camera).
    cameraInput.pinch = null;
    cameraInput.orbit = null;
    return true;
  }
  const orbit = cameraInput.orbit;
  if (!orbit || (pointerId !== undefined && pointerId !== orbit.pointerId)) return false;
  if (event) event.preventDefault();
  cameraInput.orbit = null;
  if (orbit.moved || event?.type === "pointercancel" || event?.type === "lostpointercapture") return true;
  if (orbit.picked) {
    openPlayerMenuFor(orbit.picked, orbit.downX, orbit.downY);
    return true;
  }
  if (orbit.tapToMove && !orbit.hold?.fired && state.runtime && typeof state.runtime.screenToGround === "function") {
    const ground = state.runtime.screenToGround(orbit.downX, orbit.downY);
    if (ground && Number.isFinite(Number(ground.x)) && Number.isFinite(Number(ground.z))
      && startClickToMoveTarget(Number(ground.x), Number(ground.z), "tap-third-person")) {
      sendInputState({ force: true });
    }
  }
  return true;
}

function touchScreenDevice() {
  try {
    return window.matchMedia("(pointer: coarse)").matches || (navigator.maxTouchPoints > 0 && !window.matchMedia("(pointer: fine)").matches);
  } catch {
    return false;
  }
}

// Joystick tonen, verbergen en op de ingestelde plek zetten; de keuze van de speler toepassen. Hooguit 2x per seconde.
function syncGameCameraControls(now) {
  if (now - cameraInput.checkedAt < 500) return;
  cameraInput.checkedAt = now;
  const camera = gameCameraState();
  if (camera && camera.playerChoice && cameraInput.preference && camera.mode !== cameraInput.preference) {
    state.runtime.setGameCameraMode(cameraInput.preference);
  }
  const current = gameCameraState();
  const touch = current?.touch || {};
  const show = Boolean(current && current.mode === "third-person" && touchScreenDevice() && isMmoGameplayReady() && !isNode03Defeated());
  const signature = JSON.stringify([show, touch.side, touch.size, touch.x, touch.y]);
  if (signature === cameraInput.signature) return;
  cameraInput.signature = signature;
  if (!show) {
    if (cameraInput.joystick) cameraInput.joystick.hidden = true;
    endStickInput();
    return;
  }
  const element = cameraInput.joystick || createJoystick();
  const size = clamp(num(touch.size, 120), 60, 260);
  element.hidden = false;
  element.style.width = size + "px";
  element.style.height = size + "px";
  element.style.bottom = "calc(" + Math.max(0, num(touch.y, 40)) + "px + env(safe-area-inset-bottom, 0px))";
  element.style.left = touch.side === "right" ? "" : "calc(" + Math.max(0, num(touch.x, 28)) + "px + env(safe-area-inset-left, 0px))";
  element.style.right = touch.side === "right" ? "calc(" + Math.max(0, num(touch.x, 28)) + "px + env(safe-area-inset-right, 0px))" : "";
}

function createJoystick() {
  const root = document.getElementById("gameRoot") || document.body;
  const element = document.createElement("div");
  element.className = "gkStick";
  element.hidden = true;
  const knob = document.createElement("div");
  knob.className = "gkStickKnob";
  element.appendChild(knob);
  element.addEventListener("pointerdown", function (event) {
    event.preventDefault();
    event.stopPropagation();
    if (!isMmoGameplayReady() || isNode03Defeated() || cameraInput.stick.active) return;
    try { element.setPointerCapture(event.pointerId); } catch {}
    cameraInput.stick.active = true;
    cameraInput.stick.pointerId = event.pointerId;
    updateStickFromEvent(event, true);
  });
  element.addEventListener("pointermove", function (event) {
    if (!cameraInput.stick.active || event.pointerId !== cameraInput.stick.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    updateStickFromEvent(event, false);
  });
  const end = function (event) {
    if (event.pointerId !== cameraInput.stick.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    endStickInput();
  };
  element.addEventListener("pointerup", end);
  element.addEventListener("pointercancel", end);
  element.addEventListener("lostpointercapture", end);
  root.appendChild(element);
  cameraInput.joystick = element;
  return element;
}

function updateStickFromEvent(event, starting) {
  const element = cameraInput.joystick;
  if (!element) return;
  const rect = element.getBoundingClientRect();
  const radius = Math.max(1, rect.width / 2);
  let x = (event.clientX - (rect.left + radius)) / radius;
  let y = (event.clientY - (rect.top + radius)) / radius;
  const length = Math.hypot(x, y);
  if (length > 1) { x /= length; y /= length; }
  const stick = cameraInput.stick;
  const wasMoving = hasStickMovementInput();
  stick.x = x;
  stick.y = y;
  const knob = element.firstChild;
  if (knob) knob.style.transform = "translate(calc(-50% + " + (x * radius * 0.6).toFixed(1) + "px), calc(-50% + " + (y * radius * 0.6).toFixed(1) + "px))";
  // Helemaal duwen = rennen (als dat aan staat op de kaart Project).
  const runAtEdge = gameCameraState()?.touch?.runAtEdge !== false;
  // Een kleine stuurcorrectie rond de buitenrand mag niet steeds schakelen
  // tussen lopen en rennen (met een snelheids- en animatiesprong).
  const sprint = runAtEdge && Math.hypot(x, y) > (stick.sprinting ? 0.80 : 0.92);
  if (sprint !== stick.sprinting) {
    stick.sprinting = sprint;
    state.input.sprint = sprint;
  }
  if (interactionOwnsMovement()) return;
  const moving = hasStickMovementInput();
  const now = performance.now();
  if (moving && !wasMoving) {
    noteLocalControlStart(false, "joystick");
    clearPointerTarget(false);
    state.lastFrameAt = now;
  }
  if (!moving && wasMoving) {
    if (!state.pointer.active) stepMovement(now);
    if (!hasKeyboardMovementInput()) clearMovementInput("joystick-center", { finalPointerTarget: localStopPointForServer() });
    return;
  }
  // Nieuwe richting meteen naar de server als hij flink verandert (anders volgt hij met de gewone verzendtijd).
  const turned = Math.abs(Math.atan2(x, -y) - Math.atan2(stick.lastSentX, -stick.lastSentY));
  if (moving && (starting || !wasMoving || (turned > 0.26 && turned < Math.PI * 2 - 0.26 && now - stick.lastSentAt > 90) || sprint !== stick.lastSentSprint)) {
    stick.lastSentAt = now;
    stick.lastSentX = x;
    stick.lastSentY = y;
    stick.lastSentSprint = sprint;
    sendInputState({ force: true });
  }
}

function endStickInput() {
  const stick = cameraInput.stick;
  if (!stick.active) return;
  const wasMoving = hasStickMovementInput();
  if (wasMoving && !state.pointer.active) stepMovement(performance.now());
  stick.active = false;
  stick.pointerId = null;
  stick.x = 0;
  stick.y = 0;
  if (stick.sprinting) {
    stick.sprinting = false;
    state.input.sprint = false;
  }
  const knob = cameraInput.joystick?.firstChild;
  if (knob) knob.style.transform = "translate(-50%, -50%)";
  if (interactionOwnsMovement()) return;
  if (wasMoving && !hasKeyboardMovementInput() && !state.pointer.active) {
    clearMovementInput("joystick-up", { finalPointerTarget: localStopPointForServer() });
  } else if (wasMoving) {
    sendInputState({ force: true });
  }
}

function bindPointerControls() {
  if (!canvas) return;
  // Rechtsklik is in de game het spelermenu, nooit het menu van de browser.
  canvas.addEventListener("contextmenu", function (event) {
    event.preventDefault();
  });
  canvas.addEventListener("pointerdown", function (event) {
    handleGamePointerDown(event, "pointer");
  });
  canvas.addEventListener("pointermove", handleGamePointerMove);
  window.addEventListener("pointermove", function (event) {
    if (!event.defaultPrevented) handleGamePointerMove(event);
  });
  canvas.addEventListener("pointerup", releaseGamePointer);
  canvas.addEventListener("pointercancel", releaseGamePointer);
  canvas.addEventListener("lostpointercapture", releaseGamePointer);
  window.addEventListener("pointerup", function (event) {
    if (!event.defaultPrevented) releaseGamePointer(event);
  });
  window.addEventListener("pointercancel", function (event) {
    if (!event.defaultPrevented) releaseGamePointer(event);
  });
}

// FIX-3: tab/blur/visibility recovery. requestAnimationFrame pauses in a background tab, so on
// return we must drop local prediction and resync from the server instead of dead-reckoning
// forward from a stale frame.
function handleInputCancel(reason) {
  if (
    window.__GK_ALLOW_BACKGROUND_MOVEMENT === true &&
    (reason === "window-blur" || reason === "visibility-hidden")
  ) {
    state.lastFrameAt = 0;
    return;
  }
  clearMovementInput(reason, { resetSprint: true });
  state.lastFrameAt = 0;
}

async function silentResync(reason) {
  if (state.sync.inFlight) return;
  const now = performance.now();
  if (now - state.sync.lastSilentSyncAt < 1000) return;
  state.sync.inFlight = true;
  state.sync.lastSilentSyncAt = now;
  try {
    await loadSessionState({
      forceWorld: false,
      showLoading: false,
      keepPrediction: hasMovementInput(),
      silent: true,
      reason: reason
    });
  } catch {
    clearMmoReadyTimeout();
    state.debug.lastError = "Kon de server-state niet stil opnieuw laden.";
    updateHud();
  } finally {
    state.sync.inFlight = false;
  }
}

// De WebSocket houdt de staat actueel. Een volledige sessie-herlaad (wereld van ~2 MB) is alleen nodig als het
// tabblad echt een tijd weg was of de verbinding niet open is. Voorheen gebeurde dat bij elke vensterwissel,
// tientallen keren per minuut met twee vensters naast elkaar.
const RESYNC_AFTER_HIDDEN_MS = 5000;

function shouldResyncAfterReturn() {
  const socketOpen = Boolean(state.ws && state.ws.readyState === WebSocket.OPEN);
  const hiddenFor = state.sync.hiddenAt ? performance.now() - state.sync.hiddenAt : 0;
  return !socketOpen || hiddenFor >= RESYNC_AFTER_HIDDEN_MS;
}

function handleVisibilityChange() {
  if (document.hidden) {
    state.sync.hiddenAt = performance.now();
    handleInputCancel("visibility-hidden");
    return;
  }
  state.lastFrameAt = 0;
  if (!state.sync.startupComplete) {
    state.sync.hiddenAt = 0;
    return;
  }
  if (shouldResyncAfterReturn()) silentResync("visibility-visible");
  state.sync.hiddenAt = 0;
  if (!state.ws || state.ws.readyState === WebSocket.CLOSED) openWebSocket();
}

function handleWindowFocus() {
  state.lastFrameAt = 0;
  // focus/pageshow worden ook tijdens de eerste navigatie afgevuurd. Dan start()
  // de canonieke sessielaad al; een tweede snapshot bouwt dezelfde wereld en
  // start alle node-state requests nogmaals.
  if (!state.sync.startupComplete) return;
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) silentResync("window-focus");
}

function handlePageShow(event) {
  state.lastFrameAt = 0;
  if (!state.sync.startupComplete) return;
  if (event?.persisted || shouldResyncAfterReturn()) silentResync("pageshow");
}

async function logout() {
  state.wantReconnect = false;
  if (state.node03.pollTimerId) {
    clearTimeout(state.node03.pollTimerId);
    state.node03.pollTimerId = 0;
  }
  if (state.node04.pollTimerId) {
    clearTimeout(state.node04.pollTimerId);
    state.node04.pollTimerId = 0;
  }
  if (state.node05.pollTimerId) {
    clearTimeout(state.node05.pollTimerId);
    state.node05.pollTimerId = 0;
  }
  stopMovementFrameLoop();
  stopRemoteFrameLoop();
  clearMovementInput("logout", { resetSprint: true });
  closeWebSocket(true);
  clearRemotePlayers("logout");
  markInWorld(false);
  try {
    await gameFetch("/api/auth/logout", { method: "POST" });
  } catch {
    // Logout blijft veilig: de cookie verdwijnt in de browser zodra de redirect volgt.
  }
  window.location.href = "/login/?next=%2Fgame%2F";
}

async function pollVersion() {
  // Kevin 2-12: op het kiesscherm niets laden; dat maakte een leeg profiel aan en startte het spel met het standaardmodel.
  if (stage.on || stage.choosing) return;
  try {
    const response = await gameFetch("/api/game/version", { headers: { Accept: "application/json" } });
    if (response.status === 404) {
      if (state.lastPublishedAt !== null) {
        state.lastPublishedAt = null;
        showOverlay("De gepubliceerde wereld is verwijderd.");
      }
      return;
    }
    if (!response.ok) return;
    const data = await response.json();
    if (data.publishedAt && data.publishedAt !== (state.publishedAt || state.lastPublishedAt)) {
      await loadSessionState({
        forceWorld: true,
        showLoading: false,
        keepPrediction: hasMovementInput(),
        silent: true,
        reason: "published-world-refresh"
      });
    }
    applyAssetAudioVolumes(data.audioVolumes);
  } catch {
    // Tijdelijke netwerkfouten worden genegeerd tijdens polling.
  }
}

// Fase 03: clientpakket van de canonieke build. Deze tab houdt de build waarmee hij startte (sessie-pin);
// komt er een nieuwe build, dan meldt de tab dat je kunt verversen in plaats van midden in het spel te wisselen.
function showCanonicalBanner(text, sticky) {
  if (gkHud) {
    gkHud.toast(text, { sticky: sticky === true, icon: sticky ? "info" : "compass", ms: 6000 });
    return;
  }
  let banner = document.getElementById("canonicalProjectBanner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "canonicalProjectBanner";
    banner.setAttribute("role", "status");
    banner.style.cssText = "position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:50;padding:6px 14px;border-radius:8px;background:rgba(15,23,42,.85);color:#f8fafc;font:600 13px system-ui,sans-serif;pointer-events:none;transition:opacity .6s;text-align:center;max-width:90vw";
    document.body.appendChild(banner);
  }
  banner.textContent = text;
  banner.style.opacity = "1";
  if (!sticky) window.setTimeout(function () { banner.style.opacity = "0"; }, 8000);
}

async function loadCanonicalClientBuild() {
  try {
    const data = await fetchActiveCanonicalClientPayload();
    if (!data?.buildId) return;
    canonicalClientBuildId = data.buildId;
    canonicalClientWorld = data.client?.world || null;
    const project = data.client?.project || null;
    if (project?.gameName) document.title = project.gameName;
    if (project?.gameName || project?.motd) showCanonicalBanner((project.gameName || "") + (project.motd ? " · " + project.motd : ""), false);
  } catch {
    // Geen canonieke build of netwerkfout: de game draait gewoon op de legacy-inhoud.
  }
}

// Fase 04: de server bepaalt in welke Region/Area de speler staat en stuurt dat bij elke wissel.
// De game toont de naam en wisselt de muziek; geen setWorld en geen herlaad bij een Region- of Area-grens.
const worldSpatial = { regionId: null, areaId: null, label: "", music: null, unlockBound: false };
function worldRegionLabelElement() {
  let label = document.getElementById("worldRegionLabel");
  if (!label) {
    label = document.createElement("div");
    label.id = "worldRegionLabel";
    label.setAttribute("aria-live", "polite");
    label.style.cssText = "position:fixed;top:40px;left:50%;transform:translateX(-50%);z-index:49;padding:2px 10px;border-radius:6px;background:rgba(15,23,42,.6);color:#e2e8f0;font:12px system-ui,sans-serif;pointer-events:none;display:none";
    document.body.appendChild(label);
  }
  return label;
}
function refreshWorldRegionLabel() {
  const label = worldRegionLabelElement();
  const locked = worldSpatial.music && worldSpatial.music.state() === MUSIC_STATES.LOCKED;
  label.textContent = worldSpatial.label + (locked ? " · klik of druk een toets voor muziek" : "");
  label.dataset.audio = worldSpatial.music ? worldSpatial.music.state() : "idle";
  label.style.display = worldSpatial.label ? "block" : "none";
}
function ensureWorldMusic() {
  if (!worldSpatial.music) worldSpatial.music = createWorldMusic({ getAssetGain: assetAudioGain, onStateChange: refreshWorldRegionLabel, route: function (audio) { return gameSfx().mediaOutput(audio); }, volume: audioVolume("music"), muted: worldSpatial.musicMuted === true });
  if (!worldSpatial.unlockBound) {
    worldSpatial.unlockBound = true;
    const unlock = function () { if (worldSpatial.music) worldSpatial.music.unlock(); };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
  }
  return worldSpatial.music;
}
function applyWorldMembership(message) {
  if (message.playerId && state.player?.id && message.playerId !== state.player.id) return;
  const regionId = message.regionId || null;
  const areaId = message.areaId || null;
  const changed = regionId !== worldSpatial.regionId || areaId !== worldSpatial.areaId;
  const areaChanged = areaId !== worldSpatial.areaId;
  worldSpatial.regionId = regionId;
  worldSpatial.areaId = areaId;
  // Ronde 10: alleen de naam van het deelgebied; het oude gebied (vroegere zone) toont geen naam meer.
  worldSpatial.label = String(message.areaName || "").trim();
  state.debug.worldRegionId = regionId;
  state.debug.worldAreaId = areaId;
  if (message.musicUrl || worldSpatial.music) ensureWorldMusic().setTrack(message.musicUrl || null);
  // Binnenruimtes (22-11): camera van boven, geen lucht of mist, eigen licht. null = weer buiten.
  worldSpatial.indoor = message.indoor && typeof message.indoor === "object" ? message.indoor : null;
  if (state.runtime && typeof state.runtime.setIndoor === "function") state.runtime.setIndoor(worldSpatial.indoor);
  refreshWorldRegionLabel();
  if (changed && state.minimapHud) state.minimapHud.dirty = true;
  // Werkbank Fase 10: de naam groot in beeld met de zin uit de editor (📜 Zin bij binnenkomst) eronder.
  const areaText = String(message.areaText || "").trim();
  if (areaChanged && worldSpatial.label && gkHud?.areaTitle) gkHud.areaTitle(worldSpatial.label, areaText);
  else if (areaChanged && worldSpatial.label) showCanonicalBanner("Je bent nu in " + worldSpatial.label + (areaText ? ": " + areaText : ""), false);
}

async function checkCanonicalBuild() {
  try {
    const response = await fetch("/api/authoring/active", { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    if (data?.buildId && data.buildId !== canonicalClientBuildId) {
      showCanonicalBanner("Nieuwe inhoud gepubliceerd. Ververs de pagina om alles te laden.", true);
    }
  } catch {}
}

// ---- Stap 4: de nieuwe HUD (hud/gk-hud.js). Die tekent alleen; hier staan de data en de acties. ----

async function gkHudJson(url, body) {
  const options = body === undefined
    ? { credentials: "same-origin", headers: { Accept: "application/json" } }
    : { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) };
  const response = await gameFetch(url, options);
  const result = await response.json().catch(function () { return {}; });
  if (!response.ok) throw new Error(result.message || "HTTP " + response.status);
  return result;
}

function gkHudAsset(assetId) {
  const assets = state.gameWorld?.assets || [];
  if (gkHudCache.assets !== assets) {
    gkHudCache.assets = assets;
    gkHudCache.assetMap = new Map(assets.map(function (asset) { return [asset.id, asset]; }));
  }
  return assetId ? gkHudCache.assetMap.get(assetId) || null : null;
}

// HUD-afbeeldingen en iconen gebruiken altijd de kleine bibliotheekthumbnail.
// sourcePath blijft uitsluitend voor echte wereldtextures, audio en 3D-rendering.
function gkHudAssetUrl(assetId, preferThumb) {
  const asset = gkHudAsset(assetId);
  if (!asset?.thumbnailPath) return null;
  // Na "asset vervangen" blijft het pad gelijk: ?v= met de inhoud, anders toont de browser het oude plaatje.
  const version = String(asset.sha256 || "").slice(0, 12);
  return asset.thumbnailPath + (version ? "?v=" + version : "");
}

// Kevin 1-12: teamgenoot of bot linksboven zoals hij er nu uitziet (uiterlijk + uitrusting) in plaats van de
// T-pose uit de bibliotheek. Staat hij in de buurt, dan weten we zijn uitrusting; anders het laatste plaatje,
// of zijn uiterlijk zonder uitrusting. null = nog niet getekend (dan de thumbnail).
const gkMatePortraits = new Map();
function gkMatePortrait(mate) {
  if (!mate?.id || typeof state.runtime?.lookPortrait !== "function") return null;
  const entry = state.remote.players.get(mate.id) || null;
  let url = null;
  if (entry?.gear) {
    syncRemoteGear(entry);
    const base = state.gameWorld?.player?.defaultModelAssetId !== undefined ? state.gameWorld.player.defaultModelAssetId : state.gameWorld?.player?.modelAssetId;
    url = state.runtime.lookPortrait(entry.modelAssetId || base || mate.modelAssetId, entry.gear.entries, entry.gear.sig);
  }
  if (url) gkMatePortraits.set(mate.id, url);
  else url = gkMatePortraits.get(mate.id) || (mate.modelAssetId ? state.runtime.lookPortrait(mate.modelAssetId, [], "") : null);
  return url;
}

function gkHudModules() {
  const modules = (state.gameProject || state.gameWorld?.gameProject || null)?.ui?.modules;
  if (!Array.isArray(modules)) return null;
  if (gkHudCache.modulesSource !== modules) {
    gkHudCache.modulesSource = modules;
    gkHudCache.modules = new Set(modules.map(function (module) { return module?.nodeType; }).filter(Boolean));
  }
  return gkHudCache.modules;
}

function gkHudTargets() {
  const now = performance.now();
  if (now - gkHudCache.targetsAt > 200) {
    gkHudCache.targetsAt = now;
    gkHudCache.targets = collectRuntimeTargets();
  }
  return gkHudCache.targets;
}

function gkHudRemotes() {
  const list = [];
  // Kevin 8-11: geen "player_..." op de kaart als de naam (nog) niet binnen is; dan de naam uit je groep, of geen naam.
  const partyNames = new Map((state.party.view?.members || []).map(function (member) { return [member.id, member.name]; }));
  for (const entry of state.remote.players.values()) {
    if (entry?.isSelfAccount) continue;
    // Kevin 8-11: renderState is { position: {x, z}, ... }; eerst werd renderState.x gelezen en kwam er nooit een stip.
    const position = entry?.renderState?.position || entry?.position;
    if (position && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.z))) {
      const known = entry.displayName && entry.displayName !== entry.playerId ? entry.displayName : "";
      list.push({ id: entry.playerId || null, name: known || partyNames.get(entry.playerId) || "", x: Number(position.x), z: Number(position.z) });
    }
  }
  return list;
}

function gkHudPlayer() {
  const classId = state.player?.selectedCharacterId || state.node03.snapshot?.characterId || null;
  const characters = (state.gameProject || state.gameWorld?.gameProject || null)?.catalogs?.playableCharacters || {};
  const character = classId ? characters[classId] : null;
  return {
    displayName: state.player?.displayName || "",
    className: character?.classChoice ? character.displayName : "",
    modelAssetId: state.gameWorld?.player?.modelAssetId || null
  };
}

function ensureGkHud() {
  if (gkHud) return gkHud;
  gkHud = createGkHud({
    // Niet in #hud: de wereld-runtime maakt #hud leeg zodra de wereld geladen is.
    mount: hud.parentElement || document.body,
    mapPresentation: function () {
      return state.gameWorld?.minimap?.game?.presentation || null;
    },
    data: function () {
      const network = mmoNetworkSettings();
      return {
        s03: state.node03.snapshot,
        s04: state.node04.snapshot,
        s05: state.node05.snapshot,
        dialogue: state.node04.dialogue,
        notice: currentGameHudDialogueNotice(),
        defeated: isNode03Defeated(),
        busy: { n03: state.node03.actionInFlight === true, n04: state.node04.actionInFlight === true, n05: state.node05.actionInFlight === true },
        modules: gkHudModules(),
        player: gkHudPlayer(),
        isAdmin: state.node03.snapshot?.viewer?.isAdmin === true,
        // Camera-keuze: mag de speler zelf kiezen tussen van boven en achter je (kaart Project)?
        cameraChoice: gameCameraState()?.playerChoice === true,
        audioDefaults: state.gameWorld?.audio || null,
        autoAttack: state.node03.autoAttack.targetId || null,
        // MMO (3-11): je groep en openstaande uitnodigingen.
        party: state.party.view,
        partyInvites: state.party.invites,
        selfId: state.player?.id || null,
        chatBlocks: state.chat.blocks,
        chatMutes: state.chat.mutes,
        friends: state.chat.friends,
        lore: state.gameWorld?.lore || {},
        loreReads: state.chat.loreReads,
        // Werkbank Fase 10: dag of nacht (en hoe lang nog).
        dayNight: state.dayNight || null,
        healthDefaults: {
          ping: network.showHealthPing,
          tps: network.showHealthTps,
          mspt: network.showHealthMspt,
          cpu: network.showHealthCpu,
          gpu: network.showHealthGpu,
          packetLoss: network.showHealthPacketLoss
        }
      };
    },
    live: function () {
      const player = state.runtime && typeof state.runtime.getPlayerState === "function" ? state.runtime.getPlayerState() : null;
      const basis = state.runtime && typeof state.runtime.getCameraGroundBasis === "function" ? state.runtime.getCameraGroundBasis() : null;
      const position = player && Number.isFinite(Number(player.x)) ? { x: Number(player.x), z: Number(player.z) } : (state.position ? { x: num(state.position.x, 0), z: num(state.position.z, 0) } : null);
      return {
        position: position,
        facingDeg: num(player?.rotationY, 0),
        forward: basis?.forward || { x: 0, z: -1 },
        targets: gkHudTargets(),
        remotes: gkHudRemotes(),
        world: state.gameWorld,
        region: worldSpatial.label || "",
        selectedTargetId: state.node03.selectedTargetId || ""
      };
    },
    assetUrl: gkHudAssetUrl,
    playerPortrait: function () { return gkPlayerPortrait; },
    matePortrait: gkMatePortrait,
    // U2b (Kevin 2-12): character maken. Voorbeeld = lichaam + look (zonder uitrusting), van een kant (graden).
    lookPreview: function (modelAssetId, look, angle, classId, gearIds, bare) {
      // Kevin 2-12: in het maakvenster (bare) alle kleding uit.
      // Klasse zonder eigen lichamen: het spelermodel van de kaart Wereld.
      const base = state.gameWorld?.player?.defaultModelAssetId !== undefined ? state.gameWorld.player.defaultModelAssetId : state.gameWorld?.player?.modelAssetId;
      const model = modelAssetId || base || null;
      if (!model || typeof state.runtime?.lookPortrait !== "function") return null;
      // Kevin 2-12: met wat hij aan heeft (niet kaal).
      const rows = characterGearRows(classId || null, model, bare === true ? [] : gearIds, look);
      return state.runtime.lookPortrait(model, rows, JSON.stringify(rows), Number(angle) || 0);
    },
    // U3b: blokken (telefoon-knop vasthouden), rollen en de stand voor de knoppen.
    setBlock: function (on) { setBlocking(on === true); },
    roll: function () { startRoll(); },
    moveState: function () {
      const now = performance.now();
      return { blocking: playerMoveState.blocking, stunned: stunActive(now), rollWaitMs: Math.max(0, playerMoveState.rollReadyAt - now) };
    },
    npcFaceUrl: function (targetRef) {
      const npcId = String(targetRef || "").replace(/^target\.npc\./, "");
      const entity = (state.gameWorld?.entities || []).find(function (candidate) { return candidate && candidate.id === "npc_entity." + npcId; });
      // Kevin 16-12: met zijn hele uiterlijk en kleding (M4); tot dat getekend is de thumbnail van het model.
      const worn = entity?.wear && typeof state.runtime?.wearPortrait === "function" ? state.runtime.wearPortrait(entity.modelAssetId, entity.wear) : null;
      return worn || gkHudAssetUrl(entity?.modelAssetId, true);
    },
    vendor: function (vendorId) {
      return vendorId ? node05Vendors().find(function (vendor) { return vendor.vendorId === vendorId; }) || null : null;
    },
    station: function (stationId) {
      return stationId ? node05CraftingStations().find(function (station) { return station.stationId === stationId; }) || null : null;
    },
    // Fase 8 herstel: de markt bij een NPC (spelers verkopen hier aan elkaar).
    market: function (marketId) {
      return marketId ? node05MarketAccesses().find(function (market) { return market.marketAccessId === marketId; }) || null : null;
    },
    run03: function (action, targetId, extra) { return runNode03Action(action, targetId, extra || {}); },
    // Fase 5: vak 2 en 3.
    useSkill: function (slot, targetId, kind, info) { return useSkillSlot(slot, targetId, kind, info || {}); },
    // Kevin 10-11: vak 1 zonder vijand in de buurt = alleen de uithaal.
    whiff: function (style) { return playWhiff(style); },
    // Portals (8-11): de server kijkt of je dichtbij bent (vrijspelen) en of je mag reizen.
    portalUnlock: function (portalId) { return runNode03Action("portal_unlock", portalId, { skipMoveToTarget: true }); },
    portalTravel: function (portalId) { return runNode03Action("portal_travel", portalId, { skipMoveToTarget: true }); },
    portalTravelMate: function (playerId) { return runNode03Action("portal_travel_mate", playerId, { skipMoveToTarget: true }); },
    run04: function (action, targetId, extra) { return runNode04Action(action, targetId, extra || {}); },
    run05: function (action, payload) { return runNode05Action(action, payload || {}); },
    // MMO (3-11): groep.
    partyAction: function (action, payload) { return runPartyAction(action, payload || {}); },
    partyRules: partyRules,
    chatRules: chatRules,
    chatSend: function (payload) { return sendChatSocket("chat:send", payload || {}); },
    chatBlock: function (playerId, on) { return sendChatSocket("chat:block", { playerId: String(playerId || ""), on: on !== false }); },
    // Werkbank Fase 10: dempen, melden bij de maker en de vriendenlijst.
    chatMute: function (playerId, on) { return sendChatSocket("chat:mute", { playerId: String(playerId || ""), on: on !== false }); },
    chatReport: function (playerId, reason) { return sendChatSocket("chat:report", { playerId: String(playerId || ""), reason: String(reason || "other") }); },
    friendAdd: function (who) { return sendChatSocket("friend:add", who && who.playerId ? { playerId: String(who.playerId) } : { name: String(who?.name || "").trim() }); },
    friendAccept: function (playerId) { return sendChatSocket("friend:accept", { playerId: String(playerId || "") }); },
    friendRemove: function (playerId) { return sendChatSocket("friend:remove", { playerId: String(playerId || "") }); },
    loreBook: loadLoreReads,
    playerPosition: partyPlayerPosition,
    activate: activateRuntimeTargetDirect,
    // Zowel klikken, E als aankomen na het lopen begint in HUD.talkTo.
    beginNpcTalk: function (target) {
      // De HUD opent het gesprek zodra de NPC binnen bereik is, soms vóór het route-eindpunt.
      // Geef de nog ingedrukte looptoetsen dan meteen terug aan de speler.
      if (target?.inRange !== false && isWalkingToTarget(target)) {
        clearMovementInput("click-target-arrived", { finalPointerTarget: localStopPointForServer() });
        if (hasKeyboardMovementInput()) sendInputState({ force: true });
      }
      const entityId = [target?.entityRef, target?.linkedEntityId, target?.linkedEntity?.entityId, target?.visualEntityId]
        .find(function (id) { return String(id || "").startsWith("npc_entity."); });
      const npcId = target?.npcId || (entityId ? String(entityId).slice("npc_entity.".length) : "");
      if (npcId && actorPresentation.walkerPose(npcId)) startWalkerTalk(npcId);
    },
    walkTo: function (x, z, target) { return startClickToMoveTarget(num(x, 0), num(z, 0), "hud-talk", { arrivalRadius: targetArrivalRadius(target) }); },
    walkToMap: function (x, z) { return startClickToMoveTarget(num(x, 0), num(z, 0), "hud-minimap"); },
    isWalkingTo: isWalkingToTarget,
    textureUrl: function (assetId) { return gkHudAsset(assetId)?.sourcePath || null; },
    closeDialogue: function () {
      state.node04.dialogue = null;
      renderNode04Hud();
    },
    dismissNotice: function () {
      clearGameHudDialogueNotice();
      renderNode04Hud();
    },
    fetchJson: function (url) { return gkHudJson(url); },
    postJson: function (url, body) { return gkHudJson(url, body || {}); },
    onSwitched: function () {
      if (stage.on) finishStage();
      else window.location.reload();
    },
    // U2b-2: kiesscherm (character tonen; uitloggen naar de characters).
    stageShow: stageShow,
    toStage: function () {
      markInWorld(false);
      window.location.href = "/game/?kies=1";
    },
    logout: async function () {
      markInWorld(false);
      try { await gameFetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }); } catch {}
      window.location.href = "/login/?next=%2Fgame%2F";
    },
    setViewInset: function (right, bottom) {
      if (state.runtime && typeof state.runtime.setViewInset === "function") state.runtime.setViewInset(right, bottom);
    },
    setCameraMode: function (value) {
      cameraInput.preference = value === "third-person" || value === "top-down" ? value : null;
      cameraInput.checkedAt = 0;
      if (state.runtime && typeof state.runtime.setGameCameraMode === "function") state.runtime.setGameCameraMode(cameraInput.preference);
      if (state.minimapHud.elements) state.minimapHud.dirty = true;
    },
    setPixels: function (value) {
      gkHudPixels = Number(value) || 1;
      if (state.runtime && typeof state.runtime.setPlayerPixelRatio === "function") state.runtime.setPlayerPixelRatio(gkHudPixels);
    },
    setLampLimit: function (value) {
      gkHudLamps = Math.max(0, Math.round(Number(value) || 0));
      if (state.runtime && typeof state.runtime.setLampLimit === "function") state.runtime.setLampLimit(gkHudLamps);
    },
    setFootIk: function (value) {
      gkHudFeet = Math.max(0, Math.min(30, Math.round(Number(value) || 0)));
      if (state.runtime && typeof state.runtime.setFootIkRange === "function") state.runtime.setFootIkRange(gkHudFeet);
    },
    setGearMerge: function (on) {
      gkHudMerge = on !== false;
      if (state.runtime && typeof state.runtime.setGearMerge === "function") state.runtime.setGearMerge(gkHudMerge);
    },
    setBlobShadows: function (on) {
      gkHudBlobs = on !== false;
      if (state.runtime && typeof state.runtime.setBlobShadows === "function") state.runtime.setBlobShadows(gkHudBlobs);
    },
    setTreeRange: function (value) {
      gkHudTrees = Math.max(0, Math.min(500, Math.round(Number(value) || 0)));
      if (state.runtime && typeof state.runtime.setTreeRange === "function") state.runtime.setTreeRange(gkHudTrees);
    },
    setDownloadRange: function (value) {
      gkHudDownload = Math.max(0, Math.min(500, Math.round(Number(value) || 0)));
      if (state.runtime && typeof state.runtime.setDownloadRange === "function") state.runtime.setDownloadRange(gkHudDownload);
    },
    setFullPlayers: function (value) {
      gkHudFull = Math.max(0, Math.min(30, Math.round(Number(value) || 0)));
      if (state.runtime && typeof state.runtime.setFullPlayers === "function") state.runtime.setFullPlayers(gkHudFull);
    },
    setViewRange: function (value) {
      gkHudView = Math.max(0, Math.min(500, Math.round(Number(value) || 0)));
      if (state.runtime && typeof state.runtime.setViewRange === "function") state.runtime.setViewRange(gkHudView);
    },
    setShadowRange: function (value) {
      gkHudShadow = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
      if (state.runtime && typeof state.runtime.setShadowRange === "function") state.runtime.setShadowRange(gkHudShadow);
    },
    setGearRange: function (value) {
      gkHudGearRange = Math.max(0, Math.min(200, Math.round(Number(value) || 0)));
      if (state.runtime && typeof state.runtime.setGearRange === "function") state.runtime.setGearRange(gkHudGearRange);
    },
    setRealLamps: function (value) {
      gkHudRealLamps = Math.max(0, Math.min(4, Math.round(Number(value) || 0)));
      if (state.runtime && typeof state.runtime.setRealLampCount === "function") state.runtime.setRealLampCount(gkHudRealLamps);
    },
    // volumes: { musicVolumePct, soundVolumePct, ambientVolumePct, uiVolumePct } (0-100).
    setAudioVolumes: function (volumes) {
      for (const [key] of Object.values(AUDIO_VOLUME_KEYS)) worldSpatial[key] = Math.max(0, Math.min(100, Number(volumes?.[key]) || 0));
      if (worldSpatial.music) worldSpatial.music.setVolume(audioVolume("music"));
      if (worldSoundsPlayer) worldSoundsPlayer.setVolume(audioVolume("ambient"));
      if (gameSfxPlayer) { gameSfxPlayer.setVolume(audioVolume("effects")); gameSfxPlayer.setVolume(audioVolume("ui"), "ui"); }
    },
    uiSound: playUiSound,
    momentSound: playMomentSound,
    setMusic: function (on) {
      worldSpatial.musicMuted = on === false;
      if (worldSpatial.music && typeof worldSpatial.music.setMuted === "function") worldSpatial.music.setMuted(worldSpatial.musicMuted);
      worldSounds().setMuted(worldSpatial.musicMuted);
      if (gameSfxPlayer) gameSfxPlayer.setMuted(worldSpatial.musicMuted);
    },
    setDebug: function (on, slot, detail = false) {
      if (gkHudDebug.on === on && gkHudDebug.slot === slot && gkHudDebug.detail === detail) return;
      gkHudDebug.on = on === true;
      gkHudDebug.detail = detail === true;
      gkHudDebug.slot = slot || null;
      if (state.runtime && typeof state.runtime.setPerformanceHud === "function") state.runtime.setPerformanceHud(gkHudDebug.on ? gkHudDebug.slot : null, gkHudDebug.detail);
      refreshMmoDebugHud();
    },
    // Schermplekken voor de 2D-naamlabels boven NPC's, vijanden en items.
    labelAnchors: function () {
      return state.runtime && typeof state.runtime.getRuntimeTargetLabelAnchors === "function" ? state.runtime.getRuntimeTargetLabelAnchors() : [];
    }
  });
  updateConnectionLight();
  if (!connectionLightTimer) connectionLightTimer = window.setInterval(updateConnectionLight, 500);
  return gkHud;
}

// Compacte serverstatus linksonder: groen = de server bevestigt je plek, oranje = wachten op de server of de server
// ziet je ergens anders (dan word je straks teruggezet), rood = meer dan 6 s geen antwoord of geen verbinding.
let connectionLightTimer = 0;
const netTraffic = { outCount: 0, outBytes: 0, inCount: 0, inBytes: 0, since: performance.now(), text: "" };

// Elke 2 s: berichten per seconde heen (uit) en terug (in), plus kilobytes per seconde.
function netTrafficText(nowPerf) {
  const elapsed = nowPerf - netTraffic.since;
  if (elapsed >= 2000) {
    const perSecond = function (value) { return value * 1000 / elapsed; };
    netTraffic.text = "verkeer uit " + Math.round(perSecond(netTraffic.outCount)) + "/s (" + (perSecond(netTraffic.outBytes) / 1024).toFixed(1) + " KB/s)"
      + ", in " + Math.round(perSecond(netTraffic.inCount)) + "/s (" + (perSecond(netTraffic.inBytes) / 1024).toFixed(1) + " KB/s)";
    netTraffic.outCount = 0;
    netTraffic.outBytes = 0;
    netTraffic.inCount = 0;
    netTraffic.inBytes = 0;
    netTraffic.since = nowPerf;
  }
  return netTraffic.text;
}

function updateConnectionLight() {
  if (!gkHud || typeof gkHud.setConnection !== "function") return;
  const socketKind = state.wsStateVisible;
  if (socketKind !== "connected") {
    gkHud.setConnection(socketKind === "disconnected" ? "disconnected" : "standby", socketKind || "", null, null);
    return;
  }
  const nowPerf = performance.now();
  const age = state.net.lastMessageAt ? nowPerf - state.net.lastMessageAt : Infinity;
  const ping = Number(state.netPing?.lastRttMs);
  const deadzone = Math.max(0.2, num(mmoNetworkSettings().ownPredictionDeadzone, 0.35));
  const moving = hasMovementInput();
  const pending = Array.isArray(state.net.pendingInputs) ? state.net.pendingInputs : [];
  const oldestPending = pending.length ? Math.min.apply(null, pending.map(function (entry) { return num(entry.sentAt, Date.now()); })) : 0;
  const waitMs = oldestPending ? Date.now() - oldestPending : 0;
  const ackError = num(state.net.lastAckError, 0);
  const own = state.predictedPosition || state.position;
  const server = state.authoritativePosition;
  const restError = !moving && own && server ? Math.hypot(num(own.x, 0) - num(server.x, 0), num(own.z, 0) - num(server.z, 0)) : 0;
  const parts = [];
  if (Number.isFinite(ping)) parts.push("ping " + Math.round(ping) + " ms");
  let kind = "connected";
  if (age > 6000) {
    kind = "disconnected";
    parts.push("al " + (age / 1000).toFixed(1) + " s geen antwoord");
  } else if (waitMs > Math.max(600, (Number.isFinite(ping) ? ping : 200) * 3) && (moving || restError > deadzone)) {
    kind = "standby";
    parts.push("wacht " + (waitMs / 1000).toFixed(1) + " s op de server");
  } else if (moving && ackError > deadzone) {
    kind = "standby";
    parts.push("server ziet je " + ackError.toFixed(2) + " m ergens anders");
  } else if (!moving && restError > deadzone) {
    kind = "standby";
    parts.push("server staat " + restError.toFixed(2) + " m verderop: je wordt teruggezet");
  } else if (moving && num(state.net.lastAckBehind, 0) > deadzone) {
    parts.push("server loopt " + num(state.net.lastAckBehind, 0).toFixed(1) + " m achter op je route en haalt in");
  } else {
    parts.push("server bevestigt je plek");
  }
  const trafficText = netTrafficText(nowPerf);
  if (trafficText) parts.push(trafficText);
  const healthFresh = state.net.lastServerHealthAt > 0 && nowPerf - state.net.lastServerHealthAt < 6000;
  // GPU komt van dit apparaat zelf (niet van de server), dus altijd vers.
  const gpuLoad = state.runtime && typeof state.runtime.getGpuLoad === "function" ? state.runtime.getGpuLoad() : null;
  gkHud.setConnection(kind, parts.join(", "), Number.isFinite(ping) ? ping : null, {
    tps: healthFresh ? state.net.serverTps : null,
    targetTps: healthFresh ? state.net.serverTargetTps : null,
    mspt: healthFresh ? state.net.serverMspt : null,
    tickBudgetMs: healthFresh ? state.net.serverTickBudgetMs : null,
    cpuPercent: healthFresh ? state.net.serverCpuPercent : null,
    gpuPercent: gpuLoad ? gpuLoad.percent : null,
    gpuMs: gpuLoad ? gpuLoad.gpuMs : null,
    deviceCpuPercent: gpuLoad ? gpuLoad.cpuPercent : null,
    deviceCpuMs: gpuLoad ? gpuLoad.cpuMs : null,
    deviceCpuSplit: gpuLoad ? gpuLoad.cpuSplit : "",
    deviceCpuTop: gpuLoad ? gpuLoad.cpuTop : null,
    tickStatus: healthFresh ? state.net.serverTickStatus : null,
    packetLossPercent: pingProbeLossPercent()
  });
}

// U2b-2 (Kevin 2-12): kiesscherm in de wereld (zoals ESO). Een nieuw account, of wie uitlogt naar de characters, staat op
// de 🎬-plek uit de editor (anders de startplek). De camera draait 360° om het character; onderin laadt de wereld 0-100 %.
// Hier loopt nog niets: geen toetsen, geen verbinding, geen profiel. Spelen = gewoon verder in dezelfde pagina.
const stage = { on: false, choosing: false, data: null, model: undefined, lookKey: null, camSet: false, unbind: null, timer: 0 };

// Kevin 2-12: browser dicht of een nieuw tabblad = eerst het kiesscherm (en alles opnieuw ophalen). F5 in hetzelfde
// tabblad houdt je in de wereld: sessionStorage blijft per tabblad bestaan tot het dichtgaat.
const IN_WORLD_KEY = "gk.inWorld";
function inWorldThisTab() {
  try { return window.sessionStorage.getItem(IN_WORLD_KEY) === "1"; } catch { return false; }
}
function markInWorld(on) {
  try {
    if (on) window.sessionStorage.setItem(IN_WORLD_KEY, "1");
    else window.sessionStorage.removeItem(IN_WORLD_KEY);
  } catch {}
}

function wantsStage() {
  return new URLSearchParams(window.location.search).has("kies") || !inWorldThisTab();
}

async function runStage(classes) {
  const response = await gameFetch("/api/game/stage", { headers: { Accept: "application/json" } });
  if (response.status === 401) {
    window.location.href = "/login/?next=%2Fgame%2F";
    return true;
  }
  const data = response.ok ? await response.json() : null;
  if (!data?.ok || !data.gameWorld) return false;
  stage.on = true;
  stage.data = data;
  state.csrfToken = data.csrfToken || state.csrfToken;
  state.user = data.user || state.user;
  if (new URLSearchParams(window.location.search).has("kies")) window.history.replaceState(null, "", window.location.pathname);
  hideOverlay();
  const runtime = ensureRuntime(data.gameWorld);
  // Kevin 2-12 (4G): eerst het character en de omgeving waar hij staat; daarna de rest van de wereld, dichtbij eerst.
  const shown = classes.find(function (entry) { return entry?.character?.active; }) || classes.find(function (entry) { return entry?.character; }) || classes[0] || null;
  stageShow({ classId: shown?.classId || null, model: shown?.character?.modelAssetId || (shown?.models || [])[0] || null, look: shown?.character?.look || null, gearIds: shown?.gearIds || [] });
  const at = data.stage || {};
  const progress = typeof runtime.preloadWorldModels === "function" ? runtime.preloadWorldModels(state.gameWorld || data.gameWorld, { x: num(at.x, 0), z: num(at.z, 0) }) : null;
  const tick = function () {
    const now = progress ? progress() : { done: 1, total: 1 };
    setStageBar(now.done, now.total);
    if (now.done >= now.total) { window.clearInterval(stage.timer); stage.timer = 0; }
  };
  tick();
  if (progress) stage.timer = window.setInterval(tick, 200);
  stage.unbind = bindStageControls();
  ensureGkHud().setStage(true);
  return true;
}

// Het character op het kiesscherm: ander lichaam = de wereld opnieuw opbouwen (modellen staan al klaar), ander uiterlijk = alleen omkleden.
function stageShow(spec) {
  if (!stage.on || !stage.data) return;
  const runtime = state.runtime;
  if (!runtime) return;
  const model = spec?.model || null;
  const at = stage.data.stage || {};
  if (model !== stage.model) {
    stage.model = model;
    state.gameWorld = withOwnCharacterModel(stage.data.gameWorld, { modelAssetId: model, selectedCharacterId: spec?.classId || null });
    runtime.setWorld(state.gameWorld, { playerState: { x: at.x, y: at.y, z: at.z, rotationY: at.rotationY, animationState: "idle" } });
    state.runtimeWorldKey = "";
    stage.lookKey = null;
    updateDayNight();
    if (!stage.camSet && typeof runtime.setStageCamera === "function") {
      // Recht van voren, iets schuin en van boven.
      runtime.setStageCamera({ yaw: num(at.rotationY, 0) + 20, pitch: 8, distance: at.camDistance, height: at.camHeight });
      stage.camSet = true;
    }
  }
  // Kevin 2-12: met wat hij aan heeft (nieuw character: de start-uitrusting), wapen inbegrepen. Maakvenster (bare): alles uit.
  const gearIds = spec?.bare !== true && Array.isArray(spec?.gearIds) ? spec.gearIds : [];
  // M2: ander lijf (Man/Vrouw) = andere versie van de kleding, dus het model telt ook mee.
  const key = (model || "") + "|" + lookKey(spec?.look || null) + "|" + gearIds.join(",");
  if (key !== stage.lookKey) {
    stage.lookKey = key;
    runtime.setPlayerGear(characterGearRows(spec?.classId || null, model || state.gameWorld?.player?.modelAssetId || null, gearIds, spec?.look || null));
  }
}

// Uiterlijk + uitrusting van een character (kiesscherm en voorbeeld in het maakvenster), zoals syncRemoteGear.
function characterGearRows(classId, model, gearIds, look) {
  const project = state.gameProject || state.gameWorld?.gameProject || null;
  const lookPoints = (classId && model && project?.catalogs?.playableCharacters?.[classId]?.attachPoints?.[model]) || null;
  const ids = Array.isArray(gearIds) ? gearIds.filter(Boolean) : [];
  return withLookGear(lookGear(look || null), ids.length ? gearFromItems(ids, project?.catalogs?.items || {}, lookPoints, model || null) : []);
}

// Slepen = om het character draaien, wiel of knijpen = zoomen. De gewone bediening is nog niet aan.
function bindStageControls() {
  const pointers = new Map();
  let pinch = 0;
  const down = function (event) {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try { canvas.setPointerCapture(event.pointerId); } catch {}
  };
  const move = function (event) {
    const last = pointers.get(event.pointerId);
    if (!last || !state.runtime) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2) {
      const [a, b] = Array.from(pointers.values());
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && distance > 0) state.runtime.zoomGameCamera(pinch / distance);
      pinch = distance;
      return;
    }
    state.runtime.orbitGameCamera(event.clientX - last.x, event.clientY - last.y, event.pointerType === "touch" ? "touch" : "mouse");
  };
  const up = function (event) {
    pointers.delete(event.pointerId);
    pinch = 0;
  };
  const wheel = function (event) {
    event.preventDefault();
    if (state.runtime) state.runtime.zoomGameCamera(event.deltaY > 0 ? 1.1 : 1 / 1.1);
  };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", wheel, { passive: false });
  return function () {
    canvas.removeEventListener("pointerdown", down);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerup", up);
    canvas.removeEventListener("pointercancel", up);
    canvas.removeEventListener("wheel", wheel);
  };
}

function setStageBar(done, total) {
  let bar = document.getElementById("gkStageBar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "gkStageBar";
    bar.innerHTML = '<div class="gkStageTrack"><i></i></div><span></span>';
    document.body.appendChild(bar);
  }
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100;
  bar.querySelector("i").style.width = pct + "%";
  bar.querySelector("span").textContent = pct >= 100 ? "Wereld geladen: 100 %" : "Wereld laden... " + pct + " %";
  bar.classList.toggle("gkDone", pct >= 100);
}

// Kevin 9-12: laadbalkje in de game. Modellen komen pas binnen als je in de buurt komt; duurt dat langer dan even
// (niet uit de browser-cache), dan staat onderin hoeveel procent binnen is. Klaar = 100 % en het balkje vervaagt.
let loadBarTimer = 0;
let loadBarLast = null;
function watchDownloads() {
  if (!loadBarTimer) loadBarTimer = window.setInterval(tickLoadBar, 250);
}
function tickLoadBar() {
  const runtime = state.runtime;
  const now = !stage.on && typeof runtime?.getDownloadProgress === "function" ? runtime.getDownloadProgress() : null;
  let bar = document.getElementById("gkLoadBar");
  if (now && now.busy > 0 && performance.now() - now.startedAt > 300) {
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "gkLoadBar";
      bar.innerHTML = '<div class="gkStageTrack"><i></i></div><span></span>';
      document.body.appendChild(bar);
    }
    bar.classList.remove("gkDone");
    bar.querySelector("i").style.width = now.pct + "%";
    const mb = function (bytes) { return (bytes / 1048576).toFixed(1).replace(".", ","); };
    // Kevin 21-12: "Downloaden" alleen als er echt iets over de lijn komt; anders "Laden" (uit de browsercache of
    // binnen en nog aan het opbouwen). Erachter hoeveel uit de cache kwam en hoeveel MB echt gedownload is.
    const downloading = now.receiving > 0;
    const extra = [];
    if (now.cached > 0) extra.push(now.cached + " uit cache");
    if (now.netBytes > 0) extra.push(mb(now.netBytes) + " MB gedownload");
    bar.querySelector("span").textContent = (downloading ? "Downloaden... " : "Laden... ") + now.pct + " %"
      + (now.files > 1 ? " (" + now.done + " van " + now.files + ")" : "") + (extra.length ? " · " + extra.join(", ") : "");
    loadBarLast = now;
  } else if (bar && !bar.classList.contains("gkDone")) {
    bar.querySelector("i").style.width = "100%";
    const last = loadBarLast || {};
    const mb = function (bytes) { return (bytes / 1048576).toFixed(1).replace(".", ","); };
    bar.querySelector("span").textContent = "Klaar: 100 %" + (last.cached > 0 || last.netBytes > 0
      ? " · " + [last.cached > 0 ? last.cached + " uit cache" : "", last.netBytes > 0 ? mb(last.netBytes) + " MB gedownload" : ""].filter(Boolean).join(", ") : "");
    bar.classList.add("gkDone");
  }
}

// Spelen gekozen: kiesscherm uit en gewoon verder (de modellen blijven in het geheugen, dus de wereld staat er snel).
async function finishStage() {
  stage.on = false;
  if (stage.unbind) stage.unbind();
  stage.unbind = null;
  window.clearInterval(stage.timer);
  document.getElementById("gkStageBar")?.remove();
  if (state.runtime && typeof state.runtime.setStageCamera === "function") state.runtime.setStageCamera(null);
  if (gkHud) gkHud.setStage(false);
  state.runtimeWorldKey = "";
  markInWorld(true);
  bindGameInput();
  const loaded = await loadSessionState({ forceWorld: true, showLoading: true });
  if (loaded) startRemoteFrameLoop();
}

let gameInputBound = false;
function bindGameInput() {
  if (gameInputBound) return;
  gameInputBound = true;
  stepMovement(performance.now());
  startMovementFrameLoop();
  bindKeyboardControls();
  bindPointerControls();
  window.addEventListener("blur", function () { handleInputCancel("window-blur"); });
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("focus", handleWindowFocus);
  window.addEventListener("pageshow", handlePageShow);
  window.addEventListener("beforeunload", function () { clearMovementInput("beforeunload"); });
  window.addEventListener("pagehide", function () { clearMovementInput("pagehide"); });
}

async function start() {
  try {
    // Basisvolumes laden voordat de eerste muziek of het eerste geluid kan starten.
    const audioResponse = await gameFetch("/api/game/version", { headers: { Accept: "application/json" } });
    if (!audioResponse.ok) throw new Error("Basisvolumes laden mislukt; ververs de game.");
    applyAssetAudioVolumes((await audioResponse.json()).audioVolumes);
    // Een nieuw of volledig gereset account kiest eerst een character. Deze read-only controle
    // draait vóór /api/game/player, omdat die route anders alvast een leeg profiel zou aanmaken.
    const charactersResponse = await gameFetch("/api/game/characters", { headers: { Accept: "application/json" } });
    if (charactersResponse.status === 401) {
      window.location.href = "/login/?next=%2Fgame%2F";
      return;
    }
    const characters = charactersResponse.ok ? await charactersResponse.json() : null;
    const classes = Array.isArray(characters?.classes) ? characters.classes : [];
    const mustChooseCharacter = classes.length > 0 && !classes.some((entry) => entry?.character);
    // U2b-2: eerst het kiesscherm in de wereld (nieuw account, of uitgelogd naar de characters).
    const staged = (mustChooseCharacter || wantsStage()) && classes.length > 0 ? await runStage(classes).catch(function () { return false; }) : false;
    if (staged) {
      // Het kiesscherm loopt; Spelen gaat verder via finishStage().
    } else if (mustChooseCharacter) {
      // Geen wereld voor het kiesscherm: alleen het Characters-venster. Haal alleen het CSRF-token op;
      // /api/auth/me maakt geen spelerprofiel aan en doorbreekt de verplichte keuze dus niet.
      stage.choosing = true;
      bindGameInput();
      const authResponse = await gameFetch("/api/auth/me", { headers: { Accept: "application/json" } });
      const auth = authResponse.ok ? await authResponse.json() : null;
      state.csrfToken = auth?.csrfToken || "";
      hideOverlay();
      ensureGkHud().openCharacters();
    } else {
      markInWorld(true);
      bindGameInput();
      const loaded = await loadSessionState({ forceWorld: true, showLoading: true });
      if (loaded) startRemoteFrameLoop();
    }
  } catch (error) {
    clearMmoReadyTimeout();
    state.debug.lastError = String(error?.message || error || "Kon de game state niet laden.");
    showOverlay("MMO verbinden mislukt: " + (getMmoReadinessBlocker() || "waiting_for_http_snapshot"));
    updateHud();
  }
  state.sync.startupComplete = true;
  window.setInterval(pollVersion, 2500);
  // Werkbank Fase 10: dag en nacht, 1x per seconde (het licht verandert alleen in de schemer echt).
  updateDayNight();
  window.setInterval(updateDayNight, 100);
  await loadCanonicalClientBuild();
  window.setInterval(checkCanonicalBuild, 30000);
}

start();
