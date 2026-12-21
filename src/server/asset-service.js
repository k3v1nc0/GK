import crypto from "node:crypto";
import { CommandService } from "./authoring/command-service.js";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { readModelCollision } from "./model-collision.js";
import { cleanValuesForType } from "./field-validation.js";
import { NODE_TYPES, defaultValuesForType } from "../shared/node-types.js";
import { CANONICAL_KINDS } from "../shared/authoring/kinds.js";
import { decodeTerrainChunk, parseTerrainChunkKey, TERRAIN_CHUNK_BYTES, TERRAIN_CHUNK_SHA_PATTERN, TERRAIN_PAINT_VERTS } from "../../apps/web/public/shared/terrain.js";

const now = function () {
  return new Date().toISOString();
};

function timingMs(startedAt) {
  return (performance.now() - startedAt).toFixed(1);
}

function timingNumber(startedAt) {
  return Math.round((performance.now() - startedAt) * 10) / 10;
}

function logTiming(label, startedAt, details) {
  console.info("[timing] " + label + " " + timingMs(startedAt) + "ms" + (details ? " " + details : ""));
}

const allowedAssetTypes = new Set(["model", "texture", "image", "audio", "data"]);
const ASSET_THUMBNAIL_SIZE = 150;
const ASSET_THUMBNAIL_VERSION = 2;
const ASSET_THUMBNAIL_QUALITY = 68;
const ASSET_THUMBNAIL_TIMEOUT_MS = 30000;
// Hard stop for one GLB thumbnail run. Normal runs take 8-20 s; a stalled
// network check (cdn.shopify.com model-viewer) used to block the single
// thumbnail queue for 7-30 minutes. The helper has its own 90 s watchdog.
const GLB_THUMBNAIL_HARD_LIMIT_MS = 120000;
// A killed, stalled or network-failed run goes back into the queue after a
// short pause (other thumbnails can run meanwhile), up to this many attempts.
const GLB_THUMBNAIL_MAX_ATTEMPTS = 3;
const GLB_THUMBNAIL_RETRY_DELAY_MS = 15000;
// Kevin always wants a thumbnail: a round that ends in "failed" gets exactly
// one more automatic round (also after a server restart). A manual retry resets
// this, so a truly broken model never loops forever.
const GLB_THUMBNAIL_EXTRA_ROUND_DELAY_MS = 60000;
const GLB_THUMBNAIL_RETRYABLE_EXIT_CODES = new Set([-1, 124, 137, 143]);
const GLB_THUMBNAIL_NETWORK_ERROR = /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|socket hang up|cannot be used to render|net::ERR_/i;
const extensionsByType = {
  model: new Set([".glb"]),
  texture: new Set([".png", ".jpg", ".jpeg", ".webp"]),
  image: new Set([".png", ".jpg", ".jpeg", ".webp"]),
  audio: new Set([".mp3", ".ogg", ".opus", ".wav"]),
  data: new Set([".json"])
};

function normalizeAssetName(name) {
  const text = String(name === null || name === undefined ? "" : name).trim();
  if (!text) {
    const error = new Error("Assetnaam is verplicht.");
    error.status = 400;
    throw error;
  }
  if (text.length > 96) {
    const error = new Error("Assetnaam is maximaal 96 tekens.");
    error.status = 400;
    throw error;
  }
  return text;
}

