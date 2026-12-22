// Fase 04 (F4-E3-T02): Region/Area-muziek met crossfade. Licht voor de oude laptop: twee <audio>-elementen (streamen).
// Audio A4: het volume loopt via options.route (WebAudio, game-sfx.js), want op iPhone negeert <audio> zijn volume;
// zonder route gewoon audio.volume. Blokkeert de browser autoplay, dan wordt de toestand "audio_locked" (geen crash) en
// probeert de volgende klik of toets het opnieuw.
//
// Toestanden: idle | playing | audio_locked | unsupported.

export const MUSIC_STATES = Object.freeze({ IDLE: "idle", PLAYING: "playing", LOCKED: "audio_locked", UNSUPPORTED: "unsupported" });

export function createWorldMusic(options = {}) {
  const createAudio = options.createAudio || ((url) => new Audio(url));
  const assetGain = options.getAssetGain || (() => 1);
  // route(audio) -> { set(volume), ready(), resume(), close() } of null.
  const route = typeof options.route === "function" ? options.route : () => null;
  const fadeMs = Math.max(0, Number(options.fadeMs ?? 1500));
  const stepMs = 50;
  let baseVolume = Math.max(0, Math.min(1, Number(options.volume ?? 0.45)));
  // Stap 4 (HUD): muziek aan/uit in de speler-instellingen. Uit = zacht wegfaden, de track blijft lopen.
  let muted = options.muted === true;
  let targetVolume = muted ? 0 : baseVolume;
  const setTimer = options.setInterval || ((fn, ms) => setInterval(fn, ms));
  const clearTimer = options.clearInterval || ((id) => clearInterval(id));
  const onStateChange = typeof options.onStateChange === "function" ? options.onStateChange : () => {};

  let state = MUSIC_STATES.IDLE;
  let wantedUrl = null;
  let current = null; // { url, audio, out, level, started }
  const fading = new Set(); // oude tracks die uitfaden
  let timer = null;

  function setState(next) {
    if (state === next) return;
    state = next;
    onStateChange(state);
  }

  function levelOf(entry) { return entry.out ? entry.level : entry.audio.volume; }
  function setLevel(entry, value) {
    if (!entry.out) { entry.audio.volume = value; return; }
    entry.level = value;
    entry.out.set(value);
  }
  function stopEntry(entry) {
    try { entry.audio.pause(); } catch {}
    if (entry.out) entry.out.close();
  }

  function ensureTimer() {
    if (timer !== null) return;
    timer = setTimer(step, stepMs);
  }

  function step() {
    const delta = fadeMs > 0 ? (Math.max(0.45, baseVolume) * stepMs) / fadeMs : 1;
    const trackVolume = current ? targetVolume * assetGain(current.url) : 0;
    let busy = false;
    if (current && current.started && levelOf(current) < trackVolume) {
      setLevel(current, Math.min(trackVolume, levelOf(current) + delta));
      busy = busy || levelOf(current) < trackVolume;
    } else if (current && current.started && levelOf(current) > trackVolume) {
      setLevel(current, Math.max(trackVolume, levelOf(current) - delta));
      busy = busy || levelOf(current) > trackVolume;
    }
    for (const old of Array.from(fading)) {
      setLevel(old, Math.max(0, levelOf(old) - delta));
      if (levelOf(old) <= 0) {
        stopEntry(old);
        fading.delete(old);
      } else {
        busy = true;
      }
    }
    if (!busy && timer !== null) { clearTimer(timer); timer = null; }
  }

  function fadeOutCurrent() {
    if (!current) return;
    if (current.started) fading.add(current);
    else stopEntry(current);
    current = null;
  }

  // De muziek speelt, maar WebAudio slaapt nog (de browser wacht op een klik): pas dan is er geluid.
  function awaitOutput(entry) {
    const done = () => {
      if (current !== entry) return;
      if (!entry.out.ready()) { setState(MUSIC_STATES.LOCKED); return; }
      setState(MUSIC_STATES.PLAYING);
      ensureTimer();
    };
    const patience = setTimeout(done, 600);
    entry.out.resume().then(() => { clearTimeout(patience); done(); });
  }

  function start(entry) {
    let result;
    if (entry.out) entry.out.resume();
    try {
      result = entry.audio.play();
    } catch {
      setState(MUSIC_STATES.LOCKED);
      return;
    }
    const ok = () => {
      if (current !== entry) return;
      entry.started = true;
      if (entry.out && !entry.out.ready()) { awaitOutput(entry); return; }
      setState(MUSIC_STATES.PLAYING);
      ensureTimer();
    };
    if (result && typeof result.then === "function") {
      result.then(ok, () => { if (current === entry) setState(MUSIC_STATES.LOCKED); });
    } else {
      ok();
    }
  }

  function refreshVolume() {
    if (current?.started) setLevel(current, targetVolume * assetGain(current.url));
    for (const old of fading) setLevel(old, Math.min(levelOf(old), targetVolume * assetGain(old.url)));
    ensureTimer();
  }

  return {
    refreshVolume,
    // url = null: muziek uitfaden (geen track in deze Region/Area).
    setTrack(url) {
      const next = url ? String(url) : null;
      if (next === wantedUrl && (current || !next)) return;
      wantedUrl = next;
      fadeOutCurrent();
      ensureTimer();
      if (!next) { if (state !== MUSIC_STATES.UNSUPPORTED) setState(MUSIC_STATES.IDLE); return; }
      let audio;
      let out = null;
      try {
        audio = createAudio(next);
        audio.loop = true;
        out = route(audio) || null;
        audio.volume = out ? 1 : 0;
      } catch {
        setState(MUSIC_STATES.UNSUPPORTED);
        return;
      }
      current = { url: next, audio, out, level: 0, started: false };
      start(current);
    },
    // Aanroepen na een klik/toets van de speler.
    unlock() {
      if (!current) return;
      if (current.started) { if (current.out && !current.out.ready()) awaitOutput(current); return; }
      if (state === MUSIC_STATES.LOCKED) start(current);
    },
    setVolume(value) {
      if (!Number.isFinite(Number(value))) return;
      baseVolume = Math.max(0, Math.min(1, Number(value)));
      targetVolume = muted ? 0 : baseVolume;
      refreshVolume();
    },
    setMuted(next) {
      muted = next === true;
      targetVolume = muted ? 0 : baseVolume;
      ensureTimer();
    },
    muted() { return muted; },
    state() { return state; },
    wantedUrl() { return wantedUrl; },
    destroy() {
      wantedUrl = null;
      fadeOutCurrent();
      for (const old of fading) stopEntry(old);
      fading.clear();
      if (timer !== null) { clearTimer(timer); timer = null; }
    }
  };
}
