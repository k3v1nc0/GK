// Ombouw stap 2 (gedeeld door server en editor): één Area tool. Elk vlak of elke lijn is één document "area" met een veld soort.
// Per soort leest de game hem met hetzelfde tekenwerk als de oude node (zelfde read-model), zodat een
// verhuisd pad, bos of blokkade er precies hetzelfde uitziet. De instellingen per soort staan in "settings";
// hun regels (type, min, max, keuzes) komen uit de oude nodedefinitie, de naam/icoon/hulp staat hier.
import { NODE_TYPES } from "./node-types.js?v=20261106-perf1";
import { WALL_DEFAULTS, WALL_EDGE_KEYS, wallNetLinks } from "./walls.js?v=20261123-muur14";

// Zelfde vorm als help() in src/shared/authoring/kinds/ui.js (dit bestand draait ook in de browser).
const help = (waarvoor, goed, probleem) => Object.freeze({ waarvoor, goed, probleem });

export const AREA_SOORT_ORDER = Object.freeze(["begroeiing", "pad", "blokkade", "muur", "loopvlak", "deelgebied", "questgebied"]);

// Kevin 23-11: de instellingen van een 🧱 Muur (geen oude node; hun regels staan hier).
const wallNumber = (key, label, icon, min, max, def, step, range, more, waarvoor, goed, probleem) => ({ key, spec: { type: "number", label, icon, default: def,
  min, max, step, range, more, help: help(waarvoor, goed, probleem) } });
const DECO_SIDES = [{ value: "both", label: "Beide kanten", icon: "↔️" }, { value: "inside", label: "Alleen binnen", icon: "🏠" },
  { value: "outside", label: "Alleen buiten", icon: "🌳" }];
