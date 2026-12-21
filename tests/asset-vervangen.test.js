// Kevin 1-12: hetzelfde bestand opnieuw slepen = 1x vragen en dan alles vervangen; zelfde asset-id, dus overal bijgewerkt.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AssetService } from "../src/server/asset-service.js";

function glb(animationNames) {
  const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, animations: animationNames.map((name) => ({ name, channels: [], samplers: [] })) }));
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(20);
  header.write("glTF", 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(20 + padded.length, 8);
  header.writeUInt32LE(padded.length, 12); header.write("JSON", 16);
  return Buffer.concat([header, padded]);
}

test("asset vervangen: zelfde id en pad, nieuw bestand en nieuwe animaties; zonder vraag blijft 'bestaat al'", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gk-vervang-"));
  try {
    const db = new DatabaseSync(":memory:");
    const schema = fs.readFileSync("db/migrations/001_initial_schema.sql", "utf8").match(/CREATE TABLE IF NOT EXISTS asset_library \([^;]+;/)[0];
    db.exec(schema);
    const service = new AssetService(db, dir, { skipModelThumbnails: true });
    const first = await service.importUpload({ name: "Man", assetType: "model", file: { filename: "Man.glb", data: glb(["Idle"]) } });
    await assert.rejects(service.importUpload({ name: "man", assetType: "model", file: { filename: "Man.glb", data: glb(["Idle", "Walk"]) } }), /bestaat al/);
    const again = await service.importUpload({ name: "Man", assetType: "model", replace: true, file: { filename: "Man.glb", data: glb(["Idle", "Walk"]) } });
    assert.equal(again.replaced, true);
    assert.equal(again.asset.id, first.asset.id);
    assert.equal(again.asset.sourcePath, first.asset.sourcePath);
    assert.notEqual(again.asset.sha256, first.asset.sha256);
    assert.deepEqual(again.asset.metadata.animations.map((clip) => clip.name), ["Idle", "Walk"]);
    assert.equal(service.list().length, 1);
    const onDisk = fs.readFileSync(path.join(dir, "assets", first.asset.sourcePath.slice("/assets/".length)));
    assert.equal(onDisk.length, glb(["Idle", "Walk"]).length);
    // Een ander soort bestand onder dezelfde naam vervangt niets.
    await assert.rejects(service.importUpload({ name: "Man", assetType: "data", replace: true, file: { filename: "Man.json", data: Buffer.from("{}") } }), /ander soort bestand/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("asset vervangen: editor vraagt 1x voor alles, server stuurt replace door, modellen met hun sha in het adres", () => {
  const editor = fs.readFileSync("apps/web/public/editor/editor.js", "utf8");
  assert.match(editor, /replaceExisting = window\.confirm\(/);
  assert.match(editor, /if \(replaceExisting && existing\.includes\(file\)\) formData\.append\("replace", "1"\);/);
  assert.match(editor, /if \(replacedCount\) refreshViewportForDocs\(\);/);
  assert.ok((editor.match(/img\.src = assetThumbSrc\(asset\);/g) || []).length >= 4, "thumbnails met hun versie (ook sets en 🎭 Outfits)");
  const server = fs.readFileSync("src/server/server.js", "utf8");
  assert.match(server, /replace: multipart\.fields\.replace === "1",/);
  // Kevin 21-12: zonder ?v= altijd navragen; met ?v=<sha> (zo vraagt de game modellen) voor altijd uit de cache.
  assert.match(server, /pathname\.startsWith\("\/assets\/uploads\/"\) \|\| pathname\.startsWith\("\/assets\/thumbnails\/"\)\) \{/);
  assert.match(server, /versioned \? "public, max-age=31536000, immutable" : "no-cache"/);
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /if \(record && \(!asset\.sha256 \|\| record\.sha === asset\.sha256\)\) \{/);
  assert.match(runtime, /loader\.load\(modelUrl\(asset\),/);
  assert.match(runtime, /return sha && path\.startsWith\("\/assets\/uploads\/"\) && !path\.includes\("\?"\) \? path \+ "\?v=" \+ sha : path;/);
});
