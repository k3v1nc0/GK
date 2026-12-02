// Kevin 2-12 (U4 vervolg): het plaatje van een item krijgt dezelfde kleur als het model (🎨 Kleuren in 👕 Aan het lichaam).
// We kleuren de thumbnail die er al is in de browser: 1x per plaatje + kleur, daarna uit het geheugen. Het asset en zijn
// thumbnail op de server blijven zoals ze zijn (een ijzeren en een stalen borst delen 1 model en 1 thumbnail).
// "Alleen metaal": op een plat plaatje weten we niet welk materiaal metaal is, dus kleuren we de grijze delen (metaal is in
// Blender lichtgrijs, zie U4); bruin leer en gekleurde stof houden hun kleur. tint = { color: "#rrggbb", pct, on }.
const ready = new Map();
const waiting = new Map();
const MAX_ICONS = 300;

function iconKey(url, tint) {
  return url + "|" + tint.color + "|" + (Number.isFinite(Number(tint.pct)) ? Number(tint.pct) : 100) + "|" + (tint.on === "metal" ? "metal" : "all");
}

// Metaal = weinig kleur (grijs): tot 12 % verzadiging de hele kleur, vanaf 30 % niets, daartussen geleidelijk.
export function metalWeight(r, g, b) {
  const max = Math.max(r, g, b);
  const sat = max ? (max - Math.min(r, g, b)) / max : 0;
  return sat <= 0.12 ? 1 : sat >= 0.3 ? 0 : (0.3 - sat) / 0.18;
}

// Kleurt de pixels (RGBA) zoals het materiaal in 3D: vermenigvuldigen met de kleur, pct = hoeveel.
export function tintPixels(pixels, tint) {
  const hex = /^#[0-9a-f]{6}$/i.test(String(tint?.color || "")) ? tint.color : "#ffffff";
  const tr = parseInt(hex.slice(1, 3), 16) / 255;
  const tg = parseInt(hex.slice(3, 5), 16) / 255;
  const tb = parseInt(hex.slice(5, 7), 16) / 255;
  const strength = Math.max(0, Math.min(100, Number.isFinite(Number(tint?.pct)) ? Number(tint.pct) : 100)) / 100;
  const metal = tint?.on === "metal";
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const k = metal ? strength * metalWeight(r, g, b) : strength;
    if (!k) continue;
    pixels[i] = r * (1 + (tr - 1) * k);
    pixels[i + 1] = g * (1 + (tg - 1) * k);
    pixels[i + 2] = b * (1 + (tb - 1) * k);
  }
  return pixels;
}

function paint(image, tint) {
  const width = image.naturalWidth || 150;
  const height = image.naturalHeight || 150;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height);
  tintPixels(data.data, tint);
  context.putImageData(data, 0, 0);
  return new Promise(function (resolve) {
    canvas.toBlob(function (blob) { resolve(blob ? URL.createObjectURL(blob) : ""); }, "image/png");
  });
}

function finish(key, url) {
  ready.set(key, url);
  if (ready.size > MAX_ICONS) {
    const oldest = ready.keys().next().value;
    const oldUrl = ready.get(oldest);
    ready.delete(oldest);
    if (oldUrl) setTimeout(function () { URL.revokeObjectURL(oldUrl); }, 5000);
  }
  const callbacks = waiting.get(key) || [];
  waiting.delete(key);
  for (const callback of callbacks) {
    try { callback(url); } catch {}
  }
}

// Geeft het gekleurde plaatje als het al klaar is, anders het gewone (en onReady(url) zodra het gekleurde klaar is).
export function tintedIconUrl(url, tint, onReady = null) {
  if (!url || !tint || !tint.color || typeof document === "undefined") return url || "";
  const key = iconKey(url, tint);
  if (ready.has(key)) return ready.get(key) || url;
  if (waiting.has(key)) {
    if (onReady) waiting.get(key).push(onReady);
    return url;
  }
  waiting.set(key, onReady ? [onReady] : []);
  const image = new Image();
  image.decoding = "async";
  image.onload = function () {
    try { paint(image, tint).then(function (done) { finish(key, done); }, function () { finish(key, ""); }); }
    catch { finish(key, ""); }
  };
  image.onerror = function () { finish(key, ""); };
  image.src = url;
  return url;
}

// Zet het gekleurde plaatje op een <img> (meteen als het klaar is, anders zodra het klaar is).
export function tintImage(img, url, tint) {
  if (!img || !url || !tint) return img;
  const now = tintedIconUrl(url, tint, function (done) {
    if (done && img.getAttribute("src") === url) img.src = done;
  });
  if (now && now !== url) img.src = now;
  return img;
}
