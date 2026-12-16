// Uitrusting U1a (25-11): bevestigpunten op het lichaam (rechterhand, linkerhand, rug, heup).
// Puur: geen three-import. De editor (🧍 Passen), straks de game (U1b) en de tests delen dit bestand;
// wie objecten maakt geeft zijn eigen THREE mee.
//
// Opbouw aan het bot:  bot → schaal-gelijk (zelfde schaal als het hele character) → punt (verschuiving per
// uiterlijk, Klasse > Bevestigpunten) → houder (verschuiving, draai en grootte van het item) → het model.
// Zo zijn alle verschuivingen in meters, ook als het skelet zelf in centimeters is (Mixamo-armature 0,01).

export const ATTACH_POINTS = Object.freeze([
  Object.freeze({ key: "right_hand", name: "Rechterhand", icon: "✋", bones: Object.freeze(["RightHand"]) }),
  Object.freeze({ key: "left_hand", name: "Linkerhand", icon: "🤚", bones: Object.freeze(["LeftHand"]) }),
  Object.freeze({ key: "back", name: "Rug", icon: "🎒", bones: Object.freeze(["Spine2", "Spine1", "Spine"]) }),
  Object.freeze({ key: "hip", name: "Heup", icon: "🩳", bones: Object.freeze(["Hips"]) })
]);
export const ATTACH_POINT_KEYS = Object.freeze(ATTACH_POINTS.map((point) => point.key));

// U2a/U3 (30-11): een harnasstuk (hoofd, borst, handen, benen, voeten) hangt niet aan één bot maar buigt mee met het
// hele lijf: het stuk heeft zelf het skelet (zelfde botnamen) en de game bindt het aan de botten van het character.
export const WEAR_POINT = "body";
const SLOT_POINT = Object.freeze({ main_hand: "right_hand", off_hand: "left_hand", head: WEAR_POINT, chest: WEAR_POINT, hands: WEAR_POINT, legs: WEAR_POINT, feet: WEAR_POINT, outfit: WEAR_POINT });
const DEG = Math.PI / 180;
const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

export function attachPointDef(key) {
  return ATTACH_POINTS.find((point) => point.key === key) || null;
}

const slotKeyOf = (item) => String(item?.equipSlot || item?.equipmentSlotRef || "").replace(/^equipment_slot\./, "");

// Welk punt een item gebruikt: het eigen veld "Waar op het lichaam", anders vanzelf uit de uitrustingsplek.
export function attachPointForItem(item) {
  const own = String(item?.bodyPoint || "auto");
  if (own !== "auto" && (ATTACH_POINT_KEYS.includes(own) || own === WEAR_POINT)) return own;
  return SLOT_POINT[slotKeyOf(item)] || null;
}

// Kostuum K1 (Kevin 11-12): een outfit (vak Outfit, met een model) neemt het uiterlijk over van het harnas op borst,
// handen, benen en voeten. Welke lijfstukken weg moeten (handen wel of niet) zegt de outfit zelf met Verbergt van het lijf.
// K1b: een outfit kan een kap hebben: een los object in dezelfde glb waarvan de naam eindigt op _Kap (vinkje "Heeft een
// kap", veld outfitHidesHead). Met de kap op gaan het haar en het vak Hoofd (helm, muts) weg; het gezicht blijft.
// Knop Hoofddeksel tonen (C) uit = de server zet HEADWEAR_OFF in de lijst: geen helm, geen muts en geen kap.
export const OUTFIT_SLOT = "outfit";
export const OUTFIT_COVERS = Object.freeze(["chest", "hands", "legs", "feet"]);
export const HEADWEAR_OFF = "gk.headwear.off";
export const HOOD_TAGS = Object.freeze(["kap", "hood"]);
const outfitHasHood = (item) => item?.outfitHidesHead === true;
export function outfitCoveredSlots(itemIds, items, wearerModel = null) {
  const covered = new Set();
  const list = Array.isArray(itemIds) ? itemIds : [];
  if (list.includes(HEADWEAR_OFF)) covered.add("head");
  for (const itemId of list) {
    const item = items && typeof items === "object" ? items[itemId] : null;
    if (!item || slotKeyOf(item) !== OUTFIT_SLOT || !bodyModelForItem(item, wearerModel)) continue;
    for (const slot of OUTFIT_COVERS) covered.add(slot);
    if (outfitHasHood(item)) covered.add("head");
  }
  return covered;
}