const decoFields = (slot) => [
  { key: slot === 1 ? "wallDoorTextureAssetId" : "deco" + slot + "TextureAssetId", spec: { type: "asset", label: "Deco " + slot + ": plaatje" + (slot === 1 ? " (deur)" : ""),
    icon: slot === 1 ? "🚪" : "🖼️", default: null, more: true, assetTypes: ["texture", "image"],
    help: help("Het plaatje op een Deco " + slot + "-lijn: een deur, schilderij, gordijn of bord. Doorzichtige stukken laten de muur zien. Door een deur ga je met een doorgang of portal.",
      "Sleep een PNG uit de Bibliotheek op dit vak. Zo breed als de lijn, de hoogte volgt het plaatje.",
      "Te breed of te smal → maak de Deco-lijn korter of langer (F, G G). Komt hij boven de muur uit → hij wordt vanzelf smaller.") } },
  wallNumber("deco" + slot + "Bottom", "Deco " + slot + ": onderkant (m)", "⬆️", 0, 50, slot === 1 ? 0 : 1, 0.05, [0, 4], true,
    "Hoe hoog boven de grond het plaatje begint.", slot === 1 ? "0 voor een deur." : "1 tot 1.5 m voor een schilderij, 0 voor een gordijn tot de grond.",
    "Hangt te laag of te hoog → schuif."),
  { key: "deco" + slot + "Side", spec: { type: "select", label: "Deco " + slot + ": kant", icon: "🔀", default: slot === 1 ? "both" : "inside", more: true,
    options: DECO_SIDES, help: help("Aan welke kant van de muur het plaatje zit. Binnen = de kant van het midden van de muur (de kamer in).",
      "Deur: beide kanten. Schilderij of gordijn: alleen binnen.", "Zit aan de verkeerde kant → kies de andere.") } }
];
const WALL_FIELDS = [
  wallNumber("wallHeight", "Hoogte (m)", "↕️", 0.2, 50, WALL_DEFAULTS.height, 0.1, [1, 10], false,
    "Hoe hoog de muur is.", "2.5 tot 3 m voor een huis, 5 tot 10 m voor een zaal of kasteel.", "Muur staat in de weg van de camera → lager, of de camera steiler (kaart Deelgebied)."),
  wallNumber("wallThickness", "Dikte (m)", "↔️", 0.05, 5, WALL_DEFAULTS.thickness, 0.05, [0.1, 1.5], false,
    "Hoe dik de muur is.", "0.2 tot 0.4 m voor een huis, 1 m voor een kasteelmuur.", "Je loopt in een deur vast → dunner, of maak de deur breder."),
  { key: "wallTextureAssetId", spec: { type: "asset", label: "Textuur", icon: "🖼️", default: null, more: false, assetTypes: ["texture", "image"],
    help: help("Het plaatje op de muur (steen, hout, pleister).", "Sleep een textuur uit de Bibliotheek op dit vak. Leeg = een effen kleur.", "Muur is egaal → sleep een textuur hierop.") } },
  { key: "wallColor", spec: { type: "color", label: "Kleur", icon: "🎨", default: "#ffffff", more: false,
    help: help("De kleur van de muur. Met een textuur kleurt dit de textuur.", "Wit = de textuur zoals hij is. Zonder textuur een lichte kleur.", "Textuur te donker of te fel → kies een lichtere of donkerdere kleur.") } },
  // Kevin 23-11 (2): overal herhalen (tegels, Textuurmaat) of één keer over de hele hoogte en alleen links-rechts herhalen.
  { key: "wallTextureFit", spec: { type: "select", label: "Textuur passen", icon: "🔁", default: "tile", more: false,
    options: [{ value: "tile", label: "Overal herhalen", icon: "🔁" }, { value: "height", label: "Hele hoogte, links-rechts herhalen", icon: "↕️" }],
    help: help("Hoe het plaatje op de muur komt.", "Overal herhalen: bakstenen of tegels (grootte = Textuurmaat). Hele hoogte: een plaatje van een hele muur (met banieren, ramen) past één keer van vloer tot bovenkant en herhaalt alleen naar links en rechts, zonder uitrekken.", "Plaatje te vaak boven elkaar → kies Hele hoogte.") } },
  // Kevin 23-11 (3): de bovenkant van de muur apart (bij Hele hoogte geen reepje van de zijkant). Leeg + Hele hoogte = donker.
  { key: "wallTopTextureAssetId", spec: { type: "asset", label: "Bovenkant-textuur", icon: "⬛", default: null, more: false, assetTypes: ["texture", "image"],
    help: help("Het plaatje op de bovenkant van de muur (en onder de deur- en raambogen).", "Past één keer over de dikte en herhaalt langs de muur. Leeg: bij Hele hoogte donker, anders dezelfde textuur als de muur.", "Bovenkant ziet er raar uit → sleep een stenen textuur hierop, of laat leeg voor donker.") } },
  wallNumber("wallTextureMeters", "Textuurmaat (m)", "📐", 0.1, 50, WALL_DEFAULTS.textureMeters, 0.1, [0.25, 10], true,
    "Hoeveel meter muur één keer de textuur is (bij Overal herhalen).", "1 tot 3 m. Bakstenen: 1 m, grote stenen: 3 m.", "Stenen te groot → kleiner getal. Te klein en druk → groter."),
  wallNumber("doorHeight", "Deurhoogte (m)", "🚪", 0.5, 50, WALL_DEFAULTS.doorHeight, 0.1, [1.5, 5], true,
    "Hoe hoog een Deur-rand open is; daarboven loopt de muur door.", "2.2 tot 2.6 m.", "Je ziet geen muur boven de deur → lager dan de muurhoogte."),
  wallNumber("windowSill", "Raam vanaf (m)", "🪟", 0, 50, WALL_DEFAULTS.windowSill, 0.1, [0, 3], true,
    "Hoe hoog boven de grond een Raam-rand begint.", "0.8 tot 1.2 m.", "Raam te laag → hoger."),
  wallNumber("windowTop", "Raam tot (m)", "🪟", 0, 50, WALL_DEFAULTS.windowTop, 0.1, [1, 5], true,
    "Tot hoe hoog het raam op een Raam-lijn komt.", "2 tot 2.4 m, lager dan de muurhoogte.", "Raam loopt tot het plafond → lager."),
  // Kevin 23-11 (2): een Raam-lijn is dicht met aan de binnenkant een raam dat licht geeft (geen gat naar het zwart buiten).
  // Kevin 23-11 (7/8): Deco op de muur: een lijn Deco 1, 2 of 3 is dicht met een plaatje erop (deur, schilderij, gordijn).
  // Per soort een plaatje, de hoogte van de onderkant en aan welke kant. Deco 1 = de deur (op de grond, beide kanten).
  ...[1, 2, 3].flatMap((slot) => decoFields(slot)),
  { key: "windowTextureAssetId", spec: { type: "asset", label: "Raam-textuur", icon: "🖼️", default: null, more: true, assetTypes: ["texture", "image"],
    help: help("Het plaatje van het raam (glas, sponning, tralies). Het gloeit, alsof er daglicht door valt.", "Sleep een raam-textuur uit de Bibliotheek op dit vak. Leeg = een licht vlak.", "Raam te fel of te donker → schuif Raamlicht.") } },
  wallNumber("windowLight", "Raamlicht", "☀️", 0, 3, WALL_DEFAULTS.windowLight, 0.1, [0, 2], true,
    "Hoe fel het raam en de zonnevlek op de vloer zijn (overdag; 's nachts vanzelf zwakker en blauwer).", "0.8 tot 1.2. 0 = geen licht.", "Vloer te fel → lager. Zie je de vlek niet → hoger."),
  // Kevin 23-11 (4): de lichtbundels (god rays) tussen raam en vloer apart sterker of zwakker, 0 = uit.
  wallNumber("windowRays", "Lichtbundels", "🌅", 0, 3, WALL_DEFAULTS.windowRays, 0.1, [0, 2], true,
    "Hoe goed je de lichtbundels van het raam naar de vloer ziet (in de vorm van het raam).", "1 = zacht. 0 = geen bundels.", "Bundels te fel → lager. Zie je ze niet → hoger.")
];
const EDGE_LIST_KEYS = new Set(["closedEdges"].concat(Object.values(WALL_EDGE_KEYS)));

