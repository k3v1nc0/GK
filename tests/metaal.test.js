// Kevin 1-12: metaal (Principled BSDF Metallic) was te donker in de game; schuifjes helderheid en glans op kaart Wereld.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CANONICAL_KINDS } from "../src/shared/authoring/kinds.js";

test("metaal: twee schuifjes op kaart Wereld (zon en schaduw)", () => {
  const fields = CANONICAL_KINDS.world_settings.fields;
  assert.deepEqual([fields.metalLight.default, fields.metalLight.min, fields.metalLight.max], [100, 0, 300]);
  assert.deepEqual([fields.metalShine.default, fields.metalShine.min, fields.metalShine.max], [100, 0, 200]);
  assert.equal(fields.metalLight.ui.control, "slider");
  assert.equal(fields.metalShine.ui.group, fields.colorStyle.ui.group);
  const builder = fs.readFileSync("src/server/authoring/world-builder.js", "utf8");
  assert.match(builder, /metalLight: Number\(settings\.metalLight\), metalShine: Number\(settings\.metalShine\)/);
});

test("metaal: alleen metalen materialen krijgen een gedeelde omgeving, volgt dag/nacht en de schuifjes", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /import \{ RoomEnvironment \} from "three\/addons\/environments\/RoomEnvironment\.js";/);
  assert.match(runtime, /if \(!material\?\.isMeshStandardMaterial \|\| !\(material\.metalness >= 0\.05\)\) return;/);
  assert.match(runtime, /material\.roughness = clamp\(material\.userData\.gkMetalRough \* \(2 - metalLook\.shine\), 0\.02, 1\);/);
  assert.match(runtime, /record\.gltf\.animations = normalizeAnimations\(gltf\.animations\);\n\s+tuneMetalIn\(gltf\.scene\);/);
  assert.match(runtime, /for \(const material of metalMaterials\) material\.envMapIntensity = metal;/);
  assert.match(runtime, /applyColorStyle\(worldData\);\n\s+applyMetalLook\(worldData\);/);
  // De gedeelde omgeving mag niet weg als een model wordt opgeruimd.
  assert.match(runtime, /value\.userData\?\.gkShared !== true/);
});