// Het model aan het lichaam: eigen model, anders het model op de grond.
// M2 (15-12): met wearerModel (het lijf van de drager) de versie voor dat lichaam (item.bodyModels, op naam gevonden bij
// de build: Man_IJzer_Borst → Vrouw_IJzer_Borst). Geen versie voor dat lijf = null (stuk niet tonen). Een lijf zonder
// 🧍 Lichaam-kaart (of een item zonder versies) houdt het gewone model.
export function bodyModelForItem(item, wearerModel = null) {
  const map = item?.bodyModels;
  if (wearerModel && map && typeof map === "object" && Object.prototype.hasOwnProperty.call(map, wearerModel)) {
    return String(map[wearerModel] || "").trim() || null;
  }
  return String(item?.bodyModelAssetId || item?.worldModelAssetId || "").trim() || null;
}

// U2a (30-11): het lijf in stukken. Een stuk heet in Blender bijv. "Man_Borst"; het woord na de laatste _ is het stuk
// ("borst"). Zo verbergt "borst" op een item Man_Borst en Vrouw_Borst. Een losse naam zonder _ telt helemaal.
export function bodyPartTag(name) {
  const parts = String(name || "").toLowerCase().split(/[_\s]+/).filter(Boolean);
  while (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) parts.pop();
  return (parts[parts.length - 1] || "").replace(/\.\d+$/, "").replace(/[^a-z0-9.:-]/g, "");
}

// Wat een item verbergt (veld "Verbergt van het lijf"): netjes, kleine letters, zonder dubbele.
export function normalizeBodyHides(value) {
  const out = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const tag = bodyPartTag(entry);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out.slice(0, 16);
}

export function bodyPartHidden(name, hides) {
  const list = Array.isArray(hides) ? hides : [];
  if (!list.length) return false;
  const tag = bodyPartTag(name);
  const full = String(name || "").toLowerCase();
  return list.some((entry) => entry === tag || entry === full);
}

// De stukken van een lijf (meshes met een naam), voor de knoppen bij 🧍 Passen.
export function bodyPartTags(root) {
  const out = [];
  root?.traverse?.((object) => {
    if (!object.isMesh || object.userData?.gkWear || object.userData?.gkGear) return;
    const tag = bodyPartTag(object.name);
    if (tag && !out.includes(tag)) out.push(tag);
  });
  return out;
}

export function boneNames(root) {
  const names = [];
  root?.traverse?.((object) => { if (object.isBone && object.name) names.push(object.name); });
  return names;
}

// Past een botnaam bij een gezochte naam? "mixamorigRightHand" en "mixamorig:RightHand" passen bij RightHand,
// "RightHandIndex1" niet.
export function boneNameMatches(name, wanted) {
  const a = String(name || "").toLowerCase();
  const b = String(wanted || "").toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  if (!a.endsWith(b)) return false;
  const before = a.slice(0, a.length - b.length);
  return /(^|[^a-z0-9])$/.test(before) || /mixamorig[:_]?$/.test(before);
}

// Het bot voor een punt: het gekozen bot als dat bestaat, anders vanzelf op naam.
export function findAttachBone(root, pointKey, boneName = "") {
  const bones = [];
  root?.traverse?.((object) => { if (object.isBone) bones.push(object); });
  if (!bones.length) return null;
  if (boneName) {
    const own = bones.find((bone) => bone.name === boneName);
    if (own) return own;
  }
  for (const wanted of attachPointDef(pointKey)?.bones || []) {
    const hit = bones.find((bone) => boneNameMatches(bone.name, wanted));
    if (hit) return hit;
  }
  return null;
}

// Verschuiving van het item (velden van 👕 Aan het lichaam).
export function itemBodyOffset(item) {
  return {
    x: num(item?.bodyX), y: num(item?.bodyY), z: num(item?.bodyZ),
    rx: num(item?.bodyRotX), ry: num(item?.bodyRotY), rz: num(item?.bodyRotZ),
    s: Math.max(0.01, num(item?.bodyScaleBp, 10000) / 10000)
  };
}

// Verschuiving van het punt van een uiterlijk (Klasse > Bevestigpunten).
export function lookPointEntry(attachPoints, assetId, pointKey) {
  const entry = attachPoints && typeof attachPoints === "object" ? attachPoints[assetId]?.[pointKey] : null;
  return entry && typeof entry === "object" ? entry : {};
}

