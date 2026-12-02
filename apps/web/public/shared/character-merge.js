// U5 (Kevin 1-12): zuinig met 20 spelers in volle uitrusting. Een character bestaat uit losse stukken (lijf in 5 stukken,
// tot 5 harnasstukken), elk met zijn eigen tekenbeurt en schaduwbeurt, en de stukken van het lijf hebben elk een eigen
// kopie van het skelet (5 keer per beeld alle botten uitrekenen). Hier voegen we alle zichtbare stukken die meebuigen
// samen tot 1 SkinnedMesh op 1 skelet. Stukken met hetzelfde plaatje (Kevins harnasset: 5 bestanden met hetzelfde
// materiaal "Harnas") worden 1 tekenbeurt. Wapens en schilden (stevig aan een bot) blijven los.
// Puur: geen three-import (wie objecten maakt geeft THREE mee); de samengevoegde vorm wordt gedeeld door iedereen met
// dezelfde stukken (20 bots in hetzelfde harnas = 1 keer het geheugen).

const MERGED = new Map(); // sleutel → { geometry, refs, key }
const BY_GEOMETRY = new WeakMap();
const PRINTS = new WeakMap();
const MAP_KEYS = ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "alphaMap", "aoMap", "bumpMap", "lightMap"];
let printCanvas = null;

function hashBytes(bytes, step = 1) {
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i += step) {
    hash ^= bytes[i] & 255;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

// Vingerafdruk van een plaatje: grootte + een verkleining van 32x32. Twee bestanden met hetzelfde plaatje erin
// (elk harnasstuk heeft zijn eigen kopie) geven dezelfde afdruk; een ander plaatje een andere.
export function textureFingerprint(texture) {
  if (!texture) return "";
  if (PRINTS.has(texture)) return PRINTS.get(texture);
  let print = "u:" + texture.uuid;
  const image = texture.image;
  try {
    const width = Number(image?.width) || 0;
    const height = Number(image?.height) || 0;
    if (width && height && image.data && typeof image.data.length === "number") {
      print = "d:" + width + "x" + height + ":" + hashBytes(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength), Math.max(1, Math.floor(image.data.byteLength / 4096)));
    } else if (width && height && typeof document !== "undefined") {
      printCanvas = printCanvas || document.createElement("canvas");
      printCanvas.width = 32;
      printCanvas.height = 32;
      const context = printCanvas.getContext("2d", { willReadFrequently: true });
      context.clearRect(0, 0, 32, 32);
      context.drawImage(image, 0, 0, 32, 32);
      print = "i:" + width + "x" + height + ":" + hashBytes(context.getImageData(0, 0, 32, 32).data);
    }
  } catch (error) {
    print = "u:" + texture.uuid;
  }
  const t = texture;
  print += "|" + [t.flipY, t.wrapS, t.wrapT, t.offset?.x, t.offset?.y, t.repeat?.x, t.repeat?.y, t.rotation, t.colorSpace, t.channel || 0].join(",");
  PRINTS.set(texture, print);
  return print;
}

// Twee materialen met dezelfde sleutel tekenen precies hetzelfde: dan gebruiken we er 1 (1 tekenbeurt).
export function materialMergeKey(material) {
  if (!material) return "";
  // Een eigen shader of een aangepast materiaal (onBeforeCompile op het materiaal zelf) nooit samen met een ander.
  const own = (key) => Object.prototype.hasOwnProperty.call(material, key);
  const custom = material.isShaderMaterial || material.isRawShaderMaterial || own("onBeforeCompile") || own("customProgramCacheKey");
  if (custom) return "uuid:" + material.uuid;
  const m = material;
  const hex = (color) => (color && typeof color.getHexString === "function" ? color.getHexString() : "");
  const parts = [m.type, hex(m.color), hex(m.emissive), m.emissiveIntensity, m.roughness, m.metalness, m.opacity, m.transparent, m.alphaTest, m.side,
    m.vertexColors, m.flatShading, m.envMapIntensity, m.depthWrite, m.depthTest, m.normalScale?.x, m.normalScale?.y, m.aoMapIntensity,
    m.userData?.gkTint || "", m.userData?.gkMetalRough ?? "", m.envMap ? m.envMap.uuid : ""];
  for (const key of MAP_KEYS) parts.push(m[key] ? textureFingerprint(m[key]) : "");
  return parts.join(";");
}