// geometry: velden van de oude node die de Area tool uit de punten afleidt (staan niet in settings).
// main: de velden die in beeld staan (rest onder ⚙️ meer).
export const AREA_SOORTEN = Object.freeze({
  begroeiing: {
    label: "Begroeiing", icon: "🌳", nodeType: "bounded_area_scatter", closed: true, minPoints: 3,
    geometry: ["scatterId", "label", "areaCenterX", "areaCenterZ", "areaWidth", "areaDepth", "areaRotationY", "sourceNodeIds", "points"],
    main: ["sourceAssetIds", "count", "scaleMin", "scaleMax", "itemsBlockPlayer", "groundCoverEnabled"]
  },
  // 🛣️ Weg (8-11, was "Pad / oppervlak"): geen textuur of kleur meer, alleen een lijn van het wegennet.
  // Wegen die elkaar raken of kruisen vormen samen één netwerk (road-network.js); klikken om te lopen gaat erover.
  // In de game onzichtbaar, in de editor een oranje lijn. Oude textuur-instellingen worden genegeerd.
  pad: { label: "Weg", icon: "🛣️", nodeType: "surface_layer", closed: false, minPoints: 2, road: true, geometry: [], main: [] },
  blokkade: {
    label: "Blokkade", icon: "🚧", nodeType: "blocker_area", closed: true, minPoints: 3,
    geometry: ["blockerId", "label", "shapeType", "x", "z", "width", "depth", "radius", "points"],
    main: ["reason"]
  },
  // Kevin 23-11: 🧱 Muur. Teken de kamer met punten rondom; langs elke rand staat een muur. Met Randen kies je per
  // rand Muur, Deur, Raam of Open (walls.js). De game bouwt simpele blokken met botsing; Blender alleen voor decor.
  // Kevin 23-11 (2): een net zoals de Weg (punten en lijnen, T-splitsing, kruising); een oude muur zonder lijnen is een ring.
  muur: { label: "Muur", icon: "🧱", nodeType: "area_definition", closed: false, minPoints: 2, wall: true, network: true, geometry: [],
    main: ["wallHeight", "wallThickness", "wallTextureAssetId", "wallColor"] },
  loopvlak: {
    label: "Loopvlak", icon: "🌉", nodeType: "walkable_surface", closed: true, minPoints: 3, height: true,
    geometry: ["surfaceId", "label", "x", "y", "z", "width", "depth", "rotationY", "points"],
    main: ["priority"], stepSurface: true
  },
  // Een deelgebied (F4) gebruikt zijn eigen velden (gebied, muziek, veilig, voorrang); geen settings.
  deelgebied: { label: "Deelgebied", icon: "🔷", nodeType: "area_definition", closed: true, minPoints: 3, geometry: [], main: [] },
  // Quest Builder stap 3: een gebied voor quests (ga naar, verlaat, alleen hier tellen, zoekgebied op de kaart).
  // Alleen de quest-motor leest het; het doet niets met muziek, veilig of botsen.
  questgebied: { label: "Questgebied", icon: "🎯", nodeType: "area_definition", closed: true, minPoints: 3, geometry: [], main: [] }
});

// Een cirkel (24 punten) of rechthoek rond (cx, cz) in mm, voor de knoppen ⭕ en ⬛ bij een Questgebied.
export function areaCirclePointsMm(cxMm, czMm, radiusMm, count = 24) {
  const r = Math.max(1000, Math.round(radiusMm));
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2;
    return [Math.round(cxMm + Math.cos(angle) * r), Math.round(czMm + Math.sin(angle) * r)];
  });
}
export function areaRectPointsMm(cxMm, czMm, halfMm) {
  const h = Math.max(1000, Math.round(halfMm));
  return [[cxMm - h, czMm - h], [cxMm + h, czMm - h], [cxMm + h, czMm + h], [cxMm - h, czMm + h]].map((point) => point.map(Math.round));
}
// Midden en "straal" (verste punt) van een vlak in mm.
export function areaCenterMm(pointsMm) {
  const list = Array.isArray(pointsMm) ? pointsMm : [];
  if (!list.length) return { x: 0, z: 0, radius: 10000 };
  const x = list.reduce((sum, point) => sum + point[0], 0) / list.length;
  const z = list.reduce((sum, point) => sum + point[1], 0) / list.length;
  const radius = Math.max(...list.map((point) => Math.hypot(point[0] - x, point[1] - z)));
  return { x: Math.round(x), z: Math.round(z), radius: Math.round(radius) };
}

