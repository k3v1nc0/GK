// Stap 4 (HUD): het nieuwe game-scherm als één geheel.
// - Altijd in beeld: portret met level, levens, XP-lijntje, één quest-regel, minimap en de ronde knoppen.
// - Eén paneel met tabbladen (tas, uitrusting, quests, geld, characters, instellingen, uitloggen) in drie
//   standen: dicht, smal (alleen iconen) en open. Liggend rechts, staand onderin; het spelbeeld schuift mee.
// - Praten, handelen en maken zijn tijdelijke standen bovenop het paneel. Daarna (en na een gevecht of een
//   herlaad) sta je weer precies waar je was: zelfde paneel, tabblad, filter, item en scrollplek.
// Dit bestand tekent alleen. Alle spelregels blijven op de server; game.js geeft de data en de acties (api).
import { ICON_PATHS } from "./gk-icon-paths.js?v=20261110-fase5b";
import { createHudMinimap } from "./gk-minimap.js?v=20261218-mapscale2";
import { formatDuration } from "../../shared/effect-math.js?v=20261102-heal2";
import { labelOffset } from "./label-placement.js?v=20261118-label-lock1";
import { tintImage } from "../../shared/tint-icon.js?v=20261202-kleur";
import { LOOK_PARTS, bodyForModel, lookHasChoices, lookOptions, normalizeLook, randomLook } from "../../shared/character-look.js?v=20261215-m1";

const STORE_KEY = "gk:hud:v1";
const SVG_NS = "http://www.w3.org/2000/svg";
// Fase 5: slepen van een vaardigheid uit het boek naar vak 2 of 3.
const SKILL_MIME = "text/gk-skill";

// Kleurverlopen voor de iconen (boven licht, onder donker), zodat de silhouetten op game-iconen lijken.
const THEMES = {
  leather: ["#ffc36e", "#9a4a17"], steel: ["#f4f8fc", "#76869a"], parchment: ["#fff0c4", "#c18a4e"], gold: ["#ffe98a", "#c4820c"],
  arcane: ["#e3b6ff", "#7436cf"], wood: ["#eab06c", "#84461f"], potion: ["#ff9a9a", "#c3162e"], food: ["#ffd796", "#c26a19"],
  gem: ["#a8f6ff", "#2482d6"], fire: ["#ffe07a", "#e2401a"], skin: ["#ffe3c2", "#cf925a"], stone: ["#e8ecf0", "#848e99"],
  leaf: ["#c1f78a", "#3a9327"], heal: ["#b0ffc0", "#1f9e55"], blood: ["#ff9090", "#c0122a"], plain: ["#ffffff", "#c6d0de"],
  sand: ["#ffeab0", "#c48f34"], sky: ["#bfe4ff", "#2f7fd6"], mana: ["#a6dcff", "#1f5fd6"], ice: ["#e6f8ff", "#58a9d8"]
};
const ICON_THEME = {
  knapsack: "leather", "visored-helm": "steel", "scroll-unfurled": "parchment", "two-coins": "gold", "pointy-hat": "arcane", cog: "steel",
  "exit-door": "wood", chest: "wood", broadsword: "steel", "round-bottom-flask": "potion", "wood-pile": "wood", key: "gold",
  "cardboard-box": "wood", sparkles: "arcane", bread: "food", barbute: "steel", "chest-armor": "steel", gauntlet: "steel", "leg-armor": "steel",
  "leather-boot": "leather", "round-shield": "wood", "gem-pendant": "gem", ring: "gold", "crossed-swords": "fire", hand: "skin", talk: "plain",
  grab: "skin", "wood-axe": "wood", mining: "stone", "herbs-bundle": "leaf", tombstone: "stone", "heart-plus": "heal", hearts: "blood",
  "checked-shield": "steel", healing: "heal", "star-medal": "gold", "round-star": "gold", shop: "gold", "anvil-impact": "steel",
  "hammer-drop": "steel", scales: "gold", cancel: "plain", "check-mark": "heal", compass: "gold", "musical-notes": "arcane", speaker: "plain",
  "speaker-off": "plain", resize: "plain", "trash-can": "blood", "position-marker": "gold", crosshair: "fire", hourglass: "sand", info: "sky",
  person: "plain", crown: "gold", "stone-pile": "stone", ore: "stone", minerals: "gem", meat: "blood", "cheese-wedge": "gold",
  "water-drop": "mana", "treasure-map": "parchment", expand: "plain", contract: "plain", "magic-portal": "arcane", palette: "arcane",
  "three-friends": "sky", "shaking-hands": "skin", envelope: "parchment", "swap-bag": "leather",
  "chat-bubble": "sky", conversation: "plain", lips: "arcane", silenced: "blood", "paper-plane": "sky",
  // Fase 5: vaardigheden.
  "spell-book": "arcane", padlock: "steel", "magic-swirl": "arcane", "fire-ray": "fire", "shield-reflect": "steel",
  // Werkbank Fase 10: kennisboek en melden.
  "open-book": "parchment", "report-flag": "blood"
};
// Kleuren van de iconen (Instellingen): "color" = elk icoon zijn eigen kleur, de rest één kleur voor alles.
const ICON_COLORS = [["color", "Kleur"], ["gold", "Goud"], ["ice", "IJs"], ["plain", "Wit"]];

const TABS = [
  { id: "bag", icon: "knapsack", title: "Tas", module: "inventory_hud", key: "KeyB" },
  { id: "gear", icon: "visored-helm", title: "Uitrusting", module: "equipment_hud", key: "KeyC" },
  // Fase 5: het vaardighedenboek (vak 1 auto-aanval, vak 2 en 3 zelf indelen).
  { id: "skills", icon: "spell-book", title: "Vaardigheden", module: "hotbar_hud", key: "KeyK" },
  { id: "quests", icon: "scroll-unfurled", title: "Quests", module: "quest_tracker_hud", key: "KeyL" },
  { id: "money", icon: "two-coins", title: "Geld", module: "wallet_hud", key: null },
  // Fase 8 herstel 3 (Kevin 13-11): Post en Ruilen staan onderin de menubalk bij Chat en Gesprek (paneel onder, tas erboven).
  // Werkbank Fase 10: vrienden (O) en het 📚 kennisboek (J) met de verhalen die je las.
  { id: "friends", icon: "shaking-hands", title: "Vrienden", module: null, key: "KeyO" },
  { id: "lore", icon: "open-book", title: "Kennisboek", module: null, key: "KeyJ" },
  { id: "chars", icon: "pointy-hat", title: "Characters", module: null, key: "KeyP", nested: true },
  { id: "settings", icon: "cog", title: "Instellingen", module: null, key: null },
  { id: "logout", icon: "exit-door", title: "Uitloggen", module: null, key: null, nested: true }
];
// Werkbank Fase 10: waarom je een speler meldt (dezelfde sleutels als de server, zie chat-runtime REPORT_REASONS).
const REPORT_REASONS = [["abuse", "Schelden of pesten"], ["spam", "Spam"], ["cheat", "Vals spelen"], ["name", "Nare naam"], ["other", "Iets anders"]];
const FILTERS = [
  { id: "all", icon: "chest", title: "Alles" },
  { id: "equipment", icon: "broadsword", title: "Uitrusting" },
  { id: "consumable", icon: "round-bottom-flask", title: "Eten en drinken" },
  { id: "material", icon: "wood-pile", title: "Materiaal" },
  { id: "quest", icon: "key", title: "Quest" },
  { id: "misc", icon: "cardboard-box", title: "Overig" }
];
const CATEGORY_ICON = { consumable: "bread", material: "wood-pile", equipment: "broadsword", quest: "scroll-unfurled", misc: "cardboard-box", custom: "sparkles" };
const CATEGORY_LABEL = { consumable: "Eten/drinken", material: "Materiaal", equipment: "Uitrusting", quest: "Quest", misc: "Overig", custom: "Eigen" };
const RARITY_LABEL = { common: "Gewoon", uncommon: "Ongewoon", rare: "Zeldzaam", epic: "Episch", legendary: "Legendarisch", quest: "Quest" };
const SLOT_ICON = { head: "barbute", chest: "chest-armor", hands: "gauntlet", legs: "leg-armor", feet: "leather-boot", main_hand: "broadsword", off_hand: "round-shield", neck: "gem-pendant", ring: "ring", outfit: "person" };
const ZOOMS = [30, 60, 120];
// Audio A4: de vier volumeschuifjes: sleutel, naam, icoon, standaard, uitleg.
const AUDIO_VOLUMES = [
  ["musicVolumePct", "Muziek", "musical-notes", 45, "Achtergrondmuziek."],
  ["soundVolumePct", "Effecten", "speaker", 50, "Stappen, klappen, spreuken, geraakt en sterven."],
  ["ambientVolumePct", "Omgeving", "compass", 50, "Lopende NPC's, vogels, draken en andere geluiden in de wereld."],
  ["uiVolumePct", "Knoppen", "hand", 50, "Klikken, vensters open en dicht, en het geluid als iets niet kan."]
];
// Knopgeluiden: in 1 beurt klinkt alleen de belangrijkste (een klik die de tas opent = Venster open, geen Klik).
const UI_SOUND_RANK = { click: 1, close: 2, open: 3, deny: 4 };
const ATTACK_RANGE_M = 25;
const DO_RANGE_M = 9;
const TALK_LEAVE_M = 6;      // zo ver weglopen sluit een gesprek
const COMBAT_MS = 6000;

const DEFAULTS = { panel: null, tab: "bag", filter: "all", scroll: {}, item: null, quest: null, done: false,
  // Audio A4: eigen volumes (null = zoals de editor: Instellingen > Wereld > 🔊 Volumes).
  musicVolumePct: null, soundVolumePct: null, ambientVolumePct: null, uiVolumePct: null,
  minimap: true, zoom: 1, size: "m", music: true, combatFold: false, debug: false, debugDetail: false, tagScale: 100, icoSize: "m", panelScale: 1, icoAnim: true, icoColor: "color", map: null,
  // Een gesplitste gewone stapel blijft één serverstapel; alleen de twee tasvakjes worden lokaal onthouden.
  stackSplits: {},
  // Alleen waarden die de speler zelf in de game wijzigt mogen een gepubliceerde
  // minimapstandaard overschrijven. Oudere opslag bevatte de hele standaardkaart,
  // waardoor latere editorwijzigingen onzichtbaar bleven.
  mapOverrides: {},
  // Eigen paneelmaat en ingeklapte lijstkoppen worden per speler onthouden.
  panelWidth: null, panelHeight: null, panelDockHeight: null, sectionFold: { "settings-server": true, "settings-view": true },
  // Namen boven poppetjes (2D): NPC's/vijanden/spullen, andere spelers, jijzelf.
  nameWorld: true, namePlayers: true, nameSelf: false,
  // Kevin (3-11): verdeling van het gesplitste paneel (deel voor chat/gesprek onderin), standaard precies de helft.
  dockSplit: 0.5,
  // Scherpte van de game: pixels per schermpunt (1 = standaard; hoger = scherper maar zwaarder).
  pixels: 1,
  // Kevin 26-11: hoeveel lampen (💡 Licht op modellen) tegelijk branden; de dichtstbijzijnde. 0 = alle.
  lamps: 0,
  // L2 (26-11): echte lampen (licht op muren en grond) bij de dichtstbijzijnde lampen, 0-4.
  realLamps: 3,
  // U2c (30-11): voeten op de grond voor characters tot zoveel meter (0 = uit).
  feet: 15,
  // U5 (1-12): lijf + harnas samenvoegen (aan/uit om te vergelijken) en wapens/schaduw van anderen tot zoveel meter (0 = altijd).
  merge: true,
  gearRange: 40,
  // U5c (Kevin 2-12): anderen een schaduwvlekje (alle vlekjes samen 1 draw) of hun echte schaduw.
  blobs: true,
  // Kevin 2-12: schaduw alleen tot zoveel meter (0 = geen schaduw). Grootste winst in draws en tris.
  shadow: 20,
  // Kevin 2-12: bomen en objecten per soort in 1 bundel, tot zoveel meter (0 = alles, zoals vroeger per vak).
  trees: 60,
  // Kevin 2-12: Bomen en objecten tot gaat voor de editor (ook verder). 0 = zoals de editor (Project > Objecten laden tot).
  objects: 0,
  // Kevin 9-12: Downloaden tot gaat voor de editor (Project > Downloaden tot): modellen pas ophalen als ze zo dichtbij zijn. 0 = zoals de editor.
  download: 0,
  // Kevin 2-12: Mist en zicht tot gaat voor de editor (Project > Zichtafstand), ook verder. 0 = zoals de editor.
  view: 0,
  // Kevin 2-12: zoveel andere spelers dichtbij helemaal, de rest als plaatje. Gaat voor de editor (Project > Spelers volledig). 0 = zoals de editor.
  fullPlayers: 0,
  // Kevin 2-12: Beeldkwaliteit low/mid/high zet de schuifjes hierboven; custom = zelf (alle schuifjes in beeld).
  quality: "mid",
  // Camera-keuze (19-11): "" = zoals de game is ingesteld, of "top-down" / "third-person" (alleen als de maker dat toestaat).
  camera: "",
  // Healing (2-11): kleine zwevende getallen boven spelers en vijanden (aan/uit in Instellingen).
  floatNums: true,
  // Fase 8 herstel 2 (Kevin 12-11): uit = buitvenster (zelf kiezen wat je meeneemt); aan = alles meteen in je tas.
  autoLoot: false,
  // null = volg de standaard die in de editor is gepubliceerd; na aanpassen geldt de keuze van deze speler.
  healthPing: null, healthTps: null, healthMspt: null, healthCpu: null, healthGpu: null, healthMob: null, healthPacketLoss: null, healthBattery: null, healthClock: null,
  // MMO (3-11): teamleden linksboven ingeklapt (alleen de kop "Groep 3/5").
  partyFold: false,
  // MMO stap 2 (3-11): laatst gekozen tabje in de chat.
  chatTab: "all" };
const PIXEL_STEPS = [0.7, 1, 1.5, 2];
// Kevin 2-12: Spelbeeld in Laag, Midden, Hoog of Eigen (dan alle schuifjes zelf). Binnen de grens van 60 draws en 70.000 tris.
const QUALITY = {
  // Kevin 21-12: voor een oude laptop, met zijn eigen stand uit de proef (Scherpte 0,7 halveert het werk van de videokaart).
  min: { pixels: 0.7, lamps: 1, realLamps: 0, feet: 0, objects: 20, download: 30, view: 60, shadow: 0, merge: true, blobs: true, gearRange: 15, fullPlayers: 1 },
  low: { pixels: 1, lamps: 4, realLamps: 0, feet: 0, objects: 40, download: 60, view: 80, shadow: 0, merge: true, blobs: true, gearRange: 15, fullPlayers: 2 },
  mid: { pixels: 1, lamps: 8, realLamps: 1, feet: 10, objects: 70, download: 90, view: 140, shadow: 15, merge: true, blobs: true, gearRange: 30, fullPlayers: 4 },
  high: { pixels: 1.5, lamps: 16, realLamps: 3, feet: 20, objects: 150, download: 170, view: 250, shadow: 30, merge: true, blobs: true, gearRange: 60, fullPlayers: 8 }
};
const QUALITY_STEPS = [["min", "Laagst"], ["low", "Laag"], ["mid", "Midden"], ["high", "Hoog"], ["custom", "Eigen"]];
// Kaarten: big/mini = wat je ziet per soort (ontbreekt = aan, dus een nieuwe soort staat vanzelf aan), span = meters in beeld
// op de grote kaart, bigIcon/miniIcon = grootte van de kaarticonen, rotate = minimap draait mee, pin = je eigen pin {x, z}.
// bigText/miniText = grootte van de gebiedsnamen (die zoomen ook mee met de kaart).
const MAP_STYLE_DEFAULTS = Object.freeze({
  self: { label: "Jij", color: "#ffffff", shape: "arrow" },
  npc: { label: "NPC's", color: "#ffd34d", shape: "diamond" },
  enemy: { label: "Vijanden", color: "#ff4b4b", shape: "dot" },
  resource: { label: "Grondstoffen", color: "#63d65f", shape: "dot" },
  pickup: { label: "Oppakken", color: "#8fe3ff", shape: "dot" },
  player: { label: "Spelers", color: "#4da3ff", shape: "dot" },
  party: { label: "Groepsleden", color: "#5ee07a", shape: "dot", door: true },
  portal: { label: "Portals", color: "#c77dff", shape: "portal" },
  portal_locked: { label: "Portal: nog niet vrij", color: "#8a7d99", shape: "portal" },
  questgiver_available: { label: "Questgever: quest te halen", color: "#ffe08a", shape: "star", edgeMini: true, door: true },
  questgiver: { label: "Questgever: geen nieuwe quest", color: "#d4a84a", shape: "star" },
  quest: { label: "Quest-doel", color: "#ffb020", shape: "star", edgeMini: true, door: true },
  pin: { label: "Jouw pin", color: "#ff4fd8", shape: "pin", edgeMini: true, door: true }
});
const MAP_DEFAULTS = { span: 160, bigIcon: 0.8, miniIcon: 1, bigText: 1, miniText: 1, rotate: false, pin: null, big: {}, mini: { pickup: false, resource: false } };
// Alles wat op de kaarten kan staan: [soort, meervoud (legenda), enkelvoud (naamlabel)].
const MAP_KINDS = [["self", "Jij", "Jij"], ["area", "Gebiedsnamen", "Gebied"], ["npc", "NPC's", "NPC"], ["enemy", "Vijanden", "Vijand"], ["resource", "Grondstoffen", "Grondstof"], ["pickup", "Oppakken", "Oppakken"],
  ["player", "Spelers", "Speler"], ["party", "Groepsleden", "Groepslid"], ["portal", "Portals", "Portal"], ["portal_locked", "Portal: nog niet vrij", "Portal (nog niet vrij)"],
  ["questgiver_available", "Questgever: quest te halen", "Quest te halen"], ["questgiver", "Questgever: geen nieuwe quest", "Questgever"],
  ["quest", "Quest-doel", "Quest-doel"], ["pin", "Jouw pin", "Jouw pin"]];

function mapPresentation(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const styles = {};
  const big = { area: value.area?.showBig !== false };
  const mini = { area: value.area?.showMini !== false };
  for (const [kind, fallback] of Object.entries(MAP_STYLE_DEFAULTS)) {
    const source = value.styles?.[kind] || {};
    styles[kind] = {
      label: String(source.label || fallback.label).slice(0, 40),
      color: /^#[0-9a-f]{6}$/i.test(String(source.color || "")) ? String(source.color) : fallback.color,
      shape: String(source.shape || fallback.shape),
      // Kevin 8-11: eigen grootte per icoon (Instellingen > Minimap).
      size: Math.max(0.3, Math.min(3, num(source.size, 1))),
      namesMini: source.namesMini === true,
      namesBig: source.namesBig === true,
      edgeMini: source.edgeMini !== undefined ? source.edgeMini === true : fallback.edgeMini === true,
      // Kevin 24-11: in een andere ruimte (binnen/buiten, kamer verderop) het icoon bij de deur waar je heen moet.
      door: source.door !== undefined ? source.door === true : fallback.door === true
    };
    big[kind] = source.showBig !== false;
    mini[kind] = source.showMini !== false;
  }
  return {
    minimapVisible: value.minimapVisible !== false,
    largeStartOpen: value.largeStartOpen === true,
    shape: value.shape === "square" ? "square" : "round",
    rotate: value.rotate === true,
    allowPin: value.allowPin !== false,
    clickToMove: value.clickToMove !== false,
    miniShowRegionName: value.miniShowRegionName !== false,
    bigShowRegionName: value.bigShowRegionName !== false,
    bigShowScale: value.bigShowScale !== false,
    bigShowCoordinates: value.bigShowCoordinates !== false,
    miniSizePx: Math.max(64, Math.min(320, num(value.miniSizePx, 120))),
    miniViewportPercent: Math.max(10, Math.min(40, num(value.miniViewportPercent, 22))),
    zoomLevels: Array.isArray(value.zoomLevels) && value.zoomLevels.length === 3
      ? value.zoomLevels.map(function (entry, index) { return Math.max(10, num(entry, ZOOMS[index])); }) : ZOOMS.slice(),
    defaultZoomIndex: Math.max(0, Math.min(2, Math.round(num(value.defaultZoomIndex, 1)))),
    bigSpanMeters: Math.max(30, num(value.bigSpanMeters, 160)),
    miniIconScale: Math.max(0.4, Math.min(2.5, num(value.miniIconScale, 1))),
    bigIconScale: Math.max(0.4, Math.min(2.5, num(value.bigIconScale, 0.8))),
    miniFixedIconSize: value.miniFixedIconSize !== false,
    bigFixedIconSize: value.bigFixedIconSize !== false,
    miniAreaTextScale: Math.max(0.4, Math.min(2.5, num(value.miniAreaTextScale, 1))),
    bigAreaTextScale: Math.max(0.4, Math.min(2.5, num(value.bigAreaTextScale, 1))),
    miniShowMarkerNames: value.miniShowMarkerNames === true,
    bigShowMarkerNames: value.bigShowMarkerNames === true,
    miniMarkerNameSizePx: Math.max(6, Math.min(32, num(value.miniMarkerNameSizePx, 10))),
    bigMarkerNameSizePx: Math.max(6, Math.min(40, num(value.bigMarkerNameSizePx, 12))),
    backgroundColor: /^#[0-9a-f]{6}$/i.test(String(value.backgroundColor || "")) ? String(value.backgroundColor) : "#0b1220",
    borderColor: /^#[0-9a-f]{6}$/i.test(String(value.borderColor || "")) ? String(value.borderColor) : "#b99446",
    borderWidthPx: Math.max(0, Math.min(12, num(value.borderWidthPx, 3))),
    markerNameColor: /^#[0-9a-f]{6}$/i.test(String(value.markerNameColor || "")) ? String(value.markerNameColor) : "#ffffff",
    area: {
      label: String(value.area?.label || "Gebiedsnamen").slice(0, 40),
      color: /^#[0-9a-f]{6}$/i.test(String(value.area?.color || "")) ? String(value.area.color) : "#f3e2b3"
    },
    styles, big, mini
  };
}

function mapStore(raw, authored, overrides = {}) {
  const saved = raw && typeof raw === "object" ? raw : null;
  const custom = function (key) { return overrides[key] === true; };
  const map = Object.assign({}, MAP_DEFAULTS, authored);
  map.span = custom("span") && saved && Number.isFinite(Number(saved.span)) ? Number(saved.span) : authored.bigSpanMeters;
  map.bigIcon = custom("bigIcon") && saved && Number.isFinite(Number(saved.bigIcon)) ? Number(saved.bigIcon) : authored.bigIconScale;
  map.miniIcon = custom("miniIcon") && saved && Number.isFinite(Number(saved.miniIcon)) ? Number(saved.miniIcon) : authored.miniIconScale;
  map.bigText = custom("bigText") && saved && Number.isFinite(Number(saved.bigText)) ? Number(saved.bigText) : authored.bigAreaTextScale;
  map.miniText = custom("miniText") && saved && Number.isFinite(Number(saved.miniText)) ? Number(saved.miniText) : authored.miniAreaTextScale;
  for (const key of ["miniNames", "bigNames"]) {
    map[key] = custom(key) && saved && Number.isFinite(Number(saved[key])) ? Math.max(0.5, Math.min(2, Number(saved[key]))) : 1;
  }
  map.rotate = custom("rotate") && saved && typeof saved.rotate === "boolean" ? saved.rotate : authored.rotate;
  map.big = Object.assign({}, authored.big);
  map.mini = Object.assign({}, authored.mini);
  for (const kind of Object.keys(map.big)) if (custom("big:" + kind) && saved?.big && typeof saved.big[kind] === "boolean") map.big[kind] = saved.big[kind];
  for (const kind of Object.keys(map.mini)) if (custom("mini:" + kind) && saved?.mini && typeof saved.mini[kind] === "boolean") map.mini[kind] = saved.mini[kind];
  // Vorm, kleuren, namen en iconen zijn publiceerinstellingen en volgen dus altijd de editor.
  for (const key of ["shape", "allowPin", "miniShowRegionName", "bigShowRegionName", "bigShowScale", "bigShowCoordinates",
    "miniSizePx", "miniViewportPercent", "zoomLevels", "defaultZoomIndex", "bigSpanMeters", "miniFixedIconSize", "bigFixedIconSize",
    "miniShowMarkerNames", "bigShowMarkerNames", "miniMarkerNameSizePx", "bigMarkerNameSizePx",
    "backgroundColor", "borderColor", "borderWidthPx", "markerNameColor"]) map[key] = authored[key];
  map.styles = authored.styles;
  map.area = authored.area;
  map.pin = raw?.pin && Number.isFinite(Number(raw.pin.x)) && Number.isFinite(Number(raw.pin.z)) ? { x: Number(raw.pin.x), z: Number(raw.pin.z) } : null;
  return map;
}

function num(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function fmt(value) {
  const number = Math.round(num(value));
  return number >= 10000 ? (Math.round(number / 100) / 10) + "k" : String(number);
}

// Quest Builder stap 6: aftelklok "1:23" of "1:02:03".
function clockText(ms) {
  const total = Math.max(0, Math.ceil(num(ms) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? hours + ":" + String(minutes).padStart(2, "0") + ":" + seconds : minutes + ":" + seconds;
}
// De eindtijd op deze computer: de server stuurt hoeveel er nog over is; per stand (snapshot) 1× omgerekend.
const clockDeadlines = new WeakMap();
function clockDeadline(timer) {
  if (!timer || typeof timer !== "object") return 0;
  if (!clockDeadlines.has(timer)) clockDeadlines.set(timer, Date.now() + num(timer.leftMs));
  return clockDeadlines.get(timer);
}
// "⏱️ 1:23" (loopt, telt af via data-deadline), "⏸️ 1:23" (staat stil), of niets (geen klok, of gestopt).
function clockBadge(timer, cls) {
  if (!timer || timer.stopped) return null;
  if (timer.paused) return h("b", { class: cls + " gkPaused", text: "⏸️ " + clockText(timer.leftMs), title: "De klok staat stil" });
  const deadline = clockDeadline(timer);
  return h("b", { class: cls, "data-deadline": String(deadline), text: "⏱️ " + clockText(deadline - Date.now()), title: "Zoveel tijd heb je nog" });
}
function repeatText(quest) {
  if (!quest.repeatAt) return quest.repeatMode === "weekly" ? "↻ Volgende week weer" : quest.repeatMode === "daily" ? "↻ Morgen weer" : "Behaald";
  const at = new Date(quest.repeatAt);
  const time = String(at.getHours()).padStart(2, "0") + ":" + String(at.getMinutes()).padStart(2, "0");
  const today = at.toDateString() === new Date().toDateString();
  return "↻ Weer vanaf " + (today ? "" : at.toLocaleDateString("nl-NL", { weekday: "short" }) + " ") + time;
}

// Doelen die tellen (versla, verzamel, pak op, in je tas, breng): altijd "0 / 1" erbij, ook bij 1.
const COUNTED_GOALS = new Set(["defeat", "gather", "pickup", "collect", "deliver"]);

function h(tag, attrs, children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "text") el.textContent = value;
      else if (key === "class") el.className = value;
      else el.setAttribute(key, value === true ? "" : String(value));
    }
  }
  if (children) for (const child of children) if (child !== null && child !== undefined && child !== false) el.append(child);
  return el;
}

function ico(name, theme) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "gkIco");
  svg.setAttribute("viewBox", "0 0 512 512");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", "#gki-" + (ICON_PATHS[name] ? name : "info"));
  use.setAttribute("fill", "url(#gkg-" + (theme || ICON_THEME[name] || "plain") + ")");
  svg.appendChild(use);
  return svg;
}

function spriteMarkup() {
  const parts = ['<svg xmlns="http://www.w3.org/2000/svg" class="gkIcoSprite" aria-hidden="true" focusable="false"><defs>'];
  for (const [id, stops] of Object.entries(THEMES)) {
    parts.push('<linearGradient id="gkg-' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + stops[0] + '"/><stop offset="1" stop-color="' + stops[1] + '"/></linearGradient>');
  }
  for (const [name, body] of Object.entries(ICON_PATHS)) parts.push('<symbol id="gki-' + name + '" viewBox="0 0 512 512">' + body + "</symbol>");
  parts.push("</defs></svg>");
  return parts.join("");
}

function stripEmoji(text) {
  return String(text || "").replace(/^[\p{Extended_Pictographic}️‍\s]+/u, "").trim();
}

// Zonder eigen plaatje of model-thumbnail: een passend icoon op naam, anders op soort.
const NAME_ICONS = [
  [/brood|bread|koek|cake/i, "bread"], [/vlees|meat|ham|worst/i, "meat"], [/kaas|cheese/i, "cheese-wedge"],
  [/drank|potion|fles|elixer|elixir|sap|melk/i, "round-bottom-flask"], [/hout|wood|plank|tak|log/i, "wood-pile"],
  [/erts|ore|ijzer|iron|koper|copper|zilver|silver/i, "ore"], [/kristal|crystal|edelsteen|gem|diamant|robijn/i, "minerals"],
  [/steen|stone|rots|rock|kei/i, "stone-pile"], [/kruid|herb|bloem|flower|plant|blad|leaf|bes/i, "herbs-bundle"],
  [/brief|letter|perkament|scroll|kaart/i, "scroll-unfurled"], [/sleutel|key/i, "key"], [/zwaard|sword|mes|dolk|bijl/i, "broadsword"],
  [/schild|shield/i, "round-shield"], [/helm/i, "barbute"], [/laars|laarzen|boot|schoen/i, "leather-boot"], [/ring/i, "ring"],
  [/ketting|amulet|hanger/i, "gem-pendant"], [/handschoen|glove/i, "gauntlet"], [/broek|legging/i, "leg-armor"],
  [/harnas|armor|armour|tuniek|borst/i, "chest-armor"]
];

function nameIcon(name) {
  const text = String(name || "");
  const hit = NAME_ICONS.find(function (entry) { return entry[0].test(text); });
  return hit ? hit[1] : null;
}

function slotKey(slotId) {
  return String(slotId || "").replace(/^equipment_slot\./, "");
}

function loadStore(authored) {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORE_KEY) || "{}");
    const mapOverrides = raw?.mapOverrides && typeof raw.mapOverrides === "object" ? Object.assign({}, raw.mapOverrides) : {};
    return Object.assign({}, DEFAULTS, raw && typeof raw === "object" ? raw : {}, {
      minimap: mapOverrides.minimap === true && Object.prototype.hasOwnProperty.call(raw || {}, "minimap") ? raw.minimap !== false : authored.minimapVisible,
      zoom: mapOverrides.zoom === true && Object.prototype.hasOwnProperty.call(raw || {}, "zoom") ? Math.max(0, Math.min(2, Math.round(num(raw.zoom, 1)))) : authored.defaultZoomIndex,
      scroll: Object.assign({}, raw?.scroll || {}),
      stackSplits: raw?.stackSplits && typeof raw.stackSplits === "object" ? Object.assign({}, raw.stackSplits) : {},
      sectionFold: Object.assign({}, DEFAULTS.sectionFold, raw?.sectionFold || {}),
      mapOverrides,
      map: mapStore(raw?.map, authored, mapOverrides)
    });
  } catch {
    return Object.assign({}, DEFAULTS, { minimap: authored.minimapVisible, zoom: authored.defaultZoomIndex,
      scroll: {}, stackSplits: {}, sectionFold: Object.assign({}, DEFAULTS.sectionFold), mapOverrides: {}, map: mapStore(null, authored) });
  }
}

export function createGkHud(api) {
  let authoredMap = mapPresentation(typeof api.mapPresentation === "function" ? api.mapPresentation() : null);
  const store = loadStore(authoredMap);
  if (QUALITY[store.quality]) Object.assign(store, QUALITY[store.quality]);
  const ui = {
    bots: null,             // Kevin 20-11: stand van de bots (admin, Instellingen > Bots)
    botsBusy: false,
    botsTimer: 0,
    celebrations: [],       // Kevin 6-11: Quest voltooid en Level omhoog na elkaar (niet over elkaar)
    celebrating: false,
    completedQuestKeys: null,
    questCelebratedAt: new Map(),
    levelCelebratedAt: new Map(),
    questFeed: [],          // Kevin 6-11: de laatste 3 questmeldingen linksonder (blijven staan, de oudste gaat eruit)
    eventFocus: "",         // Kevin 8-11: aangeklikt wereld-event (gebied op de kaart en in de questregel) zolang je niet meedoet
    eventGone: {},          // Kevin 8-11: weggeklikte wereld-events: questId -> welke keer (begintijd)
    eventOffset: 0,         // serverklok min eigen klok (zo klopt de aftelling)
    eventSnap: null,
    eventKey: "",
    story: null,            // 5-11: verhaal in het gesprek: { kind: "letter", itemId } of { kind: "started", questId } (Fase 10: of { kind: "lore", loreId })
    reportFor: null,        // Fase 10: spelermenu toont de redenen om deze speler te melden
    friendName: "",         // Fase 10: wat je typte bij Vrienden > Toevoegen
    storyKnown: null,       // 5-11: quests die al liepen (null = nog geen stand gezien)
    storyQueue: [],         // 5-11: gebied/vanzelf-quests waarvan het verhaal nog moet komen
    focusQuest: null,       // 5-11: { questId, until } = open Menu > Quests bij deze quest zodra hij loopt
    trade: null,            // { vendorId, offerId } tijdens handelen
    craft: null,            // { stationId, recipeId } tijdens maken
    craftSearch: "",        // filter in de compacte receptenlijst
    sure: "",               // knop die een tweede tik nodig heeft (weggooien, uitloggen)
    sureTimer: 0,
    chars: null,            // laatst geladen characters-lijst
    charsAt: 0,
    charsBusy: false,
    lastHp: null,
    lastMp: null,
    effectsBase: null,      // { list, at }: wanneer de effecten binnenkwamen (voor het aftellen)
    cdBase: null,           // { map, at }: idem voor de wachttijd per item
    effectsSig: "",
    lastXp: null,
    lastLevel: null,
    lastHitAt: 0,
    combatAt: -1e9,
    makerLevelPending: 0,
    toasts: [],
    jobsTold: new Set(),
    sig: {},
    effective: "",
    inset: { right: 0, bottom: 0, tr: 0, tb: 0 },
    layoutAt: 0,
    mapAt: 0,
    targetsAt: 0,
    attackTarget: null,
    skillReadyAt: {},       // Fase 5: wachttijd per vaardigheid (zelf gestart)
    skillSnapAt: 0,
    skillSnapRef: null,
    doTarget: null,
    doKind: "",
    farTradeSince: 0,
    bigMap: authoredMap.largeStartOpen, // grote kaart open (M of de kaartknop)
    bigAt: 0,
    bigHits: [],            // alles op de grote kaart waar je op kunt tikken
    bigView: null,          // hoe de grote kaart nu staat (midden, meters in beeld)
    bigFocus: null,         // midden van de grote kaart (wereld x, z)
    bigFollow: true,        // de grote kaart volgt jou (tot je gaat schuiven)
    talkFor: "",            // gesprek waar talkServices bij horen
    talkServices: [],       // winkel/werkplaats van de NPC waarmee je praat
    serviceTalk: null,      // NPC zonder gesprek maar met winkel en/of werkplaats
    pendingTalk: null,      // op weg naar een NPC om te praten
    talkAnchor: null,       // waar je stond toen het gesprek begon (weglopen = sluiten)
    // MMO (3-11): groep.
    healTarget: "",         // teamlid waar genezen (2) naartoe gaat ("" = de server kiest de meest gewonde)
    menu: null,             // open spelermenu { id, name, x, y } (id "group" = menu van je groep)
    partyBusy: false,
    mateHold: null,         // lang drukken op een teamlid linksboven
    holdFired: false,       // de tik na lang drukken telt niet als tik
    farAt: 0,
    // MMO stap 2 (3-11): chat.
    chatOpen: false,
    chatLines: [],          // laatste berichten (hooguit CHAT_KEEP)
    chatUnread: 0,
    chatModeSel: "near",    // waar je naartoe typt: near | party | whisper
    chatWhisper: null,      // { id, name } aan wie je fluistert
    chatReply: null,        // wie het laatst naar jou fluisterde (/r)
    chatKeyOpen: false,     // geopend met Enter (desktop): Enter = sturen en dicht
    chatBlocksOpen: false,
    chatScrollDown: false,
    chatBig: false,         // Kevin (3-11): chat = het hele paneel (om terug te lezen)
    chatAloneAt: -1e9,
    // Kevin (3-11): chat en gesprek staan onderin het paneel; hiermee wissel je tussen de twee.
    dockPick: "chat",       // chat | talk | post | swap (Fase 8 herstel 3)
    lastMode: "explore",
    bubbles: new Map(),     // ballonnen boven het hoofd: anker -> { el, until }
    // Kevin 11-11: je moet kunnen zien wat je kreeg.
    xpGain: 0,              // XP die net bij elkaar binnenkwam (staat in de balk)
    xpGainAt: 0,
    lootSeen: null,         // wat er in de tas zat: sleutel -> { itemId, qty }
    newKeys: new Set(),     // nieuw in de tas sinds je de tas niet meer open had
    bagWasOpen: false,
    bagSelect: false,       // selectiestand voor de passende tasactie: weggooien, verkopen, post of ruil
    bagSelection: new Set(),
    bagAnchor: "",         // eerste vakje van een Shift-bereik
    // Fase 8b: welke ruil je al gezien hebt (zodat het tabblad Ruilen één keer vanzelf opengaat).
    swapSeen: "",
    // Fase 8 herstel: de markt bij een NPC en je postbus.
    market: null,           // { marketId, tab: "buy" | "sell" | "mine", orderId, itemId, qty, price } tijdens de markt
    post: { open: "", compose: null }, // open bericht; compose = { to, subject, text, items: [{ itemId, quantity }], money }
    mailSeen: null          // hoeveel ongelezen post er was (voor de melding "Je hebt post")
  };
  let saveTimer = 0;
  // Verbinding met de server (zelfde lampje als in de editor): groen = verbonden, oranje = bezig, rood = niet.
  let connKind = "standby";
  const CONN_LABEL = { connected: "antwoordt snel", standby: "traag of wacht op antwoord", disconnected: "geen antwoord" };
  let connTitle = "Server: " + CONN_LABEL[connKind];
  const connectionMetric = function (label) {
    return h("span", { class: "gkConnMetric gkHealth--unknown", "data-label": label },
      [h("span", { class: "gkConnLabel", text: label }), h("span", { class: "gkConnValue", text: "—" })]);
  };
  const connPing = connectionMetric("Ping");
  const connTps = connectionMetric("TPS");
  const connMspt = connectionMetric("MSPT");
  const connCpu = connectionMetric("CPU");
  const connGpu = connectionMetric("GPU");
  // Kevin 21-12: CPU mob ook op laptop en pc, naast de GPU (de processor is vaak de zwakste schakel).
  const connMob = connectionMetric("CPU mob");
  connMob.classList.add("gkConnMetric--wide");
  let gpuMeasurable = true;
  let mobMeasurable = false;
  const connLoss = connectionMetric("Loss");
  // Kevin 2-12: de accu van je telefoon of laptop (alleen als de browser het laat zien, bijv. Chrome op Android).
  const connBattery = connectionMetric("Accu");
  // Kevin 2-12: bij volledig scherm zie je de klok van je telefoon of computer niet meer; dan staat de echte tijd hier.
  const connClock = connectionMetric("Tijd");
  connClock.classList.add("gkConnClock");
  const connMetrics = { healthPing: connPing, healthTps: connTps, healthMspt: connMspt, healthCpu: connCpu, healthGpu: connGpu, healthMob: connMob, healthPacketLoss: connLoss, healthBattery: connBattery, healthClock: connClock };
  const fullScreenNow = function () {
    try { return Boolean(document.fullscreenElement) || window.matchMedia("(display-mode: fullscreen)").matches; } catch (error) { return false; }
  };
  const showClock = function () {
    const now = new Date();
    const valueElement = connClock.querySelector(".gkConnValue");
    if (valueElement) valueElement.textContent = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    connClock.title = "De echte tijd (alleen bij volledig scherm)";
  };
  let battery = null;
  const showBattery = function () {
    if (!battery) return;
    const pct = Math.round((Number(battery.level) || 0) * 100);
    const charging = battery.charging === true;
    const valueElement = connBattery.querySelector(".gkConnValue");
    if (valueElement) valueElement.textContent = (charging ? "⚡" : "") + pct + "%";
    connBattery.className = "gkConnMetric gkHealth--" + (charging || pct > 30 ? "good" : pct > 15 ? "warn" : "bad");
    connBattery.title = "Accu: " + pct + "%" + (charging ? ", wordt opgeladen" : "");
    syncConnectionMetricVisibility();
  };
  try {
    if (typeof navigator !== "undefined" && typeof navigator.getBattery === "function") {
      navigator.getBattery().then(function (found) {
        battery = found;
        for (const name of ["levelchange", "chargingchange"]) battery.addEventListener(name, showBattery);
        showBattery();
      }).catch(function () {});
    }
  } catch (error) { battery = null; }
  // Kevin (3-11): onder de kaartknoppen, de meetwaarden onder elkaar. Geen bolletje: de kleur van de tekst zegt het al.
  const connStatus = h("div", { class: "gkConnection", title: connTitle, role: "status", "aria-label": connTitle }, [connPing, connTps, connMspt, connCpu, connGpu, connMob, connLoss, connBattery, connClock]);

  // ---- opbouw ----
  const root = h("div", { class: "gkHud", "data-panel": "rail", "data-mode": "explore", "aria-label": "Game-scherm" });
  root.innerHTML = spriteMarkup();
  const game = h("div", { class: "gkGame" });
  const vignette = h("div", { class: "gkVignette" });

  const portrait = h("button", { type: "button", class: "gkPortrait", "data-act": "tab", "data-id": "gear", title: "Uitrusting" });
  const level = h("span", { class: "gkLevel", text: "1" });
  const name = h("div", { class: "gkName gkText" });
  const hpFill = h("i");
  const hpText = h("b");
  const hp = h("div", { class: "gkHp", title: "Levens" }, [hpFill, ico("hearts"), hpText]);
  const xpFill = h("i");
  const mpFill = h("i");
  const mpText = h("b");
  const mp = h("div", { class: "gkHp gkMp", title: "Mana", hidden: true }, [mpFill, ico("water-drop"), mpText]);
  // Kevin 11-11: de XP-balk is dikker, zegt hoeveel XP je hebt en laat wat je kreeg wat langer staan.
  const xpText = h("b");
  const xpGain = h("em", { class: "gkXpGain", hidden: true });
  const xp = h("div", { class: "gkXp", title: "XP" }, [xpFill, xpText, xpGain]);
  // Healing (2-11): icoontjes van actieve effecten (eten, drankjes, gif) met hoe lang nog.
  const effectsRow = h("div", { class: "gkEffects", hidden: true });
  const bars = h("div", { class: "gkBars" }, [name, hp, mp, xp, effectsRow]);
  const questLine = h("button", { type: "button", class: "gkQuestLine gkText", "data-act": "tab", "data-id": "quests", hidden: true });
  // Kevin 8-11: één kleine melding als je in de buurt van een wereld-event bent, met de tijd (klik = gebied op de kaart).
  const eventLine = h("div", { class: "gkEventLine gkText", hidden: true, role: "button" });
  // MMO (3-11): teamleden onder je eigen balken (tik = doel voor genezen, lang drukken of rechtsklik = menu).
  const partyBox = h("div", { class: "gkParty", hidden: true });
  const unit = h("div", { class: "gkUnit" }, [portrait, bars]);

  const mapCanvas = h("canvas", { width: "120", height: "120" });
  const mapNorth = h("div", { class: "gkMapNorth" }, [h("b", { text: "N" })]);
  const mapZoom = h("button", { type: "button", class: "gkMapZoom", "data-act": "map", title: "Minimap uitzoomen", "aria-label": "Minimap uitzoomen", text: "−" });
  // Werkbank Fase 10: zon of maan op de minimap (title zegt hoe lang nog).
  const mapSky = h("div", { class: "gkMapSky", hidden: true, "aria-live": "polite" });
  const mapButton = h("div", { class: "gkMap", "data-act": "minimap-walk", role: "button", title: "Klik om hierheen te lopen" }, [mapCanvas, mapNorth, mapZoom, mapSky]);
  const mapLabel = h("div", { class: "gkMapLabel gkText" });
  const fullIcon = h("span", { style: "display:contents" }, [ico("expand")]);
  const fullBtn = h("button", { type: "button", class: "gkMini", "data-act": "fullscreen", title: "Volledig scherm" }, [fullIcon]);
  const mapTools = h("div", { class: "gkMapTools" }, [
    h("button", { type: "button", class: "gkMini", "data-act": "mapcycle", title: "Grote kaart (M)" }, [ico("treasure-map"), h("span", { class: "gkKey", text: "M" })]),
    document.fullscreenEnabled ? fullBtn : null, connStatus]);
  const mapWrap = h("div", { class: "gkMapWrap" }, [mapButton, mapLabel, mapTools]);
  const minimap = createHudMinimap(mapCanvas, function (world) { return api.textureUrl ? api.textureUrl(world?.ground?.textureAssetId) : null; },
    function () { ui.mapAt = 0; if (ui.bigMap) requestBigDraw(); });

  const targetName = h("strong");
  const targetFill = h("i");
  const targetText = h("b");
  const targetFrame = h("div", { class: "gkTarget gkText", hidden: true }, [targetName, h("div", { class: "gkHp" }, [targetFill, targetText])]);
  const playerStatus = h("div", { class: "gkPlayerStatus" }, [unit, targetFrame, partyBox]);
  const toasts = h("div", { class: "gkToasts", "aria-live": "polite" });

  const attackLabel = h("span", { class: "gkActLabel" });
  // Fase 5: vak 1 = de auto-aanval van je klasse (slaat vanzelf door zolang je een doel hebt).
  const attackIcon = h("span", { style: "display:contents" }, [ico("crossed-swords")]);
  // Kevin 10-11: ook knop 1 laat zijn wachttijd zien.
  const attackCd = h("em", { class: "gkActCd", hidden: true });
  const attackBtn = h("button", { type: "button", class: "gkAct gkAct--attack", "data-act": "attack", title: "Aanvallen (1)" }, [attackIcon, attackLabel, attackCd, h("span", { class: "gkKey", text: "1" })]);
  const doLabel = h("span", { class: "gkActLabel" });
  const doIcon = h("span", { style: "display:contents" }, [ico("hand")]);
  const doBtn = h("button", { type: "button", class: "gkAct gkAct--do", "data-act": "do", title: "Doen: praten, oppakken of verzamelen (E)" }, [doIcon, doLabel, h("span", { class: "gkKey", text: "E" })]);
  // Kevin 11-11: hoeveel nieuwe dingen er in je tas liggen (verdwijnt als je de tas weer dicht doet).
  const bagActNew = h("span", { class: "gkNewBadge", hidden: true });
  const bagAct = h("button", { type: "button", class: "gkAct gkAct--bag", "data-act": "bag", title: "Tas (B)" }, [ico("knapsack"), bagActNew]);
  // Fase 5: vak 2 en 3 = vaardigheden die je zelf indeelt (slepen uit het 📖 boek of daar op 2/3 tikken).
  // Een genees-vaardigheid kiest zelf jou of de meest gewonde speler in de buurt (of het teamlid dat je linksboven aantikte).
  function slotButton(slot) {
    const label = h("span", { class: "gkActLabel" });
    const cd = h("em", { class: "gkActCd", hidden: true });
    const icon = h("span", { style: "display:contents" }, [ico("spell-book")]);
    const btn = h("button", { type: "button", class: "gkAct gkAct--skill gkEmpty", "data-act": "skill", "data-id": String(slot), title: "Vak " + slot, hidden: true },
      [icon, label, cd, h("span", { class: "gkKey", text: String(slot) })]);
    btn.addEventListener("dragover", function (event) {
      if (!Array.from(event.dataTransfer?.types || []).includes(SKILL_MIME)) return;
      event.preventDefault();
      btn.classList.add("gkDrop");
    });
    btn.addEventListener("dragleave", function () { btn.classList.remove("gkDrop"); });
    btn.addEventListener("drop", function (event) {
      btn.classList.remove("gkDrop");
      const abilityId = event.dataTransfer?.getData(SKILL_MIME) || "";
      if (!abilityId) return;
      event.preventDefault();
      putSkill(slot, abilityId);
    });
    return { slot, btn, label, cd, icon, sig: "" };
  }
  const slotUi = { 2: slotButton(2), 3: slotButton(3) };
  // U3b (Kevin 1-12): telefoon: schild-knop vasthouden = blokken, rol-knop = rollen (pc: Q en Spatie).
  const blockBtn = h("button", { type: "button", class: "gkAct gkAct--block", "data-act": "block", title: "Blokken: vasthouden (Q)" }, [ico("round-shield"), h("span", { class: "gkKey", text: "Q" })]);
  const rollCd = h("em", { class: "gkActCd", hidden: true });
  const rollBtn = h("button", { type: "button", class: "gkAct gkAct--roll", "data-act": "roll", title: "Rollen (Spatie)" }, [ico("leather-boot"), rollCd, h("span", { class: "gkKey", text: "␣" })]);
  const actions = h("div", { class: "gkActions" }, [bagAct, rollBtn, blockBtn, doBtn, slotUi[3].btn, slotUi[2].btn, attackBtn]);
  // Kevin 7-11: ongelezen chat als getal op de tas (het losse chat-icoontje linksonder is weg).
  const bagUnread = h("span", { class: "gkChatUnread", hidden: true });
  const bagBtn = h("button", { type: "button", class: "gkBagBtn", title: "Tas (B)" }, [h("i", { "data-act": "bag" }, [ico("knapsack"), bagUnread]), h("em", { "data-act": "grow", text: "‹", title: "Iconen tonen" })]);

  const talk = h("div", { class: "gkTalk", hidden: true, role: "dialog" });
  const death = h("div", { class: "gkDeath", hidden: true });
  const debugSlot = h("div", { class: "gkDebugSlot" });
  // Namen boven NPC's, vijanden en items: scherpe 2D-tekst die met het doel meebeweegt (geen 3D-bordjes meer).
  const labels = h("div", { class: "gkLabels", "aria-hidden": "true" });
  const labelPool = new Map();
  // Healing (2-11): zwevende getallen (rood schade, groen genezen, blauw mana) die met speler of vijand meebewegen.
  const fxLayer = h("div", { class: "gkFxLayer", "aria-hidden": "true" });
  const floats = [];
  // MMO (3-11): uitnodiging voor een groep (Meedoen / Nee) en het spelermenu (naast je vinger of muis).
  const inviteCard = h("div", { class: "gkInvite", hidden: true, role: "dialog", "aria-live": "polite" });
  // Portals (8-11): "Reizen naar ...?" na een tik op een portal op de minimap of de grote kaart.
  const portalCard = h("div", { class: "gkInvite gkPortalAsk", hidden: true, role: "dialog", "aria-live": "polite" });
  // Fase 8 herstel 2 (Kevin 12-11): buitvenster (na vijand/grondstof) en "Hier ligt ..." bij een pickup.
  const lootCard = h("div", { class: "gkInvite gkLootCard", hidden: true, role: "dialog", "aria-live": "polite" });
  playerStatus.append(lootCard);
  const menuShade = h("div", { class: "gkMenuShade", hidden: true });
  const menuCard = h("div", { class: "gkMenu", hidden: true, role: "menu" });
  // MMO stap 2 (3-11): chat linksonder (boven het verbindingslampje) en ballonnen boven het hoofd van wie praat.
  const bubbleLayer = h("div", { class: "gkBubbles", "aria-hidden": "true" });
  const chatFeed = h("div", { class: "gkChatFeed", hidden: true });
  // Kevin 7-11: één stapel linksonder: questknop, ▴ Alles (uitklappen en alles terugzien), de laatste questmeldingen
  // en chat van je groep of fluisteren, en onderaan de korte meldingen (die stonden rechtsboven onder de kaart).
  const stackMore = h("button", { type: "button", class: "gkStackMore", "data-act": "stack-more", hidden: true });
  const feedStack = h("div", { class: "gkFeedStack" }, [questLine, eventLine, stackMore, chatFeed, toasts]);
  const lowLeft = h("div", { class: "gkLowLeft" }, [debugSlot]);
  const chatTabs = h("div", { class: "gkChatTabs", role: "tablist" });
  const chatLog = h("div", { class: "gkChatLog", role: "log" });
  const chatQuick = h("div", { class: "gkChatQuick" });
  const chatTo = h("button", { type: "button", class: "gkChatTo", "data-act": "chat-to" });
  const chatInput = h("input", { type: "text", class: "gkChatText", enterkeyhint: "send", autocomplete: "off", spellcheck: "true", maxlength: "160", "aria-label": "Chatbericht" });
  const chatSend = h("button", { type: "button", class: "gkChatSend", "data-act": "chat-send", title: "Versturen (Enter)" }, [ico("paper-plane")]);
  const chatBox = h("div", { class: "gkChatBox", hidden: true, role: "dialog", "aria-label": "Chat" }, [chatTabs, chatLog, chatQuick, h("div", { class: "gkChatRow" }, [chatTo, chatInput, chatSend])]);
  // Kevin (3-11): onderin de menubalk Chat en Gesprek (wisselen); ze openen onderin het paneel.
  const railUnread = h("em", { class: "gkChatUnread", hidden: true });
  const railChat = h("button", { type: "button", class: "gkTab gkTabDock", "data-act": "dock", "data-id": "chat", title: "Chat (Enter)" }, [ico("chat-bubble"), railUnread]);
  const railTalk = h("button", { type: "button", class: "gkTab gkTabDock", "data-act": "dock", "data-id": "talk", title: "Gesprek" }, [ico("talk")]);
  // Fase 8 herstel 3 (Kevin 13-11): Post en Ruilen ook onderin; ze openen onderin het paneel, met je tas erboven (slepen).
  const railPostDot = h("span", { class: "gkDot", hidden: true });
  const railPost = h("button", { type: "button", class: "gkTab gkTabDock", "data-act": "dock", "data-id": "post", title: "Post" }, [ico("envelope"), railPostDot]);
  const railSwapDot = h("span", { class: "gkDot", hidden: true });
  const railSwap = h("button", { type: "button", class: "gkTab gkTabDock", "data-act": "dock", "data-id": "swap", title: "Ruilen" }, [ico("swap-bag"), railSwapDot]);
  game.append(labels, bubbleLayer, fxLayer, playerStatus, mapWrap, bagBtn, actions, death, lowLeft, feedStack, inviteCard, menuShade, menuCard);

  // Grote kaart: noorden boven, begint ingezoomd op jou. Slepen = schuiven, scrollen/knijpen/+− = zoomen.
  // Tik op een portal = reizen, op iets anders = naam, op een lege plek = je pin. Rechts: legenda met vinkjes en schuiven.
  const bigCanvas = h("canvas", { width: "600", height: "600" });
  const bigTitle = h("strong");
  const bigLegend = h("div", { class: "gkLegend" });
  const bigTip = h("div", { class: "gkBigTip", hidden: true });
  const bigCenter = h("button", { type: "button", class: "gkMini", "data-act": "bigcenter", title: "Naar mij" }, [ico("compass")]);
  const bigTools = h("div", { class: "gkBigTools" }, [
    h("button", { type: "button", class: "gkMini", "data-act": "bigzoom", "data-id": "in", title: "Inzoomen (+)" }, [h("b", { text: "+" })]),
    h("button", { type: "button", class: "gkMini", "data-act": "bigzoom", "data-id": "out", title: "Uitzoomen (−)" }, [h("b", { text: "−" })]),
    bigCenter]);
  const bigMap = h("div", { class: "gkBigMap", hidden: true }, [h("div", { class: "gkBigCard" }, [
    h("div", { class: "gkSheetHead" }, [h("h2", null, [ico("treasure-map"), bigTitle]),
      h("button", { type: "button", class: "gkClose", "data-act": "bigmap-close", title: "Sluiten (Esc)" }, [ico("cancel")])]),
    h("div", { class: "gkBigBody" }, [h("div", { class: "gkBigCanvas" }, [bigCanvas, bigTools, bigTip]), bigLegend])])]);

  const rail = h("nav", { class: "gkRail", "aria-label": "Paneel" });
  const sheet = h("section", { class: "gkSheet" });
  // Fase 5: een vaardigheid uit het boek oppakken (slepen naar vak 2 of 3); de vakken lichten dan op.
  sheet.addEventListener("dragstart", function (event) {
    const card = event.target?.closest?.("[data-drag-skill]");
    if (!card || !event.dataTransfer) return;
    event.dataTransfer.setData(SKILL_MIME, card.dataset.dragSkill);
    event.dataTransfer.effectAllowed = "move";
    root.classList.add("gkDragSkill");
  });
  sheet.addEventListener("dragend", function () { root.classList.remove("gkDragSkill"); });
  // Paneel gesplitst: boven het tabblad (tas, quests…), onder de chat of het gesprek met een NPC.
  const pane = h("section", { class: "gkPane", hidden: true, "aria-live": "polite" });
  const dock = h("div", { class: "gkDock" }, [talk, chatBox, pane]);
  // Aan de vrije rand van het paneel: links in liggende stand, boven in staande stand.
  const panelResize = h("div", { class: "gkPanelResize", role: "separator", "aria-label": "Paneelgrootte", title: "Sleep om het paneel groter of kleiner te maken (dubbel tikken = standaard)" }, [h("i")]);
  // Kevin (3-11): schuifje tussen boven en onder (standaard 50/50, wordt onthouden; dubbel tikken = weer 50/50).
  const splitBar = h("div", { class: "gkSplitBar", role: "separator", "aria-orientation": "horizontal", title: "Sleep om de verdeling te veranderen (dubbel tikken = half om half)" }, [h("i")]);
  const panelBody = h("div", { class: "gkPanelBody" }, [sheet, splitBar, dock]);
  const panel = h("aside", { class: "gkPanel" }, [panelResize, rail, panelBody]);
  root.append(vignette, game, panel, bigMap, portalCard);
  applyMapAppearance();
  (api.mount || document.body).append(root);
  document.documentElement.classList.add("gkHudActive");

  function applyMapAppearance() {
    root.dataset.mapshape = store.map.shape;
    root.style.setProperty("--gk-map-border", store.map.borderColor);
    root.style.setProperty("--gk-map-border-width", store.map.borderWidthPx + "px");
    root.style.setProperty("--gk-map-background", store.map.backgroundColor);
  }

  function fitMinimap() {
    const width = game.clientWidth;
    const height = game.clientHeight;
    if (!width || !height) return;
    const compact = width < 600;
    const key = [width, height, store.map.miniSizePx, store.map.miniViewportPercent, store.size, store.minimap, interfaceScale()].join("|");
    if (ui.sig.mapLayout === key) return;
    ui.sig.mapLayout = key;
    root.dataset.mapcompact = compact ? "1" : "0";
    const desired = Math.min(width, height) * store.map.miniViewportPercent / 100;
    // De pixelmaat is een harde bovengrens. Laat ook bij een hoog percentage
    // ruimte over voor portret/balken en de kaartknoppen naast de kaart.
    const toolsWidth = compact ? 0 : (mapTools.getBoundingClientRect().width / interfaceScale()) + 8;
    const room = Math.max(64, width - 30 - toolsWidth - 156);
    const size = Math.floor(Math.min(store.map.miniSizePx, room, Math.max(64, desired)));
    root.style.setProperty("--gk-map", size + "px");
    const rightWidth = store.minimap ? Math.max(size, compact ? (mapTools.getBoundingClientRect().width / interfaceScale()) : 0) + toolsWidth
      : Math.max(size, (mapTools.getBoundingClientRect().width / interfaceScale())) + toolsWidth;
    root.style.setProperty("--gk-map-reserve", rightWidth + "px");
    ui.mapAt = 0;
  }

  function markMapOverride(key) {
    store.mapOverrides = Object.assign({}, store.mapOverrides || {}, { [key]: true });
  }

  // De HUD kan al nodig zijn voor de characterkeuze, dus een wereld kan later
  // binnenkomen. Pas de publicatie dan alsnog toe zonder persoonlijke keuzes die
  // de speler daarna bewust in de game maakt te verliezen.
  function setMapPresentation(raw) {
    if (!raw || typeof raw !== "object") return;
    authoredMap = mapPresentation(raw);
    store.map = mapStore(store.map, authoredMap, store.mapOverrides || {});
    if (store.mapOverrides?.minimap !== true) store.minimap = authoredMap.minimapVisible;
    if (store.mapOverrides?.zoom !== true) store.zoom = authoredMap.defaultZoomIndex;
    applyMapAppearance();
    ui.mapAt = 0;
    ui.bigAt = 0;
    ui.sig.legend = "";
    render();
    if (ui.bigMap) requestBigDraw();
  }

  // ---- opslaan ----
  function save() {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(function () {
      try { window.localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch {}
    }, 250);
  }
  window.addEventListener("pagehide", function () {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch {}
  });

  // ---- data ----
  function data() { return api.data() || {}; }
  function healthSettingOn(id) {
    if (typeof store[id] === "boolean") return store[id];
    const key = { healthPing: "ping", healthTps: "tps", healthMspt: "mspt", healthCpu: "cpu", healthGpu: "gpu", healthMob: "mob", healthPacketLoss: "packetLoss", healthBattery: "battery", healthClock: "clock" }[id];
    return key ? data().healthDefaults?.[key] !== false : true;
  }
  function syncConnectionMetricVisibility() {
    for (const [id, element] of Object.entries(connMetrics)) {
      element.hidden = !healthSettingOn(id) || (id === "healthBattery" && !battery) || (id === "healthClock" && !fullScreenNow())
        || (id === "healthGpu" && !gpuMeasurable && mobMeasurable) || (id === "healthMob" && !mobMeasurable);
    }
    if (!connClock.hidden) showClock();
    // Alle zes uit in Instellingen: dan ook geen leeg vakje.
    connStatus.hidden = !Object.values(connMetrics).some(function (element) { return !element.hidden; });
  }
  function has(module) {
    const modules = data().modules;
    return !modules || modules.has(module);
  }
  function catalogItem(itemId) {
    const items = data().s03?.catalog?.items || [];
    return items.find(function (item) { return item.itemId === itemId; }) || null;
  }
  function currencies() {
    const d = data();
    const amounts = new Map((d.s03?.currencies || []).map(function (row) { return [row.currencyId, num(row.amountMinor)]; }));
    return (d.s03?.catalog?.currencies || []).filter(function (c) { return c.showInPrimaryWallet !== false; })
      .map(function (c) { return Object.assign({}, c, { amount: amounts.get(c.currencyId) || 0 }); });
  }
  function currencyName(currencyId) {
    const found = (data().s03?.catalog?.currencies || []).find(function (c) { return c.currencyId === currencyId; });
    return found?.displayName || currencyId || "";
  }
  function visibleTabs() {
    return TABS.filter(function (tab) {
      return !tab.nested && (!tab.module || has(tab.module));
    });
  }
  function healthOf(s03) {
    const health = s03?.stats?.health || {};
    return { cur: num(health.current), max: num(health.max), pct: num(health.max) > 0 ? Math.max(0, Math.min(1, num(health.current) / num(health.max))) : 0 };
  }
  function manaOf(s03) {
    const mana = s03?.stats?.mana || {};
    return { cur: num(mana.current), max: num(mana.max), pct: num(mana.max) > 0 ? Math.max(0, Math.min(1, num(mana.current) / num(mana.max))) : 0 };
  }
  // ---- Kevin 8-11: wereld-events ----
  const EVENT_NEAR_M = 80;
  function worldEvents() {
    const s04 = data().s04;
    return Array.isArray(s04?.worldEvents) ? s04.worldEvents : [];
  }
  // Tijd volgens de server (de stand zegt hoe laat het daar was).
  function serverNow() {
    const s04 = data().s04;
    if (s04 && s04 !== ui.eventSnap) { ui.eventSnap = s04; ui.eventOffset = Number.isFinite(Number(s04.serverNow)) ? Number(s04.serverNow) - Date.now() : 0; }
    return Date.now() + (ui.eventOffset || 0);
  }
  // Zelfde rekensom als de server (quest-graph worldEventWindow): elke [every] minuten op de klok, [lasts] minuten lang.
  function eventState(ev, nowMs) {
    const every = Math.max(1, num(ev.every, 30)) * 60000;
    const startsAt = Math.floor(nowMs / every) * every;
    const endsAt = startsAt + Math.min(Math.max(1, num(ev.lasts, 10)) * 60000, every - 1000);
    const active = nowMs < endsAt;
    const nextAt = active ? startsAt : startsAt + every;
    return { active, startsAt, endsAt, nextAt, key: String(nextAt) };
  }
  function eventJoined(ev) {
    if (!ev?.questId) return false;
    if (Boolean(ev.joined) && (ev.status === "active" || ev.status === "ready_to_turn_in")) return true;
    // De actieve questlijst is leidend. Die kan al bijgewerkt zijn terwijl het losse
    // worldEvents-item nog één snapshot achterloopt, wat anders een dubbele melding geeft.
    const active = data().s04?.quests?.active;
    return Array.isArray(active) && active.some(function (quest) {
      return quest?.questId === ev.questId && (quest.status === "active" || quest.status === "ready_to_turn_in");
    });
  }
  function eventNear(ev) {
    const position = api.live().position;
    const center = ev.area?.center;
    if (!position || !center) return false;
    return Math.hypot(num(position.x) - num(center.x), num(position.z) - num(center.z)) - num(ev.area.radius) <= EVENT_NEAR_M;
  }
  function focusedEvent() {
    if (!ui.eventFocus) return null;
    const ev = worldEvents().find(function (entry) { return entry.questId === ui.eventFocus; });
    return ev && !eventJoined(ev) ? ev : null;
  }
  function clockAt(ms) {
    const at = new Date(ms - (ui.eventOffset || 0));
    return String(at.getHours()).padStart(2, "0") + ":" + String(at.getMinutes()).padStart(2, "0");
  }
  // Linksonder: het event in de buurt (of het aangeklikte), met hoe lang nog of wanneer het begint. Doe je mee, dan staat het in de questregel.
  function renderEventLine() {
    const nowMs = serverNow();
    // Meegedaan terwijl hij aangeklikt was: nu is het gewoon je quest (volgen).
    const focus = worldEvents().find(function (entry) { return entry.questId === ui.eventFocus; });
    if (focus && eventJoined(focus)) { ui.eventFocus = ""; api.run04("node04:track", null, { questId: focus.questId }); }
    const pick = worldEvents().filter(function (ev) { return !eventJoined(ev); }).map(function (ev) { return { ev, st: eventState(ev, nowMs) }; })
      .filter(function (entry) { return (entry.ev.questId === ui.eventFocus || eventNear(entry.ev)) && ui.eventGone[entry.ev.questId] !== entry.st.key; })
      .sort(function (a, b) { return (b.ev.questId === ui.eventFocus) - (a.ev.questId === ui.eventFocus); })[0] || null;
    // Begint of eindigt het aangeklikte event? Dan ook de questregel en de kaart bijwerken.
    const focusKey = focusedEvent() ? JSON.stringify(eventState(focusedEvent(), nowMs)) : "";
    if (focusKey !== ui.eventKey) { ui.eventKey = focusKey; ui.sig.unit = null; renderUnit(); ui.mapAt = 0; if (ui.bigMap) requestBigDraw(); }
    const text = pick ? (pick.st.active ? "bezig, nog " + clockText(pick.st.endsAt - nowMs) : "om " + clockAt(pick.st.nextAt) + " (over " + clockText(pick.st.nextAt - nowMs) + ")") : "";
    const signature = pick ? pick.ev.questId + "|" + text + "|" + (ui.eventFocus === pick.ev.questId) : "";
    if (ui.sig.event === signature) return;
    ui.sig.event = signature;
    const wasHidden = eventLine.hidden;
    eventLine.hidden = !pick;
    if (wasHidden !== eventLine.hidden) placeChat();
    if (!pick) return;
    eventLine.classList.toggle("gkEventActive", pick.st.active);
    eventLine.classList.toggle("gkEventFocus", ui.eventFocus === pick.ev.questId);
    eventLine.dataset.act = "event-focus";
    eventLine.dataset.id = pick.ev.questId;
    eventLine.title = pick.st.active ? "Wereld-event: klik voor het gebied op de kaart; loop erin om mee te doen" : "Wereld-event: klik voor het gebied op de kaart";
    eventLine.replaceChildren(h("span", { class: "gkGlobe", text: "🌍" }), h("span", { class: "gkEventName", text: pick.ev.displayName }), h("em", { text: text }),
      h("button", { type: "button", class: "gkFeedClose", "data-act": "event-close", "data-id": pick.ev.questId, title: "Weg (tot de volgende keer)", "aria-label": "Melding weg", text: "✕" }));
  }

  function trackedQuest() {
    const s04 = data().s04;
    const quest = s04?.trackedQuest || null;
    return quest && (quest.status === "active" || quest.status === "ready_to_turn_in") ? quest : null;
  }

  function assetImg(assetId, thumb) {
    const url = api.assetUrl(assetId, thumb);
    return url ? h("img", { src: url, alt: "", loading: "lazy", draggable: "false" }) : null;
  }
  // Kevin 2-12: het plaatje van het model in de kleur van het item (🎨 Kleuren); een eigen icoon blijft zoals het is.
  function modelImg(def) {
    const img = assetImg(def?.modelAssetId, true);
    if (img && def?.tint) tintImage(img, img.getAttribute("src"), def.tint);
    return img;
  }
  function itemVisual(itemId, slotId) {
    const def = catalogItem(itemId);
    const img = assetImg(def?.iconAssetId, false) || modelImg(def);
    if (img) return img;
    const slot = slotKey(def?.equipSlot || slotId);
    return ico(SLOT_ICON[slot] || nameIcon(def?.displayName) || CATEGORY_ICON[def?.category] || "cardboard-box");
  }
  function currencyVisual(currencyId) {
    const found = (data().s03?.catalog?.currencies || []).find(function (c) { return c.currencyId === currencyId; });
    // Kevin 12-11: een valutaplaatje krijgt altijd een vaste maat (gkCurImg), ook waar geen vakje omheen zit (markt, post).
    const img = assetImg(found?.iconAssetId, false);
    if (img) img.classList.add("gkCurImg");
    return img || ico("two-coins");
  }
  function coin(amount, currencyId) {
    return h("span", { class: "gkCoin" }, [currencyVisual(currencyId), h("b", { text: fmt(amount) })]);
  }

  // ---- layout: stand, oriëntatie en het spelbeeld dat meeschuift ----
  function orient() {
    const ratio = window.innerWidth / Math.max(1, window.innerHeight);
    return ratio >= 1.25 ? "land" : ratio <= 0.8 ? "port" : "square";
  }
  function mode() {
    const d = data();
    if (d.defeated) return "dead";
    if (d.dialogue || ui.serviceTalk || ui.trade || ui.craft || ui.market || ui.story) return "talk";
    return "explore";
  }
  function combat(now = performance.now()) {
    return now - ui.combatAt < COMBAT_MS;
  }
  // Wat er onderin het paneel staat: "chat", "talk" (gesprek met een NPC) of niets.
  // Een nieuw gesprek komt meteen in beeld; met de knoppen onderin de menubalk wissel je.
  function dockView(currentMode) {
    if (ui.dockPick === "post") return "post";
    if (ui.dockPick === "swap" && openTrade()) return "swap";
    const talkOn = currentMode === "talk";
    if (talkOn && ui.dockPick === "talk") return "talk";
    if (ui.chatOpen) return "chat";
    return talkOn ? "talk" : "";
  }
  // Paneel: closed | rail (alleen iconen) | open (tabblad, eventueel met chat/gesprek eronder) | dock (iconen + chat/gesprek).
  function effectivePanel(currentMode, currentOrient, dockNow) {
    // Handelen en maken blijven in Gesprek, maar wel in de bestaande splitsing:
    // het normale tabblad boven en het gesprek onder.
    if ((ui.trade || ui.craft || ui.market) && dockNow === "talk") return "open";
    // Post en Ruilen: boven je tas (om te slepen), onder de post of de ruil.
    if (dockNow === "post" || dockNow === "swap") return "open";
    let panelState = store.panel || (currentOrient === "port" ? "closed" : "rail");
    if (panelState === "open" && store.combatFold && currentOrient !== "land" && combat()) panelState = "rail";
    if (dockNow && panelState !== "open") panelState = "dock";
    return panelState;
  }
  function chatShown() {
    return ui.chatOpen && root.dataset.dock === "chat";
  }
  function applyLayout() {
    const o = orient();
    const m = mode();
    if (m === "talk" && ui.lastMode !== "talk") ui.dockPick = "talk";
    ui.lastMode = m;
    const dk = dockView(m);
    const big = dk === "chat" && ui.chatBig;
    const p = effectivePanel(m, o, dk);
    const service = ui.trade ? "trade" : ui.craft ? "craft" : ui.market ? "market" : "";
    const key = o + "|" + m + "|" + p + "|" + store.size + "|" + (store.minimap ? 1 : 0) + "|" + dk + "|" + (big ? 1 : 0) + "|" + service;
    if (key === ui.effective) return false;
    ui.effective = key;
    root.dataset.orient = o;
    root.dataset.mode = m;
    root.dataset.panel = p;
    root.dataset.dock = dk;
    root.dataset.dockbig = big ? "1" : "0";
    root.dataset.service = service;
    root.dataset.size = store.size;
    root.dataset.minimap = store.minimap ? "on" : "off";
    applyPanelSize();
    fitMinimap();
    ui.sig.rail = "";
    ui.sig.sheet = "";
    return true;
  }
  function measureInset() {
    if (root.dataset.panel === "closed") return { right: 0, bottom: 0 };
    const rect = panel.getBoundingClientRect();
    if (!rect.width || !rect.height) return { right: 0, bottom: 0 };
    if (root.dataset.orient === "port") return { right: 0, bottom: Math.max(0, window.innerHeight - rect.top) };
    return { right: Math.max(0, window.innerWidth - rect.left), bottom: 0 };
  }

  // ---- rendering ----
  function render() {
    watchQuestStarts();
    watchQuestCompletions();
    watchTrade();
    watchMail();
    applyLayout();
    renderUnit();
    renderParty();
    renderInvite();
    renderLoot();
    renderChat();
    if (ui.menu) renderMenu();
    renderEffects();
    renderSlots();
    renderToasts();
    renderTalk();
    renderPane();
    renderDeath();
    renderRail();
    renderSheet();
    syncSettings();
    fitMinimap();
    placeChat();
    watchWindows();
  }

  function renderUnit() {
    const d = data();
    const s03 = d.s03;
    const health = healthOf(s03);
    const mana = manaOf(s03);
    const progression = s03?.progression || {};
    const quest = has("quest_tracker_hud") ? trackedQuest() : null;
    const step = quest?.activeStep || null;
    // Kevin 8-11: een aangeklikt wereld-event (nog niet meegedaan) staat in de questregel.
    const focusEvent = has("quest_tracker_hud") ? focusedEvent() : null;
    const focusState = focusEvent ? eventState(focusEvent, serverNow()) : null;
    // De questregel boven de chatfeed toont het eerste doel dat nog open staat.
    const objective = (step?.objectives || []).find(function (entry) { return !entry.complete && entry.needed !== false; }) || (step?.objectives || [])[0] || null;
    const questText = quest ? (step?.instruction || step?.displayName || quest.displayName) : "";
    const portraitUrl = (typeof api.playerPortrait === "function" && api.playerPortrait()) || api.assetUrl(d.player?.modelAssetId, true);
    const signature = JSON.stringify([d.player?.displayName, d.player?.className, portraitUrl, progression.level, progression.progressPercent, progression.xp, progression.currentLevelXp, progression.nextLevelXp, progression.maxLevel,
      health.cur, health.max, mana.cur, mana.max, questText, objective?.currentValue, objective?.requiredValue, step?.complete, has("hud_bar"), has("xp_hud"),
      step?.timer ? [step.timer.stopped, step.timer.paused, Math.round(clockDeadline(step.timer) / 1000)] : null, quest?.startMode, focusEvent?.questId, focusState?.key, focusState?.active]);
    // Klap of genezing: zwevend getal bij de levensbalk (alleen bij echte verandering, niet bij de eerste keer).
    if (s03 && ui.lastHp !== null && health.max > 0 && health.cur !== ui.lastHp) {
      const delta = Math.round(health.cur - ui.lastHp);
      if (delta < 0 && !d.defeated && ui.makerLevelPending <= 0) {
        ui.combatAt = performance.now();
        if (performance.now() - ui.lastHitAt > 1200) hitFeedback(-delta);
      } else if (delta > 0 && health.cur < health.max + 1) {
        // Healing (2-11): genezen als klein groen getal boven je hoofd (of bij de balk als zwevende getallen uit staan).
        if (floatsOn()) worldFloat("self", "+" + delta, "heal");
        else floatText(hp, "+" + delta, "good");
      }
    }
    if (s03) ui.lastHp = health.cur;
    // Healing (2-11): mana erbij of eraf als klein blauw getal boven je hoofd.
    if (s03 && ui.lastMp !== null && mana.max > 0 && mana.cur !== ui.lastMp && !d.defeated) {
      const deltaMp = Math.round(mana.cur - ui.lastMp);
      if (deltaMp !== 0) worldFloat("self", (deltaMp > 0 ? "+" : "") + deltaMp, "mana");
    }
    if (s03) ui.lastMp = mana.cur;
    if (s03 && ui.lastXp !== null && num(progression.xp) > ui.lastXp) showXpGain(Math.round(num(progression.xp) - ui.lastXp));
    // Kevin 11-11: nieuwe spullen in de tas: een melding, een teller op de tas en een "nieuw"-stempel op het vakje.
    if (s03) trackLoot(d);
    if (s03 && ui.lastLevel !== null && num(progression.level, 1) > ui.lastLevel) levelUp(num(progression.level, 1), ui.lastLevel);
    else if (s03 && ui.lastLevel !== null && num(progression.level, 1) < ui.lastLevel) {
      // De maker kan terugzetten en hetzelfde level daarna opnieuw testen.
      for (const celebratedLevel of ui.levelCelebratedAt.keys()) {
        if (celebratedLevel > num(progression.level, 1)) ui.levelCelebratedAt.delete(celebratedLevel);
      }
    }
    if (s03) { ui.lastXp = num(progression.xp); ui.lastLevel = num(progression.level, 1); }
    root.dataset.low = !d.defeated && health.max > 0 && health.pct < 0.3 ? "1" : "0";
    if (ui.sig.unit === signature) return;
    ui.sig.unit = signature;
    portrait.replaceChildren(portraitUrl ? h("img", { src: portraitUrl, alt: "" }) : ico("pointy-hat"), level);
    level.textContent = String(progression.level || 1);
    level.hidden = !has("xp_hud");
    name.replaceChildren(document.createTextNode(d.player?.displayName || "Speler"), d.player?.className ? h("small", { text: d.player.className }) : "");
    hp.hidden = !has("hud_bar") || health.max <= 0;
    hpFill.style.width = Math.round(health.pct * 100) + "%";
    hpText.textContent = fmt(health.cur) + " / " + fmt(health.max);
    mp.hidden = !has("hud_bar") || mana.max <= 0;
    mpFill.style.width = Math.round(mana.pct * 100) + "%";
    mpText.textContent = fmt(mana.cur) + " / " + fmt(mana.max);
    xp.hidden = !has("xp_hud");
    xpFill.style.width = Math.round(num(progression.progressPercent) * 100) + "%";
    // Kevin 11-11: de getallen van dít level ("30 / 100 XP"), niet het totaal over alle levels.
    const inLevel = Math.max(0, Math.round(num(progression.xp) - num(progression.currentLevelXp)));
    const needLevel = Math.max(0, Math.round(num(progression.nextLevelXp) - num(progression.currentLevelXp)));
    const topLevel = num(progression.level, 1) >= num(progression.maxLevel, 1) || needLevel <= 0;
    xpText.textContent = topLevel ? "Hoogste level" : fmt(inLevel) + " / " + fmt(needLevel) + " XP";
    xp.title = topLevel ? "Hoogste level (totaal " + fmt(progression.xp) + " XP)"
      : "Nog " + fmt(needLevel - inLevel) + " XP tot level " + (num(progression.level, 1) + 1) + " (totaal " + fmt(progression.xp) + " XP)";
    questLine.hidden = !quest && !focusEvent;
    if (focusEvent) {
      // Het event zelf: waar het is en hoe lang nog (of wanneer het begint). De klok loopt via data-deadline.
      questLine.classList.remove("gkDone");
      const deadline = (focusState.active ? focusState.endsAt : focusState.nextAt) - (ui.eventOffset || 0);
      questLine.replaceChildren(h("span", { class: "gkGlobe", text: "🌍" }),
        h("span", { text: focusEvent.displayName + " · " + (focusState.active ? "loop naar " + (focusEvent.area?.name || "het gebied") : "begint straks") }),
        h("em", { text: focusState.active ? "nog" : "over" }), h("b", { class: "gkQuestClock", "data-deadline": String(deadline), text: "⏱️ " + clockText(deadline - Date.now()) }));
      questLine.title = focusEvent.displayName + " (wereld-event)";
    } else if (quest) {
      const progress = objective && num(objective.requiredValue) > 1 ? fmt(objective.currentValue) + "/" + fmt(objective.requiredValue) : "";
      questLine.classList.toggle("gkDone", step?.complete === true);
      // Kevin 8-11: een wereld-event heeft het wereldbolletje.
      const icon = step?.complete ? ico("check-mark") : quest.startMode === "world" ? h("span", { class: "gkGlobe", text: "🌍" }) : ico("scroll-unfurled");
      questLine.replaceChildren(icon, h("span", { text: questText }), progress ? h("em", { text: progress }) : "",
        clockBadge(step?.timer, "gkQuestClock") || "");
      questLine.title = quest.displayName;
    }
  }

  // ---- MMO (3-11): groep ----
  function partyMates() {
    const d = data();
    const members = Array.isArray(d.party?.members) ? d.party.members : [];
    return members.filter(function (member) { return member && member.id && member.id !== d.selfId; });
  }
  function holdMs() {
    return Math.max(250, Math.min(1500, num(api.partyRules ? api.partyRules().holdMs : 500, 500)));
  }
  function barWidth(cur, max) {
    return (num(max) > 0 ? Math.round(Math.max(0, Math.min(1, num(cur) / num(max))) * 100) : 0) + "%";
  }
  function renderParty() {
    const d = data();
    const party = d.party || null;
    const mates = partyMates();
    if (ui.healTarget && !mates.some(function (mate) { return mate.id === ui.healTarget && mate.online; })) ui.healTarget = "";
    const faces = mates.map(mateFace);
    const signature = JSON.stringify([party?.partyId, party?.leaderId, d.selfId, party?.maxMembers, party?.members?.length, mates, faces, ui.healTarget, store.partyFold, Boolean(d.s03?.healSpell)]);
    if (ui.sig.party === signature) return;
    ui.sig.party = signature;
    const show = Boolean(party) && mates.length > 0;
    partyBox.hidden = !show;
    if (!show) {
      partyBox.replaceChildren();
      return;
    }
    const compact = mates.length > 4;
    partyBox.classList.toggle("gkCompact", compact);
    const leader = Boolean(d.selfId) && party.leaderId === d.selfId;
    const head = h("button", { type: "button", class: "gkPartyHead", "data-act": "party-menu", title: leader ? "Jij bent de leider. Groep: inklappen of verlaten" : "Groep: inklappen of verlaten" },
      [ico(leader ? "crown" : "three-friends"), h("span", { text: "Groep " + party.members.length + "/" + num(party.maxMembers, party.members.length) }), h("b", { text: store.partyFold ? "▸" : "⋯" })]);
    const rows = store.partyFold ? [] : mates.map(function (mate) { return mateRow(mate, compact, Boolean(d.s03?.healSpell)); });
    partyBox.replaceChildren(head, ...rows);
    ui.farAt = 0;
  }
  // Kevin 1-12: zoals de teamgenoot er nu uitziet (uitrusting, Idle); anders de thumbnail uit de bibliotheek.
  function mateFace(mate) {
    return (typeof api.matePortrait === "function" && api.matePortrait(mate)) || api.assetUrl(mate.modelAssetId, true);
  }
  function mateRow(mate, compact, canHeal) {
    const dead = mate.online && num(mate.hpMax) > 0 && num(mate.hp) <= 0;
    const url = mateFace(mate);
    const face = h("span", { class: "gkMateFace" }, [url ? h("img", { src: url, alt: "", draggable: "false" }) : ico("person"),
      dead ? h("i", { class: "gkMateDead" }, [ico("tombstone")]) : null, h("em", { text: String(mate.level || 1) })]);
    const nameLine = h("span", { class: "gkMateName" }, [mate.leader ? ico("crown") : null, h("span", { text: mate.name || "Speler" }),
      mate.className && !compact ? h("small", { text: mate.className }) : null]);
    const hpText = !mate.online ? "offline" : dead ? "verslagen" : fmt(mate.hp) + " / " + fmt(mate.hpMax);
    const hpBar = h("span", { class: "gkMateHp" }, [h("i", { style: "width:" + (mate.online ? barWidth(mate.hp, mate.hpMax) : "0%") }), h("b", { text: hpText })]);
    const mpBar = num(mate.mpMax) > 0 && !compact && mate.online ? h("span", { class: "gkMateMp" }, [h("i", { style: "width:" + barWidth(mate.mp, mate.mpMax) })]) : null;
    const className = "gkMate" + (mate.online ? "" : " gkOffline") + (dead ? " gkDead" : "") + (ui.healTarget === mate.id ? " gkOn" : "");
    const title = mate.name + (canHeal ? " (tik = doel voor genezen, lang drukken = menu)" : " (tik = menu)");
    return h("button", { type: "button", class: className, "data-act": "mate", "data-id": mate.id, "data-mate": mate.id, title },
      [face, h("span", { class: "gkMateBars" }, [nameLine, hpBar, mpBar]), ui.healTarget === mate.id ? h("span", { class: "gkMateAim" }, [ico("crosshair")]) : null]);
  }
  function markFarMates() {
    const position = api.live().position;
    const far = Math.max(10, num(api.partyRules ? api.partyRules().farMeters : 60, 60));
    for (const el of partyBox.querySelectorAll("[data-mate]")) {
      const spot = api.playerPosition ? api.playerPosition(el.dataset.mate) : null;
      const isFar = !position || !spot || Math.hypot(num(spot.x) - num(position.x), num(spot.z) - num(position.z)) > far;
      if (el.classList.contains("gkFar") !== isFar) el.classList.toggle("gkFar", isFar);
    }
  }
  function toggleHealTarget(id) {
    const mate = partyMates().find(function (entry) { return entry.id === id; });
    if (!mate) return;
    if (ui.healTarget === id) {
      ui.healTarget = "";
      toast("Genezen kiest weer zelf wie het nodig heeft.", { icon: "healing", ms: 2200 });
    } else if (!mate.online) {
      toast(mate.name + " is offline.", { icon: "three-friends", ms: 2200 });
      return;
    } else {
      ui.healTarget = id;
      toast("Genezen (2) gaat nu naar " + mate.name + ". Tik nog eens om dat uit te zetten.", { icon: "healing", ms: 2800 });
    }
    ui.sig.party = "";
    renderParty();
    if (ui.menu) renderMenu();
  }
  function partyAct(action, payload) {
    if (ui.partyBusy || !api.partyAction) return;
    ui.partyBusy = true;
    ui.sig.invite = "";
    renderInvite();
    Promise.resolve(api.partyAction(action, payload || {})).then(function (result) {
      if (result && result.message) toast(result.message, { icon: result.ok ? "three-friends" : "info", tone: result.ok ? "info" : "error", ms: 3200 });
    }).catch(function (error) {
      toast(error?.message || "Dat lukte niet.", { tone: "error" });
    }).finally(function () {
      ui.partyBusy = false;
      ui.sig.invite = "";
      render();
    });
  }

  // Uitnodiging: de nieuwste, met een balkje dat de tijd laat zien. In een groep geen uitnodigingen.
  function renderInvite(now = performance.now()) {
    const d = data();
    const list = Array.isArray(d.partyInvites) ? d.partyInvites : [];
    const invite = d.party ? null : list.filter(function (entry) { return entry && num(entry.until) > now; }).pop() || null;
    const signature = invite ? invite.inviteId + "|" + (ui.partyBusy ? 1 : 0) : "";
    if (ui.sig.invite === signature) return;
    ui.sig.invite = signature;
    inviteCard.hidden = !invite;
    if (!invite) { inviteCard.replaceChildren(); return; }
    const total = Math.max(1000, num(invite.until) - num(invite.at));
    const left = Math.max(0, num(invite.until) - now);
    const timer = h("i", { class: "gkInviteTime" });
    timer.style.transform = "scaleX(" + (left / total).toFixed(3) + ")";
    inviteCard.replaceChildren(
      h("div", { class: "gkInviteText" }, [ico("three-friends"), h("span", null, [h("b", { text: invite.fromName || "Speler" }), " nodigt je uit voor een groep"])]),
      h("div", { class: "gkInviteBtns" }, [
        h("button", { type: "button", class: "gkInviteYes", "data-act": "invite-yes", "data-id": invite.inviteId, disabled: ui.partyBusy }, [ico("check-mark"), h("span", { text: "Meedoen" })]),
        h("button", { type: "button", class: "gkInviteNo", "data-act": "invite-no", "data-id": invite.inviteId, disabled: ui.partyBusy }, [ico("cancel"), h("span", { text: "Nee" })])]),
      h("div", { class: "gkInviteBar" }, [timer]));
    window.requestAnimationFrame(function () {
      timer.style.transition = "transform " + Math.round(left) + "ms linear";
      timer.style.transform = "scaleX(0)";
    });
  }

  // ---- Fase 8 herstel 2/3 (Kevin 12-11, 13-11): buitvenster ----
  // Na een vijand of grondstof kies je zelf wat je meeneemt, tenzij "Automatisch buit pakken" aan staat (Instellingen).
  // Alle buit in de buurt staat samen in één lijst; gelijke dingen opgeteld (al het goud bij elkaar).
  // Herstel 4 (Kevin 13-11, zoals ESO): één soort gaat meteen in je tas (dat doet de server); het venster is er voor een mix.
  // Loop je verder dan "Buitvenster dicht na" weg, dan gaat het venster dicht; de buit blijft nog even liggen (kom terug = weer zien).
  // Doodgaan = weg. Een los item in de wereld pak je gewoon op.
  function autoLootOn() { return store.autoLoot === true; }
  function lootNow() {
    const loot = data().s03?.loot || null;
    const spots = Array.isArray(loot?.spots) ? loot.spots : [];
    if (!spots.length) return null;
    // Met je eigen plek op het scherm (vloeiend), niet die van de server: een stap opzij en het venster is meteen dicht.
    const position = api.live().position;
    const range = Math.max(1, num(loot.rangeM, 3));
    const near = position ? spots.filter(function (spot) { return Math.hypot(num(spot.x) - num(position.x), num(spot.z) - num(position.z)) <= range; }) : spots;
    if (!near.length) return null;
    const merged = new Map();
    const from = new Map();
    for (const spot of near) {
      from.set(spot.label, (from.get(spot.label) || 0) + 1);
      for (const entry of spot.entries || []) {
        const have = merged.get(entry.key) || Object.assign({}, entry, { quantity: 0 });
        have.quantity += Math.max(1, num(entry.quantity, 1));
        merged.set(entry.key, have);
      }
    }
    // Geld bovenaan, daarna de items op naam.
    const rows = Array.from(merged.values()).sort(function (a, b) {
      if (a.kind !== b.kind) return a.kind === "currency" ? -1 : 1;
      return String(a.displayName || "").localeCompare(String(b.displayName || ""), "nl");
    });
    return { ids: near.map(function (spot) { return spot.id; }), rows, rangeM: range,
      from: Array.from(from, function (entry) { return entry[1] > 1 ? entry[0] + " ×" + entry[1] : entry[0]; }).join(", ") };
  }
  // Herstel 4 (Kevin 13-11): wat met één klik of E meteen in je tas ging (één soort, een los item), even laten zien:
  // "Eén soort even tonen" seconden (Instellingen > 💰 Geld; 0 = niet). Snel na elkaar telt het op (farmen).
  function lootFlashNow() {
    const loot = data().s03?.loot || null;
    const seconds = Math.max(0, num(loot?.showSeconds, 3));
    if (!ui.lootFlashSeen || ui.lootFlashSeen.size > 200) ui.lootFlashSeen = new Set();
    const nowMs = performance.now();
    for (const entry of Array.isArray(loot?.recent) ? loot.recent : []) {
      if (ui.lootFlashSeen.has(entry.id)) continue;
      ui.lootFlashSeen.add(entry.id);
      // Alleen geld gekregen: ook dat klinkt als oppakken (items hoort trackLoot).
      if (num(entry.ageMs, 0) < 3000 && (entry.entries || []).some(function (row) { return row.currencyId; })) pickupSound([]);
      const left = seconds * 1000 - num(entry.ageMs, 0);
      if (left <= 300) continue;
      if (!ui.lootFlash || nowMs > ui.lootFlash.until) ui.lootFlash = { rows: new Map(), until: 0, seq: 0 };
      for (const row of entry.entries || []) {
        const have = ui.lootFlash.rows.get(row.key) || Object.assign({}, row, { quantity: 0 });
        have.quantity += Math.max(1, num(row.quantity, 1));
        ui.lootFlash.rows.set(row.key, have);
      }
      ui.lootFlash.until = Math.max(ui.lootFlash.until, nowMs + left);
      ui.lootFlash.seq += 1;
    }
    if (!ui.lootFlash || nowMs > ui.lootFlash.until) { ui.lootFlash = null; return null; }
    return ui.lootFlash;
  }
  function lootCell(itemId, currencyId) {
    return h("div", { class: "gkCell", "data-rarity": (itemId ? catalogItem(itemId)?.rarity : "") || "common" }, [itemId ? itemVisual(itemId) : currencyVisual(currencyId)]);
  }
  function renderLoot() {
    const loot = lootNow();
    const flash = loot ? null : lootFlashNow();
    if (!ui.lootWindowSeen) ui.lootWindowSeen = new Set();
    // Nieuwe buit (een nieuwe vijand of grondstof) gaat vanzelf open; met Sluiten wordt het een knopje "Buit (n)".
    for (const id of loot?.ids || []) if (!ui.lootWindowSeen.has(id)) { ui.lootWindowSeen.add(id); ui.lootHidden = false; }
    const busy = Boolean(data().busy?.n03);
    const signature = loot ? (ui.lootHidden ? 1 : 0) + "|" + (busy ? 1 : 0) + "|" + loot.from + "|" + loot.rows.map(function (row) { return row.key + "x" + row.quantity; }).join(",")
      : flash ? "flash|" + flash.seq : "";
    if (ui.sig.loot === signature) return;
    ui.sig.loot = signature;
    lootCard.hidden = !signature;
    lootCard.classList.toggle("gkLootSmall", Boolean(loot && ui.lootHidden));
    lootCard.classList.toggle("gkLootFlash", Boolean(!loot && flash));
    if (!loot && !flash) { lootCard.replaceChildren(); return; }
    if (!loot) {
      lootCard.replaceChildren(h("div", { class: "gkLootHead" }, [ico("knapsack"), h("b", { text: "In je tas" })]),
        h("div", { class: "gkLootList" }, Array.from(flash.rows.values()).map(function (row) {
          return h("div", { class: "gkLootRow" }, [lootCell(row.itemId || null, row.currencyId || null),
            h("span", { class: "gkLootName", text: row.displayName || row.itemId || row.currencyId || "?" }), h("small", { text: "×" + fmt(row.quantity) })]);
        })));
      return;
    }
    if (ui.lootHidden) {
      lootCard.replaceChildren(h("button", { type: "button", class: "gkLootOpen", "data-act": "loot-open", title: "Buit bekijken" }, [ico("chest"), h("span", { text: "Buit (" + loot.rows.length + ")" })]));
      return;
    }
    lootCard.replaceChildren(
      h("div", { class: "gkLootHead" }, [ico("chest"), h("b", { text: "Buit" }), h("small", { text: loot.from ? "van " + loot.from : "" })]),
      h("div", { class: "gkLootList" }, loot.rows.map(function (row) {
        return h("div", { class: "gkLootRow" }, [lootCell(row.itemId || null, row.currencyId || null),
          h("span", { class: "gkLootName", text: row.displayName || row.itemId || row.currencyId || "?" }),
          h("small", { text: "×" + fmt(row.quantity) }),
          h("button", { type: "button", class: "gkBtn gkLootTake", "data-act": "loot-take", "data-key": row.key, disabled: busy ? true : null }, ["Pakken"])]);
      })),
      h("div", { class: "gkLootNote", text: "Binnen " + fmt(loot.rangeM) + " m." }),
      h("div", { class: "gkInviteBtns" }, [
        h("button", { type: "button", class: "gkInviteYes", "data-act": "loot-all", disabled: busy ? true : null }, [ico("check-mark"), h("span", { text: "Alles pakken" })]),
        h("button", { type: "button", class: "gkInviteNo", "data-act": "loot-close" }, [ico("cancel"), h("span", { text: "Sluiten" })])]));
  }

  // Spelermenu: alleen wat nu kan (later komen fluisteren, handelen, vriend en bekijken erbij).
  function openPlayerMenu(info) {
    if (!info || !info.id) return;
    ui.sure = "";
    ui.menu = { id: String(info.id), name: String(info.name || "Speler"), x: num(info.x), y: num(info.y) };
    ui.sig.menu = "";
    renderMenu();
  }
  function closeMenu() {
    ui.reportFor = null;
    if (!ui.menu) return;
    ui.menu = null;
    renderMenu();
  }
  function menuItem(act, id, icon, label, extra, why) {
    return h("button", { type: "button", class: "gkMenuItem" + (extra ? " " + extra : ""), "data-act": act, "data-id": id || null, disabled: why ? true : null, role: "menuitem" },
      [ico(icon), h("span", null, [h("b", { text: label }), why ? h("small", { text: why }) : null])]);
  }
  // Fase 8 herstel: Post sturen in het spelermenu (opent je postbus met een nieuw bericht aan deze speler).
  function postMenuItem(playerId) {
    const off = data().s05?.mail?.rules?.mailOn === false;
    return menuItem("post-to", playerId, "envelope", "Post sturen", "", off ? "Post staat uit in deze wereld" : "");
  }
  // Fase 8b: Ruilen in het spelermenu (staat het uit in Instellingen > 🤝 Handel, dan zegt de regel waarom).
  function swapMenuItem(playerId) {
    const rules = tradeData()?.rules || null;
    const off = rules && rules.tradeOn === false;
    const running = Boolean(openTrade());
    return menuItem("swap-invite", playerId, "swap-bag", "Ruilen", "",
      off ? "Ruilen staat uit in deze wereld" : running ? "Je hebt al een ruil lopen" : "");
  }
  function renderMenu() {
    const m = ui.menu;
    menuCard.hidden = !m;
    menuShade.hidden = !m;
    if (!m) { menuCard.replaceChildren(); ui.sig.menu = ""; return; }
    const d = data();
    const party = d.party || null;
    const members = Array.isArray(party?.members) ? party.members : [];
    const mate = members.find(function (entry) { return entry.id === m.id; }) || null;
    const canHeal = Boolean(d.s03?.healSpell);
    const blocks = chatBlocked();
    const blockedNow = m.id !== "group" && blocks.some(function (entry) { return entry.id === m.id; });
    // Werkbank Fase 10: vriend, gedempt en melden (eerst een reden kiezen).
    const mutedNow = m.id !== "group" && chatMuted().some(function (entry) { return entry.id === m.id; });
    const friend = m.id !== "group" ? friendsList().find(function (entry) { return entry.id === m.id; }) || null : null;
    const signature = JSON.stringify([m, party?.partyId, party?.leaderId, party?.whoCanInvite, members.length, mate, ui.healTarget, ui.sure, canHeal, d.selfId, blocks, mutedNow, friend, ui.reportFor]);
    if (ui.sig.menu === signature) return;
    ui.sig.menu = signature;
    const items = [];
    let sub = "";
    if (m.id === "group") {
      if (!party) { closeMenu(); return; }
      sub = members.length + " van " + num(party.maxMembers, members.length) + " spelers";
      items.push(menuItem("party-fold", "", store.partyFold ? "expand" : "contract", store.partyFold ? "Teamleden tonen" : "Teamleden inklappen"));
      // Kevin (3-11): de leider zet uitnodigen voor de leden aan of uit; de anderen zien hoe het staat.
      const membersInvite = party.whoCanInvite !== "leader";
      items.push(menuItem("party-rule", membersInvite ? "leader" : "all", "three-friends", "Leden mogen uitnodigen: " + (membersInvite ? "aan" : "uit"), "",
        party.leaderId === d.selfId ? "" : "Alleen de leider kan dit veranderen"));
      items.push(ui.sure === "party-leave"
        ? menuItem("party-leave", "", "exit-door", "Zeker? Tik nog eens", "gkWarn")
        : menuItem("party-leave", "", "exit-door", "Groep verlaten"));
    } else if (mate) {
      sub = "Level " + (mate.level || 1) + (mate.className ? " · " + mate.className : "") + " · in jouw groep" + (mate.online ? "" : " · offline");
      if (canHeal && mate.online) items.push(menuItem("party-target", m.id, "crosshair", ui.healTarget === m.id ? "Geen doel meer" : "Doel voor genezen (2)"));
      if (mate.online && !blockedNow) items.push(menuItem("chat-whisper", m.id, "lips", "Fluisteren"));
      // Kevin 8-11: naar een teamgenoot reizen (de vrije portal die het dichtst bij hem staat).
      if (mate.online && portalList().some(function (portal) { return portal.unlocked; })) items.push(menuItem("portal-mate", m.id, "magic-portal", "Reizen naar " + (mate.name || "teamgenoot")));
      // Kevin (3-11): de leider kan iemand uit de groep zetten (twee keer tikken).
      if (party && party.leaderId === d.selfId) {
        items.push(ui.sure === "kick:" + m.id ? menuItem("party-kick", m.id, "exit-door", "Zeker? Tik nog eens", "gkWarn")
          : menuItem("party-kick", m.id, "exit-door", "Uit de groep zetten"));
      }
      if (mate.online && !blockedNow) items.push(swapMenuItem(m.id));
      if (!blockedNow) items.push(postMenuItem(m.id));
    } else {
      let why = "";
      if (blockedNow) why = "Je hebt deze speler geblokkeerd";
      else if (party && party.whoCanInvite === "leader" && party.leaderId !== d.selfId) why = "Alleen de leider van je groep nodigt uit";
      else if (party && members.length >= num(party.maxMembers, 99)) why = "Je groep is vol";
      items.push(menuItem("party-invite", m.id, "three-friends", "Uitnodigen voor groep", "", why));
      if (!blockedNow) items.push(menuItem("chat-whisper", m.id, "lips", "Fluisteren"));
      if (!blockedNow) items.push(swapMenuItem(m.id));
      if (!blockedNow) items.push(postMenuItem(m.id));
    }
    // Werkbank Fase 10: melden bij de maker: eerst de reden kiezen (dan staat de rest even weg).
    if (m.id !== "group" && ui.reportFor === m.id) {
      items.length = 0;
      sub = "Waarom meld je deze speler?";
      for (const reason of REPORT_REASONS) items.push(menuItem("chat-report-send", m.id + "|" + reason[0], "report-flag", reason[1]));
      items.push(menuItem("chat-report-cancel", m.id, "cancel", "Toch niet"));
    } else if (m.id !== "group") {
      if (!blockedNow && !friend) items.push(menuItem("friend-add", m.id, "shaking-hands", "Vriend worden"));
      else if (friend?.state === "in") items.push(menuItem("friend-accept", m.id, "shaking-hands", "Vriendschap accepteren"));
      else if (friend?.state === "out") items.push(menuItem("friend-add", m.id, "shaking-hands", "Vriendverzoek gestuurd", "", "Wacht tot hij het accepteert"));
      items.push(menuItem("chat-mute", m.id, "speaker-off", mutedNow ? "Dempen uit" : "Dempen", "", ""));
      // MMO stap 2 (3-11): blokkeren (twee keer tikken) of weer deblokkeren.
      items.push(blockedNow ? menuItem("chat-block", m.id, "silenced", "Deblokkeren")
        : ui.sure === "block:" + m.id ? menuItem("chat-block", m.id, "silenced", "Zeker? Tik nog eens", "gkWarn")
          : menuItem("chat-block", m.id, "silenced", "Blokkeren"));
      items.push(menuItem("chat-report", m.id, "report-flag", "Melden bij de maker"));
    }
    const head = h("div", { class: "gkMenuHead" }, [
      h("div", { class: "gkMenuName" }, [h("b", { text: m.name }), sub ? h("small", { text: sub }) : null]),
      h("button", { type: "button", class: "gkClose", "data-act": "menu-close", title: "Sluiten (Esc)" }, [ico("cancel")])]);
    menuCard.replaceChildren(head, ...items);
    if (!items.length) menuCard.append(h("div", { class: "gkMenuNote", text: "Meer opties komen later." }));
    // Naast de vinger of muis (niet eronder) en altijd binnen het scherm.
    const area = game.getBoundingClientRect();
    const zoom = interfaceScale();
    const width = (menuCard.offsetWidth || 230) * zoom;
    const height = (menuCard.offsetHeight || 120) * zoom;
    let left = m.x - area.left + 14;
    let top = m.y - area.top - height - 14;
    if (top < 8) top = m.y - area.top + 18;
    left = Math.max(8, Math.min(area.width - width - 8, left));
    top = Math.max(8, Math.min(area.height - height - 8, top));
    menuCard.style.left = Math.round(left / zoom) + "px";
    menuCard.style.top = Math.round(top / zoom) + "px";
  }
  function cancelMateHold() {
    const hold = ui.mateHold;
    if (!hold) return;
    window.clearTimeout(hold.timer);
    window.removeEventListener("pointermove", hold.onMove, true);
    window.removeEventListener("pointerup", hold.onEnd, true);
    window.removeEventListener("pointercancel", hold.onEnd, true);
    ui.mateHold = null;
  }
  function startMateHold(event, el) {
    cancelMateHold();
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const hold = { id: el.dataset.mate, pointerId: event.pointerId, x: event.clientX, y: event.clientY, timer: 0, onMove: null, onEnd: null };
    hold.onMove = function (moveEvent) {
      if (moveEvent.pointerId === hold.pointerId && Math.hypot(moveEvent.clientX - hold.x, moveEvent.clientY - hold.y) > 12) cancelMateHold();
    };
    hold.onEnd = function (endEvent) {
      if (endEvent.pointerId === hold.pointerId) cancelMateHold();
    };
    hold.timer = window.setTimeout(function () {
      if (ui.mateHold !== hold) return;
      cancelMateHold();
      ui.holdFired = true;
      window.setTimeout(function () { ui.holdFired = false; }, 700);
      try { if (typeof navigator.vibrate === "function") navigator.vibrate(15); } catch {}
      const mate = partyMates().find(function (entry) { return entry.id === hold.id; });
      openPlayerMenu({ id: hold.id, name: mate?.name || "Speler", x: hold.x, y: hold.y });
    }, holdMs());
    window.addEventListener("pointermove", hold.onMove, true);
    window.addEventListener("pointerup", hold.onEnd, true);
    window.addEventListener("pointercancel", hold.onEnd, true);
    ui.mateHold = hold;
  }

  // ---- MMO stap 2 (3-11): chat linksonder en ballonnen boven het hoofd ----
  const CHAT_TABS = [
    { id: "all", icon: "conversation", title: "Alles" },
    { id: "near", icon: "chat-bubble", title: "Buurt" },
    { id: "party", icon: "three-friends", title: "Groep" },
    { id: "whisper", icon: "lips", title: "Fluister" },
    { id: "system", icon: "info", title: "Systeem" }
  ];
  const CHAT_KEEP = 60;          // zoveel regels onthouden (zuinig op de oude laptop)
  const CHAT_FEED_MS = 12000;    // zo lang blijft een nieuw bericht linksonder staan als de chat dicht is
  // Kevin 6-11: questmeldingen blijven linksonder staan (je keek even weg); hooguit 3, een nieuwe duwt de oudste weg. Klik = naar de quest.
  const QUEST_FEED_MAX = 3;
  // Kevin 7-11: in de stapel linksonder alleen chat voor jou (groep, fluisteren) en systeemregels; buurtchat alleen in het paneel.
  const FEED_CHANNELS = new Set(["party", "whisper", "system"]);
  const FEED_HISTORY_MAX = 20;   // uitgeklapt: zoveel regels terugzien
  function chatRulesNow() {
    const rules = typeof api.chatRules === "function" ? api.chatRules() || {} : {};
    return { maxLength: num(rules.maxLength, 160), bubbleSeconds: num(rules.bubbleSeconds, 6), quick: Array.isArray(rules.quick) ? rules.quick : [] };
  }
  function chatBlocked() {
    const list = data().chatBlocks;
    return Array.isArray(list) ? list : [];
  }
  // Werkbank Fase 10: wie je dempte en je vrienden (met verzoeken), allebei van de server.
  function chatMuted() {
    const list = data().chatMutes;
    return Array.isArray(list) ? list : [];
  }
  function friendsList() {
    const list = data().friends;
    return Array.isArray(list) ? list : [];
  }
  function chatInParty() {
    const party = data().party;
    return Boolean(party && Array.isArray(party.members) && party.members.length > 1);
  }
  function chatMode() {
    if (ui.chatModeSel === "whisper" && ui.chatWhisper) return "whisper";
    if (ui.chatModeSel === "party" && chatInParty()) return "party";
    return "near";
  }
  function coarsePointer() {
    try { return window.matchMedia("(pointer: coarse)").matches; } catch { return false; }
  }
  function chatAddLine(entry) {
    ui.chatLines.push(entry);
    if (ui.chatLines.length > CHAT_KEEP) ui.chatLines.splice(0, ui.chatLines.length - CHAT_KEEP);
    renderChat();
    renderChatFeed();
  }
  // Een bericht van de server ({ id, channel, fromId, fromName, toId?, toName?, text, at }); heard = hoeveel het hoorden (alleen bij je eigen bericht).
  function chatMessage(message, heard) {
    if (!message || typeof message.text !== "string") return;
    const selfId = data().selfId;
    const mine = Boolean(selfId) && String(message.fromId || "") === String(selfId);
    const entry = { id: String(message.id || Math.random()), channel: ["near", "party", "whisper"].includes(message.channel) ? message.channel : "near",
      fromId: String(message.fromId || ""), fromName: String(message.fromName || "Speler"), toId: message.toId ? String(message.toId) : "",
      toName: message.toName ? String(message.toName) : "", text: message.text, mine, at: performance.now(), time: num(message.at, Date.now()) };
    if (ui.chatLines.some(function (line) { return line.id === entry.id; })) return;
    if (entry.channel === "whisper" && !mine) ui.chatReply = { id: entry.fromId, name: entry.fromName };
    // Fluisteren op naam: vanaf nu op id (de server vond de speler).
    if (entry.channel === "whisper" && mine && ui.chatWhisper && !ui.chatWhisper.id && entry.toName.toLowerCase() === String(ui.chatWhisper.name || "").toLowerCase()) {
      ui.chatWhisper = { id: entry.toId, name: entry.toName };
    }
    if (!mine && !chatShown()) ui.chatUnread += 1;
    chatAddLine(entry);
    if (entry.channel === "near") chatBubble(mine ? "self" : "player:" + entry.fromId, entry.text);
    if (mine && entry.channel === "near" && heard === 0 && performance.now() - ui.chatAloneAt > 30000) {
      ui.chatAloneAt = performance.now();
      chatNotice("Niemand in de buurt hoort je. Probeer Groep of Fluisteren.", "", true);
    }
  }
  // Een melding in het tabje Systeem (quiet = geen toast, bijvoorbeeld omdat game.js al een toast liet zien).
  // questId: een melding over een quest (blijft linksonder staan, klik = naar die quest).
  function chatNotice(text, tone, quiet, questId = null) {
    if (!text) return;
    const line = { id: "n" + Math.random().toString(36).slice(2), channel: "system", tone: tone || "", text: String(text), at: performance.now(), time: Date.now(),
      quest: questId !== null && questId !== undefined, questId: questId ? String(questId) : "" };
    if (line.quest) ui.questFeed = ui.questFeed.concat(line).slice(-QUEST_FEED_MAX);
    chatAddLine(line);
    if (!quiet && !chatShown()) toast(text, { tone: tone === "error" ? "error" : "info", icon: "chat-bubble", ms: 3500 });
  }
  function chatShows(line, tab, blockedIds) {
    if (line.fromId && blockedIds.has(line.fromId)) return false;
    if (tab === "all") return true;
    if (line.channel === "system") return tab === "system" || line.tone === "error";
    return line.channel === tab;
  }
  function chatLineEl(line) {
    const stamp = new Date(line.time || Date.now());
    const title = String(stamp.getHours()).padStart(2, "0") + ":" + String(stamp.getMinutes()).padStart(2, "0");
    if (line.channel === "system") {
      return h("div", { class: "gkChatLine gkCh--system" + (line.tone === "error" ? " gkCh--error" : "") + (line.quest ? " gkCh--quest" : ""), title }, [h("span", { text: line.text })]);
    }
    let who = line.fromName + ":";
    let whoId = line.fromId;
    let whoName = line.fromName;
    if (line.channel === "party") who = "[Groep] " + line.fromName + ":";
    if (line.channel === "whisper") {
      if (line.mine) { who = "[Aan " + (line.toName || "?") + "]"; whoId = line.toId; whoName = line.toName; }
      else who = "[Van " + line.fromName + "]";
    }
    const selfId = String(data().selfId || "");
    const nameEl = whoId && whoId !== selfId
      ? h("button", { type: "button", class: "gkChatWho", "data-act": "chat-name", "data-id": whoId, "data-name": whoName || "Speler", text: who })
      : h("b", { class: "gkChatWho", text: who });
    return h("div", { class: "gkChatLine gkCh--" + line.channel + (line.mine ? " gkMine" : ""), title }, [nameEl, h("span", { text: " " + line.text })]);
  }
  function chatEmptyText(tab) {
    if (tab === "party") return chatInParty() ? "Nog geen groepsberichten." : "Je zit niet in een groep. Lang drukken (of rechtsklik) op een speler > Uitnodigen.";
    if (tab === "whisper") return "Fluisteren: tik op een naam in de chat, of lang drukken (of rechtsklik) op een speler > Fluisteren. Of typ: /f naam bericht";
    if (tab === "system") return "Hier komen meldingen van de groep en de chat.";
    return "Nog geen berichten. Typ iets, of tik op een snel bericht.";
  }
  function renderChat() {
    const open = chatShown();
    if (open) ui.chatUnread = 0;
    chatBox.hidden = !open;
    const unreadText = ui.chatUnread > 9 ? "9+" : String(ui.chatUnread);
    for (const [button, badge] of [[bagBtn, bagUnread], [railChat, railUnread]]) {
      button.classList.toggle("gkOn", open);
      badge.hidden = open || ui.chatUnread <= 0;
      if (badge.textContent !== unreadText) badge.textContent = unreadText;
    }
    if (!open) { ui.sig.chat = ""; ui.chatScrollDown = true; chatBox.classList.remove("gkChatTop"); return; }
    const blocks = chatBlocked();
    const mutes = chatMuted();
    const blockedIds = new Set(blocks.concat(mutes).map(function (entry) { return entry.id; }));
    const tab = CHAT_TABS.some(function (entry) { return entry.id === store.chatTab; }) ? store.chatTab : "all";
    const mode = chatMode();
    const rules = chatRulesNow();
    const last = ui.chatLines[ui.chatLines.length - 1];
    const signature = JSON.stringify([tab, mode, ui.chatWhisper, ui.chatBlocksOpen, ui.chatBig, blocks, mutes, ui.chatLines.length, last?.id, chatInParty(), rules.quick, rules.maxLength, data().selfId]);
    if (ui.sig.chat === signature) return;
    ui.sig.chat = signature;
    const tabs = CHAT_TABS.map(function (entry) {
      const on = entry.id === tab && !ui.chatBlocksOpen;
      return h("button", { type: "button", class: "gkChatTab" + (on ? " gkOn" : ""), "data-act": "chat-tab", "data-id": entry.id, role: "tab", "aria-selected": on ? "true" : "false", title: entry.title },
        [ico(entry.icon), h("span", { text: entry.title })]);
    });
    if (blocks.length || mutes.length) {
      tabs.push(h("button", { type: "button", class: "gkChatTab gkChatBlk" + (ui.chatBlocksOpen ? " gkOn" : ""), "data-act": "chat-blocks", title: "Geblokkeerde en gedempte spelers" },
        [ico("silenced"), h("span", { text: String(blocks.length + mutes.length) })]));
    }
    tabs.push(h("button", { type: "button", class: "gkClose gkChatSize", "data-act": "chat-size", title: ui.chatBig ? "Terug: chat onderin het paneel" : "Chat over het hele paneel (om terug te lezen)" },
      [ico(ui.chatBig ? "contract" : "expand")]));
    tabs.push(h("button", { type: "button", class: "gkClose", "data-act": "chat-close", title: "Chat dicht (Esc)" }, [ico("cancel")]));
    chatTabs.replaceChildren(...tabs);
    const nearBottom = chatLog.scrollTop + chatLog.clientHeight >= chatLog.scrollHeight - 40;
    if (ui.chatBlocksOpen && (blocks.length || mutes.length)) {
      chatLog.replaceChildren(
        blocks.length ? h("div", { class: "gkChatNote", text: "Geblokkeerd: je ziet ze niet in de chat, en ze kunnen je niet uitnodigen of fluisteren." }) : null,
        ...blocks.map(function (entry) {
          return h("div", { class: "gkChatBlockRow" }, [h("b", { text: entry.name || "Speler" }),
            h("button", { type: "button", class: "gkChatUnblock", "data-act": "chat-unblock", "data-id": entry.id }, [ico("check-mark"), "Deblokkeren"])]);
        }),
        mutes.length ? h("div", { class: "gkChatNote", text: "Gedempt: je ziet hun berichten niet. Uitnodigen, ruilen en post kan nog." }) : null,
        ...mutes.map(function (entry) {
          return h("div", { class: "gkChatBlockRow" }, [h("b", { text: entry.name || "Speler" }),
            h("button", { type: "button", class: "gkChatUnblock", "data-act": "chat-unmute", "data-id": entry.id }, [ico("speaker"), "Dempen uit"])]);
        }));
    } else {
      if (ui.chatBlocksOpen) ui.chatBlocksOpen = false;
      const lines = ui.chatLines.filter(function (line) { return chatShows(line, tab, blockedIds); }).map(chatLineEl);
      chatLog.replaceChildren(...(lines.length ? lines : [h("div", { class: "gkChatNote", text: chatEmptyText(tab) })]));
      if (nearBottom || ui.chatScrollDown) { chatLog.scrollTop = chatLog.scrollHeight; ui.chatScrollDown = false; }
    }
    chatQuick.hidden = !rules.quick.length;
    chatQuick.replaceChildren(...rules.quick.map(function (text, index) {
      return h("button", { type: "button", class: "gkChatChip", "data-act": "chat-quick", "data-id": String(index), text });
    }));
    const whisperName = ui.chatWhisper?.name || "?";
    chatTo.className = "gkChatTo gkCh--" + mode;
    chatTo.title = "Tik om te kiezen: Buurt, Groep of Fluisteren";
    chatTo.replaceChildren(ico(mode === "party" ? "three-friends" : mode === "whisper" ? "lips" : "chat-bubble"),
      h("span", { text: mode === "party" ? "Groep" : mode === "whisper" ? "Aan " + whisperName : "Buurt" }));
    chatInput.maxLength = Math.max(20, rules.maxLength);
    chatInput.placeholder = mode === "whisper" ? "Fluister naar " + whisperName + "…" : mode === "party" ? "Bericht aan je groep…" : "Bericht aan wie dichtbij is…";
  }
  // Chat dicht: de laatste berichten staan nog even linksonder (en vervagen).
  function renderChatFeed(now = performance.now()) {
    const showChatLines = !chatShown();
    const blockedIds = new Set(chatBlocked().concat(chatMuted()).map(function (entry) { return entry.id; }));
    // Alles voor jou (questmeldingen, groep, fluisteren, systeem), ook wat je wegklikte: dat zie je uitgeklapt terug.
    const history = ui.chatLines.filter(function (line) { return (line.quest || FEED_CHANNELS.has(line.channel)) && chatShows(line, "all", blockedIds); });
    // De open chat toont de gewone regels al in het paneel. Alleen die regels
    // gaan dan uit de stapel; questmeldingen en de overige stapelonderdelen blijven staan.
    const visibleHistory = showChatLines ? history : history.filter(function (line) { return line.quest; });
    const open = ui.stackOpen === true;
    // Ingeklapt: questmeldingen blijven staan (hooguit 3); gewone berichten 12 s. Op volgorde van binnenkomst.
    const chat = showChatLines ? history.filter(function (line) { return !line.quest && now - line.at < CHAT_FEED_MS; }).slice(-5) : [];
    const recent = open ? visibleHistory.slice(-FEED_HISTORY_MAX) : ui.questFeed.concat(chat).sort(function (a, b) { return a.at - b.at; });
    const fading = function (line) { return !open && !line.quest && now - line.at > CHAT_FEED_MS - 1600; };
    const more = open || visibleHistory.length > recent.length;
    const signature = (showChatLines ? "chat-closed|" : "chat-open|") + (open ? "open|" : "") + (more ? visibleHistory.length + "|" : "") + recent.map(function (line) { return line.id + (fading(line) ? "o" : ""); }).join("|");
    if (ui.sig.feed === signature) return;
    ui.sig.feed = signature;
    stackMore.hidden = !more;
    stackMore.textContent = open ? "▾ Inklappen" : "▴ Alles (" + history.length + ")";
    stackMore.title = open ? "Weer alleen de laatste meldingen" : "Uitklappen: alle meldingen en chat voor jou terugzien";
    const wasHidden = chatFeed.hidden;
    chatFeed.hidden = !recent.length;
    chatFeed.classList.toggle("gkFeedOpen", open);
    if (wasHidden && !chatFeed.hidden) placeChat();
    chatFeed.replaceChildren(...recent.map(function (line) {
      const el = chatLineEl(line);
      if (fading(line)) el.classList.add("gkOld");
      if (line.quest) {
        el.classList.add("gkFeedQuest");
        el.dataset.act = "feed-quest";
        el.dataset.id = line.questId;
        el.title = "Naar de quest";
        // ✕ = deze melding weg (staat hij in de weg). Uitgeklapt is het je geschiedenis: daar geen ✕.
        if (!open) el.append(h("button", { type: "button", class: "gkFeedClose", "data-act": "feed-quest-close", "data-id": line.id, title: "Weg", "aria-label": "Melding weg", text: "✕" }));
      }
      return el;
    }));
    if (open) chatFeed.scrollTop = chatFeed.scrollHeight;
  }
  // De chat zelf staat onderin het paneel (Kevin 3-11). Hier alleen nog:
  // - chat dicht: de laatste regels linksonder, altijd naast de actieknoppen (nooit eroverheen of erboven);
  // - met de vinger aan het typen: de chat net boven het toetsenbord.
  function fitActionBar() {
    const zoom = interfaceScale();
    const area = game.getBoundingClientRect();
    const edge = 10;
    const visibleButtons = [bagAct, doBtn, slotUi[3].btn, slotUi[2].btn, attackBtn].filter(function (button) {
      return button.offsetWidth > 0 && button.offsetHeight > 0;
    });
    const topLimitForWidth = function (width) {
      const right = area.right - edge;
      const left = right - width;
      let top = area.top + edge;
      // Alleen HUD-blokken die horizontaal in de actiekolom komen tellen mee.
      for (const blocker of [mapWrap, playerStatus]) {
        const rect = blocker.getBoundingClientRect();
        if (!rect.width || !rect.height || left >= rect.right + 6 || right <= rect.left - 6) continue;
        top = Math.max(top, rect.bottom + 8);
      }
      return top;
    };
    // Tussenstap voor een laag staand spelgebied: behoud de normale knopmaat en
    // zet de zichtbare acties eerst in twee kolommen.
    let compact = false;
    const bagVisible = visibleButtons.includes(bagAct);
    if (root.dataset.orient === "port" && visibleButtons.length >= 3) {
      const verticalWidth = Math.max(...visibleButtons.map(function (button) { return button.offsetWidth * zoom; }));
      const verticalHeight = visibleButtons.reduce(function (sum, button) { return sum + button.offsetHeight * zoom; }, 0) + (visibleButtons.length - 1) * 8 * zoom + (bagVisible ? 14 * zoom : 0);
      const verticalRoom = Math.max(0, area.bottom - edge - topLimitForWidth(verticalWidth));
      compact = verticalHeight > verticalRoom;
    }
    if (compact) root.dataset.actioncompact = "1";
    else delete root.dataset.actioncompact;
    if (compact && bagVisible) root.dataset.actionbag = "1";
    else delete root.dataset.actionbag;

    const naturalWidth = actions.offsetWidth * zoom;
    const naturalHeight = actions.offsetHeight * zoom;
    if (!area.width || !area.height || !naturalWidth || !naturalHeight) {
      if (actions.style.transform) actions.style.transform = "";
      return;
    }
    const topLimit = topLimitForWidth(naturalWidth);
    const availableHeight = Math.max(0, area.bottom - edge - topLimit);
    const scale = Math.min(1, availableHeight / naturalHeight);
    const transform = scale < 0.999 ? "scale(" + Math.floor(scale * 1000) / 1000 + ")" : "";
    if (actions.style.transform !== transform) actions.style.transform = transform;
  }
  function chatSpace() {
    const edge = 10;
    const area = game.getBoundingClientRect();
    const act = actions.getBoundingClientRect();
    const hasActions = act.width > 0 && act.height > 0;
    const low = lowLeft.getBoundingClientRect();
    const above = low.width > 0 && low.height > 0 ? area.bottom - low.top + 6 : edge;
    const besideRoom = hasActions ? act.left - area.left - 2 * edge : area.width - 2 * edge;
    // De feed blijft onderaan links. Als de knoppen zichtbaar zijn, krijgt hij uitsluitend
    // de ruimte links daarvan; te weinig ruimte maakt hem smaller, maar verplaatst hem niet omhoog.
    const beside = hasActions;
    const bottom = above;
    return { edge, area, bottom, beside, besideRoom };
  }
  function placeChat() {
    fitActionBar();
    const area = game.getBoundingClientRect();
    const statusRect = playerStatus.getBoundingClientRect();
    const mapBottom = Math.max(mapWrap.getBoundingClientRect().bottom, mapTools.getBoundingClientRect().bottom);
    // Kevin 7-11: de korte meldingen staan nu onderin de stapel linksonder (niet meer rechtsboven).
    if (!questLine.hidden || !eventLine.hidden || !chatFeed.hidden || !stackMore.hidden || toasts.childElementCount) {
      const space = chatSpace();
      const width = Math.max(0, space.beside ? Math.min(380 * interfaceScale(), space.besideRoom) : space.area.width - 2 * space.edge);
      feedStack.style.bottom = Math.round(space.bottom / interfaceScale()) + "px";
      feedStack.style.width = Math.floor(width / interfaceScale()) + "px";
      // Bij weinig hoogte krijgt de berichtenlijst een scrollgebied; de quest
      // blijft erboven staan en schuift niet over spelersbalken of minimap heen.
      const crossesMap = area.left + space.edge + width > mapWrap.getBoundingClientRect().left - 8;
      const top = Math.max(statusRect.bottom, crossesMap ? mapBottom : area.top) + 12;
      // Kevin 10-11: op de telefoon hooguit 40 % van het scherm, zodat je de game blijft zien (de rest kun je scrollen).
      const room = Math.floor(area.bottom - space.bottom - top);
      feedStack.style.maxHeight = (Math.max(0, coarsePointer() ? Math.min(room, Math.floor(area.height * 0.4)) : room) / interfaceScale()) + "px";
    }
    const typing = chatShown() && coarsePointer() && document.activeElement === chatInput;
    chatBox.classList.toggle("gkChatTop", typing);
    if (!typing) {
      if (chatBox.style.top) { chatBox.style.top = ""; chatBox.style.height = ""; }
      return;
    }
    // Het zichtbare deel van het scherm (zonder toetsenbord); de chat staat er onderaan in, net boven het toetsenbord.
    const edge = 10;
    const view = window.visualViewport;
    const viewTop = view ? view.offsetTop : 0;
    const viewHeight = view ? view.height : window.innerHeight;
    const base = root.getBoundingClientRect();
    const height = Math.round(Math.max(150, ui.chatBig ? viewHeight - 2 * edge : Math.min(320, viewHeight - 2 * edge)));
    chatBox.style.height = height + "px";
    chatBox.style.top = Math.round(Math.max(0, viewTop - base.top) + viewHeight - edge - height) + "px";
  }
  // Waar HUD-delen staan: namen en ballonnen uit de wereld komen daar niet overheen (10x per seconde bijgewerkt).
  function collectHudBlocks() {
    const list = [];
    for (const el of [playerStatus, mapWrap, mapTools, actions, lowLeft, feedStack, chatBox, inviteCard, lootCard, talk, bagBtn]) {
      if (!el || el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) list.push({ l: r.left - 4, t: r.top - 4, r: r.right + 4, b: r.bottom + 4 });
    }
    ui.hudBlocks = list;
  }
  function underHud(left, top, right, bottom) {
    const list = ui.hudBlocks || [];
    for (const r of list) if (left < r.r && right > r.l && top < r.b && bottom > r.t) return true;
    return false;
  }
  function openChat(options = {}) {
    closeMenu();
    if (options.tab) { store.chatTab = options.tab; save(); }
    const wasOpen = ui.chatOpen;
    ui.chatOpen = true;
    ui.dockPick = "chat";
    ui.chatUnread = 0;
    if (!wasOpen) ui.chatKeyOpen = options.viaKey === true;
    ui.chatScrollDown = true;
    ui.sig.chat = "";
    render();
    renderChatFeed();
    placeChat();
    if (options.prefill && !chatInput.value) chatInput.value = options.prefill;
    if (options.focus === true || (options.focus !== false && !coarsePointer())) {
      try { chatInput.focus({ preventScroll: true }); } catch { chatInput.focus(); }
    }
  }
  function closeChat() {
    if (!ui.chatOpen) return;
    ui.chatOpen = false;
    ui.chatBlocksOpen = false;
    ui.chatKeyOpen = false;
    ui.chatBig = false;
    if (document.activeElement === chatInput) chatInput.blur();
    render();
    renderChatFeed();
  }
  // Gesprek met een NPC stoppen (kruisje, of het pijltje in de menubalk).
  function closeTalk() {
    clearBagSelectionState();
    ui.trade = null;
    ui.craft = null;
    ui.market = null;
    store.item = null;
    ui.story = null;
    if (data().dialogue) {
      ui.serviceTalk = null;
      api.closeDialogue();
    } else if (ui.serviceTalk) {
      endServiceTalk();
    } else {
      applyLayout();
      render();
    }
  }
  function chatTab(id) {
    store.chatTab = id;
    save();
    ui.chatBlocksOpen = false;
    if (id === "near") ui.chatModeSel = "near";
    if (id === "party" && chatInParty()) ui.chatModeSel = "party";
    if (id === "whisper" && (ui.chatWhisper || ui.chatReply)) { ui.chatWhisper = ui.chatWhisper || ui.chatReply; ui.chatModeSel = "whisper"; }
    ui.chatScrollDown = true;
    renderChat();
  }
  // De knop links van het typvak: Buurt → Groep → Fluisteren → Buurt (alleen wat kan).
  function cycleChatMode() {
    const order = ["near"];
    if (chatInParty()) order.push("party");
    if (ui.chatWhisper || ui.chatReply) order.push("whisper");
    const now = chatMode();
    const next = order[(order.indexOf(now) + 1) % order.length];
    if (next === "whisper") ui.chatWhisper = ui.chatWhisper || ui.chatReply;
    ui.chatModeSel = next;
    if (order.length === 1) chatNotice("Nu alleen Buurt. Groep kan in een groep; fluisteren via een naam of /f naam bericht.", "", true);
    renderChat();
  }
  // Versturen. Ook: /b (buurt), /g (groep), /f naam (fluisteren), /r (antwoord op fluisteren).
  function submitChat(quickText) {
    const fromBox = quickText === undefined;
    const raw = String(fromBox ? chatInput.value || "" : quickText).trim();
    if (!raw) return false;
    let mode = chatMode();
    let target = ui.chatWhisper;
    let text = raw;
    const command = fromBox ? /^\/(\S+)\s*([\s\S]*)$/.exec(raw) : null;
    if (command) {
      const word = command[1].toLowerCase();
      const rest = command[2] || "";
      if (["b", "s", "buurt", "say"].includes(word)) { mode = "near"; text = rest; }
      else if (["g", "p", "groep", "party"].includes(word)) { mode = "party"; text = rest; }
      else if (["f", "w", "fluister", "whisper"].includes(word)) {
        const parts = /^(\S+)\s*([\s\S]*)$/.exec(rest);
        if (!parts) { chatNotice("Zo fluister je: /f naam bericht", "error", true); return false; }
        target = { id: "", name: parts[1].slice(0, 40) };
        if (ui.chatWhisper && String(ui.chatWhisper.name || "").toLowerCase() === target.name.toLowerCase()) target = ui.chatWhisper;
        mode = "whisper";
        text = parts[2];
      } else if (["r", "antwoord", "reply"].includes(word)) {
        if (!ui.chatReply) { chatNotice("Nog niemand fluisterde naar je.", "error", true); return false; }
        target = ui.chatReply;
        mode = "whisper";
        text = rest;
      } else {
        chatNotice("Onbekend. /b = buurt, /g = groep, /f naam = fluisteren, /r = antwoord.", "error", true);
        return false;
      }
      ui.chatModeSel = mode;
      if (mode === "whisper") ui.chatWhisper = target;
      if (!text.trim()) { chatInput.value = ""; ui.sig.chat = ""; renderChat(); return false; }
    }
    if (mode === "party" && !chatInParty()) { chatNotice("Je zit niet in een groep. Kies Buurt of Fluisteren.", "error", true); return false; }
    if (mode === "whisper" && !target) { chatNotice("Kies eerst aan wie je fluistert.", "error", true); return false; }
    const payload = { channel: mode, text: text.trim() };
    if (mode === "whisper") { if (target.id) payload.toId = target.id; else payload.toName = target.name; }
    if (typeof api.chatSend !== "function" || !api.chatSend(payload)) {
      chatNotice("Geen verbinding met de server. Probeer het zo nog eens.", "error", true);
      return false;
    }
    if (fromBox) chatInput.value = "";
    ui.chatScrollDown = true;
    ui.sig.chat = "";
    renderChat();
    return true;
  }
  // Ballon boven het hoofd (alleen berichten uit Buurt), anker "self" of "player:<id>".
  function chatBubble(anchorId, text, fixedSeconds = 0) {
    const seconds = fixedSeconds > 0 ? fixedSeconds : chatRulesNow().bubbleSeconds;
    if (!(seconds > 0) || !anchorId) return;
    let bubble = ui.bubbles.get(anchorId);
    if (!bubble) {
      bubble = { el: h("div", { class: "gkBubble" }), until: 0 };
      bubbleLayer.append(bubble.el);
      ui.bubbles.set(anchorId, bubble);
    }
    bubble.el.textContent = text;
    bubble.until = performance.now() + seconds * 1000;
    if (ui.bubbles.size > 12) {
      const [firstId, first] = ui.bubbles.entries().next().value;
      first.el.remove();
      ui.bubbles.delete(firstId);
    }
  }
  function drawBubbles(now, anchors) {
    if (!ui.bubbles.size) return;
    const rect = labelRect || bubbleLayer.getBoundingClientRect();
    const byId = new Map();
    for (const anchor of anchors) byId.set(anchor.id, anchor);
    for (const [id, bubble] of ui.bubbles) {
      if (now > bubble.until) { bubble.el.remove(); ui.bubbles.delete(id); continue; }
      const anchor = byId.get(id);
      if (!anchor) { bubble.el.style.opacity = "0"; continue; }
      // Stap 8: boven een begeleide NPC staan naam en levensbalk; de ballon komt daarboven.
      const lift = anchor.entityKind === "escort" ? (store.nameWorld ? 30 : 4) : (anchor.entityKind === "self" ? store.nameSelf : store.namePlayers) ? 22 : 4;
      if (underHud(anchor.x - 100, anchor.y - lift - 56, anchor.x + 100, anchor.y - lift)) { bubble.el.style.opacity = "0"; continue; }
      bubble.el.style.opacity = String(Math.max(0, Math.min(1, (bubble.until - now) / 400)));
      bubble.el.style.transform = "translate3d(" + Math.round(anchor.x - rect.left) + "px," + Math.round(anchor.y - rect.top - lift) + "px,0) translate(-50%,-100%)";
    }
  }
  chatInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      const typed = Boolean(chatInput.value.trim());
      if (typed) submitChat();
      // Desktop, geopend met Enter: na Enter weer spelen (WASD werkt meteen). De chat blijft in het paneel staan;
      // Enter zonder tekst (of Esc) = chat dicht.
      if (ui.chatKeyOpen && !coarsePointer()) { if (typed) chatInput.blur(); else closeChat(); }
      return;
    }
    if (event.key === "Escape") { event.preventDefault(); closeChat(); }
  });
  chatInput.addEventListener("focus", function () { window.setTimeout(placeChat, 60); });
  chatInput.addEventListener("blur", function () { window.setTimeout(placeChat, 60); });
  // Knoppen in de chat pakken de focus niet af: het toetsenbord blijft open na Versturen of een snel bericht.
  chatBox.addEventListener("mousedown", function (event) {
    if (document.activeElement === chatInput && event.target && typeof event.target.closest === "function" && event.target.closest("button")) event.preventDefault();
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", function () { if (ui.chatOpen) placeChat(); });
    window.visualViewport.addEventListener("scroll", function () { if (ui.chatOpen) placeChat(); });
  }
  window.addEventListener("resize", function () { if (ui.chatOpen) placeChat(); });
  // Kevin (3-11): klik of tik je buiten de chat (in de 3D-wereld, op de kaart…), dan is het typvak los en gaan de toetsen weer naar de game.
  document.addEventListener("pointerdown", function (event) {
    if (document.activeElement !== chatInput) return;
    if (event.target && typeof event.target.closest === "function" && chatBox.contains(event.target)) return;
    chatInput.blur();
  }, true);
  // Snelle berichten (en tabjes): met de vinger schuiven kan al; met de muis slepen of het muiswiel gaat nu ook.
  function dragScroll(strip, scale = () => 1) {
    let drag = null;
    strip.addEventListener("pointerdown", function (event) {
      if (event.pointerType !== "mouse" || event.button !== 0 || strip.scrollWidth <= strip.clientWidth) return;
      drag = { x: event.clientX, left: strip.scrollLeft, moved: false, id: event.pointerId };
    });
    strip.addEventListener("pointermove", function (event) {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 6) return;
      if (!drag.moved) { drag.moved = true; try { strip.setPointerCapture(event.pointerId); } catch {} }
      strip.scrollLeft = drag.left - dx / scale();
    });
    const end = function () {
      if (drag?.moved) { strip.dataset.dragged = "1"; window.setTimeout(function () { delete strip.dataset.dragged; }, 0); }
      drag = null;
    };
    strip.addEventListener("pointerup", end);
    strip.addEventListener("pointercancel", end);
    // Na slepen telt de klik niet (anders stuur je per ongeluk een snel bericht).
    strip.addEventListener("click", function (event) { if (strip.dataset.dragged) { event.preventDefault(); event.stopPropagation(); } }, true);
    strip.addEventListener("wheel", function (event) {
      if (strip.scrollWidth <= strip.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    }, { passive: false });
  }
  dragScroll(chatQuick);
  dragScroll(chatTabs);
  function interfaceScale() {
    return Math.max(0.65, Math.min(1.3, num(store.panelScale, 1)));
  }
  function interfaceScaleControl(className = "gkScaleControl") {
    return h("label", { class: className, title: "Grootte interface" }, [
      h("input", { type: "range", min: 65, max: 130, step: 5, value: Math.round(interfaceScale() * 100),
        "data-interface-scale": "", "aria-label": "Grootte interface" }),
      h("output", { text: Math.round(interfaceScale() * 100) + "%" })
    ]);
  }
  function audioVolumeValue(key) {
    const fallback = AUDIO_VOLUMES.find(function (entry) { return entry[0] === key; })?.[3] ?? 50;
    return Math.max(0, Math.min(100, Math.round(num(store[key] ?? data().audioDefaults?.[key], fallback))));
  }
  function audioVolumeControl(key, label) {
    const value = audioVolumeValue(key);
    return h("label", { class: "gkScaleControl", title: label }, [
      h("input", { type: "range", min: 0, max: 100, step: 1, value, "data-audio-volume": key, "aria-label": label }),
      h("output", { text: value + "%" })
    ]);
  }
  function syncAudioVolumes() {
    if (typeof api.setAudioVolumes === "function") api.setAudioVolumes(Object.fromEntries(AUDIO_VOLUMES.map(function (entry) { return [entry[0], audioVolumeValue(entry[0])]; })));
  }
  // Audio A4 (Kevin 20-12): knopgeluiden. Alles van 1 klik of toets samen = 1 geluid.
  let uiSoundNext = "";
  let uiDenyAt = -1e9;
  let uiWindows = null;
  function uiSound(kind) {
    if (typeof api.uiSound !== "function") return;
    if (kind === "deny") {
      if (performance.now() - uiDenyAt < 400) return;
      uiDenyAt = performance.now();
    }
    if (uiSoundNext) { if (UI_SOUND_RANK[kind] > UI_SOUND_RANK[uiSoundNext]) uiSoundNext = kind; return; }
    uiSoundNext = kind;
    window.setTimeout(function () { const next = uiSoundNext; uiSoundNext = ""; if (next) api.uiSound(next); }, 0);
  }
  // Kevin 22-12: oppakken, level omhoog, quest klaar. Meer dingen tegelijk in je tas = 1 geluid.
  let pickupIds = null;
  function momentSound(kind) {
    if (typeof api.momentSound === "function") api.momentSound(kind);
  }
  function pickupSound(itemIds) {
    if (typeof api.momentSound !== "function") return;
    if (pickupIds) { pickupIds.push(...itemIds); return; }
    pickupIds = itemIds.slice();
    window.setTimeout(function () { const ids = pickupIds; pickupIds = null; api.momentSound("pickup", ids); }, 60);
  }
  // Gaat er een venster open of dicht (paneel, grote kaart, gesprek/winkel, post/ruil)? Vanzelf inklappen in een gevecht telt niet.
  function watchWindows() {
    const now = [store.panel === "open", Boolean(ui.bigMap), root.dataset.dock === "talk" || Boolean(ui.trade || ui.craft || ui.market), Boolean(paneView())];
    const before = uiWindows;
    uiWindows = now;
    if (!before) return;
    if (now.some(function (open, index) { return open && !before[index]; })) uiSound("open");
    else if (now.some(function (open, index) { return !open && before[index]; })) uiSound("close");
  }
  // Kevin 26-11: Lampen tegelijk (0-32, 0 = alle).
  function lampLimitValue() {
    return Math.max(0, Math.min(32, Math.round(num(store.lamps, 0))));
  }
  function lampLimitControl() {
    const value = lampLimitValue();
    return h("label", { class: "gkScaleControl", title: "Lampen tegelijk" }, [
      h("input", { type: "range", min: 0, max: 32, step: 1, value, "data-lamp-limit": "", "aria-label": "Lampen tegelijk" }),
      h("output", { text: value ? String(value) : "Alle" })
    ]);
  }
  // Kevin 30-11 (U2c): Voeten op de grond (0-30 m, 0 = uit).
  function footIkValue() {
    return Math.max(0, Math.min(30, Math.round(num(store.feet, 15))));
  }
  function footIkControl() {
    const value = footIkValue();
    return h("label", { class: "gkScaleControl", title: "Voeten op de grond" }, [
      h("input", { type: "range", min: 0, max: 30, step: 1, value, "data-foot-ik": "", "aria-label": "Voeten op de grond" }),
      h("output", { text: value ? value + " m" : "Uit" })
    ]);
  }
  // U5 (1-12): wapens en schaduw van andere spelers tot zo ver weg (0-200 m, 0 = altijd).
  function treeRangeValue() {
    return Math.max(0, Math.min(500, Math.round(num(store.objects, 0))));
  }
  function treeRangeControl() {
    const value = treeRangeValue();
    return h("label", { class: "gkScaleControl", title: "Bomen en objecten tot" }, [
      h("input", { type: "range", min: 0, max: 500, step: 10, value, "data-tree-range": "", "aria-label": "Bomen en objecten tot" }),
      h("output", { text: value ? value + " m" : "Editor" })
    ]);
  }
  // Kevin 9-12: Downloaden tot (0-500 m, 0 = zoals de editor).
  function downloadRangeValue() {
    return Math.max(0, Math.min(500, Math.round(num(store.download, 0))));
  }
  function downloadRangeControl() {
    const value = downloadRangeValue();
    return h("label", { class: "gkScaleControl", title: "Downloaden tot" }, [
      h("input", { type: "range", min: 0, max: 500, step: 10, value, "data-download-range": "", "aria-label": "Downloaden tot" }),
      h("output", { text: value ? value + " m" : "Editor" })
    ]);
  }
  function viewRangeValue() {
    return Math.max(0, Math.min(500, Math.round(num(store.view, 0))));
  }
  function viewRangeControl() {
    const value = viewRangeValue();
    return h("label", { class: "gkScaleControl", title: "Mist en zicht tot" }, [
      h("input", { type: "range", min: 0, max: 500, step: 10, value, "data-view-range": "", "aria-label": "Mist en zicht tot" }),
      h("output", { text: value ? value + " m" : "Editor" })
    ]);
  }
  function fullPlayersValue() {
    return Math.max(0, Math.min(30, Math.round(num(store.fullPlayers, 0))));
  }
  function fullPlayersControl() {
    const value = fullPlayersValue();
    return h("label", { class: "gkScaleControl", title: "Spelers volledig" }, [
      h("input", { type: "range", min: 0, max: 30, step: 1, value, "data-full-players": "", "aria-label": "Spelers volledig" }),
      h("output", { text: value ? String(value) : "Editor" })
    ]);
  }
  function tagScaleValue() {
    return Math.max(25, Math.min(200, Math.round(num(store.tagScale, 100))));
  }
  function tagScaleControl() {
    const value = tagScaleValue();
    return h("label", { class: "gkScaleControl", title: "Taggrootte; 100% = editorstandaard" }, [
      h("input", { type: "range", min: 25, max: 200, step: 5, value, "data-tag-scale": "", "aria-label": "Taggrootte" }),
      h("output", { text: value + "%" })
    ]);
  }
  function shadowRangeValue() {
    return Math.max(0, Math.min(100, Math.round(num(store.shadow, 20))));
  }
  function shadowRangeControl() {
    const value = shadowRangeValue();
    return h("label", { class: "gkScaleControl", title: "Schaduw tot" }, [
      h("input", { type: "range", min: 0, max: 100, step: 5, value, "data-shadow-range": "", "aria-label": "Schaduw tot" }),
      h("output", { text: value ? value + " m" : "Uit" })
    ]);
  }
  function gearRangeValue() {
    return Math.max(0, Math.min(200, Math.round(num(store.gearRange, 40))));
  }
  function gearRangeControl() {
    const value = gearRangeValue();
    return h("label", { class: "gkScaleControl", title: "Wapens van anderen tot" }, [
      h("input", { type: "range", min: 0, max: 200, step: 10, value, "data-gear-range": "", "aria-label": "Wapens van anderen tot" }),
      h("output", { text: value ? value + " m" : "Altijd" })
    ]);
  }
  function realLampValue() {
    return Math.max(0, Math.min(4, Math.round(num(store.realLamps, 3))));
  }
  function realLampControl() {
    const value = realLampValue();
    return h("label", { class: "gkScaleControl", title: "Echte lampen" }, [
      h("input", { type: "range", min: 0, max: 4, step: 1, value, "data-real-lamps": "", "aria-label": "Echte lampen" }),
      h("output", { text: String(value) })
    ]);
  }
  function applyInterfaceScale() {
    root.style.setProperty("--gk-interface-scale", String(interfaceScale()));
    for (const input of root.querySelectorAll("[data-interface-scale]")) {
      input.value = String(Math.round(interfaceScale() * 100));
      input.nextElementSibling.textContent = input.value + "%";
    }
  }
  function pinScaleControl() {
    const drag = ui.scaleDrag;
    if (!drag || !drag.control.isConnected) return;
    const control = drag.control;
    // Compenseer alleen deze bediening; de rest van de interface blijft live schalen.
    control.style.zoom = String(drag.scale / interfaceScale());
    control.style.transform = "none";
    const rect = control.getBoundingClientRect();
    control.style.transform = "translate(" + ((drag.rect.left - rect.left) / drag.scale) + "px, " + ((drag.rect.top - rect.top) / drag.scale) + "px)";
  }
  root.addEventListener("pointerdown", function (event) {
    if (!event.target.matches("[data-interface-scale]") || event.button !== 0 || ui.scaleDrag) return;
    const control = event.target.parentElement;
    const drag = { control, rect: control.getBoundingClientRect(), scale: interfaceScale(), frame: 0 };
    ui.scaleDrag = drag;
    control.style.display = "flex";
    control.style.zIndex = "10";
    control.style.position = "relative";
    const tick = function () {
      pinScaleControl();
      drag.frame = requestAnimationFrame(tick);
    };
    const finish = function (end) {
      if (end.pointerId !== event.pointerId) return;
      cancelAnimationFrame(drag.frame);
      ui.scaleDrag = null;
      for (const property of ["zoom", "transform", "display", "z-index", "position"]) control.style.removeProperty(property);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    tick();
  });
  // Pictogramacties behouden hun uitleg voor toetsenbord, aanraken en schermlezers.
  function compactAction(button, fallback = "check-mark") {
    const label = button.title || button.textContent.trim();
    button.title = label;
    button.setAttribute("aria-label", label);
    button.dataset.label = label;
    button.classList.add("gkIconAction");
    for (const node of Array.from(button.childNodes)) {
      if (node.nodeType === 3) node.remove();
    }
    if (!button.querySelector(".gkIco")) button.prepend(ico(fallback, "plain"));
    return button;
  }

  // Grootte van het hele paneel. De CSS-standaard blijft gelden totdat de speler de rand versleept.
  function panelSizeBounds(vertical) {
    const total = vertical ? root.clientHeight : root.clientWidth;
    const wantedMin = (vertical ? 160 : 220) * interfaceScale();
    const min = Math.min(wantedMin, Math.max(1, total));
    return { min, max: Math.max(min, total - 64) };
  }
  // Kevin 12-11: ook met alleen het gesprek/de chat open (paneel "dock") blijft het schuifje er.
  // Staand heeft dat eigen hoogte (panelDockHeight), zodat het niet je tas-hoogte overneemt.
  function panelSizeKey(vertical) {
    return !vertical ? "panelWidth" : root.dataset.panel === "dock" ? "panelDockHeight" : "panelHeight";
  }
  function applyPanelSize() {
    const vertical = (root.dataset.orient || orient()) === "port";
    const key = panelSizeKey(vertical);
    const property = !vertical ? "--gk-panel-w" : key === "panelDockHeight" ? "--gk-dock-h" : "--gk-panel-h";
    const saved = num(store[key]);
    panelResize.setAttribute("aria-orientation", vertical ? "horizontal" : "vertical");
    if (saved > 0) {
      const bounds = panelSizeBounds(vertical);
      const size = Math.round(Math.max(bounds.min, Math.min(bounds.max, saved)));
      root.style.setProperty(property, (size / interfaceScale()) + "px");
      panelResize.setAttribute("aria-valuemin", String(bounds.min));
      panelResize.setAttribute("aria-valuemax", String(bounds.max));
      panelResize.setAttribute("aria-valuenow", String(size));
    } else {
      root.style.removeProperty(property);
      panelResize.removeAttribute("aria-valuemin");
      panelResize.removeAttribute("aria-valuemax");
      panelResize.removeAttribute("aria-valuenow");
    }
  }
  panelResize.addEventListener("pointerdown", function (event) {
    if (event.button > 0 || (root.dataset.panel !== "open" && root.dataset.panel !== "dock")) return;
    event.preventDefault();
    try { panelResize.setPointerCapture(event.pointerId); } catch {}
    panelResize.classList.add("gkOn");
    const vertical = root.dataset.orient === "port";
    const sizeKey = panelSizeKey(vertical);
    const start = vertical ? event.clientY : event.clientX;
    const edge = panel.getBoundingClientRect();
    let moved = false;
    const move = function (moveEvent) {
      const point = vertical ? moveEvent.clientY : moveEvent.clientX;
      if (!moved && Math.abs(point - start) < 4) return;
      moved = true;
      const bounds = panelSizeBounds(vertical);
      const wanted = vertical ? edge.bottom - moveEvent.clientY : edge.right - moveEvent.clientX;
      store[sizeKey] = Math.round(Math.max(bounds.min, Math.min(bounds.max, wanted)));
      applyPanelSize();
      padGrids();
    };
    const up = function () {
      const now = performance.now();
      if (!moved && now - num(ui.panelResizeTapAt) < 400) store[sizeKey] = null;
      ui.panelResizeTapAt = moved ? 0 : now;
      applyPanelSize();
      panelResize.classList.remove("gkOn");
      panelResize.removeEventListener("pointermove", move);
      panelResize.removeEventListener("pointerup", up);
      panelResize.removeEventListener("pointercancel", up);
      save();
      padGrids();
    };
    panelResize.addEventListener("pointermove", move);
    panelResize.addEventListener("pointerup", up);
    panelResize.addEventListener("pointercancel", up);
  });
  // Kevin (3-11): het schuifje tussen boven (tabblad) en onder (chat/gesprek). Standaard 50/50; wat je kiest wordt onthouden.
  function applySplit() {
    const low = Math.max(0.2, Math.min(0.8, num(store.dockSplit, 0.5)));
    root.style.setProperty("--gk-split-low", String(low));
    root.style.setProperty("--gk-split-top", String(1 - low));
  }
  applySplit();
  splitBar.addEventListener("pointerdown", function (event) {
    if (event.button > 0) return;
    event.preventDefault();
    try { splitBar.setPointerCapture(event.pointerId); } catch {}
    splitBar.classList.add("gkOn");
    const startY = event.clientY;
    let moved = false;
    const move = function (moveEvent) {
      if (!moved && Math.abs(moveEvent.clientY - startY) < 4) return;
      moved = true;
      const box = panelBody.getBoundingClientRect();
      const bar = splitBar.getBoundingClientRect().height;
      const room = box.height - bar;
      if (room <= 0) return;
      store.dockSplit = Math.round(Math.max(0.2, Math.min(0.8, (box.bottom - moveEvent.clientY - bar / 2) / room)) * 100) / 100;
      applySplit();
    };
    const up = function () {
      // Dubbel tikken of dubbelklikken (zonder slepen) = weer precies half om half.
      const now = performance.now();
      if (!moved && now - num(ui.splitTapAt) < 400) store.dockSplit = 0.5;
      ui.splitTapAt = moved ? 0 : now;
      applySplit();
      splitBar.classList.remove("gkOn");
      splitBar.removeEventListener("pointermove", move);
      splitBar.removeEventListener("pointerup", up);
      splitBar.removeEventListener("pointercancel", up);
      save();
      padGrids();
    };
    splitBar.addEventListener("pointermove", move);
    splitBar.addEventListener("pointerup", up);
    splitBar.addEventListener("pointercancel", up);
  });

  // Kevin 11-11: "+20 XP" blijft een paar seconden bij de balk staan (en telt op als er snel meer bijkomt).
  function showXpGain(amount) {
    const now = performance.now();
    ui.xpGain = now - ui.xpGainAt < 6000 ? ui.xpGain + amount : amount;
    ui.xpGainAt = now;
    xpGain.textContent = "+" + fmt(ui.xpGain) + " XP";
    xpGain.hidden = false;
    xp.classList.add("gkXpUp");
    window.clearTimeout(ui.xpGainTimer);
    window.clearTimeout(ui.xpGlowTimer);
    ui.xpGlowTimer = window.setTimeout(function () { xp.classList.remove("gkXpUp"); }, 900);
    ui.xpGainTimer = window.setTimeout(function () { xpGain.hidden = true; ui.xpGain = 0; }, 6000);
  }

  // Kevin 11-11: wat kwam er in de tas bij? Werkt voor buit, oppakken, verzamelen, kopen en questbeloningen.
  function trackLoot(d) {
    // Een ander character heeft een andere tas: opnieuw beginnen, geen melding en geen oppakgeluid.
    const who = String(d.s03?.playerId || "") + "|" + String(d.s03?.characterId || "");
    if (ui.lootWho !== who) { ui.lootWho = who; ui.lootSeen = null; }
    const now = new Map();
    for (const entry of d.s03?.inventory?.items || []) {
      const key = entry.kind === "instance" ? "inst:" + entry.instanceId : "stack:" + entry.itemId;
      now.set(key, { itemId: entry.itemId, qty: entry.kind === "stack" ? num(entry.quantity, 1) : 1 });
    }
    if (!ui.lootSeen) { ui.lootSeen = now; return; }
    const gained = [];
    for (const [key, row] of now) {
      const before = ui.lootSeen.get(key);
      const delta = row.qty - (before ? before.qty : 0);
      if (delta <= 0) continue;
      ui.newKeys.add(key);
      gained.push({ itemId: row.itemId, qty: delta });
    }
    for (const key of Array.from(ui.newKeys)) if (!now.has(key)) ui.newKeys.delete(key);
    ui.lootSeen = now;
    if (gained.length) pickupSound(gained.map(function (row) { return row.itemId; }));
    // Herstel 4: laat het kaartje "In je tas" het al zien, dan geen extra melding linksonder.
    const loot = d.s03?.loot || null;
    const flashing = num(loot?.showSeconds, 3) > 0 && (Array.isArray(loot?.recent) ? loot.recent : []).some(function (entry) { return !ui.lootFlashSeen || !ui.lootFlashSeen.has(entry.id); });
    if (gained.length && !flashing) {
      const names = gained.slice(0, 3).map(function (row) {
        return (catalogItem(row.itemId)?.displayName || row.itemId) + (row.qty > 1 ? " ×" + row.qty : "");
      });
      toast("In je tas: " + names.join(", ") + (gained.length > 3 ? " en meer" : ""), { icon: "knapsack", ms: 4000 });
    }
    updateNewBadge();
  }

  function updateNewBadge() {
    const count = ui.newKeys.size;
    bagActNew.hidden = count <= 0;
    bagActNew.textContent = count > 9 ? "9+" : String(count);
  }

  // Je hebt de tas gezien: de stempels en de teller gaan weg.
  function bagSeen() {
    if (!ui.bagWasOpen) return;
    ui.bagWasOpen = false;
    if (!ui.newKeys.size) return;
    ui.newKeys.clear();
    updateNewBadge();
    ui.sig.sheet = "";
  }

  function floatText(anchor, text, tone) {
    const node = h("span", { class: "gkFloat " + tone, text });
    anchor.append(node);
    window.setTimeout(function () { node.remove(); }, 1150);
  }
  // ---- Healing (2-11): zwevende getallen boven spelers en vijanden ----
  function floatsOn() {
    return has("float_numbers_hud") && store.floatNums !== false;
  }
  function worldFloat(anchorId, text, tone) {
    if (!floatsOn() || !anchorId) return;
    const now = performance.now();
    const same = floats.filter(function (entry) { return entry.id === anchorId && now - entry.born < 400; }).length;
    const el = h("span", { class: "gkFx gkFx--" + tone, text: String(text) });
    fxLayer.append(el);
    floats.push({ id: String(anchorId), el, born: now, shift: (same % 3 - 1) * 14, x: null, y: null });
    if (floats.length > 40) floats.shift().el.remove();
  }
  function drawFloats(now, anchors) {
    if (!floats.length) return;
    const byId = new Map();
    for (const anchor of anchors) byId.set(anchor.id, anchor);
    const rect = labelRect || fxLayer.getBoundingClientRect();
    for (let index = floats.length - 1; index >= 0; index -= 1) {
      const entry = floats[index];
      const age = now - entry.born;
      if (age > 1200) { entry.el.remove(); floats.splice(index, 1); continue; }
      const anchor = byId.get(entry.id);
      if (anchor) { entry.x = anchor.x - rect.left; entry.y = anchor.y - rect.top; }
      if (entry.x === null) { entry.el.style.opacity = "0"; continue; }
      const rise = 14 + age / 1200 * 34;
      entry.el.style.opacity = String(Math.max(0, Math.min(1, (1200 - age) / 400)));
      entry.el.style.transform = "translate3d(" + Math.round(entry.x + entry.shift) + "px," + Math.round(entry.y - rise) + "px,0) translate(-50%,-100%)";
    }
  }

  // ---- Healing (2-11): effect-icoontjes bij het portret ----
  function effectsList(now) {
    const list = data().s03?.effects;
    if (!Array.isArray(list)) return [];
    if (!ui.effectsBase || ui.effectsBase.list !== list) ui.effectsBase = { list, at: now };
    const passed = now - ui.effectsBase.at;
    return list.map(function (entry) { return Object.assign({}, entry, { left: num(entry.leftMs) - passed }); }).filter(function (entry) { return entry.left > 0; });
  }
  function renderEffects(now = performance.now()) {
    const list = has("effects_hud") ? effectsList(now) : [];
    effectsRow.hidden = !list.length;
    const signature = JSON.stringify(list.map(function (entry) {
      return [entry.key, entry.name, entry.good, entry.iconAssetId, entry.lines, formatDuration(entry.left), entry.left < 10000];
    }));
    if (signature === ui.effectsSig) return;
    ui.effectsSig = signature;
    const existing = new Map(Array.from(effectsRow.children).map(function (el) { return [el.dataset.effectKey, el]; }));
    const wanted = [];
    const occurrences = new Map();
    for (const entry of list) {
      const rawKey = String(entry.key || "effect");
      const occurrence = occurrences.get(rawKey) || 0;
      occurrences.set(rawKey, occurrence + 1);
      const effectKey = rawKey + ":" + occurrence;
      let el = existing.get(effectKey);
      const url = entry.iconAssetId ? api.assetUrl(entry.iconAssetId, false) : null;
      const itemId = rawKey.startsWith("item:") ? rawKey.slice(5) : null;
      const visualKey = url ? "url:" + url : itemId ? "item:" + itemId : "icon:" + (entry.good ? "sparkles" : "tombstone");
      if (!el) {
        el = h("span", { class: "gkEffect", "data-effect-key": effectKey });
        existing.set(effectKey, el);
      }
      if (el.dataset.visualKey !== visualKey) {
        // Geen eigen icoon gekozen: bij een item het plaatje van het item zelf (eigen plaatje of de thumbnail van het 3D-model).
        const pic = url ? h("img", { src: url, alt: "" }) : itemId ? itemVisual(itemId) : ico(entry.good ? "sparkles" : "tombstone");
        el.replaceChildren(pic, h("small"));
        el.dataset.visualKey = visualKey;
      }
      const duration = formatDuration(entry.left);
      const timer = el.querySelector("small");
      if (timer && timer.textContent !== duration) timer.textContent = duration;
      el.classList.toggle("gkBad", !entry.good);
      el.classList.toggle("gkEnding", entry.left < 10000);
      // Houd de browser-tooltip tijdens hover stabiel. De resterende tijd staat al zichtbaar onder het icoon;
      // een title die iedere seconde verandert laat de native tooltip steeds verdwijnen en terugkomen.
      const tip = [entry.name].concat(entry.lines || []).filter(Boolean).join("\n");
      if (el.title !== tip) el.title = tip;
      wanted.push(el);
    }
    const wantedSet = new Set(wanted);
    for (const el of Array.from(effectsRow.children)) if (!wantedSet.has(el)) el.remove();
    wanted.forEach(function (el, index) {
      const current = effectsRow.children[index] || null;
      if (current !== el) effectsRow.insertBefore(el, current);
    });
  }
  // Wachttijd per item (ms nog), ook na een herladen van de tas.
  function cooldownLeft(itemId, now = performance.now()) {
    const map = data().s03?.itemCooldowns;
    if (!map || typeof map !== "object") return 0;
    if (!ui.cdBase || ui.cdBase.map !== map) ui.cdBase = { map, at: now };
    return Math.max(0, num(map[itemId]) - (now - ui.cdBase.at));
  }
  function tickCooldowns(now) {
    for (const el of sheet.querySelectorAll("[data-cd]")) {
      const left = cooldownLeft(el.dataset.cd, now);
      const text = left > 0 ? formatDuration(left) : "";
      if (el.textContent !== text) el.textContent = text;
      el.hidden = !text;
      const button = el.closest("button[data-act='use']");
      if (button) button.disabled = left > 0 || Boolean(data().busy?.n03) ? true : false;
    }
  }
  // ---- Fase 5: vak 1 (auto-aanval), vak 2 en 3 (vaardigheden) ----
  function skillsData() { return data().s03?.skills || null; }
  function skillById(abilityId) { return (skillsData()?.list || []).find(function (entry) { return entry.abilityId === abilityId; }) || null; }
  function skillIcon(entry) { return entry?.icon || (entry?.kind === "heal" ? "healing" : "crossed-swords"); }
  function renderSlots(now = performance.now()) {
    const sk = skillsData();
    if (ui.skillSnapRef !== data().s03) { ui.skillSnapRef = data().s03; ui.skillSnapAt = now; }
    const show = has("hotbar_hud") && (sk?.list || []).length > 0;
    const mana = manaOf(data().s03);
    for (const slot of [2, 3]) {
      const u = slotUi[slot];
      u.btn.hidden = !show;
      if (!show) continue;
      const entry = skillById(sk.slots?.[slot]);
      const sig = entry ? entry.abilityId + "|" + skillIcon(entry) + "|" + entry.kind + "|" + entry.displayName : "empty";
      if (u.sig !== sig) {
        u.sig = sig;
        u.icon.replaceChildren(ico(entry ? skillIcon(entry) : "spell-book"));
        u.btn.classList.toggle("gkEmpty", !entry);
        u.btn.classList.toggle("gkHealSlot", entry?.kind === "heal");
        u.btn.title = entry ? entry.displayName + (entry.manaCost ? " (" + entry.manaCost + " mana)" : "") + " (" + slot + ")" : "Vak " + slot + " is leeg: sleep een vaardigheid uit het boek (K).";
      }
      // Wachttijd: wat de server meegaf (na opnieuw laden) of wat we net zelf startten.
      const serverReady = entry && num(entry.readyInMs) > 0 ? num(ui.skillSnapAt) + num(entry.readyInMs) : 0;
      const left = entry ? Math.max(0, Math.max(num(ui.skillReadyAt[entry.abilityId]), serverReady) - now) : 0;
      u.cd.hidden = left <= 0;
      if (left > 0) u.cd.textContent = cdText(left);
      u.btn.classList.toggle("gkIdle", !entry || left > 0 || (num(entry?.manaCost) > 0 && mana.cur < num(entry.manaCost)));
    }
    const auto = sk?.auto || null;
    const autoIcon = skillIcon(auto);
    if (ui.autoIconSig !== autoIcon) { ui.autoIconSig = autoIcon; attackIcon.replaceChildren(ico(autoIcon)); }
    attackBtn.title = (auto?.displayName || "Aanvallen") + ": auto-aanval (1)";
    attackBtn.classList.toggle("gkAuto", Boolean(data().autoAttack));
    const autoLeft = Math.max(0, num(ui.autoReadyAt) - now);
    attackCd.hidden = autoLeft <= 0;
    if (autoLeft > 0) attackCd.textContent = cdText(autoLeft);
    // U3b: schild-knop licht op zolang je blokt; de rol-knop telt zijn wachttijd af.
    const moves = typeof api.moveState === "function" ? api.moveState() : null;
    blockBtn.classList.toggle("gkOn", Boolean(moves?.blocking));
    const rollLeft = Math.max(0, num(moves?.rollWaitMs));
    rollCd.hidden = rollLeft <= 0;
    if (rollLeft > 0) rollCd.textContent = cdText(rollLeft);
    rollBtn.classList.toggle("gkIdle", rollLeft > 0 || Boolean(moves?.stunned));
  }
  // Onder 3 s met één cijfer achter de komma (1.2), daarboven hele seconden.
  function cdText(ms) {
    return ms < 3000 ? (Math.ceil(ms / 100) / 10).toFixed(1) : String(Math.ceil(ms / 1000));
  }
  function autoSwung(cooldownMs) {
    ui.autoReadyAt = performance.now() + Math.max(0, num(cooldownMs, 1500));
  }
  function useSlot(slot) {
    const sk = skillsData();
    const entry = skillById(sk?.slots?.[slot]);
    const u = slotUi[slot];
    u.btn.classList.remove("gkFlash");
    void u.btn.offsetWidth;
    u.btn.classList.add("gkFlash");
    ui.combatAt = performance.now();
    if (!entry) { toast("Vak " + slot + " is leeg: zet er een vaardigheid op in het boek.", { icon: "spell-book", ms: 2500, deny: true }); openTab("skills"); return; }
    const mana = manaOf(data().s03);
    if (num(entry.manaCost) > 0 && mana.cur < num(entry.manaCost)) { toast("Te weinig mana.", { icon: "water-drop", ms: 2000, deny: true }); return; }
    if (performance.now() < num(ui.skillReadyAt[entry.abilityId])) return;
    ui.skillReadyAt[entry.abilityId] = performance.now() + num(entry.cooldownMs, 1500);
    // MMO (3-11): gekozen teamlid (tik linksboven); anders kiest de server de meest gewonde speler in de buurt.
    let targetId = null;
    if (entry.kind === "heal") {
      const mate = partyMates().find(function (m) { return m.id === ui.healTarget && m.online; });
      targetId = mate ? "player:" + mate.id : null;
    }
    api.useSkill(slot, targetId, entry.kind, { rangeM: entry.rangeM, animStyle: entry.animStyle, abilityId: entry.abilityId });
  }
  // De server weigerde (te ver, muur, vergrendeld): de wachttijd op de knop mag weg.
  function skillFailed(slot) {
    const entry = skillById(skillsData()?.slots?.[slot]);
    if (entry) ui.skillReadyAt[entry.abilityId] = 0;
    renderSlots();
  }
  function putSkill(slot, abilityId) {
    const entry = skillById(abilityId);
    if (!entry) return;
    if (!entry.unlocked) { toast(entry.displayName + ": " + lockLine(entry) + ".", { icon: "padlock", ms: 2500, deny: true }); return; }
    api.run03("loadout_set", null, { slot, abilityId, skipMoveToTarget: true });
  }
  function lockLine(entry) {
    return entry?.lockText ? "vergrendeld, " + entry.lockText : "vergrendeld";
  }
  // Tik op een teamlid + genezen (oude 💚-knop): de genees-vaardigheid op vak 2 of 3.
  function heal() {
    const spell = data().s03?.healSpell || null;
    if (spell && spell.slot) useSlot(Number(spell.slot));
  }

  function hitFeedback(amount) {
    ui.lastHitAt = performance.now();
    ui.combatAt = ui.lastHitAt;
    floatText(hp, "-" + Math.round(amount), "bad");
    hp.classList.remove("gkHit");
    vignette.classList.remove("gkHitFlash");
    void hp.offsetWidth;
    hp.classList.add("gkHit");
    vignette.classList.add("gkHitFlash");
  }
  // Kevin 6-11: Quest voltooid en Level omhoog komen na elkaar, met een korte pauze. Quest voltooid eerst (de XP gaf het level).
  const CELEBRATE_GAP_MS = 700;
  function celebrate(order, ms, build) {
    ui.celebrations.push({ order, ms, build });
    ui.celebrations.sort(function (a, b) { return a.order - b.order; });
    if (ui.celebrating) return;
    ui.celebrating = true;
    // Even wachten: komen ze tegelijk binnen, dan staat Quest voltooid vooraan.
    window.setTimeout(nextCelebration, 300);
  }
  function nextCelebration() {
    const next = ui.celebrations.shift();
    if (!next) { ui.celebrating = false; return; }
    const node = next.build();
    game.append(node);
    window.setTimeout(function () { node.remove(); window.setTimeout(nextCelebration, CELEBRATE_GAP_MS); }, next.ms);
  }
  // Fase 6: level omhoog laat ook zien wat je erbij kreeg (klasse: groei per level) en welke vaardigheid nu vrij is.
  function levelUp(newLevel, oldLevel) {
    const now = performance.now();
    if (now - num(ui.levelCelebratedAt.get(newLevel), -Infinity) < 5000) return;
    ui.levelCelebratedAt.set(newLevel, now);
    const d = data();
    const from = Math.min(newLevel - 1, Math.max(1, num(oldLevel, newLevel - 1)));
    const steps = Math.max(1, newLevel - from);
    const per = d.s03?.progression?.perLevel || {};
    const gains = [];
    for (const [key, word] of [["health", "levens"], ["attackPower", "kracht"], ["armor", "pantser"], ["mana", "mana"], ["healPower", "heal-kracht"]]) {
      if (num(per[key]) > 0) gains.push("+" + Math.round(num(per[key]) * steps) + " " + word);
    }
    const fresh = (d.s03?.skills?.list || []).filter(function (skill) {
      return skill.lock !== "quest" && num(skill.unlockLevel, 1) > from && num(skill.unlockLevel, 1) <= newLevel;
    }).map(function (skill) { return skill.displayName; });
    const long = gains.length || fresh.length;
    celebrate(1, long ? 3900 : 2700, function () {
      momentSound("level");
      return h("div", { class: "gkLevelUp" + (long ? " gkLevelUpLong" : "") }, [ico("star-medal"), h("b", { text: "Level " + newLevel + "!" }),
        gains.length ? h("small", { text: gains.join("  ·  ") }) : null,
        fresh.length ? h("strong", { text: "Nieuwe vaardigheid: " + fresh.join(", ") }) : null]);
    });
    if (long) chatNotice("⭐ Level " + newLevel + "!" + (gains.length ? " " + gains.join(", ") + "." : "") + (fresh.length ? " Nieuwe vaardigheid: " + fresh.join(", ") + " (open het boek met K)." : ""), "", true);
  }

  // Kevin 6-11: quest gehaald. Groot en goud zoals level omhoog, met de naam, het einde (na een keuze) en wat je kreeg.
  function questDone(info) {
    const title = String(info?.title || "");
    if (!title) return;
    const questId = String(info?.questId || "");
    const now = performance.now();
    if (questId && now - num(ui.questCelebratedAt.get(questId), -Infinity) < 5000) return;
    if (questId) ui.questCelebratedAt.set(questId, now);
    const rewards = (Array.isArray(info.rewards) ? info.rewards : []).map(String).slice(0, 6);
    celebrate(0, 4300, function () {
      momentSound("quest");
      return h("div", { class: "gkQuestDone", role: "status" }, [
        h("div", { class: "gkQuestDoneRays" }),
        ico("star-medal"),
        h("b", { text: "Quest voltooid!" }),
        h("strong", { text: title }),
        info.ending ? h("small", { text: "🏁 " + String(info.ending) }) : null,
        rewards.length ? h("span", { class: "gkQuestDoneRewards", text: rewards.join("  ·  ") }) : null
      ]);
    });
    chatNotice("🏆 Quest voltooid: " + title + (rewards.length ? " (" + rewards.join(", ") + ")" : ""), "", true, questId);
  }

  // Quest Builder stap 8: wat een NPC zegt die je begeleidt: een ballon boven zijn hoofd (8 s) en een regel in de chat.
  // bubbleOnly (Werkbank Fase 10): een praatje van een NPC komt alleen als ballon, niet ook in de chat.
  function npcSay(anchorId, text, name = "", bubbleOnly = false) {
    const message = String(text || "").trim();
    if (!message || !anchorId) return;
    chatBubble(anchorId, message, bubbleOnly ? 6 : 8);
    if (!bubbleOnly) chatNotice((name ? String(name) + ": " : "") + message, "", true);
  }

  // Quest Builder stap 5: Bericht in beeld (Als → Dan). Groot in het midden, kort, en ook in de chat.
  function questBanner(text, title, questId = "") {
    const message = String(text || "");
    if (!message) return;
    for (const old of game.querySelectorAll(".gkQuestBanner")) old.remove();
    const node = h("div", { class: "gkQuestBanner", role: "status" }, [ico("scroll-unfurled"),
      h("div", { class: "gkQuestBannerText" }, [title ? h("small", { text: String(title) }) : null, h("b", { text: message })])]);
    game.append(node);
    window.setTimeout(function () { node.remove(); }, 5200);
    chatNotice((title ? String(title) + ": " : "") + message, "", true, String(questId || ""));
  }

  // Werkbank Fase 10: bij binnenkomst van een deelgebied de naam groot in beeld, met de zin uit de editor eronder.
  function areaTitle(name, text = "") {
    const title = String(name || "").trim();
    if (!title) return;
    for (const old of game.querySelectorAll(".gkAreaTitle")) old.remove();
    const line = String(text || "").trim();
    const node = h("div", { class: "gkAreaTitle", role: "status" }, [h("b", { text: title }), line ? h("span", { text: line }) : null]);
    game.append(node);
    window.setTimeout(function () { node.remove(); }, 6200);
    chatNotice("Je bent nu in " + title + (line ? ": " + line : ""), "", true);
  }

  function toast(text, options = {}) {
    const entry = { id: Math.random().toString(36).slice(2), text: String(text || ""), tone: options.tone || "info", icon: options.icon || "info" };
    if (!entry.text) return;
    if (entry.tone === "error" || options.deny) uiSound("deny");
    ui.toasts = ui.toasts.filter(function (other) { return other.text !== entry.text; }).concat(entry).slice(-2);
    if (!options.sticky) window.setTimeout(function () { ui.toasts = ui.toasts.filter(function (other) { return other !== entry; }); renderToasts(); }, options.ms || 4500);
    renderToasts();
  }
  function renderToasts() {
    const notice = data().notice;
    const shown = [];
    if (notice?.text && notice.action !== "node03:respawn") shown.push({ id: "notice", text: notice.text, tone: notice.tone || "info", dismiss: notice.dismissible !== false && notice.tone === "error" });
    for (const entry of ui.toasts) shown.push(entry);
    const signature = JSON.stringify(shown.map(function (entry) { return [entry.id, entry.text, entry.tone]; }));
    if (ui.sig.toasts === signature) return;
    ui.sig.toasts = signature;
    // Een foutmelding van de game of server (te ver weg, geen geld): 1 keer Kan niet.
    const denied = shown[0]?.id === "notice" && shown[0].tone === "error" ? shown[0].text : "";
    if (denied && denied !== ui.deniedNotice) uiSound("deny");
    ui.deniedNotice = denied;
    toasts.replaceChildren(...shown.map(function (entry) {
      const icon = entry.tone === "error" ? "cancel" : entry.icon || (entry.tone === "warning" ? "info" : "info");
      return h("div", { class: "gkToast " + entry.tone }, [ico(icon, entry.tone === "error" ? "blood" : null), h("span", { text: entry.text }),
        entry.dismiss ? h("button", { type: "button", "data-act": "toast-close", title: "Sluiten" }, [ico("cancel")]) : null]);
    }));
  }

  function renderDeath() {
    const dead = Boolean(data().defeated);
    const signature = dead ? "dead" : "";
    if (ui.sig.death === signature) return;
    ui.sig.death = signature;
    death.hidden = !dead;
    if (dead) {
      death.replaceChildren(h("div", { class: "gkDeathCard" }, [ico("tombstone"), h("strong", { text: "Je bent verslagen" }),
        h("button", { type: "button", class: "gkBtn gkGo", "data-act": "respawn" }, [ico("heart-plus", "plain"), "Opnieuw beginnen"])]));
    }
  }

  // Kevin 5-11: het verhaal van een quest die niet bij een NPC begint staat in het gespreksvenster.
  // Brief: klik op de brief in de tas = de brief in het gesprek met de knop Quest accepteren.
  // Gebied of vanzelf: de quest is al begonnen = het verhaal in het gesprek met Op pad!. Daarna Menu > Quests bij die quest.
  const STORY_LOOK = { item: ["Brief", "scroll-unfurled"], area: ["In de buurt", "position-marker"], auto: ["Nieuwe opdracht", "star-medal"], lore: ["Verhaal", "open-book"] };
  // Het losse quest:completed-bericht kan bij een korte reconnect gemist worden.
  // De queststand is daarom de betrouwbare terugval. Bij de eerste stand na laden
  // tonen we niets ouds; alleen een nieuwe overgang naar voltooid krijgt de medaille.
  function watchQuestCompletions() {
    const completed = data().s04?.quests?.completed;
    if (!Array.isArray(completed)) return;
    const next = new Set(completed.map(function (quest) {
      return String(quest?.questId || "") + "|" + String(quest?.completedAt || "");
    }));
    if (ui.completedQuestKeys) {
      for (const quest of completed) {
        const key = String(quest?.questId || "") + "|" + String(quest?.completedAt || "");
        if (!quest?.questId || ui.completedQuestKeys.has(key)) continue;
        questDone({ questId: quest.questId, title: quest.displayName || quest.questId, rewards: [] });
      }
    }
    ui.completedQuestKeys = next;
  }
  function watchQuestStarts() {
    const active = data().s04?.quests?.active;
    if (!Array.isArray(active)) return;
    const ids = new Set(active.map(function (quest) { return quest.questId; }));
    // Bij de eerste stand na het laden niet (die quests liepen al).
    if (ui.storyKnown) {
      for (const quest of active) {
        if (!ui.storyKnown.has(quest.questId) && (quest.startMode === "area" || quest.startMode === "auto") && !ui.storyQueue.includes(quest.questId)) ui.storyQueue.push(quest.questId);
      }
    }
    ui.storyKnown = ids;
    ui.storyQueue = ui.storyQueue.filter(function (id) { return ids.has(id); });
    if (ui.focusQuest) {
      const id = ui.focusQuest.questId;
      if (ids.has(id)) { ui.focusQuest = null; ui.storyQueue = ui.storyQueue.filter(function (other) { return other !== id; }); showQuest(id); }
      else if (performance.now() > ui.focusQuest.until) ui.focusQuest = null;
    }
    if (!ui.story && ui.storyQueue.length) ui.story = { kind: "started", questId: ui.storyQueue.shift() };
  }
  function storyView() {
    const story = ui.story;
    const active = data().s04?.quests?.active || [];
    // Werkbank Fase 10 (10b): een verhaal lezen (grafsteen, boek, bord); ook later opnieuw uit het kennisboek.
    if (story?.kind === "lore") {
      const entry = (data().lore || {})[story.loreId];
      if (!entry) return null;
      return { mode: "lore", questId: story.loreId, itemId: "", displayName: entry.title || "Verhaal", description: entry.text || "", imageAssetId: null,
        small: (entry.category || "Verhalen") + (story.first ? " · nieuw in je kennisboek" : ""), goals: [], afterQuest: null,
        button: story.fromBook ? ["talk-close", "Sluiten", "check-mark"] : ["story-lore-book", "Naar het kennisboek", "open-book"] };
    }
    if (story?.kind === "letter") {
      const reads = catalogItem(story.itemId)?.reads;
      if (!reads) return null;
      const running = active.some(function (quest) { return quest.questId === reads.questId; });
      return { mode: "item", questId: reads.questId, itemId: story.itemId, displayName: reads.displayName, description: reads.description, imageAssetId: reads.imageAssetId,
        goals: reads.goals || [], afterQuest: null, button: running ? ["story-open", "Naar quest", "scroll-unfurled"] : ["story-accept", "Quest accepteren", "check-mark"] };
    }
    const quest = story ? active.find(function (entry) { return entry.questId === story.questId; }) : null;
    if (!quest) return null;
    return { mode: STORY_LOOK[quest.startMode] ? quest.startMode : "auto", questId: quest.questId, itemId: "", displayName: quest.displayName, description: quest.description || "",
      imageAssetId: quest.imageAssetId, afterQuest: quest.afterQuest || null, button: ["story-open", "Op pad!", "check-mark"],
      goals: (quest.activeStep?.objectives || []).filter(function (objective) { return objective.needed !== false; }).map(function (objective) { return objective.displayName || objective.objectiveType; }) };
  }
  function renderStoryTalk(view) {
    const busy = Boolean(data().busy?.n03);
    const signature = JSON.stringify(["story", root.dataset.mode, root.dataset.dock, view, busy]);
    if (ui.sig.talk === signature) return;
    ui.sig.talk = signature;
    talk.hidden = root.dataset.mode !== "talk" || root.dataset.dock !== "talk";
    talk.classList.remove("gkTalk--service");
    const look = STORY_LOOK[view.mode];
    const art = api.assetUrl(view.imageAssetId, false);
    talk.classList.add("gkTalk--story");
    talk.replaceChildren(h("div", { class: "gkStoryCard gkStory--" + view.mode, "aria-label": view.displayName }, [
      h("div", { class: "gkStoryToolbar" }, [
        h("div", { class: "gkStoryArt" }, [art ? h("img", { src: art, alt: "" }) : ico(look[1])]),
        h("div", { class: "gkStoryHead" }, [h("strong", { text: view.displayName }),
          view.afterQuest ? h("em", null, [ico("check-mark"), view.afterQuest + " afgerond"]) : null]),
        view.button[0] !== "talk-close" ? compactAction(h("button", { type: "button", class: "gkBtn gkGo", "data-act": view.button[0], "data-id": view.questId, "data-item": view.itemId,
          disabled: busy && view.button[0] === "story-accept" ? true : null }, [ico(view.button[2], "plain"), view.button[1]])) : null,
        h("button", { type: "button", class: "gkClose", "data-act": "talk-close", title: "Sluiten (Esc)", "aria-label": "Sluiten" }, [ico("cancel")])
      ]),
      h("div", { class: "gkStoryContent" }, [
        view.description ? h("div", { class: "gkStoryText", text: view.description }) : null,
        view.goals.length ? h("div", { class: "gkStoryGoals" }, view.goals.map(function (goal) { return h("span", { text: goal }); })) : null
      ])
    ]));
  }

  function closeStory() {
    ui.story = null;
    applyLayout();
    render();
  }
  // Menu > Quests open, bij deze quest (even oplichten).
  function showQuest(questId) {
    ui.story = null;
    store.item = null;
    store.tab = "quests";
    ui.combatAt = -1e9;
    setPanel("open");
    window.requestAnimationFrame(function () {
      const card = Array.from(sheet.querySelectorAll("[data-quest]")).find(function (node) { return node.dataset.quest === questId; });
      if (!card) return;
      card.scrollIntoView({ block: "nearest" });
      card.classList.add("gkFlash");
      window.setTimeout(function () { card.classList.remove("gkFlash"); }, 1600);
    });
  }

  // Gezicht, tekst, gesprekskeuzes én winkel/werkplaats blijven in hetzelfde onderdeel Gesprek.
  function renderTalk() {
    talk.classList.toggle("gkTalk--story", Boolean(ui.story && !data().dialogue && !ui.serviceTalk && !ui.trade && !ui.craft && !ui.market));
    const d = data();
    if (ui.story && !d.dialogue && !ui.serviceTalk && !ui.trade && !ui.craft && !ui.market) {
      const view = storyView();
      if (view) { renderStoryTalk(view); return; }
      ui.story = null;
      applyLayout();
    }
    const activeVendor = ui.trade ? api.vendor(ui.trade.vendorId) : null;
    const activeStation = ui.craft ? api.station(ui.craft.stationId) : null;
    const activeMarket = ui.market ? marketAccess(ui.market.marketId) : null;
    const dialogue = d.dialogue || (ui.serviceTalk ? { dialogueId: "", entryId: "", speakerName: ui.serviceTalk.name, text: "Wat kan ik voor je doen?", choices: [], targetRef: "" }
      : activeVendor ? { dialogueId: "", entryId: "", speakerName: activeVendor.label || activeVendor.displayName || "Winkel", text: "Wat kan ik voor je doen?", choices: [], targetRef: "" }
        : activeStation ? { dialogueId: "", entryId: "", speakerName: activeStation.label || "Werkplaats", text: "Wat wil je maken?", choices: [], targetRef: "" }
          : activeMarket ? { dialogueId: "", entryId: "", speakerName: activeMarket.label || "Markt", text: "Wat wil je kopen of verkopen?", choices: [], targetRef: "" } : null);
    const npcId = String(dialogue?.targetRef || "").replace(/^target\.npc\./, "");
    // Winkel en werkplaats van deze NPC: via de NPC-kaart, of (oude NPC's) wat er op dezelfde plek staat.
    const extra = d.dialogue ? (ui.talkFor === String(d.dialogue.dialogueId || "") ? ui.talkServices : []) : (ui.serviceTalk?.services || []);
    const pick = function (kind) {
      const found = extra.find(function (entry) { return entry.kind === kind; });
      return found ? (kind === "vendor" ? api.vendor(found.id) : kind === "market" ? marketAccess(found.id) : api.station(found.id)) : null;
    };
    const vendor = activeVendor || (dialogue && has("vendor_hud") ? api.vendor("vendor." + npcId) || pick("vendor") : null);
    const station = activeStation || (dialogue && has("crafting_hud") ? api.station("station." + npcId) || pick("station") : null);
    // Fase 8 herstel: een NPC met "Markt" aan heeft de keuze Markt (zolang de markt open is in Instellingen > Handel).
    const market = activeMarket || (dialogue && marketOpen() ? marketAccess("market." + npcId) || pick("market") : null);
    const serviceParts = ui.trade
      ? [ui.trade, vendor, d.s03?.inventory, d.s03?.currencies, d.s03?.catalog, d.busy?.n05, d.dayNight?.isDay]
      : ui.craft ? [ui.craft, station, d.s03?.inventory, d.s03?.currencies, d.s03?.catalog, d.s05?.crafting?.jobs, d.busy?.n05]
        : ui.market ? [ui.market, market, d.s05?.market, d.s03?.currencies, d.s03?.catalog, d.busy?.n05, ui.sure] : [];
    const signature = dialogue ? JSON.stringify([root.dataset.mode, root.dataset.dock, dialogue.speakerName, dialogue.dialogueId, dialogue.entryId, dialogue.text,
      (dialogue.choices || []).map(function (c) { return c.choiceId; }), vendor?.vendorId || "", station?.stationId || "", market?.marketAccessId || "", d.busy?.n04, store.item, serviceParts]) : "";
    if (ui.sig.talk === signature) return;
    ui.sig.talk = signature;
    talk.hidden = !dialogue || root.dataset.mode !== "talk" || root.dataset.dock !== "talk";
    if (!dialogue) { talk.classList.remove("gkTalk--service"); talk.replaceChildren(); return; }
    const serviceActive = Boolean(ui.trade || ui.craft || ui.market);
    const oldBody = talk.querySelector(".gkTalkService .gkBody, .gkTalkService .gkCraftList");
    const oldTop = talk.querySelector(".gkTalkService .gkSplitTop");
    const bodyScroll = oldBody ? oldBody.scrollTop : 0;
    const topScroll = oldTop ? oldTop.scrollTop : 0;
    const faceUrl = api.npcFaceUrl(dialogue.targetRef) || (ui.serviceTalk?.face || null);
    const choices = h("div", { class: "gkChoices" });
    const list = Array.isArray(dialogue.choices) ? dialogue.choices : [];
    const closing = list.filter(function (c) { return c.action === "close" && !c.nextEntryRef; });
    const normal = list.filter(function (c) { return !closing.includes(c); });
    if (!serviceActive) for (const choice of normal) choices.append(choiceButton(choice));
    if (vendor) choices.append(h("button", { type: "button", class: "gkChoice gkChoice--service" + (ui.trade ? " gkOn" : ""), "data-act": "service", "data-kind": "vendor", "data-id": vendor.vendorId }, [ico("shop"), "Handelen"]));
    if (station) choices.append(h("button", { type: "button", class: "gkChoice gkChoice--service" + (ui.craft ? " gkOn" : ""), "data-act": "service", "data-kind": "station", "data-id": station.stationId }, [ico("anvil-impact"), "Maken"]));
    if (market) choices.append(h("button", { type: "button", class: "gkChoice gkChoice--service" + (ui.market ? " gkOn" : ""), "data-act": "service", "data-kind": "market", "data-id": market.marketAccessId }, [ico("scales"), "Markt"]));
    if (serviceActive) choices.append(h("button", { type: "button", class: "gkChoice", "data-act": "service-back" }, [ico("hand"), "Terug naar gesprek"]));
    else for (const choice of closing) choices.append(choiceButton(choice));
    const intro = h("div", { class: "gkTalkIntro" }, [
      h("div", { class: "gkTalkFace" }, [faceUrl ? h("img", { src: faceUrl, alt: "" }) : ico("talk")]),
      h("div", { class: "gkTalkBody" }, [
        h("div", { class: "gkTalkHead" }, [h("strong", { text: dialogue.speakerName || dialogue.displayName || "" }),
          h("button", { type: "button", class: "gkClose", "data-act": "talk-close", title: "Sluiten (Esc)" }, [ico("cancel")])]),
        h("div", { class: "gkTalkText", text: dialogue.text || "" }),
        choices
      ])
    ]);
    const serviceView = serviceActive ? h("section", { class: "gkTalkService" }, ui.trade ? sheetTrade() : ui.craft ? sheetCraft() : sheetMarket()) : null;
    talk.classList.toggle("gkTalk--service", serviceActive);
    keepFocus(function () { talk.replaceChildren(...[intro, serviceView].filter(Boolean)); });
    const nextBody = talk.querySelector(".gkTalkService .gkBody, .gkTalkService .gkCraftList");
    const nextTop = talk.querySelector(".gkTalkService .gkSplitTop");
    if (nextBody) nextBody.scrollTop = bodyScroll;
    if (nextTop) nextTop.scrollTop = topScroll;
    padGrids();
    function choiceButton(choice) {
      const id = String(choice.choiceId || "");
      const icon = id.startsWith("choice.ask.") || id.startsWith("quest.ask|") ? "scroll-unfurled" : id.startsWith("quest.pick|") ? "check-mark" : id.startsWith("choice.done.") || id.startsWith("choice.accept.") ? "check-mark"
        : choice.action === "close" ? "hand" : "talk";
      return h("button", { type: "button", class: "gkChoice", "data-act": "choice", "data-id": id, disabled: d.busy?.n04 ? true : null }, [ico(icon), stripEmoji(choice.label) || "Verder"]);
    }
  }

  function renderRail() {
    const p = root.dataset.panel;
    const m = root.dataset.mode;
    const tabs = visibleTabs();
    if (!TABS.some(function (tab) { return tab.id === store.tab && (!tab.module || has(tab.module)); })) store.tab = tabs[0]?.id || "bag";
    const questDot = (data().s04?.quests?.active || []).some(function (quest) { return quest.activeStep?.complete; });
    // Fase 8 herstel: een stip op 📬 Post zolang er ongelezen post is.
    const postDot = num(data().s05?.mail?.unreadCount) > 0;
    const dockNow = root.dataset.dock || "";
    const swapNow = openTrade();
    const signature = JSON.stringify([p, m, dockNow, store.tab, tabs.map(function (tab) { return tab.id; }), questDot, postDot, swapNow?.tradeId || "", Boolean(swapNow?.waitingForMe)]);
    if (ui.sig.rail === signature) return;
    ui.sig.rail = signature;
    rail.hidden = m === "trade" || m === "craft";
    const handleTitle = dockNow === "talk" ? "Gesprek sluiten" : p === "open" ? "Kleiner (alleen iconen)" : p === "dock" ? "Chat dicht" : "Dicht";
    const items = [h("button", { type: "button", class: "gkTab gkHandle", "data-act": "handle", title: handleTitle }, [h("b", { text: "›" })])];
    for (const tab of tabs) {
      const on = p === "open" && (tab.id === store.tab || (tab.id === "settings" && (store.tab === "chars" || store.tab === "logout")));
      items.push(h("button", { type: "button", class: "gkTab" + (on ? " gkOn" : ""), "data-act": "tab", "data-id": tab.id, title: tab.title + (tab.key ? " (" + tab.key.slice(3) + ")" : ""), "aria-pressed": on ? "true" : "false" },
        [ico(tab.icon), tab.id === "quests" && questDot ? h("span", { class: "gkDot" }) : null]));
    }
    // Kevin (3-11): onderin wat geen tabblad is: Chat en (tijdens een gesprek) Gesprek.
    items.push(h("div", { class: "gkRailGap" }, [interfaceScaleControl("gkPanelScale")]));
    railPost.classList.toggle("gkOn", dockNow === "post");
    railPostDot.hidden = !postDot;
    items.push(railPost);
    if (swapNow) {
      railSwap.classList.toggle("gkOn", dockNow === "swap");
      railSwapDot.hidden = !swapNow.waitingForMe;
      items.push(railSwap);
    }
    railChat.classList.toggle("gkOn", dockNow === "chat");
    items.push(railChat);
    if (m === "talk") {
      railTalk.classList.toggle("gkOn", dockNow === "talk");
      items.push(railTalk);
    }
    rail.replaceChildren(...items);
  }

  // ---- het paneel: per tabblad een eigen inhoud; handelen en maken splitsen het paneel ----
  function renderSheet() {
    const p = root.dataset.panel;
    const m = root.dataset.mode;
    if (p !== "open") {
      bagSeen();
      if (ui.sig.sheet !== "closed") { ui.sig.sheet = "closed"; sheet.replaceChildren(); }
      return;
    }
    const d = data();
    const view = m === "trade" ? "trade" : m === "craft" ? "craft" : store.tab;
    // Kevin 11-11: zolang de tas open staat blijven de "nieuw"-stempels staan; dicht = gezien.
    if (view === "bag") ui.bagWasOpen = true; else bagSeen();
    const parts = [view, store.filter, store.item, store.quest, store.done, store.sectionFold, ui.sure, d.busy, ui.trade, ui.craft, ui.market, store.minimap, store.music, store.size, store.combatFold, store.debug, store.icoSize, store.icoColor, store.icoAnim,
      ui.bagSelect, Array.from(ui.bagSelection).sort(), store.stackSplits];
    // Healing (2-11): levens/mana veranderen elke seconde (regeneratie); de tas hoeft daarvoor niet opnieuw getekend te worden.
    if (view === "bag" || view === "trade" || view === "craft" || view === "gear") parts.push(d.s03?.inventory, d.s03?.equipment, d.s03?.currencies, d.s03?.catalog, Object.keys(d.s03?.itemCooldowns || {}));
    if (view === "gear") parts.push(d.s03?.stats, d.s03?.professions);
    if (view === "trade") parts.push(api.vendor(ui.trade?.vendorId), d.dayNight?.isDay);
    if (view === "craft") parts.push(api.station(ui.craft?.stationId), d.s05?.crafting?.jobs);
    if (view === "quests") parts.push(d.s04?.quests, d.s04?.trackedQuest?.questId);
    if (view === "money") parts.push(d.s03?.currencies, d.s05?.trade);
    // Fase 8 herstel: tijdens de winkel toont de tas wat de winkel ervoor betaalt; de post zijn berichten.
    if (view === "bag" && ui.trade) parts.push(api.vendor(ui.trade.vendorId)?.sells || null);
    if (view === "bag" && ui.market) parts.push(d.s05?.market?.sellableItems || null);
    // Fase 8 herstel 3: met Post of Ruilen onderin kun je uit de tas slepen (dan krijgen de vakjes een sleep-greep).
    if (view === "bag") parts.push(root.dataset.dock || "", Boolean(ui.post.compose), openTrade()?.state || "");
    if (view === "skills") parts.push(d.s03?.skills?.slots, (d.s03?.skills?.list || []).map(function (e) { return e.abilityId + (e.unlocked ? "" : ":" + e.lock); }), d.s03?.skills?.auto, d.s03?.progression?.level, d.isAdmin);
    if (view === "chars") parts.push(ui.chars, ui.charsBusy, ui.maker, ui.stagePick || "", makerPreview());
    if (view === "friends") parts.push(d.friends);
    if (view === "lore") parts.push(d.loreReads, Object.keys(d.lore || {}).length);
    // Kevin 2-12: merge/blobs/autoLoot erbij, anders schakelde het knopje pas om na verversen.
    if (view === "settings") parts.push(d.isAdmin, d.defeated, store.floatNums, store.nameWorld, store.namePlayers, store.nameSelf, store.pixels, store.camera, d.cameraChoice, store.merge, store.blobs, store.autoLoot, store.quality, ui.tipOpen,
      store.healthPing, store.healthTps, store.healthMspt, store.healthCpu, store.healthGpu, store.healthMob, store.healthPacketLoss, store.healthBattery, store.healthClock, d.healthDefaults, d.audioDefaults, ui.bots, ui.botsBusy);
    const signature = JSON.stringify(parts);
    if (ui.sig.sheet === signature) return;
    const scrollKey = view === "bag" ? "bag:" + store.filter : view;
    const viewChanged = !ui.sig.sheet || ui.sig.sheet === "closed" || ui.sig.sheetView !== scrollKey;
    ui.sig.sheet = signature;
    ui.sig.sheetView = scrollKey;
    const oldBody = sheet.querySelector(".gkBody");
    const scrollTop = viewChanged ? num(store.scroll[scrollKey]) : (oldBody ? oldBody.scrollTop : num(store.scroll[scrollKey]));
    const oldTop = sheet.querySelector(".gkSplitTop");
    const topScroll = !viewChanged && oldTop ? oldTop.scrollTop : 0;
    const built = view === "bag" ? sheetBag() : view === "gear" ? sheetGear() : view === "skills" ? sheetSkills() : view === "quests" ? sheetQuests() : view === "money" ? sheetMoney()
      : view === "chars" ? sheetChars() : view === "friends" ? sheetFriends() : view === "lore" ? sheetLore()
        : view === "settings" ? sheetSettings() : view === "logout" ? sheetLogout() : view === "trade" ? sheetTrade() : sheetCraft();
    keepFocus(function () { replaceSheetChildren(built); });
    if (!viewChanged) sheet.style.animation = "none";
    else sheet.style.animation = "";
    const body = sheet.querySelector(".gkBody");
    if (body) {
      body.scrollTop = scrollTop;
      body.addEventListener("scroll", function () {
        store.scroll[scrollKey] = Math.round(body.scrollTop);
        save();
      }, { passive: true });
    }
    const top = sheet.querySelector(".gkSplitTop");
    if (top) top.scrollTop = topScroll;
    padGrids();
  }

  // ---- Fase 8 herstel 3 (Kevin 13-11): Post en Ruilen onderin het paneel, net als chat en gesprek ----
  // Je tas staat erboven; daaruit sleep je spullen naar je brief of naar de ruil.
  function paneView() {
    const dk = root.dataset.dock || "";
    return dk === "post" || dk === "swap" ? dk : "";
  }
  function mailSendOn() {
    return data().s05?.mail?.rules?.mailOn !== false;
  }
  // Waar slepen uit de tas heen gaat: "post" (brief), "swap" (ruil) of niets.
  function giveTarget() {
    const view = paneView();
    if (view === "post" && mailSendOn()) return "post";
    if (view === "swap" && openTrade()?.state === "open") return "swap";
    return "";
  }
  function paneHead(icon, title) {
    return h("div", { class: "gkSheetHead" }, [h("h2", null, [ico(icon), title]),
      h("button", { type: "button", class: "gkClose", "data-act": "pane-close", title: "Dicht (Esc)" }, [ico("cancel")])]);
  }
  function renderPane() {
    const view = paneView();
    pane.hidden = !view;
    if (!view) {
      if (ui.sig.pane !== "") { ui.sig.pane = ""; ui.sig.paneView = ""; pane.replaceChildren(); }
      return;
    }
    const d = data();
    const parts = [view, Boolean(d.busy?.n05), ui.sure];
    if (view === "swap") parts.push(d.s05?.trade, d.s03?.catalog, d.s03?.currencies);
    else parts.push(d.s05?.mail, ui.post.open, Boolean(ui.post.compose), ui.post.compose ? [ui.post.compose.items, d.s03?.inventory, d.s03?.currencies] : null);
    const signature = JSON.stringify(parts);
    if (ui.sig.pane === signature) return;
    const viewChanged = ui.sig.paneView !== view;
    ui.sig.pane = signature;
    ui.sig.paneView = view;
    const oldBody = pane.querySelector(".gkBody");
    const scrollTop = !viewChanged && oldBody ? oldBody.scrollTop : 0;
    const built = view === "swap" ? sheetSwap() : sheetPost();
    keepFocus(function () { pane.replaceChildren(...built); });
    const body = pane.querySelector(".gkBody");
    if (body) body.scrollTop = scrollTop;
    padGrids();
  }
  function openPane(view, stay = false) {
    if (view === "swap" && !openTrade()) { toast("Er loopt geen ruil. Houd een speler ingedrukt (of rechtsklik) en kies Ruilen.", { icon: "swap-bag", deny: true }); return; }
    if (!stay && paneView() === view) { closePane(); return; }
    // Een winkel, werkplaats of markt sluit; je tas komt erboven.
    ui.trade = null;
    ui.craft = null;
    ui.market = null;
    clearBagSelectionState();
    ui.dockPick = view;
    store.tab = "bag";
    store.item = null;
    ui.combatAt = -1e9;
    save();
    ui.effective = "";
    render();
  }
  function leavePane() {
    clearBagSelectionState();
    ui.dockPick = ui.chatOpen ? "chat" : root.dataset.mode === "talk" ? "talk" : "";
  }
  function closePane() {
    leavePane();
    ui.effective = "";
    render();
  }

  // Houd een open itemkaart op zijn plek bij tasupdates. Zo herstarten het plaatje en de pop-animatie
  // niet wanneer er alleen een item wordt opgepakt of een actie tijdelijk op "bezig" springt.
  function replaceSheetChildren(built) {
    const oldDetail = Array.from(sheet.children).find(function (child) { return child.classList.contains("gkDetail"); }) || null;
    const newDetail = built.find(function (child) { return child?.classList?.contains("gkDetail"); }) || null;
    const keepDetail = oldDetail && newDetail && oldDetail.dataset.key === newDetail.dataset.key && oldDetail.dataset.itemId === newDetail.dataset.itemId;
    if (!keepDetail) {
      sheet.replaceChildren(...built);
      return;
    }
    const oldIcon = oldDetail.querySelector(".gkDetailIcon");
    const newIcon = newDetail.querySelector(".gkDetailIcon");
    if (oldIcon && newIcon) newIcon.replaceWith(oldIcon);
    const newChildren = Array.from(newDetail.children);
    oldDetail.replaceChildren(...newChildren);
    for (const child of Array.from(sheet.children)) if (child !== oldDetail) child.remove();
    for (const child of built) if (child !== newDetail) sheet.insertBefore(child, oldDetail);
  }

  function head(icon, title, extra) {
    return h("div", { class: "gkSheetHead" }, [extra || h("h2", null, [ico(icon), title]),
      h("button", { type: "button", class: "gkClose", "data-act": "close", title: "Dicht (Esc)" }, [ico("cancel")])]);
  }

  function inventoryEntries() {
    const items = data().s03?.inventory?.items || [];
    const visible = [];
    const identical = new Map();
    for (const entry of items) {
      const def = catalogItem(entry.itemId) || {};
      const key = entry.kind === "instance" ? "inst:" + entry.instanceId : "stack:" + entry.itemId;
      // Stap 4: questitems staan altijd in het eigen vak 🔑 Quest.
      const item = { key, entry, def, memberKeys: [key], category: def.questItem ? "quest" : (def.category || entry.category || "misc"), name: def.displayName || entry.displayName || entry.itemId };
      // Alleen de maker-checkbox én een exacte servervingerafdruk mogen losse exemplaren visueel groeperen.
      // De database-exemplaren en hun individuele slijtage/modifiers blijven volledig intact.
      if (entry.kind === "instance" && def.groupIdentical === true && entry.variantKey) {
        const groupKey = entry.itemId + ":" + entry.variantKey;
        const group = identical.get(groupKey);
        if (group) {
          group.entry.instanceIds.push(entry.instanceId);
          group.entry.quantity += 1;
          group.memberKeys.push(key);
          continue;
        }
        item.key = "group:" + entry.instanceId;
        item.entry = Object.assign({}, entry, { kind: "group", quantity: 1, instanceIds: [entry.instanceId] });
        identical.set(groupKey, item);
      }
      visible.push(item);
    }
    const splitVisible = [];
    for (const item of visible) {
      const quantity = item.entry.kind === "stack" ? Math.max(0, Math.round(num(item.entry.quantity, 0))) : 0;
      const splitId = item.entry.stackId || item.entry.itemId;
      const splitAt = Math.round(num(store.stackSplits?.[splitId], 0));
      if (quantity > 1 && splitAt > 0 && splitAt < quantity) {
        splitVisible.push(Object.assign({}, item, {
          key: item.key + ":left",
          entry: Object.assign({}, item.entry, { quantity: splitAt, sourceQuantity: quantity, splitId, splitPart: "left" })
        }));
        splitVisible.push(Object.assign({}, item, {
          key: item.key + ":right",
          entry: Object.assign({}, item.entry, { quantity: quantity - splitAt, sourceQuantity: quantity, splitId, splitPart: "right" })
        }));
      } else {
        splitVisible.push(Object.assign({}, item, {
          entry: item.entry.kind === "stack" ? Object.assign({}, item.entry, { sourceQuantity: quantity, splitId }) : item.entry
        }));
      }
    }
    return splitVisible.sort(function (a, b) {
      const order = ["equipment", "consumable", "material", "quest", "misc", "custom"];
      return order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
    });
  }
  function filterMatch(category, filter) {
    if (filter === "all") return true;
    if (filter === "misc") return category === "misc" || category === "custom";
    return category === filter;
  }
  function bagCell(item, extra = {}) {
    const def = item.def;
    const qty = ["stack", "group"].includes(item.entry.kind) ? num(item.entry.quantity, 1) : 1;
    const isNew = item.memberKeys.some(function (key) { return ui.newKeys.has(key); });
    return h("button", { type: "button", class: "gkCell" + (extra.on ? " gkOn gkSelected" : "") + (extra.no ? " gkNo" : "") + (isNew ? " gkCellNew" : ""), "data-act": extra.act || "item", "data-key": item.key,
      "data-rarity": def.rarity || item.entry.rarity || "common", title: item.name + (isNew ? " (nieuw)" : ""), "data-drag": extra.drag || null, disabled: extra.disabled ? true : null },
    [itemVisual(item.entry.itemId), extra.on ? h("span", { class: "gkCellPick" }, [ico("check-mark", "plain")]) : null,
      isNew ? h("span", { class: "gkCellNewTag", text: "nieuw" }) : null, qty > 1 ? h("b", { text: fmt(qty) }) : null,
      num(def.useCooldownS) > 0 ? h("em", { class: "gkCd", "data-cd": item.entry.itemId, hidden: true }) : null]);
  }
  function emptyCells(count, min = 20) {
    const cells = [];
    for (let i = count; i < Math.max(min, count); i += 1) cells.push(h("div", { class: "gkCell gkEmpty", "aria-hidden": "true" }));
    return cells;
  }
  // Na het tekenen: de laatste rij vol maken met lege vakjes, zoals een echte tas.
  function padGrids() {
    for (const grid of root.querySelectorAll(".gkSheet .gkGrid, .gkTalkService .gkGrid, .gkPane .gkGrid")) {
      const columns = String(window.getComputedStyle(grid).gridTemplateColumns || "").split(" ").filter(Boolean).length;
      if (columns < 2) continue;
      for (const extra of grid.querySelectorAll(".gkPad")) extra.remove();
      const missing = (columns - (grid.children.length % columns)) % columns;
      for (let i = 0; i < missing; i += 1) grid.append(h("div", { class: "gkCell gkEmpty gkPad", "aria-hidden": "true" }));
    }
  }
  function bagFoot(slotCount, itemCount) {
    const list = currencies();
    const main = list[0];
    const slots = slotCount + (slotCount === 1 ? " vak" : " vakken");
    const items = itemCount + (itemCount === 1 ? " stuk" : " stuks");
    return h("div", { class: "gkFoot" }, [main ? coin(main.amount, main.currencyId) : null, h("span", { text: slots + " · " + items })]);
  }

  function bagEntryQuantity(item) {
    return ["stack", "group"].includes(item?.entry?.kind) ? Math.max(1, Math.round(num(item.entry.quantity, 1))) : 1;
  }

  function selectedBagEntries(all = inventoryEntries()) {
    const byKey = new Map(all.map(function (item) { return [item.key, item]; }));
    return Array.from(ui.bagSelection).map(function (key) { return byKey.get(key); }).filter(Boolean);
  }

  function bagSelectionContext() {
    if (ui.trade) return "vendor";
    if (ui.market) return "market";
    const target = giveTarget();
    if (target === "post") return "post";
    if (target === "swap") return "swap";
    return "destroy";
  }

  function bagSelectionEligible(item, context = bagSelectionContext()) {
    if (!item || item.def.questItem === true || item.category === "quest") return false;
    if (context === "vendor") return shopSellInfo(item.entry.itemId)?.canSell === true;
    if (context === "market") return (marketData()?.sellableItems || []).some(function (entry) { return entry.itemId === item.entry.itemId; });
    if (context === "post" || context === "swap") return item.def.tradable !== false;
    return true;
  }

  function clearBagSelectionState() {
    ui.bagSelect = false;
    ui.bagSelection.clear();
    ui.bagAnchor = "";
    ui.sure = "";
  }

  function bagSelectionBar(all, context) {
    const selected = selectedBagEntries(all).filter(function (item) { return bagSelectionEligible(item, context); });
    const count = selected.reduce(function (sum, item) { return sum + bagEntryQuantity(item); }, 0);
    const busy = Boolean(data().busy?.n05);
    const config = context === "vendor"
      ? { act: "bag-sell-selection", icon: "two-coins", text: "Selectie verkopen", className: "gkGo" }
      : context === "market"
        ? { act: "bag-market-selection", icon: "scales", text: ui.sure === "market-selection" ? "Zeker? Tegen adviesprijs" : "Op markt (adviesprijs)", className: ui.sure === "market-selection" ? "gkSure" : "gkGo" }
        : context === "post"
          ? { act: "bag-post-selection", icon: "envelope", text: "Selectie in de brief", className: "gkGo" }
          : context === "swap"
            ? { act: "bag-swap-selection", icon: "swap-bag", text: "Selectie in de ruil", className: "gkGo" }
            : { act: "bag-destroy", icon: "trash-can", text: ui.sure === "destroy-selection" ? "Zeker? Tik nog eens" : "Weggooien", className: "gkWarn" + (ui.sure === "destroy-selection" ? " gkSure" : "") };
    return h("div", { class: "gkBagActions" }, [
      h("strong", { text: count ? fmt(count) + " geselecteerd" : "Tik spullen aan" }),
      h("button", { type: "button", class: "gkBtn", "data-act": "bag-select-clear", disabled: selected.length ? null : true }, "Selectie wissen"),
      h("button", { type: "button", class: "gkBtn " + config.className, "data-act": config.act,
        disabled: !selected.length || (context !== "destroy" && busy) ? true : null }, [ico(config.icon, "plain"), " " + config.text])
    ]);
  }

  function sheetBag() {
    const all = inventoryEntries();
    const context = bagSelectionContext();
    const available = new Map(all.map(function (item) { return [item.key, item]; }));
    for (const key of Array.from(ui.bagSelection)) {
      if (!bagSelectionEligible(available.get(key), context)) ui.bagSelection.delete(key);
    }
    const presentFilters = FILTERS.filter(function (filter) {
      return filter.id === "all" || all.some(function (item) { return filterMatch(item.category, filter.id); });
    });
    if (!presentFilters.some(function (filter) { return filter.id === store.filter; })) store.filter = "all";
    const filterButtons = presentFilters.map(function (filter) {
      return h("button", { type: "button", class: "gkFilter" + (filter.id === store.filter ? " gkOn" : ""), "data-act": "filter", "data-id": filter.id, title: filter.title }, [ico(filter.icon)]);
    });
    filterButtons.push(h("button", { type: "button", class: "gkFilter gkBagSelect" + (ui.bagSelect ? " gkOn" : ""), "data-act": "bag-select", title: ui.bagSelect ? "Selecteren stoppen" : "Meerdere spullen selecteren" }, [ico("check-mark")]));
    const filters = h("div", { class: "gkFilters", role: "tablist" }, filterButtons);
    dragScroll(filters, interfaceScale);
    const shown = all.filter(function (item) { return filterMatch(item.category, store.filter); });
    const body = h("div", { class: "gkBody" });
    if (!all.length) body.append(emptyNote("knapsack", "Je tas is nog leeg. Pak iets op of verzamel iets in de wereld."));
    // Fase 8 herstel: in de winkel sleep je iets uit je tas naar de waren (verkopen) of een waar naar je tas (kopen).
    // Fase 8 herstel 3 (Kevin 13-11): staat Post of Ruilen onderin open, dan sleep je uit je tas naar de brief of de ruil.
    else {
      const giveTo = ui.trade ? "" : giveTarget();
      body.append(h("div", { class: "gkGrid", "data-drop": ui.trade ? "bag" : null }, shown.map(function (item) {
        const questItem = item.def.questItem === true || item.category === "quest";
        if (ui.bagSelect) {
          const eligible = bagSelectionEligible(item, context);
          return bagCell(item, { act: "bag-pick", on: ui.bagSelection.has(item.key), no: !eligible, disabled: !eligible });
        }
        const canGive = item.def.tradable !== false && !questItem;
        return bagCell(item, { on: item.key === store.item, drag: !canGive ? null : ui.trade ? "sell:" + item.key : giveTo ? "give:" + item.key : null });
      }).concat(emptyCells(shown.length))));
    }
    const parts = [head("knapsack", "Tas", filters), bagFoot(all.length, all.reduce(function (sum, item) { return sum + bagEntryQuantity(item); }, 0)), body];
    if (ui.bagSelect) parts.push(bagSelectionBar(all, context));
    const detail = itemDetail(store.item);
    if (detail) parts.push(detail);
    return parts;
  }

  function emptyNote(icon, text) {
    return h("div", { class: "gkEmptyNote" }, [ico(icon), text]);
  }

  function stackSplitControl(item) {
    if (!item || item.entry.kind !== "stack") return null;
    const total = Math.max(0, Math.round(num(item.entry.sourceQuantity, item.entry.quantity)));
    if (total < 2) return null;
    const splitId = item.entry.splitId || item.entry.stackId || item.entry.itemId;
    const saved = Math.round(num(store.stackSplits?.[splitId], 0));
    const value = saved > 0 && saved < total ? saved : Math.max(1, Math.floor(total / 2));
    return h("div", { class: "gkStackSplit" }, [
      h("label", null, [h("span", { "data-stack-split-label": "", text: value + " / " + (total - value) }),
        h("input", { type: "range", min: 1, max: total - 1, step: 1, value, "data-stack-split": splitId, "data-total": total })]),
      h("div", { class: "gkStackSplitBtns" }, [
        compactAction(h("button", { type: "button", class: "gkBtn", "data-act": "stack-split", "data-key": item.key }, saved ? "Verdeling aanpassen" : "In twee stapels"), "expand"),
        saved ? compactAction(h("button", { type: "button", class: "gkBtn", "data-act": "stack-join", "data-id": splitId }, "Samenvoegen"), "contract") : null
      ])
    ]);
  }

  // Item-kaart onderin het paneel: plaatje, naam, wat het doet en de knoppen.
  function itemDetail(key, options = {}) {
    if (!key) return null;
    const d = data();
    let item = null;
    let equipped = null;
    if (key.startsWith("eq:")) {
      equipped = (d.s03?.equipment || []).find(function (row) { return row.slotId === key.slice(3); }) || null;
      if (!equipped) return null;
    } else {
      item = inventoryEntries().find(function (entry) { return entry.key === key; }) || null;
      if (!item) return null;
    }
    const itemId = equipped ? equipped.itemId : item.entry.itemId;
    const def = catalogItem(itemId) || {};
    const title = def.displayName || equipped?.displayName || item?.name || itemId;
    const rarity = def.rarity || "common";
    const stats = [];
    if (def.attackPowerBonus) stats.push(stat("broadsword", "+" + def.attackPowerBonus + " kracht"));
    if (def.armorBonus) stats.push(stat("checked-shield", "+" + def.armorBonus + " pantser"));
    // Fase 6: uitrusting vanaf een level (te laag = de knop Uitrusten werkt nog niet).
    const needLevel = Math.max(1, num(def.requiredLevel, 1));
    const tooLow = Boolean(def.equipSlot) && needLevel > num(d.s03?.progression?.level, 1);
    if (def.equipSlot && needLevel > 1) stats.push(stat("star-medal", "vanaf level " + needLevel + (tooLow ? " (jij bent level " + num(d.s03?.progression?.level, 1) + ")" : "")));
    if (def.healAmount) stats.push(stat("heart-plus", "+" + def.healAmount + " levens"));
    // Healing (2-11): wat het effect doet en hoe lang, en de wachttijd.
    if (def.effect) {
      for (const text of def.effect.lines || []) stats.push(stat("sparkles", text));
      stats.push(stat("hourglass", formatDuration(def.effect.durationMs)));
    }
    if (num(def.useCooldownS) > 0) stats.push(stat("hourglass", "wachttijd " + formatDuration(num(def.useCooldownS) * 1000)));
    if (def.vendorValue) stats.push(h("span", { class: "gkStat" }, [coin(def.vendorValue, currencies()[0]?.currencyId), "waarde"]));
    const busy = d.busy?.n03 || d.busy?.n05;
    const buttons = [];
    // Fase 8 herstel: staat de winkel open, dan verkoop je hier (de server zegt wat de winkel ervoor betaalt).
    const sell = !equipped && ui.trade ? shopSellInfo(itemId) : null;
    const stackQty = item ? bagEntryQuantity(item) : 1;
    if (sell) {
      if (sell.canSell) {
        buttons.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "sell", "data-id": itemId, "data-key": "1", disabled: busy ? true : null },
          [ico("two-coins", "plain"), "Verkopen ", coin(sell.priceMinor, sell.currencyRef)]));
        if (stackQty > 1) buttons.push(h("button", { type: "button", class: "gkBtn", "data-act": "sell", "data-id": itemId, "data-key": String(stackQty), disabled: busy ? true : null },
          ["Alles (" + fmt(stackQty) + ") ", coin(sell.priceMinor * stackQty, sell.currencyRef)]));
      } else stats.push(stat("info", sell.why || "Deze winkel koopt dit niet."));
    }
    if (equipped) {
      buttons.push(h("button", { type: "button", class: "gkBtn", "data-act": "unequip", "data-id": equipped.slotId, disabled: busy ? true : null }, [ico("knapsack", "plain"), "Uitdoen"]));
    } else {
      if (def.equipSlot) buttons.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "equip", "data-key": key, disabled: busy || tooLow ? true : null,
        title: tooLow ? "Vanaf level " + needLevel : null }, [ico(SLOT_ICON[slotKey(def.equipSlot)] || "broadsword", "plain"), tooLow ? "Vanaf level " + needLevel : "Uitrusten"]));
      if (num(def.healAmount) > 0 || def.effect) {
        const waiting = cooldownLeft(itemId) > 0;
        buttons.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "use", "data-id": itemId, disabled: busy || waiting ? true : null },
          [ico(def.effect ? "sparkles" : "heart-plus", "plain"), "Gebruiken", h("em", { class: "gkCd gkCdBtn", "data-cd": itemId, hidden: true })]));
      }
      // Fase 8 herstel 3: staat Post onderin open, dan kun je dit item ook met een tik in je brief leggen (naast slepen).
      if (giveTarget() === "post" && !ui.trade && def.tradable !== false && !def.questItem) {
        buttons.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "post-attach", "data-key": key, disabled: busy ? true : null }, [ico("envelope", "plain"), "In de brief"]));
      }
      // Fase 8b: staat er een ruil open, dan kun je dit item erin leggen.
      const swap = openTrade();
      if (swap && swap.state === "open" && !ui.trade && def.tradable !== false) {
        const already = (swap.give || []).find(function (line) { return line.itemId === itemId; }) || null;
        buttons.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "swap-give", "data-id": itemId, "data-key": String(Math.max(1, num(already?.quantity, 0) + 1)),
          disabled: busy ? true : null }, [ico("swap-bag", "plain"), already ? "Nog een erbij (" + fmt(already.quantity) + ")" : "Aanbieden"]));
      }
      if (!def.questItem && !sell?.canSell) {
        buttons.push(h("button", { type: "button", class: "gkBtn", "data-act": "select-all-item", "data-id": itemId, disabled: busy ? true : null },
          [ico("check-mark", "plain"), "Alles van dit item selecteren"]));
        const sure = ui.sure === "destroy:" + key;
        buttons.push(h("button", { type: "button", class: "gkBtn gkWarn" + (sure ? " gkSure" : ""), "data-act": "destroy", "data-key": key, disabled: busy ? true : null },
          [ico("trash-can", "plain"), sure ? "Zeker? Tik nog eens" : item?.entry.kind === "group" && item.entry.quantity > 1 ? "Eén weggooien" : "Weggooien"]));
      }
    }
    const qty = item ? bagEntryQuantity(item) : 1;
    const line = [RARITY_LABEL[rarity] || "", CATEGORY_LABEL[def.category] || "", qty > 1 ? qty + " stuks" : "", equipped ? "Gedragen: " + (equipped.slotName || "") : ""].filter(Boolean).join(" · ");
    return h("div", { class: "gkDetail", role: "dialog", "aria-label": title, "data-key": key, "data-item-id": itemId }, [
      h("div", { class: "gkDetailHead" }, [
        h("div", { class: "gkDetailIcon" }, [h("div", { class: "gkCell", "data-rarity": rarity }, [itemVisual(itemId, equipped?.slotId)])]),
        h("h3", { class: "gkRarity-" + rarity, text: title }),
        h("div", { class: "gkDetailActions" }, buttons.map(button => compactAction(button, "two-coins"))),
        h("button", { type: "button", class: "gkClose", "data-act": "detail-close", title: "Sluiten", "aria-label": "Sluiten" }, [ico("cancel")])
      ]),
      h("div", { class: "gkDetailBody" }, [
        h("p", { text: line }),
        stats.length ? h("div", { class: "gkStats" }, stats) : null,
        stackSplitControl(item)
      ])
    ]);
  }

  function stat(icon, text) {
    return h("span", { class: "gkStat" }, [ico(icon), text]);
  }

  function sheetGear() {
    const d = data();
    const slots = d.s03?.catalog?.equipmentSlots || [];
    const worn = new Map((d.s03?.equipment || []).map(function (row) { return [row.slotId, row]; }));
    const slotButton = function (slot) {
      const row = worn.get(slot.slotId);
      const key = "eq:" + slot.slotId;
      return h("div", null, [
        h("button", { type: "button", class: "gkCell gkSlot" + (store.item === key ? " gkOn" : ""), "data-act": "slot", "data-id": slot.slotId, title: slot.displayName,
          "data-rarity": row ? (catalogItem(row.itemId)?.rarity || row.rarity || "common") : null },
        [row ? itemVisual(row.itemId, slot.slotId) : h("span", { class: "gkSlotIcon", style: "display:block;width:100%;height:100%" }, [ico(SLOT_ICON[slotKey(slot.slotId)] || "cardboard-box")])]),
        h("span", { class: "gkSlotName", text: slot.displayName })
      ]);
    };
    const portraitUrl = (typeof api.playerPortrait === "function" && api.playerPortrait()) || api.assetUrl(d.player?.modelAssetId, true);
    const bonus = { attack: 0, armor: 0 };
    for (const row of worn.values()) {
      const def = catalogItem(row.itemId) || {};
      bonus.attack += num(def.attackPowerBonus);
      bonus.armor += num(def.armorBonus);
    }
    const byId = d.s03?.stats?.byId || {};
    const base = function (statId) { const row = byId[statId]; return row ? num(row.baseValue) + num(row.earnedValue) : 0; };
    const health = healthOf(d.s03);
    const statRow = function (icon, label, value, extra) {
      return h("div", { class: "gkStat" }, [h("span", null, [ico(icon), label]), h("b", { text: value + (extra ? " (+" + extra + ")" : "") })]);
    };
    const body = h("div", { class: "gkBody gkGearBody" }, [
      h("div", { class: "gkDollMid" }, [h("div", { class: "gkPortrait" }, [portraitUrl ? h("img", { src: portraitUrl, alt: "" }) : ico("pointy-hat")]),
        h("strong", { text: (d.player?.className || "") + " · Level " + (d.s03?.progression?.level || 1) })]),
      h("div", { class: "gkDoll" }, slots.map(slotButton)),
      // Kostuum K1b (Kevin 11-12): zoals ESO. Uit = geen helm, muts of kap van je outfit (ook voor andere spelers).
      h("button", { type: "button", class: "gkBtn", "data-act": "headwear", "aria-pressed": d.s03?.headwearHidden === true ? "false" : "true",
        title: "Helm, muts en kap van je outfit laten zien of verbergen. De helm telt altijd mee." },
        [ico("visored-helm"), d.s03?.headwearHidden === true ? "Hoofddeksel: verborgen" : "Hoofddeksel: zichtbaar"]),
      h("div", { class: "gkStatGrid" }, [
        statRow("hearts", "Levens", fmt(health.cur) + " / " + fmt(health.max)),
        statRow("broadsword", "Kracht", fmt(base("stat.attack_power") + bonus.attack), bonus.attack),
        statRow("checked-shield", "Pantser", fmt(base("stat.armor") + bonus.armor), bonus.armor),
        statRow("healing", "Heal-kracht", fmt(base("stat.heal_power")))
      ]),
      // Fase 9: je beroepen onder je waarden.
      professionBlock(d.s03?.professions)
    ]);
    const parts = [head("visored-helm", "Uitrusting"), body];
    const detail = store.item && store.item.startsWith("eq:") ? itemDetail(store.item) : null;
    if (detail) parts.push(detail);
    return parts;
  }

  function sheetQuests() {
    const d = data();
    const quests = d.s04?.quests || {};
    const trackedId = d.s04?.trackedQuest?.questId || null;
    const targets = d.s04?.questTargets || [];
    const body = h("div", { class: "gkBody" });
    const list = h("div", { class: "gkList" });
    const active = quests.active || [];
    const completed = quests.completed || [];
    // Behaald = al eens ingeleverd en kan (nu of later) nog een keer: grijs met ↻. Kan niet meer = Archief.
    const later = function (quest) { return quest.repeatMode === "daily" || quest.repeatMode === "weekly" || quest.repeatMode === "cooldown"; };
    const again = (quests.again || []).concat(completed.filter(later));
    const archive = completed.filter(function (quest) { return !later(quest); });
    // Stap 6: te laat = mislukt, met ↻ Opnieuw.
    const failed = quests.failed || [];
    // Stap 2: een groepslid deelt een quest met je.
    const shares = d.s04?.questShares || [];
    if (shares.length) list.append(sectionGroup("quests-shared", "Gedeeld met jou", shares.map(function (offer) {
      const busy = d.busy?.n04;
      return h("div", { class: "gkCard gkOn" }, [
        h("h3", null, [ico("three-friends"), h("span", { text: offer.displayName }), h("small", { text: "van " + offer.fromName })]),
        h("div", { class: "gkBtns" }, [
          h("button", { type: "button", class: "gkBtn gkGo", "data-act": "quest-share-accept", "data-id": offer.questId, disabled: busy ? true : null }, [ico("check-mark", "plain"), "Aannemen"]),
          h("button", { type: "button", class: "gkBtn", "data-act": "quest-share-decline", "data-id": offer.questId, disabled: busy ? true : null }, [ico("cancel", "plain"), "Nee"])])]);
    })));
    if (!shares.length && !active.length && !again.length && !archive.length && !failed.length) list.append(emptyNote("scroll-unfurled", "Nog geen quests aangenomen. Zoek een questgever op de kaart."));
    if (active.length) list.append(sectionGroup("quests-active", "Bezig", active.map(function (quest) {
      return questCard(quest, quest.questId === trackedId, targets.find(function (t) { return t.questId === quest.questId; }));
    })));
    if (failed.length) list.append(sectionGroup("quests-failed", "Mislukt", failed.map(function (quest) {
      return questCard(quest, false, null);
    })));
    if (again.length) list.append(sectionGroup("quests-again", "Behaald", again.map(function (quest) {
      return questCard(quest, false, null);
    })));
    if (archive.length) {
      list.append(h("button", { type: "button", class: "gkRow", "data-act": "quests-done" }, [ico("check-mark"), h("span", { text: "Archief (" + archive.length + ")" }), h("b", { text: store.done ? "▾" : "▸" })]));
      if (store.done) for (const quest of archive) list.append(questCard(quest, false, null));
    }
    body.append(list);
    return [head("scroll-unfurled", "Quests"), body];
  }
  function questCard(quest, tracked, target) {
    const step = quest.activeStep || null;
    const later = repeatText(quest);
    const status = quest.status === "failed" ? "❌ Mislukt" : quest.status === "completed" ? later : quest.doneBefore ? "↻ Kan nog een keer" : quest.status === "available" ? "Te halen" : step?.rewardChoice ? "🎁 Kies je beloning" : step?.complete ? "Klaar! Ga terug" : tracked ? "Volg je" : "";
    const grey = quest.doneBefore ? (quest.status === "completed" && later === "Behaald" ? " gkGrey gkArchive" : " gkGrey") : "";
    const card = h("div", { class: "gkCard" + (tracked ? " gkOn" : "") + grey, "data-quest": quest.questId }, [
      h("h3", null, [ico(quest.status === "completed" || step?.complete ? "check-mark" : "scroll-unfurled"), h("span", { text: quest.displayName }), status ? h("small", { text: status }) : null])
    ]);
    const text = step?.instruction || quest.summary || quest.description || "";
    if (text) card.append(h("p", { text }));
    // Stap 6: de klok van deze stap, en wat er gebeurt als je te laat bent.
    const clock = clockBadge(step?.timer, "gkCardClock");
    if (clock) card.append(h("div", { class: "gkQuestTimer" }, [clock, h("small", { text: step.timer.late === "restart" ? "te laat = stap opnieuw" : step.timer.late === "step" ? "te laat = andere stap" : "te laat = mislukt" })]));
    if (quest.status === "failed") card.append(h("p", { class: "gkFailed", text: "Je was te laat. Probeer het opnieuw." }));
    // Quest Builder stap 1: elk doel van de stap met een vinkje en (bij tellen) "0 / 2". Bonus/mag staat erbij.
    for (const objective of step?.objectives || []) {
      const required = Math.max(1, num(objective.requiredValue, 1));
      const current = Math.min(required, num(objective.currentValue));
      const counts = COUNTED_GOALS.has(objective.objectiveType) || required > 1;
      // Stap 9: wereld-event = één teller voor iedereen die meedoet.
      const extra = (objective.team ? (objective.team.event ? " 🌍 " + objective.team.size + " spelers" : " 👥 team " + objective.team.size) + (objective.team.waiting ? " ⏸️ wacht op je groep" : "") : "") + (objective.role === "bonus" ? " (bonus)" : objective.role === "optional" ? " (mag)" : "");
      card.append(h("div", { class: "gkObjective" + (objective.complete ? " gkOk" : "") }, [
        h("span", { text: (objective.complete ? "✓ " : "") + (objective.instruction || objective.displayName || "") + extra }),
        counts ? h("b", { text: fmt(current) + " / " + fmt(required) }) : null]));
      if (required > 1) card.append(h("div", { class: "gkProgress" }, [h("i", { style: "width:" + Math.round(current / required * 100) + "%" })]));
    }
    const rewards = (quest.rewards || []).map(function (reward) {
      if (reward.kind === "xp") return stat("round-star", fmt(reward.amount) + " XP");
      if (reward.kind === "currency") return h("span", { class: "gkStat" }, [coin(reward.amount, reward.currencyId)]);
      return h("span", { class: "gkStat" }, [h("span", { class: "gkRewardIcon" }, [itemVisual(reward.itemId)]), reward.amount + "× " + (reward.displayName || "")]);
    });
    if (rewards.length && quest.status !== "completed") card.append(h("div", { class: "gkRewards" }, rewards));
    // Stap 7: einde met "Speler kiest 1": tik op de beloning die je wilt.
    if (Array.isArray(step?.rewardChoice) && step.rewardChoice.length) {
      card.append(h("div", { class: "gkBtns" }, step.rewardChoice.map(function (reward) {
        const label = reward.kind === "currency" ? [coin(reward.amount, reward.currencyId)]
          : [h("span", { class: "gkRewardIcon" }, [itemVisual(reward.itemId)]), reward.amount + "× " + (reward.displayName || "")];
        return h("button", { type: "button", class: "gkBtn gkGo", "data-act": "quest-reward", "data-id": quest.questId, "data-index": String(reward.index), disabled: data().busy?.n04 ? true : null }, label);
      })));
    }
    const buttons = [];
    const busy = data().busy?.n04;
    if (tracked && target) buttons.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "quest-go", "data-id": target.instanceId, "data-quest": quest.questId, disabled: busy ? true : null }, [ico("position-marker", "plain"), "Ga erheen"]));
    if (!tracked && (quest.status === "active" || quest.status === "ready_to_turn_in")) buttons.push(h("button", { type: "button", class: "gkBtn", "data-act": "quest-track", "data-id": quest.questId, disabled: busy ? true : null }, [ico("compass", "plain"), "Volgen"]));
    if (quest.status === "failed") buttons.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "quest-retry", "data-id": quest.questId, disabled: busy ? true : null }, [ico("check-mark", "plain"), "↻ Opnieuw"]));
    if (quest.doneBefore && quest.status === "available" && quest.giverTargetId) buttons.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "quest-again", "data-id": quest.giverTargetId, disabled: busy ? true : null }, [ico("position-marker", "plain"), "↻ Ga"]));
    // Stap 2: deel je quest met je groep (alleen als je in een groep zit).
    const inParty = (data().party?.members || []).length > 1;
    if (inParty && (quest.status === "active" || quest.status === "ready_to_turn_in")) buttons.push(h("button", { type: "button", class: "gkBtn", "data-act": "quest-share", "data-id": quest.questId, disabled: busy ? true : null }, [ico("three-friends", "plain"), "Delen"]));
    // Quest verlaten: je voortgang gaat weg; daarna kun je hem opnieuw aannemen bij de NPC (dan op de nieuwste versie).
    // Stap 4: een quest die vanzelf start kun je niet verlaten.
    if ((quest.status === "active" || quest.status === "ready_to_turn_in") && quest.canAbandon !== false) {
      const sure = ui.sure === "quest-abandon:" + quest.questId;
      buttons.push(h("button", { type: "button", class: "gkBtn gkWarn" + (sure ? " gkSure" : ""), "data-act": "quest-abandon", "data-id": quest.questId, disabled: busy ? true : null },
        [ico("cancel", "plain"), sure ? "Zeker? Tik nog eens" : "Verlaten"]));
    }
    if (buttons.length) card.append(h("div", { class: "gkBtns" }, buttons));
    return card;
  }

  function sectionGroup(id, label, children, foldedByDefault = false) {
    const saved = Object.prototype.hasOwnProperty.call(store.sectionFold, id) ? store.sectionFold[id] : foldedByDefault;
    const folded = Boolean(saved);
    return h("section", { class: "gkSectionGroup" }, [
      h("button", { type: "button", class: "gkSection", "data-act": "section", "data-id": id, "aria-expanded": folded ? "false" : "true" },
        [h("span", { text: label }), h("b", { text: folded ? "▸" : "▾" })]),
      h("div", { class: "gkSectionBody", hidden: folded }, children)
    ]);
  }

  function sheetMoney() {
    const list = currencies();
    // Fase 8b: staat er een ruil open, dan kun je hier geld in de ruil leggen.
    const swap = openTrade();
    const swapping = swap && swap.state === "open" ? swap : null;
    const busy = Boolean(data().busy?.n05);
    const body = h("div", { class: "gkBody" }, [h("div", { class: "gkList" }, list.length ? list.map(function (c) {
      const card = h("div", { class: "gkCard gkMoney" }, [h("span", { class: "gkMoneyIcon" }, [currencyVisual(c.currencyId)]), h("strong", { text: c.displayName }), h("b", { text: fmt(c.amount) })]);
      if (!swapping) return card;
      const offered = num((swapping.give || []).find(function (line) { return line.currencyId === c.currencyId; })?.quantity, 0);
      return h("div", null, [card, h("div", { class: "gkMoneySwap" }, [
        h("input", { type: "number", class: "gkMoneyAmount", "data-swap-amount": c.currencyId, min: "0", max: String(Math.max(0, c.amount + offered)),
          value: String(offered), "aria-label": c.displayName + " in de ruil" }),
        h("button", { type: "button", class: "gkBtn gkGo", "data-act": "swap-money", "data-id": c.currencyId, disabled: busy ? true : null },
          [ico("swap-bag", "plain"), "In de ruil"])])]);
    }) : [emptyNote("two-coins", "Er is nog geen geld in deze wereld.")])]);
    return [head("two-coins", "Geld"), body];
  }

  // Een nieuwe ruil opent zelf Ruilen onderin het paneel (je tas erboven), zodat niemand een vraag mist.
  // Fase 8 herstel 3 (Kevin 13-11): Ruilen is geen tabblad meer maar staat onderin, net als chat en gesprek.
  function watchTrade() {
    const trade = openTrade();
    const id = trade ? trade.tradeId : "";
    if (ui.swapSeen === id) return;
    ui.swapSeen = id;
    if (!trade) {
      if (ui.dockPick === "swap") {
        clearBagSelectionState();
        ui.dockPick = ui.chatOpen ? "chat" : "talk";
      }
      return;
    }
    if (trade.waitingForMe) toast(trade.partnerName + " wil met je ruilen.", { icon: "swap-bag" });
    clearBagSelectionState();
    if (ui.trade || ui.craft || ui.market) { ui.trade = null; ui.craft = null; ui.market = null; store.item = null; }
    ui.dockPick = "swap";
    store.tab = "bag";
    ui.combatAt = -1e9;
    save();
  }

  // ---- Fase 8b: ruilen met een speler ----
  // De bevestiging zegt precies wat je geeft en wat je krijgt. Verandert er iets, dan vervallen beide ja's.
  function tradeData() {
    return data().s05?.trade || null;
  }
  function openTrade() {
    const list = tradeData()?.sessions || [];
    return list.find(function (entry) { return entry.state === "open"; }) || list.find(function (entry) { return entry.state === "invited"; }) || null;
  }
  function tradeLineRow(line) {
    return h("div", { class: "gkCell", "data-rarity": (line.itemId ? catalogItem(line.itemId)?.rarity : "") || "common",
      title: line.displayName + (line.quantity > 1 ? " ×" + fmt(line.quantity) : "") },
    [line.itemId ? itemVisual(line.itemId) : currencyVisual(line.currencyId),
      line.quantity > 1 ? h("span", { class: "gkQty", text: "×" + fmt(line.quantity) }) : null]);
  }
  function sheetSwap() {
    const trade = openTrade();
    if (!trade) return [paneHead("swap-bag", "Ruilen"), h("div", { class: "gkBody" }, [emptyNote("swap-bag", "Er loopt geen ruil. Houd een speler ingedrukt (of rechtsklik) en kies Ruilen.")])];
    const d = data();
    const busy = Boolean(d.busy?.n05);
    // Fase 8 herstel 3: sleep iets uit je tas (erboven) ergens op de ruil = aanbieden.
    const body = h("div", { class: "gkBody", "data-swap": trade.tradeId, "data-drop": trade.state === "open" ? "swap" : null });
    if (trade.state === "invited") {
      body.append(h("div", { class: "gkSwapNote", text: trade.waitingForMe
        ? trade.partnerName + " wil met je ruilen."
        : "Gevraagd aan " + trade.partnerName + ". Wachten tot " + trade.partnerName + " ja zegt." }));
      body.append(h("div", { class: "gkBtns" }, [
        trade.waitingForMe ? h("button", { type: "button", class: "gkBtn gkGo", "data-act": "swap-accept", "data-id": trade.tradeId, disabled: busy ? true : null },
          [ico("check-mark", "plain"), "Ruilen met " + trade.partnerName]) : null,
        h("button", { type: "button", class: "gkBtn gkWarn", "data-act": "swap-cancel", "data-id": trade.tradeId, disabled: busy ? true : null },
          [ico("cancel", "plain"), trade.waitingForMe ? "Nee" : "Afbreken"])]));
      return [paneHead("swap-bag", "Ruilen met " + trade.partnerName), body];
    }
    // Wat jij neerlegt: sleep het uit je tas (of tik een item en kies Aanbieden); hier haal je het er weer uit.
    // Geld leg je erbij met het vakje onder "Jij geeft".
    const moneyRows = currencies().map(function (c) {
      const offered = num((trade.give || []).find(function (line) { return line.currencyId === c.currencyId; })?.quantity, 0);
      return h("div", { class: "gkMoneySwap" }, [currencyVisual(c.currencyId),
        h("input", { type: "number", class: "gkMoneyAmount", "data-swap-amount": c.currencyId, "data-focus-key": "swap-money-" + c.currencyId, min: "0", max: String(Math.max(0, c.amount)),
          step: "1", value: String(offered), inputmode: "numeric", "aria-label": c.displayName + " in de ruil" }),
        h("button", { type: "button", class: "gkBtn gkGo", "data-act": "swap-money", "data-id": c.currencyId, disabled: busy ? true : null }, [ico("swap-bag", "plain"), "In de ruil"])]);
    });
    body.append(h("div", { class: "gkSwapSide" }, [h("div", { class: "gkSwapHead" }, [ico("knapsack", "plain"), h("span", { text: "Jij geeft" })]),
      trade.give.length
        ? h("div", { class: "gkGrid gkSwapGrid" }, trade.give.map(function (line) {
          return h("button", { type: "button", class: "gkCell", "data-act": "swap-take", "data-id": (line.itemId ? "item:" + line.itemId : "currency:" + line.currencyId),
            "data-rarity": (line.itemId ? catalogItem(line.itemId)?.rarity : "") || "common", title: "Uit de ruil halen: " + line.displayName, disabled: busy ? true : null },
          [line.itemId ? itemVisual(line.itemId) : currencyVisual(line.currencyId),
            line.quantity > 1 ? h("span", { class: "gkQty", text: "×" + fmt(line.quantity) }) : null]);
        }))
        : h("div", { class: "gkSwapNote", text: "Nog niets. Sleep iets uit je tas hierheen, of tik een item en kies Aanbieden." })].concat(moneyRows)));
    body.append(h("div", { class: "gkSwapSide" }, [h("div", { class: "gkSwapHead" }, [ico("three-friends", "plain"), h("span", { text: trade.partnerName + " geeft" })]),
      trade.get.length ? h("div", { class: "gkGrid gkSwapGrid" }, trade.get.map(tradeLineRow))
        : h("div", { class: "gkSwapNote", text: trade.partnerName + " heeft nog niets neergelegd." })]));
    // Dit is de bevestiging: precies dit geef je weg en precies dit krijg je terug.
    body.append(h("div", { class: "gkSwapConfirm" }, [ico("scroll-unfurled", "plain"), h("strong", { text: trade.confirmText })]));
    body.append(h("div", { class: "gkSwapNote", text: trade.iConfirmed
      ? (trade.theyConfirmed ? "Beiden ja." : "Jij hebt ja gezegd. Nu " + trade.partnerName + " nog.")
      : (trade.theyConfirmed ? trade.partnerName + " heeft ja gezegd. Bevestig jij ook?" : "Verandert er iets, dan vervallen beide ja's.") }));
    body.append(h("div", { class: "gkBtns" }, [
      h("button", { type: "button", class: "gkBtn gkGo", "data-act": "swap-confirm", "data-id": trade.tradeId, "data-rev": String(trade.revision),
        disabled: busy || trade.iConfirmed ? true : null }, [ico("check-mark", "plain"), trade.iConfirmed ? "Ja gezegd" : "Ja, ruilen"]),
      h("button", { type: "button", class: "gkBtn gkWarn", "data-act": "swap-cancel", "data-id": trade.tradeId, disabled: busy ? true : null },
        [ico("cancel", "plain"), "Afbreken"])]));
    return [paneHead("swap-bag", "Ruilen met " + trade.partnerName), body];
  }

  // ---- Fase 8 herstel: hulpjes voor winkel, markt en post ----
  // Een invulveld houdt zijn focus en cursor als het paneel opnieuw getekend wordt (bijv. als er post binnenkomt).
  function keepFocus(draw) {
    const active = document.activeElement;
    const key = active && root.contains(active) ? String(active.dataset?.focusKey || "") : "";
    let start = null;
    let end = null;
    if (key) { try { start = active.selectionStart; end = active.selectionEnd; } catch {} }
    draw();
    if (!key) return;
    const next = root.querySelector('[data-focus-key="' + key + '"]');
    if (!next || next === active) return;
    try {
      next.focus({ preventScroll: true });
      if (typeof start === "number" && typeof next.setSelectionRange === "function") next.setSelectionRange(start, end);
    } catch {}
  }
  function smallCell(itemId) {
    return h("div", { class: "gkCell", "data-rarity": catalogItem(itemId)?.rarity || "common" }, [itemVisual(itemId)]);
  }
  function dayTime(stamp) {
    const at = new Date(stamp || "");
    if (Number.isNaN(at.getTime())) return "";
    const time = String(at.getHours()).padStart(2, "0") + ":" + String(at.getMinutes()).padStart(2, "0");
    return (at.toDateString() === new Date().toDateString() ? "vandaag" : at.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" })) + " " + time;
  }
  // Wat de open winkel jou betaalt voor dit item (komt van de server; die rekent ook echt met dit bedrag).
  function shopSellInfo(itemId) {
    const vendor = ui.trade ? api.vendor(ui.trade.vendorId) : null;
    const found = (vendor?.sells || []).find(function (entry) { return entry.itemId === itemId; }) || null;
    if (found) return found;
    return vendor ? { itemId, canSell: false, priceMinor: 0, currencyRef: vendor.currencyRef || null, why: "Even wachten: de winkel kijkt wat het waard is." } : null;
  }
  function marketData() { return data().s05?.market || null; }
  function marketOpen() { return marketData()?.rules?.marketOn !== false; }
  function marketAccess(marketId) { return marketId && typeof api.market === "function" ? api.market(marketId) : null; }
  // Fase 8 herstel 2 (Kevin 12-11): de koper betaalt de marktbelasting bovenop de prijs (naar boven afgerond, net als de server:
  // marketTaxFor in node05-economy-runtime-service.js). De verkoper krijgt zijn hele prijs.
  function marketTax(gross, pct) {
    return num(gross) > 0 && num(pct) > 0 ? Math.ceil(num(gross) * num(pct) / 100) : 0;
  }
  function marketSellText(pickNow, qtyIn, priceIn, tax, m) {
    const qty = Math.max(1, Math.min(num(pickNow.quantity, 1), Math.round(num(qtyIn, 1))));
    const price = Math.round(num(priceIn, 0));
    const money = currencyName(m?.currencyId);
    if (price < 1) return "Vul een prijs in (minstens 1).";
    const gross = qty * price;
    const days = Math.max(1, num(m?.rules?.marketDays, 1));
    return "Je zet " + qty + "× " + pickNow.displayName + " neer voor " + fmt(price) + " " + money + " per stuk. Is alles verkocht, dan krijg je "
      + fmt(gross) + " " + money + "." + (num(tax) > 0 ? " De koper betaalt er " + num(tax) + " % marktbelasting bovenop (" + fmt(price + marketTax(price, tax)) + " per stuk)." : "")
      + " Het blijft " + days + (days === 1 ? " dag" : " dagen") + " staan; daarna komt het met de post terug.";
  }

  // Post binnen = een korte melding (en een stip op 📬 Post zolang je hem niet geopend hebt).
  function watchMail() {
    const mail = data().s05?.mail;
    if (!mail) return;
    const unread = num(mail.unreadCount);
    if (ui.mailSeen === null) {
      ui.mailSeen = unread;
      if (unread > 0) toast("Je hebt " + unread + (unread === 1 ? " nieuw bericht" : " nieuwe berichten") + " in je post (📬).", { icon: "envelope" });
      return;
    }
    if (unread > ui.mailSeen) {
      const newest = (mail.messages || []).find(function (entry) { return entry.state === "unread"; });
      toast(newest ? "Post van " + newest.fromName + ": " + newest.subject : "Je hebt nieuwe post.", { icon: "envelope" });
    }
    ui.mailSeen = unread;
  }

  // ---- Fase 8 herstel: de markt bij een NPC (onder het gesprek; je tas staat erboven) ----
  function sheetMarket() {
    const d = data();
    const m = marketData();
    const access = marketAccess(ui.market?.marketId);
    if (!access || !m) return [h("div", { class: "gkBody" }, [emptyNote("scales", "Deze markt is er niet meer.")])];
    if (m.rules?.marketOn === false) return [h("div", { class: "gkBody" }, [emptyNote("scales", "De markt is gesloten (Instellingen > Handel).")])];
    const marketClosed = serviceClosedText(access, "De markt");
    if (marketClosed) return [h("div", { class: "gkBody" }, [emptyNote("scales", marketClosed)])];
    const busy = Boolean(d.busy?.n05);
    const tab = ui.market.tab || "buy";
    const orders = m.orders || [];
    const mine = m.myOrders || [];
    const tax = num(m.taxPct);
    const tabs = h("div", { class: "gkMktTabs", role: "tablist" }, [["buy", "Kopen", orders.length], ["sell", "Verkopen", 0], ["mine", "Mijn aanbod", mine.length]].map(function (entry) {
      return h("button", { type: "button", class: "gkMktTab" + (tab === entry[0] ? " gkOn" : ""), "data-act": "mkt-tab", "data-id": entry[0], role: "tab",
        "aria-selected": tab === entry[0] ? "true" : "false" }, [entry[1] + (entry[2] ? " (" + entry[2] + ")" : "")]);
    }));
    // De tabjes blijven staan; alleen de inhoud eronder schuift.
    const body = h("div", { class: "gkBody" });
    if (tab === "buy") {
      if (!orders.length) body.append(emptyNote("scales", "Er staat nog niets op de markt. Zet zelf iets neer bij Verkopen."));
      else body.append(h("div", { class: "gkGrid" }, orders.map(function (order) {
        return h("button", { type: "button", class: "gkCell" + (ui.market.orderId === order.orderId ? " gkOn" : ""), "data-act": "mkt-order", "data-id": order.orderId,
          "data-rarity": catalogItem(order.itemId)?.rarity || "common", title: order.displayName + " van " + order.sellerName + ": " + fmt(order.unitPriceMinor) + " " + order.currencyName + " per stuk" },
        [itemVisual(order.itemId), order.quantityRemaining > 1 ? h("span", { class: "gkQty", text: "×" + fmt(order.quantityRemaining) }) : null,
          h("span", { class: "gkPrice" }, [currencyVisual(order.currencyId), fmt(order.unitPriceMinor)])]);
      })));
      const sel = orders.find(function (order) { return order.orderId === ui.market.orderId; });
      if (sel) {
        const funds = num((d.s03?.currencies || []).find(function (row) { return row.currencyId === sel.currencyId; })?.amountMinor);
        const all = Math.max(1, num(sel.quantityRemaining, 1));
        // De bevestiging: precies wat je betaalt (prijs + marktbelasting) en wat je krijgt.
        const one = num(sel.unitPriceMinor) + marketTax(sel.unitPriceMinor, tax);
        const whole = num(sel.unitPriceMinor) * all + marketTax(num(sel.unitPriceMinor) * all, tax);
        const confirm = "Je betaalt " + fmt(one) + " " + sel.currencyName + (tax > 0 ? " (" + fmt(sel.unitPriceMinor) + " + " + fmt(one - num(sel.unitPriceMinor)) + " marktbelasting)" : "")
          + " en krijgt 1× " + sel.displayName + " van " + sel.sellerName + "."
          + (all > 1 ? " Alles: " + fmt(whole) + " " + sel.currencyName + " voor " + all + "×." : "");
        body.append(h("div", { class: "gkBar gkMktBar" }, [smallCell(sel.itemId),
          h("div", { class: "gkBarText" }, [h("span", { text: sel.displayName + " · nog " + fmt(all) + " · van " + sel.sellerName }), h("small", { class: "gkPriceNote", text: confirm })]),
          h("div", { class: "gkBtnCol" }, [
            h("button", { type: "button", class: "gkBtn gkGo", "data-act": "mkt-buy", "data-id": sel.orderId, "data-key": "1", disabled: busy || funds < one ? true : null,
              title: funds < one ? "Niet genoeg " + sel.currencyName : null }, [ico("two-coins", "plain"), "Kopen ", coin(one, sel.currencyId)]),
            all > 1 ? h("button", { type: "button", class: "gkBtn", "data-act": "mkt-buy", "data-id": sel.orderId, "data-key": String(all),
              disabled: busy || funds < whole ? true : null }, ["Alles (" + all + ") ", coin(whole, sel.currencyId)]) : null])]));
      }
    } else if (tab === "sell") {
      const list = m.sellableItems || [];
      body.append(h("div", { class: "gkShopHint" }, [ico("scales", "plain"), h("span", { text: "Tik wat je wilt verkopen, kies hoeveel en je prijs. Je krijgt je hele prijs; de koper betaalt " + tax + " % marktbelasting erbovenop." })]));
      if (!list.length) body.append(emptyNote("knapsack", "Je hebt niets in je tas dat op de markt mag."));
      else body.append(h("div", { class: "gkGrid" }, list.map(function (entry) {
        return h("button", { type: "button", class: "gkCell" + (ui.market.itemId === entry.itemId ? " gkOn" : ""), "data-act": "mkt-pick", "data-id": entry.itemId,
          "data-key": String(entry.suggestedPriceMinor), "data-rarity": catalogItem(entry.itemId)?.rarity || "common", title: entry.displayName + " op de markt zetten" },
        [itemVisual(entry.itemId), entry.quantity > 1 ? h("b", { text: fmt(entry.quantity) }) : null]);
      })));
      const pickNow = list.find(function (entry) { return entry.itemId === ui.market.itemId; });
      if (pickNow) {
        const qty = Math.max(1, Math.min(pickNow.quantity, Math.round(num(ui.market.qty, 1))));
        const price = Math.max(1, Math.round(num(ui.market.price, pickNow.suggestedPriceMinor)));
        ui.market.qty = qty;
        ui.market.price = price;
        body.append(h("div", { class: "gkMktForm" }, [
          h("div", { class: "gkMktFormHead" }, [smallCell(pickNow.itemId), h("strong", { text: pickNow.displayName }), h("small", { text: "je hebt er " + fmt(pickNow.quantity) })]),
          h("label", { class: "gkMktField" }, [h("span", { text: "Hoeveel" }), h("input", { type: "number", min: "1", max: String(pickNow.quantity), step: "1", value: String(qty),
            inputmode: "numeric", "data-market-field": "qty", "data-focus-key": "mkt-qty" })]),
          h("label", { class: "gkMktField" }, [h("span", { text: "Prijs per stuk" }), h("input", { type: "number", min: "1", step: "1", value: String(price),
            inputmode: "numeric", "data-market-field": "price", "data-focus-key": "mkt-price" }), currencyVisual(m.currencyId)]),
          h("div", { class: "gkSwapConfirm" }, [ico("scroll-unfurled", "plain"), h("strong", { "data-mkt-confirm": "1", text: marketSellText(pickNow, qty, price, tax, m) })]),
          h("div", { class: "gkBtns" }, [h("button", { type: "button", class: "gkBtn gkGo", "data-act": "mkt-list", "data-id": pickNow.itemId, disabled: busy ? true : null },
            [ico("scales", "plain"), "Op de markt zetten"])])]));
      }
    } else {
      if (!mine.length) body.append(emptyNote("scales", "Je hebt niets op de markt staan."));
      else body.append(h("div", { class: "gkList" }, mine.map(function (order) {
        return h("div", { class: "gkCard gkMktMine" }, [smallCell(order.itemId),
          h("div", { class: "gkBarText" }, [h("span", { text: order.displayName + " · nog " + fmt(order.quantityRemaining) + " van " + fmt(order.quantityTotal) }),
            h("small", { class: "gkPriceNote", text: fmt(order.unitPriceMinor) + " " + order.currencyName + " per stuk · staat tot " + dayTime(order.expiresAt) })]),
          h("button", { type: "button", class: "gkBtn gkWarn", "data-act": "mkt-cancel", "data-id": order.orderId, disabled: busy ? true : null }, [ico("cancel", "plain"), "Terugnemen"])]);
      })));
    }
    return [tabs, body];
  }

  // ---- Fase 8 herstel: 📬 Post (je postbus; hoort bij je account, dus al je characters zien hem) ----
  // Fase 8 herstel 3 (Kevin 13-11): spullen sleep je uit je tas in de brief (geen keuzelijst meer); hooguit 6 soorten per brief.
  const POST_ITEM_KINDS = 6;
  function newLetter(to) {
    return { to: String(to || ""), subject: "", text: "", items: [], money: 0 };
  }
  // Hoeveel je van elk item in je tas hebt (wat je draagt telt niet, net als op de server).
  function bagCounts() {
    const counts = new Map();
    for (const row of inventoryEntries()) {
      const known = counts.get(row.entry.itemId);
      counts.set(row.entry.itemId, { name: row.name, qty: (known ? known.qty : 0) + bagEntryQuantity(row) });
    }
    return counts;
  }
  function postItems(c, counts = bagCounts()) {
    return (Array.isArray(c?.items) ? c.items : []).map(function (entry) {
      const have = counts.get(entry.itemId);
      const max = Math.max(1, num(have?.qty, 1));
      return { itemId: entry.itemId, name: have?.name || catalogItem(entry.itemId)?.displayName || entry.itemId, have: num(have?.qty, 0),
        quantity: Math.max(1, Math.min(max, Math.round(num(entry.quantity, 1)))) };
    });
  }
  function listNl(parts) {
    return parts.length < 2 ? parts.join("") : parts.slice(0, -1).join(", ") + " en " + parts[parts.length - 1];
  }
  function postConfirmText(c) {
    const to = String(c?.to || "").trim();
    const money = currencies()[0] || null;
    const amount = Math.max(0, Math.round(num(c?.money, 0)));
    const parts = postItems(c).map(function (entry) { return entry.quantity + "× " + entry.name; });
    if (amount > 0 && money) parts.push(fmt(amount) + " " + money.displayName);
    if (!to) return "Vul in aan wie je het stuurt.";
    return parts.length ? "Je stuurt " + listNl(parts) + " naar " + to + ". Dat gaat meteen uit je tas." : "Je stuurt een bericht naar " + to + " (zonder spullen).";
  }
  // Een item uit je tas in de brief (slepen of "In de brief"): een stapel gaat er helemaal in; het getal kun je daarna lager zetten.
  function attachToPost(key, options = {}) {
    const item = inventoryEntries().find(function (row) { return row.key === key; });
    if (!item) return false;
    if (item.def.tradable === false || item.def.questItem || item.category === "quest") { toast(item.name + " kun je niet versturen.", { tone: "error" }); return false; }
    if (!ui.post.compose) ui.post.compose = newLetter("");
    const c = ui.post.compose;
    if (!Array.isArray(c.items)) c.items = [];
    const have = num(bagCounts().get(item.entry.itemId)?.qty, 1);
    const known = c.items.find(function (entry) { return entry.itemId === item.entry.itemId; });
    if (known) known.quantity = Math.min(have, Math.round(num(known.quantity, 1)) + bagEntryQuantity(item));
    else if (c.items.length >= POST_ITEM_KINDS) { toast("Hooguit " + POST_ITEM_KINDS + " soorten items in één brief.", { tone: "error" }); return false; }
    else c.items.push({ itemId: item.entry.itemId, quantity: Math.min(have, bagEntryQuantity(item)) });
    store.item = null;
    ui.sure = "";
    save();
    if (options.render !== false) {
      renderSheet();
      renderPane();
    }
    return true;
  }
  // Een item uit je tas in de ruil (slepen): er komt de hele stapel bij wat er al lag (nooit meer dan je hebt).
  function offerToSwap(key) {
    const swap = openTrade();
    const item = inventoryEntries().find(function (row) { return row.key === key; });
    if (!swap || swap.state !== "open" || !item) return;
    const itemId = item.entry.itemId;
    const already = num((swap.give || []).find(function (line) { return line.itemId === itemId; })?.quantity, 0);
    const have = num(bagCounts().get(itemId)?.qty, 1);
    const qty = Math.max(1, Math.min(have, already + bagEntryQuantity(item)));
    if (qty === already) { toast("Alles van " + item.name + " ligt al in de ruil.", { icon: "swap-bag", ms: 2000 }); return; }
    api.run05("trade_offer", { tradeId: swap.tradeId, itemId, quantity: qty });
  }
  function postCompose(c, busy) {
    const money = currencies()[0] || null;
    const items = postItems(c);
    const field = function (label, children) { return h("label", { class: "gkMktField gkPostField" }, [h("span", { text: label })].concat(children)); };
    const itemList = h("div", { class: "gkPostItems" }, items.length ? items.map(function (entry) {
      return h("div", { class: "gkPostItem" }, [smallCell(entry.itemId), h("span", { class: "gkPostItemName", text: entry.name }),
        h("input", { type: "number", class: "gkPostQty", min: "1", max: String(Math.max(1, entry.have)), step: "1", value: String(entry.quantity), inputmode: "numeric",
          "data-post-item-qty": entry.itemId, "data-focus-key": "post-qty-" + entry.itemId, "aria-label": "Hoeveel " + entry.name }),
        h("button", { type: "button", class: "gkClose gkPostDetach", "data-act": "post-detach", "data-id": entry.itemId, title: "Uit de brief halen" }, [ico("cancel")])]);
    }) : [h("div", { class: "gkPostDropHint" }, [ico("knapsack", "plain"), h("span", { text: "Sleep spullen uit je tas (erboven) hierheen. Of tik in je tas op een item en kies In de brief." })])]);
    const textArea = h("textarea", { class: "gkPostInput", rows: "3", maxlength: "500", "data-post-field": "text", "data-focus-key": "post-text", placeholder: "Je bericht" });
    textArea.value = c.text || "";
    const sure = ui.sure === "post-send";
    return h("div", { class: "gkPostCompose" }, [
      field("Aan", [h("input", { type: "text", class: "gkPostInput", maxlength: "60", value: c.to || "", placeholder: "Naam van de speler", autocomplete: "off",
        "data-post-field": "to", "data-focus-key": "post-to" })]),
      field("Onderwerp", [h("input", { type: "text", class: "gkPostInput", maxlength: "60", value: c.subject || "", placeholder: "(mag leeg)", autocomplete: "off",
        "data-post-field": "subject", "data-focus-key": "post-subject" })]),
      field("Bericht", [textArea]),
      h("div", { class: "gkMktField gkPostField" }, [h("span", { text: "Spullen" }), itemList]),
      money ? field("Geld erbij", [h("input", { type: "number", class: "gkPostQty", min: "0", max: String(Math.max(0, money.amount)), step: "1", value: String(Math.max(0, Math.round(num(c.money, 0)))),
        inputmode: "numeric", "data-post-field": "money", "data-focus-key": "post-money", "aria-label": money.displayName }), currencyVisual(money.currencyId)]) : null,
      h("div", { class: "gkSwapConfirm" }, [ico("scroll-unfurled", "plain"), h("strong", { "data-post-confirm": "1", text: postConfirmText(c) })]),
      h("div", { class: "gkBtns" }, [
        h("button", { type: "button", class: "gkBtn gkGo" + (sure ? " gkSure" : ""), "data-act": "post-send", disabled: busy ? true : null },
          [ico("paper-plane", "plain"), sure ? "Zeker? Tik nog eens" : "Versturen"]),
        h("button", { type: "button", class: "gkBtn", "data-act": "post-cancel" }, [ico("cancel", "plain"), "Annuleren"])])]);
  }
  function postCard(msg, busy) {
    const open = ui.post.open === msg.mailId;
    const waiting = (msg.attachments || []).filter(function (entry) { return entry.state === "available"; });
    const visual = function (entry) { return entry.itemId ? itemVisual(entry.itemId) : currencyVisual(entry.currencyId); };
    const icon = msg.fromPlayerId ? "envelope" : String(msg.mailType || "").startsWith("market") ? "scales" : "scroll-unfurled";
    const card = h("div", { class: "gkCard gkPost" + (msg.state === "unread" ? " gkPostNew" : "") + (open ? " gkOn" : "") });
    card.append(h("button", { type: "button", class: "gkPostHead", "data-act": "post-open", "data-id": msg.mailId, "aria-expanded": open ? "true" : "false" }, [ico(icon),
      h("span", { class: "gkPostTitle" }, [h("b", { text: msg.subject || "(geen onderwerp)" }), h("small", { text: "van " + msg.fromName + " · " + dayTime(msg.createdAt) })]),
      waiting.length ? h("span", { class: "gkPostAtt" }, waiting.slice(0, 3).map(visual)) : null]));
    if (!open) return card;
    if (msg.body) card.append(h("p", { class: "gkPostText", text: msg.body }));
    if (waiting.length) card.append(h("div", { class: "gkGrid gkSwapGrid" }, waiting.map(function (entry) {
      return h("div", { class: "gkCell", "data-rarity": (entry.itemId ? catalogItem(entry.itemId)?.rarity : "") || "common", title: entry.displayName + (entry.quantityMinor > 1 ? " ×" + fmt(entry.quantityMinor) : "") },
        [visual(entry), entry.quantityMinor > 1 ? h("span", { class: "gkQty", text: "×" + fmt(entry.quantityMinor) }) : null]);
    })));
    const sure = ui.sure === "post-delete:" + msg.mailId;
    card.append(h("div", { class: "gkBtns" }, [
      msg.canClaim ? h("button", { type: "button", class: "gkBtn gkGo", "data-act": "post-claim", "data-id": msg.mailId, disabled: busy ? true : null }, [ico("chest", "plain"), "Ophalen"]) : null,
      msg.fromPlayerId ? h("button", { type: "button", class: "gkBtn", "data-act": "post-reply", "data-id": msg.mailId }, [ico("paper-plane", "plain"), "Antwoorden"]) : null,
      !msg.canClaim ? h("button", { type: "button", class: "gkBtn gkWarn" + (sure ? " gkSure" : ""), "data-act": "post-delete", "data-id": msg.mailId, disabled: busy ? true : null },
        [ico("trash-can", "plain"), sure ? "Zeker? Tik nog eens" : "Weggooien"]) : null]));
    return card;
  }
  function sheetPost() {
    const d = data();
    const mail = d.s05?.mail || { messages: [], unreadCount: 0, total: 0, max: 100, rules: {} };
    const busy = Boolean(d.busy?.n05);
    const list = mail.messages || [];
    const sendOff = mail.rules?.mailOn === false;
    const compose = ui.post.compose;
    // Fase 8 herstel 3: sleep iets uit je tas (erboven) op de post = in je brief (zonder brief begint er een nieuwe).
    const body = h("div", { class: "gkBody", "data-drop": sendOff ? null : "post" });
    body.append(h("div", { class: "gkBtns gkPostTools" }, [
      compose ? null : h("button", { type: "button", class: "gkBtn gkGo", "data-act": "post-new", disabled: sendOff ? true : null,
        title: sendOff ? "Post sturen staat uit in deze wereld" : null }, [ico("paper-plane", "plain"), "Nieuw bericht"]),
      list.some(function (entry) { return entry.canClaim; }) ? h("button", { type: "button", class: "gkBtn", "data-act": "post-claim-all", disabled: busy ? true : null },
        [ico("chest", "plain"), "Alles ophalen"]) : null]));
    if (compose) body.append(postCompose(compose, busy));
    if (!list.length && !compose) body.append(emptyNote("envelope", "Je postbus is leeg. Hier komt post van andere spelers en het geld van wat je op de markt verkocht."));
    for (const msg of list) body.append(postCard(msg, busy));
    body.append(h("div", { class: "gkPostFoot", text: fmt(mail.total) + " van " + fmt(mail.max) + " berichten · al je characters zien deze postbus" }));
    return [paneHead("envelope", "Post" + (num(mail.unreadCount) ? " (" + num(mail.unreadCount) + " nieuw)" : "")), body];
  }

  // Fase 5: 📖 vaardigheden. Vak 1 = vaste auto-aanval; de rest sleep je naar vak 2 of 3 (of tik op 2/3).
  // Vergrendeld zegt waarom. Een admin-account krijgt de maker-knoppen (level, XP).
  function sheetSkills() {
    const sk = skillsData();
    const level = Math.max(1, num(data().s03?.progression?.level, 1));
    const list = h("div", { class: "gkList" });
    if (sk?.auto) list.append(skillCard(sk.auto, { auto: true }));
    const entries = sk?.list || [];
    if (!entries.length) list.append(emptyNote("spell-book", "Je klasse heeft nog geen vaardigheden voor vak 2 en 3. De maker zet ze in de editor bij Instellingen > Klassen."));
    for (const entry of entries) list.append(skillCard(entry, { slots: sk.slots || {} }));
    const intro = h("p", { class: "gkSkillIntro", text: "Level " + level + ". Vak 1 slaat vanzelf door zolang je een vijand als doel hebt. Sleep een vaardigheid naar vak 2 of 3, of tik op 2 of 3." });
    const body = h("div", { class: "gkBody" }, [intro, list, data().isAdmin ? makerBox(level) : null]);
    return [head("spell-book", "Vaardigheden"), body];
  }
  function skillCard(entry, opts) {
    const facts = [opts.auto ? "Auto-aanval" : entry.kind === "heal" ? "Genezen" : "Schade", entry.manaCost ? entry.manaCost + " mana" : null,
      (Math.round(num(entry.cooldownMs) / 100) / 10) + " s", (Math.round(num(entry.rangeM) * 10) / 10) + " m"].filter(Boolean).join(" · ");
    const right = [];
    if (opts.auto) right.push(h("span", { class: "gkSkillTag", text: "Vak 1" }));
    else if (!entry.unlocked) right.push(h("button", { type: "button", class: "gkSkillLock", "data-act": "skill-locked", "data-id": entry.abilityId }, [ico("padlock"), h("span", { text: entry.lockText || "vergrendeld" })]));
    else for (const slot of [2, 3]) {
      right.push(h("button", { type: "button", class: "gkSkillPut" + (opts.slots[slot] === entry.abilityId ? " gkOn" : ""), "data-act": "skill-put", "data-id": entry.abilityId, "data-slot": String(slot), title: "Op vak " + slot + " zetten" }, [String(slot)]));
    }
    const drag = !opts.auto && entry.unlocked;
    return h("div", { class: "gkCard gkSkill" + (!opts.auto && !entry.unlocked ? " gkLocked" : ""), draggable: drag ? "true" : null, "data-drag-skill": drag ? entry.abilityId : null,
      title: drag ? "Sleep naar vak 2 of 3" : null }, [
      h("span", { class: "gkSkillIco" }, [ico(skillIcon(entry))]),
      h("div", { class: "gkSkillText" }, [h("strong", { text: entry.displayName }), h("small", { text: facts })]),
      h("div", { class: "gkSkillBtns" }, right)
    ]);
  }
  function makerBox(level) {
    const progression = data().s03?.progression || {};
    const xpLeft = Math.max(0, num(progression.nextLevelXp) - num(progression.xp));
    const atMax = num(progression.level, 1) >= num(progression.maxLevel, Infinity);
    return h("div", { class: "gkCard gkMaker" }, [
      h("strong", null, [ico("crown"), "Maker"]),
      h("div", { class: "gkBtns" }, [
        h("button", { type: "button", class: "gkBtn", "data-act": "maker-level", "data-id": String(Math.max(1, level - 1)), title: "Een level omlaag" }, ["Level −"]),
        h("button", { type: "button", class: "gkBtn gkGo", "data-act": "maker-level", "data-id": String(level + 1), title: "Een level omhoog" }, ["Level +"]),
        h("button", { type: "button", class: "gkBtn", "data-act": "maker-xp", "data-id": "100", title: "100 XP erbij" }, ["+100 XP"])
      ]),
      h("small", { text: atMax ? "Hoogste level bereikt." : "Nog " + fmt(xpLeft) + " XP tot level " + (level + 1) + "." })
    ]);
  }
  function runMakerProgress(action, payload, suppressHpDrop = false) {
    const beforeLevel = Math.max(1, num(data().s03?.progression?.level, 1));
    const keepPanelOpen = root.dataset.panel === "open";
    const keepTab = store.tab;
    if (suppressHpDrop) ui.makerLevelPending += 1;
    const finish = function (result, showLevelUp) {
      const afterLevel = Math.max(1, num(result?.snapshot?.progression?.level, num(data().s03?.progression?.level, beforeLevel)));
      if (showLevelUp && afterLevel > beforeLevel) levelUp(afterLevel, beforeLevel);
      if (suppressHpDrop) ui.makerLevelPending = Math.max(0, ui.makerLevelPending - 1);
      // Een level omlaag verlaagt ook de maximale levens. Dat mag op kleine schermen niet als
      // gevecht worden gezien en het geopende Vaardigheden-tabblad inklappen.
      if (keepPanelOpen) {
        store.panel = "open";
        store.tab = keepTab;
        ui.combatAt = -1e9;
        ui.effective = "";
        render();
      }
    };
    Promise.resolve(api.run03(action, null, Object.assign({ skipMoveToTarget: true }, payload))).then(function (result) {
      finish(result, true);
    }, function () {
      finish(null, false);
    });
  }

  // Characters: per klasse een eigen character met eigen tas, level en plek. Wisselen laadt de game opnieuw.
  function loadCharacters(force) {
    if (ui.charsBusy || (!force && ui.chars && performance.now() - ui.charsAt < 20000)) return;
    ui.charsBusy = true;
    api.fetchJson("/api/game/characters").then(function (result) {
      // Kevin 2-12: de keuzes van de kaart ✂️ Character maken gaan mee (anders zei het venster "nog niets te kiezen").
      ui.chars = { classes: Array.isArray(result?.classes) ? result.classes : [], look: result?.look || null, lookSource: result?.lookSource || null };
    }).catch(function (error) {
      ui.chars = { classes: [], error: error?.message || "Laden lukte niet." };
    }).finally(function () {
      ui.charsBusy = false;
      ui.charsAt = performance.now();
      renderSheet();
    });
  }
  function sheetChars() {
    loadCharacters(false);
    if (ui.maker && ui.chars && !ui.chars.error) {
      const made = sheetMaker();
      if (made) return made;
    }
    const body = h("div", { class: "gkBody" });
    // U2b-2: op het kiesscherm staat het character van de aangeklikte klasse in de wereld (eerst: je actieve klasse).
    // Kevin 2-12: klik op een kaartje om tussen de klassen te wisselen.
    let shownId = null;
    if (ui.stage && ui.chars?.classes && typeof api.stageShow === "function") {
      const shown = ui.chars.classes.find(function (entry) { return entry.classId === ui.stagePick; })
        || ui.chars.classes.find(function (entry) { return entry.character?.active; }) || ui.chars.classes.find(function (entry) { return entry.character; }) || ui.chars.classes[0];
      if (shown) {
        shownId = shown.classId;
        api.stageShow({ classId: shown.classId, model: shown.character?.modelAssetId || (shown.models || [])[0] || null, look: shown.character?.look || null, gearIds: shown.gearIds || [] });
      }
    }
    const list = h("div", { class: "gkList" });
    if (!ui.chars) list.append(emptyNote("hourglass", "Laden..."));
    else if (ui.chars.error) list.append(emptyNote("info", ui.chars.error));
    else if (!ui.chars.classes.length) list.append(emptyNote("pointy-hat", "Er zijn nog geen klassen. Maak ze in de editor onder Instellingen > Klassen."));
    for (const entry of ui.chars?.classes || []) {
      const character = entry.character;
      const status = character ? (character.active && !ui.stage ? "Je speelt nu" : "Level " + character.level) : "Nog niet gespeeld";
      const lit = ui.stage ? entry.classId === shownId : character?.active;
      const card = h("div", { class: "gkCard" + (lit ? " gkOn" : "") + (ui.stage ? " gkPick" : ""), "data-act": ui.stage ? "stagePick" : null, "data-class": ui.stage ? entry.classId : null }, [
        h("h3", null, [ico("pointy-hat"), h("span", { text: entry.displayName }), h("small", { text: status })]),
        h("div", { class: "gkStats" }, [stat("hearts", fmt(entry.healthMax)), stat("broadsword", fmt(entry.attackPower)), stat("checked-shield", fmt(entry.armor)), stat("healing", fmt(entry.healPower))]),
        entry.description ? h("p", { text: entry.description }) : null
      ]);
      // U2b (Kevin 2-12): lichaam, gezicht, kapsel, baard, kleuren en lengte kies je in het maakvenster (✂️ Uiterlijk).
      const models = Array.isArray(entry.models) ? entry.models : [];
      // Kevin 2-12: de knop staat er altijd (ook als er nog niets te kiezen is: dan zegt het venster wat je moet doen).
      const canMake = true;
      const btns = [];
      // Op het kiesscherm kun je ook met je laatste character verder spelen.
      if (!character?.active || ui.stage) btns.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": !character && canMake ? "makerOpen" : "play", "data-class": entry.classId },
        [ico(character ? "pointy-hat" : "sparkles", "plain"), character ? "Spelen" : "Nieuw character"]));
      if (character && canMake) btns.push(h("button", { type: "button", class: "gkBtn", "data-act": "makerOpen", "data-class": entry.classId, title: "Lichaam, gezicht, haar, kleuren en lengte" },
        [ico("palette", "plain"), "Uiterlijk"]));
      if (btns.length) card.append(h("div", { class: "gkBtns" }, btns));
      list.append(card);
    }
    body.append(list);
    return [head("pointy-hat", "Characters"), body];
  }

  // Werkbank Fase 10 (Kevin 15-11): 👥 vrienden. Toevoegen op naam; verzoeken accepteren of weigeren; 🟢 = online.
  function sheetFriends() {
    const list = friendsList();
    const body = h("div", { class: "gkBody" });
    const input = h("input", { type: "text", class: "gkFriendName", maxlength: "40", placeholder: "Naam van een speler", "aria-label": "Naam van een speler", enterkeyhint: "send", autocomplete: "off" });
    input.value = ui.friendName || "";
    input.addEventListener("input", function () { ui.friendName = input.value; });
    input.addEventListener("keydown", function (event) {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      addFriendByName();
    });
    body.append(h("div", { class: "gkFriendAdd" }, [input, h("button", { type: "button", class: "gkBtn gkGo", "data-act": "friend-add-name" }, [ico("shaking-hands", "plain"), "Toevoegen"])]));
    const rows = h("div", { class: "gkList" });
    if (!list.length) rows.append(emptyNote("shaking-hands", "Nog geen vrienden. Typ hierboven een naam, of houd een speler ingedrukt (rechtsklik) en kies Vriend worden."));
    const btn = function (act, id, icon, label, extra) {
      return h("button", { type: "button", class: "gkBtn" + (extra ? " " + extra : ""), "data-act": act, "data-id": id, title: label }, [ico(icon, "plain"), label]);
    };
    for (const friend of list) {
      const btns = [];
      if (friend.state === "in") btns.push(btn("friend-accept", friend.id, "check-mark", "Accepteren", "gkGo"), btn("friend-remove", friend.id, "cancel", "Weigeren"));
      else if (friend.state === "out") btns.push(btn("friend-remove", friend.id, "cancel", "Intrekken"));
      else {
        if (friend.online) btns.push(btn("friend-whisper", friend.id, "lips", "Fluisteren"), btn("party-invite", friend.id, "three-friends", "Uitnodigen"));
        btns.push(ui.sure === "unfriend:" + friend.id ? btn("friend-remove", friend.id, "trash-can", "Zeker?", "gkWarn") : btn("friend-remove", friend.id, "trash-can", "Weg"));
      }
      const note = friend.state === "in" ? "wil je vriend worden" : friend.state === "out" ? "wacht op antwoord" : friend.online ? "online" : "offline";
      rows.append(h("div", { class: "gkFriend gkFriend--" + friend.state }, [
        h("i", { class: "gkFriendDot" + (friend.online ? " gkOn" : ""), "aria-hidden": "true" }),
        h("span", { class: "gkFriendText" }, [h("b", { text: friend.name }), h("small", { text: note })]),
        h("div", { class: "gkFriendBtns" }, btns)]));
    }
    body.append(rows);
    return [head("shaking-hands", "Vrienden"), body];
  }
  function addFriendByName() {
    const name = String(ui.friendName || "").trim();
    if (!name) { toast("Typ eerst de naam van een speler.", { icon: "shaking-hands", ms: 2500 }); return; }
    if (!api.friendAdd || !api.friendAdd({ name })) { toast("Geen verbinding met de server.", { tone: "error" }); return; }
    ui.friendName = "";
    ui.sig.sheet = "";
    renderSheet();
  }

  // Werkbank Fase 10 (10b): 📚 kennisboek: de verhalen die je las, per kopje. Tik er een aan om hem nog eens te lezen.
  function sheetLore() {
    const d = data();
    const lore = d.lore || {};
    const reads = Array.isArray(d.loreReads) ? d.loreReads : null;
    const body = h("div", { class: "gkBody" });
    if (!reads) { body.append(emptyNote("hourglass", "Laden...")); return [head("open-book", "Kennisboek"), body]; }
    const known = reads.filter(function (row) { return lore[row.loreId]; });
    body.append(h("div", { class: "gkLoreCount", text: known.length + " van " + Object.keys(lore).length + " verhalen gevonden" }));
    if (!known.length) body.append(emptyNote("open-book", "Nog leeg. Kijk goed rond: een grafsteen, een boek of een bord kun je soms lezen (klik erop)."));
    const byTitle = new Map();
    for (const row of known) {
      const entry = lore[row.loreId];
      const title = entry.category || "Verhalen";
      if (!byTitle.has(title)) byTitle.set(title, []);
      byTitle.get(title).push({ id: row.loreId, entry });
    }
    for (const title of Array.from(byTitle.keys()).sort(function (a, b) { return a.localeCompare(b); })) {
      const list = h("div", { class: "gkList" });
      for (const item of byTitle.get(title).sort(function (a, b) { return String(a.entry.title).localeCompare(String(b.entry.title)); })) {
        list.append(h("button", { type: "button", class: "gkLoreRow", "data-act": "lore-open", "data-id": item.id }, [ico("open-book"), h("span", { text: item.entry.title || "Verhaal" })]));
      }
      body.append(h("h3", { class: "gkLoreHead", text: title }), list);
    }
    return [head("open-book", "Kennisboek"), body];
  }
  // Een verhaal in beeld (in het gesprek-vak, zoals een brief). first = net voor het eerst gelezen.
  function readLore(loreId, options = {}) {
    if (!loreId || !(data().lore || {})[loreId]) return;
    store.item = null;
    ui.story = { kind: "lore", loreId: String(loreId), first: options.first === true, fromBook: options.fromBook === true };
    if (options.fromBook !== true && Number.isFinite(Number(options.sourceX)) && Number.isFinite(Number(options.sourceZ))) {
      ui.talkAnchor = {
        x: Number(options.sourceX),
        z: Number(options.sourceZ),
        leaveMeters: Math.max(1, num(options.leaveMeters, TALK_LEAVE_M))
      };
    }
    ui.dockPick = "talk";
    save();
    applyLayout();
    render();
    if (options.first) toast("📚 Nieuw in je kennisboek: " + ((data().lore || {})[loreId].title || "Verhaal") + " (J)", { icon: "open-book", ms: 3500 });
  }

  // Kevin 2-12: uitleg achter een rond i-knopje (zoals in de editor), zodat Instellingen compact en makkelijk te lezen is.
  // Muis erop = uitleg als tooltip; tikken = uitleg open of dicht onder de naam.
  function tipLabel(label, note) {
    if (!note) return h("span", { text: label });
    const open = ui.tipOpen === label;
    return h("span", null, [label, h("button", { type: "button", class: "gkInfo" + (open ? " gkOn" : ""), title: note, "aria-label": "Uitleg",
      "aria-expanded": open ? "true" : "false", "data-act": "tip", "data-id": label }, ["i"]), open ? h("small", { text: note }) : null]);
  }

  function sheetSettings() {
    const d = data();
    const toggle = function (id, icon, label, note, on) {
      return h("div", { class: "gkRow" }, [ico(icon), tipLabel(label, note),
        h("button", { type: "button", class: "gkSwitch" + (on ? " gkOn" : ""), "data-act": "set", "data-id": id, role: "switch", "aria-checked": on ? "true" : "false", title: label })]);
    };
    const sizes = h("div", { class: "gkSeg" }, [["s", "S"], ["m", "M"], ["l", "L"]].map(function (pair) {
      return h("button", { type: "button", class: store.size === pair[0] ? "gkOn" : null, "data-act": "size", "data-id": pair[0] }, [pair[1]]);
    }));
    const serverRows = [
      toggle("healthPing", "info", "Ping", "Vertraging van jouw verbinding met de server.", healthSettingOn("healthPing")),
      toggle("healthTps", "hourglass", "TPS", "Werkelijke server-ticks per seconde.", healthSettingOn("healthTps")),
      toggle("healthMspt", "hourglass", "MSPT", "Gemiddelde rekentijd van één server-tick.", healthSettingOn("healthMspt")),
      toggle("healthCpu", "cog", "Server-CPU", "Belasting van het game-serverproces.", healthSettingOn("healthCpu")),
      toggle("healthGpu", "cog", "GPU", "Belasting van de grafische kaart van jouw apparaat. Kan de browser die niet meten (telefoon), dan staat hij uit beeld.", healthSettingOn("healthGpu")),
      toggle("healthMob", "cog", "CPU mob", "Hoe druk de processor van jouw apparaat (telefoon, laptop of pc) met de game is. Rond 100% = de processor houdt het niet bij, ook al is de GPU rustig. Wijs hem aan voor waar de tijd heen gaat.", healthSettingOn("healthMob")),
      toggle("healthPacketLoss", "info", "Packet loss", "Recente ping-metingen zonder antwoord.", healthSettingOn("healthPacketLoss")),
      toggle("healthBattery", "info", "Accu", "Hoeveel er nog in de accu van je telefoon of laptop zit (⚡ = laadt op). Alleen als de browser het laat zien.", healthSettingOn("healthBattery")),
      toggle("healthClock", "hourglass", "Tijd", "De echte tijd, alleen bij volledig scherm (dan zie je de klok van je telefoon of computer niet).", healthSettingOn("healthClock"))
    ];
    // Kevin 2-12: Spelbeeld in Laag, Midden, Hoog of Eigen; alleen bij Eigen zie je alle schuifjes en knoppen.
    const quality = QUALITY[store.quality] ? store.quality : "custom";
    const customRows = quality !== "custom" ? [] : [
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Scherpte", "1 = standaard. Hoger is scherper (fijn op een telefoon), maar zwaarder voor de computer."),
        h("div", { class: "gkSeg" }, PIXEL_STEPS.map(function (step) {
          return h("button", { type: "button", class: Number(store.pixels) === step ? "gkOn" : null, "data-act": "pixels", "data-id": String(step) }, [String(step)]);
        }))]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Lampen tegelijk", "Alleen de dichtstbijzijnde lampen branden; ze gaan aan en uit als je loopt. Lager is lichter voor de computer. 0 = alle."),
        lampLimitControl()]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Echte lampen", "Zoveel lampen dichtbij kleuren muren, grond en characters echt. Zwaar voor een oude laptop: 0 = alleen de gloed. Bij het schuiven hapert het beeld heel even."),
        realLampControl()]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Voeten op de grond", "Elke voet op zijn eigen hoogte (bult, helling, trap) voor characters tot zo ver weg, hooguit 8 tegelijk. Lager is lichter voor de computer. 0 = uit."),
        footIkControl()]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Bomen en objecten tot", "Bomen, huizen, NPC's en andere dingen tot zo ver weg. Gaat voor de editor (Project > Objecten laden tot), ook verder. Lager is veel lichter voor de computer. 0 = zoals de editor."),
        treeRangeControl()]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Downloaden tot", "Pas als een huis, boom, NPC of vijand zo dichtbij komt, wordt zijn model gedownload; wat verder staat komt pas als je erheen loopt (met het laadbalkje). Lager = sneller in de game op een trage verbinding. Lager dan Bomen en objecten tot = je ziet het pas als het binnen is. Gaat voor de editor (Project > Downloaden tot). 0 = zoals de editor."),
        downloadRangeControl()]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Mist en zicht tot", "Tot hoe ver je kijkt met de camera achter je; daar loopt de wereld weg in de mist. Gaat voor de editor (Project > Zichtafstand), ook verder. Korter is veel lichter voor de computer (minder land). 0 = zoals de editor."),
        viewRangeControl()]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Schaduw tot", "Alleen wat zo dichtbij staat werpt schaduw (bomen, characters). Kleiner is veel lichter voor de computer en de schaduw wordt scherper. 0 = geen schaduw."),
        shadowRangeControl()]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Uitrusting samenvoegen", "Lijf en harnas van een speler worden 1 geheel met 1 plaatje (1 tekenbeurt per speler), en wapens van anderen worden per soort in 1 keer getekend. Zet even uit om het verschil te zien (Draw in het meet-paneel)."),
        h("div", { class: "gkSeg" }, [
          h("button", { type: "button", class: store.merge !== false ? "gkOn" : null, "data-act": "merge", "data-id": "on" }, ["Aan"]),
          h("button", { type: "button", class: store.merge === false ? "gkOn" : null, "data-act": "merge", "data-id": "off" }, ["Uit"])
        ])]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Schaduw van anderen", "Vlekje = een zachte vlek onder andere spelers, NPC's en vijanden; alle vlekjes samen kosten 1 tekenbeurt. Echt = hun echte schaduw (zwaar met veel spelers). Jij houdt altijd je echte schaduw."),
        h("div", { class: "gkSeg" }, [
          h("button", { type: "button", class: store.blobs !== false ? "gkOn" : null, "data-act": "blobs", "data-id": "on" }, ["Vlekje"]),
          h("button", { type: "button", class: store.blobs === false ? "gkOn" : null, "data-act": "blobs", "data-id": "off" }, ["Echt"])
        ])]),
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Wapens van anderen tot", "Verder weg zie je andere spelers zonder wapen en zonder schaduw. Lager is lichter voor de computer. 0 = altijd."),
        gearRangeControl()]),
      h("div", { class: "gkRow" }, [ico("person"), tipLabel("Spelers volledig", "Zoveel andere spelers het dichtst bij je zie je helemaal (lijf, harnas, bewegen). Wie verder weg staat wordt een plaatje van zichzelf: bijna gratis, alle plaatjes samen 1 tekenbeurt. Een volledige speler in harnas kost zo'n 7.000 driehoeken. Gaat voor de editor (Project > Spelers volledig). 0 = zoals de editor."),
        fullPlayersControl()]),
    ];
    const viewRows = [
      h("div", { class: "gkRow" }, [ico("sparkles"), tipLabel("Beeldkwaliteit", "Laagst = voor een oude laptop: iets waziger en alles dichtbij. Laag = licht voor een telefoon. Midden = de gewone keuze. Hoog = verder kijken, meer schaduw en lampen (zwaarder). Eigen = alle schuifjes en knoppen zelf instellen."),
        h("div", { class: "gkSeg" }, QUALITY_STEPS.map(function (pair) {
          return h("button", { type: "button", class: quality === pair[0] ? "gkOn" : null, "data-act": "quality", "data-id": pair[0] }, [pair[1]]);
        }))])
    ].concat(customRows, [
      toggle("minimap", "compass", "Minimap", "Rechtsboven. Klik op de kaart om te lopen; zoom alleen met de ronde knop rechtsonder. M of de kaartknop opent de grote kaart.", store.minimap),
      h("div", { class: "gkRow" }, [ico("treasure-map"), tipLabel("Kaarten", "Wat je op de grote en kleine kaart ziet, grootte van de kaarticonen, je pin."),
        h("button", { type: "button", class: "gkBtn", "data-act": "bigmap-open" }, ["Instellen"])]),
      h("div", { class: "gkRow" }, [ico("resize"), tipLabel("Taggrootte", "Namen en levensbalkjes boven alle objecten en spelers. 100% volgt de standaard uit de editor. Dichtbij groter, veraf kleiner."), tagScaleControl()]),
      toggle("nameWorld", "talk", "Namen van NPC's en spullen", "Boven NPC's, vijanden, grondstoffen en items.", store.nameWorld),
      toggle("namePlayers", "person", "Namen van andere spelers", null, store.namePlayers),
      toggle("nameSelf", "person", "Mijn eigen naam", "Boven je eigen poppetje.", store.nameSelf),
      has("float_numbers_hud") ? toggle("floatNums", "heart-plus", "Zwevende getallen", "Klein boven spelers en vijanden: rood schade, groen genezen, blauw mana.", store.floatNums !== false) : null,
      toggle("music", store.music ? "musical-notes" : "speaker-off", "Muziek en geluid", null, store.music),
      ...AUDIO_VOLUMES.map(function ([key, label, icon, , text]) {
        return h("div", { class: "gkRow" }, [ico(icon), tipLabel(label, text + " Jouw volume: 0% = stil. Muziek en geluid moet aan staan."), audioVolumeControl(key, label)]);
      }),
      h("div", { class: "gkRow" }, [ico("speaker"), h("span", { text: "Standaardvolumes" }), h("button", { type: "button", class: "gkBtn", "data-act": "audio-reset" }, ["Herstellen"])]),
      toggle("combatFold", "crossed-swords", "Paneel klein tijdens gevecht", "Op een telefoon of smal venster: na het gevecht komt het terug.", store.combatFold),
      h("div", { class: "gkRow" }, [ico("resize"), tipLabel("Grootte van het scherm", "Knoppen, kaart en paneel."), sizes]),
      data().cameraChoice ? h("div", { class: "gkRow" }, [ico("compass"), tipLabel("Camera", "Van boven: klik of tik om te lopen. Achter je: draai met de rechtermuisknop of door te slepen, loop met WASD of de joystick."),
        h("div", { class: "gkSeg" }, [["", "Standaard"], ["top-down", "Van boven"], ["third-person", "Achter je"]].map(function (pair) {
          return h("button", { type: "button", class: (store.camera || "") === pair[0] ? "gkOn" : null, "data-act": "camera", "data-id": pair[0] }, [pair[1]]);
        }))]) : null,
      h("div", { class: "gkRow" }, [ico("knapsack"), h("span", { text: "Grootte interface" }), interfaceScaleControl()]),
      h("div", { class: "gkRow" }, [ico("palette"), tipLabel("Kleur van de iconen", "Kleur = elk icoon zijn eigen kleur."),
        h("div", { class: "gkSeg" }, ICON_COLORS.map(function (pair) {
          return h("button", { type: "button", class: (store.icoColor === pair[0] ? "gkOn" : "") + " gkSwatch gkSwatch--" + pair[0], "data-act": "icocolor", "data-id": pair[0], title: pair[1] }, [pair[1]]);
        }))]),
      toggle("icoAnim", "sparkles", "Bewegende iconen", "Het actieve tabblad en de knoppen bewegen zachtjes.", store.icoAnim),
      d.isAdmin ? toggle("debug", "crown", "Prestatie-info (admin)", "Klein venster met FPS, frametijd, draws en tris.", store.debug) : null,
      d.isAdmin ? toggle("debugDetail", "info", "Extra detail (prestatie-info)", "GPU/CPU en geschatte tris per soort en model, inclusief schaduw. Alleen gemeten als prestatie-info aan staat.", store.debugDetail) : null
    ]).filter(Boolean);
    const list = h("div", { class: "gkList" }, [
      h("div", { class: "gkRow" }, [ico("magic-portal"), tipLabel("Vastgelopen?", "Terug naar je laatste portal of respawnplek."),
        h("button", { type: "button", class: "gkBtn", "data-act": "unstuck", disabled: d.busy?.n03 || d.defeated }, ["Unstuck"])]),
      h("div", { class: "gkRow" }, [ico("pointy-hat"), tipLabel("Characters", "Kies of wissel van character."),
        h("button", { type: "button", class: "gkBtn", "data-act": "tab", "data-id": "chars" }, ["Openen"])]),
      h("div", { class: "gkRow" }, [ico("exit-door"), tipLabel("Uitloggen", "Stoppen met spelen; je voortgang blijft bewaard."),
        h("button", { type: "button", class: "gkBtn gkWarn", "data-act": "tab", "data-id": "logout" }, ["Openen"])]),
      toggle("autoLoot", "chest", "Automatisch buit pakken", "Aan = alle buit gaat meteen in je tas. Uit = bij een mix (bijv. goud én een vacht) kies je zelf wat je meeneemt; één soort gaat altijd meteen in je tas.", store.autoLoot === true),
      sectionGroup("settings-server", "Serverstatus onderin", serverRows, true),
      sectionGroup("settings-view", "Spelbeeld", viewRows, true),
      d.isAdmin ? sectionGroup("settings-bots", "Bots (admin)", botRows(), false) : null,
      h("p", { class: "gkCredits" }, ["Iconen: ", h("a", { href: "https://game-icons.net", target: "_blank", rel: "noopener", text: "game-icons.net" }), " (Lorc, Delapouite en anderen), CC BY 3.0"])
    ]);
    return [head("cog", "Instellingen"), h("div", { class: "gkBody" }, [list])];
  }

  // Kevin 20-11: bots loslaten om te zien of de game en de server het trekken. De stand komt elke 2 s zolang
  // Instellingen open staat.
  function botsVisible() {
    return root.dataset.panel === "open" && store.tab === "settings" && data().isAdmin === true;
  }

  function botsPoll() {
    ui.botsTimer = 0;
    if (!botsVisible()) return;
    ui.botsTimer = -1;
    Promise.resolve(api.fetchJson("/api/game/bots")).then(function (result) {
      ui.bots = result || null;
      renderSheet();
    }).catch(function () {}).then(function () {
      ui.botsTimer = botsVisible() ? setTimeout(botsPoll, 2000) : 0;
    });
  }

  function botsAction(body) {
    if (ui.botsBusy) return;
    ui.botsBusy = body.action === "profile" ? "profile" : true;
    if (body.action === "profile") toast("Meten... " + body.seconds + " s. Laat de bots lopen.", { icon: "hourglass", ms: 3000 });
    renderSheet();
    Promise.resolve(api.postJson("/api/game/bots", body)).then(function (result) {
      if (result) ui.bots = result;
      if (body.action === "add") toast(body.trace ? "1 bot met logboek komt naast je." : body.count + " bots komen naast je.", { icon: "person", ms: 2500 });
      else if (body.action === "profile") toast("Meting klaar: zie Bots (admin).", { icon: "hourglass", ms: 2500 });
      else if (body.action === "wipe") toast((result?.wiped || 0) + " bot-accounts gewist. Nieuwe bots beginnen op level 1.", { icon: "trash-can", ms: 3000 });
      else toast("Alle bots zijn weg.", { icon: "person", ms: 2500 });
    }).catch(function (error) {
      toast(error?.message || "Bots: dat lukte niet.", { tone: "error" });
    }).then(function () {
      ui.botsBusy = false;
      renderSheet();
    });
  }

  function botRows() {
    if (!ui.botsTimer) ui.botsTimer = setTimeout(botsPoll, ui.bots ? 2000 : 0);
    const b = ui.bots || {};
    const max = num(b.max, 100);
    const running = num(b.running, 0);
    const doing = Object.entries(b.doing || {}).sort(function (x, y) { return y[1] - x[1]; }).map(function (pair) { return pair[1] + " " + pair[0]; }).join(", ");
    const detail = running
      ? "Kills " + num(b.kills, 0) + " · quests " + num(b.questsAccepted, 0) + " aangenomen, " + num(b.questsDone, 0) + " af · verzameld " + num(b.gathered, 0)
        + " · dood " + num(b.deaths, 0) + (b.downKbPerBot !== null && b.downKbPerBot !== undefined ? " · verkeer per bot " + b.downKbPerBot + " KB/s (max " + b.downKbPerBotMax + "), " + b.upMsgsPerBot + " berichten/s naar de server" : "")
        + (doing ? " · nu: " + doing : "") + (Array.isArray(b.errors) && b.errors.length ? " · laatste fout: " + b.errors[b.errors.length - 1] : "")
      : "Ze komen in een kring naast je staan en spelen als echte spelers (eigen verbinding).";
    return [
      h("div", { class: "gkRow" }, [ico("person"), tipLabel("Bots loslaten", "Bots lopen, vechten, verzamelen en doen quests, zoals spelers. Hooguit " + max + " tegelijk."),
        h("div", { class: "gkSeg" }, [5, 10, 25].map(function (n) {
          return h("button", { type: "button", "data-act": "bots-add", "data-id": String(n), disabled: ui.botsBusy || running >= max }, ["+" + n]);
        }))]),
      // Kevin 21-11: één bot met logboek, om te zien waar hij vastloopt (bijv. bij de brug).
      h("div", { class: "gkRow" }, [ico("scroll-unfurled"), tipLabel("1 bot met logboek", "Zet hem waar je wilt testen (bijv. voor de brug). Alles wat hij doet komt hieronder en in een bestand op de server."),
        h("button", { type: "button", class: "gkBtn", "data-act": "bots-trace", disabled: ui.botsBusy || running >= max }, ["+1"])]),
      b.trace ? h("div", { class: "gkRow" }, [h("span", null, ["Logboek " + b.trace.name + (b.trace.file ? " (" + b.trace.file + ")" : "")].concat((b.trace.lines || []).map(function (line) {
        return h("small", { text: line });
      })))]) : null,
      h("div", { class: "gkRow" }, [ico("crossed-swords"), running ? h("span", null, [running + " bots (" + num(b.connected, 0) + " verbonden, " + num(b.minutes, 0) + " min)", h("small", { text: detail })]) : tipLabel("Geen bots", detail),
        h("button", { type: "button", class: "gkBtn gkWarn", "data-act": "bots-stop", disabled: ui.botsBusy || !running }, ["Alle bots weg"])]),
      // Kevin 21-11: schone lei: alle bot-accounts helemaal wissen (level, tas, quests, account). Twee keer klikken.
      h("div", { class: "gkRow" }, [ico("trash-can"), tipLabel("Schone lei", "Wist alle bot-accounts helemaal (level, tas, quests, account). Nieuwe bots beginnen op level 1."),
        h("button", { type: "button", class: "gkBtn gkWarn", "data-act": "bots-wipe", disabled: Boolean(ui.botsBusy) }, [ui.botsWipeArmed && Date.now() - ui.botsWipeArmed < 5000 ? "Zeker? Klik nog eens" : "Alles wissen"])]),
      // Kevin 21-11: meten waar de servertijd heen gaat (15 s CPU-profiel in de server zelf).
      h("div", { class: "gkRow" }, [ico("hourglass"), tipLabel("Waar gaat de servertijd heen?", "Meet 15 seconden terwijl de bots lopen. Maak daarna een schermfoto van de uitkomst."),
        h("button", { type: "button", class: "gkBtn", "data-act": "bots-profile", disabled: Boolean(ui.botsBusy) }, [ui.botsBusy === "profile" ? "Meet..." : "Meten"])]),
      b.profileSoon ? h("div", { class: "gkRow" }, [h("span", null, ["Meting volgt vanzelf, 45 s na de laatste groep (15 s meten)."])]) : null,
      b.profile ? h("div", { class: "gkRow" }, [h("span", null, [
        "Meting" + (b.profile.bots ? " bij " + b.profile.bots + " bots" : "") + " (" + b.profile.seconds + " s): server bezig " + b.profile.busyPct + "%, geheugen opruimen " + b.profile.gcPct + "%",
        h("small", { text: "Per bestand: " + (b.profile.files || []).map(function (row) { return row.pct + "% " + row.name; }).join(" · ") }),
        h("small", { text: "Per functie: " + (b.profile.functions || []).slice(0, 12).map(function (row) { return row.pct + "% " + row.name; }).join(" · ") })
      ])]) : null
    ];
  }

  function sheetLogout() {
    return [head("exit-door", "Uitloggen"), h("div", { class: "gkBody" }, [h("div", { class: "gkList" }, [
      emptyNote("exit-door", "Wil je stoppen met spelen? Je character, tas en plek blijven bewaard."),
      // U2b-2 (Kevin 2-12): uitloggen = terug naar het kiesscherm in de wereld; afmelden = echt weg (inlogscherm).
      h("div", { class: "gkBtns" }, [h("button", { type: "button", class: "gkBtn gkGo", "data-act": "toStage" }, [ico("pointy-hat", "plain"), "Uitloggen (characters)"]),
        h("button", { type: "button", class: "gkBtn gkWarn", "data-act": "logout" }, [ico("exit-door", "plain"), "Afmelden"]),
        h("button", { type: "button", class: "gkBtn", "data-act": "tab", "data-id": "settings" }, [ico("check-mark", "plain"), "Terug"])])
    ])])];
  }

  // Werkbank Fase 10 (Kevin 16-11): winkel, markt en werkplek hebben elk een openingstijd; de HUD ziet zelf de dag of nacht wisselen.
  function serviceClosedText(service, what) {
    const sky = data().dayNight;
    const hours = service?.openHours;
    if (!hours || hours === "always") return service?.closed || "";
    if (!sky) return service.closed || "";
    if (sky.always || (hours === "day" ? sky.isDay : !sky.isDay)) return "";
    return what + " is dicht. Hij gaat open als het " + (hours === "day" ? "dag" : "nacht") + " wordt (over " + Math.max(1, Math.ceil(num(sky.msToSwitch) / 60000)) + " min).";
  }

  function sheetTrade() {
    const d = data();
    const vendor = api.vendor(ui.trade?.vendorId);
    if (!vendor) return [h("div", { class: "gkBody" }, [emptyNote("shop", "Deze winkel is er niet meer.")])];
    // Werkbank Fase 10: dicht buiten de openingstijd (de server zegt het, en de HUD ziet zelf de dag of nacht wisselen).
    const closedText = serviceClosedText(vendor, "De winkel");
    const offers = (vendor.offers || []).filter(function (offer) { return ["sell_to_player", "both"].includes(offer.mode); })
      .map(function (offer) { return closedText ? Object.assign({}, offer, { canBuy: false }) : offer; });
    // Fase 9 herstel: een winkel kan ook een recept verkopen (kopen = leren); het plaatje is dan wat je ermee maakt.
    const look = function (offer) { return offer.visualItemRef || offer.itemRef; };
    const wares = h("div", { class: "gkGrid", "data-drop": "wares" }, offers.map(function (offer) {
      const def = catalogItem(look(offer)) || {};
      const recipe = offer.kind === "recipe";
      return h("button", { type: "button", class: "gkCell" + (recipe ? " gkRecipeOffer" : "") + (ui.trade.offerId === offer.offerId ? " gkOn" : "") + (offer.canBuy ? "" : " gkNo"), "data-act": "ware", "data-id": offer.offerId,
        "data-rarity": def.rarity || "common", title: (offer.displayName || def.displayName || look(offer)) + (recipe ? (offer.known ? " (ken je al)" : " leren") : " kopen"), "data-drag": recipe ? null : "buy:" + offer.offerId },
      [itemVisual(look(offer)), recipe ? h("span", { class: "gkRecipeMark" }, [ico("spell-book", "plain")]) : null,
        h("span", { class: "gkPrice" }, [currencyVisual(offer.sellCurrencyRef), fmt(offer.sellPriceMinor)])]);
    }));
    // Fase 8 herstel: zeg erbij hoe verkopen gaat (de tas staat boven de winkel).
    const top = h("div", { class: "gkBody" }, [closedText ? h("div", { class: "gkShopHint gkShopClosed" }, [h("span", { text: "\ud83c\udf19" }), h("span", { text: closedText })])
      : h("div", { class: "gkShopHint" }, [ico("two-coins", "plain"),
      h("span", { text: "Verkopen: tik iets in je tas en kies Verkopen, of sleep het hierheen." })]),
      offers.length ? wares : emptyNote("shop", "Deze winkel verkoopt niets.")]);
    const selected = offers.find(function (offer) { return offer.offerId === ui.trade.offerId; });
    if (selected) {
      // Fase 8: zegt erbij of de prijs automatisch uit de waarde van het item komt, en wat de winkel ervoor teruggeeft.
      const isRecipe = selected.kind === "recipe";
      const priceNote = isRecipe
        ? [selected.known ? "ken je al" : "kopen = leren", selected.professionName ? "maken bij " + selected.professionName : ""].filter(Boolean).join(" · ")
        : [selected.sellPriceAuto ? "prijs automatisch" : "eigen prijs",
          selected.buyPriceMinor > 0 ? "winkel geeft " + fmt(selected.buyPriceMinor) + " terug" : ""].filter(Boolean).join(" · ");
      top.append(h("div", { class: "gkBar" }, [h("div", { class: "gkCell", "data-rarity": catalogItem(look(selected))?.rarity || "common" }, [itemVisual(look(selected))]),
        h("div", { class: "gkBarText" }, [h("span", { text: (selected.displayName || look(selected)) + (!isRecipe && selected.owned ? " · je hebt er " + fmt(selected.owned) : "") }),
          h("small", { class: "gkPriceNote", text: priceNote })]),
        h("button", { type: "button", class: "gkBtn gkGo", "data-act": "buy", "data-id": selected.offerId, disabled: d.busy?.n05 || !selected.canBuy ? true : null },
          [ico(isRecipe ? "spell-book" : "two-coins", "plain"), isRecipe ? (selected.known ? "Ken je al " : "Leren ") : "Kopen ", coin(selected.sellPriceMinor, selected.sellCurrencyRef)])]));
    }
    // Fase 8: wat je hier verkocht hebt, kun je voor dezelfde prijs terugkopen.
    const back = Array.isArray(vendor.buyBack) ? vendor.buyBack : [];
    if (back.length) {
      const list = h("div", { class: "gkGrid gkBuyBack" }, back.map(function (row) {
        return h("button", { type: "button", class: "gkCell" + (row.canBuy ? "" : " gkNo"), "data-act": "buyback", "data-id": row.id,
          "data-rarity": catalogItem(row.itemId)?.rarity || "common",
          title: (row.displayName || row.itemId) + " terugkopen voor " + fmt(row.priceMinor),
          disabled: d.busy?.n05 || !row.canBuy ? true : null },
        [itemVisual(row.itemId), row.quantity > 1 ? h("span", { class: "gkQty", text: "\u00d7" + fmt(row.quantity) }) : null,
          h("span", { class: "gkPrice" }, [currencyVisual(row.currencyRef), fmt(row.priceMinor)])]);
      }));
      top.append(h("div", { class: "gkBuyBackHead" }, [ico("swap-bag", "plain"), h("span", { text: "Terugkopen (wat je net verkocht)" })]));
      top.append(list);
    }
    return [top];
  }

  function sheetCraft() {
    const d = data();
    const station = api.station(ui.craft?.stationId);
    if (!station) return [h("div", { class: "gkBody" }, [emptyNote("anvil-impact", "Hier kun je niets meer maken.")])];
    const stationClosed = serviceClosedText(station, "De werkplek");
    if (stationClosed) return [h("div", { class: "gkBody" }, [emptyNote("anvil-impact", stationClosed)])];
    const recipes = station.recipes || [];
    // Fase 9: het beroep van deze werkplek met jouw niveau en XP.
    const profession = station.profession || null;
    const profHead = profession ? h("div", { class: "gkCraftProf" }, [professionIcon(profession),
      h("b", { text: profession.displayName + " · niveau " + fmt(profession.level) + (profession.learned ? "" : profession.kept ? " (bewaard)" : " (nieuw)") }),
      h("div", { class: "gkProgress" }, [h("i", { style: "width:" + professionPct(profession) + "%" })]),
      h("small", { text: profession.atMax ? "hoogste niveau" : fmt(profession.into) + "/" + fmt(profession.need) + " XP" })]) : null;
    const query = String(ui.craftSearch || "").trim().toLocaleLowerCase();
    const search = h("input", { type: "search", class: "gkCraftSearch", "data-craft-search": "1", value: ui.craftSearch,
      placeholder: "Recept zoeken…", "aria-label": "Recept zoeken", autocomplete: "off", spellcheck: "false" });
    const list = h("div", { class: "gkCraftList" });
    for (const recipe of recipes) {
      const searchText = [recipe.displayName, ...(recipe.ingredients || []).map(function (entry) { return entry.displayName || entry.itemRef || entry.currencyRef; }),
        ...(recipe.outputs || []).map(function (entry) { return entry.displayName || entry.itemId || entry.currencyId; })].filter(Boolean).join(" ").toLocaleLowerCase();
      // Fase 9: grijs = je kunt het (nog) niet maken; de regel eronder zegt waarom en waar de grondstof ligt.
      const reasons = Array.isArray(recipe.reasons) ? recipe.reasons : [];
      const row = h("div", { class: "gkCraftRow" + (recipe.canCraft === false ? " gkCraftGrey" : ""), "data-craft-row": "1", "data-search": searchText,
        hidden: query && !searchText.includes(query) ? true : null });
      const strip = h("div", { class: "gkCraftStrip" });
      const price = recipe.learnPrice || null;
      strip.append(recipe.learnable
        ? h("button", { type: "button", class: "gkCraftThumb gkCraftMake gkCraftLearn", "data-act": "learn-recipe", "data-id": recipe.recipeId,
          title: (recipe.displayName || "Recept") + " leren", disabled: d.busy?.n05 || (price && num(price.owned) < num(price.amount)) ? true : null },
        [ico("spell-book", "plain"), h("span", { text: "Leren" }), price ? h("small", { text: fmt(price.amount) }) : null])
        : h("button", { type: "button", class: "gkCraftThumb gkCraftMake", "data-act": "craft", "data-id": recipe.recipeId,
          title: (recipe.displayName || "Recept") + " maken", disabled: d.busy?.n05 || !recipe.canCraft ? true : null },
        [ico("anvil-impact", "plain"), h("span", { text: "Maken" }), num(recipe.craftDurationMs) > 0
          ? h("small", { text: Math.round(num(recipe.craftDurationMs) / 1000) + "s" }) : null]));
      for (const output of recipe.outputs || []) {
        strip.append(h("div", { class: "gkCraftThumb gkCell gkCraftResult", title: output.displayName || recipe.displayName,
          "data-rarity": catalogItem(output.itemId)?.rarity || "common" }, [
          output.itemId ? itemVisual(output.itemId) : currencyVisual(output.currencyId),
          h("span", { class: "gkCraftThumbLabel", text: (recipe.displayName || recipe.recipeId) + (num(output.amount, 1) > 1 ? " ×" + fmt(output.amount) : "") })
        ]));
      }
      (recipe.ingredients || []).forEach(function (ingredient) {
        const ok = num(ingredient.owned) >= num(ingredient.required, 1);
        strip.append(h("div", { class: "gkCraftThumb gkCell " + (ok ? "gkOk" : "gkMiss"),
          title: ingredient.displayName || ingredient.itemRef || ingredient.currencyRef,
          "data-rarity": catalogItem(ingredient.itemRef)?.rarity || "common" }, [
          ingredient.itemRef ? itemVisual(ingredient.itemRef) : currencyVisual(ingredient.currencyRef),
          h("span", { class: "gkCraftThumbLabel", text: fmt(ingredient.owned) + "/" + fmt(ingredient.required) })
        ]));
      });
      if (recipe.moneyCost) {
        // Fase 8: craften kost ook geld (Instellingen > Geld > Kosten om te maken).
        const paid = num(recipe.moneyCost.owned) >= num(recipe.moneyCost.amount);
        strip.append(h("div", { class: "gkCraftThumb gkCell " + (paid ? "gkOk" : "gkMiss"), title: "Kosten om te maken: " + (recipe.moneyCost.displayName || "geld") }, [
          currencyVisual(recipe.moneyCost.currencyId),
          h("span", { class: "gkCraftThumbLabel", text: fmt(recipe.moneyCost.owned) + "/" + fmt(recipe.moneyCost.amount) })
        ]));
      }
      row.append(strip);
      if (reasons.length) row.append(h("div", { class: "gkCraftWhy", text: reasons.slice(0, 2).join(" ") }));
      list.append(row);
    }
    const noRecipes = h("div", { class: "gkCraftEmpty", "data-craft-empty": "1", hidden: recipes.length && recipes.some(function (recipe) {
      const text = [recipe.displayName, ...(recipe.ingredients || []).map(function (entry) { return entry.displayName || entry.itemRef || entry.currencyRef; }),
        ...(recipe.outputs || []).map(function (entry) { return entry.displayName || entry.itemId || entry.currencyId; })].filter(Boolean).join(" ").toLocaleLowerCase();
      return !query || text.includes(query);
    }) ? true : null, text: recipes.length ? "Geen recepten gevonden." : "Geen recepten." });
    // Kevin 14-11: de balk loopt elke kwartseconde mee (tickCraftJobs) op de klok van de server; klaar = groen en "klaar!".
    const now = serverNow();
    const jobs = h("div", { class: "gkCraftJobs" });
    // Fase 9 herstel (Kevin 14-11): ophalen alleen bij de werkplek waar je het liet maken; de rest zegt waar.
    const running = (d.s05?.crafting?.jobs || []).filter(function (entry) { return entry.state === "running"; });
    const elsewhere = running.filter(function (entry) { return entry.stationEntityId && entry.stationEntityId !== station.stationId; });
    for (const job of running.filter(function (entry) { return !entry.stationEntityId || entry.stationEntityId === station.stationId; }).slice(0, 3)) {
      const start = Date.parse(job.startedAt || "") || now;
      const end = Date.parse(job.completesAt || "") || now;
      const ready = job.canClaim === true || end <= now;
      const jobRecipe = recipes.find(function (entry) { return entry.recipeId === job.recipeId; });
      jobs.append(h("div", { class: "gkJob" + (ready ? " gkJobReady" : ""), "data-job-start": String(start), "data-job-end": String(end) }, [ico("hourglass"), h("span", { text: jobRecipe?.displayName || job.recipeId }),
        h("div", { class: "gkProgress" }, [h("i", { style: "width:" + jobPct(start, end, now, ready) + "%" })]),
        h("small", { class: "gkJobLeft", text: ready ? "klaar!" : formatDuration(end - now) }),
        h("button", { type: "button", class: "gkBtn gkGo", "data-act": "claim", "data-id": job.jobId, disabled: d.busy?.n05 || !ready ? true : null }, ["Ophalen"])]));
    }
    if (elsewhere.length) {
      const places = [...new Set(elsewhere.map(function (entry) { return api.station(entry.stationEntityId)?.linkedEntity?.label || "een andere werkplek"; }))];
      jobs.append(h("div", { class: "gkCraftWhy", text: "Je hebt ook iets in de maak bij " + places.slice(0, 2).join(" en ") + ". Haal het daar op." }));
    }
    return [h("div", { class: "gkCraft" }, [h("div", { class: "gkCraftTools" }, [ico("anvil-impact"), search]), profHead, list, noRecipes, jobs])];
  }

  // Werkbank Fase 10: dag of nacht op de minimap, met hoe lang nog (minuten).
  function renderSky() {
    const sky = data().dayNight;
    const show = Boolean(sky) && !sky.always;
    const lightDay = sky?.isLightDay ?? sky?.isDay;
    const text = show ? (lightDay ? "\u2600\ufe0f" : "\ud83c\udf19") : "";
    const minutes = show ? Math.max(1, Math.ceil(num(sky.msToSwitch) / 60000)) : 0;
    const title = show ? (sky.isDay ? "Dag · nacht over " : "Nacht · dag over ") + minutes + " min" : "";
    if (mapSky.textContent !== text) mapSky.textContent = text;
    if (mapSky.title !== title) { mapSky.title = title; mapSky.setAttribute("aria-label", title); }
    mapSky.hidden = !show;
    root.dataset.night = show && !lightDay ? "1" : "0";
  }

  // Kevin 14-11: hoe ver een klus is (0-100), en elke kwartseconde de balk, de tijd en de knop bijwerken.
  function jobPct(start, end, now, ready) {
    if (ready || end <= start) return 100;
    return Math.max(0, Math.min(100, Math.round(100 * (now - start) / (end - start))));
  }
  function tickCraftJobs() {
    const rows = root.querySelectorAll("[data-job-end]");
    if (!rows.length) return;
    const now = serverNow();
    for (const row of rows) {
      const start = num(row.dataset.jobStart);
      const end = num(row.dataset.jobEnd);
      const ready = row.classList.contains("gkJobReady") || end <= now;
      const bar = row.querySelector(".gkProgress i");
      const width = jobPct(start, end, now, ready) + "%";
      if (bar && bar.style.width !== width) bar.style.width = width;
      const left = row.querySelector(".gkJobLeft");
      const text = ready ? "klaar!" : formatDuration(end - now);
      if (left && left.textContent !== text) left.textContent = text;
      if (ready && !row.classList.contains("gkJobReady")) {
        row.classList.add("gkJobReady");
        const button = row.querySelector("button[data-act='claim']");
        if (button) button.disabled = Boolean(data().busy?.n05);
      }
    }
  }
  // Kevin 14-11: iets is klaar = een melding in beeld en in de chat (één keer per klus), ook als Maken dicht is.
  function watchCraftJobs() {
    const jobs = (data().s05?.crafting?.jobs || []).filter(function (entry) { return entry.state === "running"; });
    if (!jobs.length) return;
    const now = serverNow();
    for (const job of jobs) {
      if (ui.jobsTold.has(job.jobId)) continue;
      const end = Date.parse(job.completesAt || "") || 0;
      if (!(job.canClaim === true || (end && end <= now))) continue;
      ui.jobsTold.add(job.jobId);
      const station = api.station(job.stationEntityId);
      const name = (station?.recipes || []).find(function (entry) { return entry.recipeId === job.recipeId; })?.displayName || job.recipeId;
      const text = name + " is klaar! Haal het op bij " + (station?.linkedEntity?.label || "de werkplek") + ".";
      toast(text, { icon: "anvil-impact", tone: "ready", ms: 9000 });
      chatNotice(text, "", true);
    }
  }

  // Fase 9: beroepen (plaatje of een aambeeld, en hoe ver je bent naar het volgende niveau).
  function professionIcon(profession) {
    const img = assetImg(profession?.iconAssetId, true);
    if (img) img.classList.add("gkProfImg");
    return img || ico("anvil-impact");
  }
  function professionPct(profession) {
    if (!profession || profession.atMax) return 100;
    return Math.max(0, Math.min(100, Math.round(100 * num(profession.into) / Math.max(1, num(profession.need)))));
  }
  function professionBlock(state) {
    const limit = num(state?.limit);
    const list = Array.isArray(state?.list) ? state.list : [];
    if (!list.length) return null;
    // Fase 9 herstel 1 (keuze van Kevin 14-11): vergeten bewaart je voortgang; opnieuw wisselen pas na de wachttijd.
    const waitMs = Math.max(0, (Date.parse(state?.switchReadyAt || "") || 0) - Date.now());
    const rows = list.map(function (p) {
      const sure = ui.sure === "prof:" + p.professionId;
      const forget = limit > 0 && p.learned
        ? h("button", { type: "button", class: "gkBtn" + (sure ? " gkWarn" : ""), "data-act": "prof-forget", "data-id": p.professionId,
          title: waitMs ? "Je hebt net al gewisseld." : "Je niveau blijft bewaard.",
          disabled: data().busy?.n03 || waitMs ? true : null }, [waitMs ? "Vergeten over " + formatDuration(waitMs) : sure ? "Zeker? Tik nog eens" : "Vergeten"])
        : null;
      // Fase 9 herstel (Kevin 14-11): grens vol = dit beroep kan niet meer, niet "nog niet geleerd".
      const full = limit > 0 && num(state.learnedCount) >= limit;
      const status = p.learned ? "niveau " + fmt(p.level) + " van " + fmt(p.maxLevel)
        : p.kept ? "bewaard: niveau " + fmt(p.level) + (full ? " (eerst een ander vergeten)" : " · ga verder door te oogsten of maken")
        : full ? "kan niet: je hebt al " + fmt(limit) + (limit === 1 ? " beroep" : " beroepen") : "nog niet geleerd";
      return h("div", { class: "gkProf" + (p.learned ? "" : full ? " gkProfNew gkProfFull" : " gkProfNew") }, [professionIcon(p),
        h("div", { class: "gkProfMain" }, [
          h("div", { class: "gkProfName" }, [h("b", { text: p.displayName }),
            h("small", { text: status })]),
          h("div", { class: "gkProgress" }, [h("i", { style: "width:" + (p.learned || p.kept ? professionPct(p) : 0) + "%" })]),
          h("small", { text: p.atMax ? "hoogste niveau" : fmt(p.into) + "/" + fmt(p.need) + " XP" })]),
        forget]);
    });
    return h("div", { class: "gkProfs" }, [h("h4", null, [ico("anvil-impact"), h("span", { text: "Beroepen" }),
      limit > 0 ? h("small", { text: fmt(state.learnedCount) + " van " + fmt(limit) }) : null])].concat(rows));
  }

  function syncSettings() {
    const signature = JSON.stringify([store.pixels, store.lamps, store.realLamps, store.feet, store.merge, store.blobs, store.gearRange, store.shadow, store.objects, store.download, store.view, store.fullPlayers, store.camera, data().cameraChoice, store.music, store.debug && data().isAdmin, store.debugDetail, has("hotbar_hud"), has("interaction_hud"), store.icoSize, store.panelScale, store.icoAnim, store.icoColor,
      store.healthPing, store.healthTps, store.healthMspt, store.healthCpu, store.healthGpu, store.healthMob, store.healthPacketLoss, store.healthBattery, store.healthClock, data().healthDefaults,
      store.musicVolumePct, store.soundVolumePct, store.ambientVolumePct, store.uiVolumePct, data().audioDefaults]);
    if (ui.sig.settings === signature) return;
    ui.sig.settings = signature;
    root.dataset.ico = "m";
    applyInterfaceScale();
    root.dataset.icoanim = store.icoAnim ? "on" : "off";
    root.dataset.icocolor = store.icoColor || "color";
    root.dataset.hotbar = has("hotbar_hud") ? "on" : "off";
    root.dataset.dobtn = has("interaction_hud") ? "on" : "off";
    if (typeof api.setPixels === "function") api.setPixels(PIXEL_STEPS.includes(Number(store.pixels)) ? Number(store.pixels) : 1);
    if (typeof api.setLampLimit === "function") api.setLampLimit(lampLimitValue());
    if (typeof api.setRealLamps === "function") api.setRealLamps(realLampValue());
    if (typeof api.setFootIk === "function") api.setFootIk(footIkValue());
    if (typeof api.setGearMerge === "function") api.setGearMerge(store.merge !== false);
    if (typeof api.setBlobShadows === "function") api.setBlobShadows(store.blobs !== false);
    if (typeof api.setGearRange === "function") api.setGearRange(gearRangeValue());
    if (typeof api.setShadowRange === "function") api.setShadowRange(shadowRangeValue());
    if (typeof api.setTreeRange === "function") api.setTreeRange(treeRangeValue());
    if (typeof api.setDownloadRange === "function") api.setDownloadRange(downloadRangeValue());
    if (typeof api.setViewRange === "function") api.setViewRange(viewRangeValue());
    if (typeof api.setFullPlayers === "function") api.setFullPlayers(fullPlayersValue());
    if (typeof api.setCameraMode === "function") api.setCameraMode(data().cameraChoice ? (store.camera || null) : null);
    syncAudioVolumes();
    api.setMusic(store.music);
    api.setDebug(Boolean(store.debug && data().isAdmin), debugSlot, store.debugDetail === true);
    syncConnectionMetricVisibility();
  }

  // Na het tekenen: labels gebruiken de camera en modelposities van precies dat beeld.
  function frame(now = performance.now()) {
    const anchors = typeof api.labelAnchors === "function" ? api.labelAnchors() : [];
    drawLabels(now, anchors);
    drawFloats(now, anchors);
    drawBubbles(now, anchors);
  }

  // Vóór het tekenen: HUD-indeling en camerauitsnede mogen hier nog veranderen.
  function prepareFrame(now = performance.now()) {
    if (now - (ui.secAt || 0) >= 250) {
      ui.secAt = now;
      renderChatFeed(now);
      renderEventLine();
      renderEffects(now);
      renderSlots(now);
      tickCooldowns(now);
      tickCraftJobs();
      watchCraftJobs();
      renderSky();
      renderInvite(now);
      renderLoot();
    }
    // MMO (3-11): teamleden ver weg worden grijs (2x per seconde bekijken is genoeg).
    if (!partyBox.hidden && now - ui.farAt >= 500) {
      ui.farAt = now;
      markFarMates();
    }
    // Stand en maat van het paneel hooguit 10x per seconde bekijken (zuinig op de oude laptop).
    if (now - ui.layoutAt >= 100) {
      ui.layoutAt = now;
      if (applyLayout()) { renderTalk(); renderRail(); renderSheet(); renderChat(); }
      fitMinimap();
      ui.inset.want = measureInset();
      placeChat();
      collectHudBlocks();
    }
    // Het beeld schuift vloeiend mee met het paneel.
    const inset = ui.inset.want || { right: 0, bottom: 0 };
    ui.inset.right += (inset.right - ui.inset.right) * 0.35;
    ui.inset.bottom += (inset.bottom - ui.inset.bottom) * 0.35;
    if (Math.abs(inset.right - ui.inset.right) < 0.6) ui.inset.right = inset.right;
    if (Math.abs(inset.bottom - ui.inset.bottom) < 0.6) ui.inset.bottom = inset.bottom;
    const rr = Math.round(ui.inset.right);
    const rb = Math.round(ui.inset.bottom);
    if (rr !== ui.inset.tr || rb !== ui.inset.tb) {
      ui.inset.tr = rr;
      ui.inset.tb = rb;
      api.setViewInset(rr, rb);
    }
    if (now - ui.targetsAt >= 200) {
      ui.targetsAt = now;
      updateTargets(now);
      checkTalkDistance();
      checkPortalUnlock(now);
      if (ui.portalAsk) renderPortalAsk();
    }
    if (store.minimap && !ui.bigMap && now - ui.mapAt >= 125) {
      ui.mapAt = now;
      drawMap();
    }
    if (ui.bigMap && now - ui.bigAt >= 250) {
      ui.bigAt = now;
      drawBigMap();
    }
  }

  function liveTargets() {
    return (api.live().targets || []).filter(function (target) { return target && Number.isFinite(Number(target.distance)); });
  }
  function doKindOf(target) {
    const action = String(target?.action || "");
    if (action === "node04:start_dialogue" || action === "node05:focus_service") return "talk";
    if (target?.entityKind === "pickup" || action === "pickup") return "pickup";
    if (target?.entityKind === "resource" || action === "gather") return "gather";
    // Kevin 23-11: E/F werkt ook bij een doorgang (🚪), net als bij een portal.
    if (action === "travel" || action === "portal_map" || action === "door_use_target") return "travel";
    // Werkbank Fase 10 (10b): een model met een verhaal (E = lezen).
    if (action === "lore_read") return "read";
    return "";
  }
  function nearestAttackTarget(targets = liveTargets()) {
    return targets.filter(function (target) {
      return target.entityKind === "enemy"
        && target.available !== false
        && target.alive !== false
        && target.status !== "dead"
        && num(target.distance) <= ATTACK_RANGE_M;
    }).sort(function (a, b) {
      return num(a.distance) - num(b.distance);
    })[0] || null;
  }
  function updateTargets(now) {
    const list = liveTargets();
    const selectedId = String(api.live().selectedTargetId || "");
    ui.attackTarget = nearestAttackTarget(list);
    attackBtn.classList.toggle("gkIdle", !ui.attackTarget);
    const doers = list.filter(function (t) { return t.available !== false && doKindOf(t) && num(t.distance) <= DO_RANGE_M; })
      .sort(function (a, b) { return num(a.distance) - num(b.distance); });
    ui.doTarget = doers[0] || null;
    const kind = ui.doTarget ? doKindOf(ui.doTarget) : "";
    const label = ui.doTarget ? (ui.doTarget.displayName || "") : "";
    if (kind + "|" + label !== ui.doKind) {
      ui.doKind = kind + "|" + label;
      const name = String(label).toLowerCase();
      const icon = kind === "talk" ? "talk" : kind === "pickup" ? "grab" : kind === "travel" ? "exit-door" : kind === "read" ? "open-book"
        : kind === "gather" ? (/erts|steen|rots|ijzer|ore|rock|stone|kristal/.test(name) ? "mining" : /kruid|bloem|plant|herb|flower|bes/.test(name) ? "herbs-bundle" : "wood-axe") : "hand";
      doIcon.replaceChildren(ico(icon));
      doLabel.textContent = label;
      doBtn.classList.toggle("gkIdle", !ui.doTarget);
    }
    // Doelwit bovenin: de vijand waar je mee vecht, met zijn levens.
    const selected = list.find(function (t) { return String(t.instanceId) === selectedId && t.entityKind === "enemy"; }) || null;
    const showTarget = selected && selected.status !== "dead" && (combat(now) || num(selected.distance) < 12);
    targetFrame.hidden = !showTarget;
    if (showTarget) {
      const max = num(selected.healthMax);
      const cur = Math.max(0, num(selected.healthCurrent, max));
      const signature = selected.instanceId + "|" + cur + "|" + max + "|" + selected.displayName;
      if (ui.sig.target !== signature) {
        ui.sig.target = signature;
        targetName.replaceChildren(ico("crosshair"), document.createTextNode(selected.displayName || "Vijand"));
        targetFill.style.width = (max > 0 ? Math.round(cur / max * 100) : 0) + "%";
        targetText.textContent = max > 0 ? fmt(cur) + " / " + fmt(max) : "";
      }
    }
    // Ook bij een lange route blijft het gesprek klaarstaan; de timeout begint na het lopen.
    if (ui.pendingTalk) {
      const waiting = list.find(function (t) { return String(t.instanceId) === ui.pendingTalk.id; });
      if (waiting && api.isWalkingTo?.(waiting)) ui.pendingTalk.at = now;
      if (!waiting || now - ui.pendingTalk.at > 20000) ui.pendingTalk = null;
      else if (waiting.inRange !== false) talkTo(waiting);
    }
    // Weggelopen bij een NPC zonder gesprek: de strook gaat weg.
    if (ui.serviceTalk) {
      const position = api.live().position;
      if (position && Math.hypot(num(position.x) - ui.serviceTalk.x, num(position.z) - ui.serviceTalk.z) > DO_RANGE_M + 3) endServiceTalk();
    }
    // Weggelopen bij de winkel of het werkstation: terug naar waar je was.
    const service = ui.trade ? api.vendor(ui.trade.vendorId) : ui.craft ? api.station(ui.craft.stationId) : null;
    if ((ui.trade || ui.craft) && (!service || service.inRange === false)) {
      if (!ui.farTradeSince) ui.farTradeSince = now;
      else if (now - ui.farTradeSince > 1500) endService();
    } else {
      ui.farTradeSince = 0;
    }
  }

  // 2D-naamlabels: elke beurt de schermplek bijwerken (geen nieuwe elementen als het niet hoeft).
  let labelRect = null;
  function drawLabels(now, anchors) {
    if (!anchors.length && !labelPool.size) return;
    labelRect = labels.getBoundingClientRect();
    const seen = new Set();
    const placements = [];
    for (const anchor of anchors) {
      const own = anchor.entityKind === "self" ? "self" : anchor.entityKind === "player" ? "player" : "";
      if (own === "self" ? !store.nameSelf : own === "player" ? !store.namePlayers : !store.nameWorld) continue;
      seen.add(anchor.id);
      let el = labelPool.get(anchor.id);
      if (!el) {
        el = h("div", { class: "gkLabel" });
        labels.append(el);
        labelPool.set(anchor.id, el);
      }
      const hasHp = anchor.health !== null && anchor.health !== undefined;
      // Naam bovenaan, sterkte links naast de gesegmenteerde levensbalk.
      const nameSig = [anchor.strength || "", anchor.name, anchor.shield ? "shield" : "", hasHp ? "hp" : ""].join("|");
      if (el.dataset.sig !== nameSig) {
        el.dataset.sig = nameSig;
        const head = h("span", { class: "gkLabelHead" });
        const level = anchor.strength ? h("span", { class: "gkLvl" + (anchor.strength > 1 ? " gkLvlUp" : ""), text: String(anchor.strength) }) : null;
        if (level && !hasHp) head.append(level);
        head.append(h("span", { class: "gkLabelName", text: anchor.name }));
        if (anchor.shield) head.append(h("span", { class: "gkStrongIcon", text: "🛡️" }));
        const children = [head];
        const healthText = hasHp ? h("span", { class: "gkHealthText" }) : null;
        if (hasHp) children.push(h("span", { class: "gkLabelVitals" }, [level, h("span", { class: "gkHealth" }, [h("span", { class: "gkHealthFill" }), h("span", { class: "gkShieldFill" }), healthText])]));
        el.replaceChildren(...children);
        el.gkHealthText = healthText;
        el.gkSizeKey = "";
      }
      const fontSize = Math.max(8, Math.min(48, num(anchor.fontSizePx, 13)));
      const fontSizeCss = fontSize + "px";
      if (el.style.fontSize !== fontSizeCss) { el.style.fontSize = fontSizeCss; el.gkSizeKey = ""; }
      // Naam-tags niet verbergen bij overlap met de HUD; ze horen altijd zichtbaar te blijven.
      if (el.style.visibility) el.style.visibility = "";
      const kind = own || (anchor.entityKind === "escort" ? "escort" : markerKind(anchor)) || "other";
      // Niet `gkHp`: die klasse hoort bij de grote spelerbalk en knipt de naamtag op 18 px af.
      const className = "gkLabel gkLabel--" + kind + (anchor.selected ? " gkOn" : "") + (anchor.available === false ? " gkDim" : "") + (anchor.shield ? " gkShield" : "") + (hasHp ? " gkHasHealth" : "");
      if (el.className !== className) { el.className = className; el.gkSizeKey = ""; }
      // Stap 8: levensbalk onder de naam van een NPC die je begeleidt (Kevin 10-11: en van elke vijand).
      if (hasHp) {
        const hp = Math.round(anchor.health * 100) + "%";
        if (el.style.getPropertyValue("--gk-hp") !== hp) el.style.setProperty("--gk-hp", hp);
        // Kevin 30-11: blauwe blokjes van het schild over de rode levens (eerst het blauw weg).
        const sh = Math.round(num(anchor.shieldHealth, 0) * 1000) / 10 + "%";
        if (el.style.getPropertyValue("--gk-sh") !== sh) el.style.setProperty("--gk-sh", sh);
        const current = Number.isFinite(Number(anchor.healthCurrent)) ? Math.max(0, Math.round(Number(anchor.healthCurrent))) : Math.round(anchor.health * 100);
        const maximum = Number.isFinite(Number(anchor.healthMax)) ? Math.max(1, Math.round(Number(anchor.healthMax))) : 100;
        const segmentSize = (10000 / maximum) + "%";
        if (el.style.getPropertyValue("--gk-hp-step") !== segmentSize) el.style.setProperty("--gk-hp-step", segmentSize);
        const value = current + "/" + maximum;
        if (el.gkHealthText && el.gkHealthText.textContent !== value) { el.gkHealthText.textContent = value; el.gkSizeKey = ""; }
      }
      placements.push({ el, anchor });
    }
    for (const [id, el] of labelPool) {
      if (!seen.has(id)) { el.remove(); labelPool.delete(id); }
    }
    // Verplaatsen gaat met translate3d, net als de schadegetallen: de browser schuift dan alleen
    // de al getekende labellaag op. Met left/top moest hij elk frame alles opnieuw indelen en
    // tekenen; op een tragere pc bleven de namen daardoor hangen en sprongen ze later bij.
    // De maat meten we alleen als de inhoud verandert (of hooguit eens per seconde).
    const sizeKey = (root.dataset.size || "") + "|" + (window.devicePixelRatio || 1);
    for (const { el } of placements) {
      if (el.gkSizeKey !== sizeKey || !(now - num(el.gkMeasuredAt, -Infinity) < 1000)) el.gkSizeKey = "";
    }
    for (const { el } of placements) {
      if (el.gkSizeKey) continue;
      // Meet de vaste layoutmaat, zonder de perspectiefschaal van het vorige frame.
      el.gkWidth = el.offsetWidth;
      el.gkHeight = el.offsetHeight;
      el.gkSizeKey = sizeKey;
      el.gkMeasuredAt = now;
    }
    const ratio = window.devicePixelRatio || 1;
    for (const { el, anchor } of placements) {
      const scale = (Number.isFinite(anchor.labelScale) ? Math.max(0, anchor.labelScale) : 1) * tagScaleValue() / 100;
      const at = labelOffset(anchor.x, anchor.y, el.gkWidth * scale, el.gkHeight * scale, labelRect.left, labelRect.top, ratio);
      const transform = "translate3d(" + at.x + "px," + at.y + "px,0) scale(" + scale + ")";
      el.style.transformOrigin = "top left";
      if (el.gkTransform !== transform) {
        el.gkTransform = transform;
        el.style.transform = transform;
      }
    }
  }

  // Weglopen bij een NPC of een verhaalbron sluit het gespreksvenster. Een verhaal uit het
  // kennisboek heeft geen wereldbron en blijft daarom gewoon open.
  function checkTalkDistance() {
    const readingWorldLore = ui.story?.kind === "lore" && ui.story.fromBook !== true;
    const talking = Boolean(data().dialogue || ui.serviceTalk || readingWorldLore);
    const position = api.live().position;
    if (!talking || !position) { if (!talking) ui.talkAnchor = null; return; }
    if (!ui.talkAnchor) { ui.talkAnchor = { x: num(position.x), z: num(position.z) }; return; }
    const leaveMeters = readingWorldLore ? Math.max(1, num(ui.talkAnchor.leaveMeters, TALK_LEAVE_M)) : TALK_LEAVE_M;
    if (Math.hypot(num(position.x) - ui.talkAnchor.x, num(position.z) - ui.talkAnchor.z) <= leaveMeters) return;
    ui.talkAnchor = null;
    closeTalk();
  }

  // ---- Portals (8-11) ----
  function portalList() {
    const list = data().s03?.portals?.list;
    return Array.isArray(list) ? list : [];
  }
  // Loop je dichtbij een portal die nog dicht is, dan vraagt de game de server om hem vrij te spelen (de server meet zelf).
  function checkPortalUnlock(now) {
    const list = portalList();
    if (!list.length || data().defeated || typeof api.portalUnlock !== "function") return;
    const position = api.live().position;
    if (!position) return;
    if (!ui.portalTry) ui.portalTry = new Map();
    for (const portal of list) {
      if (portal.unlocked) continue;
      if (Math.hypot(num(position.x) - num(portal.x), num(position.z) - num(portal.z)) > Math.max(1, num(portal.unlockMeters, 4))) continue;
      if (now - (ui.portalTry.get(portal.id) || -Infinity) < 3000) continue;
      ui.portalTry.set(portal.id, now);
      api.portalUnlock(portal.id);
      break;
    }
  }
  function portalCurrencyName(currencyId) {
    const own = (data().s03?.currencies || []).find(function (entry) { return entry && entry.currencyId === currencyId; });
    return own?.displayName || String(currencyId || "");
  }
  function askPortal(portal) {
    if (!portal) return;
    const name = portal.displayName || "deze portal";
    if (!portal.unlocked) { toast(name + " is nog niet vrijgespeeld. Loop er eerst naartoe.", { icon: "magic-portal", ms: 3000, deny: true }); return; }
    if (data().s03?.portals?.atPortalId === portal.id) { toast("Je staat al bij " + name + ".", { icon: "magic-portal", ms: 2500 }); return; }
    ui.portalAsk = { id: portal.id };
    ui.sig.portalAsk = "";
    renderPortalAsk();
  }
  // Kevin 8-11: naar een teamgenoot = naar de vrije portal die het dichtst bij hem staat (de server kiest hetzelfde).
  function askMateTravel(mateId) {
    const mate = partyMates().find(function (entry) { return String(entry.id) === String(mateId); }) || null;
    if (!mate) return;
    if (!mate.online) { toast((mate.name || "Je teamgenoot") + " is offline.", { icon: "three-friends", ms: 2200 }); return; }
    const free = portalList().filter(function (portal) { return portal.unlocked; });
    if (!free.length) { toast("Je hebt nog geen portal vrijgespeeld.", { icon: "magic-portal", ms: 2500, deny: true }); return; }
    const spot = api.playerPosition ? api.playerPosition(mate.id) : null;
    let best = free[0];
    if (spot) {
      for (const portal of free) {
        if (Math.hypot(num(portal.x) - spot.x, num(portal.z) - spot.z) < Math.hypot(num(best.x) - spot.x, num(best.z) - spot.z)) best = portal;
      }
    }
    ui.portalAsk = { id: best.id, mateId: String(mate.id), mateName: mate.name || "teamgenoot", guess: !spot };
    ui.sig.portalAsk = "";
    renderPortalAsk();
  }
  function closePortalAsk() {
    ui.portalAsk = null;
    renderPortalAsk();
  }
  function renderPortalAsk() {
    const info = ui.portalAsk ? portalList().find(function (entry) { return entry.id === ui.portalAsk.id; }) || null : null;
    if (ui.portalAsk && !info) ui.portalAsk = null;
    const rules = data().s03?.portals?.rules || {};
    const cost = info ? Math.max(0, Math.round(num(info.cost))) : 0;
    const ask = ui.portalAsk || {};
    const signature = info ? [info.id, info.displayName, cost, rules.costCurrencyId || "", ask.mateId || ""].join("|") : "";
    if (ui.sig.portalAsk === signature) return;
    ui.sig.portalAsk = signature;
    portalCard.hidden = !info;
    if (!info) { portalCard.replaceChildren(); return; }
    const costText = cost > 0 ? "Kost " + cost + " " + portalCurrencyName(rules.costCurrencyId) : "Gratis";
    portalCard.replaceChildren(
      h("div", { class: "gkInviteText" }, [ico("magic-portal"), ask.mateId
        ? h("span", null, ["Reizen naar ", h("b", { text: ask.mateName }), "?", h("small", { text: (ask.guess ? "Naar de portal het dichtst bij " + ask.mateName : "Via " + (info.displayName || "portal")) + " · " + costText })])
        : h("span", null, ["Reizen naar ", h("b", { text: info.displayName || "portal" }), "?", h("small", { text: costText })])]),
      h("div", { class: "gkInviteBtns" }, [
        ask.mateId
          ? h("button", { type: "button", class: "gkInviteYes", "data-act": "portal-mate-go", "data-id": ask.mateId }, [ico("magic-portal"), h("span", { text: "Reizen" })])
          : h("button", { type: "button", class: "gkInviteYes", "data-act": "portal-go", "data-id": info.id }, [ico("magic-portal"), h("span", { text: "Reizen" })]),
        h("button", { type: "button", class: "gkInviteNo", "data-act": "portal-no" }, [ico("cancel"), h("span", { text: "Nee" })])]));
  }
  // Tik op de minimap: staat er een portal vlak bij je vinger, dan die; anders gewoon lopen.
  function portalNearMiniClick(world) {
    const rect = mapCanvas.getBoundingClientRect();
    const zooms = Array.isArray(store.map.zoomLevels) && store.map.zoomLevels.length ? store.map.zoomLevels : ZOOMS;
    const radius = zooms[Math.max(0, Math.min(zooms.length - 1, Math.round(num(store.zoom, 1))))];
    const metersPerPx = rect.width > 0 ? num(radius) / (rect.width / 2) : 1;
    const reach = Math.max(2, metersPerPx * 14);
    let best = null;
    let bestDistance = reach;
    for (const portal of portalList()) {
      if (store.map.mini?.[portal.unlocked ? "portal" : "portal_locked"] === false) continue;
      if (!portal.unlocked && !minimap.discovered(portal.x, portal.z)) continue;
      const distance = Math.hypot(num(portal.x) - world.x, num(portal.z) - world.z);
      if (distance <= bestDistance) { best = portal; bestDistance = distance; }
    }
    return best;
  }

  function drawMap() {
    const live = api.live();
    const position = live.position;
    if (!position) return;
    const where = mapHere(live);
    mapIndoorView(where, position);
    const markers = mapMarkers(live, where);
    const questTarget = mapQuestTarget(where);
    const sm = store.map;
    const zooms = Array.isArray(sm.zoomLevels) && sm.zoomLevels.length ? sm.zoomLevels : ZOOMS;
    const zoomIndex = Math.max(0, Math.min(zooms.length - 1, Math.round(num(store.zoom, 1))));
    const zoom = zooms[zoomIndex];
    // Meedraaien = jouw kijkrichting staat altijd boven (zoals in WoW); uit = noorden boven.
    const facing = num(live.facingDeg) * Math.PI / 180;
    const north = minimap.draw({ world: live.world, center: position, facingDeg: live.facingDeg, forward: sm.rotate === false ? { x: 0, z: -1 } : { x: Math.sin(facing), z: Math.cos(facing) },
      radius: zoom, markers, quest: questTarget, questArea: mapQuestArea(), questMarks: mapQuestMarks(live, where), pin: sm.allowPin ? mapPin(where) : null,
      show: sm.mini, iconScale: sm.miniIcon, areas: areaLabels(live), textScale: sm.miniText, styles: sm.styles, shape: sm.shape,
      fixedIconSize: sm.miniFixedIconSize, iconReferenceSpan: sm.zoomLevels[Math.max(0, Math.min(sm.zoomLevels.length - 1, sm.defaultZoomIndex))],
      areaColor: sm.area.color, showNames: sm.miniShowMarkerNames, nameFontPx: sm.miniMarkerNameSizePx * sm.miniNames,
      nameColor: sm.markerNameColor, backgroundColor: sm.backgroundColor });
    const rounded = Math.round(num(north));
    if (ui.sig.north !== rounded) {
      ui.sig.north = rounded;
      mapNorth.style.transform = rounded ? "rotate(" + rounded + "deg)" : "";
    }
    const label = sm.miniShowRegionName === false ? "" : (live.region || "");
    if (mapLabel.textContent !== label) mapLabel.textContent = label;
    mapLabel.hidden = sm.miniShowRegionName === false;
    const zoomText = zoomIndex === zooms.length - 1 ? "+" : "−";
    const zoomTitle = zoomIndex === zooms.length - 1 ? "Minimap inzoomen" : "Minimap uitzoomen";
    if (mapZoom.textContent !== zoomText) mapZoom.textContent = zoomText;
    if (mapZoom.title !== zoomTitle) mapZoom.title = zoomTitle;
    mapZoom.setAttribute("aria-label", zoomTitle);
    mapButton.title = sm.clickToMove === false ? "Minimap" : "Klik om hierheen te lopen";
  }

  // Namen van deelgebieden (uit de build) voor op de kaarten.
  function areaLabels(live) {
    const list = live.world?.minimap?.game?.areaLabels;
    return Array.isArray(list) ? list : [];
  }
  // ---- Kevin 24-11: binnenruimtes op de kaart ----
  // Elke kamer is een deelgebied met 🏠 Binnen; kamers die tegen elkaar liggen horen bij één gebouw (group). Binnen is de
  // kaart het hele gebouw. Wat in een andere ruimte is (buiten, een ander gebouw of een kamer achter een deur waar je nog niet
  // was) staat bij de deur waar je heen moet; per soort aan of uit met het vinkje "Op deur".
  const INDOOR_OUT = "";
  let indoorCache = null;
  function indoorData(live) {
    const game = live.world?.minimap?.game || null;
    if (indoorCache && indoorCache.game === game) return indoorCache;
    const boxOf = function (points, pad) {
      const xs = points.map(function (p) { return num(p[0]); });
      const zs = points.map(function (p) { return num(p[1]); });
      return { minX: Math.min.apply(null, xs) - pad, maxX: Math.max.apply(null, xs) + pad, minZ: Math.min.apply(null, zs) - pad, maxZ: Math.max.apply(null, zs) + pad };
    };
    // Kleinste kamer eerst: ligt een kamer in een groter binnen-vlak, dan telt de kamer.
    const list = (Array.isArray(game?.indoors) ? game.indoors : []).filter(function (entry) {
      return entry && entry.id && Array.isArray(entry.points) && entry.points.length >= 3;
    }).map(function (entry) {
      const box = boxOf(entry.points, 0);
      return Object.assign({}, entry, { size: (box.maxX - box.minX) * (box.maxZ - box.minZ) });
    }).sort(function (a, b) { return a.size - b.size; });
    const byId = new Map(list.map(function (entry) { return [entry.id, entry]; }));
    const groups = new Map();
    for (const entry of list) {
      const id = entry.group || entry.id;
      if (!groups.has(id)) groups.set(id, { id, rooms: [], box: null });
      groups.get(id).rooms.push(entry);
    }
    for (const group of groups.values()) group.box = boxOf([].concat.apply([], group.rooms.map(function (room) { return room.points; })), 3);
    // Ruimtes: een kamer (id) of buiten (""). Een deur kost 1 stap, een open gat naar de buurkamer 0.
    const links = new Map();
    const link = function (from, to, cost, spot) {
      if (!links.has(from)) links.set(from, []);
      links.get(from).push({ to, cost, spot });
    };
    for (const door of Array.isArray(game?.indoorDoors) ? game.indoorDoors : []) {
      if (!door?.a || !door?.b) continue;
      const ra = byId.has(door.a.room) ? door.a.room : INDOOR_OUT;
      const rb = byId.has(door.b.room) ? door.b.room : INDOOR_OUT;
      if (ra === rb) continue;
      link(ra, rb, 1, { x: num(door.a.x), z: num(door.a.z) });
      link(rb, ra, 1, { x: num(door.b.x), z: num(door.b.z) });
    }
    for (const entry of list) for (const other of Array.isArray(entry.walk) ? entry.walk : []) if (byId.has(other)) link(entry.id, other, 0, null);
    indoorCache = { game, list, byId, groups, links, dist: new Map(), walk: new Map() };
    return indoorCache;
  }
  function insidePoints(points, x, z) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
      const a = points[i], b = points[j];
      if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  function indoorAt(list, x, z) {
    if (!list.length || !Number.isFinite(Number(x)) || !Number.isFinite(Number(z))) return null;
    for (const entry of list) if (insidePoints(entry.points, num(x), num(z))) return entry;
    return null;
  }
  // Hoeveel deuren elke ruimte van ruimte "to" af ligt (open gaten tellen niet).
  function indoorDist(d, to) {
    if (d.dist.has(to)) return d.dist.get(to);
    const dist = new Map([[to, 0]]);
    const queue = [to];
    while (queue.length) {
      const node = queue.shift();
      const base = dist.get(node);
      for (const edge of d.links.get(node) || []) {
        const next = base + edge.cost;
        if (dist.has(edge.to) && dist.get(edge.to) <= next) continue;
        dist.set(edge.to, next);
        if (edge.cost) queue.push(edge.to); else queue.unshift(edge.to);
      }
    }
    d.dist.set(to, dist);
    return dist;
  }
  // Alle kamers waar je vanaf "from" zonder deur komt.
  function indoorWalk(d, from) {
    if (d.walk.has(from)) return d.walk.get(from);
    const area = new Set([from]);
    const queue = [from];
    while (queue.length) {
      for (const edge of d.links.get(queue.shift()) || []) {
        if (edge.cost || area.has(edge.to)) continue;
        area.add(edge.to);
        queue.push(edge.to);
      }
    }
    d.walk.set(from, area);
    return area;
  }
  // De deur waar je heen moet om van ruimte from naar ruimte to te komen: {x, z}; null = je loopt er zo heen; false = geen weg.
  function indoorRoute(d, from, to, position) {
    const dist = indoorDist(d, to);
    const steps = dist.get(from);
    if (steps === undefined) return false;
    if (steps === 0) return null;
    const area = indoorWalk(d, from);
    let best = null;
    let bestScore = Infinity;
    for (const room of area) {
      for (const edge of d.links.get(room) || []) {
        if (!edge.cost || area.has(edge.to) || dist.get(edge.to) !== steps - 1) continue;
        const score = position ? Math.hypot(edge.spot.x - num(position.x), edge.spot.z - num(position.z)) : 0;
        if (score < bestScore) { best = edge.spot; bestScore = score; }
      }
    }
    return best || false;
  }
  function mapHere(live) {
    const data = indoorData(live);
    const position = live.position || null;
    const here = position ? indoorAt(data.list, position.x, position.z) : null;
    return { data, list: data.list, here, group: here ? data.groups.get(here.group || here.id) || null : null, position };
  }
  // De kaart binnen = het hele gebouw; de mist gaat weg rond jou (buiten in de wereld, binnen alleen in jouw kamer).
  function mapIndoorView(where, position) {
    minimap.setIndoor(where.group ? where.group.box : null, where.group ? where.group.rooms : null);
    if (!fogConfig) return;
    if (!where.here) minimap.revealAround(position.x, position.z, fogConfig.revealRadius);
    else if (fogConfig.indoor) minimap.revealIndoor(position.x, position.z, fogConfig.indoor.revealRadius, where.here);
  }
  function mapStyleOf(kind) {
    return store.map?.styles?.[kind] || MAP_STYLE_DEFAULTS[kind] || {};
  }
  // Waar iets op de kaart staat, gezien vanaf jou: null = op zijn eigen plek, {x, z} = bij de deur waar je heen moet,
  // false = niet op deze kaart.
  function mapPlace(where, x, z, kind) {
    return where.data.list.length ? mapPlaceRoom(where, indoorAt(where.data.list, x, z), kind) : null;
  }
  // Hetzelfde, voor iets in kamer "at" (null = buiten).
  function mapPlaceRoom(where, at, kind) {
    const d = where.data;
    const here = where.here;
    if (!here && !at) return null;
    // In hetzelfde gebouw: in jouw kamer, of een kamer waar je al was, staat het gewoon op zijn plek.
    if (here && at && at.group === here.group && (at.id === here.id || minimap.indoorRoomSeen(at.id))) return null;
    const spot = indoorRoute(d, here ? here.id : INDOOR_OUT, at ? at.id : INDOOR_OUT, where.position);
    if (spot === null) return null;
    if (spot === false) return here ? false : null;
    return mapStyleOf(kind).door === false ? false : spot;
  }
  function placedCopy(item, spot) {
    return spot ? Object.assign({}, item, { x: spot.x, z: spot.z, atDoor: true, alwaysVisible: true }) : item;
  }
  function mapPin(where) {
    const pin = store.map.pin;
    if (!pin) return null;
    const spot = mapPlace(where, pin.x, pin.z, "pin");
    return spot === false ? null : spot || pin;
  }
  function markerKind(target) {
    const action = String(target.action || "");
    if (action === "travel" || target.entityKind === "zone_link" || target.entityKind === "portal" || target.targetKind === "zone_link") return "portal";
    // Kevin 16-11: een NPC die rondloopt (npc_walker) is ook gewoon een NPC: gele naam en een ruitje op de kaart.
    if (action === "node04:start_dialogue" || action === "node05:focus_service" || action === "npc_walker") return "npc";
    return target.entityKind === "enemy" ? "enemy" : target.entityKind === "resource" ? "resource" : target.entityKind === "pickup" ? "pickup" : "";
  }
  function mapMarkers(live, where = mapHere(live)) {
    const markers = [];
    const npcSpots = [];
    const givers = data().s04?.questGivers || [];
    for (const target of live.targets || []) {
      if (!target || target.available === false || !Number.isFinite(Number(target.x))) continue;
      const kind = markerKind(target);
      if (!kind) continue;
      // Een NPC met gesprek én winkel: één ruitje.
      if (kind === "npc") {
        // De blijvende questgever-ster vervangt het gewone NPC-ruitje.
        if (givers.some(function (giver) { return sameMapSpot(giver, target); })) continue;
        if (npcSpots.some(function (spot) { return Math.hypot(spot.x - num(target.x), spot.z - num(target.z)) < 2.5; })) continue;
        npcSpots.push({ x: num(target.x), z: num(target.z) });
      }
      markers.push({ x: target.x, z: target.z, kind, name: target.displayName || target.label || "", target });
    }
    // Kevin 8-11: groepsleden met een eigen kleur, los van andere spelers.
    const mates = new Set(partyMates().map(function (member) { return String(member.id); }));
    for (const remote of live.remotes || []) {
      const isMate = Boolean(remote.id) && mates.has(String(remote.id));
      markers.push({ x: remote.x, z: remote.z, kind: isMate ? "party" : "player", name: remote.name || remote.displayName || "", mateId: isMate ? String(remote.id) : null });
    }
    // Portals (8-11): vrije portals altijd (ook onder de mist), dichte alleen waar je al geweest bent.
    for (const portal of portalList()) {
      markers.push({ x: portal.x, z: portal.z, kind: portal.unlocked ? "portal" : "portal_locked", name: portal.displayName || "", portal, alwaysVisible: portal.unlocked === true });
    }
    for (const giver of givers) {
      if (!Number.isFinite(Number(giver.x)) || !Number.isFinite(Number(giver.z))) continue;
      markers.push({ x: giver.x, z: giver.z, kind: giver.hasAvailableQuest ? "questgiver_available" : "questgiver",
        name: giver.displayName || "Questgever", target: giver });
    }
    if (!where.list.length) return markers;
    // Kevin 24-11: teamgenoten die de game niet ziet (ver weg in een binnenruimte, of buiten terwijl jij binnen bent):
    // de server zegt in welke kamer ze zijn; zij staan bij de deur waar je heen moet (of midden in hun kamer).
    const seen = new Set((live.remotes || []).map(function (remote) { return String(remote.id || ""); }));
    for (const member of partyMates()) {
      if (!member.online || seen.has(String(member.id))) continue;
      const room = member.indoorAreaId ? where.data.byId.get(member.indoorAreaId) || null : null;
      if (!room && !where.here) continue;
      const spot = mapPlaceRoom(where, room, "party");
      if (spot === false || (!spot && !where.here)) continue;
      const at = spot || { x: room.points.reduce(function (sum, p) { return sum + num(p[0]); }, 0) / room.points.length,
        z: room.points.reduce(function (sum, p) { return sum + num(p[1]); }, 0) / room.points.length };
      markers.push({ x: num(at.x), z: num(at.z), kind: "party", name: member.name || "", mateId: String(member.id), atDoor: true, alwaysVisible: true });
    }
    const out = [];
    for (const marker of markers) {
      if (marker.atDoor) { out.push(marker); continue; }
      const spot = mapPlace(where, marker.x, marker.z, marker.kind);
      if (spot !== false) out.push(placedCopy(marker, spot));
    }
    return out;
  }
  function sameMapSpot(left, right) {
    return Boolean(left.targetId && left.targetId === right.targetId)
      || Math.hypot(num(left.x, Infinity) - num(right.x, -Infinity), num(left.z, Infinity) - num(right.z, -Infinity)) < 0.5;
  }
  // Quest Builder stap 3: het zoekgebied van de gevolgde quest (alleen als de stap "Zoekgebied" zegt).
  function mapQuestArea() {
    // Kevin 8-11: een aangeklikt wereld-event laat zijn gebied zien.
    const focus = focusedEvent();
    if (focus && Array.isArray(focus.area?.points) && focus.area.points.length >= 3) return Object.assign({ show: "area" }, focus.area);
    const map = trackedQuest()?.activeStep?.map || null;
    return map && map.show === "area" && Array.isArray(map.points) && map.points.length >= 3 ? map : null;
  }
  // Kevin 5-11: ⭐ waar de vijand die je moet verslaan nu loopt. Ziet de game hem zelf (dichtbij), dan de vloeiende plek.
  function mapQuestMarks(live, where = mapHere(live)) {
    const marks = trackedQuest()?.activeStep?.marks;
    if (!Array.isArray(marks) || !marks.length) return [];
    const byId = new Map((live.targets || []).map(function (target) { return [String(target.instanceId || ""), target]; }));
    return marks.map(function (mark) {
      const seen = byId.get(String(mark.id || ""));
      if (seen && seen.available === false) return null;
      const spot = seen && Number.isFinite(Number(seen.x)) ? { x: num(seen.x), z: num(seen.z) } : { x: num(mark.x), z: num(mark.z) };
      const placed = mapPlace(where, spot.x, spot.z, "quest");
      return placed === false ? null : placed || spot;
    }).filter(Boolean);
  }
  function mapQuestTarget(where = null) {
    const quest = trackedQuest();
    const target = quest ? (data().s04?.questTargets || []).find(function (t) { return t.questId === quest.questId; }) : null;
    // Ook bij terugkeren naar de gever blijft diens eigen ster (en fog-regel) leidend.
    if (target && (data().s04?.questGivers || []).some(function (giver) { return sameMapSpot(giver, target); })) return null;
    if (!target || !where) return target || null;
    // Kevin 24-11: een quest verderop in een gebouw (of buiten terwijl jij binnen bent) wijst naar de deur.
    const spot = mapPlace(where, target.x, target.z, "quest");
    return spot === false ? null : placedCopy(target, spot);
  }
  function drawBigMap() {
    const live = api.live();
    const sm = store.map;
    const where = mapHere(live);
    if (live.position) mapIndoorView(where, live.position);
    if ((ui.bigFollow || !ui.bigFocus) && live.position) ui.bigFocus = { x: num(live.position.x), z: num(live.position.z) };
    const markers = mapMarkers(live, where);
    const quest = mapQuestTarget(where);
    const result = minimap.drawFull(bigCanvas, { world: live.world, center: live.position, facingDeg: live.facingDeg, markers,
      quest: quest ? Object.assign({ name: trackedQuest()?.displayName || "" }, quest) : null, questArea: mapQuestArea(), questMarks: mapQuestMarks(live, where),
      pin: sm.allowPin ? mapPin(where) : null, span: sm.span, focus: ui.bigFocus, show: sm.big, iconScale: sm.bigIcon, areas: areaLabels(live), textScale: sm.bigText,
      styles: sm.styles, areaColor: sm.area.color, showNames: sm.bigShowMarkerNames, nameFontPx: sm.bigMarkerNameSizePx * sm.bigNames,
      fixedIconSize: sm.bigFixedIconSize, iconReferenceSpan: sm.bigSpanMeters,
      nameColor: sm.markerNameColor, backgroundColor: sm.backgroundColor, showScale: sm.bigShowScale, showCoordinates: sm.bigShowCoordinates });
    ui.bigView = result;
    ui.bigHits = result?.hits || [];
    if (result) ui.bigFocus = result.focus;
    bigCenter.classList.toggle("gkOn", ui.bigFollow);
    const counts = {};
    counts.self = 1;
    for (const marker of markers) {
      if (marker.kind === "questgiver_available" || marker.alwaysVisible || minimap.discovered(marker.x, marker.z)) counts[marker.kind] = (counts[marker.kind] || 0) + 1;
    }
    if (quest) counts.quest = 1;
    if (sm.allowPin && sm.pin) counts.pin = 1;
    for (const area of areaLabels(live)) if (minimap.discovered(area.x, area.z)) counts.area = (counts.area || 0) + 1;
    const title = sm.bigShowRegionName === false ? "Kaart" : (live.region || "Kaart");
    if (bigTitle.textContent !== title) bigTitle.textContent = title;
    renderBigLegend(counts);
    if (ui.bigPinDist && sm.allowPin && sm.pin && live.position) {
      const meters = Math.round(Math.hypot(sm.pin.x - num(live.position.x), sm.pin.z - num(live.position.z)));
      const text = meters + " m";
      if (ui.bigPinDist.textContent !== text) ui.bigPinDist.textContent = text;
    }
  }
  // De legenda wordt alleen opnieuw gebouwd als er iets aan of uit gaat; tellers en afstand worden los bijgewerkt
  // (zo blijft een schuif die je net vasthoudt gewoon werken).
  function renderBigLegend(counts) {
    const sm = store.map;
    const signature = JSON.stringify([sm.big, sm.mini, sm.rotate, sm.allowPin, Boolean(sm.pin), Boolean(counts.portal), sm.styles, sm.area]);
    if (ui.sig.legend !== signature) {
      ui.sig.legend = signature;
      ui.bigCounts = {};
      const check = function (which, kind, label) {
        const on = sm[which][kind] !== false;
        return h("button", { type: "button", class: "gkCheck" + (on ? " gkOn" : ""), "data-act": "mapshow", "data-id": which + ":" + kind, role: "checkbox",
          "aria-checked": on ? "true" : "false", title: label + (which === "big" ? " op de grote kaart" : " op de minimap") });
      };
      const rows = MAP_KINDS.map(function (entry) {
        const style = entry[0] === "area" ? { label: sm.area.label, color: sm.area.color, shape: "text" } : (sm.styles[entry[0]] || {});
        const label = style.label || entry[1];
        const count = h("em");
        ui.bigCounts[entry[0]] = count;
        return h("div", { class: "gkLegendRow" }, [h("i", { class: "gkMark gkMark--configured", "data-shape": style.shape || "dot",
          style: "--gk-mark-color:" + (style.color || "#ffffff") }), h("span", { text: label }), count,
          check("big", entry[0], label), check("mini", entry[0], label)]);
      });
      const slide = function (id, label) {
        const value = Math.max(0.5, Math.min(2, num(sm[id], 1)));
        return h("label", { class: "gkSlide" }, [h("span", { text: label }), h("em", { text: Math.round(value * 100) + "%" }),
          h("input", { type: "range", min: "0.5", max: "2", step: "0.1", value: String(value), "data-slide": id, "aria-label": label })]);
      };
      ui.bigPinDist = null;
      let pinBox = null;
      if (sm.allowPin && sm.pin) {
        ui.bigPinDist = h("em");
        const pinStyle = sm.styles.pin || MAP_STYLE_DEFAULTS.pin;
        pinBox = h("div", { class: "gkLegendBox" }, [h("div", { class: "gkLegendPin" }, [h("i", { class: "gkMark gkMark--configured", "data-shape": pinStyle.shape,
          style: "--gk-mark-color:" + pinStyle.color }), h("span", { text: pinStyle.label }), ui.bigPinDist]),
          h("div", { class: "gkBtns" }, [h("button", { type: "button", class: "gkBtn gkGo", "data-act": "pin-walk" }, ["Loop erheen"]),
            h("button", { type: "button", class: "gkBtn", "data-act": "pin-clear" }, ["Weghalen"])])]);
      }
      bigLegend.replaceChildren(...[
        h("div", { class: "gkLegendHead" }, [h("span", { text: "Wat zie je?" }), h("b", { text: "Groot" }), h("b", { text: "Klein" })]),
        ...rows,
        h("div", { class: "gkLegendBox" }, [h("div", { class: "gkLegendSub", text: "Grootte van de kaarticonen" }), slide("bigIcon", "Grote kaart"), slide("miniIcon", "Minimap"),
          h("div", { class: "gkLegendRow gkLegendRow--switch" }, [h("span", { text: "Minimap draait mee" }),
            h("button", { type: "button", class: "gkSwitch" + (sm.rotate !== false ? " gkOn" : ""), "data-act": "maprotate", role: "switch",
              "aria-checked": sm.rotate !== false ? "true" : "false", title: "Aan = jouw kijkrichting boven, uit = noorden boven" })])]),
        h("div", { class: "gkLegendBox" }, [h("div", { class: "gkLegendSub", text: "Grootte van de gebiedsnamen (zoomen mee)" }), slide("bigText", "Grote kaart"), slide("miniText", "Minimap")]),
        h("div", { class: "gkLegendBox" }, [h("div", { class: "gkLegendSub", text: "Namen bij iconen (100% = editor)" }), slide("bigNames", "Grote kaart"), slide("miniNames", "Minimap")]),
        pinBox,
        h("p", { class: "gkLegendNote", text: "Slepen = schuiven. Scrollen, knijpen of + en − = zoomen."
          + (sm.allowPin ? " Tik op een lege plek voor een pin." : "")
          + (counts.portal ? " Tik op een portal om te reizen." : " Nog geen portals in deze wereld.") })].filter(Boolean));
    }
    for (const entry of MAP_KINDS) {
      const el = ui.bigCounts?.[entry[0]];
      if (!el) continue;
      const text = counts[entry[0]] && entry[0] !== "quest" && entry[0] !== "pin" ? String(counts[entry[0]]) : "";
      if (el.textContent !== text) el.textContent = text;
      const dim = entry[0] !== "self" && !counts[entry[0]];
      if (el.parentNode.classList.contains("gkDim") !== dim) el.parentNode.classList.toggle("gkDim", dim);
    }
  }
  function syncBigMap() {
    bigMap.hidden = !ui.bigMap;
    root.dataset.bigmap = ui.bigMap ? "on" : "off";
    hideBigTip();
    if (ui.bigMap) { ui.bigAt = 0; ui.sig.legend = ""; ui.bigFollow = true; ui.bigFocus = null; drawBigMap(); }
    watchWindows();
  }
  // Kaartknop en M: grote kaart open of dicht. De minimap zelf aan of uit zetten doe je in Instellingen.
  function cycleMap() {
    ui.bigMap = !ui.bigMap;
    ui.mapAt = 0;
    syncBigMap();
  }

  // ---- grote kaart: schuiven, zoomen, tikken ----
  let bigRaf = 0;
  const bigTouch = new Map();
  let bigGesture = null;
  let bigTipTimer = 0;
  function requestBigDraw() {
    if (bigRaf) return;
    bigRaf = window.requestAnimationFrame(function () { bigRaf = 0; if (ui.bigMap) drawBigMap(); });
  }
  function bigPoint(event) {
    const rect = bigCanvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function bigSpan() {
    const v = ui.bigView;
    const span = num(store.map.span, 160);
    return v ? Math.max(v.minSpan, Math.min(v.maxSpan, span)) : span;
  }
  // CSS-pixel op de kaart -> plek in de wereld.
  function bigWorld(p) {
    const v = ui.bigView;
    const focus = ui.bigFocus || v?.focus;
    if (!v || !focus) return null;
    const k = v.css / bigSpan();
    return { x: focus.x + (p.x - v.css / 2) / k, z: focus.z + (p.y - v.css / 2) / k };
  }
  // Zoomen; met een punt (muis of vingers) blijft dat punt op zijn plek, anders zoom je rond het midden.
  function zoomBigTo(span, p) {
    const v = ui.bigView;
    if (!v) return;
    const now = bigSpan();
    const next = Math.max(v.minSpan, Math.min(v.maxSpan, num(span, now)));
    if (p) {
      const world = bigWorld(p);
      const focus = ui.bigFocus || v.focus;
      if (world && focus) {
        const r = next / now;
        ui.bigFocus = { x: world.x - (world.x - focus.x) * r, z: world.z - (world.z - focus.z) * r };
        ui.bigFollow = false;
      }
    }
    store.map.span = Math.round(next * 10) / 10;
    markMapOverride("span");
    save();
    hideBigTip();
    requestBigDraw();
  }
  function nearestBigHit(p, radius) {
    let best = null;
    let bestDistance = radius;
    for (const hit of ui.bigHits) {
      const distance = Math.hypot(hit.x - p.x, hit.y - p.y);
      if (distance <= bestDistance) { best = hit; bestDistance = distance; }
    }
    return best;
  }
  function showBigTip(hit, ms) {
    const kind = MAP_KINDS.find(function (entry) { return entry[0] === hit.kind; });
    const label = store.map.styles?.[hit.kind]?.label || (kind ? kind[2] : "");
    const hint = hit.kind === "portal" || (hit.kind === "party" && portalList().length) ? " (tik = reizen)" : hit.kind === "portal_locked" ? " (loop er eerst naartoe)" : hit.kind === "pin" ? " (tik = weghalen)" : "";
    bigTip.textContent = (hit.name && hit.name !== label ? label + ": " + hit.name : label) + (hit.kind === "portal" || hit.kind === "portal_locked" || hit.kind === "party" || !hit.name || hit.name === label ? hint : "");
    bigTip.style.left = hit.x + "px";
    bigTip.style.top = hit.y + "px";
    bigTip.hidden = false;
    window.clearTimeout(bigTipTimer);
    if (ms) bigTipTimer = window.setTimeout(hideBigTip, ms);
  }
  function hideBigTip() {
    window.clearTimeout(bigTipTimer);
    if (!bigTip.hidden) bigTip.hidden = true;
  }
  function changedMap() {
    save();
    ui.sig.legend = "";
    ui.mapAt = 0;
    requestBigDraw();
  }
  function onBigTap(p) {
    const hit = nearestBigHit(p, 20);
    if (hit && (hit.kind === "portal" || hit.kind === "portal_locked") && hit.portal) { hideBigTip(); askPortal(hit.portal); return; }
    if (hit && hit.kind === "party" && hit.mateId && portalList().length) { hideBigTip(); askMateTravel(hit.mateId); return; }
    if (hit && hit.kind === "portal" && hit.target) {
      toast("Op weg naar " + (hit.name || "het portal") + ".", { icon: "magic-portal", ms: 2500 });
      ui.bigMap = false;
      syncBigMap();
      api.activate(hit.target);
      return;
    }
    if (hit && hit.kind === "pin") { store.map.pin = null; hideBigTip(); changedMap(); return; }
    if (hit) { showBigTip(hit, 2500); return; }
    if (store.map.allowPin === false) return;
    const world = bigWorld(p);
    if (!world) return;
    store.map.pin = { x: Math.round(world.x * 10) / 10, z: Math.round(world.z * 10) / 10 };
    hideBigTip();
    changedMap();
  }
  bigCanvas.addEventListener("pointerdown", function (event) {
    if (event.button > 0) return;
    try { bigCanvas.setPointerCapture(event.pointerId); } catch {}
    bigTouch.set(event.pointerId, bigPoint(event));
    const points = Array.from(bigTouch.values());
    if (points.length === 1) bigGesture = { mode: "drag", start: points[0], last: points[0], moved: false };
    else if (points.length === 2) bigGesture = { mode: "pinch", dist: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) || 1, span: bigSpan() };
    hideBigTip();
  });
  bigCanvas.addEventListener("pointermove", function (event) {
    const p = bigPoint(event);
    if (!bigTouch.has(event.pointerId)) {
      if (event.pointerType === "mouse") {
        const hit = nearestBigHit(p, 14);
        if (hit) showBigTip(hit, 0);
        else hideBigTip();
      }
      return;
    }
    bigTouch.set(event.pointerId, p);
    if (!bigGesture || !ui.bigView) return;
    if (bigGesture.mode === "drag") {
      if (!bigGesture.moved && Math.hypot(p.x - bigGesture.start.x, p.y - bigGesture.start.y) < 6) return;
      bigGesture.moved = true;
      const k = ui.bigView.css / bigSpan();
      const focus = ui.bigFocus || ui.bigView.focus;
      ui.bigFocus = { x: focus.x - (p.x - bigGesture.last.x) / k, z: focus.z - (p.y - bigGesture.last.y) / k };
      ui.bigFollow = false;
      bigGesture.last = p;
      requestBigDraw();
    } else if (bigGesture.mode === "pinch") {
      const points = Array.from(bigTouch.values());
      if (points.length < 2) return;
      const dist = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) || 1;
      zoomBigTo(bigGesture.span * bigGesture.dist / dist, { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 });
    }
  });
  function onBigUp(event) {
    if (!bigTouch.has(event.pointerId)) return;
    bigTouch.delete(event.pointerId);
    const gesture = bigGesture;
    if (bigTouch.size === 1 && gesture?.mode === "pinch") {
      const rest = Array.from(bigTouch.values())[0];
      bigGesture = { mode: "drag", start: rest, last: rest, moved: true };
      return;
    }
    if (bigTouch.size > 0) return;
    bigGesture = null;
    if (event.type === "pointerup" && gesture?.mode === "drag" && !gesture.moved) onBigTap(bigPoint(event));
  }
  bigCanvas.addEventListener("pointerup", onBigUp);
  bigCanvas.addEventListener("pointercancel", onBigUp);
  bigCanvas.addEventListener("pointerleave", function (event) { if (event.pointerType === "mouse") hideBigTip(); });
  bigCanvas.addEventListener("wheel", function (event) {
    event.preventDefault();
    const dy = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
    zoomBigTo(bigSpan() * Math.exp(Math.max(-0.6, Math.min(0.6, dy * 0.0015))), bigPoint(event));
  }, { passive: false });
  bigLegend.addEventListener("input", function (event) {
    const input = event.target && typeof event.target.closest === "function" ? event.target.closest("[data-slide]") : null;
    if (!input) return;
    const value = Math.max(0.5, Math.min(2, num(input.value, 1)));
    store.map[input.dataset.slide] = value;
    markMapOverride(input.dataset.slide);
    const out = input.parentNode.querySelector("em");
    if (out) out.textContent = Math.round(value * 100) + "%";
    save();
    ui.mapAt = 0;
    requestBigDraw();
  });
  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen({ navigationUI: "hide" });
    } catch {}
  }
  document.addEventListener("fullscreenchange", function () {
    fullIcon.replaceChildren(ico(document.fullscreenElement ? "contract" : "expand"));
    fullBtn.title = document.fullscreenElement ? "Volledig scherm uit" : "Volledig scherm";
    syncConnectionMetricVisibility();
  });

  // De kaarttegels (gemaakt bij SAVE TO GAME). Elke 30 s even kijken of er nieuwe zijn.
  function loadMinimapTiles() {
    if (document.hidden) return;
    Promise.resolve(api.fetchJson("/api/game/minimap")).then(function (result) {
      minimap.setTiles(result?.tiles || null);
      ui.mapAt = 0;
      ui.bigAt = 0;
    }).catch(function () {});
  }
  loadMinimapTiles();
  window.setInterval(loadMinimapTiles, 30000);
  // Stap 6: de aftelklokken lopen elke seconde (alleen de tekst, de rest van de HUD blijft staan).
  window.setInterval(function () {
    for (const badge of root.querySelectorAll("[data-deadline]")) badge.textContent = "⏱️ " + clockText(Number(badge.dataset.deadline) - Date.now());
    if (!connClock.hidden) showClock();
  }, 1000);

  // Fog of war: wat je al ontdekt hebt komt van de server; nieuwe plekken komen via het netwerk (fogDiscovered).
  let fogConfig = null;
  function loadFog() {
    Promise.resolve(api.fetchJson("/api/game/fog/discovery")).then(function (result) {
      if (!result || result.enabled !== true) { fogConfig = null; minimap.setFog(null); minimap.setIndoorFog(null); return; }
      fogConfig = result.config || {};
      minimap.setFog({ enabled: true, cellSize: fogConfig.cellSize, color: fogConfig.fogColor, opacity: fogConfig.fogOpacity, feather: fogConfig.fogFeatherRadius });
      minimap.addFogCells(result.discoveredCellKeys || []);
      // Kevin 24-11: binnen een eigen mist van vakjes van 1 m (alleen in de kamer waar je bent).
      minimap.setIndoorFog(fogConfig.indoor ? { enabled: true, color: fogConfig.fogColor, opacity: fogConfig.fogOpacity } : null);
      minimap.addIndoorFogCells(result.indoorDiscoveredCellKeys || []);
      ui.mapAt = 0;
      ui.bigAt = 0;
    }).catch(function () {});
  }
  loadFog();

  // Praten met een NPC: het gesprek van de NPC-kaart, plus zijn winkel/werkplaats op dezelfde plek.
  // Heeft hij geen gesprek, dan een korte strook met alleen Handelen en/of Maken.
  function talkTo(target) {
    api.beginNpcTalk?.(target);
    // Te ver weg: eerst erheen lopen; aangekomen gaat het gesprek vanzelf open.
    if (target?.inRange === false) {
      ui.pendingTalk = { id: String(target.instanceId || ""), at: performance.now() };
      api.walkTo(num(target.x), num(target.z), target);
      return;
    }
    ui.pendingTalk = null;
    const x = num(target?.x);
    const z = num(target?.z);
    const near = liveTargets().filter(function (t) {
      const action = String(t.action || "");
      return (action === "node04:start_dialogue" || action === "node05:focus_service") && Math.hypot(num(t.x) - x, num(t.z) - z) <= 2.5;
    });
    if (!near.some(function (t) { return t.instanceId === target.instanceId; })) near.push(target);
    const dialogue = String(target.action) === "node04:start_dialogue" ? target : near.find(function (t) { return t.action === "node04:start_dialogue"; }) || null;
    const services = near.filter(function (t) { return t.action === "node05:focus_service"; }).map(function (t) {
      const kind = String(t.kind || t.targetKind || "");
      return { kind: kind === "crafting" ? "station" : kind === "vendor" ? "vendor" : kind === "market" ? "market" : "", id: String(t.id || t.targetId || ""), name: t.displayName || t.label || "" };
    }).filter(function (entry) { return entry.kind && entry.id; });
    ui.serviceTalk = null;
    if (dialogue) {
      ui.talkFor = String(dialogue.dialogueId || "");
      ui.talkServices = services;
      api.activate(dialogue);
      return;
    }
    ui.talkFor = "";
    ui.talkServices = [];
    if (!services.length) return;
    ui.serviceTalk = { name: target.displayName || target.label || services[0].name || "", services, x, z, face: null };
    if (services.length === 1) { startService(services[0].kind, services[0].id); return; }
    applyLayout();
    render();
  }
  function endServiceTalk() {
    if (!ui.serviceTalk) return;
    clearBagSelectionState();
    ui.trade = null;
    ui.craft = null;
    ui.market = null;
    store.item = null;
    ui.serviceTalk = null;
    applyLayout();
    render();
  }

  // ---- bediening ----
  function setPanel(next) {
    store.panel = next;
    if (next !== "open") store.item = null;
    save();
    applyLayout();
    renderRail();
    renderSheet();
    renderTalk();
    renderPane();
    renderChat();
    watchWindows();
  }
  function openTab(id) {
    if (ui.trade || ui.craft || ui.market) {
      clearBagSelectionState();
      ui.trade = null;
      ui.craft = null;
      ui.market = null;
      store.item = null;
    }
    const panelNow = root.dataset.panel;
    if (panelNow === "open" && store.tab === id && root.dataset.mode !== "trade" && root.dataset.mode !== "craft") {
      if (paneView()) leavePane();
      setPanel("rail");
      return;
    }
    if (store.tab !== id) store.item = null;
    store.tab = id;
    if (id === "chars") { ui.maker = null; loadCharacters(true); }
    if (id === "lore" && api.loreBook) api.loreBook();
    // Openen tijdens een gevecht: dan wil je het echt zien, dus niet meteen weer inklappen.
    ui.combatAt = -1e9;
    setPanel("open");
  }
  function shrinkPanel() {
    const panelNow = root.dataset.panel;
    // Post of Ruilen onderin: het pijltje doet die dicht.
    if (paneView()) { closePane(); return; }
    // Bij een gesprek sluit het pijltje alles in één keer. Zo blijft na een
    // winkel of werkplaats niet eerst alleen het gesprek achter.
    if (root.dataset.dock === "talk" || ui.trade || ui.craft || ui.market) {
      closeTalk();
      setPanel("closed");
      return;
    }
    // Alleen chat open: het pijltje doet die dicht.
    if (panelNow === "dock") { closeChat(); return; }
    setPanel(panelNow === "open" ? "rail" : "closed");
  }
  function startService(kind, id) {
    store.item = null;
    clearBagSelectionState();
    ui.trade = null;
    ui.craft = null;
    ui.market = null;
    // Fase 8 herstel: in de winkel staat je tas erboven (daar verkoop je).
    if (kind === "vendor") { ui.trade = { vendorId: id, offerId: null }; store.tab = "bag"; save(); }
    else if (kind === "market") { ui.market = { marketId: id, tab: "buy", orderId: null, itemId: null, qty: 1, price: 0 }; store.tab = "bag"; save(); }
    else { ui.craft = { stationId: id, recipeId: null }; ui.craftSearch = ""; }
    ui.dockPick = "talk";
    ui.farTradeSince = 0;
    applyLayout();
    render();
  }
  function endService() {
    clearBagSelectionState();
    ui.trade = null;
    ui.craft = null;
    ui.market = null;
    store.item = null;
    applyLayout();
    render();
  }
  // Fase 8 herstel: tijdens winkel of markt staat de tas erboven; die tekent nu ook meteen bij
  // (eerst niet, en dan kwam de knop Verkopen pas veel later of niet in beeld).
  function renderSheetOrService() {
    renderSheet();
    if (ui.trade || ui.craft || ui.market) renderTalk();
    renderPane();
  }
  function confirmTwice(key) {
    if (ui.sure === key) {
      ui.sure = "";
      window.clearTimeout(ui.sureTimer);
      return true;
    }
    ui.sure = key;
    window.clearTimeout(ui.sureTimer);
    ui.sureTimer = window.setTimeout(function () { ui.sure = ""; renderSheetOrService(); }, 3000);
    renderSheetOrService();
    return false;
  }
  function itemPayload(key) {
    const item = inventoryEntries().find(function (entry) { return entry.key === key; }) || null;
    if (!item) return key.startsWith("inst:") ? { itemInstanceId: key.slice(5) } : { itemId: key.replace(/^stack:/, "").replace(/:(left|right)$/, "") };
    if (item.entry.kind === "instance") return { itemInstanceId: item.entry.instanceId, itemId: item.entry.itemId };
    if (item.entry.kind === "group") return { itemInstanceId: item.entry.instanceIds[0], itemId: item.entry.itemId };
    return { stackId: item.entry.stackId || null, itemId: item.entry.itemId };
  }

  function destroyPayloadsFor(entries) {
    const instances = new Map();
    const stacks = new Map();
    for (const item of entries) {
      if (item.entry.kind === "group") {
        for (const instanceId of item.entry.instanceIds || []) instances.set(instanceId, { itemInstanceId: instanceId, itemId: item.entry.itemId });
      } else if (item.entry.kind === "instance") {
        instances.set(item.entry.instanceId, { itemInstanceId: item.entry.instanceId, itemId: item.entry.itemId });
      } else if (item.entry.kind === "stack") {
        const stackId = item.entry.stackId;
        const previous = stacks.get(stackId) || { stackId, itemId: item.entry.itemId, amount: 0 };
        previous.amount += bagEntryQuantity(item);
        stacks.set(stackId, previous);
      }
    }
    return Array.from(instances.values()).concat(Array.from(stacks.values()));
  }

  function confirmDestroy(entries, confirmKey) {
    const order = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4, quest: 5 };
    const rarity = entries.reduce(function (highest, item) {
      const candidate = item.entry.rarity || item.def.rarity || "common";
      return num(order[candidate], 0) > num(order[highest], 0) ? candidate : highest;
    }, "common");
    const count = entries.reduce(function (sum, item) { return sum + bagEntryQuantity(item); }, 0);
    if (rarity === "epic") {
      return String(window.prompt("Er zit epische uitrusting in deze selectie. Typ WEGGOOIEN om " + count + " item(s) definitief weg te gooien.") || "").trim() === "WEGGOOIEN";
    }
    if (rarity === "legendary") {
      const phrase = "VERWIJDER " + count;
      return String(window.prompt("Dit bevat legendarische uitrusting. Typ exact: " + phrase) || "").trim() === phrase;
    }
    if (rarity === "rare") {
      if (!confirmTwice(confirmKey)) return false;
      return window.confirm("Deze selectie bevat zeldzame uitrusting. Wil je " + count + " item(s) echt weggooien?");
    }
    return confirmTwice(confirmKey);
  }

  function destroyBagSelection() {
    const selected = selectedBagEntries().filter(function (item) { return bagSelectionEligible(item, "destroy"); });
    if (!selected.length || !confirmDestroy(selected, "destroy-selection")) return;
    const items = destroyPayloadsFor(selected);
    if (!items.length) return;
    for (const item of items) if (item.stackId) delete store.stackSplits[item.stackId];
    Promise.resolve(api.run03("destroy_many", null, { items })).finally(function () {
      ui.bagSelect = false;
      ui.bagSelection.clear();
      store.item = null;
      save();
      renderSheet();
    });
  }

  function groupedBagSelection(context) {
    const grouped = new Map();
    for (const item of selectedBagEntries().filter(function (row) { return bagSelectionEligible(row, context); })) {
      const itemId = item.entry.itemId;
      const known = grouped.get(itemId) || { itemId, quantity: 0, items: [] };
      known.quantity += bagEntryQuantity(item);
      known.items.push(item);
      grouped.set(itemId, known);
    }
    return Array.from(grouped.values());
  }

  function finishBagSelection() {
    clearBagSelectionState();
    store.item = null;
    save();
    renderSheetOrService();
  }

  async function sellBagSelection() {
    const vendorId = ui.trade?.vendorId;
    const groups = groupedBagSelection("vendor");
    if (!vendorId || !groups.length) return;
    for (const group of groups) {
      const result = await api.run05("vendor_sell", { vendorId, itemId: group.itemId, quantity: group.quantity });
      if (!result?.ok) { renderSheetOrService(); return; }
    }
    finishBagSelection();
  }

  async function listBagSelectionOnMarket() {
    const marketId = ui.market?.marketId;
    const market = marketData();
    const groups = groupedBagSelection("market");
    if (!marketId || !market || !groups.length) return;
    if (!confirmTwice("market-selection")) return;
    const sellable = new Map((market.sellableItems || []).map(function (entry) { return [entry.itemId, entry]; }));
    for (const group of groups) {
      const entry = sellable.get(group.itemId);
      const quantity = Math.max(1, Math.min(Math.round(num(entry?.quantity, 1)), group.quantity));
      const price = Math.max(1, Math.round(num(entry?.suggestedPriceMinor, 1)));
      const result = await api.run05("market_list", { marketId, itemId: group.itemId, quantity, unitPriceMinor: price, currencyId: market.currencyId || null });
      if (!result?.ok) { renderSheetOrService(); return; }
    }
    if (ui.market) ui.market.tab = "mine";
    finishBagSelection();
  }

  function attachBagSelectionToPost() {
    const groups = groupedBagSelection("post");
    if (!groups.length) return;
    const existing = new Set((ui.post.compose?.items || []).map(function (entry) { return entry.itemId; }));
    for (const group of groups) existing.add(group.itemId);
    if (existing.size > POST_ITEM_KINDS) {
      toast("Hooguit " + POST_ITEM_KINDS + " soorten items in één brief. Maak je selectie kleiner.", { tone: "error" });
      return;
    }
    for (const group of groups) {
      for (const item of group.items) attachToPost(item.key, { render: false });
    }
    finishBagSelection();
  }

  async function offerBagSelectionToSwap() {
    const firstSwap = openTrade();
    const groups = groupedBagSelection("swap");
    if (!firstSwap || firstSwap.state !== "open" || !groups.length) return;
    for (const group of groups) {
      const swap = openTrade();
      if (!swap || swap.state !== "open") { renderSheetOrService(); return; }
      const already = num((swap.give || []).find(function (line) { return line.itemId === group.itemId; })?.quantity, 0);
      const have = num(bagCounts().get(group.itemId)?.qty, 0);
      const quantity = Math.min(have, already + group.quantity);
      if (quantity <= already) continue;
      const result = await api.run05("trade_offer", { tradeId: swap.tradeId, itemId: group.itemId, quantity });
      if (!result?.ok) { renderSheetOrService(); return; }
    }
    finishBagSelection();
  }
  function attack() {
    ui.combatAt = performance.now();
    attackBtn.classList.remove("gkFlash");
    void attackBtn.offsetWidth;
    attackBtn.classList.add("gkFlash");
    // Bij iedere druk/tik opnieuw meten; een eerder geselecteerde vijand mag een
    // inmiddels dichterbij gekomen vijand niet voorgaan.
    // Fase 5: een aangeklikte vijand in bereik gaat voor; anders de dichtstbijzijnde. Vak 1 slaat daarna vanzelf door.
    const selectedId = String(api.live().selectedTargetId || "");
    const candidates = liveTargets();
    ui.attackTarget = nearestAttackTarget(candidates.filter(function (target) { return String(target.instanceId) === selectedId; })) || nearestAttackTarget(candidates);
    // Kevin 10-11: geen vijand in de buurt = toch de uithaal (oefenen); knop 1 telt dan ook af.
    if (!ui.attackTarget) {
      const auto = skillsData()?.auto || null;
      if (performance.now() < num(ui.autoReadyAt)) return;
      if (typeof api.whiff === "function" && api.whiff(auto?.animStyle || "slash")) autoSwung(num(auto?.cooldownMs, 1500));
      else toast("Geen vijand in de buurt.", { icon: "crossed-swords", ms: 2000, deny: true });
      return;
    }
    api.activate(ui.attackTarget);
  }
  function interact() {
    doBtn.classList.remove("gkFlash");
    void doBtn.offsetWidth;
    doBtn.classList.add("gkFlash");
    if (!ui.doTarget) { toast("Er is niets in de buurt om te doen.", { icon: "hand", ms: 2000, deny: true }); return; }
    if (doKindOf(ui.doTarget) === "talk") talkTo(ui.doTarget);
    else api.activate(ui.doTarget);
  }

  function onClick(event) {
    const el = event.target && typeof event.target.closest === "function" ? event.target.closest("[data-act]") : null;
    if (!el || !root.contains(el) || el.disabled) return;
    if (ui.dragJustEnded) { ui.dragJustEnded = false; return; }
    if (ui.pressedAct?.el === el && performance.now() - ui.pressedAct.at < 5000) { ui.pressedAct = null; return; }
    const act = el.dataset.act;
    const id = el.dataset.id || "";
    const key = el.dataset.key || "";
    if (ui.holdFired && act === "mate") { ui.holdFired = false; return; }
    if (el.tagName === "BUTTON" && typeof el.blur === "function") el.blur();
    // Aanvalsknoppen (aanval, vaardigheid, blok, rol, doe) hebben hun eigen geluid in de wereld.
    if (!PRESS_ACTS[act]) uiSound("click");
    switch (act) {
      case "tab": openTab(id); break;
      case "handle": shrinkPanel(); break;
      case "grow": setPanel("rail"); break;
      case "bag": openTab("bag"); break;
      case "close":
        if (ui.trade || ui.craft || ui.market) endService();
        else { if (paneView()) leavePane(); setPanel("closed"); }
        break;
      case "filter": store.filter = id; store.item = null; save(); renderSheet(); break;
      case "bag-select":
        ui.bagSelect = !ui.bagSelect;
        ui.bagSelection.clear();
        ui.bagAnchor = "";
        store.item = null;
        ui.sure = "";
        save();
        renderSheet();
        break;
      case "bag-pick":
        if (event.shiftKey && ui.bagAnchor) {
          const keys = Array.from(root.querySelectorAll('[data-act="bag-pick"]:not([disabled])')).map(function (cell) { return cell.dataset.key || ""; });
          const from = keys.indexOf(ui.bagAnchor);
          const to = keys.indexOf(key);
          if (from >= 0 && to >= 0) {
            for (const selectedKey of keys.slice(Math.min(from, to), Math.max(from, to) + 1)) ui.bagSelection.add(selectedKey);
          } else {
            ui.bagSelection.add(key);
            ui.bagAnchor = key;
          }
        } else {
          if (ui.bagSelection.has(key)) ui.bagSelection.delete(key); else ui.bagSelection.add(key);
          ui.bagAnchor = key;
        }
        ui.sure = "";
        renderSheet();
        break;
      case "bag-select-clear": ui.bagSelection.clear(); ui.bagAnchor = ""; ui.sure = ""; renderSheet(); break;
      case "bag-destroy": destroyBagSelection(); break;
      case "bag-sell-selection": sellBagSelection(); break;
      case "bag-market-selection": listBagSelectionOnMarket(); break;
      case "bag-post-selection": attachBagSelectionToPost(); break;
      case "bag-swap-selection": offerBagSelectionToSwap(); break;
      case "select-all-item": {
        const matches = inventoryEntries().filter(function (item) {
          return item.entry.itemId === id && bagSelectionEligible(item);
        });
        if (!matches.length) break;
        ui.bagSelect = true;
        ui.bagSelection.clear();
        matches.forEach(function (item) { ui.bagSelection.add(item.key); });
        ui.bagAnchor = matches[0].key;
        store.item = null;
        ui.sure = "";
        renderSheet();
        break;
      }
      case "item": {
        if (event.shiftKey) {
          const shifted = inventoryEntries().find(function (entry) { return entry.key === key; }) || null;
          if (!bagSelectionEligible(shifted)) break;
          ui.bagSelect = true;
          ui.bagSelection.clear();
          ui.bagSelection.add(key);
          ui.bagAnchor = key;
          store.item = null;
          ui.sure = "";
          renderSheet();
          break;
        }
        // Kevin 5-11: een brief (item dat een quest start) opent meteen het gesprek met de brief.
        const reading = !ui.trade && !ui.craft ? catalogItem(itemPayload(key).itemId) : null;
        if (reading?.reads) { store.item = null; ui.story = { kind: "letter", itemId: reading.itemId }; ui.dockPick = "talk"; save(); applyLayout(); render(); break; }
        store.item = store.item === key ? null : key; save(); renderSheetOrService(); break;
      }
      case "slot": {
        const worn = (data().s03?.equipment || []).some(function (row) { return row.slotId === id; });
        if (worn) { store.item = store.item === "eq:" + id ? null : "eq:" + id; save(); renderSheet(); }
        else { store.tab = "bag"; store.filter = "equipment"; store.item = null; save(); renderRail(); renderSheet(); }
        break;
      }
      case "detail-close": store.item = null; save(); renderSheetOrService(); break;
      case "equip": api.run03("equip", null, itemPayload(key)); store.item = null; save(); break;
      case "unequip": api.run03("unequip", null, { slotId: id }); store.item = null; save(); break;
      case "headwear": api.run03("headwear", null, { show: data().s03?.headwearHidden === true }); break;
      case "use": api.run03("use", null, { itemId: id }); break;
      case "destroy": {
        const item = inventoryEntries().find(function (entry) { return entry.key === key; }) || null;
        if (!item) break;
        const one = Object.assign({}, item, { entry: Object.assign({}, item.entry, { quantity: 1 }) });
        if (confirmDestroy([one], "destroy:" + key)) api.run03("destroy", null, Object.assign(itemPayload(key), { amount: 1 }));
        break;
      }
      case "stack-split": {
        const input = el.closest(".gkDetail")?.querySelector("[data-stack-split]");
        if (!input) break;
        const splitId = String(input.dataset.stackSplit || "");
        const total = Math.max(0, Math.round(num(input.dataset.total, 0)));
        const at = Math.max(1, Math.min(total - 1, Math.round(num(input.value, 1))));
        if (splitId && total > 1) store.stackSplits[splitId] = at;
        store.item = null;
        save();
        renderSheet();
        break;
      }
      case "stack-join":
        if (id) delete store.stackSplits[id];
        store.item = null;
        save();
        renderSheet();
        break;
      case "quests-done": store.done = !store.done; save(); renderSheet(); break;
      case "section": store.sectionFold[id] = !store.sectionFold[id]; save(); renderSheet(); break;
      case "quest-go": api.run04("node04:move_marker", id, { questId: el.dataset.quest || null }); break;
      case "quest-again": api.run04("node04:start_dialogue", id); break;
      case "quest-retry": api.run04("node04:accept_quest", null, { questId: id }); break;
      case "feed-quest": showQuest(id); break;
      // Kevin 8-11: wereld-event aanklikken = het gebied op de kaart en in de questregel (doe je al mee: die quest volgen).
      case "event-focus": {
        const ev = worldEvents().find(function (entry) { return entry.questId === id; });
        if (ev && eventJoined(ev)) api.run04("node04:track", null, { questId: id });
        else ui.eventFocus = id;
        ui.sig.event = null; ui.eventKey = null; renderEventLine();
        break;
      }
      case "event-close": {
        const ev = worldEvents().find(function (entry) { return entry.questId === id; });
        if (ev) ui.eventGone[id] = eventState(ev, serverNow()).key;
        if (ui.eventFocus === id) ui.eventFocus = "";
        ui.sig.event = null; ui.eventKey = null; renderEventLine();
        break;
      }
      case "stack-more": ui.stackOpen = !ui.stackOpen; ui.sig.feed = null; renderChatFeed(); break;
      // null (niet ""): ook de laatste melding weghalen moet de lijst opnieuw tekenen.
      case "feed-quest-close": ui.questFeed = ui.questFeed.filter(function (line) { return line.id !== id; }); ui.sig.feed = null; renderChatFeed(); break;
      case "quest-reward": api.run04("node04:choose_reward", null, { questId: id, choiceId: el.dataset.index }); break;
      case "quest-share": api.run04("node04:share", null, { questId: id }); break;
      case "quest-share-accept": api.run04("node04:accept_share", null, { questId: id }); break;
      case "quest-share-decline": api.run04("node04:decline_share", null, { questId: id }); break;
      case "quest-track": api.run04("node04:track", null, { questId: id }); break;
      case "quest-abandon": if (confirmTwice("quest-abandon:" + id)) api.run04("node04:abandon", null, { questId: id }); break;
      case "choice": {
        const dialogue = data().dialogue;
        if (dialogue) api.run04("node04:choose_dialogue", null, { dialogueId: dialogue.dialogueId, entryId: dialogue.entryId, choiceId: id });
        break;
      }
      case "service": startService(el.dataset.kind, id); break;
      case "service-back": endService(); break;
      case "talk-close": closeTalk(); break;
      case "mapcycle": cycleMap(); break;
      case "bigmap-close": ui.bigMap = false; syncBigMap(); break;
      case "bigmap-open": ui.bigMap = true; syncBigMap(); break;
      case "bigzoom": zoomBigTo(bigSpan() * (id === "in" ? 1 / 1.5 : 1.5), null); break;
      case "bigcenter": ui.bigFollow = true; ui.bigFocus = null; requestBigDraw(); break;
      case "mapshow": {
        const [which, kind] = id.split(":");
        if (store.map[which] && kind) {
          store.map[which][kind] = store.map[which][kind] === false;
          markMapOverride(which + ":" + kind);
          changedMap();
        }
        break;
      }
      case "maprotate": store.map.rotate = store.map.rotate === false; markMapOverride("rotate"); changedMap(); break;
      case "pin-clear": store.map.pin = null; changedMap(); break;
      case "pin-walk":
        if (store.map.pin) {
          const pin = store.map.pin;
          ui.bigMap = false;
          syncBigMap();
          if (api.walkTo && api.walkTo(pin.x, pin.z) !== false) toast("Op weg naar je pin.", { icon: "treasure-map", ms: 2200 });
          else toast("Je staat er al, of je kunt nu niet lopen.", { icon: "treasure-map", ms: 2200 });
        }
        break;
      case "fullscreen": toggleFullscreen(); break;
      case "icosize": store.icoSize = id; save(); render(); break;
      case "pixels": store.pixels = Number(id) || 1; save(); render(); break;
      case "merge": store.merge = id !== "off"; if (typeof api.setGearMerge === "function") api.setGearMerge(store.merge); save(); render(); break;
      case "blobs": store.blobs = id !== "off"; if (typeof api.setBlobShadows === "function") api.setBlobShadows(store.blobs); save(); render(); break;
      case "quality":
        if (QUALITY[id]) Object.assign(store, QUALITY[id]);
        store.quality = QUALITY[id] ? id : "custom";
        save(); render(); break;
      case "tip": ui.tipOpen = ui.tipOpen === id ? "" : id; renderSheet(); break;
      case "camera": store.camera = id === "top-down" || id === "third-person" ? id : ""; save(); render(); break;
      case "icocolor": store.icoColor = id; save(); render(); break;
      case "respawn": api.run03("respawn", null, {}); break;
      case "story-accept": ui.focusQuest = { questId: id, until: performance.now() + 8000 }; api.run03("use", null, { itemId: el.dataset.item }); break;
      case "story-open": showQuest(id); break;
      // Werkbank Fase 10 (10b): kennisboek en verhalen.
      case "story-lore-book": closeTalk(); openTab("lore"); break;
      case "lore-open": readLore(id, { fromBook: true }); break;
      case "unstuck": api.run03("unstuck", null, {}); break;
      case "bots-add": botsAction({ action: "add", count: Number(id) || 5 }); break;
      case "bots-stop": botsAction({ action: "stop" }); break;
      case "bots-profile": botsAction({ action: "profile", seconds: 15 }); break;
      case "bots-trace": botsAction({ action: "add", count: 1, trace: true }); break;
      case "bots-wipe":
        if (ui.botsWipeArmed && Date.now() - ui.botsWipeArmed < 5000) { ui.botsWipeArmed = 0; botsAction({ action: "wipe" }); }
        else { ui.botsWipeArmed = Date.now(); renderSheet(); setTimeout(function () { if (ui.botsWipeArmed && Date.now() - ui.botsWipeArmed >= 5000) { ui.botsWipeArmed = 0; renderSheet(); } }, 5100); }
        break;
      case "attack": attack(); break;
      case "roll": if (typeof api.roll === "function") api.roll(); break;
      case "heal": heal(); break;
      case "skill": useSlot(Number(id)); break;
      case "skill-put": putSkill(Number(el.dataset.slot), id); break;
      case "skill-locked": { const entry = skillById(id); if (entry) toast(entry.displayName + ": " + lockLine(entry) + ".", { icon: "padlock", ms: 2500, deny: true }); break; }
      case "maker-level": runMakerProgress("maker_level", { level: Number(id) }, true); break;
      case "maker-xp": runMakerProgress("maker_xp", { xp: Number(id) }); break;
      case "do": interact(); break;
      case "map": {
        const zooms = Array.isArray(store.map.zoomLevels) && store.map.zoomLevels.length ? store.map.zoomLevels : ZOOMS;
        store.zoom = (num(store.zoom, 1) + 1) % zooms.length;
        markMapOverride("zoom");
        save();
        ui.mapAt = 0;
        break;
      }
      case "minimap-walk": {
        if (typeof minimap.worldAtClientPoint !== "function") break;
        const world = minimap.worldAtClientPoint(event.clientX, event.clientY);
        if (!world) break;
        const portal = portalNearMiniClick(world);
        if (portal) { askPortal(portal); break; }
        if (store.map.clickToMove === false) break;
        if (typeof api.walkToMap === "function") api.walkToMap(world.x, world.z);
        else if (typeof api.walkTo === "function") api.walkTo(world.x, world.z);
        break;
      }
      case "toast-close": api.dismissNotice(); break;
      case "ware": if (ui.trade) { ui.trade.offerId = ui.trade.offerId === id ? null : id; store.item = null; renderTalk(); } break;
      case "buy": if (ui.trade) api.run05("vendor_buy", { vendorId: ui.trade.vendorId, offerId: id, quantity: 1 }); break;
      case "sell": if (ui.trade && id) api.run05("vendor_sell", { vendorId: ui.trade.vendorId, itemId: id, quantity: Math.max(1, num(key, 1)) }); break;
      case "buyback": if (ui.trade && id) api.run05("vendor_buy_back", { vendorId: ui.trade.vendorId, entryId: id }); break;
      // Fase 8b: ruilen met een speler.
      case "swap-invite": closeMenu(); api.run05("trade_invite", { targetPlayerId: id }); break;
      case "swap-accept": api.run05("trade_accept", { tradeId: id }); break;
      case "swap-cancel": api.run05("trade_cancel", { tradeId: id }); break;
      case "swap-confirm": {
        const swap = openTrade();
        if (swap) api.run05("trade_confirm", { tradeId: id, revision: swap.revision });
        break;
      }
      case "swap-give": {
        const swap = openTrade();
        const qty = Math.max(1, num(key, 1));
        if (swap && id) api.run05("trade_offer", { tradeId: swap.tradeId, itemId: id, quantity: qty });
        break;
      }
      case "swap-take": {
        const swap = openTrade();
        if (!swap || !id) break;
        const parts = String(id).split(":");
        api.run05("trade_offer", Object.assign({ tradeId: swap.tradeId, quantity: 0 },
          parts[0] === "currency" ? { currencyId: parts.slice(1).join(":") } : { itemId: parts.slice(1).join(":") }));
        break;
      }
      case "swap-money": {
        const swap = openTrade();
        // Het vakje naast deze knop (Ruilen onderin en het tabblad Geld hebben er allebei een).
        const field = el.closest(".gkMoneySwap")?.querySelector("[data-swap-amount]") || root.querySelector('[data-swap-amount="' + String(id).replace(/"/g, "") + '"]');
        if (swap && id) api.run05("trade_offer", { tradeId: swap.tradeId, currencyId: id, quantity: Math.max(0, Math.round(num(field?.value, 0))) });
        break;
      }
      // Fase 8 herstel: de markt.
      case "mkt-tab": if (ui.market) { ui.market.tab = id; ui.market.orderId = null; ui.market.itemId = null; renderTalk(); } break;
      case "mkt-order": if (ui.market) { ui.market.orderId = ui.market.orderId === id ? null : id; renderTalk(); } break;
      case "mkt-buy": if (ui.market && id) api.run05("market_buy", { marketId: ui.market.marketId, orderId: id, quantity: Math.max(1, num(key, 1)) }); break;
      case "mkt-pick":
        if (ui.market) {
          const same = ui.market.itemId === id;
          ui.market.itemId = same ? null : id;
          ui.market.qty = 1;
          ui.market.price = same ? 0 : Math.max(1, num(key, 1));
          renderTalk();
        }
        break;
      case "mkt-list": {
        const market = ui.market;
        if (!market || !market.itemId) break;
        const pickNow = (marketData()?.sellableItems || []).find(function (entry) { return entry.itemId === market.itemId; });
        const qty = Math.max(1, Math.min(num(pickNow?.quantity, 1), Math.round(num(market.qty, 1))));
        const price = Math.round(num(market.price, 0));
        if (price < 1) { toast("Vul een prijs in (minstens 1).", { tone: "error" }); break; }
        Promise.resolve(api.run05("market_list", { marketId: market.marketId, itemId: market.itemId, quantity: qty, unitPriceMinor: price, currencyId: marketData()?.currencyId || null }))
          .then(function (result) { if (result && result.ok && ui.market) { ui.market.itemId = null; ui.market.tab = "mine"; renderTalk(); } });
        break;
      }
      case "mkt-cancel": if (id) api.run05("market_cancel", { orderId: id }); break;
      // Fase 8 herstel: de post.
      case "post-open": {
        const msg = (data().s05?.mail?.messages || []).find(function (entry) { return entry.mailId === id; });
        ui.post.open = ui.post.open === id ? "" : id;
        if (msg && msg.state === "unread" && ui.post.open === id) api.run05("mail_read", { mailId: id });
        renderPane();
        break;
      }
      case "post-claim": api.run05("mail_claim", { mailId: id }); break;
      case "post-claim-all": api.run05("mail_claim_all", {}); break;
      case "post-delete": if (confirmTwice("post-delete:" + id)) api.run05("mail_delete", { mailId: id }); break;
      case "post-new": ui.post.compose = newLetter(""); renderPane(); renderSheet(); break;
      case "post-reply": {
        const msg = (data().s05?.mail?.messages || []).find(function (entry) { return entry.mailId === id; });
        ui.post.compose = Object.assign(newLetter(msg?.fromName || ""), { subject: msg?.subject ? ("Re: " + msg.subject).slice(0, 60) : "" });
        renderPane();
        renderSheet();
        break;
      }
      case "post-cancel": ui.post.compose = null; ui.sure = ""; renderPane(); renderSheet(); break;
      // Fase 8 herstel 3: spullen in de brief leggen (tik in de tas) of eruit halen (kruisje).
      case "post-attach": attachToPost(key); break;
      case "post-detach":
        if (ui.post.compose) {
          ui.post.compose.items = (ui.post.compose.items || []).filter(function (entry) { return entry.itemId !== id; });
          ui.sure = "";
          renderPane();
        }
        break;
      case "post-to": {
        const name = ui.menu?.name || "";
        closeMenu();
        ui.post.compose = newLetter(name);
        openPane("post", true);
        break;
      }
      case "post-send": {
        const c = ui.post.compose;
        if (!c) break;
        const money = currencies()[0] || null;
        const amount = Math.max(0, Math.round(num(c.money, 0)));
        const items = postItems(c).map(function (entry) { return { itemId: entry.itemId, quantity: entry.quantity }; });
        const hasStuff = items.length > 0 || amount > 0;
        // Met spullen of geld erbij: twee keer tikken (je geeft het echt weg).
        if (hasStuff && !confirmTwice("post-send")) break;
        Promise.resolve(api.run05("mail_send", { toName: c.to, subject: c.subject, text: c.text, items,
          currencyId: amount > 0 && money ? money.currencyId : null, amountMinor: amount > 0 ? amount : null }))
          .then(function (result) { if (result && result.ok) { ui.post.compose = null; renderPane(); renderSheet(); } });
        break;
      }
      case "craft": if (ui.craft) api.run05("craft", { stationId: ui.craft.stationId, recipeId: id }); break;
      case "claim": api.run05("crafting:claim", { jobId: id, stationId: ui.craft?.stationId || "" }); break;
      // Fase 9: een recept leren bij de werkplek, en een beroep vergeten (alleen met een grens).
      case "learn-recipe": if (ui.craft) api.run05("recipe_learn", { stationId: ui.craft.stationId, recipeId: id }); break;
      case "prof-forget": if (confirmTwice("prof:" + id)) api.run03("profession_forget", null, { professionId: id }); break;
      case "set":
        store[id] = id.startsWith("health") ? !healthSettingOn(id) : !store[id];
        if (id === "minimap") markMapOverride("minimap");
        save(); ui.effective = ""; render(); break;
      case "audio-reset":
        for (const [volumeKey] of AUDIO_VOLUMES) store[volumeKey] = null;
        syncAudioVolumes();
        save();
        ui.sig.sheet = "";
        renderSheet();
        break;
      case "size": store.size = id; save(); ui.effective = ""; render(); break;
      case "play": playCharacter(el.dataset.class, el.dataset.model || null); break;
      // U2b: character maken.
      case "makerOpen": if (ui.stage) ui.stagePick = el.dataset.class; openMaker(el.dataset.class); break;
      case "stagePick": if (ui.stagePick !== el.dataset.class) { ui.stagePick = el.dataset.class; renderSheet(); } break;
      case "makerClose": ui.maker = null; renderSheet(); break;
      case "makerSet": setMaker(key, el.dataset.val || ""); break;
      case "makerTurn": if (ui.maker) { ui.maker.turn = ((ui.maker.turn || 0) + 45 * (Number(el.dataset.dir) || 1) + 360) % 360; renderSheet(); } break;
      case "makerRandom": if (ui.maker) { ui.maker.look = Object.assign({}, randomLook(makerOptions()) || {}); renderSheet(); } break;
      case "makerSave": saveMaker(); break;
      case "logout": api.logout(); break;
      case "toStage": if (typeof api.toStage === "function") api.toStage(); break;
      // MMO (3-11): groep.
      case "mate": {
        if (data().s03?.healSpell) toggleHealTarget(id);
        else {
          const rect = el.getBoundingClientRect();
          const mate = partyMates().find(function (entry) { return entry.id === id; });
          openPlayerMenu({ id, name: mate?.name || "Speler", x: rect.right, y: rect.top + rect.height / 2 });
        }
        break;
      }
      case "party-menu": {
        const rect = el.getBoundingClientRect();
        openPlayerMenu({ id: "group", name: "Groep", x: rect.right, y: rect.bottom });
        break;
      }
      case "party-invite": closeMenu(); partyAct("invite", { targetPlayerId: id }); break;
      case "party-target": closeMenu(); toggleHealTarget(id); break;
      case "party-fold": store.partyFold = !store.partyFold; save(); closeMenu(); renderParty(); break;
      case "party-leave":
        if (ui.sure === "party-leave") { ui.sure = ""; window.clearTimeout(ui.sureTimer); closeMenu(); partyAct("leave", {}); }
        else {
          ui.sure = "party-leave";
          window.clearTimeout(ui.sureTimer);
          ui.sureTimer = window.setTimeout(function () { ui.sure = ""; if (ui.menu) renderMenu(); }, 3000);
          renderMenu();
        }
        break;
      case "party-rule": closeMenu(); partyAct("invite_rule", { rule: id }); break;
      case "party-kick":
        if (ui.sure === "kick:" + id) { ui.sure = ""; window.clearTimeout(ui.sureTimer); closeMenu(); partyAct("kick", { targetPlayerId: id }); }
        else {
          ui.sure = "kick:" + id;
          window.clearTimeout(ui.sureTimer);
          ui.sureTimer = window.setTimeout(function () { ui.sure = ""; if (ui.menu) renderMenu(); }, 3000);
          renderMenu();
        }
        break;
      case "loot-take": api.run03("loot_take", null, { entryKey: key }); break;
      case "loot-all": api.run03("loot_take_all", null, {}); break;
      case "loot-close": ui.lootHidden = true; ui.sig.loot = null; renderLoot(); break;
      case "loot-open": ui.lootHidden = false; ui.sig.loot = null; renderLoot(); break;
      case "invite-yes": partyAct("accept", { inviteId: id }); break;
      case "invite-no": partyAct("decline", { inviteId: id }); break;
      case "portal-go":
        closePortalAsk();
        if (ui.bigMap) { ui.bigMap = false; syncBigMap(); }
        if (id && typeof api.portalTravel === "function") api.portalTravel(id);
        break;
      case "portal-no": closePortalAsk(); break;
      case "portal-mate": closeMenu(); askMateTravel(id); break;
      case "portal-mate-go":
        closePortalAsk();
        if (ui.bigMap) { ui.bigMap = false; syncBigMap(); }
        if (id && typeof api.portalTravelMate === "function") api.portalTravelMate(id);
        break;
      case "menu-close": closeMenu(); break;
      // MMO stap 2 (3-11): chat.
      case "chat-open": if (chatShown()) closeChat(); else openChat({}); break;
      case "dock":
        if (id === "post" || id === "swap") openPane(id);
        else if (id === "talk") { ui.dockPick = "talk"; render(); }
        else if (chatShown()) closeChat();
        else openChat({});
        break;
      case "pane-close": closePane(); break;
      case "chat-close": closeChat(); break;
      case "chat-tab": chatTab(id); break;
      case "chat-send": submitChat(); break;
      case "chat-quick": { const text = chatRulesNow().quick[Number(id)]; if (text) submitChat(text); break; }
      case "chat-to": cycleChatMode(); break;
      case "chat-blocks": ui.chatBlocksOpen = !ui.chatBlocksOpen; renderChat(); break;
      case "chat-size": ui.chatBig = !ui.chatBig; ui.chatScrollDown = true; render(); placeChat(); break;
      case "chat-unblock": if (!api.chatBlock || !api.chatBlock(id, false)) toast("Geen verbinding met de server.", { tone: "error" }); break;
      // Werkbank Fase 10: dempen, melden en vrienden.
      case "chat-unmute": if (!api.chatMute || !api.chatMute(id, false)) toast("Geen verbinding met de server.", { tone: "error" }); break;
      case "chat-mute": {
        const muted = chatMuted().some(function (entry) { return entry.id === id; });
        closeMenu();
        if (!api.chatMute || !api.chatMute(id, !muted)) toast("Geen verbinding met de server.", { tone: "error" });
        break;
      }
      case "chat-report": ui.reportFor = id; renderMenu(); break;
      case "chat-report-cancel": ui.reportFor = null; renderMenu(); break;
      case "chat-report-send": {
        const cut = id.lastIndexOf("|");
        ui.reportFor = null;
        closeMenu();
        if (!api.chatReport || !api.chatReport(id.slice(0, cut), id.slice(cut + 1))) toast("Geen verbinding met de server.", { tone: "error" });
        break;
      }
      case "friend-add": closeMenu(); if (!api.friendAdd || !api.friendAdd({ playerId: id })) toast("Geen verbinding met de server.", { tone: "error" }); break;
      case "friend-add-name": addFriendByName(); break;
      case "friend-accept": closeMenu(); if (!api.friendAccept || !api.friendAccept(id)) toast("Geen verbinding met de server.", { tone: "error" }); break;
      case "friend-remove": {
        const friend = friendsList().find(function (entry) { return entry.id === id; });
        if (friend?.state === "friend" && ui.sure !== "unfriend:" + id) {
          ui.sure = "unfriend:" + id;
          window.clearTimeout(ui.sureTimer);
          ui.sureTimer = window.setTimeout(function () { ui.sure = ""; ui.sig.sheet = ""; renderSheet(); }, 3000);
          ui.sig.sheet = "";
          renderSheet();
          break;
        }
        ui.sure = "";
        if (!api.friendRemove || !api.friendRemove(id)) toast("Geen verbinding met de server.", { tone: "error" });
        break;
      }
      case "friend-whisper": {
        const friend = friendsList().find(function (entry) { return entry.id === id; });
        ui.chatWhisper = { id, name: friend?.name || "Speler" };
        ui.chatModeSel = "whisper";
        openChat({ tab: store.chatTab === "all" ? null : "whisper", focus: true });
        break;
      }
      case "chat-name": {
        const rect = el.getBoundingClientRect();
        openPlayerMenu({ id, name: el.dataset.name || "Speler", x: rect.right, y: rect.top });
        break;
      }
      case "chat-whisper": {
        const name = ui.menu?.name || "Speler";
        closeMenu();
        ui.chatWhisper = { id, name };
        ui.chatModeSel = "whisper";
        openChat({ tab: store.chatTab === "all" ? null : "whisper", focus: true });
        break;
      }
      case "chat-block": {
        if (chatBlocked().some(function (entry) { return entry.id === id; })) {
          closeMenu();
          if (!api.chatBlock || !api.chatBlock(id, false)) toast("Geen verbinding met de server.", { tone: "error" });
        } else if (ui.sure === "block:" + id) {
          ui.sure = "";
          window.clearTimeout(ui.sureTimer);
          closeMenu();
          if (!api.chatBlock || !api.chatBlock(id, true)) toast("Geen verbinding met de server.", { tone: "error" });
        } else {
          ui.sure = "block:" + id;
          window.clearTimeout(ui.sureTimer);
          ui.sureTimer = window.setTimeout(function () { ui.sure = ""; if (ui.menu) renderMenu(); }, 3000);
          renderMenu();
        }
        break;
      }
      default: break;
    }
  }

  // U2b (Kevin 2-12): character maken. De keuzes komen van Instellingen > ✂️ Character maken (de server stuurt ze mee
  // met de characters); het voorbeeld is een plaatje van het lichaam met de look (zonder uitrusting), te draaien met ◀ ▶.
  // M1 (Kevin 15-12): gezichten, kapsels en baarden van het gekozen lichaam (🧍 Lichamen); kleuren en lengte voor iedereen.
  function makerOptions() {
    const source = ui.chars?.lookSource || null;
    if (!source) return lookOptions(ui.chars?.look || null);
    return lookOptions(source, ui.maker?.model || source.defaultModelAssetId || null);
  }
  function makerEntry() {
    return ui.maker ? (ui.chars?.classes || []).find(function (entry) { return entry.classId === ui.maker.classId; }) || null : null;
  }
  function makerPreview() {
    if (!ui.maker || ui.stage || typeof api.lookPreview !== "function") return null;
    return api.lookPreview(ui.maker.model || null, normalizeLook(ui.maker.look, makerOptions()), ui.maker.turn || 0, ui.maker.classId, makerEntry()?.gearIds || [], true);
  }
  // Kiesscherm: het character in de wereld met de keuzes van nu (extra = de lengte tijdens het slepen) en wat hij aan heeft.
  function makerStageShow(extra) {
    const entry = makerEntry();
    if (!ui.maker || !entry || typeof api.stageShow !== "function") return;
    const look = normalizeLook(Object.assign({}, ui.maker.look, extra || {}), makerOptions()) || {};
    // Kevin 2-12: in het maakvenster gaat alle kleding uit (gezicht, kapsel en huid zichtbaar).
    api.stageShow({ classId: ui.maker.classId, model: ui.maker.model || null, look, gearIds: entry.gearIds || [], bare: true });
  }
  function openMaker(classId) {
    const entry = (ui.chars?.classes || []).find(function (candidate) { return candidate.classId === classId; });
    if (!entry) return;
    const models = Array.isArray(entry.models) ? entry.models : [];
    const character = entry.character || null;
    ui.maker = { classId, isNew: !character, model: character?.modelAssetId || models[0] || "", look: Object.assign({}, character?.look || {}), turn: 0 };
    renderSheet();
  }
  function setMaker(key, value) {
    if (!ui.maker) return;
    if (key === "model") ui.maker.model = value;
    else if (value) ui.maker.look[key] = value;
    else delete ui.maker.look[key];
    renderSheet();
  }
  function sheetMaker() {
    const m = ui.maker;
    const entry = makerEntry();
    if (!entry) { ui.maker = null; return null; }
    const opts = makerOptions();
    const look = normalizeLook(m.look, opts) || {};
    const body = h("div", { class: "gkBody gkMaker" });
    if (ui.stage) {
      // U2b-2: op het kiesscherm is de wereld het voorbeeld (slepen = om je character heen draaien).
      makerStageShow();
      body.append(h("p", { class: "gkMakerHint", text: "Sleep in het beeld om om je character heen te draaien; scroll of knijp om in te zoomen." }));
    } else {
      const url = makerPreview();
      body.append(h("div", { class: "gkMakerView" }, [
        h("button", { type: "button", class: "gkBtn gkMakerTurn", "data-act": "makerTurn", "data-dir": "-1", title: "Draaien" }, ["◀"]),
        url ? h("img", { src: url, alt: "" }) : h("div", { class: "gkMakerWait" }, [ico("hourglass"), h("span", { text: "Laden..." })]),
        h("button", { type: "button", class: "gkBtn gkMakerTurn", "data-act": "makerTurn", "data-dir": "1", title: "Draaien" }, ["▶"])
      ]));
    }
    if (!lookHasChoices(opts) && (entry.models || []).length < 2) {
      body.append(emptyNote("info", "Er is nog niets te kiezen. Vul in de editor Instellingen > ✂️ Character maken in (kapsels, kleuren, lengte) en doe een Build."));
    }
    const row = function (title, items) {
      return h("div", { class: "gkMakerRow" }, [h("h4", { text: title }), h("div", { class: "gkLooks" }, items)]);
    };
    const thumb = function (key, value, on, title) {
      const src = value ? api.assetUrl(value, true) : null;
      return h("button", { type: "button", class: "gkLook" + (on ? " gkOn" : ""), "data-act": "makerSet", "data-key": key, "data-val": value, title },
        [src ? h("img", { src, alt: "" }) : ico(value ? "person" : "cancel")]);
    };
    const swatch = function (key, color, on) {
      return h("button", { type: "button", class: "gkLook gkLookColor" + (on ? " gkOn" : ""), "data-act": "makerSet", "data-key": key, "data-val": color,
        title: color ? color : "Eigen kleur", style: color ? "background:" + color : null }, color ? [] : [ico("cancel")]);
    };
    const models = Array.isArray(entry.models) ? entry.models : [];
    // M1: met een kaart 🧍 Lichaam staat de naam eronder (Man, Vrouw).
    if (models.length > 1) body.append(row("Lichaam", models.map(function (assetId) {
      const name = bodyForModel(ui.chars?.lookSource || null, assetId)?.displayName || "";
      if (!name) return thumb("model", assetId, assetId === m.model, "Dit lichaam");
      const src = api.assetUrl(assetId, true);
      return h("button", { type: "button", class: "gkLook gkLookBody" + (assetId === m.model ? " gkOn" : ""), "data-act": "makerSet", "data-key": "model", "data-val": assetId, title: name },
        [src ? h("img", { src, alt: "" }) : ico("person"), h("span", { text: name })]);
    })));
    for (const part of LOOK_PARTS) {
      const list = opts[part.list] || [];
      if (!list.length) continue;
      body.append(row(part.name, [thumb(part.key, "", !look[part.key], part.key === "face" ? "Eigen gezicht" : "Geen")]
        .concat(list.map(function (assetId) { return thumb(part.key, assetId, look[part.key] === assetId, part.name); }))));
    }
    if (opts.skinColors.length) body.append(row("Huidkleur", [swatch("skin", "", !look.skin)].concat(opts.skinColors.map(function (color) { return swatch("skin", color, look.skin === color); }))));
    if (opts.hairColors.length && (opts.hair.length || opts.beards.length)) {
      body.append(row("Haarkleur", [swatch("hairColor", "", !look.hairColor)].concat(opts.hairColors.map(function (color) { return swatch("hairColor", color, look.hairColor === color); }))));
    }
    if (opts.heightMinPct !== opts.heightMaxPct) {
      const value = look.height || 100;
      body.append(row("Lengte", [h("input", { type: "range", class: "gkMakerRange", min: opts.heightMinPct, max: opts.heightMaxPct, step: 1, value, "data-look-height": "1" }),
        h("span", { class: "gkMakerVal", text: value + " %" })]));
    }
    const btns = [h("button", { type: "button", class: "gkBtn", "data-act": "makerClose" }, [ico("cancel", "plain"), "Terug"])];
    if (lookHasChoices(opts)) btns.push(h("button", { type: "button", class: "gkBtn", "data-act": "makerRandom", title: "Willekeurig" }, [ico("sparkles", "plain"), "Verras me"]));
    btns.push(h("button", { type: "button", class: "gkBtn gkGo", "data-act": "makerSave", disabled: ui.charsBusy || null },
      [ico("check-mark", "plain"), m.isNew ? "Maak en speel" : (ui.stage ? "Opslaan en spelen" : "Opslaan")]));
    body.append(h("div", { class: "gkBtns" }, btns));
    return [head("palette", (m.isNew ? "Nieuw character: " : "Uiterlijk: ") + entry.displayName), body];
  }
  function saveMaker() {
    if (!ui.maker) return;
    const look = normalizeLook(ui.maker.look, makerOptions()) || {};
    playCharacter(ui.maker.classId, ui.maker.model || null, look);
  }

  function playCharacter(classId, modelAssetId, look) {
    if (!classId || ui.charsBusy) return;
    ui.charsBusy = true;
    renderSheet();
    const payload = { classId };
    if (modelAssetId) payload.modelAssetId = modelAssetId;
    if (look) payload.look = look;
    api.postJson("/api/game/characters/play", payload).then(function () {
      api.onSwitched();
    }).catch(function (error) {
      ui.charsBusy = false;
      toast(error?.message || "Wisselen lukte niet.", { tone: "error" });
      renderSheet();
    });
  }

  // Mobiel: lang indrukken begint selecteren; daarna over vakjes vegen voegt ze veilig toe.
  // De knop onder de selectie voert daarna de actie uit die bij tas, winkel, markt, post of ruil hoort.
  function startBagTouchSelection(event, cell) {
    if (!cell || cell.disabled || event.pointerType === "mouse" || event.button > 0) return false;
    // Fase 8 herstel: in de winkel betekent slepen uit je tas "verkopen"; herstel 3: bij Post/Ruilen "erin leggen". Ook op een telefoon.
    if (cell.dataset.drag) return false;
    const start = { x: event.clientX, y: event.clientY };
    let active = false;
    let cancelled = false;
    const selectCell = function (target) {
      if (!target || target.disabled) return;
      const key = target.dataset.key || "";
      if (!key || ui.bagSelection.has(key)) return;
      const item = inventoryEntries().find(function (entry) { return entry.key === key; }) || null;
      if (!bagSelectionEligible(item)) return;
      ui.bagSelection.add(key);
      if (!ui.bagAnchor) ui.bagAnchor = key;
      ui.sure = "";
      renderSheet();
    };
    const timer = window.setTimeout(function () {
      if (cancelled) return;
      active = true;
      if (!ui.bagSelect) {
        ui.bagSelect = true;
        ui.bagSelection.clear();
        ui.bagAnchor = "";
        store.item = null;
      }
      root.classList.add("gkBagSweeping");
      selectCell(cell);
      if (typeof navigator.vibrate === "function") navigator.vibrate(18);
    }, 450);
    const move = function (moveEvent) {
      const distance = Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y);
      if (!active) {
        if (distance > 12) { cancelled = true; window.clearTimeout(timer); }
        return;
      }
      moveEvent.preventDefault();
      const hit = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
      const next = hit && typeof hit.closest === "function" ? hit.closest('[data-act="bag-pick"]') : null;
      if (next && root.contains(next)) selectCell(next);
    };
    const up = function () {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      root.classList.remove("gkBagSweeping");
      if (active) {
        ui.dragJustEnded = true;
        window.setTimeout(function () { ui.dragJustEnded = false; }, 0);
      }
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return true;
  }

  // Slepen in de winkel: een waar naar je tas = kopen, iets uit je tas naar de waren = verkopen.
  // Fase 8 herstel 3: met Post of Ruilen onderin = iets uit je tas naar de brief of de ruil.
  function dropZoneFor(drag) {
    const kind = String(drag || "").split(":")[0];
    if (kind === "buy") return "bag";
    if (kind === "sell") return "wares";
    if (kind === "give") return giveTarget();
    return "";
  }
  // Kevin 1-12 (mobiel): aanvalsknoppen werken meteen bij aanraken, ook terwijl je andere duim de joystick of het
  // lopen vasthoudt (een tik met een tweede vinger geeft op een telefoon vaak geen klik). De klik daarna telt niet nog eens.
  const PRESS_ACTS = {
    // U3b: blokken zolang de vinger op de knop ligt.
    block: function (el, event) {
      if (typeof api.setBlock !== "function") return;
      api.setBlock(true);
      const pointerId = event.pointerId;
      const release = function (up) {
        if (up.pointerId !== pointerId) return;
        window.removeEventListener("pointerup", release, true);
        window.removeEventListener("pointercancel", release, true);
        api.setBlock(false);
      };
      window.addEventListener("pointerup", release, true);
      window.addEventListener("pointercancel", release, true);
    },
    roll: function () { if (typeof api.roll === "function") api.roll(); },
    attack: function () { attack(); },
    skill: function (el) { useSlot(Number(el.dataset.id || 0)); },
    do: function () { interact(); }
  };
  function pressAction(event) {
    if (!event.pointerType || event.pointerType === "mouse") return false;
    const el = event.target && typeof event.target.closest === "function" ? event.target.closest(".gkActions [data-act]") : null;
    if (!el || !root.contains(el) || el.disabled || !PRESS_ACTS[el.dataset.act]) return false;
    event.preventDefault();
    ui.pressedAct = { el, at: performance.now() };
    PRESS_ACTS[el.dataset.act](el, event);
    return true;
  }
  function onPointerDown(event) {
    if (pressAction(event)) return;
    // MMO (3-11): naast het menu tikken = menu dicht; lang drukken op een teamlid = menu.
    if (event.target === menuShade) { event.preventDefault(); closeMenu(); return; }
    const mateEl = event.target && typeof event.target.closest === "function" ? event.target.closest("[data-mate]") : null;
    if (mateEl && root.contains(mateEl)) startMateHold(event, mateEl);
    const bagCell = event.target && typeof event.target.closest === "function" ? event.target.closest('[data-act="item"], [data-act="bag-pick"]') : null;
    if (bagCell && root.contains(bagCell) && startBagTouchSelection(event, bagCell)) return;
    const source = event.target && typeof event.target.closest === "function" ? event.target.closest("[data-drag]") : null;
    if (!source || !root.contains(source) || event.button > 0) return;
    const start = { x: event.clientX, y: event.clientY };
    let ghost = null;
    let over = null;
    // Op een telefoon eerst even vasthouden (dan trilt hij kort); meteen vegen blijft gewoon scrollen.
    const finger = Boolean(event.pointerType) && event.pointerType !== "mouse";
    let armed = !finger;
    const holdTimer = finger ? window.setTimeout(function () {
      armed = true;
      ui.touchDrag = true;
      if (typeof navigator.vibrate === "function") navigator.vibrate(12);
    }, 220) : 0;
    const move = function (moveEvent) {
      const far = Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) >= 10;
      if (!armed) { if (far) up(); return; }
      if (!ghost && !far) return;
      if (!ghost) {
        ghost = source.cloneNode(true);
        ghost.classList.add("gkDrag");
        document.body.append(ghost);
      }
      ghost.style.left = moveEvent.clientX + "px";
      ghost.style.top = moveEvent.clientY + "px";
      const hit = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
      const zone = hit && typeof hit.closest === "function" ? hit.closest("[data-drop]") : null;
      if (zone !== over) {
        if (over) over.classList.remove("gkDropOk");
        over = zone;
        const wanted = dropZoneFor(source.dataset.drag);
        if (over && wanted && over.dataset.drop === wanted) over.classList.add("gkDropOk");
        else over = null;
      }
    };
    const up = function () {
      window.clearTimeout(holdTimer);
      ui.touchDrag = false;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (ghost) {
        ghost.remove();
        ui.dragJustEnded = true;
        window.setTimeout(function () { ui.dragJustEnded = false; }, 0);
      }
      if (over) {
        over.classList.remove("gkDropOk");
        // "buy:<waar>" = kopen; "sell:<tasvak>" = verkopen (Fase 8 herstel: per item uit je tas, niet alleen wat de winkel zelf verkoopt).
        const parts = String(source.dataset.drag).split(":");
        const ref = parts.slice(1).join(":");
        if (parts[0] === "give" && ref) {
          if (over.dataset.drop === "post") attachToPost(ref);
          else if (over.dataset.drop === "swap") offerToSwap(ref);
        } else if (ui.trade && ref) {
          if (parts[0] === "buy") api.run05("vendor_buy", { vendorId: ui.trade.vendorId, offerId: ref, quantity: 1 });
          else { const itemId = itemPayload(ref).itemId; if (itemId) api.run05("vendor_sell", { vendorId: ui.trade.vendorId, itemId, quantity: 1 }); }
        }
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  function handleKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const code = event.code;
    if (code === "Escape") {
      if (ui.story && !data().dialogue) { closeStory(); return true; }
      if (ui.menu) { closeMenu(); return true; }
      if (chatShown()) { closeChat(); return true; }
      if (ui.bigMap) { ui.bigMap = false; syncBigMap(); return true; }
      if (store.item) { store.item = null; save(); renderSheetOrService(); return true; }
      if (paneView()) { closePane(); return true; }
      if (ui.trade || ui.craft || ui.market) { endService(); return true; }
      if (ui.serviceTalk) { endServiceTalk(); return true; }
      if (data().dialogue) { api.closeDialogue(); return true; }
      if (root.dataset.panel === "open") { setPanel("rail"); return true; }
      return false;
    }
    if (event.repeat) return false;
    // MMO stap 2 (3-11): Enter = chat (typen), / = chat met een opdracht (/g, /f naam, /r).
    if (code === "Enter" || code === "NumpadEnter") { openChat({ viaKey: true, focus: true }); return true; }
    if (code === "Slash" || code === "NumpadDivide") { openChat({ viaKey: true, focus: true, prefill: "/" }); return true; }
    if (code === "Digit1" || code === "Numpad1") { if (!has("hotbar_hud") || data().defeated) return false; attack(); return true; }
    if (code === "Digit2" || code === "Numpad2") { if (!has("hotbar_hud") || data().defeated) return false; useSlot(2); return true; }
    if (code === "Digit3" || code === "Numpad3") { if (!has("hotbar_hud") || data().defeated) return false; useSlot(3); return true; }
    if (code === "KeyE" || code === "KeyF") {
      if (data().defeated) return false;
      // Tijdens een gesprek is E ook "verder": voer de bovenste zichtbare keuze uit.
      // In een geopende winkel/werkplaats doen we dit niet, om onbedoeld kopen/maken te voorkomen.
      const firstTalkChoice = !ui.trade && !ui.craft && !talk.hidden
        ? talk.querySelector(".gkChoices .gkChoice:not(:disabled)")
        : null;
      if (firstTalkChoice) { firstTalkChoice.click(); return true; }
      if (!has("interaction_hud")) return false;
      interact();
      return true;
    }
    if (code === "KeyI") { openTab("bag"); return true; }
    if (code === "KeyM") { cycleMap(); return true; }
    if (ui.bigMap && (code === "Equal" || code === "NumpadAdd")) { zoomBigTo(bigSpan() / 1.5, null); return true; }
    if (ui.bigMap && (code === "Minus" || code === "NumpadSubtract")) { zoomBigTo(bigSpan() * 1.5, null); return true; }
    const tab = TABS.find(function (entry) { return entry.key === code && (!entry.module || has(entry.module)); });
    if (tab) { openTab(tab.id); return true; }
    return false;
  }

  root.addEventListener("click", onClick);
  root.addEventListener("input", function (event) {
    if (event.target.matches("[data-audio-volume]")) {
      const key = event.target.dataset.audioVolume;
      if (!AUDIO_VOLUMES.some(function (entry) { return entry[0] === key; })) return;
      store[key] = Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store[key] + "%";
      syncAudioVolumes();
      save();
      return;
    }
    if (event.target.matches("[data-lamp-limit]")) {
      store.lamps = Math.max(0, Math.min(32, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store.lamps ? String(store.lamps) : "Alle";
      if (typeof api.setLampLimit === "function") api.setLampLimit(store.lamps);
      save();
      return;
    }
    if (event.target.matches("[data-foot-ik]")) {
      store.feet = Math.max(0, Math.min(30, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store.feet ? store.feet + " m" : "Uit";
      if (typeof api.setFootIk === "function") api.setFootIk(store.feet);
      save();
      return;
    }
    if (event.target.matches("[data-tree-range]")) {
      store.objects = Math.max(0, Math.min(500, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store.objects ? store.objects + " m" : "Editor";
      if (typeof api.setTreeRange === "function") api.setTreeRange(store.objects);
      save();
      return;
    }
    if (event.target.matches("[data-download-range]")) {
      store.download = Math.max(0, Math.min(500, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store.download ? store.download + " m" : "Editor";
      if (typeof api.setDownloadRange === "function") api.setDownloadRange(store.download);
      save();
      return;
    }
    if (event.target.matches("[data-view-range]")) {
      store.view = Math.max(0, Math.min(500, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store.view ? store.view + " m" : "Editor";
      if (typeof api.setViewRange === "function") api.setViewRange(store.view);
      save();
      return;
    }
    if (event.target.matches("[data-full-players]")) {
      store.fullPlayers = Math.max(0, Math.min(30, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store.fullPlayers ? String(store.fullPlayers) : "Editor";
      if (typeof api.setFullPlayers === "function") api.setFullPlayers(store.fullPlayers);
      save();
      return;
    }
    if (event.target.matches("[data-tag-scale]")) {
      store.tagScale = Math.max(25, Math.min(200, Math.round(Number(event.target.value) || 100)));
      event.target.nextElementSibling.textContent = store.tagScale + "%";
      save();
      return;
    }
    if (event.target.matches("[data-shadow-range]")) {
      store.shadow = Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store.shadow ? store.shadow + " m" : "Uit";
      if (typeof api.setShadowRange === "function") api.setShadowRange(store.shadow);
      save();
      return;
    }
    if (event.target.matches("[data-gear-range]")) {
      store.gearRange = Math.max(0, Math.min(200, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = store.gearRange ? store.gearRange + " m" : "Altijd";
      if (typeof api.setGearRange === "function") api.setGearRange(store.gearRange);
      save();
      return;
    }
    if (event.target.matches("[data-real-lamps]")) {
      store.realLamps = Math.max(0, Math.min(4, Math.round(Number(event.target.value) || 0)));
      event.target.nextElementSibling.textContent = String(store.realLamps);
      if (typeof api.setRealLamps === "function") api.setRealLamps(store.realLamps);
      save();
      return;
    }
    if (event.target.matches("[data-interface-scale]")) {
      store.panelScale = Number(event.target.value) / 100;
      applyInterfaceScale();
      applyPanelSize();
      padGrids();
      pinScaleControl();
      save();
      return;
    }
    const split = event.target && typeof event.target.closest === "function" ? event.target.closest("[data-stack-split]") : null;
    if (split && root.contains(split)) {
      const total = Math.max(0, Math.round(num(split.dataset.total, 0)));
      const value = Math.max(1, Math.min(total - 1, Math.round(num(split.value, 1))));
      const label = split.closest("label")?.querySelector("[data-stack-split-label]");
      if (label) label.textContent = value + " / " + (total - value);
      return;
    }
    const input = event.target && typeof event.target.closest === "function" ? event.target.closest("[data-craft-search]") : null;
    if (!input || !root.contains(input)) return;
    ui.craftSearch = String(input.value || "");
    const query = ui.craftSearch.trim().toLocaleLowerCase();
    let visible = 0;
    for (const row of root.querySelectorAll("[data-craft-row]")) {
      row.hidden = Boolean(query && !String(row.dataset.search || "").includes(query));
      if (!row.hidden) visible += 1;
    }
    const empty = root.querySelector("[data-craft-empty]");
    if (empty) empty.hidden = visible > 0;
  });
  // Fase 8 herstel: invulvelden van de markt en de post. Typen tekent niets opnieuw; alleen de bevestigingszin
  // (wat je geeft en krijgt) loopt meteen mee. Een andere keuze in een lijst tekent het formulier wel opnieuw.
  function onFieldInput(event) {
    const el = event.target;
    if (!el || !root.contains(el) || !el.dataset) return;
    // U2b: lengte in het maakvenster. Tijdens slepen het getal en (kiesscherm) meteen het character; bij loslaten bewaren
    // (eerder opnieuw tekenen laat de schuif springen).
    if (el.dataset.lookHeight && ui.maker) {
      const value = Math.round(num(el.value, 100));
      if (el.nextElementSibling) el.nextElementSibling.textContent = value + " %";
      if (event.type === "change") ui.maker.look.height = value;
      else if (ui.stage) makerStageShow({ height: value });
      return;
    }
    if (el.dataset.marketField && ui.market) {
      ui.market[el.dataset.marketField] = num(el.value, 0);
      const line = root.querySelector("[data-mkt-confirm]");
      const m = marketData();
      const pickNow = (m?.sellableItems || []).find(function (entry) { return entry.itemId === ui.market.itemId; });
      if (line && pickNow) line.textContent = marketSellText(pickNow, ui.market.qty, ui.market.price, num(m.taxPct), m);
      return;
    }
    // Fase 8 herstel 3: hoeveel van een item in de brief gaat.
    if (el.dataset.postItemQty && ui.post.compose) {
      const entry = (ui.post.compose.items || []).find(function (row) { return row.itemId === el.dataset.postItemQty; });
      if (entry) entry.quantity = Math.max(1, Math.round(num(el.value, 1)));
      const line = root.querySelector("[data-post-confirm]");
      if (line) line.textContent = postConfirmText(ui.post.compose);
      return;
    }
    if (el.dataset.postField && ui.post.compose) {
      const field = el.dataset.postField;
      ui.post.compose[field] = field === "money" ? num(el.value, 0) : String(el.value || "");
      const line = root.querySelector("[data-post-confirm]");
      if (line) line.textContent = postConfirmText(ui.post.compose);
    }
  }
  root.addEventListener("input", onFieldInput);
  root.addEventListener("change", onFieldInput);
  // Schuifje Knoppen losgelaten: laat meteen horen hoe hard het nu is.
  root.addEventListener("change", function (event) {
    if (event.target.dataset?.audioVolume === "uiVolumePct") uiSound("click");
  });
  root.addEventListener("pointerdown", onPointerDown);
  for (const area of [sheet, talk]) area.addEventListener("touchmove", function (event) { if (ui.touchDrag && event.cancelable) event.preventDefault(); }, { passive: false });
  // MMO (3-11): rechtsklik op een teamlid = spelermenu; nooit het browsermenu over het spelermenu heen.
  root.addEventListener("contextmenu", function (event) {
    const target = event.target && typeof event.target.closest === "function" ? event.target : null;
    if (!target) return;
    const mateEl = target.closest("[data-mate]");
    if (mateEl && root.contains(mateEl)) {
      event.preventDefault();
      if (ui.menu?.id === mateEl.dataset.mate) return;
      cancelMateHold();
      ui.holdFired = true;
      window.setTimeout(function () { ui.holdFired = false; }, 700);
      const mate = partyMates().find(function (entry) { return entry.id === mateEl.dataset.mate; });
      openPlayerMenu({ id: mateEl.dataset.mate, name: mate?.name || "Speler", x: event.clientX, y: event.clientY });
      return;
    }
    if (target.closest(".gkMenu, .gkMenuShade, .gkInvite")) event.preventDefault();
  });
  window.addEventListener("resize", function () { ui.effective = ""; applyLayout(); render(); padGrids(); });
  render();
  if (ui.bigMap) syncBigMap();

  return {
    render,
    prepareFrame,
    frame,
    handleKey,
    toast,
    skillFailed,
    autoSwung,
    questBanner,
    areaTitle,
    readLore,
    questDone,
    levelUp,
    npcSay,
    // Kevin 16-11: praat de speler nu met een NPC (op weg erheen, gesprek, winkel, werkplek of markt open)?
    talking() { return Boolean(ui.pendingTalk || ui.serviceTalk || ui.trade || ui.craft || ui.market || data().dialogue); },
    setMapPresentation,
    // Kevin 8-11: klik op een portal in de wereld = de grote kaart open, om te kiezen waarheen.
    openPortalMap(portalId) {
      if (!ui.bigMap) { ui.bigMap = true; ui.mapAt = 0; syncBigMap(); }
      const here = portalList().find(function (portal) { return portal.id === portalId; }) || null;
      toast(here && !here.unlocked ? (here.displayName || "Deze portal") + " is nog niet vrijgespeeld. Loop er eerst naartoe."
        : "Tik op een portal op de kaart om te reizen.", { icon: "magic-portal", ms: 3000 });
    },
    openCharacters() { openTab("chars"); },
    // U2b-2: kiesscherm in de wereld. Aan = alleen het Characters-paneel (geen balken, kaart of knoppen); uit = gewoon spelen.
    setStage(on) {
      ui.stage = on === true;
      root.dataset.stage = ui.stage ? "1" : "";
      ui.maker = null;
      if (ui.stage) openTab("chars");
      else { ui.charsBusy = false; setPanel("closed"); }
      render();
      uiSoundNext = "";
    },
    // Fase 8 herstel 2: game.js stuurt dit bij elke spelactie mee (de server onthoudt het).
    autoLoot() { return autoLootOn(); },
    // kind: "connected" | "connecting" | "reconnecting" | "disconnected" (uit game.js).
    // detail = extra uitleg in de tooltip; de compacte meetwaarden krijgen ieder hun eigen gezondheidskleur.
    setConnection(kind, detail = "", pingMs = null, health = null) {
      const next = kind === "connected" ? "connected" : kind === "disconnected" ? "disconnected" : "standby";
      const label = "Server: " + CONN_LABEL[next] + (detail ? " (" + detail + ")" : "");
      const value = function (raw) { return raw === null || raw === undefined || raw === "" ? NaN : Number(raw); };
      const oneDecimal = function (number) { return Math.round(number * 10) / 10; };
      const setMetric = function (element, metricValue, tone, title) {
        const valueElement = element.querySelector(".gkConnValue");
        if (valueElement) valueElement.textContent = metricValue;
        element.className = "gkConnMetric gkHealth--" + tone;
        element.title = title;
      };
      const current = health && typeof health === "object" ? health : {};
      const ping = value(pingMs);
      const tps = value(current.tps);
      const targetTps = value(current.targetTps);
      const mspt = value(current.mspt);
      const tickBudgetMs = value(current.tickBudgetMs);
      const cpu = value(current.cpuPercent);
      const gpu = value(current.gpuPercent);
      const gpuMs = value(current.gpuMs);
      const loss = value(current.packetLossPercent);
      // Zonder bolletje toont de ping ook de verbinding: rood = geen antwoord, oranje = bezig of traag.
      setMetric(connPing, Number.isFinite(ping) ? Math.round(ping) + "ms" : "—",
        next === "disconnected" ? "bad" : next !== "connected" ? "warn" : !Number.isFinite(ping) ? "unknown" : ping < 100 ? "good" : ping < 200 ? "warn" : "bad",
        label + ". Ping: tijd heen en terug naar de server");
      const tpsRatio = Number.isFinite(tps) && Number.isFinite(targetTps) && targetTps > 0 ? tps / targetTps : NaN;
      setMetric(connTps, Number.isFinite(tps) ? String(oneDecimal(tps)) : "—",
        !Number.isFinite(tpsRatio) ? "unknown" : current.tickStatus === "DEGRADED" || tpsRatio < 0.75 ? "bad" : tpsRatio < 0.95 ? "warn" : "good",
        "TPS: werkelijke server-ticks per seconde" + (Number.isFinite(targetTps) ? " (doel " + oneDecimal(targetTps) + ")" : ""));
      setMetric(connMspt, Number.isFinite(mspt) ? String(oneDecimal(mspt)) : "—",
        !Number.isFinite(mspt) || !Number.isFinite(tickBudgetMs) ? "unknown" : mspt <= tickBudgetMs ? "good" : mspt <= tickBudgetMs * 1.6 ? "warn" : "bad",
        "MSPT: gemiddelde rekentijd per server-tick" + (Number.isFinite(tickBudgetMs) ? " (ruimte " + oneDecimal(tickBudgetMs) + " ms)" : ""));
      setMetric(connCpu, Number.isFinite(cpu) ? Math.round(cpu) + "%" : "—",
        !Number.isFinite(cpu) ? "unknown" : cpu < 70 ? "good" : cpu < 90 ? "warn" : "bad", "CPU van het game-serverproces");
      // Kevin 2-12: op een telefoon is de GPU niet te meten (grijs). Kevin 21-12: CPU mob staat nu altijd los ernaast,
      // ook op laptop en pc; telt ook lange beelden buiten het tekenen mee (serverberichten, timers).
      const mobCpu = value(current.deviceCpuPercent);
      const mobCpuMs = value(current.deviceCpuMs);
      gpuMeasurable = Number.isFinite(gpu);
      mobMeasurable = Number.isFinite(mobCpu);
      if (mobMeasurable) {
        const top = Array.isArray(current.deviceCpuTop) ? current.deviceCpuTop : [];
        setMetric(connMob, Math.round(mobCpu) + "%", mobCpu < 70 ? "good" : mobCpu < 90 ? "warn" : "bad",
          "CPU mob: hoe druk de processor van dit apparaat met de game is" + (Number.isFinite(mobCpuMs) ? " (" + oneDecimal(mobCpuMs) + " ms per beeld)" : "") + "."
            + (current.deviceCpuSplit ? "\nPer beeld: " + current.deviceCpuSplit : "")
            + (top.length ? "\nMeeste tijd: " + top.join(", ") : ""));
      }
      setMetric(connGpu, Number.isFinite(gpu) ? Math.round(gpu) + "%" : "—",
        !Number.isFinite(gpu) ? "unknown" : gpu < 70 ? "good" : gpu < 90 ? "warn" : "bad",
        Number.isFinite(gpu) ? "GPU: deel van de beeldtijd dat de grafische kaart bezig is" + (Number.isFinite(gpuMs) ? " (" + oneDecimal(gpuMs) + " ms per beeld)" : "")
          : "GPU: deze browser kan de grafische kaart niet meten");
      setMetric(connLoss, Number.isFinite(loss) ? oneDecimal(loss) + "%" : "—",
        !Number.isFinite(loss) ? "unknown" : loss < 1 ? "good" : loss < 5 ? "warn" : "bad", "Recente ping-metingen zonder antwoord");
      connKind = next;
      connTitle = label;
      connStatus.title = label;
      syncConnectionMetricVisibility();
      const visibleMetrics = Object.values(connMetrics).filter(function (element) { return !element.hidden; }).map(function (element) {
        return element.dataset.label + " " + (element.querySelector(".gkConnValue")?.textContent || "—");
      });
      connStatus.setAttribute("aria-label", label + (visibleMetrics.length ? ", " + visibleMetrics.join(", ") : ""));
    },
    // Een klap van een vijand (direct uit het netwerkbericht, vóór de nieuwe levens binnen zijn).
    playerHit(amount) {
      if (num(amount) > 0) hitFeedback(num(amount));
    },
    combat() { ui.combatAt = performance.now(); },
    // Healing (2-11): klein zwevend getal boven een vijand ("actor:..."), een speler ("player:...") of jezelf ("self").
    worldFloat,
    // Een tik op een NPC in de wereld: zelfde als de doe-knop (gesprek + winkel/werkplaats).
    talkTo,
    // MMO (3-11): lang drukken of rechtsklik op een andere speler in de wereld ({ id, name, x, y }).
    playerMenu: openPlayerMenu,
    // MMO stap 2 (3-11): chatbericht van de server, en meldingen (fout of info) voor het tabje Systeem.
    chatMessage,
    chatNotice,
    // Nieuw ontdekte stukken kaart (netwerkbericht fog:discovery).
    fogDiscovered(payload) {
      const keys = payload?.newlyDiscoveredCellKeys || [];
      const indoor = payload?.indoor === true || /:indoor$/.test(String(payload?.mapLayer || ""));
      if (indoor ? minimap.addIndoorFogCells(keys) : minimap.addFogCells(keys)) { ui.mapAt = 0; ui.bigAt = 0; }
    },
    element: root
  };
}
