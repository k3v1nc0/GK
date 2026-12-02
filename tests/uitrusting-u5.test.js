// U5 (Kevin 1-12): zuinig met 20 spelers in volle uitrusting. Lijf + harnas van een speler worden 1 vorm op 1 skelet;
// stukken met hetzelfde plaatje (harnasset) = 1 tekenbeurt. Wapens blijven los. Ver weg: geen wapen, geen schaduw.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as THREE from "three";
import { materialMergeKey, mergeCharacter, mergedGeometryCount, releaseMergedMesh, unmergeCharacter } from "../apps/web/public/shared/character-merge.js";

function texture(seed) {
  const data = new Uint8Array(4 * 4 * 4).map((_, index) => (index * 7 + seed) & 255);
  return new THREE.DataTexture(data, 4, 4);
}

// Een character zoals Man.glb na SkeletonUtils.clone: 3 botten, elk stuk een eigen kopie van het skelet.
function character({ armorBind = null } = {}) {
  const root = new THREE.Group();
  const hips = new THREE.Bone(); hips.name = "Hips";
  const spine = new THREE.Bone(); spine.name = "Spine"; spine.position.y = 1;
  const head = new THREE.Bone(); head.name = "Head"; head.position.y = 0.6;
  hips.add(spine); spine.add(head);
  root.add(hips);
  root.updateMatrixWorld(true);
  const bones = [hips, spine, head];
  const base = new THREE.Skeleton(bones);
  const body = new THREE.MeshStandardMaterial({ map: texture(1) });
  const piece = (name, y, boneIndex, material, bind = null) => {
    const geometry = new THREE.BoxGeometry(0.4, 0.4, 0.4);
    geometry.translate(0, y, 0);
    const count = geometry.attributes.position.count;
    geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Array(count).fill(0).flatMap(() => [boneIndex, 0, 0, 0]), 4));
    geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(new Array(count).fill(0).flatMap(() => [1, 0, 0, 0]), 4));
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.name = name;
    root.add(mesh);
    mesh.bind(new THREE.Skeleton(bones, base.boneInverses.map((matrix) => matrix.clone())), bind || new THREE.Matrix4());
    return mesh;
  };
  const parts = {
    hoofd: piece("Man_Hoofd", 1.8, 2, body),
    borst: piece("Man_Borst", 1.2, 1, body),
    benen: piece("Man_Benen", 0.5, 0, body),
    // Twee harnasstukken uit 2 bestanden: elk een eigen materiaal met een eigen kopie van hetzelfde plaatje.
    helm: piece("Man_IJzer_Hoofd", 1.85, 2, new THREE.MeshStandardMaterial({ map: texture(9), metalness: 1 }), armorBind),
    laarzen: piece("Man_IJzer_Voeten", 0.1, 0, new THREE.MeshStandardMaterial({ map: texture(9), metalness: 1 }))
  };
  parts.helm.userData = { gkGear: true, gkWear: true };
  parts.laarzen.userData = { gkGear: true, gkWear: true };
  // Lijfstuk verborgen door het harnas, en een zwaard in de hand: die horen er niet bij.
  parts.voeten = piece("Man_Voeten", 0.05, 0, body);
  parts.voeten.visible = false;
  const sword = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1), new THREE.MeshStandardMaterial());
  sword.userData = { gkGear: true };
  root.add(sword);
  return { root, parts, bones, sword };
}