// Naam, icoon en Ⓘ-hulp per instelling: [icoon, naam, waarvoor, goede waarden, probleem → oplossing].
const T = {
  sourceAssetIds: ["🌳", "Wat groeit hier", "De modellen die in dit vlak worden verspreid (bomen, stenen, gras).", "Sleep 1 tot 4 modellen uit de Bibliotheek op dit vak.", "Niets te zien → sleep minstens één model hierop."],
  count: ["🔢", "Hoeveel", "Hoeveel objecten er in het vlak komen.", "10 tot 200. Meer kost snelheid op een oude laptop.", "Spel hapert → zet minder objecten."],
  scaleMin: ["📏", "Kleinste maat", "De kleinste maat van een object (1 = normaal).", "0.8 tot 1.", "Alles even groot → zet kleinste en grootste maat verschillend."],
  scaleMax: ["📏", "Grootste maat", "De grootste maat van een object (1 = normaal).", "1 tot 1.5.", "Te grote bomen → zet dit lager."],
  itemsBlockPlayer: ["🪨", "Objecten blokkeren", "Spelers lopen niet door de objecten heen.", "Aan voor bomen en rotsen, uit voor gras.", "Speler loopt door bomen → zet dit aan."],
  groundCoverEnabled: ["🟩", "Grondkleur tonen", "Kleurt de grond binnen het vlak.", "Aan voor een bos met donkere grond.", "Lelijke rand → zet de randvervaging hoger."],
  enabled: ["✅", "Aan", "Of dit vlak in de wereld staat.", "Aan. Zet uit om tijdelijk te verbergen.", "Vlak weg → zet dit aan."],
  randomObjectSelection: ["🎲", "Willekeurig model", "Kiest per plek een willekeurig model uit de lijst.", "Aan bij meerdere modellen.", "Steeds hetzelfde model → zet dit aan."],
  boundaryBlocksPlayer: ["🚧", "Rand blokkeert", "Het hele vlak is een muur, ook tussen de objecten.", "Aan voor een dicht bos waar niemand in mag.", "Speler kan er niet in → zet dit uit."],
  collisionRadius: ["⭕", "Botsmaat per object", "Hoe dik elk object is voor botsen (meter).", "0.3 tot 1.", "Speler blijft haken → kleiner."],
  groundColor: ["🎨", "Grondkleur", "De kleur van de grond in het vlak.", "Donkergroen voor bos, bruin voor aarde.", "Kleur te fel → kies een donkerdere kleur."],
  groundEdgeFade: ["🌫️", "Randvervaging", "Hoe zacht de rand van de grondkleur overloopt (meter).", "1 tot 3.", "Harde rand → hoger."],
  patternType: ["🔣", "Patroon", "In wat voor patroon de objecten staan.", "Recht voor een boomgaard, anders willekeurig.", "Te netjes → kies een ander patroon of meer willekeur."],
  patternRandomness: ["🎲", "Willekeur", "Hoeveel het patroon door elkaar ligt (0-100).", "60 tot 100 voor natuur.", "Te netjes → hoger."],
  minSpacing: ["↔️", "Minimale afstand", "Hoe ver objecten minstens uit elkaar staan (meter).", "1 tot 4 voor bomen.", "Objecten overlappen → hoger."],
  edgeSpacing: ["⬜", "Afstand tot rand", "Hoe ver objecten van de rand blijven (meter).", "0 tot 2.", "Objecten steken uit → hoger."],
  spacingStrength: ["🧲", "Afstand-sterkte", "Hoe streng de minimale afstand geldt (0-100).", "50 tot 100.", "Klonten → hoger."],
  edgeJitter: ["〰️", "Rand-schommel", "Hoeveel objecten langs de rand verschuiven (0-100).", "10 tot 40.", "Rand te strak → hoger."],
  distributionMode: ["🗺️", "Verdeling", "Hoe de objecten over het vlak verdeeld worden.", "Willekeurig voor natuur.", "Gaten in het vlak → kies gelijkmatig."],
  edgeDensity: ["🧱", "Rand-dichtheid", "Meer objecten langs de rand (0-100).", "0 voor een gewoon bos, hoger voor een haag.", "Midden leeg → lager."],
  seed: ["🌱", "Zaadje", "Een woord dat de verdeling bepaalt; ander woord = andere verdeling.", "Laat staan, of typ iets anders voor een nieuwe verdeling.", "Verdeling niet mooi → typ een ander woord."],
  sizeInwardInfluence: ["🎯", "Groter naar binnen", "Objecten in het midden worden groter (0-100).", "0 tot 50.", "Midden te groot → lager."],
  sizeCurve: ["📈", "Groei-verloop", "Hoe snel objecten naar het midden groter worden.", "Lineair.", "Te plotseling → kies een zachtere curve."],
  rotationYMin: ["🔄", "Draaiing van", "Kleinste draaiing van een object (graden).", "0.", "Alles dezelfde kant op → zet van/tot verschillend."],
  rotationYMax: ["🔄", "Draaiing tot", "Grootste draaiing van een object (graden).", "360 voor natuur.", "Alles dezelfde kant op → zet dit op 360."],
  sourceScaleMultipliers: ["📐", "Maat per model", "Extra maat per model (technisch).", "Laat staan.", "Eén model te groot → pas het aan in het oude paneel of maak het model kleiner."],
  textureAssetId: ["🖼️", "Textuur", "Het plaatje van het pad (zand, steen, water).", "Sleep een textuur uit de Bibliotheek op dit vak.", "Pad is egaal bruin → sleep een textuur hierop."],
  width: ["↔️", "Breedte", "Hoe breed het pad is (meter).", "2 tot 6 voor een pad, 8 tot 20 voor een rivier.", "Pad te smal → hoger."],
  surfaceKind: ["🛤️", "Soort", "Wat voor oppervlak dit is.", "Pad, weg, water of modder.", "Water beweegt niet → zet 'Beweegt' aan."],
  animated: ["🌊", "Beweegt", "De textuur stroomt, zoals water.", "Aan voor water en lava.", "Water staat stil → zet dit aan en geef een snelheid."],
  blocksPlayer: ["🚧", "Blokkeert spelers", "Spelers kunnen hier niet over lopen.", "Aan voor diep water of lava.", "Speler loopt over water → zet dit aan."],
  fallbackColor: ["🎨", "Kleur zonder textuur", "De kleur als er (nog) geen textuur is.", "Een kleur die bij de textuur past.", "Vreemde kleur → kies een textuur."],
  yOffset: ["⬆️", "Hoogte boven grond", "Hoe ver het pad boven de grond ligt (meter).", "0.01 tot 0.05.", "Pad flikkert → iets hoger."],
  textureScaleX: ["↔️", "Textuurmaat breed", "Hoe vaak de textuur in de breedte herhaalt.", "1.", "Textuur uitgerekt → aanpassen."],
  textureScaleY: ["↕️", "Textuurmaat lang", "Hoe vaak de textuur in de lengte herhaalt.", "1.", "Textuur uitgerekt → aanpassen."],
  textureScale: ["📐", "Textuurmaat (oud)", "Oude textuurmaat (alleen voor oude paden).", "Laat staan.", "Geen effect → gebruik breed/lang."],
  secondaryTextureAssetId: ["🖼️", "Tweede textuur", "Een tweede plaatje erover, voor meer variatie.", "Een vlekkerige textuur.", "Te druk → zet de sterkte lager."],
  secondaryTextureScaleX: ["↔️", "Tweede maat breed", "Herhaling van de tweede textuur in de breedte.", "1.", "Uitgerekt → aanpassen."],
  secondaryTextureScaleY: ["↕️", "Tweede maat lang", "Herhaling van de tweede textuur in de lengte.", "1.", "Uitgerekt → aanpassen."],
  secondaryTextureScale: ["📐", "Tweede maat (oud)", "Oude maat van de tweede textuur.", "Laat staan.", "Geen effect → gebruik breed/lang."],
  secondaryTextureStrength: ["🎚️", "Tweede sterkte", "Hoe sterk de tweede textuur meedoet (0-1).", "0.2 tot 0.4.", "Te druk → lager."],
  edgeFadeWidth: ["🌫️", "Randvervaging", "Hoe zacht de rand van het pad is (meter).", "0.5 tot 1.5.", "Harde rand → hoger."],
  edgeFadeNoiseAssetId: ["🌀", "Rand-ruis", "Een plaatje dat de rand grillig maakt.", "Een ruis-textuur.", "Rand te recht → sleep een ruis-textuur hierop."],
  edgeFadeNoiseScaleX: ["↔️", "Rand-ruis breed", "Herhaling van de rand-ruis in de breedte.", "1.", "Ruis te grof → hoger."],
  edgeFadeNoiseScaleY: ["↕️", "Rand-ruis lang", "Herhaling van de rand-ruis in de lengte.", "1.", "Ruis te grof → hoger."],
  edgeFadeNoiseScale: ["📐", "Rand-ruis (oud)", "Oude maat van de rand-ruis.", "Laat staan.", "Geen effect → gebruik breed/lang."],
  edgeFadeNoiseStrength: ["🎚️", "Rand-ruis sterkte", "Hoe sterk de rand grillig is (0-1).", "0.2 tot 0.5.", "Rand rafelig → lager."],
  opacity: ["👻", "Zichtbaarheid", "Hoe doorzichtig het pad is (0-1).", "1 voor een pad, 0.7 voor water.", "Pad onzichtbaar → hoger."],
  flowSpeed: ["💨", "Stroomsnelheid", "Hoe snel de textuur stroomt.", "0.2 tot 1 voor een rivier.", "Te snel → lager."],
  flowDirection: ["🧭", "Stroomrichting", "De richting van de stroming (graden).", "Dezelfde kant als de rivier.", "Stroomt verkeerd om → plus of min 180."],
  flowTextureLayer: ["🧩", "Wat stroomt", "Welke textuur stroomt.", "De eerste (main).", "Niets stroomt → kies beide."],
  reason: ["❓", "Waarom", "Wat voor blokkade dit is (berg, gat, muur).", "Kies wat het beste past; het werkt hetzelfde.", "Verkeerd label op de kaart → kies een andere reden."],
  priority: ["🥇", "Voorrang", "Welk loopvlak wint als twee elkaar overlappen.", "10. Hoger voor een brug over een ander loopvlak.", "Speler zakt door de brug → hoger."],
  closedEdges: ["🚧", "Dichte randen", "Randen van het loopvlak waar je niet overheen kunt (onzichtbare muur).", "Bij een brug: de lange zijkanten dicht, de uiteinden open.", "Je valt van de brug → zet die rand dicht met de knop Randen."]
};