export function pointOffset(entry) {
  return { x: num(entry?.x), y: num(entry?.y), z: num(entry?.z), rx: num(entry?.rx), ry: num(entry?.ry), rz: num(entry?.rz), s: 1 };
}

const round = (value, step) => Math.round(value / step) * step;
const angle = (value) => { const a = round(((num(value) % 360) + 360) % 360, 0.1); return a >= 360 ? 0 : Number(a.toFixed(1)); };

// Netjes voor opslaan: mm en tienden van graden; nullen weglaten.
export function cleanPointEntry(offset, bone = "") {
  const out = {};
  if (bone) out.bone = String(bone).slice(0, 120);
  for (const key of ["x", "y", "z"]) { const v = Number(round(Math.max(-2, Math.min(2, num(offset?.[key]))), 0.001).toFixed(3)); if (v) out[key] = v; }
  for (const key of ["rx", "ry", "rz"]) { const v = angle(offset?.[key]); if (v) out[key] = v; }
  return out;
}

export function itemOffsetFields(offset) {
  return {
    bodyX: Number(round(Math.max(-2, Math.min(2, num(offset?.x))), 0.001).toFixed(3)),
    bodyY: Number(round(Math.max(-2, Math.min(2, num(offset?.y))), 0.001).toFixed(3)),
    bodyZ: Number(round(Math.max(-2, Math.min(2, num(offset?.z))), 0.001).toFixed(3)),
    bodyRotX: angle(offset?.rx), bodyRotY: angle(offset?.ry), bodyRotZ: angle(offset?.rz),
    bodyScaleBp: Math.max(100, Math.min(100000, Math.round(num(offset?.s, 1) * 10000)))
  };
}

function applyOffset(object, offset) {
  object.position.set(num(offset?.x), num(offset?.y), num(offset?.z));
  object.rotation.set(num(offset?.rx) * DEG, num(offset?.ry) * DEG, num(offset?.rz) * DEG, "XYZ");
  const s = num(offset?.s, 1);
  object.scale.set(s, s, s);
}

// Hangt een model aan een bot. Geeft { level, point, holder } terug; setAttachOffsets past het daarna aan.
export function attachToBone(THREE, characterRoot, bone, model, point = null, item = null) {
  characterRoot.updateMatrixWorld(true);
  const rootScale = new THREE.Vector3();
  const boneScale = new THREE.Vector3();
  characterRoot.getWorldScale(rootScale);
  bone.getWorldScale(boneScale);
  const level = new THREE.Group();
  level.name = "gkAttachLevel";
  level.scale.set(rootScale.x / (boneScale.x || 1), rootScale.y / (boneScale.y || 1), rootScale.z / (boneScale.z || 1));
  const pointGroup = new THREE.Group();
  pointGroup.name = "gkAttachPoint";
  const holder = new THREE.Group();
  holder.name = "gkAttachItem";
  bone.add(level);
  level.add(pointGroup);
  pointGroup.add(holder);
  if (model) holder.add(model);
  const attach = { level, point: pointGroup, holder };
  setAttachOffsets(attach, point, item);
  return attach;
}

export function setAttachOffsets(attach, point, item) {
  if (!attach) return;
  applyOffset(attach.point, Object.assign({}, point || {}, { s: 1 }));
  applyOffset(attach.holder, item || { s: 1 });
  attach.level.updateMatrixWorld(true);
}

export function detachFromBone(attach) {
  attach?.level?.parent?.remove(attach.level);
}