function assetSlugForName(name) {
  return String(name === null || name === undefined ? "" : name)
    .trim()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const MINIMAP_TILE_KEY = /^(\d{1,2}):(-?\d{1,6}):(-?\d{1,6})$/;
const MINIMAP_TILE_NAME = /^[0-9a-f]{40}\.(webp|png)$/;

function minimapError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function assetPathForStem(assetsDir, baseDirName, stem, ext) {
  return {
    path: "/" + ["assets", baseDirName, stem + ext].join("/"),
    filePath: path.join(assetsDir, baseDirName, stem + ext)
  };
}

function thumbnailStemForAsset(sourceStem, assetId) {
  const stem = String(sourceStem || "asset").trim() || "asset";
  const unique = crypto.createHash("sha1").update(String(assetId || stem)).digest("hex").slice(0, 12);
  return stem + "-" + unique;
}

function updateWorldAssetPaths(worldJson, assetId, sourcePath, thumbnailPath, oldSourcePath = null) {
  const world = parseJson(worldJson, null);
  if (!world || typeof world !== "object" || !Array.isArray(world.assets)) return null;
  let changed = false;
  // Ander bestandsformaat: ook plekken die alleen het pad bewaren (world.sfx, world.audio, muziek) wijzen naar het nieuwe bestand.
  if (oldSourcePath && oldSourcePath !== sourcePath) {
    const swap = (value) => {
      if (value === oldSourcePath) { changed = true; return sourcePath; }
      if (Array.isArray(value)) { for (let index = 0; index < value.length; index += 1) value[index] = swap(value[index]); }
      else if (value && typeof value === "object") { for (const key of Object.keys(value)) value[key] = swap(value[key]); }
      return value;
    };
    for (const key of Object.keys(world)) if (key !== "assets") world[key] = swap(world[key]);
  }
  world.assets = world.assets.map(function (asset) {
    if (!asset || asset.id !== assetId) return asset;
    changed = true;
    const next = Object.assign({}, asset, { sourcePath: sourcePath });
    if (thumbnailPath === null) next.thumbnailPath = null;
    else if (thumbnailPath !== undefined) next.thumbnailPath = thumbnailPath;
    return next;
  });
  return changed ? world : null;
}

function normalizeAssetMetadata(row) {
  const metadata = parseJson(row.metadata_json, {});
  const next = Object.assign({}, metadata);
  if (typeof next.thumbnailStartedAt === "undefined") next.thumbnailStartedAt = null;
  if (typeof next.thumbnailFinishedAt === "undefined") next.thumbnailFinishedAt = null;
  if (typeof next.thumbnailDurationMs === "undefined") next.thumbnailDurationMs = null;
  if (typeof next.thumbnailError === "undefined") next.thumbnailError = null;
  const status = String(next.thumbnailStatus || "").trim();
  if (row.thumbnail_path) {
    next.thumbnailStatus = "ready";
    next.thumbnailError = null;
  } else if (status === "pending" || status === "processing" || status === "failed" || status === "skipped") {
    next.thumbnailStatus = status;
  } else if (row.asset_type === "model") {
    next.thumbnailStatus = "skipped";
  } else if (row.asset_type === "image" || row.asset_type === "texture") {
    next.thumbnailStatus = row.thumbnail_path ? "ready" : "skipped";
  } else {
    next.thumbnailStatus = "skipped";
  }
  return next;
}

function resolveStorageStem({ preferredStem, fallbackStem, directory, ext, currentFilePath }) {
  const candidates = [preferredStem, fallbackStem].filter(function (value) {
    return typeof value === "string" && value.trim();
  }).map(function (value) {
    return String(value).trim();
  });
  for (const stem of candidates) {
    const candidateFilePath = path.join(directory, stem + ext);
    if (candidateFilePath === currentFilePath || !fs.existsSync(candidateFilePath)) {
      return stem;
    }
  }
  const baseStem = candidates[0] || candidates[1] || "asset";
  let suffix = 2;
  while (fs.existsSync(path.join(directory, baseStem + "-" + suffix + ext))) {
    suffix += 1;
  }
  return baseStem + "-" + suffix;
}

function renameFileIfNeeded(fromPath, toPath) {
  if (!fromPath || !toPath || fromPath === toPath) return false;
  fs.mkdirSync(path.dirname(toPath), { recursive: true });
  fs.renameSync(fromPath, toPath);
  return true;
}

export class AssetService {
  constructor(db, rootDir, options = {}) {
    this.db = db;
    this.rootDir = rootDir;
    this.modelCollisionCache = new Map();
    this.assetsDir = path.resolve(options.assetsDir || path.join(rootDir, "assets"));
    this.uploadsDir = path.join(this.assetsDir, "uploads");
    this.thumbnailsDir = path.join(this.assetsDir, "thumbnails");
    this.glbThumbnailScript = path.join(rootDir, "scripts", "generate-glb-thumbnail.sh");
    this.skipModelThumbnails = options.skipModelThumbnails === true;
    this.thumbnailQueue = [];
    this.thumbnailQueuedAssetIds = new Set();
    this.thumbnailWorkerRunning = false;
    this.thumbnailQueueKickScheduled = false;
    this.thumbnailUpdateListener = null;
  }

  list() {
    return this.db.prepare("SELECT * FROM asset_library ORDER BY created_at DESC").all().map(toAsset);
  }

  usageSummary(graphRepository, liveWorld = undefined, liveBuild = null) {
    // The running game uses the canonical build, not published_world_state.
    const published = collectReferencedAssetIds(liveWorld === undefined ? graphRepository.getPublishedWorld() : liveWorld);
    collectPlacedActorAssetIds(liveBuild, published);
    const documents = this.documents ? this.documents.activeDocuments().filter((doc) => !doc.archived) : [];
    const draft = new Set();
    for (const doc of documents) collectReferencedAssetIds(doc.body, draft, CANONICAL_KINDS[doc.kind]?.fields);
    if (!this.documents) collectReferencedAssetIds(graphRepository.getGraph(), draft);
    return Object.fromEntries(this.list().map((asset) => [asset.id,
      published.has(asset.id) ? "published" : draft.has(asset.id) ? "draft" : "unused"]));
  }

  get(id) {
    const row = this.db.prepare("SELECT * FROM asset_library WHERE id = ?").get(id);
    return row ? toAsset(row) : null;
  }

  getMany(ids) {
    return ids.map((id) => this.get(id)).filter(Boolean);
  }

  modelCollisionForAsset(asset) {
    if (asset?.assetType !== "model" || !asset.sourcePath?.startsWith("/assets/")) return null;
    const key = asset.sha256 || asset.updatedAt || asset.sourcePath;
    const cached = this.modelCollisionCache.get(asset.id);
    if (cached?.key === key) return cached.shape;
    let shape = null;
    try {
      const file = path.resolve(this.assetsDir, asset.sourcePath.slice("/assets/".length));
      if (!file.startsWith(this.assetsDir + path.sep)) return null;
      shape = readModelCollision(fs.readFileSync(file));
    } catch (error) {
      console.warn("[collision] Modelomtrek niet beschikbaar voor " + asset.id + ": " + error.message);
    }
    this.modelCollisionCache.set(asset.id, { key, shape });
    return shape;
  }

  setThumbnailUpdateListener(listener) {
    this.thumbnailUpdateListener = typeof listener === "function" ? listener : null;
  }

  async migrateLegacyImageThumbnails() {
    const rows = this.db.prepare("SELECT * FROM asset_library WHERE asset_type IN ('image', 'texture') ORDER BY created_at ASC").all();
    let converted = 0;
    for (const row of rows) {
      if (isCurrentThumbnail(row, this.assetsDir)) continue;
      const sourceFilePath = safeUploadFilePath(this.assetsDir, row.source_path);
      if (!sourceFilePath || !fs.existsSync(sourceFilePath)) {
        this.updateAssetThumbnailState(row.id, null, {
          thumbnailStatus: "failed",
          thumbnailError: "Source file ontbreekt."
        });
        continue;
      }
      const sourceStem = path.basename(row.source_path || row.id, path.extname(row.source_path || ""));
      try {
        const result = await generateImageThumbnail({
          assetsDir: this.assetsDir,
          thumbnailStem: thumbnailStemForAsset(sourceStem, row.id),
          sourceFilePath: sourceFilePath
        });
        this.updateAssetThumbnailState(row.id, result.thumbnailPath, thumbnailReadyMetadata(result));
        removeSupersededThumbnail(this.assetsDir, row, result.thumbnailPath);
        converted += 1;
      } catch (error) {
        this.updateAssetThumbnailState(row.id, null, {
          thumbnailStatus: "failed",
          thumbnailError: shortThumbnailErrorMessage(error?.message || "Thumbnail generatie mislukt."),
          thumbnailFinishedAt: now()
        });
      }
    }
    if (converted) console.info("[thumbnail] migrated " + converted + " image/texture thumbnails to 150x150 WebP.");
    return converted;
  }

  resumePendingThumbnailJobs() {
    if (this.skipModelThumbnails) return;
    const rows = this.db.prepare("SELECT * FROM asset_library WHERE asset_type = 'model' ORDER BY created_at ASC").all();
    for (const row of rows) {
      if (isCurrentThumbnail(row, this.assetsDir)) continue;
      const metadata = normalizeAssetMetadata(row);
      const extraRound = metadata.thumbnailStatus === "failed" && metadata.thumbnailExtraRoundDone !== true;
      const sourceFilePath = safeUploadFilePath(this.assetsDir, row.source_path);
      if (!sourceFilePath || !fs.existsSync(sourceFilePath)) continue;
      if (extraRound) this.startThumbnailExtraRound(row.id);
      else {
        this.updateAssetThumbnailState(row.id, row.thumbnail_path || null, {
          thumbnailStatus: "pending",
          thumbnailError: null
        });
        this.enqueueThumbnailJob({ assetId: row.id });
      }
    }
  }

  // One extra automatic round for a thumbnail that ended in "failed".
  startThumbnailExtraRound(assetId) {
    const row = this.db.prepare("SELECT metadata_json, thumbnail_path FROM asset_library WHERE id = ?").get(assetId);
    const metadata = row ? parseJson(row.metadata_json, {}) : null;
    if (!metadata || metadata.thumbnailStatus !== "failed" || metadata.thumbnailExtraRoundDone === true) return;
    this.updateAssetThumbnailState(assetId, row.thumbnail_path || null, {
      thumbnailStatus: "pending",
      thumbnailError: "Extra automatische ronde na mislukte thumbnail.",
      thumbnailExtraRoundDone: true
    });
    this.enqueueThumbnailJob({ assetId: assetId, attempt: 1 });
  }

  enqueueThumbnailJob(job) {
    const assetId = String(job?.assetId || "").trim();
    if (!assetId || this.thumbnailQueuedAssetIds.has(assetId)) return;
    this.thumbnailQueuedAssetIds.add(assetId);
    this.thumbnailQueue.push({ assetId: assetId, attempt: Math.max(1, Math.floor(Number(job?.attempt) || 1)) });
    this.scheduleThumbnailQueueKick();
  }

  scheduleThumbnailQueueKick() {
    if (this.thumbnailWorkerRunning || this.thumbnailQueueKickScheduled || !this.thumbnailQueue.length) return;
    this.thumbnailQueueKickScheduled = true;
    setImmediate(() => {
      this.thumbnailQueueKickScheduled = false;
      this.runThumbnailQueue().catch((error) => {
        console.error("Thumbnail queue failed", error);
      });
    });
  }

  async runThumbnailQueue() {
    if (this.thumbnailWorkerRunning) return;
    this.thumbnailWorkerRunning = true;
    try {
      while (this.thumbnailQueue.length) {
        const job = this.thumbnailQueue.shift();
        try {
          await this.runThumbnailJob(job);
        } catch (error) {
          console.error("Thumbnail job failed", error);
        }
      }
    } finally {
      this.thumbnailWorkerRunning = false;
      if (this.thumbnailQueue.length) this.scheduleThumbnailQueueKick();
    }
  }

  updateAssetThumbnailState(assetId, thumbnailPath, metadataPatch) {
    const row = this.db.prepare("SELECT source_path, thumbnail_path, metadata_json FROM asset_library WHERE id = ?").get(assetId);
    if (!row) return false;
    const metadata = Object.assign({}, parseJson(row.metadata_json, {}), metadataPatch || {});
    this.db.prepare("UPDATE asset_library SET thumbnail_path = ?, metadata_json = ?, updated_at = ? WHERE id = ?")
      .run(thumbnailPath, JSON.stringify(metadata), now(), assetId);
    if (row.thumbnail_path !== thumbnailPath) {
      this.updateStoredAssetPaths(assetId, row.source_path, thumbnailPath);
      if (this.thumbnailUpdateListener) {
        try { this.thumbnailUpdateListener(assetId, thumbnailPath); } catch {}
      }
    }
    return true;
  }

  retryThumbnail(id) {
    const row = this.db.prepare("SELECT * FROM asset_library WHERE id = ?").get(id);
    if (!row) {
      const error = new Error("Asset bestaat niet.");
      error.status = 404;
      throw error;
    }
    const asset = toAsset(row);
    if (asset.assetType !== "model") {
      const error = new Error("Alleen model-assets kunnen een thumbnail hebben.");
      error.status = 400;
      throw error;
    }
    const sourceFilePath = safeUploadFilePath(this.assetsDir, row.source_path);
    if (!sourceFilePath || !fs.existsSync(sourceFilePath)) {
      const error = new Error("Assetbronbestand ontbreekt.");
      error.status = 500;
      throw error;
    }
    this.updateAssetThumbnailState(id, row.thumbnail_path || null, {
      thumbnailStatus: "pending",
      thumbnailError: null,
      thumbnailStartedAt: null,
      thumbnailFinishedAt: null,
      thumbnailDurationMs: null,
      thumbnailExtraRoundDone: false
    });
    this.enqueueThumbnailJob({ assetId: id });
    return this.get(id);
  }

  async runThumbnailJob(job) {
    const assetId = String(job?.assetId || "").trim();
    if (!assetId) return;
    try {
      const row = this.db.prepare("SELECT * FROM asset_library WHERE id = ?").get(assetId);
      if (!row) return;
      const asset = toAsset(row);
      if (asset.assetType !== "model") return;
      const previousThumbnailPath = row.thumbnail_path || null;
      const sourceFilePath = safeUploadFilePath(this.assetsDir, row.source_path);
      const startedAt = performance.now();
      const startedAtIso = now();
      if (!sourceFilePath || !fs.existsSync(sourceFilePath)) {
        this.updateAssetThumbnailState(assetId, previousThumbnailPath, {
          thumbnailStatus: "failed",
          thumbnailError: "Source file ontbreekt.",
          thumbnailStartedAt: startedAtIso,
          thumbnailFinishedAt: now(),
          thumbnailDurationMs: timingNumber(startedAt)
        });
        return;
      }

      let workingDir = null;
      try {
        workingDir = fs.mkdtempSync(path.join(os.tmpdir(), "gk-thumbnail-"));
        const workingSourceFilePath = path.join(workingDir, path.basename(sourceFilePath));
        const initialSourceStem = path.basename(row.source_path || assetId, path.extname(row.source_path || ""));
        const initialStem = thumbnailStemForAsset(initialSourceStem, assetId);
        const initialThumbnailAssetPath = assetPathForStem(this.assetsDir, "thumbnails", initialStem, ".webp");
        const initialThumbnailFilePath = initialThumbnailAssetPath.filePath;
        const strict = isTruthyEnv(process.env.GLB_THUMBNAIL_STRICT);
        fs.copyFileSync(sourceFilePath, workingSourceFilePath);
        this.updateAssetThumbnailState(assetId, previousThumbnailPath, {
          thumbnailStatus: "processing",
          thumbnailError: null,
          thumbnailStartedAt: startedAtIso,
          thumbnailFinishedAt: null,
          thumbnailDurationMs: null
        });
        const result = await generateGlbThumbnail({
          rootDir: this.rootDir,
          assetsDir: this.assetsDir,
          scriptPath: this.glbThumbnailScript,
          thumbnailStem: initialStem,
          sourceFilePath: workingSourceFilePath,
          strict: strict
        });
        const latestRow = this.db.prepare("SELECT * FROM asset_library WHERE id = ?").get(assetId);
        if (!latestRow) {
          if (result.thumbnailPath) {
            try { fs.rmSync(initialThumbnailFilePath, { force: true }); } catch {}
          }
          return;
        }
        const latestSourceStem = path.basename(latestRow.source_path || assetId, path.extname(latestRow.source_path || ""));
        const nextThumbnailStem = thumbnailStemForAsset(latestSourceStem, assetId);
        const nextThumbnailAssetPath = assetPathForStem(this.assetsDir, "thumbnails", nextThumbnailStem, ".webp");
        const durationMs = timingNumber(startedAt);
        const finishedAtIso = now();
        if (result.status === "ready" && result.thumbnailPath) {
          if (nextThumbnailAssetPath.filePath !== initialThumbnailFilePath) {
            try {
              fs.mkdirSync(path.dirname(nextThumbnailAssetPath.filePath), { recursive: true });
              fs.rmSync(nextThumbnailAssetPath.filePath, { force: true });
              fs.renameSync(initialThumbnailFilePath, nextThumbnailAssetPath.filePath);
            } catch (error) {
              this.updateAssetThumbnailState(assetId, previousThumbnailPath, {
                thumbnailStatus: "failed",
                thumbnailError: shortThumbnailErrorMessage(error.message || "Thumbnail rename mislukt."),
                thumbnailStartedAt: startedAtIso,
                thumbnailFinishedAt: finishedAtIso,
                thumbnailDurationMs: durationMs
              });
              return;
            }
          }
          this.updateAssetThumbnailState(assetId, nextThumbnailAssetPath.path, {
            ...thumbnailReadyMetadata({
              filePath: nextThumbnailAssetPath.filePath,
              durationMs: durationMs,
              startedAt: startedAtIso,
              finishedAt: finishedAtIso
            })
          });
          removeSupersededThumbnail(this.assetsDir, row, nextThumbnailAssetPath.path);
          return;
        }
        if (result.status === "skipped") {
          this.updateAssetThumbnailState(assetId, previousThumbnailPath, {
            thumbnailStatus: "skipped",
            thumbnailError: null,
            thumbnailStartedAt: startedAtIso,
            thumbnailFinishedAt: finishedAtIso,
            thumbnailDurationMs: durationMs
          });
          return;
        }
        const attempt = Math.max(1, Math.floor(Number(job?.attempt) || 1));
        if (attempt < GLB_THUMBNAIL_MAX_ATTEMPTS) {
          // Stays "pending", so a server restart also picks it up again.
          this.updateAssetThumbnailState(assetId, previousThumbnailPath, {
            thumbnailStatus: "pending",
            thumbnailError: "Poging " + attempt + " mislukte; nieuwe poging over " + Math.round(GLB_THUMBNAIL_RETRY_DELAY_MS / 1000) + " s.",
            thumbnailStartedAt: startedAtIso,
            thumbnailFinishedAt: finishedAtIso,
            thumbnailDurationMs: durationMs
          });
          console.warn("[thumbnail] asset=" + assetId + " attempt " + attempt + " failed (" + (result.error || "stall") + "); retrying in " + GLB_THUMBNAIL_RETRY_DELAY_MS + " ms.");
          setTimeout(() => {
            const current = this.db.prepare("SELECT metadata_json FROM asset_library WHERE id = ?").get(assetId);
            if (!current || parseJson(current.metadata_json, {}).thumbnailStatus !== "pending") return;
            this.enqueueThumbnailJob({ assetId: assetId, attempt: attempt + 1 });
          }, GLB_THUMBNAIL_RETRY_DELAY_MS).unref?.();
          return;
        }
        this.updateAssetThumbnailState(assetId, previousThumbnailPath, {
          thumbnailStatus: "failed",
          thumbnailError: shortThumbnailErrorMessage(result.error || "GLB thumbnail generatie mislukt."),
          thumbnailStartedAt: startedAtIso,
          thumbnailFinishedAt: finishedAtIso,
          thumbnailDurationMs: durationMs
        });
        if (parseJson(latestRow.metadata_json, {}).thumbnailExtraRoundDone !== true) {
          console.warn("[thumbnail] asset=" + assetId + " failed after " + attempt + " attempts; extra round in " + GLB_THUMBNAIL_EXTRA_ROUND_DELAY_MS + " ms.");
          setTimeout(() => { this.startThumbnailExtraRound(assetId); }, GLB_THUMBNAIL_EXTRA_ROUND_DELAY_MS).unref?.();
        }
      } catch (error) {
        this.updateAssetThumbnailState(assetId, previousThumbnailPath, {
          thumbnailStatus: "failed",
          thumbnailError: shortThumbnailErrorMessage(error && error.message ? error.message : "GLB thumbnail generatie mislukt."),
          thumbnailStartedAt: startedAtIso,
          thumbnailFinishedAt: now(),
          thumbnailDurationMs: timingNumber(startedAt)
        });
        setTimeout(() => { this.startThumbnailExtraRound(assetId); }, GLB_THUMBNAIL_EXTRA_ROUND_DELAY_MS).unref?.();
      } finally {
        if (workingDir) {
          try { fs.rmSync(workingDir, { recursive: true, force: true }); } catch {}
        }
      }
    } finally {
      this.thumbnailQueuedAssetIds.delete(assetId);
    }
  }

  assetNameExists(name, exceptId = null) {
    const normalized = normalizeAssetName(name);
    const row = exceptId
      ? this.db.prepare("SELECT id FROM asset_library WHERE lower(name) = lower(?) AND id != ? LIMIT 1").get(normalized, exceptId)
      : this.db.prepare("SELECT id FROM asset_library WHERE lower(name) = lower(?) LIMIT 1").get(normalized);
    return Boolean(row);
  }

  updateAsset(id, patch = {}) {
    const row = this.db.prepare("SELECT * FROM asset_library WHERE id = ?").get(id);
    if (!row) {
      const error = new Error("Asset bestaat niet.");
      error.status = 404;
      throw error;
    }
    const name = normalizeAssetName(patch.name);
    const category = requiredText(patch.category, "Asset category", 64);
    const metadata = parseJson(row.metadata_json, {});
    if (Object.prototype.hasOwnProperty.call(patch, "audioVolumePct")) {
      const value = patch.audioVolumePct;
      if (row.asset_type !== "audio" || typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
        const error = new Error("Basisvolume moet tussen 0 en 100% liggen en is alleen voor audio.");
        error.status = 400;
        throw error;
      }
      metadata.audioVolumePct = Math.round(value * 100) / 100;
    }
    if (this.assetNameExists(name, id)) {
      const error = new Error("Assetnaam bestaat al.");
      error.status = 409;
      throw error;
    }
    const currentSourceFilePath = safeUploadFilePath(this.assetsDir, row.source_path);
    const currentThumbnailFilePath = safeUploadFilePath(this.assetsDir, row.thumbnail_path);
    if (!currentSourceFilePath || !fs.existsSync(currentSourceFilePath)) {
      const error = new Error("Assetbronbestand ontbreekt.");
      error.status = 500;
      throw error;
    }
    const sourceExt = path.extname(row.source_path || row.original_filename || "").toLowerCase();
    const preferredSourceStem = assetSlugForName(name) || "asset";
    const sourceStem = resolveStorageStem({
      preferredStem: preferredSourceStem,
      fallbackStem: null,
      directory: this.uploadsDir,
      ext: sourceExt,
      currentFilePath: currentSourceFilePath
    }) || preferredSourceStem;
    const nextSourceAssetPath = assetPathForStem(this.assetsDir, "uploads", sourceStem, sourceExt);
    const nextSourceFilePath = nextSourceAssetPath.filePath;
    const nextSourcePath = nextSourceAssetPath.path;
    const thumbnailIsSource = row.thumbnail_path && row.thumbnail_path === row.source_path;
    const thumbnailExists = Boolean(currentThumbnailFilePath && fs.existsSync(currentThumbnailFilePath));
    const currentThumbnailExt = path.extname(row.thumbnail_path || "").toLowerCase() || ".webp";
    const nextThumbnailAssetPath = assetPathForStem(this.assetsDir, "thumbnails", thumbnailStemForAsset(sourceStem, id), currentThumbnailExt);
    const nextThumbnailFilePath = thumbnailIsSource
      ? nextSourceFilePath
      : (thumbnailExists ? nextThumbnailAssetPath.filePath : null);
    const nextThumbnailPath = thumbnailIsSource
      ? nextSourcePath
      : (thumbnailExists ? nextThumbnailAssetPath.path : null);
    const renamedFiles = [];
    try {
      if (currentSourceFilePath && nextSourceFilePath !== currentSourceFilePath) {
        renameFileIfNeeded(currentSourceFilePath, nextSourceFilePath);
        renamedFiles.push([nextSourceFilePath, currentSourceFilePath]);
      }
      if (thumbnailExists && nextThumbnailFilePath && nextThumbnailFilePath !== currentThumbnailFilePath && !thumbnailIsSource) {
        renameFileIfNeeded(currentThumbnailFilePath, nextThumbnailFilePath);
        renamedFiles.push([nextThumbnailFilePath, currentThumbnailFilePath]);
      }
      this.db.exec("BEGIN");
      try {
        this.db.prepare("UPDATE asset_library SET name = ?, category = ?, source_path = ?, thumbnail_path = ?, metadata_json = ?, updated_at = ? WHERE id = ?")
          .run(name, category, nextSourcePath, nextThumbnailPath, JSON.stringify(metadata), now(), id);
        this.updateStoredAssetPaths(id, nextSourcePath, nextThumbnailPath);
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    } catch (error) {
      for (let index = renamedFiles.length - 1; index >= 0; index -= 1) {
        const [fromPath, toPath] = renamedFiles[index];
        try {
          renameFileIfNeeded(fromPath, toPath);
        } catch {}
      }
      throw error;
    }
    return this.get(id);
  }

  audioVolumes() {
    const volumes = {};
    for (const row of this.db.prepare("SELECT source_path, metadata_json FROM asset_library WHERE asset_type = 'audio'").all()) {
      const value = parseJson(row.metadata_json, {}).audioVolumePct;
      volumes[row.source_path] = typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) / 100 : 1;
    }
    return volumes;
  }

  async importUpload(input) {
    const startedAt = performance.now();
    console.info("[timing] server importUpload start");
    try {
      const file = input?.file;
      if (!file?.data?.length) {
        const error = new Error("Upload mist een bestand.");
        error.status = 400;
        throw error;
      }
      const originalFileName = path.basename(file.filename || "asset");
      const ext = path.extname(originalFileName).toLowerCase();
      const assetType = String(input.assetType || inferType(ext) || "").trim();
      const name = normalizeAssetName(input.name || path.basename(originalFileName, ext));
      const category = String(input.category || "uncategorized").trim();
      validateUpload({ assetType, ext, file });
      if (!category || category.length > 64) {
        const error = new Error("Asset category is verplicht en maximaal 64 tekens.");
        error.status = 400;
        throw error;
      }
      if (this.assetNameExists(name)) {
        if (input.replace === true) return await this.replaceUploadInPlace({ name, assetType, ext, originalFileName, file, startedAt });
        const error = new Error("Assetnaam bestaat al.");
        error.status = 409;
        throw error;
      }
      const id = "asset_" + crypto.randomUUID();
      fs.mkdirSync(this.uploadsDir, { recursive: true });
      const preferredSourceStem = assetSlugForName(name) || "asset";
      const sourceStem = resolveStorageStem({
        preferredStem: preferredSourceStem,
        fallbackStem: null,
        directory: this.uploadsDir,
        ext: ext,
        currentFilePath: null
      }) || preferredSourceStem;
      const sourceAssetPath = assetPathForStem(this.assetsDir, "uploads", sourceStem, ext);
      const sourceFilePath = sourceAssetPath.filePath;
      fs.writeFileSync(sourceFilePath, file.data);
      const sourcePath = sourceAssetPath.path;
      const metadata = {
        importedAt: now(),
        sha256: crypto.createHash("sha256").update(file.data).digest("hex"),
        contentType: file.contentType || "",
        format: ext.slice(1),
        thumbnailStartedAt: null,
        thumbnailFinishedAt: null,
        thumbnailDurationMs: null,
        thumbnailError: null
      };
      let resolvedThumbnailPath = null;
      let thumbnailDurationMs = null;
      try {
        if (assetType === "model" && !this.skipModelThumbnails) {
          Object.assign(metadata, metadataFromGlb(file.data), {
            thumbnailStatus: "pending"
          });
        } else if (assetType === "model") {
          Object.assign(metadata, metadataFromGlb(file.data), {
            thumbnailStatus: "skipped"
          });
        } else if (assetType === "image" || assetType === "texture") {
          const thumbnailResult = await generateImageThumbnail({
            assetsDir: this.assetsDir,
            thumbnailStem: thumbnailStemForAsset(sourceStem, id),
            sourceFilePath: sourceFilePath
          });
          resolvedThumbnailPath = thumbnailResult.thumbnailPath;
          thumbnailDurationMs = thumbnailResult.durationMs;
          Object.assign(metadata, thumbnailReadyMetadata(thumbnailResult));
        } else {
          metadata.thumbnailStatus = "skipped";
        }
        this.db.prepare("INSERT INTO asset_library (id, name, category, asset_type, source_path, thumbnail_path, original_filename, mime_type, size_bytes, sha256, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, name, category, assetType, sourcePath, resolvedThumbnailPath, originalFileName, file.contentType || "", file.data.length, metadata.sha256, JSON.stringify(metadata), now(), now());
        if (assetType === "model" && !this.skipModelThumbnails) {
          this.enqueueThumbnailJob({ assetId: id });
        }
      } catch (error) {
        removeAssetFiles(this.assetsDir, {
          source_path: sourcePath,
          thumbnail_path: resolvedThumbnailPath
        });
        throw error;
      }
      const totalServerMs = timingNumber(startedAt);
      return {
        asset: this.get(id),
        timings: {
          importUploadMs: totalServerMs,
          thumbnailMs: thumbnailDurationMs,
          totalServerMs: totalServerMs
        }
      };
    } finally {
      logTiming("server importUpload end", startedAt);
    }
  }

  // Kevin 1-12: hetzelfde bestand opnieuw in de bibliotheek slepen = de bestaande asset vervangen. Zelfde id en
  // zelfde bestandspad: elke plek in de editor en de game (ook een al gemaakte build) gebruikt zo het nieuwe bestand.
  // Kevin 21-12: ook een ander formaat van hetzelfde soort (stap.wav -> stap.ogg) vervangt; dan krijgt het bestand de
  // nieuwe extensie en wijst alles in de wereld (ook geluidslijsten) naar het nieuwe pad. Het oude bestand gaat weg.
  async replaceUploadInPlace({ name, assetType, ext, originalFileName, file, startedAt }) {
    const row = this.db.prepare("SELECT * FROM asset_library WHERE lower(name) = lower(?) LIMIT 1").get(name);
    const currentExt = path.extname(row?.source_path || "").toLowerCase();
    if (!row || row.asset_type !== assetType) {
      const error = new Error("\"" + name + "\" bestaat al als ander soort bestand (" + (currentExt || row?.asset_type || "?") + "). Vervangen kan alleen met hetzelfde soort; geef het bestand anders een andere naam.");
      error.status = 409;
      throw error;
    }
    const oldFilePath = safeUploadFilePath(this.assetsDir, row.source_path);
    if (!oldFilePath) {
      const error = new Error("Assetbronbestand ontbreekt.");
      error.status = 500;
      throw error;
    }
    const sourceStem = path.basename(row.source_path, path.extname(row.source_path));
    const newStem = currentExt === ext ? sourceStem : resolveStorageStem({ preferredStem: sourceStem, fallbackStem: null,
      directory: path.dirname(oldFilePath), ext, currentFilePath: null });
    const sourcePath = currentExt === ext ? row.source_path : row.source_path.slice(0, row.source_path.length - path.basename(row.source_path).length) + newStem + ext;
    const sourceFilePath = currentExt === ext ? oldFilePath : safeUploadFilePath(this.assetsDir, sourcePath);
    const metadata = {
      importedAt: now(),
      sha256: crypto.createHash("sha256").update(file.data).digest("hex"),
      contentType: file.contentType || "",
      format: ext.slice(1),
      thumbnailStartedAt: null,
      thumbnailFinishedAt: null,
      thumbnailDurationMs: null,
      thumbnailError: null
    };
    // Eerst controleren (een kapotte GLB vervangt niets), dan pas het bestand overschrijven.
    if (assetType === "audio") metadata.audioVolumePct = parseJson(row.metadata_json, {}).audioVolumePct ?? 100;
    if (assetType === "model") Object.assign(metadata, metadataFromGlb(file.data), { thumbnailStatus: this.skipModelThumbnails ? "skipped" : "pending" });
    fs.mkdirSync(path.dirname(sourceFilePath), { recursive: true });
    const temporaryFilePath = sourceFilePath + ".vervang.tmp";
    fs.writeFileSync(temporaryFilePath, file.data);
    fs.renameSync(temporaryFilePath, sourceFilePath);
    if (sourceFilePath !== oldFilePath) { try { fs.unlinkSync(oldFilePath); } catch {} }
    let thumbnailPath = assetType === "model" && !this.skipModelThumbnails ? null : row.thumbnail_path;
    let thumbnailDurationMs = null;
    if (assetType === "image" || assetType === "texture") {
      try {
        const thumbnailResult = await generateImageThumbnail({ assetsDir: this.assetsDir, thumbnailStem: thumbnailStemForAsset(newStem, row.id), sourceFilePath });
        thumbnailPath = thumbnailResult.thumbnailPath;
        thumbnailDurationMs = thumbnailResult.durationMs;
        Object.assign(metadata, thumbnailReadyMetadata(thumbnailResult));
      } catch (error) {
        metadata.thumbnailStatus = "failed";
        metadata.thumbnailError = shortThumbnailErrorMessage(error.message || "Thumbnail mislukt.");
      }
    } else if (assetType !== "model") {
      metadata.thumbnailStatus = "skipped";
    }
    this.db.prepare("UPDATE asset_library SET source_path = ?, thumbnail_path = ?, original_filename = ?, mime_type = ?, size_bytes = ?, sha256 = ?, metadata_json = ?, updated_at = ? WHERE id = ?")
      .run(sourcePath, thumbnailPath, originalFileName, file.contentType || "", file.data.length, metadata.sha256, JSON.stringify(metadata), now(), row.id);
    if (thumbnailPath !== row.thumbnail_path || sourcePath !== row.source_path) this.updateStoredAssetPaths(row.id, sourcePath, thumbnailPath, row.source_path);
    if (assetType === "model" && !this.skipModelThumbnails) this.enqueueThumbnailJob({ assetId: row.id });
    const totalServerMs = timingNumber(startedAt);
    return {
      asset: this.get(row.id),
      replaced: true,
      timings: { importUploadMs: totalServerMs, thumbnailMs: thumbnailDurationMs, totalServerMs: totalServerMs }
    };
  }

  saveMinimapBake(input, graphRepository) {
    const nodeId = String(input?.nodeId || "").trim();
    if (!nodeId) {
      const error = new Error("Minimap bake mist nodeId.");
      error.status = 400;
      throw error;
    }
    const graph = graphRepository.getGraph();
    const node = graph.nodes.find(function (candidate) { return candidate.id === nodeId; });
    if (!node) {
      const error = new Error("Node bestaat niet: " + nodeId);
      error.status = 404;
      throw error;
    }
    if (node.type !== "minimap_bake") {
      const error = new Error("Node " + nodeId + " is geen Minimap Bake node.");
      error.status = 400;
      throw error;
    }
    const file = input?.file;
    if (!file?.data?.length) {
      const error = new Error("Minimap bake upload mist een bestand.");
      error.status = 400;
      throw error;
    }
    if (file.data.length > 48 * 1024 * 1024) {
      const error = new Error("Minimap bake upload is groter dan 48MB.");
      error.status = 400;
      throw error;
    }
    const ext = isPng(file.data) ? ".png" : (isWebp(file.data) ? ".webp" : null);
    if (!ext) {
      const error = new Error("Minimap bake bestandsinhoud moet PNG of WEBP zijn.");
      error.status = 400;
      throw error;
    }
    const minimapId = String(input.minimapId || node.values?.minimapId || "main_minimap").trim();
    const safeMinimapId = assetSlugForName(minimapId) || "minimap";
    const safeNodeShort = String(nodeId).replace(/[^a-z0-9]/gi, "").slice(-8) || "node";
    const timestamp = Date.now();
    const minimapBakesDir = path.join(this.assetsDir, "minimap-bakes");
    fs.mkdirSync(minimapBakesDir, { recursive: true });
    const stem = resolveStorageStem({
      preferredStem: safeMinimapId + "-" + safeNodeShort + "-" + timestamp,
      fallbackStem: "minimap-" + crypto.randomUUID().slice(0, 8),
      directory: minimapBakesDir,
      ext: ext,
      currentFilePath: null
    });
    const bakeAssetPath = assetPathForStem(this.assetsDir, "minimap-bakes", stem, ext);
    fs.writeFileSync(bakeAssetPath.filePath, file.data);
    const width = Math.max(1, Math.min(8192, Math.round(Number(input.width) || Number(input.resolution) || 0)));
    const height = Math.max(1, Math.min(8192, Math.round(Number(input.height) || Number(input.resolution) || width)));
    const bakedAt = now();
    const bakedImageUrl = bakeAssetPath.path + "?v=" + timestamp;
    const bakedBounds = input.bounds && typeof input.bounds === "object" ? input.bounds : null;
    const patch = {
      bakedImageUrl: bakedImageUrl,
      bakedImageWidth: width,
      bakedImageHeight: height,
      bakedAt: bakedAt,
      bakedWorldHash: String(input.worldHash || ""),
      bakedBounds: bakedBounds
    };
    const updatedGraph = graphRepository.updateNodeValues(nodeId, patch);
    return {
      bakedImageUrl: bakedImageUrl,
      bakedImageWidth: width,
      bakedImageHeight: height,
      bakedAt: bakedAt,
      bakedWorldHash: patch.bakedWorldHash,
      bakedBounds: bakedBounds,
      graph: updatedGraph
    };
  }

  // Stap 4 (HUD): de kaart van de wereld als tegels (puzzelstukjes) in lagen; laag 0 is het scherpst, elke laag
  // erboven heeft tegels die twee keer zo groot zijn (voor uitzoomen). De editor maakt ze met de knop BAKE.
  // Een tegel heet naar zijn vingerafdruk (sha1): een tegel die niet veranderd is, wordt niet opnieuw bewaard
  // en de browser hoeft hem niet opnieuw te laden. Upload: /api/editor/world-minimap-tiles (+ /commit);
  // de game leest de lijst via /api/game/minimap.
  saveMinimapTiles(files) {
    const entries = Object.entries(files || {});
    if (!entries.length) throw minimapError("Er zitten geen tegels in de upload.");
    const dir = path.join(this.assetsDir, "minimap-tiles");
    fs.mkdirSync(dir, { recursive: true });
    const saved = {};
    for (const [key, file] of entries) {
      if (!MINIMAP_TILE_KEY.test(key)) throw minimapError("Onbekende tegel: " + key.slice(0, 40) + ".");
      const data = file?.data;
      if (!data?.length || data.length > 4 * 1024 * 1024) throw minimapError("Tegel " + key + " is leeg of groter dan 4MB.");
      const ext = isWebp(data) ? ".webp" : (isPng(data) ? ".png" : null);
      if (!ext) throw minimapError("Tegel " + key + " moet WEBP of PNG zijn.");
      const name = crypto.createHash("sha1").update(data).digest("hex") + ext;
      const target = path.join(dir, name);
      if (!fs.existsSync(target)) fs.writeFileSync(target, data);
      saved[key] = name;
    }
    return saved;
  }

  // Maakt de nieuwe tegels in één keer actief en ruimt tegels op die niet meer gebruikt worden (en de oude foto).
  commitMinimapTiles(input) {
    const tilePx = Math.round(Number(input?.tilePx));
    const baseMeters = Number(input?.baseMeters);
    const levels = Math.round(Number(input?.levels));
    if (!(tilePx >= 64 && tilePx <= 2048)) throw minimapError("Tegelgrootte (tilePx) moet tussen 64 en 2048 liggen.");
    if (!(baseMeters >= 1 && baseMeters <= 4096)) throw minimapError("Meters per tegel (baseMeters) moet tussen 1 en 4096 liggen.");
    if (!(levels >= 1 && levels <= 10)) throw minimapError("Aantal lagen moet tussen 1 en 10 liggen.");
    const bounds = input?.bounds && typeof input.bounds === "object" ? input.bounds : null;
    const keys = ["minX", "maxX", "minZ", "maxZ"];
    if (!bounds || keys.some(function (key) { return !Number.isFinite(Number(bounds[key])); }) || Number(bounds.maxX) <= Number(bounds.minX) || Number(bounds.maxZ) <= Number(bounds.minZ)) {
      throw minimapError("De kaart mist geldige grenzen.");
    }
    const dir = path.join(this.assetsDir, "minimap-tiles");
    const tiles = {};
    const list = Object.entries(input?.tiles && typeof input.tiles === "object" ? input.tiles : {});
    if (!list.length || list.length > 50000) throw minimapError("De kaart heeft geen of te veel tegels.");
    for (const [key, name] of list) {
      const match = MINIMAP_TILE_KEY.exec(key);
      if (!match || Number(match[1]) >= levels) throw minimapError("Onbekende tegel: " + String(key).slice(0, 40) + ".");
      if (!MINIMAP_TILE_NAME.test(String(name)) || !fs.existsSync(path.join(dir, String(name)))) throw minimapError("Tegel " + key + " is niet geüpload.");
      tiles[key] = String(name);
    }
    const manifest = {
      version: 1,
      baseUrl: "/assets/minimap-tiles/",
      tilePx,
      baseMeters,
      levels,
      bounds: { minX: Number(bounds.minX), maxX: Number(bounds.maxX), minZ: Number(bounds.minZ), maxZ: Number(bounds.maxZ) },
      // Kevin 24-11: de binnenruimtes (ver weg) met eigen tegels; de game toont ze als je binnen bent.
      extraBounds: (Array.isArray(input?.extraBounds) ? input.extraBounds : []).slice(0, 200).filter(function (box) {
        return box && keys.every(function (key) { return Number.isFinite(Number(box[key])); }) && Number(box.maxX) > Number(box.minX) && Number(box.maxZ) > Number(box.minZ);
      }).map(function (box) { return { minX: Number(box.minX), maxX: Number(box.maxX), minZ: Number(box.minZ), maxZ: Number(box.maxZ) }; }),
      tiles,
      // Kevin 24-11: vingerafdruk per tegel; de volgende BAKE maakt alleen tegels met een andere opnieuw.
      tileSigs: input?.tileSigs && typeof input.tileSigs === "object" ? Object.fromEntries(Object.entries(input.tileSigs)
        .filter(function (pair) { return Object.prototype.hasOwnProperty.call(tiles, pair[0]) && /^[0-9a-f]{16}$/.test(String(pair[1])); })) : null,
      buildId: String(input.buildId || "").slice(0, 120) || null,
      // Vingerafdruk van de wereld (grond, terrein, water, modellen) toen de kaart gebakken werd; zo ziet de editor
      // na SAVE TO GAME of de kaart verouderd is. De server vult hem in, niet de browser.
      mapHash: /^[0-9a-f]{40}$/.test(String(input.mapHash || "")) ? String(input.mapHash) : null,
      bakedAt: now()
    };
    const file = path.join(dir, "manifest.json");
    fs.writeFileSync(file + ".tmp", JSON.stringify(manifest));
    fs.renameSync(file + ".tmp", file);
    const used = new Set(Object.values(tiles));
    let removed = 0;
    for (const name of fs.readdirSync(dir)) {
      if (MINIMAP_TILE_NAME.test(name) && !used.has(name)) {
        try { fs.unlinkSync(path.join(dir, name)); removed += 1; } catch {}
      }
    }
    // De oude losse foto (ronde 3) is vervangen door de tegels.
    const oldDir = path.join(this.assetsDir, "minimap-bakes");
    if (fs.existsSync(oldDir)) {
      for (const name of fs.readdirSync(oldDir)) {
        if (/^world-\d+\.(webp|png)$/.test(name) || name === "world-minimap.json") {
          try { fs.unlinkSync(path.join(oldDir, name)); } catch {}
        }
      }
    }
    return { tiles: list.length, unique: used.size, removed, levels, bakedAt: manifest.bakedAt };
  }

  // Wereld tekenen (ronde 1): de hoogte van de grond in vakken van 64 x 64 m (8450 bytes per vak). Net als de
  // kaarttegels heet elk vak naar zijn vingerafdruk (sha1): wat niet veranderd is, wordt niet opnieuw bewaard.
  // Oude vakken blijven staan (een oudere build kan ze nog gebruiken). Upload: /api/editor/terrain-chunks.
  saveTerrainChunks(files) {
    const entries = Object.entries(files || {});
    if (!entries.length) throw minimapError("Er zitten geen terreinvakken in de upload.");
    if (entries.length > 4096) throw minimapError("Te veel terreinvakken in één upload.");
    const dir = path.join(this.assetsDir, "terrain");
    fs.mkdirSync(dir, { recursive: true });
    const saved = {};
    for (const [key, file] of entries) {
      if (!parseTerrainChunkKey(key)) throw minimapError("Onbekend terreinvak: " + String(key).slice(0, 40) + ".");
      const data = file?.data;
      if (!data || data.length !== TERRAIN_CHUNK_BYTES) throw minimapError("Terreinvak " + key + " heeft niet de goede grootte.");
      const sha1 = crypto.createHash("sha1").update(data).digest("hex");
      const target = path.join(dir, sha1 + ".bin");
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target + ".tmp", data);
        fs.renameSync(target + ".tmp", target);
      }
      saved[key] = sha1;
    }
    return saved;
  }

  // Ronde 2: de verf van de grond per vak, als PNG (RGB, 129 x 129, 8-bit). Ook naar vingerafdruk (sha1).
  // De server leest de verf niet (lopen hangt er niet van af); hij controleert alleen dat het zo'n plaatje is.
  saveTerrainPaint(files) {
    const entries = Object.entries(files || {});
    if (!entries.length) throw minimapError("Er zit geen verf in de upload.");
    if (entries.length > 4096) throw minimapError("Te veel verfvakken in één upload.");
    const dir = path.join(this.assetsDir, "terrain");
    fs.mkdirSync(dir, { recursive: true });
    const saved = {};
    for (const [key, file] of entries) {
      if (!parseTerrainChunkKey(key)) throw minimapError("Onbekend verfvak: " + String(key).slice(0, 40) + ".");
      const data = file?.data;
      const ok = data && data.length >= 33 && data.length <= 262144 && isPng(data) && data.slice(12, 16).toString("latin1") === "IHDR"
        && data.readUInt32BE(16) === TERRAIN_PAINT_VERTS && data.readUInt32BE(20) === TERRAIN_PAINT_VERTS && data[24] === 8 && data[25] === 2;
      if (!ok) throw minimapError("Verfvak " + key + " is geen goede verf-PNG (129 x 129, RGB).");
      const sha1 = crypto.createHash("sha1").update(data).digest("hex");
      const target = path.join(dir, sha1 + ".png");
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target + ".tmp", data);
        fs.renameSync(target + ".tmp", target);
      }
      saved[key] = sha1;
    }
    return saved;
  }

  // Leest één vak (voor de server: lopen en objecten optillen). Vakken veranderen nooit, dus de cache blijft goed.
  readTerrainChunk(sha1) {
    const name = String(sha1 || "");
    if (!TERRAIN_CHUNK_SHA_PATTERN.test(name)) return null;
    if (!this.terrainChunkCache) this.terrainChunkCache = new Map();
    if (this.terrainChunkCache.has(name)) return this.terrainChunkCache.get(name);
    let chunk = null;
    try { chunk = decodeTerrainChunk(fs.readFileSync(path.join(this.assetsDir, "terrain", name + ".bin"))); } catch { chunk = null; }
    if (this.terrainChunkCache.size > 20000) this.terrainChunkCache.clear();
    this.terrainChunkCache.set(name, chunk);
    return chunk;
  }

  terrainChunkExists(sha1) {
    const name = String(sha1 || "");
    return TERRAIN_CHUNK_SHA_PATTERN.test(name) && fs.existsSync(path.join(this.assetsDir, "terrain", name + ".bin"));
  }

  minimapTiles() {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(this.assetsDir, "minimap-tiles", "manifest.json"), "utf8"));
      return manifest && manifest.tiles ? manifest : null;
    } catch {
      return null;
    }
  }

  usageForAsset(id, graphRepository) {
    const asset = this.get(id);
    if (!asset) {
      const error = new Error("Asset bestaat niet.");
      error.status = 404;
      throw error;
    }
    if (this.documents) return collectDocumentAssetUsage(this.documents.activeDocuments(), id);
    const graph = graphRepository && typeof graphRepository.getGraph === "function" ? graphRepository.getGraph() : null;
    if (!graph) return [];
    return collectAssetUsage(graph, id);
  }

  deleteAsset(id, graphRepository) {
    const row = this.db.prepare("SELECT * FROM asset_library WHERE id = ?").get(id);
    if (!row) {
      const error = new Error("Asset bestaat niet.");
      error.status = 404;
      throw error;
    }
    const usage = this.usageForAsset(id, graphRepository);
    if (usage.length > 0) {
      const error = new Error("Asset wordt nog gebruikt.");
      error.status = 409;
      error.usage = usage;
      throw error;
    }
    const result = this.db.prepare("DELETE FROM asset_library WHERE id = ?").run(id);
    if (result.changes === 0) {
      const error = new Error("Asset bestaat niet.");
      error.status = 404;
      throw error;
    }
    removeAssetFiles(this.assetsDir, row);
    return this.list();
  }

  replaceAssetReferences(oldAssetId, newAssetId, graphRepository, actor = null) {
    const sourceAssetId = String(oldAssetId || "").trim();
    const replacementAssetId = String(newAssetId || "").trim();
    if (!sourceAssetId) {
      const error = new Error("Bron asset is verplicht.");
      error.status = 400;
      throw error;
    }
    if (!replacementAssetId) {
      const error = new Error("Vervangende asset is verplicht.");
      error.status = 400;
      throw error;
    }
    const oldAsset = this.get(sourceAssetId);
    if (!oldAsset) {
      const error = new Error("Asset bestaat niet.");
      error.status = 404;
      throw error;
    }
    const replacementAsset = this.get(replacementAssetId);
    if (!replacementAsset) {
      const error = new Error("Vervangende asset bestaat niet.");
      error.status = 404;
      throw error;
    }
    if (sourceAssetId === replacementAssetId) {
      const error = new Error("Vervangen door dezelfde asset is niet toegestaan.");
      error.status = 400;
      throw error;
    }
    if (this.documents) {
      if (oldAsset.assetType !== replacementAsset.assetType) {
        const error = new Error("Kies een vervangende asset van hetzelfde type.");
        error.status = 400;
        throw error;
      }
      const commands = new CommandService(this.db, { documents: this.documents });
      this.db.exec("BEGIN IMMEDIATE");
      let usage;
      try {
        const documents = this.documents.activeDocuments();
        usage = collectDocumentAssetUsage(documents, sourceAssetId);
        for (const doc of documents) {
          const entries = usage.filter((entry) => entry.docKey === doc.docKey);
          if (!entries.length) continue;
          const body = structuredClone(doc.body);
          for (const entry of entries) {
            const path = entry.fieldKey.split(".");
            const key = path.pop();
            const parent = path.reduce((value, part) => value[part], body);
            parent[key] = Array.isArray(parent[key])
              ? parent[key].map((id) => id === sourceAssetId ? replacementAssetId : id)
              : replacementAssetId;
          }
          commands.apply({ command: "update", docKey: doc.docKey, expectedRevision: doc.revision, body }, actor, now());
        }
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
      return { replaced: usage, assets: this.list(), documentsUpdated: true };
    }
    const graph = graphRepository && typeof graphRepository.getGraph === "function" ? graphRepository.getGraph() : null;
    if (!graph) {
      const error = new Error("Graph repository ontbreekt.");
      error.status = 500;
      throw error;
    }
    const usage = collectAssetUsage(graph, sourceAssetId);
    if (!usage.length) {
      return { replaced: [], graph: graph, assets: this.list() };
    }
    const nodeTypes = graph.nodeTypes || NODE_TYPES;
    const incompatible = usage.filter(function (entry) {
      const field = nodeTypes?.[entry.nodeType]?.fields?.[entry.fieldKey];
      return !field || field.type !== "asset" || !Array.isArray(field.assetTypes) || !field.assetTypes.includes(replacementAsset.assetType);
    });
    if (incompatible.length) {
      const error = new Error("Vervangende asset is niet compatibel met alle verwijzingen.");
      error.status = 400;
      error.details = { incompatible: incompatible };
      throw error;
    }
    const nodeMap = new Map((graph.nodes || []).map(function (node) { return [node.id, node]; }));
    const updates = new Map();
    for (const entry of usage) {
      const node = nodeMap.get(entry.nodeId);
      if (!node) continue;
      const patch = updates.get(node.id) || {};
      patch[entry.fieldKey] = replacementAsset.id;
      updates.set(node.id, patch);
    }
    if (!updates.size) {
      return { replaced: [], graph: graph, assets: this.list() };
    }
    const updateNode = this.db.prepare("UPDATE editor_nodes SET values_json = ?, updated_at = ? WHERE id = ?");
    this.db.exec("BEGIN");
    try {
      for (const [nodeId, patch] of updates.entries()) {
        const node = nodeMap.get(nodeId);
        if (!node) continue;
        const currentValues = node.values && typeof node.values === "object" ? node.values : defaultValuesForType(node.type);
        const cleanValues = cleanValuesForType(node.type, patch, currentValues, NODE_TYPES);
        updateNode.run(JSON.stringify(cleanValues), now(), nodeId);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    if (graphRepository && typeof graphRepository.clearDraftWorld === "function") {
      graphRepository.clearDraftWorld();
    }
    return { replaced: usage, graph: graphRepository.getGraph(), assets: this.list() };
  }

  updateStoredAssetPaths(assetId, sourcePath, thumbnailPath, oldSourcePath = null) {
    const draftRow = this.db.prepare("SELECT world_json FROM draft_world_state WHERE id = 1").get();
    if (draftRow) {
      const draftWorld = updateWorldAssetPaths(draftRow.world_json, assetId, sourcePath, thumbnailPath, oldSourcePath);
      if (draftWorld) {
        this.db.prepare("UPDATE draft_world_state SET world_json = ?, updated_at = ? WHERE id = 1")
          .run(JSON.stringify(draftWorld), now());
      }
    }
    const publishedRow = this.db.prepare("SELECT world_json FROM published_world_state WHERE id = 1").get();
    if (publishedRow) {
      const publishedWorld = updateWorldAssetPaths(publishedRow.world_json, assetId, sourcePath, thumbnailPath, oldSourcePath);
      if (publishedWorld) {
        this.db.prepare("UPDATE published_world_state SET world_json = ? WHERE id = 1")
          .run(JSON.stringify(publishedWorld));
      }
    }
  }

  manifestForIds(ids) {
    const seen = new Set();
    const manifest = [];
    for (const id of ids) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const asset = this.get(id);
      if (asset) manifest.push(asset);
    }
    return manifest;
  }
}

function toAsset(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    assetType: row.asset_type,
    sourcePath: row.source_path,
    thumbnailPath: row.thumbnail_path || null,
    originalFileName: row.original_filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    metadata: normalizeAssetMetadata(row),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function requiredText(value, label, maxLength) {
  const text = String(value === null || value === undefined ? "" : value).trim();
  if (!text) {
    const error = new Error(label + " is verplicht.");
    error.status = 400;
    throw error;
  }
  if (text.length > maxLength) {
    const error = new Error(label + " is maximaal " + maxLength + " tekens.");
    error.status = 400;
    throw error;
  }
  return text;
}

export function collectDocumentAssetUsage(documents, assetId) {
  const usage = [];
  for (const doc of documents) {
    if (doc.archived) continue;
    const definition = CANONICAL_KINDS[doc.kind];
    const visit = function (value, path = []) {
      if (!value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        const fieldPath = path.concat(key);
        const field = definition?.fields?.[key];
        if ((field?.type === "asset" || field?.type === "assetList" || /assetIds?$/i.test(key))
            && (child === assetId || (Array.isArray(child) && child.includes(assetId)))) {
          usage.push({ docKey: doc.docKey, nodeTitle: doc.body.displayName || definition?.label || doc.docKey,
            nodeType: doc.kind, nodeLabel: definition?.label || doc.kind,
            fieldKey: fieldPath.join("."), fieldLabel: field?.label || fieldPath.join(" · ") });
        } else if (child && typeof child === "object") visit(child, fieldPath);
      }
    };
    visit(doc.body);
  }
  return usage;
}

function collectAssetUsage(graph, assetId) {
  const usage = [];
  const nodeTypes = graph?.nodeTypes || NODE_TYPES;
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  for (const node of nodes) {
    const definition = nodeTypes?.[node.type];
    if (!definition?.fields) continue;
    for (const [fieldKey, field] of Object.entries(definition.fields)) {
      if (field.type !== "asset") continue;
      if (node.values?.[fieldKey] !== assetId) continue;
      usage.push({
        nodeId: node.id,
        nodeTitle: node.title,
        nodeType: node.type,
        nodeLabel: definition.label,
        fieldKey: fieldKey,
        fieldLabel: field.label
      });
    }
  }
  return usage;
}

function removeAssetFiles(assetsDir, row) {
  const candidates = new Set([row?.source_path, row?.thumbnail_path]);
  for (const assetPath of candidates) {
    const filePath = safeUploadFilePath(assetsDir, assetPath);
    if (!filePath) continue;
    try {
      fs.unlinkSync(filePath);
    } catch {}
  }
}

function safeUploadFilePath(assetsDir, assetPath) {
  if (typeof assetPath !== "string" || !assetPath.startsWith("/assets/")) return null;
  const filePath = path.resolve(assetsDir, assetPath.slice("/assets/".length));
  const relative = path.relative(assetsDir, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return filePath;
}

function isCurrentThumbnail(row, assetsDir) {
  const metadata = parseJson(row?.metadata_json, {});
  if (metadata.thumbnailVersion !== ASSET_THUMBNAIL_VERSION
      || metadata.thumbnailWidth !== ASSET_THUMBNAIL_SIZE
      || metadata.thumbnailHeight !== ASSET_THUMBNAIL_SIZE
      || metadata.thumbnailFormat !== "webp") return false;
  const thumbnailPath = String(row?.thumbnail_path || "");
  if (!thumbnailPath.startsWith("/assets/thumbnails/") || path.extname(thumbnailPath).toLowerCase() !== ".webp") return false;
  const filePath = safeUploadFilePath(assetsDir, thumbnailPath);
  return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).size > 0);
}

function thumbnailReadyMetadata(result = {}) {
  let thumbnailBytes = null;
  try {
    if (result.filePath) thumbnailBytes = fs.statSync(result.filePath).size;
  } catch {}
  return {
    thumbnailStatus: "ready",
    thumbnailError: null,
    thumbnailStartedAt: result.startedAt || null,
    thumbnailFinishedAt: result.finishedAt || now(),
    thumbnailDurationMs: Number.isFinite(Number(result.durationMs)) ? Number(result.durationMs) : null,
    thumbnailVersion: ASSET_THUMBNAIL_VERSION,
    thumbnailWidth: ASSET_THUMBNAIL_SIZE,
    thumbnailHeight: ASSET_THUMBNAIL_SIZE,
    thumbnailFormat: "webp",
    thumbnailBytes: thumbnailBytes
  };
}

function removeSupersededThumbnail(assetsDir, row, nextThumbnailPath) {
  const previousPath = String(row?.thumbnail_path || "");
  if (!previousPath || previousPath === row?.source_path || previousPath === nextThumbnailPath) return;
  const previousFilePath = safeUploadFilePath(assetsDir, previousPath);
  if (!previousFilePath) return;
  try { fs.unlinkSync(previousFilePath); } catch {}
}

async function generateImageThumbnail({ assetsDir, thumbnailStem, sourceFilePath }) {
  const startedAt = performance.now();
  const startedAtIso = now();
  const thumbnailsDir = path.join(assetsDir, "thumbnails");
  const resolvedStem = String(thumbnailStem || "").trim();
  const thumbnailPath = "/assets/thumbnails/" + resolvedStem + ".webp";
  const finalFilePath = path.join(thumbnailsDir, resolvedStem + ".webp");
  const temporaryFilePath = path.join(thumbnailsDir, resolvedStem + ".tmp.webp");
  fs.mkdirSync(thumbnailsDir, { recursive: true });
  fs.rmSync(temporaryFilePath, { force: true });
  try {
    const result = await runProcess("convert", [
      sourceFilePath,
      "-auto-orient",
      "-thumbnail", ASSET_THUMBNAIL_SIZE + "x" + ASSET_THUMBNAIL_SIZE + ">",
      "-background", "none",
      "-gravity", "center",
      "-extent", ASSET_THUMBNAIL_SIZE + "x" + ASSET_THUMBNAIL_SIZE,
      "-strip",
      "-quality", String(ASSET_THUMBNAIL_QUALITY),
      "-define", "webp:method=6",
      temporaryFilePath
    ], { timeoutMs: ASSET_THUMBNAIL_TIMEOUT_MS });
    if (result.code !== 0 || result.timedOut || !fs.existsSync(temporaryFilePath) || fs.statSync(temporaryFilePath).size < 1) {
      throw new Error(result.timedOut
        ? "Afbeelding-thumbnail duurde te lang."
        : ((result.stderr || "").trim() || "Afbeelding-thumbnail generatie mislukt."));
    }
    fs.rmSync(finalFilePath, { force: true });
    fs.renameSync(temporaryFilePath, finalFilePath);
    return {
      thumbnailPath: thumbnailPath,
      filePath: finalFilePath,
      durationMs: timingNumber(startedAt),
      startedAt: startedAtIso,
      finishedAt: now()
    };
  } finally {
    fs.rmSync(temporaryFilePath, { force: true });
  }
}

async function generateGlbThumbnail({ rootDir, assetsDir, scriptPath, thumbnailStem, sourceFilePath, strict }) {
  const startedAt = performance.now();
  const thumbnailsDir = path.join(assetsDir, "thumbnails");
  const resolvedStem = String(thumbnailStem || "").trim();
  const thumbnailPath = "/assets/thumbnails/" + resolvedStem + ".webp";
  const finalFilePath = path.join(thumbnailsDir, resolvedStem + ".webp");
  const temporaryFilePath = path.join(thumbnailsDir, resolvedStem + ".tmp.webp");
  fs.mkdirSync(thumbnailsDir, { recursive: true });
  fs.rmSync(temporaryFilePath, { force: true });
  fs.rmSync(finalFilePath, { force: true });
  const env = Object.assign({}, process.env, {
    GLB_THUMBNAIL_STRICT: strict ? "1" : "0",
    GLB_THUMBNAIL_SIZE: String(ASSET_THUMBNAIL_SIZE),
    GLB_THUMBNAIL_QUALITY: String(ASSET_THUMBNAIL_QUALITY / 100)
  });
  console.info("[timing] thumbnail generation start stem=" + resolvedStem);
  try {
    const result = await runProcess("sh", [scriptPath, sourceFilePath, temporaryFilePath], { cwd: rootDir, env: env, timeoutMs: GLB_THUMBNAIL_HARD_LIMIT_MS });
    const stalled = result.timedOut || /THUMBNAIL_WATCHDOG/.test(result.stderr || "");
    // Killed (signal/OOM), stalled or a network hiccup: worth another try later.
    const retryable = stalled || GLB_THUMBNAIL_RETRYABLE_EXIT_CODES.has(result.code) || GLB_THUMBNAIL_NETWORK_ERROR.test(result.stderr || "");
    if (stalled) {
      return {
        status: "failed",
        thumbnailPath: null,
        error: "Thumbnail bleef hangen (netwerk of browser reageerde niet) en is gestopt."
      };
    }
    if (result.code === 0 && fs.existsSync(temporaryFilePath)) {
      fs.renameSync(temporaryFilePath, finalFilePath);
      return {
        status: "ready",
        thumbnailPath: thumbnailPath,
        error: null
      };
    }
    if (result.code === 0) {
      return {
        status: "skipped",
        thumbnailPath: null,
        error: null
      };
    }
    return {
      status: "failed",
      thumbnailPath: null,
      error: shortThumbnailErrorMessage((result.stderr || "").trim() || (retryable ? "Thumbnailproces werd gestopt." : "GLB thumbnail generatie mislukt."))
    };
  } catch (error) {
    return {
      status: "failed",
      thumbnailPath: null,
      error: shortThumbnailErrorMessage(error && error.message ? error.message : "GLB thumbnail generatie mislukt.")
    };
  } finally {
    fs.rmSync(temporaryFilePath, { force: true });
    logTiming("thumbnail generation end", startedAt, "stem=" + resolvedStem);
  }
}

function shortThumbnailErrorMessage(message) {
  const text = String(message === null || message === undefined ? "" : message).trim().replace(/\s+/g, " ");
  if (!text) return "Thumbnail generatie mislukt.";
  return text.length > 180 ? text.slice(0, 177) + "..." : text;
}

function runProcess(command, args, options) {
  return new Promise(function (resolve, reject) {
    const timeoutMs = Math.max(0, Number(options?.timeoutMs) || 0);
    // With a time limit the child gets its own process group, so a timeout can
    // stop the whole tree (sh, xvfb-run, Xvfb, node, Chrome) at once.
    const child = spawn(command, args, {
      cwd: options?.cwd,
      env: options?.env,
      stdio: ["ignore", "ignore", "pipe"],
      detached: timeoutMs > 0
    });
    let stderr = "";
    let timedOut = false;
    let closed = false;
    const stopTree = function (signal) {
      try {
        process.kill(-child.pid, signal);
      } catch {
        try { child.kill(signal); } catch {}
      }
    };
    const timer = timeoutMs > 0 ? setTimeout(function () {
      timedOut = true;
      stopTree("SIGTERM");
      setTimeout(function () { if (!closed) stopTree("SIGKILL"); }, 3000).unref();
    }, timeoutMs) : null;
    child.stderr.on("data", function (data) {
      stderr += data.toString("utf8");
    });
    child.on("error", function (error) {
      if (timer) clearTimeout(timer);
      reject(error);
    });
    child.on("close", function (code) {
      closed = true;
      if (timer) clearTimeout(timer);
      resolve({ code: code === null ? -1 : code, stderr: stderr, timedOut: timedOut });
    });
  });
}

function isTruthyEnv(value) {
  const text = String(value || "").trim().toLowerCase();
  return text === "1" || text === "true" || text === "yes" || text === "on";
}

function parseJson(value, fallback) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function metadataFromGlb(data) {
  if (!data || data.length < 20) {
    const error = new Error("GLB bestand is te klein.");
    error.status = 400;
    throw error;
  }
  if (data.slice(0, 4).toString("utf8") !== "glTF" || data.readUInt32LE(4) !== 2) {
    const error = new Error("GLB header is ongeldig.");
    error.status = 400;
    throw error;
  }
  const declaredLength = data.readUInt32LE(8);
  if (declaredLength > data.length) {
    const error = new Error("GLB lengte klopt niet.");
    error.status = 400;
    throw error;
  }
  const json = parseGlbJsonChunk(data);
  const animations = Array.isArray(json.animations) ? json.animations.map(function (animation, index) {
    return { name: animationName(animation?.name, index), index: index };
  }) : [];
  return {
    animationCount: animations.length,
    animations: animations,
    defaultAnimation: defaultAnimationFromAnimations(animations)
  };
}

function parseGlbJsonChunk(data) {
  let offset = 12;
  while (offset + 8 <= data.length) {
    const chunkLength = data.readUInt32LE(offset);
    const chunkType = data.slice(offset + 4, offset + 8).toString("utf8");
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkEnd > data.length) break;
    if (chunkType === "JSON") {
      const text = data.slice(chunkStart, chunkEnd).toString("utf8").trim();
      if (!text) break;
      try {
        return JSON.parse(text);
      } catch {
        const error = new Error("GLB JSON chunk is ongeldig.");
        error.status = 400;
        throw error;
      }
    }
    offset = chunkEnd;
  }
  const error = new Error("GLB JSON chunk ontbreekt.");
  error.status = 400;
  throw error;
}