const OPTION_LABELS = {
  path: "Pad", road: "Weg", water: "Water", river: "Rivier", mud: "Modder", lava: "Lava", snow: "Sneeuw", custom: "Anders",
  mountain: "Berg", gap: "Gat", wall: "Muur", cliff: "Klif", forbidden: "Verboden", main: "Eerste", secondary: "Tweede", both: "Beide"
};
const OPTION_ICONS = { mountain: "⛰️", gap: "🕳️", wall: "🧱", cliff: "🪨", forbidden: "⛔" };

// Schuifbereik voor velden waar de node-grenzen veel te ruim zijn (het vak mag nog steeds tot min/max).
const SLIDER_RANGES = {
  scaleMin: [0.05, 5], scaleMax: [0.05, 5], collisionRadius: [0.05, 5], minSpacing: [0, 20], edgeSpacing: [0, 20],
  width: [0.5, 50], yOffset: [-2, 5], flowSpeed: [0, 5],
  textureScale: [0.1, 20], textureScaleX: [0.1, 20], textureScaleY: [0.1, 20],
  secondaryTextureScale: [0.1, 20], secondaryTextureScaleX: [0.1, 20], secondaryTextureScaleY: [0.1, 20],
  edgeFadeNoiseScale: [0.1, 20], edgeFadeNoiseScaleX: [0.1, 20], edgeFadeNoiseScaleY: [0.1, 20]
};

function settingSpec(soort, key, nodeField) {
  const text = T[key] || ["•", nodeField.label || key, "Instelling " + (nodeField.label || key) + " van dit vlak.", "Laat de standaard staan als je twijfelt.", "Ziet er raar uit → zet de standaard terug."];
  const spec = { type: nodeField.type, label: text[1], icon: text[0], default: nodeField.default ?? null,
    more: !AREA_SOORTEN[soort].main.includes(key), help: help(text[2], text[3], text[4]) };
  if (nodeField.type === "number") {
    spec.min = Number.isFinite(nodeField.min) ? nodeField.min : -100000;
    spec.max = Number.isFinite(nodeField.max) ? nodeField.max : 100000;
    spec.step = nodeField.step || 1;
    // Een slider van 0 tot 100000 is niet te schuiven: het vak mag wel tot min/max.
    if (spec.max - spec.min > 1000) spec.range = [Math.max(spec.min, Math.min(0, spec.max)), Math.min(spec.max, Math.max(spec.min, 500))];
    if (SLIDER_RANGES[key]) {
      spec.range = [Math.max(spec.min, SLIDER_RANGES[key][0]), Math.min(spec.max, SLIDER_RANGES[key][1])];
      spec.step = Math.min(spec.step, (spec.range[1] - spec.range[0]) <= 5 ? 0.05 : 0.1);
    }
  }
  if (nodeField.type === "select") {
    spec.options = (nodeField.options || []).map((option) => {
      const value = typeof option === "object" ? option.value : option;
      const label = OPTION_LABELS[value] || (typeof option === "object" ? option.label : value);
      return { value, label, icon: OPTION_ICONS[value] || "" };
    });
  }
  if (nodeField.type === "asset") spec.assetTypes = (nodeField.assetTypes || ["texture", "image"]).slice();
  if (key === "sourceAssetIds") { spec.type = "assetList"; spec.assetTypes = ["model"]; spec.maxItems = 16; }
  if (nodeField.type === "text") spec.maxLength = nodeField.maxLength || 120;
  return spec;
}