// Uitrusting U1b (25-11): wat een speler draagt (item-ID's van de server) → wat er aan het lichaam hangt.
// items = catalogs.items (de build), lookPoints = attachPoints van dit uiterlijk (Klasse > ✋). Alleen items met een
// punt (wapenhand, andere hand of een eigen punt) en een model. Puur en gesorteerd, zodat een gelijke lijst gelijk blijft.
// M2: wearerModel = het lijf van de drager (Man of Vrouw), voor de juiste versie van elk kledingstuk.
export function gearFromItems(itemIds, items, lookPoints = null, wearerModel = null) {
  const out = [];
  const ids = Array.isArray(itemIds) ? itemIds : [];
  const covered = outfitCoveredSlots(ids, items, wearerModel);
  const headwearOff = ids.includes(HEADWEAR_OFF);
  for (const itemId of ids) {
    const item = items && typeof items === "object" ? items[itemId] : null;
    if (!item) continue;
    // Kostuum K1: onder een outfit zie je het harnas niet (het telt wel mee, dat beslist de server).
    if (covered.has(slotKeyOf(item))) continue;
    const pointKey = attachPointForItem(item);
    const assetId = bodyModelForItem(item, wearerModel);
    if (!pointKey || !assetId) continue;
    // U3 (30-11): een harnasstuk buigt mee met het lijf en verbergt de stukken eronder.
    // U4 (1-12): kleur op het lichaam (ijzer, staal, goud met hetzelfde model).
    const tint = tintOfItem(item);
    if (pointKey === WEAR_POINT) {
      const worn = { itemId: String(itemId), assetId, pointKey, wear: true, hides: normalizeBodyHides(item.bodyHides) };
      // K1b: outfit met kap. Kap op = haar weg; Hoofddeksel tonen uit = het kap-object weg en het haar blijft.
      if (slotKeyOf(item) === OUTFIT_SLOT && outfitHasHood(item)) {
        if (headwearOff) {
          worn.hides = worn.hides.filter((tag) => tag !== "haar");
          worn.hideMeshes = HOOD_TAGS.slice();
        } else if (!worn.hides.includes("haar")) worn.hides.push("haar");
      }
      if (tint) worn.tint = tint;
      out.push(worn);
      continue;
    }
    const entry = lookPoints && typeof lookPoints === "object" && lookPoints[pointKey] && typeof lookPoints[pointKey] === "object" ? lookPoints[pointKey] : {};
    const row = { itemId: String(itemId), assetId, pointKey, boneName: typeof entry.bone === "string" ? entry.bone : "", point: pointOffset(entry), item: itemBodyOffset(item) };
    if (tint) row.tint = tint;
    // L3 (26-11): geeft het item licht (fakkel), dan brandt de vlam in de hand.
    if (item.light && typeof item.light === "object") row.light = Object.assign({}, item.light);
    out.push(row);
  }
  return out.sort((a, b) => (a.pointKey + a.itemId).localeCompare(b.pointKey + b.itemId));
}

