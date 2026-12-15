// U2b (Kevin 2-12): character maken. Puur (geen three): server, game, editor en tests delen dit bestand.
//
// De keuzes staan op één kaart voor alle klassen: Instellingen > ✂️ Character maken (gezichten, kapsels, baarden,
// huidkleuren, haarkleuren en lengte van/tot). Het lichaam blijft per klasse (Klasse > 🧍 Uiterlijk).
// Een speler kiest per character; de server bewaart alleen wat in de lijsten staat (normalizeLook) en stuurt het mee,
// net als het model. Gezicht, kapsel en baard worden gedragen zoals een harnasstuk (U3): het zijn gewone rijen in de
// uitrustingslijst (lookGear), dus samenvoegen (U5), portret en het plaatje ver weg doen vanzelf mee.

const COLOR = /^#[0-9a-f]{6}$/;
export const LOOK_HEIGHT_LIMITS = Object.freeze({ min: 50, max: 150 });

// Gezicht = een heel hoofd (vervangt het hoofd van het lijf); kapsel en baard komen erbij. tag = wat een helm met
// "Verbergt van het lijf" kan verbergen (hoofd verbergt ook kapsel en baard).
export const LOOK_PARTS = Object.freeze([
  Object.freeze({ key: "face", list: "faces", tag: "hoofd", name: "Gezicht", icon: "🙂" }),
  Object.freeze({ key: "hair", list: "hair", tag: "haar", name: "Kapsel", icon: "💇" }),
  Object.freeze({ key: "beard", list: "beards", tag: "baard", name: "Baard", icon: "🧔" })
]);

const assetList = (value) => (Array.isArray(value) ? value.filter((entry) => typeof entry === "string" && entry.trim()).map((entry) => entry.trim()) : []);
const colorList = (value) => (Array.isArray(value) ? value.map((entry) => String(entry || "").toLowerCase()).filter((entry) => COLOR.test(entry)) : []);
const pct = (value, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(LOOK_HEIGHT_LIMITS.min, Math.min(LOOK_HEIGHT_LIMITS.max, n)) : fallback;
};

// M1 (Kevin 15-12): het lichaam (🧍 Lichamen) bij een model, of null.
export function bodyForModel(source, modelAssetId) {
  const bodies = source && typeof source === "object" && Array.isArray(source.characterBodies) ? source.characterBodies : [];
  return modelAssetId ? bodies.find((body) => body && body.modelAssetId === modelAssetId) || null : null;
}

// M2 (Kevin 15-12): kleding per lichaam. Een kledingstuk heet "Man_IJzer_Borst"; bij een ander lichaam hoort dezelfde
// naam met zijn eigen naamdeel ("Vrouw_IJzer_Borst"). findAssetId(naam) zoekt een asset op naam (hoofdletters maken
// niet uit) en geeft zijn ID of null. Geeft { [lijfmodel]: assetId of null } (null = ontbreekt), of null als de naam
// bij geen enkel lichaam hoort (dan draagt iedereen hetzelfde model, zoals een zwaard).
export function bodyNamePart(body) {
  return String(body?.namePart || body?.displayName || "").trim();
}
// Het lichaam waar een naam bij hoort en de rest van de naam: "Vrouw_IJzer_Borst" → { body: Vrouw, rest: "_IJzer_Borst" }.
// Langste naamdeel eerst (zodat "Vrouw2" niet als "Vrouw" telt), gevolgd door _ - of een spatie. Dubbele lijven tellen 1 keer.
export function splitBodyName(assetName, bodies) {
  const name = String(assetName || "").trim();
  const list = (Array.isArray(bodies) ? bodies : []).filter((body, index, all) => body && body.modelAssetId && bodyNamePart(body)
    && all.findIndex((other) => other && other.modelAssetId === body.modelAssetId) === index);
  const lower = name.toLowerCase();
  const body = list.slice().sort((a, b) => bodyNamePart(b).length - bodyNamePart(a).length).find((entry) => {
    const part = bodyNamePart(entry).toLowerCase();
    return lower.startsWith(part) && /^[_\-\s]/.test(name.slice(part.length)) && name.length > part.length + 1;
  });
  return body ? { body, rest: name.slice(bodyNamePart(body).length), bodies: list } : null;
}
// Snel zoeken in een assetlijst: naam bij een ID, en het model-ID bij een naam (hoofdletters maken niet uit).
export function assetNameIndex(assets) {
  const byName = new Map();
  const names = new Map();
  for (const asset of Array.isArray(assets) ? assets : []) {
    if (!asset?.id || !asset.name) continue;
    names.set(asset.id, String(asset.name));
    const key = String(asset.name).toLowerCase();
    if (asset.assetType === "model" && !byName.has(key)) byName.set(key, asset.id);
  }
  return { nameOf: (id) => names.get(id) || "", findAssetId: (name) => byName.get(String(name || "").toLowerCase()) || null };
}
export function bodyModelsFor(assetId, assetName, bodies, findAssetId) {
  const split = assetId ? splitBodyName(assetName, bodies) : null;
  if (!split || split.bodies.length < 2) return null;
  const out = {};
  for (const body of split.bodies) {
    out[body.modelAssetId] = body === split.body ? assetId : (typeof findAssetId === "function" ? findAssetId(bodyNamePart(body) + split.rest) : null) || null;
  }
  return out;
}

