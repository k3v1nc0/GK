// Audio ronde 1 (Kevin 20-12): korte geluiden in de game (stappen, geraakt, sterven, aanval, vaardigheden).
// Licht voor de oude laptop: WebAudio, elk bestand 1 keer laden en ontleden, daarna kost afspelen bijna niets.
// Volume werkt zo ook op iPhone (daar negeert een <audio>-element zijn volume).
// - Varianten: elke keer willekeurig een ander bestand uit de lijst, nooit twee keer dezelfde na elkaar.
// - Variatie: iets hoger/lager en harder/zachter, zodat het niet als een machine klinkt.
// - Afstand: hoe dichterbij, hoe harder; op "Hoorbaar tot" is het stil (en wordt er niets gestart).
// - Hooguit maxVoices tegelijk; de browser laat geluid pas toe na de eerste klik of toets (unlock).

export function pickVariant(list, last, random = Math.random) {
  const count = Array.isArray(list) ? list.length : 0;
  if (!count) return -1;
  if (count === 1) return 0;
  let index = Math.floor(random() * (count - 1));
  if (Number.isInteger(last) && last >= 0 && index >= last) index += 1;
  return Math.min(count - 1, Math.max(0, index));
}

// 1 vlak naast je, 0 op "Hoorbaar tot" en verder (kwadratisch: valt sneller weg, klinkt natuurlijker).
export function distanceGain(at, listener, rangeMeters) {
  if (!at || !listener) return 1;
  const range = Math.max(1, Number(rangeMeters) || 20);
  const distance = Math.hypot((Number(at.x) || 0) - (Number(listener.x) || 0), (Number(at.y) || 0) - (Number(listener.y) || 0), (Number(at.z) || 0) - (Number(listener.z) || 0));
  if (!Number.isFinite(distance) || distance >= range) return 0;
  const closeness = 1 - distance / range;
  return closeness * closeness;
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function createGameSfx(options = {}) {
  const assetGain = typeof options.getAssetGain === "function" ? options.getAssetGain : () => 1;
  const random = typeof options.random === "function" ? options.random : Math.random;
  const maxVoices = Math.max(1, Number(options.maxVoices) || 8);
  const createContext = options.createContext || (() => {
    const AudioCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
    return AudioCtor ? new AudioCtor() : null;
  });
  const fetchBytes = options.fetchBytes || ((url) => fetch(url).then((response) => {
    if (!response.ok) throw new Error("geluid " + response.status);
    return response.arrayBuffer();
  }));
  let volume = clamp(Number(options.volume ?? 0.5) || 0, 0, 1);
  let muted = options.muted === true;
  let ctx = null;
  let master = null;
  let voices = 0;
  const buffers = new Map(); // url -> AudioBuffer | "loading" | "failed"
  const wanted = new Set(); // vooraf laden zodra er een context is
  const lastPick = new Map(); // lijst -> laatst gekozen index

  function applyMaster() {
    if (master) master.gain.value = muted ? 0 : volume;
  }

  // Na een klik of toets: de context maken of wakker maken, en wat al gevraagd was laden.
  function unlock() {
    if (!ctx) {
      try { ctx = createContext(); } catch { ctx = null; }
      if (!ctx) return false;
      master = ctx.createGain();
      applyMaster();
      master.connect(ctx.destination);
      for (const url of wanted) load(url);
      wanted.clear();
    }
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      try { const result = ctx.resume(); if (result && typeof result.catch === "function") result.catch(() => {}); } catch {}
    }
    return true;
  }

  function load(url) {
    if (!url || buffers.has(url)) return;
    if (!ctx) { wanted.add(url); return; }
    buffers.set(url, "loading");
    Promise.resolve()
      .then(() => fetchBytes(url))
      .then((bytes) => new Promise((resolve, reject) => {
        const result = ctx.decodeAudioData(bytes, resolve, reject);
        if (result && typeof result.then === "function") result.then(resolve, reject);
      }))
      .then((buffer) => { buffers.set(url, buffer); })
      .catch(() => { buffers.set(url, "failed"); });
  }

  // Bestanden alvast laden (bij een nieuwe wereld): dan klinkt ook de eerste stap meteen.
  function preload(urls) {
    for (const url of Array.isArray(urls) ? urls : []) load(url);
  }

  // list: de varianten (paden). settings: { volumePct, rangeMeters, variationPct }.
  // where: { at: {x,y,z}, listener: {x,y,z} } of null (zonder plek: knoppen, overal even hard).
  // Geeft true als er echt iets klinkt.
  function play(list, settings = {}, where = null, listKey = null) {
    if (muted || !Array.isArray(list) || !list.length || volume <= 0) return false;
    const near = where ? distanceGain(where.at, where.listener, settings.rangeMeters) : 1;
    if (near <= 0) return false;
    if (!ctx || ctx.state !== "running") { if (ctx) unlock(); for (const url of list) load(url); return false; }
    const key = listKey || list.join("|");
    const index = pickVariant(list, lastPick.get(key), random);
    const url = list[index];
    lastPick.set(key, index);
    const buffer = buffers.get(url);
    if (!buffer || typeof buffer === "string") { load(url); return false; }
    if (voices >= maxVoices) return false;
    const variation = clamp((Number(settings.variationPct) || 0) / 100, 0, 0.5);
    const loudness = clamp((Number(settings.volumePct ?? 100) || 0) / 100, 0, 3);
    let source;
    let gain;
    try {
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = 1 + (random() * 2 - 1) * variation;
      gain = ctx.createGain();
      gain.gain.value = clamp(loudness * near * assetGain(url) * (1 - random() * variation * 0.5), 0, 4);
      source.connect(gain);
      gain.connect(master);
      voices += 1;
      source.onended = () => {
        voices = Math.max(0, voices - 1);
        try { gain.disconnect(); } catch {}
      };
      source.start();
    } catch {
      return false;
    }
    return true;
  }

  function setVolume(value) {
    if (!Number.isFinite(Number(value))) return;
    volume = clamp(Number(value), 0, 1);
    applyMaster();
  }

  function setMuted(on) {
    muted = on === true;
    applyMaster();
  }

  return { play, preload, unlock, setVolume, setMuted, stats: () => ({ voices, files: buffers.size, ready: Boolean(ctx && ctx.state === "running") }) };
}