function buildSettingSpecs() {
  const out = {};
  for (const [soort, def] of Object.entries(AREA_SOORTEN)) {
    const fields = {};
    const nodeFields = def.nodeType && def.geometry.length ? NODE_TYPES[def.nodeType]?.fields || {} : {};
    // Eerst de velden in beeld (in de volgorde van main), dan de rest.
    const keys = def.main.concat(Object.keys(nodeFields).filter((key) => !def.main.includes(key)));
    for (const key of keys) {
      const nodeField = nodeFields[key];
      if (!nodeField || def.geometry.includes(key)) continue;
      fields[key] = settingSpec(soort, key, nodeField);
    }
    if (def.wall) {
      for (const entry of WALL_FIELDS) fields[entry.key] = Object.assign({}, entry.spec);
      for (const key of Object.values(WALL_EDGE_KEYS)) fields[key] = { type: "json", label: "Randen", icon: "🧱", default: null, more: true, help: help("Welke randen een deur, raam of open zijn.", "Zet ze met de knop Randen in de 3D-view.", "Verkeerde rand → kies hem opnieuw met Randen.") };
    }
    // Audio A2 (Kevin 22-12): een loopvlak (brug, vloer) kiest hoe stappen erop klinken; dat wint van wat eronder ligt.
    if (def.stepSurface) {
      fields.stepSurface = { type: "ref", refKind: "step_surface", label: "Ondergrond (stappen)", icon: "👣", default: null, more: false,
        help: help("Hoe stappen op dit loopvlak klinken (bijv. Hout voor een brug). Dit wint van de verf of het water eronder.",
          "Kies uit de lijst (Instellingen > 👣 Ondergronden). Leeg = wat eronder ligt.", "Je hoort gras op de brug → kies hier Hout.") };
    }
    out[soort] = { label: def.label, icon: def.icon, closed: def.closed, minPoints: def.minPoints, height: Boolean(def.height), fields };
  }
  return out;
}

// JSON-schema van de instellingen per soort (gaat mee naar de Werkbank in workspace.kinds).
export const AREA_SETTING_SPECS = Object.freeze(buildSettingSpecs());

const COLOR = /^#[0-9a-fA-F]{6}$/;
const ASSET = /^[A-Za-z0-9_.:-]+$/;

// Controleert settings tegen de regels van de soort. Geeft een lijst foutmeldingen.
export function areaSettingsIssues(soort, settings) {
  const specs = AREA_SETTING_SPECS[soort]?.fields || {};
  if (settings === undefined || settings === null || AREA_SOORTEN[soort]?.road) return [];
  if (typeof settings !== "object" || Array.isArray(settings)) return ["Instellingen moeten een object zijn."];
  const issues = [];
  for (const [key, value] of Object.entries(settings)) {
    const spec = specs[key];
    if (!spec) { issues.push("Onbekende instelling " + key + " voor " + soort + "."); continue; }
    if (value === null) continue;
    const name = spec.label;
    if (spec.type === "number" && (typeof value !== "number" || !Number.isFinite(value) || value < spec.min || value > spec.max)) issues.push(name + " moet een getal tussen " + spec.min + " en " + spec.max + " zijn.");
    else if (spec.type === "boolean" && typeof value !== "boolean") issues.push(name + " moet aan of uit zijn.");
    else if (spec.type === "select" && !spec.options.some((option) => option.value === value)) issues.push(name + " heeft een ongeldige keuze.");
    else if (spec.type === "color" && (typeof value !== "string" || !COLOR.test(value))) issues.push(name + " moet een kleur zijn (#rrggbb).");
    else if (spec.type === "asset" && (typeof value !== "string" || value.length > 160 || !ASSET.test(value))) issues.push(name + " is geen geldig asset.");
    else if (spec.type === "text" && (typeof value !== "string" || value.length > spec.maxLength)) issues.push(name + " is geen geldige tekst.");
    else if (spec.type === "ref" && (typeof value !== "string" || value.length > 160 || !value.startsWith(spec.refKind + ":"))) issues.push(name + " moet naar een " + spec.refKind + " wijzen.");
    else if (spec.type === "assetList" && (!Array.isArray(value) || value.length > spec.maxItems || value.some((id) => typeof id !== "string" || !ASSET.test(id)))) issues.push(name + " moet een lijst modellen zijn.");
    else if (EDGE_LIST_KEYS.has(key)) { if (!isEdgeList(value)) issues.push(name + " moet een lijst randnummers zijn."); }
    else if (spec.type === "json" && (typeof value !== "object" || Array.isArray(value))) issues.push(name + " is ongeldig.");
  }
  return issues;
}

// Dichte randen van een loopvlak: unieke hele getallen 0..511 (rand i = van punt i naar punt i+1).
function isEdgeList(value) {
  return Array.isArray(value) && value.length <= 512 && new Set(value).size === value.length
    && value.every((edge) => Number.isInteger(edge) && edge >= 0 && edge < 512);
}