// De keuzes uit de build (gameProject.characterLook). Zonder kaart: lege lijsten en lengte 100 %.
// M1: met een model dat een kaart 🧍 Lichaam heeft komen gezichten, kapsels en baarden van dat lichaam
// (kleuren en lengte blijven voor iedereen). Zonder lichaamkaart: de lijsten van Character maken.
export function lookOptions(source, modelAssetId = null) {
  const raw = source && typeof source === "object" ? (source.characterLook && typeof source.characterLook === "object" ? source.characterLook : source) : {};
  const body = bodyForModel(source, modelAssetId);
  const parts = body || raw;
  let min = pct(raw.heightMinPct, 100);
  let max = pct(raw.heightMaxPct, 100);
  if (min > max) [min, max] = [max, min];
  return { faces: assetList(parts.faces), hair: assetList(parts.hair), beards: assetList(parts.beards),
    skinColors: colorList(raw.skinColors), hairColors: colorList(raw.hairColors), heightMinPct: min, heightMaxPct: max };
}

export function lookHasChoices(options) {
  const o = options || {};
  return Boolean((o.faces || []).length || (o.hair || []).length || (o.beards || []).length || (o.skinColors || []).length
    || (o.hairColors || []).length || o.heightMinPct !== o.heightMaxPct);
}

// Alleen wat in de lijsten staat; leeg = het origineel van het lichaam (geen kapsel, eigen huid). null = niets gekozen.
export function normalizeLook(raw, options) {
  const o = options || lookOptions(null);
  const look = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const part of LOOK_PARTS) {
    const value = typeof look[part.key] === "string" ? look[part.key].trim() : "";
    if (value && (o[part.list] || []).includes(value)) out[part.key] = value;
  }
  const skin = String(look.skin || "").toLowerCase();
  if (skin && (o.skinColors || []).includes(skin)) out.skin = skin;
  const hairColor = String(look.hairColor || "").toLowerCase();
  if (hairColor && (o.hairColors || []).includes(hairColor)) out.hairColor = hairColor;
  const min = Number.isFinite(o.heightMinPct) ? o.heightMinPct : 100;
  const max = Number.isFinite(o.heightMaxPct) ? o.heightMaxPct : 100;
  const wanted = Number.isFinite(Number(look.height)) && look.height !== null && look.height !== "" ? Math.round(Number(look.height)) : 100;
  const height = Math.max(min, Math.min(max, wanted));
  if (height !== 100) out.height = height;
  return Object.keys(out).length ? out : null;
}

// Netjes en kort, voor vergelijken (gelijke look = gelijke tekst).
export function lookKey(look) {
  if (!look || typeof look !== "object") return "";
  return ["face", "hair", "beard", "skin", "hairColor", "height"].map((key) => (look[key] === undefined ? "" : String(look[key]))).join("|").replace(/\|+$/, "");
}

// Willekeurig (bots): 1 keuze per lijst, soms geen baard of kapsel. rand() geeft 0..1.
export function randomLook(options, rand = Math.random) {
  const o = options || lookOptions(null);
  const pick = (list, allowNone) => {
    const all = (list || []).slice();
    if (!all.length) return "";
    const n = all.length + (allowNone ? 1 : 0);
    const index = Math.min(n - 1, Math.floor(rand() * n));
    return index < all.length ? all[index] : "";
  };
  const raw = { face: pick(o.faces, true), hair: pick(o.hair, true), beard: pick(o.beards, true),
    skin: pick(o.skinColors, false), hairColor: pick(o.hairColors, false),
    height: Math.round(o.heightMinPct + rand() * (o.heightMaxPct - o.heightMinPct)) };
  return normalizeLook(raw, o);
}

// De look als rijen in de uitrustingslijst (zelfde vorm als gearFromItems). Rijen zonder model:
// pointKey "skin" = huidskleur op het lijf, pointKey "size" = lengte. Gezicht krijgt ook de huidskleur.
export function lookGear(look) {
  const rows = [];
  if (!look || typeof look !== "object") return rows;
  const skinTint = look.skin ? { color: look.skin, pct: 100, on: "skin" } : null;
  const hairTint = look.hairColor ? { color: look.hairColor, pct: 100, on: "all" } : null;
  for (const part of LOOK_PARTS) {
    const assetId = look[part.key];
    if (!assetId) continue;
    const row = { itemId: "look." + part.key, assetId, pointKey: "body", wear: true, hides: part.key === "face" ? ["hoofd", "head"] : [], lookTag: part.tag };
    const tint = part.key === "face" ? skinTint : hairTint;
    if (tint) row.tint = tint;
    rows.push(row);
  }
  if (skinTint) rows.push({ itemId: "look.skin", pointKey: "skin", tint: skinTint });
  if (Number.isFinite(Number(look.height)) && Number(look.height) !== 100) rows.push({ itemId: "look.height", pointKey: "size", scale: Number(look.height) / 100 });
  return rows;
}

// Look + wat hij draagt. Een helm die "haar" verbergt laat het kapsel weg; verbergt hij "hoofd", dan ook gezicht,
// kapsel en baard (anders zweeft het haar boven een lege plek).
export function withLookGear(lookRows, gearRows) {
  const gear = Array.isArray(gearRows) ? gearRows : [];
  const hides = new Set();
  for (const row of gear) for (const tag of Array.isArray(row?.hides) ? row.hides : []) hides.add(tag);
  const headGone = hides.has("hoofd") || hides.has("head");
  const look = (Array.isArray(lookRows) ? lookRows : []).filter((row) => !row.lookTag || !(hides.has(row.lookTag) || (headGone && ["hoofd", "haar", "baard"].includes(row.lookTag))));
  return look.concat(gear);
}

// Rijen zonder model (huid, lengte) tellen ook mee in de uitrustingslijst.
export function isLookOnlyRow(row) {
  return row?.pointKey === "skin" || row?.pointKey === "size";
}