function animationName(name, index) {
  const trimmed = String(name || "").trim();
  return trimmed || "Animation " + (index + 1);
}

function defaultAnimationFromAnimations(animations) {
  if (!animations.length) return null;
  const idle = animations.find(function (animation) {
    return String(animation.name || "").toLowerCase().includes("idle");
  });
  return (idle || animations[0]).name || null;
}

function inferType(ext) {
  if (extensionsByType.model.has(ext)) return "model";
  if (extensionsByType.texture.has(ext)) return "texture";
  if (extensionsByType.audio.has(ext)) return "audio";
  if (extensionsByType.data.has(ext)) return "data";
  return "";
}

function validateUpload({ assetType, ext, file }) {
  const errors = [];
  if (!allowedAssetTypes.has(assetType)) errors.push("Asset type is ongeldig.");
  if (!extensionsByType[assetType]?.has(ext)) errors.push("Bestandstype " + ext + " past niet bij asset type " + assetType + ".");
  if (file.data.length > 80 * 1024 * 1024) errors.push("Upload is groter dan 80MB.");
  if (!hasValidSignature(assetType, ext, file.data)) errors.push("Bestandsinhoud matcht het verwachte formaat niet.");
  if (errors.length) {
    const error = new Error(errors.join(" "));
    error.status = 400;
    throw error;
  }
}