// Na punten erbij of eraf: de dichte randen schuiven mee. Punten die niet bewogen zijn (zelfde mm) wijzen de weg;
// een nieuwe rand is dicht als hij (een stuk van) een oude dichte rand vervangt. Alleen gesleept = zelfde nummers.
export function remapClosedEdges(oldPointsMm, newPointsMm, closedEdges) {
  const closed = new Set(Array.isArray(closedEdges) ? closedEdges : []);
  const oldCount = Array.isArray(oldPointsMm) ? oldPointsMm.length : 0;
  const newCount = Array.isArray(newPointsMm) ? newPointsMm.length : 0;
  if (!closed.size || newCount < 2) return [];
  if (oldCount === newCount || oldCount < 2) return [...closed].filter((edge) => edge < newCount).sort((a, b) => a - b);
  const key = (point) => point[0] + "," + point[1];
  const oldIndex = new Map();
  oldPointsMm.forEach((point, index) => { if (!oldIndex.has(key(point))) oldIndex.set(key(point), index); });
  const mapped = newPointsMm.map((point) => (oldIndex.has(key(point)) ? oldIndex.get(key(point)) : null));
  if (!mapped.some((index) => index !== null)) return [];
  // Voor een nieuw punt: het vorige en volgende punt dat al bestond.
  const prevOld = (j) => { for (let k = 0; k < newCount; k += 1) { const m = mapped[(j - k + newCount) % newCount]; if (m !== null) return m; } return null; };
  const nextOld = (j) => { for (let k = 0; k < newCount; k += 1) { const m = mapped[(j + k) % newCount]; if (m !== null) return m; } return null; };
  const out = [];
  for (let j = 0; j < newCount; j += 1) {
    const from = prevOld(j);
    const to = nextOld((j + 1) % newCount);
    if (from === null || to === null) continue;
    // Alle oude randen van "from" tot "to" (vooruit); één ervan dicht = deze rand dicht.
    let steps = (to - from + oldCount) % oldCount;
    if (steps === 0) steps = mapped[j] === null || mapped[(j + 1) % newCount] === null ? 1 : 0;
    for (let k = 0; k < steps; k += 1) {
      if (closed.has((from + k) % oldCount)) { out.push(j); break; }
    }
  }
  return out;
}

export function areaSoort(body) {
  return AREA_SOORTEN[body?.soort] ? body.soort : "deelgebied";
}

const mmToM = (mm) => Math.round(mm) / 1000;

// 🛣️ Weg: de lijnen [punt, punt]. Een oude weg zonder lijnen = de punten op een rij.
export function areaRoadLinks(body) {
  const count = Array.isArray(body?.pointsMm) ? body.pointsMm.length : 0;
  if (Array.isArray(body?.links)) return body.links.filter((link) => Array.isArray(link) && link.length === 2 && link[0] !== link[1] && link.every((n) => Number.isInteger(n) && n >= 0 && n < count)).map((link) => [link[0], link[1]]);
  return Array.from({ length: Math.max(0, count - 1) }, (_, i) => [i, i + 1]);
}

// De punten van een vlak in meters ({x, z} of {x, y, z} bij een loopvlak).
export function areaPointsMeters(body) {
  const points = Array.isArray(body?.pointsMm) ? body.pointsMm : [];
  return points.map((point) => (point.length > 2 ? { x: mmToM(point[0]), y: mmToM(point[2]), z: mmToM(point[1]) } : { x: mmToM(point[0]), z: mmToM(point[1]) }));
}

function bounds(points) {
  if (!points.length) return { x: 0, z: 0, width: 0, depth: 0 };
  const xs = points.map((point) => point.x);
  const zs = points.map((point) => point.z);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minZ = Math.min(...zs); const maxZ = Math.max(...zs);
  return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, width: Math.max(0.01, maxX - minX), depth: Math.max(0.01, maxZ - minZ) };
}

function nodeDefaults(nodeType) {
  const out = {};
  for (const [key, field] of Object.entries(NODE_TYPES[nodeType]?.fields || {})) {
    if (field.default !== undefined) out[key] = JSON.parse(JSON.stringify(field.default));
  }
  return out;
}

// Document -> waarden zoals de oude node ze had (meters). runtimeId wordt de ID in de wereld.
// Eén functie voor de build (server) en het puntengereedschap (editor), zodat beide hetzelfde zien.
export function areaNodeValues(body, runtimeId) {
  const soort = areaSoort(body);
  const def = AREA_SOORTEN[soort];
  const points = areaPointsMeters(body);
  const box = bounds(points);
  const values = Object.assign(nodeDefaults(def.nodeType), body.settings || {});
  const label = String(body.displayName || runtimeId);
  values.label = label;
  values.points = points;
  if (soort === "begroeiing") {
    Object.assign(values, { scatterId: runtimeId, areaCenterX: box.x, areaCenterZ: box.z, areaWidth: box.width, areaDepth: box.depth, areaRotationY: 0, sourceNodeIds: [] });
  } else if (soort === "pad") {
    Object.assign(values, { surfaceId: runtimeId, links: areaRoadLinks(body) });
  } else if (soort === "muur") {
    Object.assign(values, { areaId: runtimeId, shapeType: "polygon", x: box.x, y: 0, z: box.z, width: box.width, depth: box.depth,
      links: wallNetLinks(points.length, body.links, body.settings || {}) });
  } else if (soort === "blokkade") {
    Object.assign(values, { blockerId: runtimeId, shapeType: "polygon", x: box.x, z: box.z, width: box.width, depth: box.depth });
  } else if (soort === "loopvlak") {
    const firstY = points.find((point) => Number.isFinite(point.y))?.y ?? 0;
    Object.assign(values, { surfaceId: runtimeId, x: box.x, y: firstY, z: box.z, width: box.width, depth: box.depth, rotationY: 0 });
  } else {
    Object.assign(values, { areaId: runtimeId, shapeType: "polygon", x: box.x, y: 0, z: box.z, width: box.width, depth: box.depth });
  }
  return values;
}