// U2a/U3 (30-11): een harnasstuk (eigen glb met het stuk en hetzelfde skelet) buigt mee met het lijf. We maken een
// nieuwe SkinnedMesh met dezelfde geometrie en hetzelfde materiaal als de cache (niets gekopieerd) en binden hem aan
// de botten van het character, op naam. Zijn de botten precies gelijk (zelfde Mixamo-lijf), dan delen ze ook het
// skelet: de botten worden dan 1 keer per beeld uitgerekend. Daarna gaan de stukken van het lijf eronder uit
// (veld Verbergt van het lijf), zodat er niets doorheen prikt. Geeft { wear, meshes, hidden } terug.
// THREE komt van de aanroeper (dit bestand importeert geen three).
// K1b: skipTags = stukken uit het bestand die niet mee mogen (de kap als Hoofddeksel tonen uit staat); ze worden niet
// eens aangemaakt, dus ze kosten ook niets.
export function wearOnBody(THREE, character, sourceScene, hides = [], castShadow = false, skipTags = null) {
  // M3 (16-12): missingBones = botten van het stuk die het lijf niet heeft (voor de melding in de editor).
  const worn = { wear: true, meshes: [], hidden: [], missingBones: [] };
  if (!character || !sourceScene) return worn;
  const bones = new Map();
  const nodes = new Map();
  let body = null;
  character.traverse(function (child) {
    // Wat al aan het lijf hangt (wapen, ander harnas) telt niet mee.
    if (child.userData?.gkGear) return;
    if (child.name && !nodes.has(child.name)) nodes.set(child.name, child);
    if (child.isBone && child.name && !bones.has(child.name)) bones.set(child.name, child);
    if (!body && child.isSkinnedMesh && child.skeleton) body = child;
  });
  if (!body) return worn;
  const boneList = Array.from(bones.values());
  const findByName = (name) => bones.get(name) || boneList.find((bone) => boneNameMatches(bone.name, name) || boneNameMatches(name, bone.name)) || null;
  // M3 (Kevin 16-12): Blender maakt van een dubbele naam "Head.001"; three haalt de punt weg ("Head001"). Dat is gewoon Head.
  const findBone = (name) => findByName(name) || (/[._]?\d{3}$/.test(String(name || "")) ? findByName(String(name).replace(/[._]?\d{3}$/, "")) : null);
  sourceScene.updateMatrixWorld(true);
  sourceScene.traverse(function (source) {
    if (!source.isSkinnedMesh || !source.skeleton) return;
    if (Array.isArray(skipTags) && skipTags.length && skipTags.includes(bodyPartTag(source.name))) return;
    const sourceBones = source.skeleton.bones;
    const mapped = sourceBones.map((bone) => findBone(bone?.name));
    const inverses = source.skeleton.boneInverses.map((matrix) => matrix.clone());
    // M3 (Kevin 16-12): een paar botten die het lijf niet heeft (HeadTop_End, vingers) volgen het bot erboven, met de
    // stand van dat bot. Mist meer dan een kwart, dan is het een ander skelet: niets tonen.
    const missing = sourceBones.filter((bone, index) => !mapped[index]).map((bone) => bone?.name || "?");
    for (const name of missing) if (!worn.missingBones.includes(name)) worn.missingBones.push(name);
    if (!mapped.length || missing.filter((name) => !NEUTRAL_BONE.test(name)).length * 4 > mapped.length) return;
    // neutral_bone (Blender-export): punten zonder vertex group. Die volgen het bot waar de meeste punten van het stuk aan
    // hangen (bij een helm: Head).
    const neutral = sourceBones.findIndex((bone, index) => !mapped[index] && NEUTRAL_BONE.test(bone?.name || ""));
    if (neutral >= 0) {
      const main = dominantJoint(source.geometry, mapped.length, (index) => index !== neutral && Boolean(mapped[index]));
      if (main >= 0) { mapped[neutral] = mapped[main]; inverses[neutral] = source.skeleton.boneInverses[main].clone(); }
    }
    for (let index = 0; index < mapped.length; index += 1) {
      if (mapped[index]) continue;
      for (let parent = sourceBones[index]?.parent; parent; parent = parent.parent) {
        const at = sourceBones.indexOf(parent);
        if (at >= 0 && mapped[at]) { mapped[index] = mapped[at]; inverses[index] = source.skeleton.boneInverses[at].clone(); break; }
      }
    }
    if (mapped.some((bone) => !bone)) return;
    const shared = body.skeleton.bones.length === mapped.length && mapped.every((bone, index) => bone === body.skeleton.bones[index]);
    const skeleton = shared ? body.skeleton : new THREE.Skeleton(mapped, inverses);
    const mesh = new THREE.SkinnedMesh(source.geometry, source.material);
    mesh.name = source.name;
    mesh.userData = { runtimeAlive: true, runtimeResourcesShared: true, gkGear: true, gkWear: true };
    // Niet aanklikbaar en de camera botst er niet tegen: het hoort bij het character.
    mesh.raycast = function () {};
    mesh.castShadow = castShadow === true || body.castShadow === true;
    mesh.receiveShadow = body.receiveShadow;
    mesh.frustumCulled = body.frustumCulled;
    mesh.position.copy(source.position);
    mesh.quaternion.copy(source.quaternion);
    mesh.scale.copy(source.scale);
    const parent = (source.parent?.name && nodes.get(source.parent.name)) || body.parent || character;
    parent.add(mesh);
    mesh.bind(skeleton, source.bindMatrix.clone());
    worn.meshes.push(mesh);
  });
  if (worn.meshes.length) hideBodyParts(character, worn, hides);
  return worn;
}

// Het bot met het meeste gewicht in een SkinnedMesh-vorm (skinIndex/skinWeight), alleen botten waarvoor ok(index) geldt.
const NEUTRAL_BONE = /^neutral_?bone$/i;
function dominantJoint(geometry, count, ok) {
  const index = geometry?.attributes?.skinIndex;
  const weight = geometry?.attributes?.skinWeight;
  if (!index || !weight) return -1;
  const totals = new Float64Array(count);
  const getters = ["getX", "getY", "getZ", "getW"];
  for (let vertex = 0; vertex < index.count; vertex += 1) {
    for (const get of getters) {
      const joint = index[get](vertex);
      if (joint >= 0 && joint < count && ok(joint)) totals[joint] += weight[get](vertex);
    }
  }
  let best = -1;
  for (let joint = 0; joint < count; joint += 1) if (totals[joint] > 0 && (best < 0 || totals[joint] > totals[best])) best = joint;
  return best;
}

