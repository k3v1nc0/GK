import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { WebSocketServer } from "ws";
import { JOIN_TICKET_PATH, WS_PATH } from "../../apps/web/public/shared/protocol-v1.js";
import { loadEnvFile } from "./env.js";
import { openDatabase, resolveDatabasePath } from "./db.js";
import { createDbMaintenance } from "./db-maintenance.js";
import { pruneOperationReceipts } from "./persistence/operation-contract.js";
import { AuthService } from "./auth-service.js";
import { UserAdminService } from "./user-admin-service.js";
import { AssetService } from "./asset-service.js";
import { worldMapHash } from "./world-map-hash.js";
import { GraphRepository } from "./graph-repository.js";
import { GraphMigrationService } from "./graph-migration-service.js";
import { MmoService } from "./mmo-service.js";
import { BotManager } from "./bot-manager.js";
import { profileServer } from "./perf-profile.js";
import { Node03RuntimeService } from "./node03-runtime-service.js";
import { Node04QuestRuntimeService } from "./node04-quest-runtime-service.js";
import { Node05EconomyRuntimeService } from "./node05-economy-runtime-service.js";
import { PublishService } from "./publish-service.js";
import { SymbolIndexService } from "./symbol-index-service.js";
import { TokenResolver } from "./token-resolver.js";
import { GameProjectCompiler } from "./game-project-compiler.js";
import { AuthoringRoutes } from "./authoring/routes.js";
import { LoreRuntime } from "./runtime/lore-runtime.js";
import { assertIsolatedNetwork, resolveAssetsPath } from "./storage-policy.js";
import { assertSecureCookieConfiguration, LoginAttemptLimiter } from "./auth-security.js";
import { assertAllowedOrigin, isDeniedPublicPath, isMutationRequest, WS_MAX_PAYLOAD_BYTES } from "./request-boundary.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");
loadEnvFile(rootDir);
assertSecureCookieConfiguration();

const port = Number(process.env.PORT || 3001);
const publicRoot = path.join(rootDir, "apps/web/public");
const assetsRoot = resolveAssetsPath(rootDir);
const vendorRoot = path.join(rootDir, "node_modules/three");

const db = await openDatabase(rootDir);
const authService = new AuthService(db);
await authService.ensureAdmin();
authService.cleanupExpiredSessions();
const loginAttemptLimiter = new LoginAttemptLimiter({ limit: 5, windowMs: 60000 });
const assetService = new AssetService(db, rootDir, {
  assetsDir: assetsRoot,
  skipModelThumbnails: process.env.GK_TEST_ISOLATED === "1" && process.env.GK_SKIP_MODEL_THUMBNAILS === "1"
});
await assetService.migrateLegacyImageThumbnails();
assetService.resumePendingThumbnailJobs();
const symbolIndexService = new SymbolIndexService();
const tokenResolver = new TokenResolver({ symbolIndexService });
const repository = new GraphRepository(db, { symbolIndexService });
repository.seedIfEmpty();
const gameProjectCompiler = new GameProjectCompiler({ symbolIndexService, tokenResolver, assetService });
const publishService = new PublishService(repository, { assetService, symbolIndexService, tokenResolver, gameProjectCompiler });
const graphMigrationService = new GraphMigrationService(repository, { symbolIndexService });
const mmoService = new MmoService(db, authService, repository);
assetService.setThumbnailUpdateListener(() => mmoService.invalidateWorldCache());
const userAdminService = new UserAdminService(db, { closeSessionConnections: (sessionId, code, reason) => mmoService.closeSessionConnections(sessionId, code, reason) });
const node03RuntimeService = new Node03RuntimeService(db, repository, mmoService);
const node04QuestRuntimeService = new Node04QuestRuntimeService(db, repository, mmoService, node03RuntimeService);
const node05EconomyRuntimeService = new Node05EconomyRuntimeService(db, repository, mmoService, node03RuntimeService);
// Werkbank Fase 10 (10b): 📚 kennisboek (lezen bij een model met een 📕 Verhaal).
const loreRuntime = new LoreRuntime({ db, contextFor: (req) => node03RuntimeService.getRequestContext(req), flags: () => mmoService.worldFlags });
// Fase 03: canonieke builds staan naast de database, in storage/builds (of naast DATABASE_PATH).
const authoringBuildsRoot = process.env.AUTHORING_BUILDS_PATH || path.join(path.dirname(resolveDatabasePath(rootDir)), "builds");
const authoringRoutes = new AuthoringRoutes({
  db, authService, repository, mmoService, assetService, buildsRoot: authoringBuildsRoot, sendJson, readJson, rootDir,
  // Verhuizen leest de huidige graph (draft), niet de laatst gepubliceerde wereld.
  currentGraphWorld: function () {
    const draftWorld = repository.getDraftWorld();
    return publishService.isDraftWorldCacheCurrent(draftWorld) ? draftWorld : publishService.saveDraft();
  }
});
const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES, perMessageDeflate: false });
mmoService.bindWebSocketServer(wss);
// Kiest een aangeboden gk-mmo-*-subprotocol; een onbekende versie wordt daarna met 4406 gesloten.
const wssV1 = new WebSocketServer({
  noServer: true,
  maxPayload: WS_MAX_PAYLOAD_BYTES,
  perMessageDeflate: false,
  handleProtocols: (protocols) => Array.from(protocols).find((name) => name.startsWith("gk-mmo-")) || false
});
const host = process.env.HOST || "127.0.0.1";
assertIsolatedNetwork({ host, port });
// Kevin 20-11: bots in de echte game, los te laten door de admin (Instellingen > Bots).
const botManager = new BotManager({ db, authService, mmoService, rootDir, host, port, logsDir: path.join(path.dirname(resolveDatabasePath(rootDir)), "bot-logs") , userAdmin: userAdminService });
// Kevin 21-11: oude bonnen van spelacties (klap, verzamelen) elke minuut een stukje opruimen; anders groeit de database
// met bots met miljoenen rijen per dag. Klein stukje = nooit lang stil.
// Kevin 22-11: kleinere stukjes (oude bonnen van vóór 21-11 zijn groot); duurt het toch lang, dan in de log.
const receiptPruneTimer = setInterval(() => {
  const startedAt = performance.now();
  try {
    const removed = pruneOperationReceipts(db, { batch: 500 });
    const ms = performance.now() - startedAt;
    if (ms > 200) console.warn("[bonnen] " + removed + " opgeruimd in " + Math.round(ms) + " ms");
  } catch (error) { console.error("[bonnen] opruimen mislukt:", error.message); }
}, 20000);
if (typeof receiptPruneTimer.unref === "function") receiptPruneTimer.unref();
// Kevin 11-12: database klein houden (logs/claims 30 dagen, 20 publicaties, 20 builds + actieve, lege ruimte terug).
// 1 minuut na de start en daarna elke 6 uur, in kleine stukjes. Zie src/server/db-maintenance.js.
const dbMaintenance = createDbMaintenance(db, { buildsRoot: authoringBuildsRoot });
const runDbMaintenance = function () {
  const startedAt = performance.now();
  dbMaintenance.runCycle().then(function (summary) {
    if (summary.total) console.log("[db-onderhoud] " + JSON.stringify(summary) + " in " + Math.round(performance.now() - startedAt) + " ms");
  }).catch(function (error) { console.error("[db-onderhoud] mislukt:", error.message); });
};
const dbMaintenanceFirst = setTimeout(runDbMaintenance, 60000);
const dbMaintenanceTimer = setInterval(runDbMaintenance, 6 * 60 * 60 * 1000);
if (typeof dbMaintenanceFirst.unref === "function") dbMaintenanceFirst.unref();
if (typeof dbMaintenanceTimer.unref === "function") dbMaintenanceTimer.unref();
// Kevin 22-11 (nachttest): als de server stopt, opschrijven waarom: in de nachtlog (bot-logs) en bij een crash de
// hele fout in server-fouten.log. Daarna stopt hij zoals altijd (geen ander gedrag, alleen een spoor).
function crashTrace(kind, error) {
  const text = error?.stack || error?.message || String(error);
  try {
    fs.mkdirSync(botManager.logsDir, { recursive: true });
    fs.appendFileSync(path.join(botManager.logsDir, "server-fouten.log"), new Date().toISOString() + " " + kind + ": " + text + "\n");
  } catch {}
  botManager.nightLine("server gecrasht (" + kind + "): " + String(error?.message || error).slice(0, 160));
  console.error("[server] " + kind + ":", text);
}
process.on("uncaughtException", (error) => { crashTrace("onverwachte fout", error); process.exit(1); });
process.on("unhandledRejection", (error) => { crashTrace("onafgehandelde fout", error); process.exit(1); });
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.on(signal, () => { botManager.nightLine("server gestopt (" + signal + ")"); process.exit(code); });
}
const RESTORE_GRAPH_ROUTE = "/api/editor/graph/restore";

