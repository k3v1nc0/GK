// F2-E2-T01: versiebeheerd WebSocket-protocol gk-mmo-v1 (gedeeld door browser en server).
//
// Verbinden:
// 1. POST /api/game/join-ticket (cookie + exacte Origin + CSRF) -> { ticket } (eenmalig, 5 s geldig).
// 2. new WebSocket("/ws/game", "gk-mmo-v1") (same-origin; de server controleert Origin en cookie).
// 3. Eerste bericht binnen 5 s: { type: "auth", v: 1, ticket }.
// 4. Daarna dezelfde berichten als de legacyroute /api/game/live (die blijft tot F6 bestaan).

export const PROTOCOL_NAME = "gk-mmo-v1";
export const PROTOCOL_VERSION = 1;
export const WS_PATH = "/ws/game";
export const JOIN_TICKET_PATH = "/api/game/join-ticket";
export const JOIN_TICKET_TTL_MS = 5000;
export const AUTH_TIMEOUT_MS = 5000;
export const MAX_MESSAGE_BYTES = 64 * 1024;

// Gedocumenteerde sluitcodes.
export const CLOSE_CODES = Object.freeze({
  MESSAGE_TOO_BIG: 1009, // door de ws-bibliotheek bij > 64 KiB
  BAD_MESSAGE: 4400,
  UNAUTHORIZED: 4401,
  FORBIDDEN_ORIGIN: 4403,
  UNSUPPORTED_VERSION: 4406,
  RATE_LIMIT: 4408,
  AUTH_TIMEOUT: 4410,
  LEASE_FENCED: 4409
});

export const CLIENT_MESSAGE_TYPES = Object.freeze([
  "auth",
  "ping",
  "pong",
  "player:request_state",
  "player:move_intent",
  "player:position_intent",
  "player:input_state",
  // MMO stap 2 (3-11): chat en blokkeren.
  "chat:send",
  "chat:block",
  // Werkbank Fase 10: dempen, melden en de vriendenlijst (zonder deze sloot de server de verbinding).
  "chat:mute",
  "chat:report",
  "friend:add",
  "friend:accept",
  "friend:remove",
  // Kevin 16-11: "ik praat met deze NPC" (een NPC die loopt blijft dan staan, alleen zolang je praat).
  "npc:talk",
  // U3b (Kevin 1-12): blokken (aan/uit) en rollen (richting). Zonder deze regels sloot de server de verbinding.
  "player:block",
  "player:roll"
]);

const CLIENT_TYPE_SET = new Set(CLIENT_MESSAGE_TYPES);
const encoder = new TextEncoder();

function utf8Length(text) {
  return encoder.encode(text).length;
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function optionalNumber(value) {
  return value === undefined || value === null || isFiniteNumber(value);
}

function optionalPoint(value) {
  if (value === undefined || value === null) return true;
  return typeof value === "object" && isFiniteNumber(value.x) && isFiniteNumber(value.z);
}

// Schemacontrole van een clientbericht. Geeft { ok: true, message } of { ok: false, code, reason }.
export function validateClientMessage(raw) {
  const text = typeof raw === "string" ? raw : (raw && typeof raw.toString === "function" ? raw.toString("utf8") : "");
  if (utf8Length(text) > MAX_MESSAGE_BYTES) {
    return { ok: false, code: CLOSE_CODES.MESSAGE_TOO_BIG, reason: "message_too_big" };
  }
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_json" };
  }
  if (!message || typeof message !== "object" || Array.isArray(message) || typeof message.type !== "string") {
    return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "missing_type" };
  }
  if (!CLIENT_TYPE_SET.has(message.type)) {
    return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "unknown_type" };
  }
  if (message.type === "auth") {
    if (message.v !== PROTOCOL_VERSION) return { ok: false, code: CLOSE_CODES.UNSUPPORTED_VERSION, reason: "unsupported_version" };
    if (typeof message.ticket !== "string" || message.ticket.length < 16 || message.ticket.length > 256) {
      return { ok: false, code: CLOSE_CODES.UNAUTHORIZED, reason: "invalid_ticket" };
    }
  }
  if (message.type === "player:input_state" || message.type === "player:move_intent") {
    const input = message.payload?.input || message.payload || {};
    if (!optionalNumber(input.moveX) || !optionalNumber(input.moveZ) || !optionalPoint(input.pointerTarget)) {
      return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_input" };
    }
  }
  if (message.type === "chat:send") {
    const chat = message.payload || {};
    if (typeof chat.text !== "string" || chat.text.length > 2000 || (chat.channel !== undefined && typeof chat.channel !== "string")
      || (chat.toName !== undefined && chat.toName !== null && typeof chat.toName !== "string") || (chat.toId !== undefined && chat.toId !== null && typeof chat.toId !== "string")) {
      return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_chat" };
    }
  }
  if ((message.type === "chat:block" || message.type === "chat:mute" || message.type === "chat:report") && (typeof message.payload?.playerId !== "string" || message.payload.playerId.length > 128)) {
    return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_chat" };
  }
  if (message.type === "chat:report" && message.payload.reason !== undefined && (typeof message.payload.reason !== "string" || message.payload.reason.length > 40)) {
    return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_chat" };
  }
  if (message.type.startsWith("friend:")) {
    const friend = message.payload || {};
    const okId = friend.playerId === undefined || (typeof friend.playerId === "string" && friend.playerId.length <= 128);
    const okName = friend.name === undefined || (typeof friend.name === "string" && friend.name.length <= 80);
    if (!okId || !okName || (message.type !== "friend:add" && typeof friend.playerId !== "string")) {
      return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_friend" };
    }
  }
  if (message.type === "npc:talk" && (typeof message.payload?.npcId !== "string" || message.payload.npcId.length > 160)) {
    return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_npc" };
  }
  if (message.type === "player:block" && typeof message.payload?.on !== "boolean") {
    return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_move" };
  }
  if (message.type === "player:roll" && (!isFiniteNumber(message.payload?.dx) || !isFiniteNumber(message.payload?.dz)
    || Math.abs(message.payload.dx) > 1.01 || Math.abs(message.payload.dz) > 1.01)) {
    return { ok: false, code: CLOSE_CODES.BAD_MESSAGE, reason: "invalid_move" };
  }
  return { ok: true, message };
}

// Kiest het subprotocol bij de upgrade; null = weigeren.
export function selectProtocol(offered) {
  const list = Array.isArray(offered) ? offered : Array.from(offered || []);
  return list.includes(PROTOCOL_NAME) ? PROTOCOL_NAME : null;
}