function hasValidSignature(assetType, ext, data) {
  if (assetType === "model") return data.length >= 12 && data.slice(0, 4).toString("utf8") === "glTF" && data.readUInt32LE(4) === 2;
  if (assetType === "texture" || assetType === "image") return isPng(data) || isJpeg(data) || isWebp(data);
  if (assetType === "data") {
    try { JSON.parse(data.toString("utf8")); return true; } catch { return false; }
  }
  if (assetType === "audio") return data.length > 8;
  return false;
}

function isPng(data) {
  return data.length > 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
}

function isJpeg(data) {
  return data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
}

function isWebp(data) {
  return data.length > 12 && data.slice(0, 4).toString("utf8") === "RIFF" && data.slice(8, 12).toString("utf8") === "WEBP";
}

// Read references once for the whole library, including nested asset lists and
// the asset manifests of the published world and its zone packages.
export function collectReferencedAssetIds(value, ids = new Set(), fields = {}) {
  if (!value || typeof value !== "object") return ids;
  for (const [key, child] of Object.entries(value)) {
    if (/assetIds?$/i.test(key) || ["asset", "assetList"].includes(fields[key]?.type)) {
      for (const id of Array.isArray(child) ? child : [child]) {
        if (typeof id === "string" && id) ids.add(id);
      }
    } else if (key === "assets" && Array.isArray(child)) {
      for (const asset of child) if (asset?.id) ids.add(asset.id);
    }
    if (child && typeof child === "object") collectReferencedAssetIds(child, ids, fields);
  }
  return ids;
}

// Enemy/resource models are rendered by the actor service, outside world.assets.
// Only follow definitions that have a spawn (including quest-triggered enemies).
export function collectPlacedActorAssetIds(build, ids = new Set()) {
  const actors = build?.actors;
  if (!actors) return ids;
  for (const spawn of actors.spawns || []) collectReferencedAssetIds(actors.archetypes?.[spawn.actorId], ids);
  for (const spawn of actors.resourceSpawns || []) collectReferencedAssetIds(actors.resources?.[spawn.resourceId], ids);
  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (value.actorId || value.actorRef) collectReferencedAssetIds(actors.archetypes?.[value.actorId || value.actorRef], ids);
    for (const child of Object.values(value)) if (child && typeof child === "object") visit(child);
  }
  visit(build.game?.quests);
  return ids;
}
