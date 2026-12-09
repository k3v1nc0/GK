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
