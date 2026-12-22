// Fase 05 (F5-E3-T01): vijanden en grondstoffen in de game tonen. De server beslist alles; dit bestand
// houdt alleen bij wat de server stuurde (actor:snapshot / actor:event), loopt vloeiend tussen updates
// en maakt er gewone runtime-targets van (klikken = de bestaande attack/gather-actie).

const RENDER_DELAY_MS = 150;
const DYING_MS = 1600;
const STALE_GAP_MS = 300;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  let delta = (b - a) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * t;
}

export function createActorPresentation(options = {}) {
  const fetchJson = options.fetchJson;
  const records = new Map();
  let buildId = null;
  let defs = null; // client.actors uit de actieve build
  let loadingBuildId = null;
  let registeredFor = null;

  async function loadDefinitions(nextBuildId) {
    if (!nextBuildId || loadingBuildId === nextBuildId || (defs && buildId === nextBuildId)) return;
    loadingBuildId = nextBuildId;
    try {
      const data = await fetchJson("/api/authoring/builds/" + encodeURIComponent(nextBuildId) + "/client.json");
      defs = data?.client?.actors || null;
      buildId = nextBuildId;
      registeredFor = null;
      if (typeof options.onDefinitions === "function") options.onDefinitions();
    } catch (error) {
      console.warn("[actors] build niet geladen:", error?.message || error);
    } finally {
      loadingBuildId = null;
    }
  }

  function registerAssets(runtime) {
    if (!defs || !runtime || typeof runtime.registerRuntimeAssets !== "function" || registeredFor === buildId) return;
    const list = Object.entries(defs.assets || {}).map(([id, asset]) => ({ id, assetType: asset.assetType, sourcePath: asset.url, name: id, metadata: {} }));
    runtime.registerRuntimeAssets(list);
    registeredFor = buildId;
  }

  function addSample(record, entry, at) {
    const last = record.samples[record.samples.length - 1];
    if (last && at - last.t > STALE_GAP_MS) record.samples.push({ t: at - 100, x: last.x, y: last.y, z: last.z, r: last.r });
    record.samples.push({ t: at, x: Number(entry.x), y: Number(entry.y) || 0, z: Number(entry.z), r: Number(entry.r) || 0 });
    while (record.samples.length > 4) record.samples.shift();
  }

  // Geeft true als er iets veranderde dat de targetlijst raakt (nieuw/weg/levenspunten/status).
  function applySnapshot(message, now = performance.now()) {
    if (message.buildId && message.buildId !== buildId) loadDefinitions(message.buildId);
    let changed = false;
    const seen = new Set();
    for (const entry of Array.isArray(message.actors) ? message.actors : []) {
      if (!entry?.id) continue;
      seen.add(entry.id);
      let record = records.get(entry.id);
      if (!record) {
        record = { id: entry.id, k: entry.k, d: entry.d, samples: [], hp: entry.hp, hm: entry.hm, s: entry.s, dyingUntil: 0, tx: Number(entry.tx) || 0, tz: Number(entry.tz) || 0,
          el: entry.el === 1, sh: entry.sh === 1, sv: Number(entry.sv) || 0, st: Number(entry.st) || 100 };
        records.set(entry.id, record);
        changed = true;
      }
      if (record.hp !== entry.hp || record.s !== entry.s || record.hm !== entry.hm) changed = true;
      // Kevin 16-11: de animatie van een NPC die op een routepunt wacht.
      record.c = typeof entry.c === "string" ? entry.c : "";
      // Fase 5: een sterkere (el) en zijn schild (sh).
      const st = Number(entry.st) || 100;
      if (record.el !== (entry.el === 1) || record.sh !== (entry.sh === 1) || record.st !== st) { record.el = entry.el === 1; record.sh = entry.sh === 1; record.st = st; changed = true; }
      // Kevin 30-11: hoeveel punten het blauwe schild nog heeft.
      const sv = Number(entry.sv) || 0;
      if (record.sv !== sv) { record.sv = sv; changed = true; }
      // Kevin 10-11: kanteling van een grondstof (verandert alleen na een nieuwe build).
      const tx = Number(entry.tx) || 0;
      const tz = Number(entry.tz) || 0;
      if (record.tx !== tx || record.tz !== tz) { record.tx = tx; record.tz = tz; changed = true; }
      if (record.s !== "d" && entry.s === "d" && record.k === "a") record.dyingUntil = holdEnd(record, now) + DYING_MS;
      record.hp = entry.hp;
      record.hm = entry.hm;
      record.s = entry.s;
      addSample(record, entry, now);
    }
    const remove = new Set(Array.isArray(message.gone) ? message.gone : []);
    if (message.full === true) for (const id of records.keys()) if (!seen.has(id)) remove.add(id);
    for (const id of remove) if (records.delete(id)) changed = true;
    return changed;
  }

  function applyEvent(message, now = performance.now()) {
    const record = records.get(message.id);
    if (!record) return false;
    if (message.e === "death") {
      record.s = "d";
      record.hp = 0;
      record.dyingUntil = holdEnd(record, now) + DYING_MS;
      return true;
    }
    if ((message.e === "hit" || message.e === "heal") && Number.isFinite(Number(message.hp))) {
      record.hp = Number(message.hp);
      if (message.sb === 1) { record.sh = false; record.sv = 0; }
      else if (Number.isFinite(Number(message.sv))) record.sv = Number(message.sv);
      return true;
    }
    // Fase 5: het schild kwam terug.
    if (message.e === "shield") {
      record.sh = message.up === true;
      return true;
    }
    if (message.e === "attack") {
      record.attackUntil = Math.max(record.attackUntil || 0, now + 600);
      return false;
    }
    // Kevin 21-12: uithalen (de klap valt na ms): zo lang plus de klap zelf in de aanval-houding.
    if (message.e === "swing") {
      record.attackUntil = now + 600 + Math.max(0, Number(message.ms) || 0);
      return false;
    }
    return false;
  }

  function currentPose(record, now) {
    const samples = record.samples;
    if (!samples.length) return null;
    const at = now - RENDER_DELAY_MS;
    if (at <= samples[0].t || samples.length === 1) return samples[0];
    for (let i = samples.length - 1; i > 0; i -= 1) {
      const a = samples[i - 1]; const b = samples[i];
      if (at >= a.t) {
        if (at >= b.t) return b;
        const t = (at - a.t) / Math.max(1, b.t - a.t);
        return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), r: lerpAngle(a.r, b.r, t) };
      }
    }
    return samples[samples.length - 1];
  }

  // Kevin 30-11: Moment van de klap en de ring: een vijand laat de klap (levens omlaag, neervallen) pas zien als de klap
  // er echt is. Tot dan tonen we de levens en de stand van vlak voor de klap.
  function holdFor(id, ms, now = performance.now()) {
    const record = records.get(String(id || ""));
    if (!record || !(ms > 0)) return;
    if (record.hold && now < record.hold.until) { record.hold.until = Math.max(record.hold.until, now + ms); return; }
    record.hold = { until: now + ms, hp: record.hp, s: record.s, sh: record.sh, sv: record.sv };
  }
  function holding(record, now) { return Boolean(record.hold) && now < record.hold.until; }
  function holdEnd(record, now) { return holding(record, now) ? record.hold.until : now; }
  function shownS(record, now) { return holding(record, now) ? record.hold.s : record.s; }

  function statusOf(record, now) {
    if (record.k === "r") return record.s === "d" ? "depleted" : "available";
    if (shownS(record, now) === "d") return now < record.dyingUntil ? "dying" : "dead";
    return "alive";
  }

  function animationOf(record, now) {
    // Stap 8: een begeleide NPC loopt of staat stil (hij vecht niet en valt zonder animatie weg).
    if (record.k === "n" && record.c && record.s !== "w") return "clip:" + record.c;
    // Kevin 16-11: een vijand op zijn route wacht met zijn eigen animatie.
    if (record.k === "a" && record.c && record.s === "i") return "clip:" + record.c;
    if (record.k === "e" || record.k === "n") return record.s === "w" ? "walk" : "idle";
    if (record.k !== "a") return "idle";
    if (shownS(record, now) === "d") return "death";
    if (record.s === "a" || now < (record.attackUntil || 0)) return "attack";
    return record.s === "w" ? "walk" : "idle";
  }

  function targetFor(record, now) {
    const pose = currentPose(record, now);
    if (!pose || !defs) return null;
    const status = statusOf(record, now);
    if (record.k === "r") {
      const def = defs.resources?.[record.d];
      if (!def) return null;
      return {
        instanceId: record.id, entityKind: "resource", targetKind: "resource", action: "gather", prompt: "Verzamel",
        displayName: def.displayName, x: pose.x, y: pose.y, z: pose.z,
        range: def.gatherRangeMm / 1000, radius: def.radiusMm / 1000,
        available: record.s !== "d", status,
        modelAssetId: def.modelAssetId || "", modelScale: def.modelScaleBp ? def.modelScaleBp / 10000 : 1,
        modelRotationX: record.tx || null, modelRotationZ: record.tz || null,
        actorTarget: true
      };
    }
    // Stap 8: een NPC die je begeleidt: naam, model en levens, maar geen aanvallen of praten (klikken = er heen lopen).
    if (record.k === "e") {
      const npc = defs.npcs?.[record.d];
      if (!npc || status !== "alive") return null;
      return {
        instanceId: record.id, entityKind: "escort", targetKind: "escort", action: "", prompt: "", escort: true, npcId: record.d,
        displayName: npc.displayName, x: pose.x, y: pose.y, z: pose.z, range: 0, radius: 0.45,
        available: true, alive: true, status, healthCurrent: record.hp, healthMax: record.hm,
        modelAssetId: npc.modelAssetId || "", modelScale: npc.modelScaleBp ? npc.modelScaleBp / 10000 : 1,
        actorClips: { idle: npc.idleClip || "", walk: npc.walkClip || "", attack: "", death: "" },
        // M4: wat hij draagt en zijn uiterlijk (de runtime hangt het aan het model).
        ...(npc.wear ? { wear: npc.wear } : {}),
        actorTarget: true
      };
    }
    // Werkbank Fase 10: een NPC die rondloopt. Klikken of E = praten (de game zoekt zijn gesprek, winkel of werkplek erbij).
    if (record.k === "n") {
      const npc = defs.npcs?.[record.d];
      if (!npc) return null;
      return {
        instanceId: record.id, entityKind: "npc_walker", targetKind: "npc_walker", action: "npc_walker", prompt: "Praten", walker: true, npcId: record.d,
        displayName: npc.displayName, x: pose.x, y: pose.y, z: pose.z, range: Number(npc.talkRange) || 2.5, radius: 0.45,
        available: true, alive: true, status: "alive",
        modelAssetId: npc.modelAssetId || "", modelScale: npc.modelScaleBp ? npc.modelScaleBp / 10000 : 1,
        actorClips: { idle: npc.idleClip || "", walk: npc.walkClip || "", attack: "", death: "" },
        // M4: wat hij draagt en zijn uiterlijk (de runtime hangt het aan het model).
        ...(npc.wear ? { wear: npc.wear } : {}),
        actorTarget: true
      };
    }
    const def = defs.archetypes?.[record.d];
    if (!def) return null;
    // Klassen: de aanval van je eigen klasse (zonder: standaardbereik).
    const classId = typeof options.classId === "function" ? options.classId() : null;
    const ability = (classId && defs.abilities?.[defs.classAbilityIds?.[classId]]) || null;
    return {
      instanceId: record.id, entityKind: "enemy", targetKind: "enemy", action: "attack", prompt: "Aanvallen",
      // Fase 5: een sterkere heet "Sterke …", is iets groter en heeft (zolang het staat) een schild boven zijn naam.
      displayName: (record.el ? "Sterke " : "") + def.displayName, x: pose.x, y: pose.y, z: pose.z,
      elite: record.el === true, shield: (holding(record, now) ? record.hold.sh : record.sh) === true && status === "alive",
      shieldPoints: status === "alive" ? Number(holding(record, now) ? record.hold.sv : record.sv) || 0 : 0,
      // Kevin 10-11: sterkte-cijfer voor de naam (1 = gewoon, 200 % = 2, 500 % = 5).
      strength: Math.max(1, Math.round((Number(record.st) || 100) / 100)),
      range: ability ? ability.rangeMm / 1000 : 2.8, radius: def.radiusMm / 1000,
      // "dying" blijft zichtbaar (neervalanimatie); pas "dead" verbergt de vijand.
      available: status !== "dead", alive: status !== "dead", status,
      healthCurrent: holding(record, now) ? record.hold.hp : record.hp, healthMax: record.hm,
      modelAssetId: def.modelAssetId || "", modelScale: (def.modelScaleBp ? def.modelScaleBp / 10000 : 1) * (record.el ? 1.2 : 1),
      actorClips: { idle: def.idleClip || "", walk: def.walkClip || "", attack: def.attackClip || "", death: def.deathClip || "" },
      // M5: uiterlijk en kleding; met 🎲 per vijand anders (de runtime rekent met zijn instance-ID, dus iedereen ziet hetzelfde).
      ...(def.wear ? { wear: def.wear } : {}),
      actorTarget: true
    };
  }

  // Fase 5: een vaardigheid uit de build (naam, soort, animatie) voor de gevechts-animatie.
  function ability(abilityId) {
    return (abilityId && defs?.abilities?.[abilityId]) || null;
  }

  function targets(runtime, now = performance.now()) {
    registerAssets(runtime);
    const list = [];
    for (const record of records.values()) {
      const target = targetFor(record, now);
      if (target) list.push(target);
    }
    return list;
  }

  function targetById(id, now = performance.now()) {
    const record = records.get(String(id || ""));
    return record ? targetFor(record, now) : null;
  }

  // Elk frame: vloeiende positie, richting en animatie. Geeft true als een vijand net klaar is met neervallen.
  function frame(runtime, now = performance.now()) {
    if (!runtime || typeof runtime.setRuntimeTargetPose !== "function" || !records.size) return false;
    let finishedDying = false;
    for (const record of records.values()) {
      const pose = currentPose(record, now);
      if (!pose) continue;
      runtime.setRuntimeTargetPose(record.id, pose.x, pose.y, pose.z, pose.r);
      if (typeof runtime.setRuntimeTargetAnimation === "function") runtime.setRuntimeTargetAnimation(record.id, animationOf(record, now));
      if (record.dyingUntil && now >= record.dyingUntil) {
        record.dyingUntil = 0;
        finishedDying = true;
      }
      // Kevin 30-11: de klap is er: levensbalk en neervallen bijwerken.
      if (record.hold && now >= record.hold.until) {
        record.hold = null;
        finishedDying = true;
      }
    }
    return finishedDying;
  }

  function clear() {
    records.clear();
  }

  // Stap 8: welke NPC's nu met je meelopen (die staan dan niet ook op hun vaste plek), en de naam bij een id.
  function escortNpcIds() {
    const ids = new Set();
    for (const record of records.values()) if (record.k === "e" && record.s !== "d") ids.add(String(record.d));
    return ids;
  }

  // Werkbank Fase 10: NPC's die rondlopen (die staan dan niet ook op hun vaste plek) en waar zo'n NPC nu is.
  function walkerNpcIds() {
    const ids = new Set();
    for (const record of records.values()) if (record.k === "n") ids.add(String(record.d));
    return ids;
  }

  function walkerPose(npcId, now = performance.now()) {
    for (const record of records.values()) {
      if (record.k !== "n" || String(record.d) !== String(npcId)) continue;
      const pose = currentPose(record, now);
      return pose ? { id: record.id, x: pose.x, y: pose.y, z: pose.z, r: pose.r } : null;
    }
    return null;
  }

  // Werkbank Fase 10: NPC's met praatjes (uit de editor): [{ npcId, name, lines }].
  function npcChatter() {
    const out = [];
    for (const [npcId, npc] of Object.entries(defs?.npcs || {})) {
      if (Array.isArray(npc?.chatter) && npc.chatter.length) out.push({ npcId, name: npc.displayName || npcId, lines: npc.chatter });
    }
    return out;
  }

  // Kevin 16-11: geluid van lopende NPC's (alleen terwijl ze lopen): [{ key, url, x, y, z }].
  function walkerSounds(now = performance.now()) {
    const out = [];
    for (const record of records.values()) {
      if ((record.k !== "n" && record.k !== "a") || record.s !== "w") continue;
      // Kevin 16-11: ook een vijand met een geluid tijdens lopen (per plek: id = "actor:<plek>:<keer>").
      const spawnId = record.k === "n" ? "" : String(record.id).replace(/^actor:/, "").replace(/:\d+$/, "");
      const soundId = record.k === "n" ? defs?.npcs?.[record.d]?.walkSound : defs?.spawnSounds?.[spawnId];
      // Audio A4: Hoorbaar tot (leeg = 25 m, de standaard van world-sounds).
      const range = record.k === "n" ? defs?.npcs?.[record.d]?.walkSoundRange : defs?.spawnSoundRanges?.[spawnId];
      const url = soundId ? defs.assets?.[soundId]?.url : null;
      const pose = url ? currentPose(record, now) : null;
      if (pose) out.push({ key: record.id, url, x: pose.x, y: pose.y, z: pose.z, ...(range > 0 ? { range } : {}) });
    }
    return out;
  }

  // Audio ronde 1 (Kevin 20-12): wie is dit (voor zijn eigen geluidsprofiel): { npcId } of { actorId }.
  function soundIdentity(id) {
    const record = records.get(String(id || ""));
    if (!record) return {};
    if (record.k === "n" || record.k === "e") return { npcId: String(record.d || "") || null };
    if (record.k === "a") return { actorId: String(record.d || "") || null };
    return {};
  }

  function assetUrl(assetId) { return assetId && defs?.assets?.[assetId]?.url || null; }

  function nameOf(id) {
    const record = records.get(String(id || ""));
    if (!record || !defs) return "";
    return (record.k === "e" || record.k === "n" ? defs.npcs?.[record.d] : record.k === "r" ? defs.resources?.[record.d] : defs.archetypes?.[record.d])?.displayName || "";
  }

  return { applySnapshot, applyEvent, holdFor, targets, targetById, frame, clear, escortNpcIds, walkerNpcIds, walkerPose, npcChatter, walkerSounds, soundIdentity, nameOf, assetUrl, ability, debug: () => ({ buildId, records: records.size, hasDefinitions: Boolean(defs) }) };
}
