import test from "node:test";
import assert from "node:assert/strict";
import { AssetService, collectDocumentAssetUsage } from "../src/server/asset-service.js";

test("assetgebruik leest actuele kaarten, inclusief geneste velden en lijsten", () => {
  const documents = [
    { docKey: "item_definition:hammer", kind: "item_definition", body: { displayName: "Hamer", modelAssetId: "used" } },
    { docKey: "area:forest", kind: "area", body: { displayName: "Bos", settings: { sourceAssetIds: ["used", "other"] } } },
    { docKey: "terrain_texture:grass", kind: "terrain_texture", body: { textureAssetId: "used" } },
    { docKey: "placed_model:old", kind: "placed_model", archived: true, body: { modelAssetId: "used" } },
    { docKey: "item_definition:other", kind: "item_definition", body: { displayName: "used", modelAssetId: "other" } }
  ];
  const usage = collectDocumentAssetUsage(documents, "used");
  assert.deepEqual(usage.map((entry) => entry.docKey), documents.slice(0, 3).map((doc) => doc.docKey));
  assert.equal(usage[0].nodeTitle, "Hamer");
  assert.equal(usage[1].fieldKey, "settings.sourceAssetIds");
  assert.deepEqual(collectDocumentAssetUsage(documents, "missing"), []);
  const service = { get: () => ({ id: "used" }), documents: { activeDocuments: () => documents } };
  const graphRepository = { getGraph: () => { throw new Error("Oude nodes mogen niet worden gelezen"); } };
  assert.deepEqual(AssetService.prototype.usageForAsset.call(service, "used", graphRepository), usage);
  service.documents.activeDocuments = () => [];
  assert.deepEqual(AssetService.prototype.usageForAsset.call(service, "used", graphRepository), []);
});

test("assetstatus gebruikt de actuele game: items, tasplaatjes en geplaatste meshes", () => {
  const ids = ["item-model", "bag-icon", "npc", "portal", "enemy", "resource", "quest-enemy", "draft", "unused", "old-world"];
  const service = {
    list: () => ids.map((id) => ({ id })),
    documents: { activeDocuments: () => [{ kind: "actor_archetype", body: { modelAssetId: "draft" } }] }
  };
  const liveWorld = {
    gameProject: { catalogs: { items: { sword: { worldModelAssetId: "item-model", iconAssetId: "bag-icon" } } } },
    entities: [{ modelAssetId: "npc" }, { modelAssetId: "portal" }]
  };
  const build = {
    actors: {
      archetypes: { enemy: { modelAssetId: "enemy" }, quest: { modelAssetId: "quest-enemy" }, unplaced: { modelAssetId: "draft" } },
      spawns: [{ actorId: "enemy" }],
      resources: { tree: { modelAssetId: "resource" } }, resourceSpawns: [{ resourceId: "tree" }]
    },
    game: { quests: [{ spawns: [{ actorId: "quest" }] }] }
  };
  const usage = AssetService.prototype.usageSummary.call(service,
    { getPublishedWorld: () => { throw new Error("Oude gepubliceerde nodewereld mag niet worden gebruikt"); } }, liveWorld, build);
  for (const id of ids.slice(0, 7)) assert.equal(usage[id], "published", id);
  assert.equal(usage.draft, "draft");
  assert.equal(usage.unused, "unused");
  assert.equal(usage["old-world"], "unused");
});
