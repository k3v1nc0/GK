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

// M3 (Kevin 16-12): sets in Assets en Items. Een stuk van een set heet <Lichaam>_<Set>_<Stuk>: Man_IJzer_Borst,
// Vrouw_IJzer_Handen. Het laatste woord zegt in welk vak het hoort (Borst = vak Borst). <Set>_<Stuk> zonder lichaam
// (IJzer_Borst) = het model op de grond. Puur: Assets, Items en de tests delen dit.
export const SET_PIECE_SLOTS = Object.freeze({ hoofd: "head", helm: "head", kap: "head", muts: "head", hoed: "head",
  borst: "chest", torso: "chest", jas: "chest", shirt: "chest", handen: "hands", handschoenen: "hands", armen: "hands",
  benen: "legs", broek: "legs", voeten: "feet", laarzen: "feet", schoenen: "feet",
  // Hele outfits (Kevin 16-12): Man_Bakker_Outfit, Vrouw_Bakker_Gewaad... Het outfit-woord mag ook vooraan: Man_Outfit_Bakker.
  outfit: "outfit", outfits: "outfit", kostuum: "outfit", costume: "outfit", gewaad: "outfit", gewaard: "outfit", robe: "outfit" });
const SET_SLOT_ORDER = ["head", "chest", "hands", "legs", "feet", "outfit"];
// Wat van het lijf weg moet onder een stuk (de stukken van het lijf heten Man_Borst, Vrouw_Benen...). Een helm verbergt
// het haar (Kevin 16-12: standaard "haar"; baard of het hele hoofd zet hij zelf); een outfit alles behalve het hoofd.
export const SET_SLOT_HIDES = Object.freeze({ head: ["haar"], chest: ["borst"], hands: ["handen"], legs: ["benen"], feet: ["voeten"], outfit: ["borst", "handen", "benen", "voeten"] });
// Woorden voor "model op de grond" tussen set en stuk: Man_IJzer_Item_Borst = het grondmodel van de borst van set IJzer.
const SET_GROUND_WORDS = Object.freeze(["item", "items", "grond", "wereld"]);
// Woorden van gezichten, kapsels en baarden: zo'n model is nooit een outfit (Vrouw_Haar_Lang, Man_Baard).
const LOOK_NAME_WORDS = Object.freeze(["hoofd", "gezicht", "haar", "kapsel", "baard", "snor", "wenkbrauw", "wenkbrauwen", "ogen"]);
const setWords = (text) => String(text || "").split(/[_\-\s]+/).filter(Boolean);

