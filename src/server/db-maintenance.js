// Kevin 11-12 (database 2,67 GB, back-up een kwartier): de server ruimt nu zelf op, in kleine stukjes zodat de game
// nooit lang stilstaat. Kevin koos "alles volgens advies":
//   - verbindingslog (player_connection_events) en spellog (gameplay_events): ouder dan 30 dagen weg (worden nergens gelezen)
//   - buit-claims (actor_loot_claims): ouder dan 30 dagen weg (claimKey bevat de oplopende occurrence, dus veilig)
//   - publicatiegeschiedenis: nieuwste 20 bewaren
//   - builds (DB-regel + map op schijf): actieve + nieuwste 20 + waar nog naar verwezen wordt; losse mappen zonder regel ook weg
//   - economie (economy_ledger) blijft staan: dat is de geldadministratie
// Daarna wordt vrije ruimte teruggegeven aan de schijf (alleen als auto_vacuum = INCREMENTAL, zie scripts/compact-db.js).
import fs from "node:fs";
import path from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;
const BUILD_ID_PATTERN = /^b_[0-9a-f]{24}$/;

export const DB_MAINTENANCE_DEFAULTS = Object.freeze({
  logKeepDays: 30,
  claimKeepDays: 30,
  publishHistoryKeep: 20,
  buildKeep: 20,
  batch: 1000,
  buildBatch: 25,
  vacuumPages: 2000,
  orphanBuildMinAgeMs: 60 * 60 * 1000,
  pauseMs: 50
});

const OLD_ROW_TABLES = [
  { table: "player_connection_events", column: "created_at", keep: "logKeepDays" },
  { table: "gameplay_events", column: "occurred_at", keep: "logKeepDays" },
  { table: "actor_loot_claims", column: "claimed_at", keep: "claimKeepDays" }
];

// Builds waar nog naar verwezen wordt (terugzetten, huidige wereld) blijven altijd staan.
const BUILD_REFERENCES = [
  ["authoring_release", "active_build_id"],
  ["publish_history", "build_id"],
  ["draft_world_state", "build_id"],
  ["published_world_state", "build_id"]
];

function hasColumn(db, table, column) {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(table);
  if (!exists) return false;
  return db.prepare('PRAGMA table_info("' + table + '")').all().some((row) => row.name === column);
}

export function deleteOldRows(db, spec, cutoffIso, batch) {
  if (!hasColumn(db, spec.table, spec.column)) return 0;
  return Number(db.prepare(
    `DELETE FROM ${spec.table} WHERE rowid IN (SELECT rowid FROM ${spec.table} WHERE ${spec.column} < ? LIMIT ?)`
  ).run(cutoffIso, batch).changes);
}

export function prunePublishHistory(db, keep) {
  if (!hasColumn(db, "publish_history", "published_at")) return 0;
  return Number(db.prepare(`
    DELETE FROM publish_history WHERE id IN (
      SELECT id FROM publish_history ORDER BY published_at DESC, id DESC LIMIT -1 OFFSET ?
    )
  `).run(keep).changes);
}

function keptBuildIds(db, keep) {
  const kept = new Set();
  for (const [table, column] of BUILD_REFERENCES) {
    if (!hasColumn(db, table, column)) continue;
    for (const row of db.prepare(`SELECT DISTINCT ${column} AS id FROM ${table} WHERE ${column} IS NOT NULL`).all()) kept.add(row.id);
  }
  for (const row of db.prepare("SELECT build_id FROM authoring_builds ORDER BY created_at DESC, build_id LIMIT ?").all(keep)) kept.add(row.build_id);
  return kept;
}

// Eerst de DB-regel weg, dan de map: gaat de map mis, dan blijft er hooguit een losse map over (volgende ronde weg).
export function pruneBuilds(db, buildsRoot, options) {
  if (!hasColumn(db, "authoring_builds", "build_id")) return 0;
  const kept = keptBuildIds(db, options.buildKeep);
  const known = new Set(db.prepare("SELECT build_id FROM authoring_builds").all().map((row) => row.build_id));
  let removed = 0;
  const deleteRow = db.prepare("DELETE FROM authoring_builds WHERE build_id = ?");
  for (const buildId of known) {
    if (removed >= options.buildBatch) return removed;
    if (kept.has(buildId) || !BUILD_ID_PATTERN.test(buildId)) continue;
    deleteRow.run(buildId);
    if (buildsRoot) fs.rmSync(path.join(buildsRoot, buildId), { recursive: true, force: true });
    removed += 1;
  }
  // Losse mappen zonder DB-regel (bv. publicatie die halverwege stopte). Alleen oude mappen met een echte build-naam.
  if (!buildsRoot || !fs.existsSync(buildsRoot)) return removed;
  const now = Date.now();
  for (const entry of fs.readdirSync(buildsRoot, { withFileTypes: true })) {
    if (removed >= options.buildBatch) return removed;
    if (!entry.isDirectory() || !BUILD_ID_PATTERN.test(entry.name) || known.has(entry.name) || kept.has(entry.name)) continue;
    const dir = path.join(buildsRoot, entry.name);
    if (now - fs.statSync(dir).mtimeMs < options.orphanBuildMinAgeMs) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}

// Geeft lege pagina's terug aan de schijf. Doet niets zolang de DB nog niet compact gemaakt is (auto_vacuum NONE).
export function freePages(db, pages) {
  if (Number(db.prepare("PRAGMA auto_vacuum").get().auto_vacuum) !== 2) return 0;
  const before = Number(db.prepare("PRAGMA freelist_count").get().freelist_count);
  if (!before) return 0;
  db.exec("PRAGMA incremental_vacuum(" + Math.max(1, Math.floor(pages)) + ");");
  return before - Number(db.prepare("PRAGMA freelist_count").get().freelist_count);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createDbMaintenance(db, options = {}) {
  const o = Object.assign({}, DB_MAINTENANCE_DEFAULTS, options);
  let running = false;
  return {
    options: o,
    // Een hele ronde, in stukjes met een korte pauze ertussen. Geeft terug wat er weg is.
    async runCycle(now = Date.now()) {
      if (running) return { skipped: true, total: 0 };
      running = true;
      const summary = { total: 0 };
      const repeat = async (name, step) => {
        let count = 0;
        for (;;) {
          const done = step();
          count += done;
          if (!done) break;
          await pause(o.pauseMs);
        }
        if (count) { summary[name] = count; summary.total += count; }
      };
      try {
        for (const spec of OLD_ROW_TABLES) {
          const cutoff = new Date(now - o[spec.keep] * DAY_MS).toISOString();
          await repeat(spec.table, () => deleteOldRows(db, spec, cutoff, o.batch));
        }
        await repeat("publish_history", () => prunePublishHistory(db, o.publishHistoryKeep));
        await repeat("builds", () => pruneBuilds(db, o.buildsRoot, o));
        await repeat("free_pages", () => freePages(db, o.vacuumPages));
        return summary;
      } finally {
        running = false;
      }
    }
  };
}