test("samenvoegen: lijf + harnas = 1 vorm op 1 skelet, zelfde plaatje = 1 tekenbeurt, zwaard en verborgen stuk los", () => {
  const { root, parts, sword } = character();
  const state = mergeCharacter(THREE, root);
  assert.equal(state.parts, 5, "hoofd, borst, benen, helm en laarzen");
  assert.equal(state.draws, 2, "lijf 1 + harnas 1 (twee bestanden, hetzelfde plaatje)");
  assert.equal(state.mesh.skeleton, parts.hoofd.skeleton, "1 skelet");
  for (const key of ["hoofd", "borst", "benen", "helm", "laarzen"]) assert.equal(parts[key].visible, false, key + " is nu deel van het geheel");
  assert.equal(parts.voeten.visible, false, "verborgen blijft verborgen");
  assert.equal(sword.visible, true, "wapen blijft los");
  const vertices = ["hoofd", "borst", "benen", "helm", "laarzen"].reduce((total, key) => total + parts[key].geometry.attributes.position.count, 0);
  assert.equal(state.mesh.geometry.attributes.position.count, vertices);
  assert.equal(materialMergeKey(parts.helm.material), materialMergeKey(parts.laarzen.material));
  assert.notEqual(materialMergeKey(parts.helm.material), materialMergeKey(parts.borst.material));
  unmergeCharacter(root);
  for (const key of ["hoofd", "borst", "benen", "helm", "laarzen"]) assert.equal(parts[key].visible, true, key + " weer los");
  assert.equal(parts.voeten.visible, false);
  assert.equal(mergedGeometryCount(), 0, "niemand gebruikt hem meer = opgeruimd");
});

test("samenvoegen: het geheel buigt precies zoals de losse stukken (ook met een andere rust-houding)", () => {
  const { root, parts, bones } = character({ armorBind: new THREE.Matrix4().makeTranslation(0, 0.02, 0) });
  bones[1].rotation.z = 0.7;
  bones[2].rotation.x = -0.4;
  root.updateMatrixWorld(true);
  const before = new Map();
  for (const key of ["borst", "helm"]) {
    const mesh = parts[key];
    const at = new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, 3);
    mesh.applyBoneTransform(3, at);
    before.set(key, at.applyMatrix4(mesh.matrixWorld));
  }
  const state = mergeCharacter(THREE, root);
  root.updateMatrixWorld(true);
  const offsets = { hoofd: 0, borst: 0, benen: 0, helm: 0 };
  let offset = 0;
  for (const key of ["hoofd", "borst", "benen", "helm"]) { offsets[key] = offset; offset += parts[key].geometry.attributes.position.count; }
  for (const key of ["borst", "helm"]) {
    const index = offsets[key] + 3;
    const at = new THREE.Vector3().fromBufferAttribute(state.mesh.geometry.attributes.position, index);
    state.mesh.applyBoneTransform(index, at);
    at.applyMatrix4(state.mesh.matrixWorld);
    assert.ok(at.distanceTo(before.get(key)) < 1e-5, key + ": " + at.toArray() + " vs " + before.get(key).toArray());
  }
  unmergeCharacter(root);
});

test("samenvoegen: 2 spelers in hetzelfde harnas delen de vorm; loslaten telt 1 keer", () => {
  const a = character();
  const b = character();
  // Zelfde bron-vormen (zoals SkeletonUtils.clone uit de cache): b gebruikt de vormen van a.
  for (const key of Object.keys(a.parts)) b.parts[key].geometry = a.parts[key].geometry;
  const one = mergeCharacter(THREE, a.root);
  const two = mergeCharacter(THREE, b.root);
  assert.equal(one.mesh.geometry, two.mesh.geometry, "1 keer het geheugen");
  assert.equal(mergedGeometryCount(), 1);
  releaseMergedMesh(one.mesh);
  releaseMergedMesh(one.mesh);
  assert.equal(mergedGeometryCount(), 1, "b gebruikt hem nog");
  unmergeCharacter(b.root);
  assert.equal(mergedGeometryCount(), 0);
  unmergeCharacter(a.root);
});

