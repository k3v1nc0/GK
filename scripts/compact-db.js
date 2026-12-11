// Kevin 11-12: de database was 2,67 GB terwijl er maar ~207 MB echte data in zat (92% lege ruimte van gewiste
// regels). Dit script haalt die lege ruimte er eenmalig uit en zet "incremental auto_vacuum" aan, zodat de server
// voortaan zelf lege ruimte kan vrijgeven.
//
// Standaard alleen meten (dry-run). Met --apply (alleen als de service gestopt is):
//   1. WAL leegschrijven.
//   2. Veiligheidskopie: VACUUM INTO <map>/database-voor-compact-<tijd>.sqlite (compacte, volledige kopie).
//      Kopie moet integrity_check "ok" geven en exact dezelfde aantallen regels per tabel hebben.
//   3. In de echte DB: auto_vacuum = INCREMENTAL + VACUUM. Daarna weer integrity_check + aantallen vergelijken.
// Builds en assets veranderen niet; de kopie van stap 2 is dus genoeg om terug te zetten.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { resolveDatabasePath } from "../src/server/db.js";
import { loadEnvFile } from "../src/server/env.js";

const SERVICE_NAME = "gk-real-node-editor.service";
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function usage() {
  return "Gebruik: sh scripts/run-node24.sh scripts/compact-db.js [--apply] [--db /pad/database.sqlite] [--backup-dir /pad/map]\n"
    + "Standaard alleen meten. --apply alleen met gestopte service.";
}

function parseArgs(argv) {
  const options = { apply: false, dbPath: "", backupDir: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--db") options.dbPath = String(argv[++index] || "");
    else if (arg === "--backup-dir") options.backupDir = String(argv[++index] || "");
    else if (arg === "--help" || arg === "-h") { console.log(usage()); process.exit(0); }
    else throw new Error("Onbekende optie: " + arg + "\n" + usage());
  }
  return options;
}

const mib = (value) => (Number(value || 0) / 1024 / 1024).toFixed(1) + " MiB";
const sizeOf = (filePath) => { try { return fs.statSync(filePath).size; } catch { return 0; } };

function serviceIsActive() {
  return spawnSync("systemctl", ["is-active", "--quiet", SERVICE_NAME], { stdio: "ignore" }).status === 0;
}

function pageStats(db) {
  const pageSize = Number(db.prepare("PRAGMA page_size").get().page_size);
  const pageCount = Number(db.prepare("PRAGMA page_count").get().page_count);
  const freePages = Number(db.prepare("PRAGMA freelist_count").get().freelist_count);
  const autoVacuum = Number(db.prepare("PRAGMA auto_vacuum").get().auto_vacuum);
  return { pageSize, pageCount, freePages, usedBytes: (pageCount - freePages) * pageSize, freeBytes: freePages * pageSize, autoVacuum };
}

function rowCounts(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const counts = {};
  for (const { name } of tables) counts[name] = Number(db.prepare('SELECT COUNT(*) AS total FROM "' + name.replace(/"/g, '""') + '"').get().total);
  return counts;
}

function integrity(db) {
  const rows = db.prepare("PRAGMA integrity_check").all();
  return rows.length === 1 && Object.values(rows[0])[0] === "ok" ? "ok" : "niet ok";
}

function sameCounts(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const diff = [...keys].filter((key) => a[key] !== b[key]);
  return { ok: diff.length === 0, diff };
}

function report(title, dbPath, stats) {
  const autoName = ["uit (NONE)", "FULL", "INCREMENTAL"][stats.autoVacuum] || String(stats.autoVacuum);
  console.log(title);
  console.log("  bestand:        " + mib(sizeOf(dbPath)) + " (+ wal " + mib(sizeOf(dbPath + "-wal")) + ")");
  console.log("  echte data:     " + mib(stats.usedBytes));
  console.log("  lege ruimte:    " + mib(stats.freeBytes) + " (" + (stats.pageCount ? Math.round(stats.freePages / stats.pageCount * 100) : 0) + "%)");
  console.log("  auto_vacuum:    " + autoName);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  loadEnvFile(rootDir);
  const dbPath = path.resolve(options.dbPath || resolveDatabasePath(rootDir));
  if (!fs.existsSync(dbPath) || !fs.statSync(dbPath).isFile()) throw new Error("Database bestaat niet: " + dbPath);
  if (options.apply && serviceIsActive()) throw new Error(SERVICE_NAME + " draait nog; stop eerst de service.");

  const db = new DatabaseSync(dbPath, { readOnly: !options.apply });
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    const before = pageStats(db);
    report("Voor:", dbPath, before);
    if (!options.apply) {
      console.log("Dry-run: niets gewijzigd. Verwachte grootte na --apply: ongeveer " + mib(before.usedBytes) + ".");
      return;
    }

    // Ruimte nodig: kopie (~echte data) + VACUUM-tijdelijk (~echte data) + WAL (~echte data), met marge.
    const backupDir = path.resolve(options.backupDir || path.join(path.dirname(dbPath), "compact-backups"));
    fs.mkdirSync(backupDir, { recursive: true });
    const disk = fs.statfsSync(backupDir);
    const freeDisk = Number(disk.bavail) * Number(disk.bsize);
    if (freeDisk < before.usedBytes * 4) throw new Error("Te weinig schijfruimte: " + mib(freeDisk) + " vrij, nodig ~" + mib(before.usedBytes * 4) + ".");

    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    const countsBefore = rowCounts(db);

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupFile = path.join(backupDir, "database-voor-compact-" + stamp + ".sqlite");
    if (fs.existsSync(backupFile)) throw new Error("Kopie bestaat al: " + backupFile);
    console.log("Stap 1/2: veiligheidskopie maken -> " + backupFile);
    db.prepare("VACUUM INTO ?").run(backupFile);
    const copy = new DatabaseSync(backupFile, { readOnly: true });
    try {
      const copyIntegrity = integrity(copy);
      const copyCounts = sameCounts(countsBefore, rowCounts(copy));
      console.log("  kopie: " + mib(sizeOf(backupFile)) + ", integrity " + copyIntegrity + ", regels gelijk: " + (copyCounts.ok ? "ja" : "NEE " + copyCounts.diff.join(", ")));
      if (copyIntegrity !== "ok" || !copyCounts.ok) throw new Error("Veiligheidskopie klopt niet; er is niets aan de database veranderd.");
    } finally {
      copy.close();
    }

    console.log("Stap 2/2: database compact maken (auto_vacuum INCREMENTAL + VACUUM)");
    db.exec("PRAGMA auto_vacuum = INCREMENTAL;");
    db.exec("VACUUM;");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    const after = pageStats(db);
    const afterIntegrity = integrity(db);
    const afterCounts = sameCounts(countsBefore, rowCounts(db));
    report("Na:", dbPath, after);
    console.log("  integrity " + afterIntegrity + ", regels gelijk: " + (afterCounts.ok ? "ja" : "NEE " + afterCounts.diff.join(", ")));
    if (afterIntegrity !== "ok" || !afterCounts.ok || after.autoVacuum !== 2) {
      throw new Error("Controle na compact faalt. Zet terug met de kopie: " + backupFile);
    }
    console.log("KLAAR. Kopie blijft staan: " + backupFile + " (mag weg als de game een paar dagen goed draait).");
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error("FOUT: " + (error?.message || error));
  process.exit(1);
}
