import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createDbMaintenance } from "../src/server/db-maintenance.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-11T12:00:00.000Z");
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const buildId = (n) => "b_" + String(n).padStart(24, "0");

test("db-onderhoud: oude logs/claims weg, 20 publicaties, builds behalve actieve/nieuwste/verwezen, lege ruimte terug", async function () {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gk-dbonderhoud-"));
  const buildsRoot = path.join(tmp, "builds");
  const db = new DatabaseSync(path.join(tmp, "db.sqlite"));
  try {
    db.exec(`PRAGMA auto_vacuum = INCREMENTAL;
      CREATE TABLE player_connection_events (id TEXT PRIMARY KEY, created_at TEXT, pad TEXT);
      CREATE TABLE gameplay_events (id TEXT PRIMARY KEY, occurred_at TEXT);
      CREATE TABLE actor_loot_claims (claim_key TEXT PRIMARY KEY, claimed_at TEXT);
      CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, created_at TEXT);
      CREATE TABLE publish_history (id TEXT PRIMARY KEY, build_id TEXT, published_at TEXT);
      CREATE TABLE authoring_builds (build_id TEXT PRIMARY KEY, created_at TEXT);
      CREATE TABLE authoring_release (id INTEGER PRIMARY KEY, active_build_id TEXT);`);
    const pad = "x".repeat(2000);
    // Alles in 1 transactie: anders 10.000 losse schrijfacties (minuten op een trage serverschijf).
    db.exec("BEGIN");
    for (let i = 0; i < 2500; i += 1) {
      const age = i < 2000 ? 40 : 5;
      db.prepare("INSERT INTO player_connection_events VALUES (?, ?, ?)").run("c" + i, ago(age), pad);
      db.prepare("INSERT INTO gameplay_events VALUES (?, ?)").run("g" + i, ago(age));
      db.prepare("INSERT INTO actor_loot_claims VALUES (?, ?)").run("l" + i, ago(age));
      db.prepare("INSERT INTO economy_ledger VALUES (?, ?)").run("e" + i, ago(400));
    }
    for (let i = 0; i < 30; i += 1) db.prepare("INSERT INTO publish_history VALUES (?, ?, ?)").run("p" + i, i === 29 ? buildId(1) : null, ago(30 - i));
    fs.mkdirSync(buildsRoot);
    for (let i = 1; i <= 40; i += 1) {
      db.prepare("INSERT INTO authoring_builds VALUES (?, ?)").run(buildId(i), ago(100 - i));
      fs.mkdirSync(path.join(buildsRoot, buildId(i)));
      fs.writeFileSync(path.join(buildsRoot, buildId(i), "server.json"), "{}");
    }
    db.prepare("INSERT INTO authoring_release VALUES (1, ?)").run(buildId(2));
    db.exec("COMMIT");
    fs.mkdirSync(path.join(buildsRoot, buildId(99))); // losse map zonder DB-regel
    fs.utimesSync(path.join(buildsRoot, buildId(99)), new Date(NOW - 2 * DAY), new Date(NOW - 2 * DAY));
    fs.mkdirSync(path.join(buildsRoot, ".tmp-bezig")); // nooit aankomen

    const summary = await createDbMaintenance(db, { buildsRoot, pauseMs: 0, batch: 300 }).runCycle(NOW);
    const count = (table) => db.prepare("SELECT COUNT(*) AS n FROM " + table).get().n;
    assert.equal(count("player_connection_events"), 500);
    assert.equal(count("gameplay_events"), 500);
    assert.equal(count("actor_loot_claims"), 500);
    assert.equal(count("economy_ledger"), 2500, "economie blijft staan");
    assert.equal(count("publish_history"), 20);
    const builds = new Set(db.prepare("SELECT build_id FROM authoring_builds").all().map((r) => r.build_id));
    assert.ok(builds.has(buildId(1)), "verwezen vanuit publicatie");
    assert.ok(builds.has(buildId(2)), "actieve build");
    assert.ok(builds.has(buildId(40)) && builds.has(buildId(21)), "nieuwste 20");
    assert.equal(builds.size, 22);
    assert.equal(fs.existsSync(path.join(buildsRoot, buildId(5))), false);
    assert.equal(fs.existsSync(path.join(buildsRoot, buildId(99))), false, "losse oude map weg");
    assert.equal(fs.existsSync(path.join(buildsRoot, ".tmp-bezig")), true);
    assert.ok(summary.free_pages > 0, "lege ruimte teruggegeven");
    assert.equal(db.prepare("PRAGMA freelist_count").get().freelist_count, 0);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  } finally {
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
