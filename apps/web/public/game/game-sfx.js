// Audio ronde 1 (Kevin 20-12): korte geluiden in de game (stappen, geraakt, sterven, aanval, vaardigheden).
// Licht voor de oude laptop: WebAudio, elk bestand 1 keer laden en ontleden, daarna kost afspelen bijna niets.
// Volume werkt zo ook op iPhone (daar negeert een <audio>-element zijn volume).
// - Varianten: elke keer willekeurig een ander bestand uit de lijst, nooit twee keer dezelfde na elkaar.
// - Variatie: iets hoger/lager en harder/zachter, zodat het niet als een machine klinkt.
// - Afstand: hoe dichterbij, hoe harder; op "Hoorbaar tot" is het stil (en wordt er niets gestart).
// - Hooguit maxVoices tegelijk; de browser laat geluid pas toe na de eerste klik of toets (unlock).
// Audio A4 (Kevin 20-12): alles loopt door 1 WebAudio-context, zodat elk schuifje ook op iPhone werkt:
// - effecten en knoppen hebben elk een eigen volume (bus "effects" of "ui");
// - clip(url): een geluid dat rondloopt of 1 keer klinkt (omgeving), met dezelfde bediening als een <audio>-element;
// - mediaOutput(audio): muziek blijft een <audio>-element (streamt, weinig geheugen), het volume zit in WebAudio.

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
  const level = (value) => clamp(Number(value ?? 0.5) || 0, 0, 1);
  const volumes = { effects: level(options.volume), ui: level(options.uiVolume) };
  const buses = {}; // bus -> GainNode
  let muted = options.muted === true;
  let ctx = null;
  let voices = 0;
  const buffers = new Map(); // url -> AudioBuffer | "loading" | "failed"
  const loading = new Map(); // url -> Promise (klaar of mislukt)
  const wanted = new Set(); // vooraf laden zodra er een context is
  const lastPick = new Map(); // lijst -> laatst gekozen index

  function applyVolumes() {
    for (const [name, node] of Object.entries(buses)) node.gain.value = muted ? 0 : volumes[name];
  }

  function openContext() {
    if (ctx) return true;
    try { ctx = createContext(); } catch { ctx = null; }
    if (!ctx) return false;
    for (const name of Object.keys(volumes)) {
      buses[name] = ctx.createGain();
      buses[name].connect(ctx.destination);
    }
    applyVolumes();
    for (const url of wanted) load(url);
    wanted.clear();
    return true;
  }

  // Slaapt de context (voor de eerste klik, of op iPhone na een telefoontje), dan wakker maken.
  function resume() {
    if (!ctx || ctx.state === "running" || ctx.state === "closed" || typeof ctx.resume !== "function") return Promise.resolve();
    try { return Promise.resolve(ctx.resume()).catch(() => {}); } catch { return Promise.resolve(); }
  }

  // Na een klik of toets: de context maken of wakker maken, en wat al gevraagd was laden.
  function unlock() {
    if (!openContext()) return false;
    resume();
    return true;
  }

  // Volume zacht laten verlopen (geen tikje); een oude of nagemaakte context kan alleen .value.
  function glide(param, value) {
    if (typeof param.setTargetAtTime === "function") param.setTargetAtTime(value, ctx.currentTime, 0.04);
    else param.value = value;
  }

  function load(url) {
    if (!url || buffers.has(url)) return;
    if (!ctx) { wanted.add(url); return; }
    buffers.set(url, "loading");
    loading.set(url, Promise.resolve()
      .then(() => fetchBytes(url))
      .then((bytes) => new Promise((resolve, reject) => {
        const result = ctx.decodeAudioData(bytes, resolve, reject);
        if (result && typeof result.then === "function") result.then(resolve, reject);
      }))
      .then((buffer) => { buffers.set(url, buffer); })
      .catch(() => { buffers.set(url, "failed"); })
      .then(() => { loading.delete(url); }));
  }

  // Bestanden alvast laden (bij een nieuwe wereld): dan klinkt ook de eerste stap meteen.
  function preload(urls) {
    for (const url of Array.isArray(urls) ? urls : []) load(url);
  }

  // list: de varianten (paden). settings: { volumePct, rangeMeters, variationPct, bus?, always? } (bus: "effects" of "ui";
  // always = telt niet mee voor het maximum, zoals oppakken en level omhoog).
  // where: { at: {x,y,z}, listener: {x,y,z} } of null (zonder plek: knoppen, overal even hard).
  // Geeft true als er echt iets klinkt.
  function play(list, settings = {}, where = null, listKey = null) {
    const bus = settings.bus === "ui" ? "ui" : "effects";
    if (muted || !Array.isArray(list) || !list.length || volumes[bus] <= 0) return false;
    const near = where ? distanceGain(where.at, where.listener, settings.rangeMeters) : 1;
    if (near <= 0) return false;
    if (!ctx || ctx.state !== "running") { if (ctx) unlock(); for (const url of list) load(url); return false; }
    const key = listKey || list.join("|");
    const index = pickVariant(list, lastPick.get(key), random);
    const url = list[index];
    lastPick.set(key, index);
    const buffer = buffers.get(url);
    if (!buffer || typeof buffer === "string") { load(url); return false; }
    // Een druk gevecht mag je klik niet opslokken: knoppen tellen niet mee voor het maximum.
    const counts = bus !== "ui" && settings.always !== true;
    if (counts && voices >= maxVoices) return false;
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
      gain.connect(buses[bus]);
      if (counts) voices += 1;
      source.onended = () => {
        if (counts) voices = Math.max(0, voices - 1);
        try { gain.disconnect(); } catch {}
      };
      source.start();
    } catch {
      return false;
    }
    return true;
  }

  // Omgeving (world-sounds.js): doet alsof het een <audio>-element is (volume, loop, play, pause, paused, onended),
  // maar speelt een geladen buffer: rondlopen zonder gaatje en het volume werkt ook op iPhone.
  function clip(url) {
    let source = null;
    let gain = null;
    let volume = 1;
    let starting = false;
    const audio = {
      loop: false,
      onended: null,
      get paused() { return !source && !starting; },
      get volume() { return volume; },
      set volume(value) { volume = clamp(Number(value) || 0, 0, 1); if (gain) glide(gain.gain, volume); },
      play() {
        if (source || starting) return Promise.resolve();
        load(url);
        if (!ctx || ctx.state !== "running") return Promise.reject(new Error("geluid wacht op een klik"));
        starting = true;
        return Promise.resolve(loading.get(url)).then(() => {
          if (!starting) return;
          starting = false;
          const buffer = buffers.get(url);
          if (!buffer || typeof buffer === "string") throw new Error("geluid niet geladen");
          gain = ctx.createGain();
          gain.gain.value = volume;
          gain.connect(ctx.destination);
          source = ctx.createBufferSource();
          source.buffer = buffer;
          source.loop = audio.loop === true;
          source.connect(gain);
          source.onended = () => { release(); if (typeof audio.onended === "function") audio.onended(); };
          source.start();
        });
      },
      pause() {
        starting = false;
        const old = source;
        if (old) old.onended = null;
        release();
        if (old) { try { old.stop(); } catch {} }
      }
    };
    function release() {
      try { gain?.disconnect(); } catch {}
      source = null;
      gain = null;
    }
    return audio;
  }

  // Muziek (world-audio.js): het <audio>-element speelt, het volume gaat via WebAudio. null = dat kan hier niet (dan audio.volume).
  function mediaOutput(audio) {
    if (!openContext() || typeof ctx.createMediaElementSource !== "function") return null;
    let node;
    let gain;
    try {
      gain = ctx.createGain();
      gain.gain.value = 0;
      node = ctx.createMediaElementSource(audio);
      node.connect(gain);
      gain.connect(ctx.destination);
    } catch { return null; }
    return {
      set(value) { glide(gain.gain, clamp(Number(value) || 0, 0, 1)); },
      ready: () => ctx.state === "running",
      resume,
      close() { try { node.disconnect(); gain.disconnect(); } catch {} }
    };
  }

  function setVolume(value, bus = "effects") {
    if (!Number.isFinite(Number(value)) || !(bus in volumes)) return;
    volumes[bus] = clamp(Number(value), 0, 1);
    applyVolumes();
  }

  function setMuted(on) {
    muted = on === true;
    applyVolumes();
  }

  return { play, preload, unlock, clip, mediaOutput, setVolume, setMuted, stats: () => ({ voices, files: buffers.size, ready: Boolean(ctx && ctx.state === "running") }) };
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
  for (const list of Object.values(sfx.ui?.rows || {})) for (const url of list) urls.add(url);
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