// Alle sets in een assetlijst: [{ key, name, pieces: [{ word, slot, byBody: { lijfmodel: assetId }, ground }], assetIds, cover }].
// cover = het lijf met de meeste stukken (bij gelijk: het eerste lichaam) en zijn stukken, voor het plaatje van de set.
export function assetSets(assets, bodies) {
  const sets = new Map();
  const models = (Array.isArray(assets) ? assets : []).filter((asset) => asset?.assetType === "model" && asset.id && asset.name);
  let order = [];
  const grounds = [];
  // Kevin 16-12: een heel outfit mag ook alleen een naam hebben: Man_Dark-elf + Vrouw_Dark-elf (geen stukwoord). Dat telt
  // als outfit als 2+ lichamen dezelfde naam hebben en het geen gezicht, kapsel of baard van een lichaam is.
  const looks = new Set((Array.isArray(bodies) ? bodies : []).flatMap((body) => [body?.faces, body?.hair, body?.beards].flatMap(assetList)));
  const named = new Map();
  const addPiece = (name, word, slot, bodyModel, assetId) => {
    let set = sets.get(name.toLowerCase());
    if (!set) sets.set(name.toLowerCase(), set = { key: name.toLowerCase(), name, pieces: [], assetIds: [], cover: null });
    let piece = set.pieces.find((entry) => entry.word.toLowerCase() === word.toLowerCase());
    if (!piece) set.pieces.push(piece = { word, slot, byBody: {}, ground: null });
    if (!piece.byBody[bodyModel]) piece.byBody[bodyModel] = assetId;
    set.assetIds.push(assetId);
  };
  for (const asset of models) {
    const split = splitBodyName(asset.name, bodies);
    if (split) order = split.bodies;
    const words = setWords(split ? split.rest : asset.name);
    // Het stuk = het laatste woord; een outfit-woord mag ook ergens anders staan (Man_Outfit_Bakker).
    let at = words.length - 1;
    if (!SET_PIECE_SLOTS[String(words[at] || "").toLowerCase()]) at = words.findIndex((entry) => SET_PIECE_SLOTS[entry.toLowerCase()] === "outfit");
    const word = at >= 0 ? words[at] : "";
    const slot = SET_PIECE_SLOTS[word.toLowerCase()];
    if (at < 0 && words.length && !looks.has(asset.id) && !words.some((entry) => LOOK_NAME_WORDS.includes(entry.toLowerCase()))) {
      const own = words.filter((entry) => !SET_GROUND_WORDS.includes(entry.toLowerCase()));
      const key = own.join("_").toLowerCase();
      if (own.length) {
        if (!named.has(key)) named.set(key, { name: "", byBody: new Map(), grounds: [] });
        const entry = named.get(key);
        if (split && own.length === words.length) {
          if (!entry.byBody.has(split.body.modelAssetId)) entry.byBody.set(split.body.modelAssetId, asset.id);
          if (!entry.name) entry.name = split.rest.replace(/^[_\-\s]+/, "");
        } else if (own.length < words.length) entry.grounds.unshift(asset.id); // Man_Dark-elf_Item
        else if (!split) entry.grounds.push(asset.id); // Dark-elf (zonder lichaam)
      }
    }
    if (words.length < 2 || !slot) continue;
    // Het model op de grond (Kevin 16-12): Man_IJzer_Item_Borst, IJzer_Item_Borst of IJzer_Borst (zonder lichaam).
    const rest = words.filter((_, index) => index !== at);
    const ground = rest.length >= 2 && rest.some((entry) => SET_GROUND_WORDS.includes(entry.toLowerCase()));
    const name = rest.filter((entry) => !(ground && SET_GROUND_WORDS.includes(entry.toLowerCase()))).join("_");
    if (!name) continue;
    if (ground || !split) grounds.push({ asset, name, word, slot, split, ground, own: rest.join("_") });
    else addPiece(name, word, slot, split.body.modelAssetId, asset.id);
  }
  for (const entry of grounds) {
    const set = sets.get(entry.name.toLowerCase());
    const piece = set ? set.pieces.find((item) => item.word.toLowerCase() === entry.word.toLowerCase()) : null;
    if (piece && !piece.ground) {
      piece.ground = entry.asset.id;
      set.assetIds.push(entry.asset.id);
    } else if (!piece && entry.split) {
      // Geen gewone set met die naam: dan is het zelf een set (zoals vroeger).
      addPiece(entry.own, entry.word, entry.slot, entry.split.body.modelAssetId, entry.asset.id);
    }
  }
  for (const entry of named.values()) {
    if (entry.byBody.size < 2) continue;
    for (const [bodyModel, assetId] of entry.byBody) addPiece(entry.name, "Outfit", "outfit", bodyModel, assetId);
    const piece = sets.get(entry.name.toLowerCase()).pieces.find((item) => item.slot === "outfit");
    if (entry.grounds.length && !piece.ground) {
      piece.ground = entry.grounds[0];
      sets.get(entry.name.toLowerCase()).assetIds.push(entry.grounds[0]);
    }
  }
  const out = Array.from(sets.values()).filter((set) => set.assetIds.length >= 2);
  for (const set of out) {
    // Een set met alleen een outfit = een heel outfit (Man + Vrouw + grondmodel): in Items samen in de map 🎭 Outfits.
    set.outfit = set.pieces.every((piece) => piece.slot === "outfit");
    set.pieces.sort((a, b) => SET_SLOT_ORDER.indexOf(a.slot) - SET_SLOT_ORDER.indexOf(b.slot) || a.word.localeCompare(b.word));
    let best = null;
    for (const body of order) {
      const ids = set.pieces.map((piece) => piece.byBody[body.modelAssetId]).filter(Boolean);
      if (ids.length && (!best || ids.length > best.assetIds.length)) best = { bodyModel: body.modelAssetId, assetIds: ids };
    }
    set.cover = best;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "nl", { numeric: true }));
}

