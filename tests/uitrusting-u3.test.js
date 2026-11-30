// U2a + U3 (30-11): het lijf in stukken (Man_Hoofd, Man_Borst...) en harnasstukken die meebuigen met hetzelfde skelet.
// Een harnasstuk is een eigen glb (stuk + skelet); de game bindt het aan de botten van het character en verbergt de
// stukken van het lijf eronder (veld Verbergt van het lijf). Ook: "Automatisch" vindt Attack/Hit/Death op naam.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as THREE from "three";
import { CANONICAL_KINDS, validateDocument } from "../src/shared/authoring/kinds.js";
import { runtimeItemFromCanonical } from "../src/server/authoring/runtime-overlay.js";
import {
  WEAR_POINT, attachPointForItem, bodyPartHidden, bodyPartTag, bodyPartTags, gearFromItems, hideBodyParts, normalizeBodyHides, takeOffBody, wearOnBody
} from "../apps/web/public/shared/equipment-attach.js";

const BORST = { itemId: "item.ijzer_borst", displayName: "IJzeren borst", equipSlot: "equipment_slot.chest", worldModelAssetId: "asset.ijzer_borst" };
const ownIssues = (body, field) => validateDocument("item_definition", body).issues.filter((entry) => entry.field === field);

test("editor: item heeft Op het lijf (harnas) en Verbergt van het lijf", () => {
  const fields = CANONICAL_KINDS.item_definition.fields;
  assert.ok(fields.bodyPoint.options.includes(WEAR_POINT));
  assert.equal(fields.bodyHides.type, "tagList");
  assert.equal(fields.bodyHides.ui.group, "👕 Aan het lichaam");
  assert.match(fields.bodyHides.help.goed, /Passen/);
  assert.deepEqual(ownIssues(Object.assign({}, BORST, { bodyPoint: "body", bodyHides: ["borst"] }), "bodyHides"), []);
  assert.deepEqual(ownIssues(Object.assign({}, BORST, { bodyPoint: "body" }), "bodyPoint"), []);
  assert.equal(ownIssues({ bodyHides: ["Borst!"] }, "bodyHides").length, 1);
});

test("build en game: harnasregel met wat het verbergt", () => {
  const runtime = runtimeItemFromCanonical(Object.assign({}, BORST, { bodyHides: ["borst"] }));
  assert.deepEqual(runtime.bodyHides, ["borst"]);
  assert.ok(!("bodyHides" in runtimeItemFromCanonical(Object.assign({}, BORST, { bodyHides: null }), runtime)), "leeg = weg");
  assert.equal(attachPointForItem(runtime), WEAR_POINT, "borst = vanzelf op het lijf");
  const [row] = gearFromItems([BORST.itemId], { [BORST.itemId]: runtime });
  assert.deepEqual(row, { itemId: BORST.itemId, assetId: "asset.ijzer_borst", pointKey: WEAR_POINT, wear: true, hides: ["borst"] });
});

test("namen: het woord na de laatste _ is het stuk", () => {
  assert.equal(bodyPartTag("Man_Borst"), "borst");
  assert.equal(bodyPartTag("Man_Borst_1"), "borst");
  assert.equal(bodyPartTag("Vrouw_Hoofd.001"), "hoofd");
  assert.ok(bodyPartHidden("Vrouw_Borst", ["borst"]));
  assert.ok(!bodyPartHidden("Man_Benen", ["borst"]));
  assert.deepEqual(normalizeBodyHides(["Borst", "borst", "Man_Handen"]), ["borst", "handen"]);
});

// Een klein lijf zoals uit Blender: armature met Hips > Spine, twee stukken aan hetzelfde skelet.
function rig(names) {
  const bones = names.map((name) => { const bone = new THREE.Bone(); bone.name = name; return bone; });
  for (let index = 1; index < bones.length; index += 1) { bones[index].position.y = 0.5; bones[index - 1].add(bones[index]); }
  return bones;
}
function skinned(name) {
  const geometry = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const count = geometry.attributes.position.count;
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Array(count * 4).fill(0), 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  mesh.name = name;
  return mesh;
}
function body(names, parts) {
  const root = new THREE.Group();
  const armature = new THREE.Group();
  armature.name = "Man_Armature";
  root.add(armature);
  const bones = rig(names);
  armature.add(bones[0]);
  const meshes = parts.map(skinned);
  armature.add(...meshes);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  for (const mesh of meshes) mesh.bind(skeleton);
  return { root, bones, meshes, skeleton };
}

test("game: harnasstuk buigt mee op het skelet van het lijf en verbergt het stuk eronder", () => {
  const man = body(["Hips", "Spine"], ["Man_Borst", "Man_Benen"]);
  const harnas = body(["Hips", "Spine"], ["Man_IJzer_Borst"]);
  assert.deepEqual(bodyPartTags(man.root), ["borst", "benen"]);
  const worn = wearOnBody(THREE, man.root, harnas.root, ["borst"], false);
  assert.equal(worn.meshes.length, 1);
  const piece = worn.meshes[0];
  assert.equal(piece.name, "Man_IJzer_Borst");
  assert.equal(piece.skeleton, man.skeleton, "zelfde botten = zelfde skelet (1 keer rekenen)");
  assert.equal(piece.geometry, harnas.meshes[0].geometry, "geometrie gedeeld met de cache");
  assert.equal(piece.parent.name, "Man_Armature");
  assert.equal(man.meshes[0].visible, false, "Man_Borst weg");
  assert.equal(man.meshes[1].visible, true, "Man_Benen blijft");
  assert.deepEqual(bodyPartTags(man.root), ["borst", "benen"], "harnas telt niet als stuk van het lijf");
  hideBodyParts(man.root, worn, ["benen"]);
  assert.equal(man.meshes[0].visible, true);
  assert.equal(man.meshes[1].visible, false);
  takeOffBody(worn);
  assert.equal(piece.parent, null, "uittrekken = weg");
  assert.equal(man.meshes[1].visible, true, "uittrekken = lijf weer heel");
});

