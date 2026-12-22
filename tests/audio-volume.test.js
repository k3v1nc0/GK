import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AssetService } from "../src/server/asset-service.js";
import { createWorldMusic } from "../apps/web/public/game/world-audio.js";
import { createWorldSounds } from "../apps/web/public/game/world-sounds.js";
import { compileCanonical } from "../src/server/authoring/build-service.js";
import { buildRuntimeWorld } from "../src/server/authoring/world-builder.js";

function audio() {
  return { volume: 0, paused: true, play() { this.paused = false; }, pause() { this.paused = true; } };
}

test("assetvolume: opslaan, valideren en behouden na bestandsvervanging", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gk-audio-volume-"));
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(fs.readFileSync("db/migrations/001_initial_schema.sql", "utf8").match(/CREATE TABLE IF NOT EXISTS asset_library \([^;]+;/)[0]);
    db.exec("CREATE TABLE draft_world_state (id INTEGER, world_json TEXT, updated_at TEXT); CREATE TABLE published_world_state (id INTEGER, world_json TEXT);");
    const service = new AssetService(db, dir, { skipModelThumbnails: true });
    const file = { filename: "Village.opus", data: Buffer.from("OggS-test-audio") };
    const { asset } = await service.importUpload({ name: "Village", file });
    assert.equal(service.audioVolumes()[asset.sourcePath], 1);
    const patch = { name: asset.name, category: asset.category, audioVolumePct: 0.1 };
    const saved = service.updateAsset(asset.id, patch);
    assert.equal(saved.metadata.audioVolumePct, 0.1);
    assert.equal(service.audioVolumes()[asset.sourcePath], 0.001);
    for (const value of [-1, 101, null, "10", NaN]) assert.throws(() => service.updateAsset(asset.id, { ...patch, audioVolumePct: value }), /Basisvolume/);
    await service.importUpload({ name: "Village", file, replace: true });
    assert.equal(service.get(asset.id).metadata.audioVolumePct, 0.1);
    assert.equal(service.audioVolumes()[asset.sourcePath], 0.001);
    service.updateAsset(asset.id, { ...patch, audioVolumePct: 0 });
    assert.equal(service.audioVolumes()[asset.sourcePath], 0);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("assetvolume vermenigvuldigt muziek en alle gamegeluiden, ook tijdens afspelen", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let gain = 0.02;
  const tracks = [];
  const createAudio = () => { const track = audio(); tracks.push(track); return track; };
  const music = createWorldMusic({ volume: 0.5, createAudio, getAssetGain: () => gain, setInterval: () => 1, clearInterval: () => {} });
  const sounds = createWorldSounds({ volume: 0.5, createAudio, getAssetGain: () => gain });
  music.setTrack("village.opus");
  music.refreshVolume();
  const at = { x: 0, y: 0, z: 0 };
  sounds.update([{ ...at, key: "npc", url: "village.opus" }], at);
  sounds.once("village.opus", at, at);
  assert.equal(tracks[0].volume, 0.01);
  assert.equal(tracks[1].volume, 0.01);
  assert.equal(tracks[2].volume, 0.016);
  gain = 0;
  music.refreshVolume(); sounds.refreshVolume();
  assert.ok(tracks.every((track) => track.volume === 0));
  gain = 0.001;
  music.refreshVolume(); sounds.refreshVolume();
  assert.equal(tracks[0].volume, 0.0005);
  assert.equal(tracks[1].volume, 0.0005);
  music.destroy(); sounds.setMuted(true);
});

test("volumes: editorstandaarden komen via de build in de game, ook 0%", () => {
  assert.deepEqual(buildRuntimeWorld({}).audio, { musicVolumePct: 45, soundVolumePct: 50, ambientVolumePct: 50, uiVolumePct: 50 });
  const compiled = compileCanonical([{ docKey: "world_settings.main", kind: "world_settings", body: { musicVolumePct: 0, soundVolumePct: 73, ambientVolumePct: 0, uiVolumePct: 20 }, archived: false, revision: 1 }], {});
  assert.deepEqual(compiled.errors, []);
  const world = buildRuntimeWorld(JSON.parse(compiled.files["server.json"].text));
  assert.deepEqual(world.audio, { musicVolumePct: 0, soundVolumePct: 73, ambientVolumePct: 0, uiVolumePct: 20 });
});

test("muziek: volume wijzigt direct, mute blijft gelden en crossfade stopt bij 0%", () => {
  const tracks = [];
  let step;
  const music = createWorldMusic({ createAudio: () => { const track = audio(); tracks.push(track); return track; },
    setInterval: (fn) => { step = fn; return 1; }, clearInterval: () => {} });
  music.setTrack("a.opus");
  music.setVolume(0.2);
  assert.equal(tracks[0].volume, 0.2);
  music.setMuted(true);
  music.setVolume(0.8);
  assert.equal(tracks[0].volume, 0);
  music.setMuted(false);
  for (let i = 0; i < 40; i++) step();
  assert.equal(tracks[0].volume, 0.8);
  music.setTrack("b.opus");
  music.setVolume(0);
  step();
  assert.equal(tracks[0].paused, true);
  assert.equal(tracks[1].volume, 0);
  music.destroy();
});

test("gamegeluiden: lopende en eenmalige geluiden volgen volume met afstand", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tracks = [];
  const sounds = createWorldSounds({ createAudio: () => { const track = audio(); tracks.push(track); return track; } });
  const listener = { x: 0, y: 0, z: 0 };
  sounds.update([{ key: "npc", url: "a.opus", x: 5, y: 0, z: 0, range: 10 }], listener);
  sounds.once("b.opus", listener, listener);
  sounds.setVolume(0.2);
  assert.equal(tracks[0].volume, 0.05);
  assert.ok(Math.abs(tracks[1].volume - 0.32) < 1e-10);
  sounds.setVolume(0);
  assert.ok(tracks.every((track) => track.volume === 0));
  sounds.setVolume(0.5);
  assert.equal(tracks[0].volume, 0.125);
  sounds.setMuted(true);
  assert.ok(tracks.every((track) => track.paused));
});