// De set waar een item bij hoort (zijn model is een stuk van de set), of null.
export function setOfItem(item, sets) {
  const ids = [item?.bodyModelAssetId, item?.worldModelAssetId].filter(Boolean);
  return ids.length ? (Array.isArray(sets) ? sets : []).find((set) => ids.some((id) => set.assetIds.includes(id))) || null : null;
}

// Bescherming voor de hele set (Kevin 16-12): 1 getal, verdeeld over de stukken (borst het meest). Een outfit is
// alleen uiterlijk en krijgt niets. Geeft { stukwoord (klein): getal }; samen precies het totaal.
const SET_ARMOR_WEIGHTS = Object.freeze({ chest: 35, legs: 25, head: 15, feet: 13, hands: 12, outfit: 0 });
export function splitSetArmor(pieces, total) {
  const list = (Array.isArray(pieces) ? pieces : []).filter((piece) => (SET_ARMOR_WEIGHTS[piece?.slot] || 0) > 0);
  const sum = list.reduce((acc, piece) => acc + SET_ARMOR_WEIGHTS[piece.slot], 0);
  const amount = Math.max(0, Math.round(Number(total) || 0));
  const out = {};
  if (!sum || !amount) return out;
  let given = 0;
  for (const piece of list) given += out[piece.word.toLowerCase()] = Math.floor(amount * SET_ARMOR_WEIGHTS[piece.slot] / sum);
  // Wat overblijft door afronden: bij de zwaarste stukken.
  const heavy = list.slice().sort((a, b) => SET_ARMOR_WEIGHTS[b.slot] - SET_ARMOR_WEIGHTS[a.slot]);
  for (let i = 0; given < amount; i += 1, given += 1) out[heavy[i % heavy.length].word.toLowerCase()] += 1;
  return out;
}

// Het item (kaart) dat al bij een stuk van de set hoort (zijn model is dat stuk, bij welk lichaam ook), of null.
export function setPieceItem(piece, itemDocs) {
  const ids = Object.values(piece?.byBody || {}).concat(piece?.ground ? [piece.ground] : []);
  return (Array.isArray(itemDocs) ? itemDocs : []).find((doc) => [doc?.body?.bodyModelAssetId, doc?.body?.worldModelAssetId].some((id) => id && ids.includes(id))) || null;
}

// De velden die de set-map voor alle items van de set invult (Kevin 16-12: bij 🎒 Maak items en bij ✏️ Zet op alle
// items, ook achteraf). values = { armor (hele set, wordt verdeeld), level, rarity, value (verkoopwaarde per stuk),
// tintOn (none/metal/all), tint }. null = het veld gaat leeg (standaard).
export const SET_RARITIES = Object.freeze(["common", "uncommon", "rare", "epic", "legendary"]);
export function setItemPatch(set, piece, values) {
  const v = values || {};
  const armor = splitSetArmor(set?.pieces, v.armor)[String(piece?.word || "").toLowerCase()] || 0;
  const level = Math.max(1, Math.min(500, Math.round(Number(v.level) || 1)));
  const value = Math.max(0, Math.round(Number(v.value) || 0));
  const tinted = (v.tintOn === "metal" || v.tintOn === "all") && /^#[0-9a-f]{6}$/i.test(String(v.tint || ""));
  const patch = { armorBonus: armor > 0 ? armor : null, requiredLevel: level > 1 ? level : null, rarity: typeof v.rarity === "string" && /^[a-z]+$/.test(v.rarity) ? v.rarity : "common",
    vendorValue: value > 0 ? value : null, bodyTintOn: tinted ? v.tintOn : null, bodyTint: tinted ? String(v.tint).toLowerCase() : null };
  // Kevin 16-12: in de wereld (grond, tas, plaatje) ligt het item-model van de set (Man_<Set>_Item_<Stuk>), niet het
  // stuk van het lijf. Ook voor items die eerder gemaakt zijn: Opslaan in het set-paneel zet het er alsnog op.
  if (piece?.ground) patch.worldModelAssetId = piece.ground;
  return patch;
}
export function withItemPatch(body, patch) {
  const out = Object.assign({}, body);
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === null || value === undefined) delete out[key];
    else out[key] = value;
  }
  return out;
}