function timingMs(startedAt) {
  return (performance.now() - startedAt).toFixed(1);
}

function round(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function logTiming(label, startedAt, details) {
  console.info("[timing] " + label + " " + timingMs(startedAt) + "ms" + (details ? " " + details : ""));
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml; charset=utf-8",
  ".webp": "image/webp",
  ".glb": "model/gltf-binary",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg; codecs=opus",
  ".wav": "audio/wav"
};

// Kevin 9-12 (Slow 4G): code en JSON ingepakt (gzip) versturen; scripts worden zo ~4x kleiner (world-runtime.js 1,1 MB -> 260 KB).
// Modellen en plaatjes niet: die zijn al ingepakt (scheelt maar ~15 %) en het laadbalkje rekent met de echte grootte.
const GZIP_EXTENSIONS = new Set([".js", ".mjs", ".css", ".html", ".json", ".svg", ".txt", ".md"]);
const gzipCache = new Map();
function wantsGzip(req) {
  return /\bgzip\b/i.test(String(req?.headers?.["accept-encoding"] || ""));
}

function sendJson(res, status, data, headers) {
  const body = JSON.stringify(data);
  const base = Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, headers || {});
  if (body && body.length > 1400 && wantsGzip(res.req)) {
    const packed = zlib.gzipSync(body, { level: 5 });
    res.writeHead(status, Object.assign(base, { "Content-Encoding": "gzip", Vary: "Accept-Encoding", "Content-Length": packed.length }));
    res.end(packed);
    return;
  }
  res.writeHead(status, base);
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  res.end(text);
}

function sendRedirect(res, location, headers) {
  res.writeHead(302, Object.assign({ Location: location }, headers || {}));
  res.end();
}

async function readJson(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error("Request body is te groot.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {
    const error = new Error("Ongeldige JSON body.");
    error.status = 400;
    throw error;
  }
}

const editorLayoutViews = {
  nodes: new Set(["tools", "graph", "viewport", "assets"]),
  workbench: new Set(["workbench", "viewport", "relations", "library", "game"]),
  // Werkbank Fase 1: tab Instellingen (menu, kaart, 3D-preview).
  settings: new Set(["settingsMenu", "settingsCard", "viewport", "game"]),
  // Wereld tekenen ronde 2: tab Terrein (gereedschap, 3D, terrein-bibliotheek).
  terrain: new Set(["terrainTools", "viewport", "terrainLibrary", "game"])
};

function normalizeEditorLayoutNode(node, allowedViews, depth = 0) {
  if (!node || typeof node !== "object" || depth > 8) return null;
  if (typeof node.view === "string") {
    return allowedViews.has(node.view) ? { view: node.view } : null;
  }
  if (!(["row", "col"].includes(node.dir)) || !Array.isArray(node.children) || node.children.length < 1 || node.children.length > 8) return null;
  const children = [];
  for (const child of node.children) {
    const normalizedNode = normalizeEditorLayoutNode(child?.node, allowedViews, depth + 1);
    const size = Number(child?.size);
    if (!normalizedNode || !Number.isFinite(size) || size < 0) return null;
    children.push({ size, node: normalizedNode });
  }
  return { dir: node.dir, children };
}

// De editor bewaart naast de vensterindeling ook een kleine, per gebruiker gebonden
// hervatstatus. Dit is bewust geen projectinhoud: camera, selectie en half ingevulde
// formulieren mogen een andere editorgebruiker niet verplaatsen of naar de live game gaan.
function normalizeEditorResumeJson(value, depth = 0, budget = { entries: 0 }) {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return value.slice(0, 100000);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (depth > 12 || budget.entries > 12000) return null;
  if (Array.isArray(value)) {
    const result = [];
    for (const entry of value.slice(0, 2000)) {
      budget.entries += 1;
      result.push(normalizeEditorResumeJson(entry, depth + 1, budget));
    }
    return result;
  }
  if (!value || typeof value !== "object") return null;
  const result = {};
  for (const [key, entry] of Object.entries(value).slice(0, 500)) {
    if (["__proto__", "prototype", "constructor"].includes(key)) continue;
    budget.entries += 1;
    result[key.slice(0, 120)] = normalizeEditorResumeJson(entry, depth + 1, budget);
  }
  return result;
}

function normalizeEditorResume(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = {
    version: 1,
    savedAt: typeof value.savedAt === "string" ? value.savedAt.slice(0, 40) : null,
    cameraView: value.cameraView,
    ui: value.ui,
    drafts: value.drafts,
    floatingPanels: value.floatingPanels
  };
  const normalized = normalizeEditorResumeJson(source);
  return Buffer.byteLength(JSON.stringify(normalized), "utf8") <= 600000 ? normalized : null;
}

function normalizeEditorUserLayout(value) {
  if (!value || typeof value !== "object") return null;
  const nodes = normalizeEditorLayoutNode(value.layouts?.nodes, editorLayoutViews.nodes);
  const workbench = normalizeEditorLayoutNode(value.layouts?.workbench, editorLayoutViews.workbench);
  if (!nodes || !workbench) return null;
  // Oude indelingen hebben nog geen Instellingen-tab; die krijgt dan de standaardindeling in de editor.
  const settings = normalizeEditorLayoutNode(value.layouts?.settings, editorLayoutViews.settings);
  const terrain = normalizeEditorLayoutNode(value.layouts?.terrain, editorLayoutViews.terrain);
  const layouts = { nodes, workbench };
  if (settings) layouts.settings = settings;
  if (terrain) layouts.terrain = terrain;
  return {
    version: 2,
    editorMode: ["workbench", "settings", "terrain", "nodes"].includes(value.editorMode) ? value.editorMode : "workbench",
    layouts,
    resume: normalizeEditorResume(value.resume)
  };
}

async function readRequestBuffer(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error("Request body is te groot.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function splitBuffer(buffer, separator) {
  const parts = [];
  let start = 0;
  let index = buffer.indexOf(separator, start);
  while (index !== -1) {
    parts.push(buffer.slice(start, index));
    start = index + separator.length;
    index = buffer.indexOf(separator, start);
  }
  parts.push(buffer.slice(start));
  return parts;
}

async function readMultipart(req) {
  const contentType = req.headers["content-type"] || "";
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) {
    const error = new Error("Multipart boundary ontbreekt.");
    error.status = 400;
    throw error;
  }
  const boundary = "--" + (boundaryMatch[1] || boundaryMatch[2]);
  const body = await readRequestBuffer(req, 90 * 1024 * 1024);
  const fields = {};
  const files = {};
  for (let part of splitBuffer(body, Buffer.from(boundary)).slice(1)) {
    if (part.length === 0) continue;
    if (part.slice(0, 2).toString() === "--") continue;
    if (part.slice(0, 2).toString() === "\r\n") part = part.slice(2);
    if (part.slice(-2).toString() === "\r\n") part = part.slice(0, -2);
    const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd === -1) continue;
    const headerText = part.slice(0, headerEnd).toString("utf8");
    const content = part.slice(headerEnd + 4);
    const nameMatch = headerText.match(/name="([^"]+)"/i);
    if (!nameMatch) continue;
    const filenameMatch = headerText.match(/filename="([^"]*)"/i);
    const contentTypeMatch = headerText.match(/content-type:\s*([^\r\n]+)/i);
    const name = nameMatch[1];
    if (filenameMatch && filenameMatch[1]) {
      files[name] = { filename: filenameMatch[1], contentType: contentTypeMatch ? contentTypeMatch[1].trim() : "", data: content };
    } else {
      fields[name] = content.toString("utf8");
    }
  }
  return { fields, files };
}