function sameMatrix(a, b, tolerance = 1e-5) {
  for (let i = 0; i < 16; i += 1) if (Math.abs(a.elements[i] - b.elements[i]) > tolerance) return false;
  return true;
}
function matrixKey(matrix) {
  return matrix.elements.map((value) => Math.round(value * 1e5)).join(",");
}

// Welke stukken samen kunnen: zichtbaar, buigt mee (SkinnedMesh), geen vormsleutels, en elk bot bestaat in het skelet
// van het eerste stuk van het lijf (met dezelfde rust-houding). Wapens en schilden (gkGear zonder gkWear) blijven los.
function collectParts(character) {
  const candidates = [];
  character.traverseVisible(function (child) {
    if (!child.isSkinnedMesh || !child.skeleton || !child.geometry?.attributes?.position) return;
    if (child.userData?.gkMergedMesh) return;
    if (child.userData?.gkGear && !child.userData?.gkWear) return;
    if (child.geometry.morphAttributes && Object.keys(child.geometry.morphAttributes).length) return;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    if (!materials.length || materials.some((material) => !material || MAP_KEYS.some((key) => material[key] && (material[key].channel || 0) !== 0))) return;
    candidates.push(child);
  });
  const ref = candidates.find((mesh) => !mesh.userData?.gkWear) || candidates[0];
  if (!ref) return { ref: null, parts: [] };
  const refBones = ref.skeleton.bones;
  const parts = [];
  for (const mesh of candidates) {
    const bones = mesh.skeleton.bones;
    let boneMap = null;
    if (bones !== refBones && !(bones.length === refBones.length && bones.every((bone, index) => bone === refBones[index]))) {
      boneMap = bones.map((bone) => refBones.indexOf(bone));
      if (boneMap.some((index) => index < 0)) continue;
    }
    const fits = bones.every((bone, index) => {
      const at = boneMap ? boneMap[index] : index;
      return sameMatrix(mesh.skeleton.boneInverses[index], ref.skeleton.boneInverses[at], 1e-4);
    });
    if (!fits) continue;
    parts.push({ mesh, boneMap });
  }
  return { ref, parts };
}

function rangesOf(mesh) {
  const geometry = mesh.geometry;
  const total = geometry.index ? geometry.index.count : geometry.attributes.position.count;
  if (!Array.isArray(mesh.material)) return [{ start: 0, count: total, material: mesh.material }];
  const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: total, materialIndex: 0 }];
  return groups.map((group) => ({ start: group.start, count: Math.min(group.count, total - group.start), material: mesh.material[group.materialIndex] })).filter((range) => range.material && range.count > 0);
}

// U5b (Kevin 2-12, onder 60 draws): 1 plaatje per character. Lijf en harnas hebben elk een eigen plaatje (2-3
// tekenbeurten per speler, met 25 bots 75). Hier zetten we de plaatjes naast elkaar in 1 groot plaatje (atlas) en
// schuiven de UV's van elk stuk naar zijn eigen vak: 1 materiaal = 1 tekenbeurt. Kleur (ook de U4-tint) gaat mee in
// het plaatje; ruwheid, metaal en "metaal glimt" (R) in een tweede plaatje. Alleen als alles past (gewone materialen,
// UV's binnen het plaatje); anders blijft het zoals het was. Gedeeld door iedereen met hetzelfde harnas.
const ATLASES = new Map(); // sleutel → { key, material, refs }
const ATLAS_MAX = 2048;
const ATLAS_NO_MAPS = ["emissiveMap", "alphaMap", "aoMap", "bumpMap", "lightMap", "displacementMap", "clearcoatMap", "clearcoatNormalMap",
  "clearcoatRoughnessMap", "sheenColorMap", "sheenRoughnessMap", "transmissionMap", "thicknessMap", "specularIntensityMap", "specularColorMap",
  "iridescenceMap", "iridescenceThicknessMap", "anisotropyMap"];