const toMm = (meters) => Math.round(Number(meters) * 1000);

// Punten in meters -> pointsMm (hele mm). Een loopvlak houdt zijn hoogte per punt.
export function areaPointsMm(points, withHeight) {
  return (points || []).filter((point) => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.z)))
    .map((point) => (withHeight ? [toMm(point.x), toMm(point.z), toMm(Number.isFinite(Number(point.y)) ? point.y : 0)] : [toMm(point.x), toMm(point.z)]));
}

// Een wijziging van het puntengereedschap (in node-waarden) -> nieuw document.
// Afgeleide velden (midden, breedte, ...) gaan niet mee: die rekent de build zelf uit de punten.
export function areaBodyFromNodePatch(body, patch) {
  const soort = areaSoort(body);
  const def = AREA_SOORTEN[soort];
  const next = JSON.parse(JSON.stringify(body || {}));
  const specs = AREA_SETTING_SPECS[soort].fields;
  for (const [key, value] of Object.entries(patch || {})) {
    if (key === "points") {
      const before = Array.isArray(next.pointsMm) ? next.pointsMm : [];
      next.pointsMm = areaPointsMm(value, Boolean(def.height));
      // Loopvlak: dichte randen schuiven mee als er punten bij of af gaan (tenzij de patch ze zelf zet).
      if (soort === "loopvlak" && next.settings?.closedEdges && !("closedEdges" in patch)) {
        const edges = remapClosedEdges(before, next.pointsMm, next.settings.closedEdges);
        next.settings = Object.assign({}, next.settings);
        if (edges.length) next.settings.closedEdges = edges; else delete next.settings.closedEdges;
        if (!Object.keys(next.settings).length) delete next.settings;
      }
      // Muur (Kevin 23-11): deur-, raam- en open randen schuiven ook mee.
      if (soort === "muur" && next.settings) {
        next.settings = Object.assign({}, next.settings);
        for (const edgeKey of Object.values(WALL_EDGE_KEYS)) {
          if (!next.settings[edgeKey] || edgeKey in patch) continue;
          const edges = remapClosedEdges(before, next.pointsMm, next.settings[edgeKey]);
          if (edges.length) next.settings[edgeKey] = edges; else delete next.settings[edgeKey];
        }
        if (!Object.keys(next.settings).length) delete next.settings;
      }
      if (soort === "deelgebied") {
        next.shape = "polygon";
        for (const field of ["minXMm", "maxXMm", "minZMm", "maxZMm", "centerXMm", "centerZMm", "radiusMm"]) delete next[field];
      }
      continue;
    }
    if (!specs[key]) continue;
    next.settings = Object.assign({}, next.settings || {});
    if (value === null || value === undefined || (EDGE_LIST_KEYS.has(key) && Array.isArray(value) && !value.length)) delete next.settings[key];
    else next.settings[key] = value;
    if (EDGE_LIST_KEYS.has(key) && !Object.keys(next.settings).length) delete next.settings;
  }
  if (soort !== "deelgebied" && !next.shape) next.shape = "polygon";
  // Een weg heeft geen instellingen: oude textuur/kleur van een pad gaan bij de eerste wijziging weg.
  if (def.road) delete next.settings;
  return next;
}

// Welk veld de ID in de wereld draagt per soort (de build zet de game-ID, de editor "doc:area:<id>").
export const AREA_RUNTIME_ID_FIELD = Object.freeze({ begroeiing: "scatterId", pad: "surfaceId", blokkade: "blockerId", loopvlak: "surfaceId" });
export const AREA_EDITOR_PREFIX = "doc:area:";

const DEELGEBIED_FIELDS = ["regionRef", "priority", "musicAssetId", "safe", "minXMm", "maxXMm", "minZMm", "maxZMm", "centerXMm", "centerZMm", "radiusMm"];

// Soort wisselen: de punten blijven, de instellingen van de oude soort gaan weg.
// regions: [{ docKey, body }] om een deelgebied vanzelf in het gebied te zetten waar het ligt.
export function convertAreaSoort(body, soort, regions = []) {
  const next = JSON.parse(JSON.stringify(body || {}));
  const def = AREA_SOORTEN[soort];
  if (!def) return next;
  // De Weg is het ene vaste wegennet, geen gewoon vlak. Ook callers buiten de
  // Werkbank mogen hem daarom niet naar Begroeiing/Blokkade/etc. omzetten.
  const currentDef = AREA_SOORTEN[areaSoort(body)];
  if (currentDef?.road && !def.road) return next;
  delete next.settings;
  const points = Array.isArray(next.pointsMm) && next.pointsMm.length ? next.pointsMm : null;
  if (points) next.pointsMm = points.map((point) => (def.height ? [point[0], point[1], point.length > 2 ? point[2] : 0] : [point[0], point[1]]));
  next.soort = soort;
  next.shape = "polygon";
  if (!def.road && !def.network) delete next.links;
  for (const field of ["minXMm", "maxXMm", "minZMm", "maxZMm", "centerXMm", "centerZMm", "radiusMm"]) delete next[field];
  if (soort === "deelgebied") {
    if (!next.regionRef && points) {
      const cx = points.reduce((sum, point) => sum + point[0], 0) / points.length;
      const cz = points.reduce((sum, point) => sum + point[1], 0) / points.length;
      const region = regions.find((entry) => cx >= entry.body.minXMm && cx < entry.body.maxXMm && cz >= entry.body.minZMm && cz < entry.body.maxZMm);
      if (region) next.regionRef = region.docKey;
    }
  } else {
    for (const field of DEELGEBIED_FIELDS) delete next[field];
  }
  return next;
}
