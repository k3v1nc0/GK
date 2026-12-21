// U3b (Kevin 1-12): blokken, rollen en verdoofd voor spelers, zoals ESO maar zonder extra balk.
// De server beslist: hij onthoudt per speler of hij blokt, rolt of verdoofd is. mmo-service vraagt dit bij elke
// looptik (snelheid, richting), de vijanden vragen het bij elke klap (minder schade, niet te raken, verdoven).
// Alles in het geheugen: na een herstart blokt of rolt niemand meer, en dat is goed zo.

// Uit Instellingen > Genezen en effecten (combat_settings). Ook de game krijgt dit (combat_rules.moves).
export function moveRulesOf(combat) {
  const pick = (value, fallback, min, max) => (Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback);
  return {
    blockPct: pick(combat?.blockPct, 60, 0, 100),
    blockSpeedPct: pick(combat?.blockSpeedPct, 50, 10, 100),
    // Kevin 21-12: blok je pas vlak voor de klap valt, dan gaat er minder af (tot lastBlockPct als je precies op tijd bent).
    lastBlockMs: pick(combat?.lastBlockMs, 400, 0, 2000),
    lastBlockPct: pick(combat?.lastBlockPct, 100, 0, 100),
    rollDistanceM: pick(combat?.rollDistanceM, 3, 1, 10),
    rollMs: pick(combat?.rollMs, 400, 150, 1500),
    rollCooldownMs: pick(combat?.rollCooldownS, 3, 0, 30) * 1000
  };
}

export class PlayerMoves {
  // host.rules() = combat_settings (of null), host.now() = ms.
  constructor(host = {}) {
    this.host = host;
    this.byPlayer = new Map();
  }

  rules() {
    return moveRulesOf(typeof this.host.rules === "function" ? this.host.rules() : null);
  }

  now() {
    return typeof this.host.now === "function" ? this.host.now() : Date.now();
  }

  entry(playerId) {
    const id = String(playerId || "");
    let entry = this.byPlayer.get(id);
    if (!entry) {
      entry = { blocking: false, rollUntil: 0, rollDirX: 0, rollDirZ: 0, rollReadyAt: 0, stunUntil: 0 };
      this.byPlayer.set(id, entry);
    }
    return entry;
  }

  // Blokken aan/uit (knop vasthouden). Verdoofd of rollend kan niet.
  setBlock(playerId, on) {
    const entry = this.entry(playerId);
    const now = this.now();
    const next = on === true && now >= entry.stunUntil && now >= entry.rollUntil;
    if (entry.blocking === next) return null;
    entry.blocking = next;
    if (next) entry.blockSince = now;
    return { on: next, speedPct: this.rules().blockSpeedPct };
  }

  // Rollen in richting (dirX, dirZ); geen richting = naar achteren (back = de kant waar de speler vandaan kijkt).
  startRoll(playerId, dirX, dirZ, back = null) {
    const entry = this.entry(playerId);
    const now = this.now();
    const rules = this.rules();
    if (now < entry.stunUntil) return { ok: false, reason: "stunned" };
    if (now < entry.rollUntil) return { ok: false, reason: "rolling" };
    if (now < entry.rollReadyAt) return { ok: false, reason: "cooldown", readyInMs: entry.rollReadyAt - now };
    let x = Number(dirX) || 0;
    let z = Number(dirZ) || 0;
    if (Math.hypot(x, z) < 0.01 && back) { x = Number(back.x) || 0; z = Number(back.z) || 0; }
    const length = Math.hypot(x, z);
    if (length < 0.01) return { ok: false, reason: "no_direction" };
    entry.blocking = false;
    entry.rollDirX = x / length;
    entry.rollDirZ = z / length;
    entry.rollUntil = now + rules.rollMs;
    entry.rollReadyAt = now + rules.rollMs + rules.rollCooldownMs;
    return { ok: true, ms: rules.rollMs, dx: Math.round(entry.rollDirX * 1000) / 1000, dz: Math.round(entry.rollDirZ * 1000) / 1000,
      speed: rules.rollDistanceM * 1000 / rules.rollMs, cooldownMs: rules.rollCooldownMs };
  }

  // Een klap van een vijand: rollend = mis, blokkend = minder (en nooit verdoofd).
  guard(playerId) {
    const entry = this.byPlayer.get(String(playerId || ""));
    if (!entry) return { rolling: false, blocking: false, stunned: false, damagePct: 100 };
    const now = this.now();
    const rules = this.rules();
    const rolling = now < entry.rollUntil;
    const blocking = !rolling && entry.blocking === true;
    // Hoe later je ging blokken (vlak voor de klap), hoe minder schade: van blockPct (lang van tevoren) tot lastBlockPct (net op tijd).
    const since = blocking ? now - (Number(entry.blockSince) || 0) : Infinity;
    const late = blocking && rules.lastBlockMs > 0 && since < rules.lastBlockMs ? 1 - since / rules.lastBlockMs : 0;
    const blockedPct = blocking ? rules.blockPct + Math.max(0, rules.lastBlockPct - rules.blockPct) * late : 0;
    return { rolling, blocking, stunned: now < entry.stunUntil, lastMoment: late > 0 && rules.lastBlockPct > rules.blockPct ? Math.round(blockedPct) : 0,
      damagePct: rolling ? 0 : blocking ? Math.max(0, Math.round((100 - blockedPct) * 10) / 10) : 100 };
  }

  // Verdoven (kans van de vijand is al gerold). Geeft de duur terug, of 0 als het niet kon.
  stun(playerId, ms) {
    const guard = this.guard(playerId);
    if (guard.rolling || guard.blocking) return 0;
    const duration = Math.max(200, Math.min(10000, Math.round(Number(ms) || 0)));
    const entry = this.entry(playerId);
    entry.stunUntil = Math.max(entry.stunUntil, this.now() + duration);
    entry.blocking = false;
    return duration;
  }

  // Voor de looptik: null = gewoon lopen; anders { stunned } of { roll: { x, z, speed } } of { speedFactor }.
  movement(playerId) {
    const entry = this.byPlayer.get(String(playerId || ""));
    if (!entry) return null;
    const now = this.now();
    if (now < entry.stunUntil) return { stunned: true };
    if (now < entry.rollUntil) {
      const rules = this.rules();
      return { roll: { x: entry.rollDirX, z: entry.rollDirZ, speed: rules.rollDistanceM * 1000 / rules.rollMs } };
    }
    if (entry.blocking) return { speedFactor: this.rules().blockSpeedPct / 100 };
    return null;
  }

  // Dood, weg of teleport: alles los.
  clear(playerId) {
    this.byPlayer.delete(String(playerId || ""));
  }
}