function drawableTexture(texture) {
  if (!texture || texture.isCompressedTexture || texture.isDataTexture || texture.isVideoTexture) return false;
  const image = texture.image;
  if (!image || !(Number(image.width) > 0) || !(Number(image.height) > 0)) return false;
  return !(image.data && typeof image.data.length === "number");
}
function uvMatrixOf(texture) {
  if (!texture) return null;
  if (texture.matrixAutoUpdate !== false && typeof texture.updateMatrix === "function") texture.updateMatrix();
  return texture.matrix ? Array.from(texture.matrix.elements) : null;
}
function baseRoughness(material) {
  const base = Number(material.userData?.gkMetalRough);
  return Number.isFinite(base) ? base : material.roughness;
}
function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value) || 0));
}
function atlasCanvas(width, height, options) {
  const canvas = typeof options.createCanvas === "function" ? options.createCanvas(width, height) : document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// Mag dit in 1 plaatje? Per materiaal: hoe zijn UV's te lezen (welk plaatje bepaalt de UV, omgedraaid of niet).
function atlasPlan(materials, options) {
  if (options.atlas === false || materials.length < 2) return null;
  if (typeof options.createCanvas !== "function" && typeof document === "undefined") return null;
  const first = materials[0];
  const normals = new Set();
  const uvs = [];
  for (const m of materials) {
    if (!m || !m.isMeshStandardMaterial) return null;
    const own = (key) => Object.prototype.hasOwnProperty.call(m, key);
    if (own("onBeforeCompile") || own("customProgramCacheKey")) return null;
    if (m.transparent || m.opacity < 1 || m.alphaTest !== first.alphaTest || m.side !== first.side || m.vertexColors || m.wireframe
      || Boolean(m.flatShading) !== Boolean(first.flatShading)) return null;
    if (ATLAS_NO_MAPS.some((key) => m[key])) return null;
    if (m.isMeshPhysicalMaterial && ((m.clearcoat || 0) > 0 || (m.sheen || 0) > 0 || (m.transmission || 0) > 0 || (m.iridescence || 0) > 0)) return null;
    if (m.emissive && m.emissiveIntensity > 0 && m.emissive.r + m.emissive.g + m.emissive.b > 0.001) return null;
    if (Boolean(m.roughnessMap) !== Boolean(m.metalnessMap) || (m.roughnessMap && m.roughnessMap !== m.metalnessMap)) return null;
    const maps = ["map", "normalMap", "roughnessMap"].map((key) => m[key]).filter(Boolean);
    if (maps.some((texture) => !drawableTexture(texture))) return null;
    if (m.normalMap) normals.add(m.normalScale.x + "," + m.normalScale.y + "," + m.normalMapType);
    const matrix = uvMatrixOf(maps[0]);
    for (const texture of maps.slice(1)) {
      if (texture.flipY !== maps[0].flipY) return null;
      const other = uvMatrixOf(texture);
      if (matrix && other && other.some((value, index) => Math.abs(value - matrix[index]) > 1e-6)) return null;
    }
    uvs.push(maps.length ? { matrix, flipY: maps[0].flipY === true } : null);
  }
  if (normals.size > 1) return null;
  let size = 64;
  for (const m of materials) for (const key of ["map", "normalMap", "roughnessMap"]) {
    const image = m[key]?.image;
    if (image) size = Math.max(size, Number(image.width) || 0, Number(image.height) || 0);
  }
  size = Math.min(1024, 2 ** Math.ceil(Math.log2(size)));
  const cols = Math.ceil(Math.sqrt(materials.length));
  const rows = Math.ceil(materials.length / cols);
  while (size > 64 && Math.max(cols, rows) * size > ATLAS_MAX) size /= 2;
  const metal = materials.map((m) => m.metalness >= 0.05);
  const needMr = materials.some((m, index) => metal[index] || m.roughnessMap || Math.abs(baseRoughness(m) - baseRoughness(first)) > 1e-3
    || Math.abs(m.metalness - first.metalness) > 1e-3);
  return {
    size, cols, rows, pad: Math.max(2, size / 64), width: cols * size, height: rows * size, uvs,
    normal: materials.some((m) => m.normalMap), mr: needMr, metal
  };
}

// UV van een hoekpunt (materiaal index) naar zijn vak in het grote plaatje. null = buiten het plaatje (herhalend).
function atlasUv(plan, index, u, v, out) {
  const info = plan.uvs[index];
  let x = 0.5;
  let y = 0.5;
  if (info) {
    const e = info.matrix;
    x = e ? e[0] * u + e[3] * v + e[6] : u;
    y = e ? e[1] * u + e[4] * v + e[7] : v;
    if (x < -0.01 || x > 1.01 || y < -0.01 || y > 1.01) return null;
    x = clamp01(x);
    y = clamp01(y);
    if (info.flipY) y = 1 - y;
  }
  const col = index % plan.cols;
  const row = Math.floor(index / plan.cols);
  const inner = plan.size - 2 * plan.pad;
  out[0] = (col * plan.size + plan.pad + x * inner) / plan.width;
  out[1] = (row * plan.size + plan.pad + y * inner) / plan.height;
  return out;
}

// Per stuk: welk vak hoort bij elk hoekpunt. null = past niet (een hoekpunt in 2 materialen of UV buiten het plaatje).
function atlasCells(plan, entries) {
  const out = [0, 0];
  for (const entry of entries) {
    const geometry = entry.mesh.geometry;
    const uv = geometry.attributes.uv;
    const cells = new Int16Array(geometry.attributes.position.count).fill(-1);
    for (const range of entry.ranges) {
      for (let i = range.start; i < range.start + range.count; i += 1) {
        const vertex = geometry.index ? geometry.index.getX(i) : i;
        if (cells[vertex] === range.group) continue;
        if (cells[vertex] !== -1) return false;
        cells[vertex] = range.group;
        if (plan.uvs[range.group] && (!uv || !atlasUv(plan, range.group, uv.getX(vertex), uv.getY(vertex), out))) return false;
      }
    }
    entry.cells = cells;
  }
  return true;
}

function paintAtlas(plan, materials, kind, options) {
  const canvas = atlasCanvas(plan.width, plan.height, options);
  const context = canvas.getContext("2d");
  materials.forEach(function (m, index) {
    const x = (index % plan.cols) * plan.size;
    const y = Math.floor(index / plan.cols) * plan.size;
    const size = plan.size;
    const pad = plan.pad;
    const fill = function (style, operation) {
      context.globalCompositeOperation = operation || "source-over";
      context.fillStyle = style;
      context.fillRect(x, y, size, size);
      context.globalCompositeOperation = "source-over";
    };
    // Eerst groot (de rand rond het vak, tegen naden bij kleine mipmaps), dan precies in het vak.
    const draw = function (texture) {
      context.drawImage(texture.image, x, y, size, size);
      context.drawImage(texture.image, x + pad, y + pad, size - 2 * pad, size - 2 * pad);
    };
    if (kind === "color") {
      const color = "#" + (m.color ? m.color.getHexString() : "ffffff");
      if (m.map) { draw(m.map); fill(color, "multiply"); } else fill(color);
    } else if (kind === "normal") {
      if (m.normalMap) draw(m.normalMap); else fill("rgb(128,128,255)");
    } else {
      // G = ruwheid, B = metaal (zoals glTF), R = glimt als metaal (1) of niet (0).
      const g = Math.round(clamp01(baseRoughness(m)) * 255);
      const b = Math.round(clamp01(m.metalness) * 255);
      if (m.roughnessMap) { draw(m.roughnessMap); fill("rgb(255," + g + "," + b + ")", "multiply"); } else fill("rgb(0," + g + "," + b + ")");
      if (plan.metal[index]) fill("rgb(255,0,0)", "lighten"); else fill("rgb(0,255,255)", "darken");
    }
  });
  return canvas;
}

function atlasTexture(THREE, canvas, color) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// Metaal glimt van de omgeving (envMap, metaal-schuifjes), het lijf niet: R in het tweede plaatje zegt waar.
function envMaskShader(shader) {
  shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_maps>", [
    "#include <lights_fragment_maps>",
    "#ifdef USE_METALNESSMAP",
    "  float gkEnvMask = texture2D( metalnessMap, vMetalnessMapUv ).r;",
    "  iblIrradiance *= gkEnvMask;",
    "  radiance *= gkEnvMask;",
    "#endif"
  ].join("\n"));
}
function envMaskKey() {
  return "gk-atlas-envmask";
}