test("game: ander botnaam-schema (mixamorig:) werkt, onbekende botten niet", () => {
  const man = body(["mixamorig:Hips", "mixamorig:Spine"], ["Man_Borst"]);
  const harnas = body(["Hips", "Spine"], ["Man_IJzer_Borst"]);
  const worn = wearOnBody(THREE, man.root, harnas.root, ["borst"]);
  assert.equal(worn.meshes.length, 1);
  assert.equal(worn.meshes[0].skeleton.bones[1], man.bones[1]);
  const vreemd = body(["Hips", "Staart"], ["Man_IJzer_Borst"]);
  const none = wearOnBody(THREE, body(["Hips", "Spine"], ["Man_Borst"]).root, vreemd.root, ["borst"]);
  assert.equal(none.meshes.length, 0, "past niet = niets tonen");
  assert.equal(none.hidden.length, 0, "en dan ook niets verbergen (geen gat)");
});

test("runtime en editor: harnas in de game, bij anderen en bij 🧍 Passen", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /applied\.attaches\.push\(wearOnBody\(THREE, clone, gltf\.scene, entry\.hides \|\| \[\], castShadow === true\)\);/);
  assert.match(runtime, /if \(attach\.wear\) \{ takeOffBody\(attach\); continue; \}/);
  assert.match(runtime, /state\.worn = wearOnBody\(THREE, state\.character, state\.wearGltf\.scene, state\.spec\.hides \|\| \[\], true\);/);
  assert.match(runtime, /parts: state\.character \? bodyPartTags\(state\.character\) : \[\]/);
  const fit = fs.readFileSync("apps/web/public/editor/body-fit-editor.js", "utf8");
  assert.match(fit, /wear: fit\.wear, hides: hidesOf\(doc\.body\),/);
  assert.match(fit, /async function toggleHide\(tag\)/);
  assert.match(fs.readFileSync("apps/web/public/editor/editor.js", "utf8"), /else if \(action === "hide"\) void bodyFitEditor\.toggleHide\(value\);/);
  assert.match(fs.readFileSync("apps/web/public/editor/werkbank-docs.js", "utf8"), /bench\.onBodyFit\?\.\("hide", tag\)/);
});

test("animaties: Automatisch vindt Attack, Hit en Death op naam; andere speler staat weer op", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /attack: \["attack", "slash", "swing", "strike", "punch", "stab", "chop"\]/);
  assert.match(runtime, /clipName = clipName \|\| \(configured \? findClipName\(record\.clips, configured\) : null\) \|\| autoActionClipName\(record\.clips, stateKey\);/);
  assert.match(runtime, /if \(ACTION_CLIP_WORDS\[state\]\) return autoActionClipName\(clips, state\) \|\| resolveClipNameForState\(root, clips, "idle", assetMetadata\);/);
  assert.match(runtime, /if \(record\.root\.userData\.deathAnimationHeld && \(record\.moving \|\| nextState\.teleport === true\)\) \{/);
});

// Herstel 1 (Kevin 30-11): klap elke keer opnieuw, lopen breekt hem af, hit zichtbaar, animatie per vaardigheid, niet zweven.
test("herstel 1: klap opnieuw, lopen breekt af, schrik tijdens slaan", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /if \(!playOnce \|\| normalizedState === "death"\) return clipName;\n {6}nextAction\.reset\(\);/, "zelfde klap = opnieuw beginnen");
  assert.match(runtime, /if \(normalizedState === "idle"\) return record\.currentClipName;\n {8}root\.userData\.actionAnimationUntil = 0;/, "lopen breekt de klap af");
  assert.match(runtime, /if \(moving && \(stateKey === "attack" \|\| stateKey === "cast" \|\| stateKey === "hit"\)\) return false;/);
  assert.match(runtime, /if \(stateKey === "hit" && locked\) return playHitFlinch\(record, clipName\);/);
  assert.match(runtime, /action\.setEffectiveWeight\(0\.45\);\n {4}action\.play\(\);\n {4}action\.fadeOut\(0\.5\);/);
});

test("herstel 1: Animatie-namen per vaardigheid, om de beurt", () => {
  const field = CANONICAL_KINDS.ability.fields.animClips;
  assert.equal(field.type, "text");
  assert.equal(field.audience, "client", "moet in de build voor de game");
  assert.match(field.help.goed, /Attack2/);
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /clipName = namedActionClip\(record\.clips, list\[turn % list\.length\]\);/);
  assert.match(runtime, /playActionAnimation\(options\.from, style === "cast" \? "cast" : "attack", \{ clips: Array\.isArray\(options\.clips\) \? options\.clips : null \}\);/);
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /const clips = String\(info\?\.animClips \|\| ""\)\.split\(","\)/);
});

test("herstel 1: niet zweven, per animatie gemeten en gedeeld per model", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /mixRecord\.feet = footSinksFor\(gltf, clone, mixer, clips\);/);
  assert.match(runtime, /if \(record\.feet\) settleFeet\(record, animationDelta\);/);
  assert.match(runtime, /const FOOT_SINK_SKIP = new Set\(\["roll", "death", "stunned"\]\);/);
  assert.match(runtime, /if \(footSinkCache\.has\(gltf\)\) return footSinkCache\.get\(gltf\);/, "1 keer per model");
});