export function hideBodyParts(character, worn, hides) {
  for (const mesh of worn.hidden) mesh.visible = true;
  worn.hidden = [];
  if (!character || !Array.isArray(hides) || !hides.length) return;
  character.traverse(function (child) {
    if (!child.isMesh || child.userData?.gkWear || child.userData?.gkGear || !child.visible) return;
    if (bodyPartHidden(child.name, hides)) { child.visible = false; worn.hidden.push(child); }
  });
}

// U4 (Kevin 1-12): kleur op het lichaam. Eén vorm voor veel items: een ijzeren en een stalen borst zijn hetzelfde model
// met een andere kleur (item, blok 👕 Aan het lichaam). Alleen metaal = alleen materialen met Metallic (Blender) vanaf
// 0,5, zodat leer en stof hun eigen kleur houden. Het gekleurde materiaal is een kopie die gedeeld wordt door iedereen
// met hetzelfde item (cache van de aanroeper); het origineel in de cache blijft zoals het is.
export const TINT_ON = Object.freeze(["none", "metal", "all"]);
export function tintOfItem(item) {
  const on = item?.bodyTintOn === "all" ? "all" : item?.bodyTintOn === "metal" ? "metal" : "";
  const color = typeof item?.bodyTint === "string" && /^#[0-9a-f]{6}$/i.test(item.bodyTint) ? item.bodyTint.toLowerCase() : "";
  if (!on || !color) return null;
  const pct = Number.isFinite(Number(item.bodyTintPct)) ? Math.max(0, Math.min(100, Math.round(Number(item.bodyTintPct)))) : 100;
  return pct > 0 ? { color, pct, on } : null;
}
export function tintKey(tint) {
  return tint ? tint.color + "|" + tint.pct + "|" + tint.on : "";
}

// Gekleurde kopie → origineel, zodat opnieuw kleuren (of de kleur eraf halen) altijd vanaf het origineel gaat.
const TINT_BASE = new WeakMap();
export function tintedMaterial(THREE, material, tint, cache = null) {
  const base = (material && TINT_BASE.get(material)) || material;
  if (!base || !tint || !base.color) return base;
  if (tint.on === "metal" && !(Number(base.metalness) >= 0.5)) return base;
  // U2b: huidskleur alleen op het huid-materiaal (naam met "huid" of "skin" in Blender).
  if (tint.on === "skin" && !isSkinMaterial(base)) return base;
  const key = base.uuid + "|" + tintKey(tint);
  const cached = cache?.get(key);
  if (cached) return cached;
  const out = base.clone();
  out.color.multiply(new THREE.Color(1, 1, 1).lerp(new THREE.Color(tint.color), tint.pct / 100));
  out.userData.gkTint = tintKey(tint);
  TINT_BASE.set(out, base);
  if (cache) cache.set(key, out);
  return out;
}
// U2b (Kevin 2-12): huidskleur. Heeft het lijf (of het gezicht) een materiaal met "huid"/"skin" in de naam, dan alleen
// dat; anders het hele stuk (kleren ook), zodat het ook werkt met een lijf van 1 materiaal.
export function isSkinMaterial(material) {
  const base = (material && TINT_BASE.get(material)) || material;
  return /huid|skin/i.test(String(base?.name || ""));
}
function hasSkinMaterial(target) {
  let found = false;
  const look = (child) => {
    if (found || !child?.isMesh || !child.material) return;
    found = (Array.isArray(child.material) ? child.material : [child.material]).some(isSkinMaterial);
  };
  if (Array.isArray(target)) target.forEach(look);
  else target?.traverse?.(look);
  return found;
}

// Kleurt alle meshes van een object (of een lijst meshes). tint = null haalt de kleur eraf.
export function tintObject(THREE, target, tint, cache = null) {
  if (tint?.on === "skin" && !hasSkinMaterial(target)) tint = Object.assign({}, tint, { on: "all" });
  const paint = (child) => {
    if (!child?.isMesh || !child.material) return;
    child.material = Array.isArray(child.material) ? child.material.map((material) => tintedMaterial(THREE, material, tint, cache)) : tintedMaterial(THREE, child.material, tint, cache);
  };
  if (Array.isArray(target)) target.forEach(paint);
  else target?.traverse?.(paint);
}

export function takeOffBody(worn) {
  for (const mesh of worn.meshes) mesh.parent?.remove(mesh);
  for (const mesh of worn.hidden) mesh.visible = true;
  worn.meshes = [];
  worn.hidden = [];
}