function safePath(baseDir, urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const normalized = path.normalize(decoded).replace(/^[/\\]+/, "");
  const filePath = path.join(baseDir, normalized);
  const relative = path.relative(baseDir, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return filePath;
}

// Statische bestanden met ETag/Last-Modified: de browser vraagt "nog hetzelfde?" en krijgt dan een lege 304
// in plaats van het hele bestand opnieuw (scripts en modellen werden bij elke login volledig gedownload).
function serveFile(res, filePath, cache, req = null) {
  if (!filePath || !fs.existsSync(filePath)) return sendText(res, 404, "Niet gevonden");
  const stat = fs.statSync(filePath);
  if (stat.isDirectory()) return sendText(res, 404, "Niet gevonden");
  const ext = path.extname(filePath).toLowerCase();
  const etag = 'W/"' + stat.size.toString(16) + "-" + Math.floor(stat.mtimeMs).toString(16) + '"';
  const headers = {
    "Content-Type": mimeTypes[ext] || "application/octet-stream",
    "Cache-Control": cache || "public, max-age=300",
    ETag: etag,
    "Last-Modified": stat.mtime.toUTCString()
  };
  const gzip = GZIP_EXTENSIONS.has(ext) && stat.size > 1400;
  if (gzip) headers.Vary = "Accept-Encoding";
  const ifNoneMatch = String(req?.headers?.["if-none-match"] || "");
  if (ifNoneMatch && ifNoneMatch.split(",").map(function (value) { return value.trim(); }).includes(etag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  if (gzip && wantsGzip(req)) {
    // 1x inpakken per versie van het bestand (etag), daarna uit het geheugen. Async, zodat de game-tick niet hapert.
    const cached = gzipCache.get(filePath);
    let packed = cached && cached.etag === etag ? cached.packed : null;
    if (!packed) {
      packed = new Promise(function (resolve, reject) {
        fs.readFile(filePath, function (readError, raw) {
          if (readError) return reject(readError);
          zlib.gzip(raw, { level: 6 }, function (zipError, out) { if (zipError) reject(zipError); else resolve(out); });
        });
      });
      gzipCache.set(filePath, { etag, packed });
      packed.catch(function () { gzipCache.delete(filePath); });
    }
    packed.then(function (out) {
      res.writeHead(200, Object.assign({ "Content-Encoding": "gzip", "Content-Length": out.length }, headers));
      res.end(out);
    }, function () {
      if (!res.headersSent) sendText(res, 500, "Bestand kon niet worden gelezen.");
      else res.destroy();
    });
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.once("error", function () {
    if (!res.headersSent) sendText(res, 500, "Bestand kon niet worden gelezen.");
    else res.destroy();
  });
  res.writeHead(200, Object.assign({ "Content-Length": stat.size }, headers));
  stream.pipe(res);
}

function serveStatic(req, res, url) {
  let pathname = url.pathname;
  if (isDeniedPublicPath(pathname)) return sendText(res, 404, "Niet gevonden");
  if (pathname === "/") return sendRedirect(res, "/editor/");
  if (pathname === "/editor") return sendRedirect(res, "/editor/");
  if (pathname === "/game") {
    return authService.currentUser(req)
      ? sendRedirect(res, "/game/")
      : sendRedirect(res, "/login/?next=" + encodeURIComponent("/game/"));
  }
  if (pathname === "/login") return sendRedirect(res, "/login/");
  if (pathname.startsWith("/editor/") && !authService.currentUser(req)) return sendRedirect(res, "/login/?next=" + encodeURIComponent("/editor/"));
  if (pathname.startsWith("/game/") && !authService.currentUser(req)) return sendRedirect(res, "/login/?next=" + encodeURIComponent("/game/"));
  // Kaarttegels heten naar hun inhoud (sha1) en veranderen dus nooit: de browser mag ze voor altijd bewaren.
  if (pathname.startsWith("/assets/minimap-tiles/") && /^[0-9a-f]{40}\.(webp|png)$/.test(pathname.slice("/assets/minimap-tiles/".length))) {
    return serveFile(res, safePath(assetsRoot, pathname.slice("/assets/".length)), "public, max-age=31536000, immutable", req);
  }
  // Wereld tekenen: terreinvakken (hoogte .bin, verf .png) heten ook naar hun inhoud (sha1).
  if (pathname.startsWith("/assets/terrain/") && /^[0-9a-f]{40}\.(bin|png)$/.test(pathname.slice("/assets/terrain/".length))) {
    return serveFile(res, safePath(assetsRoot, pathname.slice("/assets/".length)), "public, max-age=31536000, immutable", req);
  }
  // Kevin 1-12: een asset kan vervangen worden onder dezelfde naam, dus modellen, plaatjes en thumbnails altijd even
  // navragen ("nog hetzelfde?" = een lege 304, goedkoop); anders ziet de browser tot 5 minuten het oude bestand.
  if (pathname.startsWith("/assets/uploads/") || pathname.startsWith("/assets/thumbnails/")) {
    // Kevin 21-12: de game vraagt modellen met ?v=<sha> (de inhoud). Dat adres verandert nooit, dus voor altijd uit de
    // browsercache, zonder eerst te vragen; een vervangen asset heeft een nieuwe sha en dus een nieuw adres.
    const versioned = pathname.startsWith("/assets/uploads/") && /^[0-9a-f]{12,64}$/.test(url.searchParams.get("v") || "");
    return serveFile(res, safePath(assetsRoot, pathname.slice("/assets/".length)), versioned ? "public, max-age=31536000, immutable" : "no-cache", req);
  }
  if (pathname.startsWith("/assets/")) return serveFile(res, safePath(assetsRoot, pathname.slice("/assets/".length)), "public, max-age=300", req);
  if (pathname.startsWith("/vendor/three/")) {
    if (!fs.existsSync(vendorRoot)) return sendText(res, 503, "Three.js dependency ontbreekt. Run npm install.");
    return serveFile(res, safePath(vendorRoot, pathname.slice("/vendor/three/".length)), "public, max-age=86400", req);
  }
  if (pathname === "/favicon.ico") return serveFile(res, path.join(rootDir, "favicon.ico"), "public, max-age=86400", req);
  if (pathname.endsWith("/")) pathname += "index.html";
  const ext = path.extname(pathname);
  // HTML en niet-geversioneerde modules moeten na een deploy altijd valideren.
  // Een ?v= URL is een nieuwe resource-identiteit en mag daarom zonder extra
  // roundtrip uit de browsercache komen; de HTML-entrypoints dragen de deployversie.
  const versionedCode = (ext === ".js" || ext === ".css") && url.searchParams.has("v");
  const cache = versionedCode
    ? "public, max-age=31536000, immutable"
    : ext === ".html" || ext === ".js" || ext === ".css"
      ? "no-cache"
      : "public, max-age=300";
  return serveFile(res, safePath(publicRoot, pathname.slice(1)), cache, req);
}

const GAME_HUD_DEFAULT_PROFILE_IDS = new Set(["default_desktop", "default_mob"]);
const GAME_HUD_LAYOUT_MAX_BYTES = 256 * 1024;

function nowIso() {
  return new Date().toISOString();
}

function normalizeGameHudDefaultProfileId(profileId) {
  const value = String(profileId || "").trim();
  if (value === "default") return "default_desktop";
  if (value === "default_mobile" || value === "default_mobiel" || value === "mobile") return "default_mob";
  return GAME_HUD_DEFAULT_PROFILE_IDS.has(value) ? value : "";
}

function normalizeGameHudProjectId(value) {
  const direct = String(value || "").trim();
  if (direct) return direct.slice(0, 160);
  try {
    const world = mmoService.getPublishedWorldContext().world;
    return String(
      world?.gameProject?.project?.id
      || world?.gameProject?.id
      || world?.gameProject?.projectId
      || world?.project?.id
      || world?.world?.id
      || "project"
    ).trim().slice(0, 160) || "project";
  } catch {
    return "project";
  }
}

function isGameHudDefaultsAdmin(user) {
  const adminUsername = String(process.env.ADMIN_USERNAME || "kevin").trim().toLowerCase();
  return user?.role === "admin" && String(user.username || "").trim().toLowerCase() === adminUsername;
}

function parseJsonObject(text, fallback = null) {
  try {
    const value = JSON.parse(String(text || ""));
    return value && typeof value === "object" && !Array.isArray(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function publicGameHudLayoutDefault(row) {
  if (!row) return null;
  return {
    profileId: row.profile_id,
    layout: parseJsonObject(row.layout_json, {}),
    updatedAt: row.updated_at,
    updatedByUserId: row.updated_by_user_id || null
  };
}

function getGameHudLayoutDefaults(req, projectIdInput) {
  const current = authService.currentSession(req);
  if (!current) {
    const error = new Error("Niet ingelogd.");
    error.status = 401;
    throw error;
  }
  const projectId = normalizeGameHudProjectId(projectIdInput);
  const rows = db.prepare(`
    SELECT project_id, profile_id, layout_json, updated_by_user_id, updated_at
    FROM game_hud_layout_defaults
    WHERE project_id = ?
    ORDER BY profile_id ASC
  `).all(projectId);
  const layouts = {};
  for (const row of rows) {
    const profileId = normalizeGameHudDefaultProfileId(row.profile_id);
    if (profileId) layouts[profileId] = publicGameHudLayoutDefault(row);
  }
  return {
    ok: true,
    projectId,
    layouts,
    canEditDefaults: isGameHudDefaultsAdmin(current.user)
  };
}

function saveGameHudLayoutDefault(req, body = {}) {
  const current = authService.currentSession(req);
  if (!current) {
    const error = new Error("Niet ingelogd.");
    error.status = 401;
    throw error;
  }
  if (!isGameHudDefaultsAdmin(current.user)) {
    const error = new Error("Alleen admin/kevin mag HUD defaults wijzigen.");
    error.status = 403;
    throw error;
  }
  const profileId = normalizeGameHudDefaultProfileId(body.profileId);
  if (!profileId) {
    const error = new Error("Ongeldig HUD default profiel.");
    error.status = 400;
    throw error;
  }
  const layout = body.layout && typeof body.layout === "object" && !Array.isArray(body.layout) ? body.layout : null;
  if (!layout) {
    const error = new Error("HUD layout ontbreekt.");
    error.status = 400;
    throw error;
  }
  layout.version = Number(layout.version) || 3;
  layout.profileId = profileId;
  const layoutJson = JSON.stringify(layout);
  if (Buffer.byteLength(layoutJson, "utf8") > GAME_HUD_LAYOUT_MAX_BYTES) {
    const error = new Error("HUD layout is te groot.");
    error.status = 413;
    throw error;
  }
  const projectId = normalizeGameHudProjectId(body.projectId);
  const updatedAt = nowIso();
  db.prepare(`
    INSERT INTO game_hud_layout_defaults (project_id, profile_id, layout_json, updated_by_user_id, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(project_id, profile_id) DO UPDATE SET
      layout_json = excluded.layout_json,
      updated_by_user_id = excluded.updated_by_user_id,
      updated_at = excluded.updated_at
  `).run(projectId, profileId, layoutJson, current.user.id, updatedAt);
  const row = db.prepare(`
    SELECT project_id, profile_id, layout_json, updated_by_user_id, updated_at
    FROM game_hud_layout_defaults
    WHERE project_id = ? AND profile_id = ?
    LIMIT 1
  `).get(projectId, profileId);
  try {
    const worldId = mmoService.getPublishedWorldContext().worldId;
    const payload = {
      type: "hud_layout:defaults_updated",
      ok: true,
      projectId,
      profileId,
      updatedAt,
      updatedByUserId: current.user.id
    };
    mmoService.broadcastToWorld(worldId, mmoService.stampServerPayload(worldId, payload));
  } catch {
    // Layout save is still valid if no world websocket is currently available.
  }
  const result = publicGameHudLayoutDefault(row);
  return Object.assign({
    ok: true,
    projectId,
    canEditDefaults: true
  }, result);
}

async function handleApi(req, res, url) {
  const importResponseStartedAt = req.method === "POST" && url.pathname === "/api/assets/import" ? performance.now() : null;
  try {
    if (isMutationRequest(req)) {
      assertAllowedOrigin(req);
      const csrfExempt = (url.pathname === "/api/auth/login" || url.pathname === "/api/auth/register");
      if (!csrfExempt) authService.assertCsrf(req);
    }
    if (url.pathname.startsWith("/api/authoring/")) {
      return authoringRoutes.handle(req, res, url);
    }
    if (req.method === "GET" && url.pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, service: "gk-real-node-editor", hasPublishedWorld: true });
    }
    if (req.method === "POST" && url.pathname === "/api/auth/register") {
      const body = await readJson(req);
      const result = await authService.register(body.identifier || body.username || body.email, body.password, body.deviceLabel || req.headers["user-agent"] || null);
      return sendJson(res, 201, { ok: true, registered: true, csrfToken: authService.csrfTokenForSessionId(result.sessionId), user: result.user, session: { deviceLabel: result.session?.deviceLabel || null, expiresAt: result.session?.expiresAt || null } }, {
        "Set-Cookie": authService.sessionCookie(result.sessionToken)
      });
    }
    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const body = await readJson(req);
      const identifier = body.identifier || body.username || body.email;
      loginAttemptLimiter.consume(req.socket?.remoteAddress || "unknown", identifier);
      const previousSession = authService.currentSession(req);
      const result = await authService.login(identifier, body.password, body.deviceLabel || req.headers["user-agent"] || null);
      if (!result) return sendJson(res, 401, { ok: false, message: "Login mislukt." });
      if (previousSession && previousSession.session.id !== result.sessionId) authService.logout(previousSession.session.id);
      return sendJson(res, 200, { ok: true, csrfToken: authService.csrfTokenForSessionId(result.sessionId), user: result.user, session: { deviceLabel: result.session?.deviceLabel || null, expiresAt: result.session?.expiresAt || null } }, {
        "Set-Cookie": authService.sessionCookie(result.sessionToken)
      });
    }
    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      const current = authService.currentSession(req);
      if (current) {
        mmoService.closeSessionConnections(current.session.id, 4001, "logout");
        authService.logout(current.session.id);
      }
      return sendJson(res, 200, { ok: true }, { "Set-Cookie": authService.clearCookie() });
    }
    if (req.method === "GET" && url.pathname === "/api/auth/me") {
      const snapshot = mmoService.getAuthMeSnapshot(req);
      return sendJson(res, 200, snapshot);
    }
    if (req.method === "GET" && url.pathname === "/api/editor/layout") {
      const user = authService.requireEditor(req);
      const row = db.prepare("SELECT layout_json, updated_at FROM editor_user_layouts WHERE user_id = ?").get(user.id);
      let layout = null;
      try { layout = row ? normalizeEditorUserLayout(JSON.parse(row.layout_json)) : null; } catch { layout = null; }
      return sendJson(res, 200, { ok: true, layout, updatedAt: row?.updated_at || null });
    }
    if (req.method === "PUT" && url.pathname === "/api/editor/layout") {
      const user = authService.requireEditor(req);
      const body = await readJson(req);
      const layout = normalizeEditorUserLayout(body.layout);
      if (!layout) return sendJson(res, 400, { ok: false, message: "Ongeldige editorindeling." });
      const updatedAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO editor_user_layouts (user_id, layout_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET layout_json = excluded.layout_json, updated_at = excluded.updated_at
      `).run(user.id, JSON.stringify(layout), updatedAt);
      return sendJson(res, 200, { ok: true, layout, updatedAt });
    }
    // Instellingen > Gebruikers (alleen admin).
    if (url.pathname === "/api/admin/users" || url.pathname.startsWith("/api/admin/users/")) {
      const admin = authService.requireEditor(req);
      if (admin.role !== "admin") return sendJson(res, 403, { ok: false, message: "Alleen de admin kan gebruikers beheren." });
      if (req.method === "GET" && url.pathname === "/api/admin/users") return sendJson(res, 200, { ok: true, users: userAdminService.list(), me: admin.id });
      const match = /^\/api\/admin\/users\/([^/]+)(?:\/(name|password|reset))?$/.exec(url.pathname);
      if (match) {
        const userId = decodeURIComponent(match[1]);
        if (req.method === "DELETE" && !match[2]) return sendJson(res, 200, Object.assign({ ok: true }, userAdminService.remove(userId, admin.id)));
        if (req.method === "POST" && match[2]) {
          const body = await readJson(req);
          if (match[2] === "name") return sendJson(res, 200, Object.assign({ ok: true }, userAdminService.rename(userId, body.name)));
          if (match[2] === "password") return sendJson(res, 200, Object.assign({ ok: true }, await userAdminService.setPassword(userId, body.password, admin.id)));
          if (match[2] === "reset") return sendJson(res, 200, Object.assign({ ok: true }, userAdminService.resetProgress(userId)));
        }
      }
      return sendJson(res, 404, { ok: false, message: "Onbekende gebruikersactie." });
    }
    // Werkbank Fase 10: meldingen van spelers over een andere speler (alleen admin), in Instellingen > Gebruikers.
    if (url.pathname === "/api/admin/reports" || url.pathname.startsWith("/api/admin/reports/")) {
      const admin = authService.requireEditor(req);
      if (admin.role !== "admin") return sendJson(res, 403, { ok: false, message: "Alleen de admin ziet meldingen." });
      if (req.method === "GET" && url.pathname === "/api/admin/reports") return sendJson(res, 200, { ok: true, reports: mmoService.chatRuntime.adminReports() });
      const match = /^\/api\/admin\/reports\/(\d+)\/done$/.exec(url.pathname);
      if (match && req.method === "POST") return sendJson(res, 200, Object.assign({ ok: true }, mmoService.chatRuntime.markReportDone(Number(match[1]), admin.username)));
      return sendJson(res, 404, { ok: false, message: "Onbekende actie voor meldingen." });
    }
    // Quest Builder (5-11): per quest wie hem nog niet heeft, bezig is (welke stap) of klaar is; Opnieuw en Naar stap per speler (alleen admin).
    if (url.pathname === "/api/admin/quest-players") {
      const admin = authService.requireEditor(req);
      if (admin.role !== "admin") return sendJson(res, 403, { ok: false, message: "Alleen de admin kan de stand van spelers zien." });
      if (req.method === "GET") return sendJson(res, 200, { ok: true, me: admin.id, players: node04QuestRuntimeService.questPlayersForAdmin(url.searchParams.get("questId")) });
      if (req.method === "POST") return sendJson(res, 200, Object.assign({ ok: true }, node04QuestRuntimeService.adminQuestAction(await readJson(req))));
    }
    // Werkbank Fase 10 (10b): 📚 kennisboek (wat je al las) en een verhaal lezen bij een model.
    if (req.method === "GET" && url.pathname === "/api/game/lore") return sendJson(res, 200, loreRuntime.stateForRequest(req));
    if (req.method === "POST" && url.pathname === "/api/game/lore/read") return sendJson(res, 200, loreRuntime.readForRequest(req, await readJson(req)));
    // Klassen: per account een character per klasse; wisselen en uiterlijk kiezen in het Characters-venster.
    if (req.method === "GET" && url.pathname === "/api/game/characters") {
      return sendJson(res, 200, node03RuntimeService.charactersForRequest(req));
    }
    if (req.method === "POST" && url.pathname === "/api/game/characters/play") {
      return sendJson(res, 200, node03RuntimeService.playCharacterForRequest(req, await readJson(req)));
    }
    // U2b-2 (Kevin 2-12): kiesscherm in de wereld (maakt nog geen profiel aan).
    if (req.method === "GET" && url.pathname === "/api/game/stage") {
      const text = mmoService.getStageJson(req);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(text);
    }
    if (req.method === "GET" && url.pathname === "/api/game/player") {
      // Kevin 21-11: ?world=0 (bots) = zonder de hele wereld; anders de wereldtekst uit de cache.
      const text = mmoService.getPlayerSnapshotJson(req, { lean: url.searchParams.get("world") === "0" });
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(text);
    }
    // Kevin 20-11: bots loslaten of weghalen (alleen admin). GET = stand, POST {action: "add", count} of {action: "stop"}.
    if (url.pathname === "/api/game/bots" && (req.method === "GET" || req.method === "POST")) {
      const user = authService.requireEditor(req);
      if (user.role !== "admin") return sendJson(res, 403, { ok: false, message: "Alleen admin." });
      if (req.method === "GET") return sendJson(res, 200, botManager.view());
      const body = await readJson(req);
      if (body.action === "stop") return sendJson(res, 200, botManager.stop());
      if (body.action === "wipe") return sendJson(res, 200, botManager.wipe(user.id));
      // Kevin 21-11: meten waar de servertijd heen gaat (CPU-profiel van een paar seconden, in deze server).
      if (body.action === "profile") {
        botManager.lastProfile = await profileServer(body.seconds || 15, rootDir);
        return sendJson(res, 200, botManager.view());
      }
      return sendJson(res, 200, botManager.release(req, body.count, { trace: body.trace === true }));
    }
    if (req.method === "POST" && url.pathname === "/api/game/perf/reset") {
      const user = authService.requireEditor(req);
      if (user.role !== "admin") return sendJson(res, 403, { ok: false, message: "Alleen admin." });
      return sendJson(res, 200, mmoService.resetPerfWindow());
    }
    if (req.method === "GET" && url.pathname === "/api/game/node03/state") {
      const snapshot = node03RuntimeService.snapshotForRequest(req);
      return sendJson(res, 200, snapshot);
    }
    if (req.method === "POST" && url.pathname === JOIN_TICKET_PATH) {
      return sendJson(res, 200, mmoService.issueJoinTicket(req));
    }
    if (req.method === "POST" && url.pathname === "/api/game/node03/action") {
      const body = await readJson(req);
      const result = node03RuntimeService.actionForRequest(req, body);
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/node04/state") {
      const snapshot = node04QuestRuntimeService.snapshotForRequest(req);
      return sendJson(res, 200, snapshot);
    }
    if (req.method === "POST" && url.pathname === "/api/game/node04/action") {
      const body = await readJson(req);
      const result = node04QuestRuntimeService.actionForRequest(req, body);
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/node05/state") {
      const snapshot = node05EconomyRuntimeService.snapshotForRequest(req);
      return sendJson(res, 200, snapshot);
    }
    if (req.method === "POST" && url.pathname === "/api/game/node05/action") {
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, body);
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/party") {
      const snapshot = node05EconomyRuntimeService.snapshotForRequest(req);
      return sendJson(res, 200, { ok: true, party: snapshot.party });
    }
    // MMO (3-11): groepsacties van de nieuwe HUD (uitnodigen, meedoen, nee, verlaten); antwoord = alleen de groep.
    if (req.method === "POST" && url.pathname === "/api/game/party/action") {
      const body = await readJson(req);
      return sendJson(res, 200, node05EconomyRuntimeService.partyActionForRequest(req, body));
    }
    if (req.method === "POST" && url.pathname === "/api/game/party/invite") {
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "party_invite" }));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/game/party/invites/") && url.pathname.endsWith("/accept")) {
      const inviteId = decodeURIComponent(url.pathname.slice("/api/game/party/invites/".length, -"/accept".length));
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "party_accept", inviteId }));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/game/party/leave") {
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "party_leave" }));
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/crafting/jobs") {
      const snapshot = node05EconomyRuntimeService.snapshotForRequest(req);
      return sendJson(res, 200, { ok: true, crafting: snapshot.crafting });
    }
    if (req.method === "POST" && url.pathname === "/api/game/crafting/start") {
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "craft" }));
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/market/orders") {
      const snapshot = node05EconomyRuntimeService.snapshotForRequest(req);
      return sendJson(res, 200, { ok: true, market: snapshot.market });
    }
    if (req.method === "POST" && url.pathname === "/api/game/market/orders") {
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "market_list" }));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/game/market/orders/") && url.pathname.endsWith("/buy")) {
      const orderId = decodeURIComponent(url.pathname.slice("/api/game/market/orders/".length, -"/buy".length));
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "market_buy", orderId }));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/game/market/orders/") && url.pathname.endsWith("/cancel")) {
      const orderId = decodeURIComponent(url.pathname.slice("/api/game/market/orders/".length, -"/cancel".length));
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "market_cancel", orderId }));
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/mail") {
      const snapshot = node05EconomyRuntimeService.snapshotForRequest(req);
      return sendJson(res, 200, { ok: true, mail: snapshot.mail });
    }
    if (req.method === "POST" && url.pathname === "/api/game/mail/claim-all") {
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "mail_claim_all" }));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/game/mail/") && url.pathname.endsWith("/claim")) {
      const mailId = decodeURIComponent(url.pathname.slice("/api/game/mail/".length, -"/claim".length));
      const body = await readJson(req);
      const result = node05EconomyRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "mail_claim", mailId }));
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/quests") {
      const result = node04QuestRuntimeService.listQuestsForRequest(req);
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname.startsWith("/api/game/quests/")) {
      const questId = decodeURIComponent(url.pathname.slice("/api/game/quests/".length));
      const result = node04QuestRuntimeService.questForRequest(req, questId);
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/game/quests/") && url.pathname.endsWith("/accept")) {
      const questId = decodeURIComponent(url.pathname.slice("/api/game/quests/".length, -"/accept".length));
      const body = await readJson(req);
      const result = node04QuestRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "accept_quest", questId }));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/game/quests/") && url.pathname.endsWith("/turn-in")) {
      const questId = decodeURIComponent(url.pathname.slice("/api/game/quests/".length, -"/turn-in".length));
      const body = await readJson(req);
      const result = node04QuestRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "turn_in", questId }));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/game/dialogue/start") {
      const body = await readJson(req);
      const result = node04QuestRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "start_dialogue" }));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/game/dialogue/choose") {
      const body = await readJson(req);
      const result = node04QuestRuntimeService.actionForRequest(req, Object.assign({}, body, { action: "choose_dialogue" }));
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/fog/discovery") {
      const snapshot = mmoService.getFogDiscoverySnapshot(req);
      return sendJson(res, 200, snapshot);
    }
    if (req.method === "POST" && url.pathname === "/api/game/fog/discovery") {
      const body = await readJson(req);
      const result = mmoService.updateFogDiscoveryForCurrentPlayer(req, body);
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/game/hud-layout/defaults") {
      const result = getGameHudLayoutDefaults(req, url.searchParams.get("projectId"));
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/game/hud-layout/defaults") {
      const body = await readJson(req);
      const result = saveGameHudLayoutDefault(req, body);
      return sendJson(res, 200, result);
    }
    if ((req.method === "POST" || req.method === "PATCH") && url.pathname === "/api/game/player/position") {
      const current = authService.currentSession(req);
      if (!current) return sendJson(res, 401, { ok: false, message: "Niet ingelogd." });
      const body = await readJson(req);
      const worldContext = mmoService.getPublishedWorldContext();
      const profile = mmoService.ensurePlayerProfile(current.user, worldContext);
      const connection = { user: current.user, session: current.session, player: profile, worldId: worldContext.worldId };
      const useInputState = body && (
        body.input ||
        body.inputSeq !== undefined ||
        body.clientInputSeq !== undefined ||
        body.moveX !== undefined ||
        body.moveZ !== undefined ||
        body.pointerTarget !== undefined ||
        body.stop !== undefined
      );
      const updated = useInputState
        ? mmoService.applyInputState(connection, body, "http")
        : mmoService.applyPositionIntent(connection, body, "http");
      const stateRecord = updated && updated.state ? updated.state : updated;
      const positionPayload = stateRecord ? mmoService.publicPositionForPlayer(stateRecord, current.session, worldContext.worldId) : null;
      if (updated?.ignored === true) {
        return sendJson(res, 200, {
          ok: true,
          ignored: true,
          reason: updated.ignoreReason || "stale_client_input_seq",
          user: authService.publicUser(current.user),
          session: { id: current.session.id, deviceLabel: current.session.device_label || null, expiresAt: current.session.expires_at },
          player: mmoService.getPlayerSummary(req).player,
          position: positionPayload,
          clientSessionId: positionPayload?.clientSessionId || body.clientSessionId || body.client_session_id || null,
          clientInputSeq: positionPayload?.clientInputSeq || body.inputSeq || body.clientInputSeq || body.client_input_seq || 0,
          clientIntentId: positionPayload?.clientIntentId || body.clientIntentId || body.client_intent_id || null,
          clientSentAt: positionPayload?.clientSentAt || body.clientSentAt || body.client_sent_at || null,
          serverReceivedAt: positionPayload?.serverReceivedAt || null,
          controllerEpoch: positionPayload?.controllerEpoch || 0,
          activeControllerSessionId: positionPayload?.activeControllerSessionId || null,
          lastProcessedInputSeq: positionPayload?.lastProcessedInputSeq || 0,
          transport: positionPayload?.transport || "http"
        });
      }
      return sendJson(res, 200, {
        ok: true,
        user: authService.publicUser(current.user),
        session: { id: current.session.id, deviceLabel: current.session.device_label || null, expiresAt: current.session.expires_at },
        player: mmoService.getPlayerSummary(req).player,
        position: positionPayload,
        clientSessionId: positionPayload?.clientSessionId || body.clientSessionId || body.client_session_id || null,
        clientInputSeq: positionPayload?.clientInputSeq || body.inputSeq || body.clientInputSeq || body.client_input_seq || 0,
        clientIntentId: positionPayload?.clientIntentId || body.clientIntentId || body.client_intent_id || null,
        clientSentAt: positionPayload?.clientSentAt || body.clientSentAt || body.client_sent_at || null,
        serverReceivedAt: positionPayload?.serverReceivedAt || null,
        controllerEpoch: positionPayload?.controllerEpoch || 0,
        activeControllerSessionId: positionPayload?.activeControllerSessionId || null,
        lastProcessedInputSeq: positionPayload?.lastProcessedInputSeq || 0,
        transport: positionPayload?.transport || "http",
        ignored: false
      });
    }
    if (req.method === "POST" && url.pathname === "/api/game/travel/zone-link") {
      const body = await readJson(req);
      const result = mmoService.travelByZoneLink(req, body);
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/node-types") {
      authService.requireEditor(req);
      return sendJson(res, 200, { nodeTypes: repository.getGraph().nodeTypes });
    }
    if (req.method === "GET" && url.pathname === "/api/assets") {
      authService.requireEditor(req);
      return sendJson(res, 200, { assets: assetService.list(), usage: assetService.usageSummary(repository, mmoService.getPublishedWorldContext().world, authoringRoutes.active?.data) });
    }
    if (req.method === "POST" && url.pathname === "/api/assets/import") {
      authService.requireEditor(req);
      const multipart = await readMultipart(req);
      const result = await assetService.importUpload({
        name: multipart.fields.name,
        category: multipart.fields.category,
        assetType: multipart.fields.assetType,
        replace: multipart.fields.replace === "1",
        file: multipart.files.file
      });
      return sendJson(res, result.replaced ? 200 : 201, { ok: true, asset: result.asset, replaced: result.replaced === true, assets: assetService.list(), timings: result.timings });
    }
    const assetUsageMatch = url.pathname.match(/^\/api\/assets\/([^/]+)\/usage$/);
    if (req.method === "GET" && assetUsageMatch) {
      authService.requireEditor(req);
      return sendJson(res, 200, { ok: true, assetId: assetUsageMatch[1], usage: assetService.usageForAsset(assetUsageMatch[1], repository) });
    }
    const assetReplaceMatch = url.pathname.match(/^\/api\/assets\/([^/]+)\/replace$/);
    if (req.method === "POST" && assetReplaceMatch) {
      const actor = authService.requireEditor(req);
      const body = await readJson(req);
      return sendJson(res, 200, Object.assign({ ok: true }, assetService.replaceAssetReferences(assetReplaceMatch[1], body.replacementAssetId, repository, actor?.id)));
    }
    const assetThumbnailRetryMatch = url.pathname.match(/^\/api\/assets\/([^/]+)\/thumbnail\/retry$/);
    if (req.method === "POST" && assetThumbnailRetryMatch) {
      authService.requireEditor(req);
      const asset = assetService.retryThumbnail(assetThumbnailRetryMatch[1]);
      return sendJson(res, 200, { ok: true, asset: asset, assets: assetService.list() });
    }
    const assetIdMatch = url.pathname.match(/^\/api\/assets\/([^/]+)$/);
    if (req.method === "PATCH" && assetIdMatch) {
      authService.requireEditor(req);
      const body = await readJson(req);
      const asset = assetService.updateAsset(assetIdMatch[1], body);
      return sendJson(res, 200, { ok: true, asset, assets: assetService.list() });
    }
    if (req.method === "DELETE" && assetIdMatch) {
      authService.requireEditor(req);
      const assets = assetService.deleteAsset(assetIdMatch[1], repository);
      return sendJson(res, 200, { ok: true, assets });
    }
    if (req.method === "GET" && url.pathname === "/api/editor/graph") {
      authService.requireEditor(req);
      return sendJson(res, 200, repository.getGraph());
    }
    if ((req.method === "HEAD" || req.method === "GET") && url.pathname === "/api/editor/ping") {
      authService.requireEditor(req);
      if (req.method === "HEAD") {
        res.writeHead(204, { "Cache-Control": "no-store" });
        return res.end();
      }
      return sendJson(res, 200, { ok: true, at: new Date().toISOString() });
    }
    if (req.method === "POST" && url.pathname === "/api/editor/nodes") {
      authService.requireEditor(req);
      const body = await readJson(req);
      return sendJson(res, 201, repository.createNode(body.type, body.position || {}, body.values || {}, body.parentId || null, {
        returnGraph: body.returnGraph !== false
      }));
    }
    if (req.method === "POST" && url.pathname === "/api/editor/nodes/values/bulk") {
      authService.requireEditor(req);
      const body = await readJson(req);
      const startedAt = performance.now();
      const returnGraph = body.returnGraph !== false;
      const result = repository.updateNodeValuesBulk(body.patches || [], { returnGraph });
      logTiming("server response POST /api/editor/nodes/values/bulk", startedAt, "returnGraph=" + returnGraph + " patches=" + (Array.isArray(body.patches) ? body.patches.length : 0));
      return sendJson(res, 200, result);
    }
    const nodeValuesMatch = url.pathname.match(/^\/api\/editor\/nodes\/([^/]+)\/values$/);
    if (req.method === "PATCH" && nodeValuesMatch) {
      authService.requireEditor(req);
      const body = await readJson(req);
      const startedAt = performance.now();
      const returnGraph = body.returnGraph !== false;
      const result = repository.updateNodeValues(nodeValuesMatch[1], body.values || {}, {
        returnGraph
      });
      logTiming("server response PATCH " + url.pathname, startedAt, "returnGraph=" + returnGraph);
      return sendJson(res, 200, result);
    }
    const nodePositionMatch = url.pathname.match(/^\/api\/editor\/nodes\/([^/]+)\/position$/);
    if (req.method === "PATCH" && nodePositionMatch) {
      authService.requireEditor(req);
      const body = await readJson(req);
      const startedAt = performance.now();
      const result = repository.updateNodePosition(nodePositionMatch[1], body.position || {});
      logTiming("server response PATCH " + url.pathname, startedAt);
      return sendJson(res, 200, result);
    }
    const nodeDuplicateMatch = url.pathname.match(/^\/api\/editor\/nodes\/([^/]+)\/duplicate$/);
    if (req.method === "POST" && nodeDuplicateMatch) {
      authService.requireEditor(req);
      return sendJson(res, 201, repository.duplicateNode(nodeDuplicateMatch[1]));
    }
    const nodeDeleteMatch = url.pathname.match(/^\/api\/editor\/nodes\/([^/]+)$/);
    if (req.method === "DELETE" && nodeDeleteMatch) {
      authService.requireEditor(req);
      return sendJson(res, 200, repository.deleteNode(nodeDeleteMatch[1]));
    }
    if (req.method === "POST" && url.pathname === "/api/editor/edges") {
      authService.requireEditor(req);
      const body = await readJson(req);
      return sendJson(res, 201, repository.createEdge(body.edge || {}, {
        returnGraph: body.returnGraph !== false
      }));
    }
    const edgeDeleteMatch = url.pathname.match(/^\/api\/editor\/edges\/([^/]+)$/);
    if (req.method === "DELETE" && edgeDeleteMatch) {
      authService.requireEditor(req);
      return sendJson(res, 200, repository.deleteEdge(edgeDeleteMatch[1]));
    }
    if (req.method === "POST" && url.pathname === "/api/editor/graph/delete-selection") {
      authService.requireEditor(req);
      const body = await readJson(req);
      return sendJson(res, 200, repository.deleteGraphSelection(body));
    }
    if (req.method === "POST" && url.pathname === "/api/editor/place-model-asset") {
      authService.requireEditor(req);
      const body = await readJson(req);
      const asset = assetService.get(body.assetId);
      if (!asset) return sendJson(res, 404, { ok: false, message: "Asset bestaat niet." });
      return sendJson(res, 201, repository.createModelEntityFromAsset(asset, body.position || {}, body.parentId || null));
    }
    if (req.method === "POST" && url.pathname === "/api/editor/world-minimap-tiles") {
      authService.requireEditor(req);
      const multipart = await readMultipart(req);
      return sendJson(res, 201, { ok: true, tiles: assetService.saveMinimapTiles(multipart.files) });
    }
    if (req.method === "POST" && url.pathname === "/api/editor/terrain-chunks") {
      authService.requireEditor(req);
      const multipart = await readMultipart(req);
      return sendJson(res, 201, { ok: true, chunks: assetService.saveTerrainChunks(multipart.files) });
    }
    if (req.method === "POST" && url.pathname === "/api/editor/terrain-paint") {
      authService.requireEditor(req);
      const multipart = await readMultipart(req);
      return sendJson(res, 201, { ok: true, paint: assetService.saveTerrainPaint(multipart.files) });
    }
    if (req.method === "POST" && url.pathname === "/api/editor/world-minimap-tiles/commit") {
      authService.requireEditor(req);
      // Kevin 24-11: met een vingerafdruk per tegel wordt dit bericht groter (veel tegels).
      const body = await readJson(req, 8 * 1024 * 1024);
      body.mapHash = worldMapHash(mmoService.getPublishedWorldContext().world);
      return sendJson(res, 201, Object.assign({ ok: true }, assetService.commitMinimapTiles(body)));
    }
    if (req.method === "GET" && url.pathname === "/api/editor/minimap-status") {
      authService.requireEditor(req);
      const manifest = assetService.minimapTiles();
      const current = worldMapHash(mmoService.getPublishedWorldContext().world);
      return sendJson(res, 200, { ok: true, hasMap: Boolean(manifest), bakedAt: manifest?.bakedAt || null,
        upToDate: Boolean(manifest && manifest.mapHash && manifest.mapHash === current) });
    }
    if (req.method === "POST" && url.pathname === "/api/editor/minimap-bakes") {
      authService.requireEditor(req);
      const multipart = await readMultipart(req);
      let bounds = null;
      try { bounds = multipart.fields.bounds ? JSON.parse(multipart.fields.bounds) : null; } catch { bounds = null; }
      const result = assetService.saveMinimapBake({
        nodeId: multipart.fields.nodeId,
        minimapId: multipart.fields.minimapId,
        worldHash: multipart.fields.worldHash,
        resolution: multipart.fields.resolution,
        width: multipart.fields.width,
        height: multipart.fields.height,
        bounds: bounds,
        file: multipart.files.file
      }, repository);
      return sendJson(res, 201, {
        ok: true,
        bakedImageUrl: result.bakedImageUrl,
        bakedImageWidth: result.bakedImageWidth,
        bakedImageHeight: result.bakedImageHeight,
        bakedAt: result.bakedAt,
        bakedWorldHash: result.bakedWorldHash,
        bakedBounds: result.bakedBounds,
        graph: result.graph
      });
    }
    if (req.method === "POST" && url.pathname === RESTORE_GRAPH_ROUTE) {
      authService.requireEditor(req);
      const body = await readJson(req);
      const startedAt = performance.now();
      const graph = repository.restoreGraph(body.graph || body);
      logTiming("server response " + RESTORE_GRAPH_ROUTE, startedAt);
      return sendJson(res, 200, { ok: true, graph });
    }
    if (req.method === "GET" && url.pathname === "/api/editor/validate") {
      authService.requireEditor(req);
      const startedAt = performance.now();
      const result = publishService.validate();
      logTiming("server response /api/editor/validate", startedAt);
      return sendJson(res, 200, result);
    }
    if (req.method === "GET" && url.pathname === "/api/editor/symbols") {
      authService.requireEditor(req);
      const graph = repository.getGraph();
      const result = symbolIndexService.search(graph, {
        q: url.searchParams.get("q") || "",
        kind: url.searchParams.get("kind") || "",
        parentId: url.searchParams.get("parentId") || "",
        limit: url.searchParams.get("limit") || 50,
        includeProperties: url.searchParams.get("includeProperties") === "true"
      });
      return sendJson(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/editor/references/validate") {
      authService.requireEditor(req);
      const body = await readJson(req);
      const graph = repository.getGraph();
      return sendJson(res, 200, symbolIndexService.validateReferences(graph, body.references || []));
    }
    if (req.method === "POST" && url.pathname === "/api/editor/tokens/preview") {
      authService.requireEditor(req);
      const body = await readJson(req);
      const graph = repository.getGraph();
      return sendJson(res, 200, tokenResolver.preview(graph, body.text || "", {
        staticContextOnly: body.staticContextOnly !== false,
        sampleRuntimeContext: body.sampleRuntimeContext || null
      }));
    }
    if (req.method === "GET" && url.pathname === "/api/editor/manifest-preview") {
      authService.requireEditor(req);
      const result = publishService.previewManifest();
      return sendJson(res, 200, {
        ok: true,
        manifest: result.manifest,
        validation: result.validation,
        buildId: result.buildId,
        contentHash: result.contentHash,
        dependencySummary: result.dependencySummary
      });
    }
    if (req.method === "GET" && url.pathname === "/api/editor/migrations/node-system-foundation-v1/preview") {
      authService.requireEditor(req);
      return sendJson(res, 200, graphMigrationService.preview());
    }
    if (req.method === "POST" && url.pathname === "/api/editor/migrations/node-system-foundation-v1/apply") {
      const user = authService.requireEditor(req);
      const body = await readJson(req);
      return sendJson(res, 200, graphMigrationService.apply(body, user.id));
    }
    // Doelbeeld: kaarten slaan zichzelf meteen op; er is geen node-concept meer om te bewaren.
    if (req.method === "POST" && url.pathname === "/api/editor/save-draft") {
      authService.requireEditor(req);
      return sendJson(res, 200, { ok: true });
    }
    // De editor-view: dezelfde wereldbouwer als de game, met de opgeslagen kaarten (concept).
    if (req.method === "GET" && url.pathname === "/api/editor/draft-world") {
      authService.requireEditor(req);
      const startedAt = performance.now();
      const world = authoringRoutes.editorDraftWorld();
      logTiming("server response /api/editor/draft-world", startedAt);
      return sendJson(res, 200, world);
    }
    // De oude node-publicatie bestaat niet meer: SAVE TO GAME maakt een build (/api/authoring/publish).
    if (req.method === "POST" && url.pathname === "/api/editor/publish") {
      authService.requireEditor(req);
      return sendJson(res, 410, { ok: false, code: "NODE_PUBLISH_REMOVED", message: "Publiceren uit Nodes bestaat niet meer. Gebruik SAVE TO GAME (build)." });
    }
    if (req.method === "GET" && url.pathname === "/api/editor/publish-history") {
      authService.requireEditor(req);
      return sendJson(res, 200, { history: repository.publishHistory() });
    }
    if (req.method === "GET" && url.pathname === "/api/game/world") {
      return sendJson(res, 200, mmoService.getPublishedWorldContext().world);
    }
    if (req.method === "GET" && url.pathname === "/api/game/minimap") {
      // Kevin 24-11: de vingerafdrukken per tegel heeft alleen de editor nodig (BAKE), niet de game.
      const manifest = assetService.minimapTiles();
      const tiles = manifest && url.searchParams.get("sigs") !== "1" ? Object.assign({}, manifest, { tileSigs: undefined }) : manifest;
      return sendJson(res, 200, { ok: true, tiles });
    }
    if (req.method === "GET" && url.pathname === "/api/game/version") {
      return sendJson(res, 200, { ok: true, publishedAt: mmoService.getPublishedWorldContext().publishedAt, audioVolumes: assetService.audioVolumes() });
    }
    return sendJson(res, 404, { ok: false, message: "API route niet gevonden." });
  } catch (error) {
    const payload = { ok: false, message: error.message };
    if (error.code) payload.code = error.code;
    if (error.retryAfterMs) payload.retryAfterMs = error.retryAfterMs;
    if (error.usage) payload.usage = error.usage;
    if (error.details) payload.details = error.details;
    return sendJson(res, error.status || 500, payload);
  } finally {
    if (importResponseStartedAt !== null) {
      logTiming("server response /api/assets/import", importResponseStartedAt);
    }
  }
}

const server = http.createServer(async function (req, res) {
  try {
    const url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
    // Malformed percent-encoding (e.g. /%FF) throws URIError here and becomes a 400 below.
    decodeURIComponent(url.pathname);
    if (url.pathname.startsWith("/api/")) return handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (error) {
    if (!res.headersSent) return sendJson(res, error instanceof URIError ? 400 : (error.status || 500), { ok: false, message: error instanceof URIError ? "Ongeldige URL." : "Verzoek mislukt." });
    res.destroy();
  }
});

// Apache hergebruikt idle backendverbindingen (ttl=4 in de vhost). Houd ze aan Node-kant langer open dan dat,
// anders sloot Node een verbinding die Apache net wilde hergebruiken ("connection reset", mislukte aanvraag).
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

server.on("upgrade", function (req, socket, head) {
  let upgradeUrl;
  try {
    upgradeUrl = new URL(req.url, "http://" + (req.headers.host || "localhost"));
    assertAllowedOrigin(req);
  } catch {
    try { socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); } catch {}
    socket.destroy();
    return;
  }
  if (upgradeUrl.pathname === WS_PATH) {
    // F2-E2-T01: protocol gk-mmo-v1 (join-ticket + AUTH binnen 5 s). Legacyroute hieronder blijft tot F6.
    try {
      mmoService.handleUpgradeV1(wssV1, req, socket, head);
    } catch {
      socket.destroy();
    }
    return;
  }
  if (upgradeUrl.pathname !== "/api/game/live") {
    socket.destroy();
    return;
  }
  try {
    mmoService.handleUpgrade(req, socket, head);
  } catch {
    socket.destroy();
  }
});

server.listen(port, host, function () {
  const actualPort = server.address() && typeof server.address() === "object" ? server.address().port : port;
  console.log("GK Real Node Editor draait op http://localhost:" + actualPort);
  console.log("Login:  http://localhost:" + actualPort + "/login/");
  console.log("Editor: http://localhost:" + actualPort + "/editor/");
  console.log("Game:   http://localhost:" + actualPort + "/game/");
});