function acquireAtlas(THREE, key, plan, materials, options) {
  let atlas = ATLASES.get(key);
  if (!atlas) {
    const first = materials[0];
    const material = new THREE.MeshStandardMaterial();
    material.name = "gk-atlas";
    material.map = atlasTexture(THREE, paintAtlas(plan, materials, "color", options), true);
    material.side = first.side;
    material.alphaTest = first.alphaTest;
    material.flatShading = Boolean(first.flatShading);
    if (plan.normal) {
      const withNormal = materials.find((m) => m.normalMap);
      material.normalMap = atlasTexture(THREE, paintAtlas(plan, materials, "normal", options), false);
      material.normalMapType = withNormal.normalMapType;
      material.normalScale.copy(withNormal.normalScale);
    }
    if (plan.mr) {
      const mr = atlasTexture(THREE, paintAtlas(plan, materials, "mr", options), false);
      material.roughnessMap = mr;
      material.metalnessMap = mr;
      material.roughness = 1;
      material.metalness = 1;
      material.onBeforeCompile = envMaskShader;
      material.customProgramCacheKey = envMaskKey;
    } else {
      material.roughness = baseRoughness(first);
      material.metalness = first.metalness;
      if (Number.isFinite(Number(first.userData?.gkMetalRough))) material.userData.gkMetalRough = Number(first.userData.gkMetalRough);
    }
    material.userData.gkAtlas = key;
    atlas = { key, material, refs: 0 };
    ATLASES.set(key, atlas);
  }
  atlas.refs += 1;
  return atlas;
}
function releaseAtlas(key) {
  const atlas = key ? ATLASES.get(key) : null;
  if (!atlas) return;
  atlas.refs -= 1;
  if (atlas.refs > 0) return;
  ATLASES.delete(key);
  for (const name of ["map", "normalMap", "roughnessMap"]) atlas.material[name]?.dispose?.();
  atlas.material.dispose();
}