// Een nieuw item voor een stuk van de set (knop 🎒 Maak items van deze set): naam "<label> <stuk>", het vak uit de naam,
// het model van het eerste lichaam dat het stuk heeft (de andere lichamen vindt de game zelf, M2), Verbergt, en de
// velden van de set-map (setItemPatch).
export function setItemBody(set, piece, label, bodies, takenIds = [], values = {}) {
  const list = (Array.isArray(bodies) ? bodies : []).filter((body) => body && body.modelAssetId);
  const own = list.map((body) => piece?.byBody?.[body.modelAssetId]).find(Boolean) || Object.values(piece?.byBody || {}).find(Boolean) || null;
  if (!set || !piece || !own) return null;
  const slug = (String(label || "").trim() || set.name).concat("_", piece.word).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "s$1").slice(0, 60) || "stuk";
  const taken = new Set(takenIds);
  let itemId = "item." + slug;
  for (let n = 2; taken.has(itemId); n += 1) itemId = "item." + slug + "_" + n;
  const hides = SET_SLOT_HIDES[piece.slot] || [];
  const base = Object.assign({ itemId, displayName: ((String(label || "").trim() || set.name) + " " + piece.word.toLowerCase()).slice(0, 80),
    category: "equipment", rarity: "common", stackable: false, stackLimit: 1, equipSlot: "equipment_slot." + piece.slot,
    bodyModelAssetId: own, worldModelAssetId: piece.ground || own }, hides.length ? { bodyHides: hides.slice() } : {});
  return withItemPatch(base, setItemPatch(set, piece, values));
}