// Alle paden in world.sfx (profielen + geluiden), om vooraf te laden.
export function sfxUrls(sfx) {
  if (!sfx) return [];
  const urls = new Set();
  for (const profile of Object.values(sfx.profiles || {})) {
    for (const list of Object.values(profile.rows || {})) for (const url of list) urls.add(url);
    for (const list of Object.values(profile.surfaces || {})) for (const url of list) urls.add(url);
  }
  for (const sound of Object.values(sfx.sounds || {})) for (const url of sound.files || []) urls.add(url);
  return Array.from(urls);
}

// Welk profiel hoort bij dit character: eerst NPC of vijand zelf, dan het lichaam (model).
// who: { npcId?, actorId?, modelAssetId?, fallbackModelAssetId? }
export function sfxProfileFor(sfx, who = {}) {
  if (!sfx) return null;
  const id = (who.npcId && sfx.npcs?.[who.npcId]) || (who.actorId && sfx.actors?.[who.actorId])
    || (who.modelAssetId && sfx.bodies?.[who.modelAssetId]) || (who.fallbackModelAssetId && sfx.bodies?.[who.fallbackModelAssetId]) || null;
  return id ? sfx.profiles?.[id] || null : null;
}

// Audio A2 (Kevin 22-12): welke 👣 ondergrond ligt onder de voet. Eerst een loopvlak (brug, vloer: wint van wat eronder
// ligt), dan water waar je in staat, dan de verf in Terrein (de textuur die het zwaarst ligt), anders de grond zonder verf.
// ground = sfx.ground; walks = world.collision.walkableSurfaces; floors = world.indoorFloors;
// waters = world.terrain.water; paintAt(x, z) -> { key: gewicht }.
export function stepSurfaceAt(ground, point, { walks = [], floors = [], waters = [], paintAt = null, inPolygon = null, inFloor = null, inWater = null } = {}) {
  const x = Number(point?.x);
  const y = Number(point?.y);
  const z = Number(point?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  for (const walk of walks) {
    if (!walk?.stepSurface || !Array.isArray(walk.points) || walk.points.length < 3) continue;
    if (Number.isFinite(y)) {
      let low = Infinity;
      let high = -Infinity;
      for (const p of walk.points) { const h = Number.isFinite(Number(p.y)) ? Number(p.y) : Number(walk.y) || 0; low = Math.min(low, h); high = Math.max(high, h); }
      // Onder de brug door lopen = niet op de brug.
      if (y < low - 0.6 || y > high + 0.6) continue;
    }
    if (inPolygon ? inPolygon(x, z, walk.points) : false) return walk.stepSurface;
  }
  if (!ground) return null;
  // Een gekozen binnenvloer bedekt het terrein en is dus ook de ondergrond voor stappen.
  for (const floor of floors) {
    if (!floor?.floorRef || !Array.isArray(floor.outline) || floor.outline.length < 3) continue;
    if (inFloor ? inFloor(floor, x, z) : false) return ground.textures?.[floor.floorRef] || floor.floorRef;
  }
  for (const water of waters) {
    const ref = water?.id ? ground.waters?.[water.id] : null;
    if (!ref) continue;
    if (Number.isFinite(y) && y > (Number(water.height) || 0) + 0.05) continue;
    if (inWater ? inWater(water, x, z) : false) return ref;
  }
  const weights = typeof paintAt === "function" ? paintAt(x, z) : null;
  if (weights) {
    let best = "";
    let bestWeight = -1;
    for (const [key, weight] of Object.entries(weights)) if (weight > bestWeight) { best = key; bestWeight = weight; }
    if (best) return ground.textures?.[best] || null;
  }
  return ground.base || null;
}