test("runtime: samenvoegen na aantrekken, los bij omkleden, ver weg geen wapen/schaduw, opruimen bij weggaan", () => {
  const runtime = fs.readFileSync("apps/web/public/shared/world-runtime.js", "utf8");
  assert.match(runtime, /if \(child\?\.userData\?\.gkMergedMesh === true\) \{ releaseMergedMesh\(child\); return; \}/, "disposeObject");
  assert.match(runtime, /if \(state\.clone\) unmergeCharacter\(state\.clone\);/, "uittrekken = eerst los");
  assert.match(runtime, /unmergeCharacter\(clone\);\n {10}const worn = wearOnBody\(/, "harnas erbij = eerst los");
  assert.match(runtime, /const merged = mergeCharacter\(THREE, clone\);\n {8}if \(merged\?\.mesh\) tuneMetalIn\(merged\.mesh\);\n {6}\} else unmergeCharacter\(clone\);/);
  assert.match(runtime, /if \(!attach\.wear && attach\.level\) attach\.level\.visible = !far;/);
  assert.match(runtime, /if \(mode === "game"\) \{ pickFootIk\(time\); updateGearDistance\(time\); \}/);
  assert.match(runtime, /setGearMerge: setGearMerge,\n {4}setBlobShadows: setBlobShadows,\n {4}setGearRange: setGearRange,/);
  const hud = fs.readFileSync("apps/web/public/game/hud/gk-hud.js", "utf8");
  assert.match(hud, /"Uitrusting samenvoegen"/);
  assert.match(hud, /"data-gear-range": ""/);
  assert.match(hud, /merge: true,\n {2}gearRange: 40,/);
  const game = fs.readFileSync("apps/web/public/game/game.js", "utf8");
  assert.match(game, /state\.runtime\.setGearMerge\(gkHudMerge\);/);
  assert.match(game, /state\.runtime\.setGearRange\(gkHudGearRange\);/);
});

test("U5b 1 plaatje: lijf + harnas = 1 tekenbeurt, elk stuk in zijn eigen vak van het grote plaatje", async () => {
  const { atlasCount } = await import("../apps/web/public/shared/character-merge.js");
  const { root, parts } = character();
  const image = { width: 512, height: 512 };
  const bodyMap = new THREE.Texture(image); bodyMap.flipY = false;
  const armorMap = new THREE.Texture({ width: 512, height: 512 }); armorMap.flipY = false;
  parts.hoofd.material.map = bodyMap;
  parts.helm.material.map = armorMap;
  parts.laarzen.material.map = armorMap;
  const calls = [];
  const createCanvas = () => ({ getContext: () => ({ drawImage: () => calls.push("draw"), fillRect: () => calls.push("fill") }) });
  const state = mergeCharacter(THREE, root, { createCanvas });
  assert.equal(state.draws, 1, "1 materiaal");
  assert.equal(state.mesh.material.name, "gk-atlas");
  assert.ok(state.mesh.material.map.isCanvasTexture);
  assert.ok(state.mesh.material.metalnessMap, "metaal en ruwheid per vak");
  assert.equal(atlasCount(), 1);
  const uv = state.mesh.geometry.attributes.uv;
  const count = (key) => parts[key].geometry.attributes.position.count;
  const helmStart = count("hoofd") + count("borst") + count("benen");
  for (let i = 0; i < helmStart; i += 1) assert.ok(uv.getX(i) <= 0.5, "lijf links");
  for (let i = helmStart; i < uv.count; i += 1) assert.ok(uv.getX(i) >= 0.5, "harnas rechts");
  assert.ok(calls.length > 0);
  unmergeCharacter(root);
  assert.equal(atlasCount(), 0, "opgeruimd");
  // Herhalende UV's (buiten het plaatje): dan geen groot plaatje, zoals vroeger.
  const other = character();
  other.parts.hoofd.material.map = bodyMap;
  other.parts.helm.material.map = armorMap;
  other.parts.laarzen.material.map = armorMap;
  const uvs = other.parts.borst.geometry.attributes.uv;
  uvs.setX(0, 3);
  const plain = mergeCharacter(THREE, other.root, { createCanvas });
  assert.equal(plain.draws, 2);
  unmergeCharacter(other.root);
});