// De versies van een set (Kevin 16-12): de items van de set per kleur. IJzeren = zonder kleur, Stalen = met staalkleur
// (zelfde modellen). Per versie de huidige waarden uit de items, zodat het set-paneel ze altijd opnieuw kan aanpassen:
// [{ key, label, tintOn, tint, items: [{ doc, piece }], values: { label, armor, level, rarity, value, tintOn, tint } }].
export function setVersions(set, itemDocs) {
  const groups = new Map();
  for (const doc of Array.isArray(itemDocs) ? itemDocs : []) {
    const piece = setPieceOfItem(set, doc?.body);
    if (!piece) continue;
    const body = doc.body || {};
    const tinted = body.bodyTintOn === "metal" || body.bodyTintOn === "all";
    const tint = tinted ? String(body.bodyTint || "#c8d2dc").toLowerCase() : "#c8d2dc";
    const key = tinted ? body.bodyTintOn + ":" + tint : "none";
    if (!groups.has(key)) groups.set(key, { key, tintOn: tinted ? body.bodyTintOn : "none", tint, items: [] });
    groups.get(key).items.push({ doc, piece });
  }
  const most = (list) => {
    const counts = new Map();
    for (const entry of list) counts.set(entry, (counts.get(entry) || 0) + 1);
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const out = Array.from(groups.values());
  for (const version of out) {
    version.items.sort((a, b) => set.pieces.indexOf(a.piece) - set.pieces.indexOf(b.piece));
    const first = version.items[0];
    const name = String(first.doc.body?.displayName || "");
    const word = " " + first.piece.word.toLowerCase();
    version.label = name.toLowerCase().endsWith(word) ? name.slice(0, name.length - word.length) : name;
    const bodies = version.items.map((entry) => entry.doc.body || {});
    version.values = { label: version.label, armor: bodies.reduce((sum, body) => sum + (Number(body.armorBonus) || 0), 0),
      level: Math.max(1, ...bodies.map((body) => Number(body.requiredLevel) || 1)), rarity: most(bodies.map((body) => body.rarity || "common")) || "common",
      value: most(bodies.map((body) => Number(body.vendorValue) || 0)) || 0, tintOn: version.tintOn, tint: version.tint };
  }
  return out.sort((a, b) => (a.key === "none" ? -1 : b.key === "none" ? 1 : a.label.localeCompare(b.label)));
}

// Het item van een versie bijwerken met de waarden van het set-paneel. De naam alleen als het naamdeel veranderd is
// (een los hernoemd item houdt zo zijn eigen naam). Geeft de nieuwe body.
export function setVersionItemBody(set, version, entry, values) {
  const body = withItemPatch(entry.doc.body || {}, setItemPatch(set, entry.piece, values));
  // Aan het lijf hoort het stuk van een lichaam, nooit het item-model.
  const own = Object.values(entry.piece?.byBody || {}).find(Boolean);
  if (own && (!body.bodyModelAssetId || body.bodyModelAssetId === entry.piece.ground)) body.bodyModelAssetId = own;
  const label = String(values?.label || "").trim();
  if (label && label !== version.label) body.displayName = (label + " " + entry.piece.word.toLowerCase()).slice(0, 80);
  return body;
}

// Het stuk van de set waar een item bij hoort (op zijn model), of null.
export function setPieceOfItem(set, item) {
  const ids = [item?.bodyModelAssetId, item?.worldModelAssetId].filter(Boolean);
  return (set?.pieces || []).find((piece) => Object.values(piece.byBody).concat(piece.ground ? [piece.ground] : []).some((id) => ids.includes(id))) || null;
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

// Alle velden van het blok 🧍 Uiterlijk en kleding (NPC en vijand); de build zet ze om in 1 veld wear.
export const WEAR_FIELD_KEYS = Object.freeze(["wears", "lookFace", "lookHair", "lookBeard", "lookSkin", "lookHairColor", "lookHeightPct", "showHeadwear", "randomLook", "randomBody", "lookVariants"]);

// M4 (Kevin 16-12): het uiterlijk en de kleding van een NPC (later ook een vijand), uit de velden van zijn kaart:
// 🙂 Gezicht, 💇 Kapsel, 🧔 Baard, 🎨 Huidkleur, 🖌️ Haarkleur, 📏 Lengte en 👕 Draagt (items). Geeft { look, itemIds } of
// null als er niets is. De editor biedt bij Gezicht/Kapsel/Baard alleen de lijsten van zijn lichaam aan; hier alleen netjes maken.
export const NPC_LOOK_FIELDS = Object.freeze({ face: "lookFace", hair: "lookHair", beard: "lookBeard", skin: "lookSkin", hairColor: "lookHairColor", height: "lookHeightPct" });
// lists = { faces, hair, beards } van zijn lichaam (of Character maken): wat daar niet in staat valt weg (een vrouwengezicht
// op een Man-model). Zonder lists: alles wat ingevuld is.
export function wearFromFields(body, lists = null) {
  const b = body && typeof body === "object" ? body : {};
  const look = {};
  for (const part of LOOK_PARTS) {
    const value = typeof b[NPC_LOOK_FIELDS[part.key]] === "string" ? b[NPC_LOOK_FIELDS[part.key]].trim() : "";
    if (value && (!lists || (Array.isArray(lists[part.list]) && lists[part.list].includes(value)))) look[part.key] = value;
  }
  for (const key of ["skin", "hairColor"]) {
    const value = String(b[NPC_LOOK_FIELDS[key]] || "").toLowerCase();
    if (COLOR.test(value)) look[key] = value;
  }
  const height = Math.round(Number(b[NPC_LOOK_FIELDS.height]));
  if (Number.isFinite(height) && height !== 100 && b[NPC_LOOK_FIELDS.height] !== null && b[NPC_LOOK_FIELDS.height] !== "") look.height = pct(height, 100);
  if (look.height === 100) delete look.height;
  const itemIds = [];
  for (const row of Array.isArray(b.wears) ? b.wears : []) {
    const ref = String(row?.ref || "");
    if (!ref.startsWith("item_definition:")) continue;
    const id = ref.slice("item_definition:".length);
    if (id && !itemIds.includes(id)) itemIds.push(id);
  }
  const hasLook = Object.keys(look).length > 0;
  // Kevin 16-12: 🧢 Hoofddeksel tonen uit = geen helm, muts of kap (zoals de knop in C, HEADWEAR_OFF in de runtime).
  const headwearOff = b.showHeadwear === false && itemIds.length > 0;
  // M5 (Kevin 16-12): 🎲 Elke keer anders (uiterlijk + per vak 1 stuk uit Draagt) en ⚧️ man of vrouw willekeurig.
  const flags = Object.assign({}, b.randomLook === true ? { random: true } : {}, b.randomBody === true ? { randomBody: true } : {});
  // Kevin 16-12: 🧬 Aantal varianten (standaard 4): de game kiest uit zoveel vaste looks (zuinig met geheugen).
  if (flags.random || flags.randomBody) {
    const variants = Math.round(Number(b.lookVariants));
    flags.variants = b.lookVariants === null || b.lookVariants === undefined || b.lookVariants === "" || !Number.isFinite(variants) ? 4 : Math.max(1, Math.min(20, variants));
  }
  return hasLook || itemIds.length || Object.keys(flags).length
    ? Object.assign({ itemIds }, hasLook ? { look } : {}, headwearOff ? { headwearOff: true } : {}, flags) : null;
}

// Kevin 16-12: met 🧬 Aantal varianten kiest elke vijand (instance-ID) 1 van de vaste varianten; vijanden met dezelfde
// kleding en hetzelfde aantal varianten delen die (zelfde look = zelfde samengevoegde plaatje). Geeft de seed voor de look.
export function wearVariantSeed(wear, seed) {
  const count = Math.round(Number(wear?.variants));
  if (!(count >= 1) || !(wear.random === true || wear.randomBody === true)) return String(seed || "");
  const index = Math.floor(seededRandom(String(seed || "") + "|variant")() * count);
  const pool = JSON.stringify([wear.itemIds || [], wear.look || null, wear.headwearOff === true, wear.random === true, wear.randomBody === true, count]);
  return "variant|" + pool + "|" + index;
}

// M5: vast "willekeurig" per vijand (iedereen ziet dezelfde bandiet): getallen 0..1 uit een tekst (zijn instance-ID).
export function seededRandom(seed) {
  let h = 2166136261;
  for (const ch of String(seed || "")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// M5: per vak 1 stuk uit de lijst (vak = item.equipSlot; zonder vak telt het item als eigen vak). rand() geeft 0..1.
export function pickPerSlot(itemIds, items, rand = Math.random) {
  const groups = new Map();
  for (const itemId of Array.isArray(itemIds) ? itemIds : []) {
    const item = items && typeof items === "object" ? items[itemId] : null;
    if (!item) continue;
    const slot = String(item.equipSlot || item.equipmentSlotRef || "").replace(/^equipment_slot\./, "") || "item:" + itemId;
    if (!groups.has(slot)) groups.set(slot, []);
    groups.get(slot).push(itemId);
  }
  return Array.from(groups.values()).map((list) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))]);
}

// Rijen zonder model (huid, lengte) tellen ook mee in de uitrustingslijst.
export function isLookOnlyRow(row) {
  return row?.pointKey === "skin" || row?.pointKey === "size";
}