// Bouwt de samengevoegde vorm: alle hoekpunten van elk stuk 1 keer (omgerekend naar de rust-houding van het eerste stuk),
// en de driehoeken per materiaal achter elkaar (1 groep = 1 tekenbeurt).
function buildGeometry(THREE, ref, entries, groupCount, plan = null) {
  const refBindInverse = ref.bindMatrix.clone().invert();
  let vertexTotal = 0;
  let needColor = 0;
  let missingNormal = false;
  for (const entry of entries) {
    const attributes = entry.mesh.geometry.attributes;
    entry.offset = vertexTotal;
    vertexTotal += attributes.position.count;
    if (attributes.color && entry.ranges.some((range) => range.material.vertexColors)) needColor = Math.max(needColor, attributes.color.itemSize >= 4 ? 4 : 3);
    if (!attributes.normal) missingNormal = true;
  }
  const position = new Float32Array(vertexTotal * 3);
  const normal = missingNormal ? null : new Float32Array(vertexTotal * 3);
  const uv = new Float32Array(vertexTotal * 2);
  const skinIndex = new Uint16Array(vertexTotal * 4);
  const skinWeight = new Float32Array(vertexTotal * 4);
  const color = needColor ? new Float32Array(vertexTotal * needColor).fill(1) : null;
  const vector = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();
  const toRef = new THREE.Matrix4();
  const uvOut = [0, 0];
  for (const entry of entries) {
    const attributes = entry.mesh.geometry.attributes;
    toRef.multiplyMatrices(refBindInverse, entry.mesh.bindMatrix);
    const identity = sameMatrix(toRef, new THREE.Matrix4());
    normalMatrix.getNormalMatrix(toRef);
    for (let i = 0; i < attributes.position.count; i += 1) {
      const at = entry.offset + i;
      vector.fromBufferAttribute(attributes.position, i);
      if (!identity) vector.applyMatrix4(toRef);
      position[at * 3] = vector.x; position[at * 3 + 1] = vector.y; position[at * 3 + 2] = vector.z;
      if (normal) {
        vector.fromBufferAttribute(attributes.normal, i);
        if (!identity) vector.applyMatrix3(normalMatrix).normalize();
        normal[at * 3] = vector.x; normal[at * 3 + 1] = vector.y; normal[at * 3 + 2] = vector.z;
      }
      if (plan) {
        const cell = Math.max(0, entry.cells[i]);
        const mapped = atlasUv(plan, cell, attributes.uv ? attributes.uv.getX(i) : 0.5, attributes.uv ? attributes.uv.getY(i) : 0.5, uvOut) || [0, 0];
        uv[at * 2] = mapped[0]; uv[at * 2 + 1] = mapped[1];
      } else if (attributes.uv) { uv[at * 2] = attributes.uv.getX(i); uv[at * 2 + 1] = attributes.uv.getY(i); }
      for (let k = 0; k < 4; k += 1) {
        const bone = attributes.skinIndex ? attributes.skinIndex.getComponent(i, k) : 0;
        skinIndex[at * 4 + k] = entry.boneMap ? Math.max(0, entry.boneMap[bone] ?? 0) : bone;
        skinWeight[at * 4 + k] = attributes.skinWeight ? attributes.skinWeight.getComponent(i, k) : (k === 0 ? 1 : 0);
      }
      if (color && attributes.color) for (let k = 0; k < needColor; k += 1) color[at * needColor + k] = k < attributes.color.itemSize ? attributes.color.getComponent(i, k) : 1;
    }
  }
  const indices = [];
  const groups = [];
  // Met 1 plaatje: alles in 1 groep (1 tekenbeurt).
  for (let group = 0; group < (plan ? 1 : groupCount); group += 1) {
    const start = indices.length;
    for (const entry of entries) {
      const source = entry.mesh.geometry.index;
      for (const range of entry.ranges) {
        if (!plan && range.group !== group) continue;
        for (let i = range.start; i < range.start + range.count; i += 1) indices.push(entry.offset + (source ? source.getX(i) : i));
      }
    }
    if (indices.length > start) groups.push({ start, count: indices.length - start, materialIndex: group });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  if (normal) geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  geometry.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  if (color) geometry.setAttribute("color", new THREE.BufferAttribute(color, needColor));
  geometry.setIndex(vertexTotal > 65535 ? new THREE.BufferAttribute(new Uint32Array(indices), 1) : new THREE.BufferAttribute(new Uint16Array(indices), 1));
  for (const group of groups) geometry.addGroup(group.start, group.count, group.materialIndex);
  if (!normal) geometry.computeVertexNormals();
  geometry.name = "gk-merged-character";
  return geometry;
}

// Voegt de stukken van character samen. Geeft de staat terug ({ mesh, hidden, draws, parts }) of null als er niets te
// winnen valt (minder dan 2 stukken). Eerder samengevoegd = eerst los, dan opnieuw.
export function mergeCharacter(THREE, character, options = {}) {
  if (!character) return null;
  unmergeCharacter(character);
  const { ref, parts } = collectParts(character);
  if (!ref || parts.length < 2) return null;
  const materials = [];
  const keys = new Map();
  const entries = parts.map(function (part) {
    const ranges = rangesOf(part.mesh).map(function (range) {
      const key = materialMergeKey(range.material);
      if (!keys.has(key)) { keys.set(key, materials.length); materials.push(range.material); }
      return Object.assign(range, { group: keys.get(key) });
    });
    return { mesh: part.mesh, boneMap: part.boneMap, ranges };
  });
  const plan = atlasPlan(materials, options);
  let atlasKey = plan && atlasCells(plan, entries) ? materials.map(materialMergeKey).join("||") + "|" + [plan.size, plan.cols, plan.rows].join("x") : "";
  let atlas = null;
  if (atlasKey) {
    // Lukt het tekenen van het grote plaatje niet (vreemd plaatje): dan gewoon zoals vroeger.
    try { atlas = acquireAtlas(THREE, atlasKey, plan, materials, options); } catch (error) { atlasKey = ""; }
  }
  const geometryKey = (atlasKey ? "A:" + atlasKey + "|" : "") + matrixKey(ref.bindMatrix) + "|" + entries.map((entry) => entry.mesh.geometry.uuid + "@" + matrixKey(entry.mesh.bindMatrix)
    + "#" + entry.ranges.map((range) => range.start + ":" + range.count + ":" + range.group).join(",") + (entry.boneMap ? "m" + entry.boneMap.join(".") : "")).join("|");
  let shared = MERGED.get(geometryKey);
  if (!shared) {
    shared = { key: geometryKey, geometry: buildGeometry(THREE, ref, entries, materials.length, atlasKey ? plan : null), refs: 0 };
    MERGED.set(geometryKey, shared);
    BY_GEOMETRY.set(shared.geometry, shared);
  }
  shared.refs += 1;
  const mesh = new THREE.SkinnedMesh(shared.geometry, atlas ? atlas.material : materials.length === 1 ? materials[0] : materials);
  mesh.name = "gk-merged";
  mesh.userData = { runtimeAlive: true, gkMergedMesh: true, gkAtlasKey: atlasKey || "" };
  // Niet aanklikbaar en de camera botst er niet tegen (net als de stukken; aanklikken gaat via de spelers zelf).
  mesh.raycast = function () {};
  mesh.castShadow = options.castShadow === undefined ? parts.some((part) => part.mesh.castShadow) : options.castShadow === true;
  mesh.receiveShadow = ref.receiveShadow;
  mesh.frustumCulled = ref.frustumCulled;
  mesh.position.copy(ref.position);
  mesh.quaternion.copy(ref.quaternion);
  mesh.scale.copy(ref.scale);
  (ref.parent || character).add(mesh);
  mesh.bind(ref.skeleton, ref.bindMatrix.clone());
  const hidden = parts.map((part) => part.mesh);
  for (const part of hidden) part.visible = false;
  const state = { mesh, hidden, parts: hidden.length, draws: shared.geometry.groups.length || 1 };
  character.userData = character.userData || {};
  character.userData.gkMerge = state;
  return state;
}

// Alles weer los (voor omkleden of als samenvoegen uit gaat): de stukken komen terug zoals ze waren.
export function unmergeCharacter(character) {
  const state = character?.userData?.gkMerge;
  if (!state) return false;
  delete character.userData.gkMerge;
  state.mesh.parent?.remove(state.mesh);
  for (const mesh of state.hidden) mesh.visible = true;
  releaseMergedMesh(state.mesh);
  return true;
}

// De gedeelde vorm 1 keer minder in gebruik; de laatste ruimt hem op. Twee keer loslaten telt 1 keer.
export function releaseMergedMesh(mesh) {
  if (!mesh?.userData?.gkMergedMesh || mesh.userData.gkReleased) return;
  mesh.userData.gkReleased = true;
  releaseAtlas(mesh.userData.gkAtlasKey);
  const shared = BY_GEOMETRY.get(mesh.geometry);
  if (!shared) return;
  shared.refs -= 1;
  if (shared.refs > 0) return;
  MERGED.delete(shared.key);
  shared.geometry.dispose();
}

export function mergedGeometryCount() {
  return MERGED.size;
}

export function atlasCount() {
  return ATLASES.size;
}
