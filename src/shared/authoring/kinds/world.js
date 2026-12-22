// Fundament zonder nodes: de basis van de wereld (grond, startplek, speler, licht) staat in één
// kaart "Wereld" onder Instellingen. Zonder die kaart gebruikt de build de standaardwaarden hieronder,
// zodat een lege editor toch een speelbare wereld geeft.
import { HELP_ID, HELP_NAME, help, ui } from "./ui.js";
import { stepSurfaceField } from "./audio.js";

const num = (label, icon, def, min, max, step, unit, helpText, extra = {}) => ({
  type: "number", required: false, min, max, audience: "client", label,
  ui: ui(icon, "slider", "instellingen", Object.assign({ step, unit }, extra)), default: def, help: helpText
});
// Ronde 2: alles van de grond staat in de editor-tab Terrein (plek "terrein").
const tnum = (label, icon, def, min, max, step, unit, helpText, extra = {}) => num(label, icon, def, min, max, step, unit, helpText, Object.assign({ place: "terrein" }, extra));
const color = (label, icon, def, helpText, extra = {}) => ({
  type: "color", required: false, audience: "client", label,
  ui: ui(icon, "color", "instellingen", extra), default: def, help: helpText
});

const DAY_GROUP = "🌗 Dag en nacht";
// Kevin 16-11: zon en schaduw zelf instellen (de game en de editor tonen dezelfde zon).
const SUN_GROUP = "☀️ Zon en schaduw";
const VOLUME_GROUP = "🔊 Volumes";
const SHADOWS_ON = Object.freeze({ key: "shadowsOn", is: [true] });
// Kevin 20-11: lucht met kleurverloop, zon en wolken (een goedkope shader, ook voor de oude laptop en mobiel).
const SKY_GROUP = "☁️ Lucht en wolken";
const SKY_ON = Object.freeze({ key: "skyOn", is: [true] });
const sky = (extra = {}) => Object.assign({ group: SKY_GROUP, when: SKY_ON }, extra);

export const WORLD_KINDS = {
  world_settings: {
    label: "Wereld",
    icon: "🌍",
    place: "instellingen",
    singleton: true,
    domain: "project",
    fields: {
      groundSize: tnum("Grootte van de wereld", "🗺️", 500, 20, 4000, 10, "m",
        help("Hoe groot de grond is (vierkant, het midden is 0,0).", "200-1000 m. Groter = meer ruimte, maar meer werk voor de laptop.", "Spelers lopen van de rand af → maak hem groter."),
        { range: [20, 2000] }),
      groundColor: color("Kleur van de grond", "🎨", "#3f6b3f",
        help("De kleur van de grond waar nog geen textuur of pad ligt.", "Groen voor gras, bruin voor zand.", "Grond te fel → kies een donkerdere kleur."), { place: "terrein" }),
      groundTextureAssetId: { type: "asset", assetType: "texture", required: false, maxLength: 160, audience: "client", label: "Textuur van de grond",
        ui: ui("🖼️", "asset", "terrein"), default: null,
        help: help("Het plaatje dat over de hele grond ligt.", "Kies een gras- of zandtextuur uit de lijst of sleep die uit Assets op dit vak.", "Grond ziet er wazig uit → kies een scherpere textuur of maak de textuurmaat kleiner.") },
      groundTextureSize: tnum("Textuurmaat (meter)", "📐", 10, 1, 200, 1, "m",
        help("Hoeveel meter één plaatje van de textuur beslaat.", "5 tot 20 meter werkt meestal goed.", "Patroon herhaalt te vaak → groter."),
        { range: [1, 50] }),
      groundStepSurfaceRef: stepSurfaceField("de grond waar geen verf ligt", "terrein"),
      startX: num("Startplek X", "📍", 0, -2000, 2000, 0.5, "m",
        help("Waar nieuwe spelers beginnen (links-rechts).", "0 = midden van de wereld.", "Spelers beginnen in een muur → schuif de startplek naar een open plek."),
        { range: [-250, 250] }),
      startZ: num("Startplek Z", "📍", 0, -2000, 2000, 0.5, "m",
        help("Waar nieuwe spelers beginnen (voor-achter).", "0 = midden van de wereld.", "Spelers beginnen in een muur → schuif de startplek naar een open plek."),
        { range: [-250, 250] }),
      startFacing: num("Kijkrichting bij start", "🧭", 0, 0, 359, 1, "°",
        help("Welke kant spelers op kijken als ze beginnen.", "0 = vooruit.", "Spelers kijken tegen een muur → draai de richting."),
        { more: true }),
      playerModelAssetId: { type: "asset", assetType: "model", required: false, maxLength: 160, audience: "client", label: "Model van de speler",
        ui: ui("🧍", "asset", "instellingen"), default: null,
        help: help("Hoe spelers eruitzien.", "Sleep een personage-model uit Assets op dit vak. Leeg = een simpel poppetje.", "Speler onzichtbaar → kies een ander model of maak het vak leeg.") },
      playerSpeed: num("Loopsnelheid", "🏃", 6, 0.5, 30, 0.5, "m/s",
        help("Hoe snel spelers lopen.", "4-8 m/s.", "Spelers schieten door de wereld → lager."),
        { more: true, range: [1, 15] }),
      playerWalkAnimation: { type: "text", required: false, maxLength: 120, audience: "client", label: "Walk animatie (zonder klasse)",
        ui: ui("🚶", "select", "instellingen", { optionsFrom: "clips:playerModelAssetId", more: true }), default: null,
        help: help("Welke animatie uit het spelersmodel tijdens lopen wordt gebruikt.", "Kies de walk-animatie uit de lijst van het gekozen model.", "De speler glijdt tijdens lopen → kies een andere animatie.") },
      playerRunSpeedPct: num("Run snelheid", "💨", 160, 100, 1000, 10, "%",
        help("Hoe snel spelers rennen ten opzichte van de loopsnelheid.", "100% = loopsnelheid. 160% is een normale run snelheid.", "Spelers rennen te snel → lager."),
        { more: true, range: [100, 1000] }),
      playerAlwaysRun: { type: "boolean", required: false, audience: "client", label: "Altijd rennen",
        ui: ui("🏃", "toggle", "instellingen", { more: true }), default: false,
        help: help("Laat spelers altijd rennen zonder Shift of een tweede vinger.", "Aan als lopen niet nodig is in deze game.", "Spelers kunnen niet rustig lopen → zet dit uit.") },
      playerRunAnimation: { type: "text", required: false, maxLength: 120, audience: "client", label: "Run animatie (zonder klasse)",
        ui: ui("🏃", "select", "instellingen", { optionsFrom: "clips:playerModelAssetId", more: true }), default: null,
        help: help("Welke animatie uit het spelersmodel tijdens rennen wordt gebruikt.", "Kies de run-animatie uit de lijst van het gekozen model.", "De speler gebruikt tijdens rennen de verkeerde beweging → kies een andere animatie.") },
      playerScale: num("Grootte van de speler", "📏", 1, 0.1, 10, 0.05, "×",
        help("Hoe groot het speler-model getekend wordt.", "1 = zoals het model is gemaakt.", "Speler te groot of te klein → schuif."),
        { more: true, range: [0.2, 3] }),
      // Camera-afstand en camera-hoek staan sinds 19-11 op de kaart Project (camera-keuze, kinds/camera.js).
      skyOn: { type: "boolean", required: false, audience: "client", label: "Lucht met zon en wolken",
        ui: ui("🌤️", "toggle", "instellingen", { group: SKY_GROUP }), default: true,
        help: help("Tekent een echte lucht: van de horizon naar boven een kleurverloop, de zon en drijvende wolken. Uit = één egale kleur (Kleur van de lucht).", "Aan. De lucht is licht genoeg voor een oude laptop en mobiel.", "De game hapert alleen als je veel lucht ziet → zet de wolken op 0 % of zet dit uit.") },
      skyColor: color("Kleur van de lucht (boven)", "🎨", "#8fb8de",
        help("De kleur recht boven je. Naar beneden loopt hij over in de Kleur van de horizon. Met de lucht uit is dit de hele achtergrond.", "Een dieper blauw dan de horizon, bijv. #5e9bd6.", "Lucht te fel → kies een zachtere kleur."), { group: SKY_GROUP }),
      skyHorizonColor: color("Kleur van de horizon", "🌅", "#d3e4f1",
        help("De kleur onderaan de lucht, bij de horizon. Mist en verre dingen krijgen ook deze kleur, zodat de wereld mooi in de lucht overloopt.", "Lichter en grijzer dan boven, bijv. #d3e4f1. Oranje voor een avondsfeer.", "Harde rand tussen wereld en lucht → kies een horizon die op je verre bergen lijkt."), sky()),
      sunColor: color("Zon: kleur", "🌞", "#fff1c9",
        help("De kleur van de zon, de gloed eromheen en de warme randjes van de wolken. De zon staat waar het zonlicht vandaan komt (Zon: richting en hoogte).", "Bijna wit met een beetje geel. Oranje voor een avondzon.", "Zon niet te zien → kijk in de richting van Zon: richting, of zet de hoogte lager."), sky()),
      sunSize: num("Zon: grootte", "⭕", 4, 0.5, 20, 0.5, "°",
        help("Hoe groot de zon aan de hemel is (doorsnede in graden).", "3-6°. De echte zon is maar 0,5°.", "Zon te klein om te zien → groter."), sky({ range: [1, 12] })),
      sunGlow: num("Zon: gloed", "✨", 50, 0, 100, 5, "%",
        help("Hoe sterk de lucht om de zon heen oplicht.", "30-60 %.", "Lucht om de zon helemaal wit → lager."), sky()),
      cloudCoverage: num("Wolken: hoeveel", "☁️", 45, 0, 100, 5, "%",
        help("Hoeveel van de lucht vol wolken zit. 0 % = helemaal geen wolken (en de lucht kost dan nog minder).", "30-60 % voor een mooie dag, 80 % of meer voor bewolkt.", "Lucht te leeg → hoger. Je ziet de zon nooit → lager."), sky()),
      cloudColor: color("Wolken: kleur", "🎨", "#ffffff",
        help("De kleur van de wolken overdag ('s nachts worden ze vanzelf donker).", "Wit, of lichtgrijs voor somber weer.", "Wolken te fel → iets grijzer."), sky()),
      cloudSoftness: num("Wolken: zachtheid", "🌫️", 35, 0, 100, 5, "%",
        help("Hoe zacht de randen van de wolken zijn. 0 % = scherpe randen, 100 % = heel wazig.", "25-50 %.", "Wolken zien eruit als vlekken met een harde rand → zachter."), sky()),
      cloudSize: num("Wolken: grootte", "📏", 100, 25, 400, 5, "%",
        help("Hoe groot de wolken zijn. 100 % = normaal.", "70-150 %.", "Wolken te druk en klein → groter."), sky()),
      cloudRim: num("Wolken: warme rand bij de zon", "🔆", 60, 0, 100, 5, "%",
        help("Wolken dicht bij de zon krijgen een warm randje in de kleur van de zon.", "40-80 %.", "Wolken bij de zon te fel → lager."), sky()),
      windSpeed: num("Wind: snelheid", "💨", 1, 0, 10, 0.1, "",
        help("Hoe snel de wolken drijven. 0 = ze staan stil.", "0,5 tot 2 voor rustig drijvende wolken.", "Wolken razen voorbij → lager."), sky({ range: [0, 5] })),
      windAngle: num("Wind: richting", "🧭", 45, 0, 359, 1, "°",
        help("Naar welke kant de wolken drijven. 0° = naar boven op de kaart, 90° = naar rechts (net als Zon: richting).", "Elke richting is goed.", "Wolken drijven de verkeerde kant op → draai de richting."), sky()),
      sunStrength: num("Zon", "☀️", 1.4, 0, 5, 0.05, "",
        help("Hoe fel de zon schijnt (schaduwen).", "1 tot 2 werkt meestal goed.", "Alles te donker → hoger."),
        { more: true, range: [0, 3] }),
      lightStrength: num("Licht overal", "💡", 0.6, 0, 5, 0.05, "",
        help("Licht dat overal even sterk is (ook in de schaduw).", "0.4 tot 1 werkt meestal goed.", "Schaduwen pikzwart → hoger."),
        { more: true, range: [0, 2] }),
      sunAngle: num("Zon: richting", "🧭", 56, 0, 359, 1, "°",
        help("Uit welke richting de zon schijnt; de schaduwen vallen de andere kant op. Geldt in de game en in de editor.", "0° = de zon staat 'boven' op de kaart, 90° = rechts. Kies een richting waarbij huizen en bomen mooie schaduwen op het pad geven.", "Schaduwen vallen over je speler heen of verstoppen het pad → draai de zon."),
        { group: SUN_GROUP }),
      sunHeight: num("Zon: hoogte", "📐", 54, 10, 89, 1, "°",
        help("Hoe hoog de zon staat. Laag = lange schaduwen (ochtend, avond), hoog = korte schaduwen (middag).", "40-60°. Onder 25° worden schaduwen erg lang.", "Schaduwen zijn te lang of strepen over de grond → hoger."),
        { group: SUN_GROUP }),
      shadowsOn: { type: "boolean", required: false, audience: "client", label: "Schaduw in de game",
        ui: ui("🌓", "toggle", "instellingen", { group: SUN_GROUP }), default: true,
        help: help("Laat de game schaduwen tekenen. Uit = sneller op een oude laptop, maar platter.", "Aan. Alleen uit als de game hapert.", "De game hapert → zet de schaduw uit of zet Scherpte op Laag.") },
      modelShadows: { type: "boolean", required: false, audience: "client", label: "Modellen geven schaduw",
        ui: ui("🏠", "toggle", "instellingen", { group: SUN_GROUP, when: SHADOWS_ON }), default: true,
        help: help("Geven alle geplaatste modellen (huizen, bomen, hekken) in de game schaduw, net als in de editor? NPC's, vijanden en de speler geven altijd schaduw.", "Aan, dan ziet de game eruit als de editor.", "De game hapert in een druk dorp → zet dit uit (alleen figuren geven dan schaduw)."),
        },
      // Kevin 23-11: kleuren in de 3D zoals het plaatje in Photoshop (Neutraal) of filmisch (ACES, zoals eerst).
      colorStyle: { type: "select", required: false, options: ["neutral", "filmic"], optionIcons: { neutral: "🎨", filmic: "🎬" },
        optionLabels: { neutral: "Zoals het plaatje", filmic: "Filmisch (zoals eerst)" }, audience: "client", label: "Kleuren",
        ui: ui("🎨", "select", "instellingen", { group: SUN_GROUP }), default: "neutral",
        help: help("Hoe de kleuren van je texturen en modellen in de 3D uitkomen.", "Zoals het plaatje: de kleuren lijken op Photoshop. Filmisch: wat donkerder en minder fel, zoals eerst.", "Kleuren te fel → Filmisch. Kleuren wijken af van Photoshop → Zoals het plaatje.") },
      // Kevin 1-12: metaal (Principled BSDF Metallic) lichter of donkerder en glanzender of doffer, zoals in Blender.
      metalLight: num("Metaal: helderheid", "🪙", 100, 0, 300, 5, "%",
        help("Hoe licht metalen delen van je modellen zijn (in Blender: Metallic). Metaal weerkaatst zijn omgeving; 100 % lijkt op Blender. Volgt dag en nacht.", "80-150 %.", "Harnas en zwaarden te donker → hoger. Metaal lijkt te wit of te fel → lager."),
        { group: SUN_GROUP }),
      metalShine: num("Metaal: glans", "✨", 100, 0, 200, 5, "%",
        help("Hoe glanzend metaal is. 100 % = zoals je het in Blender maakte (Roughness). Hoger = gladder en spiegelender, lager = doffer.", "100 %. Hoger voor gepoetst staal, lager voor oud ijzer.", "Metaal lijkt plastic of dof → hoger. Metaal lijkt een spiegel → lager."),
        { group: SUN_GROUP }),
      shadowSharpness: { type: "select", required: false, options: ["low", "medium", "high"], optionIcons: { low: "🐢", medium: "🙂", high: "✨" },
        optionLabels: { low: "Laag (snelst)", medium: "Middel (zoals de editor)", high: "Hoog (scherpst)" }, audience: "client", label: "Scherpte van de schaduw",
        ui: ui("🔍", "select", "instellingen", { group: SUN_GROUP, when: SHADOWS_ON }), default: "low",
        help: help("Hoe scherp de randen van de schaduwen in de game zijn. Scherper kost meer van de laptop.", "Laag op een oude laptop, Middel voor hetzelfde beeld als de editor.", "Schaduwranden zijn blokkerig → hoger. De game hapert → lager.") },
      // Kevin 2-12: ook 0 (= geen schaduw); de speler kan in Spelbeeld nog korter kiezen (de kleinste telt).
      shadowDistance: num("Schaduw tot", "📏", 70, 0, 200, 5, "m",
        help("Tot hoe ver om de speler heen de game schaduwen tekent. Verder weg = geen schaduw. 0 = geen schaduw. Elke speler kan in Spelbeeld nog korter kiezen.", "20-40 m voor mobiel en een oude laptop, 60-90 m op een snelle computer.", "Schaduwen verdwijnen aan de rand van het beeld → verder. Schaduwen worden wazig of de game hapert → dichterbij."),
        { group: SUN_GROUP, when: SHADOWS_ON }),
      // Werkbank Fase 10 (keuze van Kevin 15-11): dag en nacht, standaard 1 uur dag en 1 uur nacht.
      dayMinutes: num("Lengte van de dag", "☀️", 60, 1, 720, 1, "min",
        help("Hoe lang het dag is. Daarna wordt het nacht, en zo steeds opnieuw. Iedereen heeft dezelfde tijd (de server telt).", "60 min dag en 60 min nacht: in twee uur spelen zie je beide.", "Spelers zien nooit de nacht → maak de dag korter."),
        { group: DAY_GROUP, range: [5, 180] }),
      nightMinutes: num("Lengte van de nacht", "🌙", 60, 0, 720, 1, "min",
        help("Hoe lang het nacht is. 0 = altijd dag. 's Nachts is het donkerder en kan een winkel dicht zijn (bij de NPC: Open).", "60 min. Korter dan de dag als spelers de nacht vervelend vinden.", "Spelers klagen dat het te lang donker is → korter, of maak de nacht lichter."),
        { group: DAY_GROUP, range: [0, 180] }),
      nightLightPct: num("Hoe licht de nacht", "🔦", 35, 5, 100, 5, "%",
        help("Hoeveel licht er 's nachts nog is, vergeleken met de dag. Het licht loopt in een paar minuten rustig over (schemer).", "30-45 %: duidelijk nacht, maar je ziet nog waar je loopt.", "Je ziet niets meer → hoger. Je merkt de nacht niet → lager."),
        { group: DAY_GROUP }),
      nightSkyColor: color("Kleur van de lucht 's nachts", "🌌", "#0e1a33",
        help("De kleur van de lucht 's nachts (boven). Overdag is het de Kleur van de lucht.", "Donkerblauw, bijv. #0e1a33.", "De nacht ziet er grijs uit → kies een donkerder blauw."), { group: DAY_GROUP }),
      nightHorizonColor: color("Kleur van de horizon 's nachts", "🌃", "#1a2747",
        help("De kleur onderaan de lucht 's nachts (alleen met Lucht met zon en wolken aan). Mist krijgt ook deze kleur.", "Iets lichter dan de nachtlucht, bijv. #1a2747.", "Harde rand tussen wereld en lucht 's nachts → kies een kleur die op je donkere bergen lijkt."), { group: DAY_GROUP, when: SKY_ON }),
      // Audio A4 (22-12): vier volumes, dezelfde vier schuifjes als de speler in de game heeft.
      musicVolumePct: num("Volume muziek", "🎵", 45, 0, 100, 1, "%",
        help("Standaardvolume voor alle achtergrondmuziek, ook in gebieden.", "0% = stil, 100% = maximaal. Spelers kunnen zelf een ander volume kiezen.", "Muziek overheerst → zet dit lager."), { group: VOLUME_GROUP }),
      soundVolumePct: num("Volume effecten", "🔊", 50, 0, 100, 1, "%",
        help("Standaardvolume voor effecten: stappen, klappen, spreuken, geraakt en sterven.", "0% = stil, 100% = maximaal. De afstand tot het geluid blijft meetellen. Spelers kunnen zelf een ander volume kiezen.", "Geluiden overheersen → zet dit lager."), { group: VOLUME_GROUP }),
      ambientVolumePct: num("Volume omgeving", "🌿", 50, 0, 100, 1, "%",
        help("Standaardvolume voor de omgeving: Geluid tijdens lopen van NPC's en vijanden, vogels en draken, en geluid op een routepunt.", "0% = stil, 100% = maximaal. De afstand blijft meetellen. Spelers kunnen zelf een ander volume kiezen.", "Je hoort vogels boven het gevecht uit → zet dit lager."), { group: VOLUME_GROUP }),
      uiVolumePct: num("Volume knoppen", "🖱️", 50, 0, 100, 1, "%",
        help("Standaardvolume voor de knopgeluiden (Instellingen > 🖱️ Knopgeluiden).", "0% = stil, 100% = maximaal. Spelers kunnen zelf een ander volume kiezen.", "Klikken wordt irritant → zet dit lager."), { group: VOLUME_GROUP }),
      // Terugbouw zonder nodes: muziek voor de hele wereld (een gebied of deelgebied met eigen muziek gaat voor).
      musicAssetId: { type: "asset", assetType: "audio", required: false, maxLength: 160, audience: "client", label: "Muziek",
        ui: ui("🎵", "asset", "instellingen", { more: true }), default: null,
        help: help("De muziek die overal in de wereld speelt.", "Kies een rustig muziekstuk (mp3/ogg). Een gebied met eigen muziek gaat voor.", "Geen muziek → klik één keer in de game (browsers wachten daarop) of kies een ander bestand.") }
    }
  },
  // Wereld tekenen: de hoogte en verf van de grond. De vakken zelf maak je in de editor-tab Terrein
  // (penselen, stempels, verf); bij opslaan komen ze hier als lijst "vak → vingerafdruk".
  terrain_settings: {
    label: "Terrein",
    icon: "⛰️",
    place: "terrein",
    singleton: true,
    domain: "project",
    fields: {
      maxSlopeDeg: tnum("Te steil om te lopen", "🧗", 50, 10, 89, 1, "°",
        help("Vanaf deze helling kunnen spelers en vijanden niet meer omhoog lopen (het is dan een muur). Omlaag mag altijd.", "40-55 graden. 50 is een goede start.", "Spelers lopen tegen bergen op → lager. Spelers blijven hangen op kleine heuvels → hoger."),
        { range: [20, 80] }),
      rockTextureRef: { type: "ref", refKind: "terrain_texture", required: false, audience: "client", label: "Rots op steile hellingen",
        ui: ui("🪨", "ref", "terrein"), default: null,
        help: help("Een terreintextuur die vanzelf op steile hellingen komt, zonder verven.", "Kies je rotstextuur uit de Bibliotheek. Leeg = geen rots.", "Rots ook op kleine heuvels → zet de helling voor rots hoger.") },
      rockSlopeDeg: tnum("Rots vanaf helling", "📐", 40, 10, 80, 1, "°",
        help("Vanaf deze helling komt de rotstextuur over de grond.", "35-45 graden.", "Te veel rots → hoger. Bergen nog groen → lager."),
        { range: [20, 70] }),
      scatterSlopeDeg: tnum("Begroeiing tot helling", "🌳", 40, 5, 89, 1, "°",
        help("Bomen, stenen en gras uit Begroeiing komen niet op hellingen die steiler zijn dan dit (en nooit onder water).", "30-45 graden.", "Bomen op de rotswand → lager. Te kale heuvels → hoger."),
        { range: [10, 80] }),
      triBudget: tnum("Driehoeken grond (budget)", "🔺", 60000, 5000, 500000, 1000, "",
        help("Hoeveel driehoeken de grond in beeld mag hebben. De teller in Terrein wordt oranje vanaf 80 % en rood erboven.", "30.000-80.000 voor een oude laptop.", "Game hapert op de laptop → lager zetten en bergen gladder maken."),
        { range: [10000, 200000], more: true }),
      chunkTriBudget: tnum("Driehoeken per vak (budget)", "🟥", 4000, 500, 9000, 100, "",
        help("Hoeveel driehoeken één vak van 64 x 64 m dichtbij mag hebben. Te zware vakken kleuren rood in Terrein.", "2.000-5.000. Vlak = bijna niks, ruige bergen = veel.", "Veel rode vakken → gladstrijken of minder kleine hobbels maken."),
        { range: [1000, 8000], more: true }),
      chunks: { type: "terrainChunks", required: false, audience: "client", label: "Hoogte van de grond (vakken)",
        ui: ui("🗺️", "terrain", "viewport"), default: {},
        help: help("De opgeslagen hoogte van de grond, per vak van 64 x 64 meter.", "Maak je in de editor-tab Terrein en dan Opslaan.", "Grond plat na opslaan → open Terrein, teken opnieuw en druk Opslaan.") },
      paint: { type: "terrainPaint", required: false, audience: "client", label: "Verf van de grond (vakken)",
        ui: ui("🖌️", "terrainPaint", "viewport"), default: {},
        help: help("De opgeslagen verf van de grond: per vak 3 eigen texturen bovenop de grondtextuur.", "Maak je in de editor-tab Terrein met het verfpenseel.", "Verf weg na opslaan → open Terrein, verf opnieuw en druk Opslaan.") }
    }
  },
  // Ronde 2: een textuur om mee te verven (Bibliotheek in de tab Terrein).
  terrain_texture: {
    label: "Terreintextuur",
    plural: "Terreintexturen",
    icon: "🖌️",
    place: "terrein",
    domain: "project",
    idField: "textureId",
    fields: {
      textureId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Textuur-ID",
        ui: ui("🔖", "id", "terrein", { more: true }), default: null, help: HELP_ID("deze terreintextuur") },
      displayName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "terrein"), default: "", help: HELP_NAME("deze terreintextuur") },
      textureAssetId: { type: "asset", assetType: "texture", required: false, maxLength: 160, audience: "client", label: "Plaatje",
        ui: ui("🖼️", "asset", "terrein"), default: null,
        help: help("Het plaatje dat herhaald over de grond komt waar je verft. Leeg = verven met de kleur hieronder.", "Een naadloze (tegelbare) textuur, bijv. gras, zand of rots.", "Je ziet naden in een raster → kies een naadloze textuur.") },
      color: { type: "color", required: false, audience: "client", label: "Kleur (zonder plaatje)",
        ui: ui("🎨", "color", "terrein"), default: null,
        help: help("Verven met een egale kleur in plaats van een plaatje.", "Laat Plaatje leeg en kies een kleur.", "Je ziet het plaatje en niet de kleur → maak Plaatje leeg.") },
      tileSize: tnum("Textuurmaat (meter)", "📐", 4, 0.5, 100, 0.5, "m",
        help("Hoeveel meter één plaatje van deze textuur beslaat.", "2-8 m voor gras en zand, groter voor rots.", "Patroon herhaalt te vaak → groter. Te wazig → kleiner."),
        { range: [1, 30] }),
      stepSurfaceRef: stepSurfaceField("deze textuur", "terrein")
    }
  },
  // Ronde 2: een stempel (hoogteplaatje: wit = hoog). Zelf maken in Terrein, PNG importeren of de startset.
  terrain_stamp: {
    label: "Stempel",
    plural: "Stempels",
    icon: "🗻",
    place: "terrein",
    domain: "project",
    idField: "stampId",
    fields: {
      stampId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Stempel-ID",
        ui: ui("🔖", "id", "terrein", { more: true }), default: null, help: HELP_ID("deze stempel") },
      displayName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "terrein"), default: "", help: HELP_NAME("deze stempel") },
      imageAssetId: { type: "asset", assetType: "image", required: true, maxLength: 160, audience: "client", label: "Hoogteplaatje",
        ui: ui("🖼️", "asset", "terrein"), default: null,
        help: help("Een grijs plaatje: wit is hoog, zwart is laag.", "PNG, liefst 16-bit (uit Blender of een heightmap-site).", "Trapjes in de berg → gebruik een 16-bit PNG of maak hem zelf in Terrein.") },
      size: tnum("Grootte", "↔️", 64, 2, 2000, 1, "m",
        help("Hoe breed de stempel standaard op de grond komt.", "20-200 m.", "Berg te klein → groter. Past niet in de wereld → kleiner."),
        { range: [4, 300] }),
      height: tnum("Hoogte", "↕️", 20, -300, 300, 0.5, "m",
        help("Hoe hoog wit wordt (negatief = een kuil of dal).", "5-40 m voor heuvels en bergen.", "Te steil om op te lopen → lager of groter maken."),
        { range: [-50, 100] })
    }
  },
  // Ronde 3: water is een los, plat vlak met één hoogte. Trekken en verslepen doe je in Terrein > Water.
  terrain_water: {
    label: "Water",
    plural: "Water",
    icon: "🌊",
    place: "terrein",
    domain: "project",
    idField: "waterId",
    fields: {
      waterId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Water-ID",
        ui: ui("🔖", "id", "terrein", { more: true }), default: null, help: HELP_ID("dit water") },
      displayName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "terrein"), default: "", help: HELP_NAME("dit water") },
      behavior: { type: "select", required: false, options: ["block", "wade", "ice"], audience: "client", label: "Gedrag",
        optionIcons: { block: "🚫", wade: "🚶", ice: "🧊" }, optionLabels: { block: "Niet in", wade: "Doorheen", ice: "IJs" },
        ui: ui("🌊", "select", "terrein"), default: "block",
        help: help("Wat spelers met dit water doen. Niet in: diep water houdt je tegen (de oever kun je op). Doorheen: je loopt over de bodem. IJs: je loopt bovenop.",
          "Niet in voor meren en zee, Doorheen voor een beekje, IJs voor een bevroren vijver.", "Speler loopt door het meer → kies Niet in en zet het water hoger dan de bodem.") },
      height: tnum("Hoogte van het water", "↕️", 0, -300, 300, 0.1, "m",
        help("Hoe hoog het wateroppervlak ligt. Waar de grond hoger is, zie je oever.", "Net onder de rand van je kuil of dal.", "Water staat over de oever → lager. Bodem droog → hoger."),
        { range: [-20, 40] }),
      x: tnum("Midden X", "📍", 0, -2000, 2000, 0.5, "m",
        help("Waar het midden van het water ligt (links-rechts).", "Sleep het water in Terrein > Water.", "Water op de verkeerde plek → sleep het of verander dit getal."), { range: [-250, 250], more: true }),
      z: tnum("Midden Z", "📍", 0, -2000, 2000, 0.5, "m",
        help("Waar het midden van het water ligt (voor-achter).", "Sleep het water in Terrein > Water.", "Water op de verkeerde plek → sleep het of verander dit getal."), { range: [-250, 250], more: true }),
      width: tnum("Breedte", "↔️", 10, 0.5, 2000, 0.5, "m",
        help("Hoe breed het watervlak is.", "Trek het vlak iets groter dan je kuil; de oever ontstaat vanzelf.", "Water steekt buiten de kuil → kleiner of lager."), { range: [1, 200] }),
      depth: tnum("Diepte (lengte)", "↕️", 10, 0.5, 2000, 0.5, "m",
        help("Hoe lang het watervlak is (voor-achter).", "Trek het vlak iets groter dan je kuil.", "Water steekt buiten de kuil → kleiner of lager."), { range: [1, 200] }),
      rotation: tnum("Draaien", "🔄", 0, 0, 359, 1, "°",
        help("Draai het watervlak.", "0 = recht.", "Water staat scheef → zet op 0."), { more: true }),
      color: color("Kleur", "🎨", "#2f6f9f",
        help("De kleur van het water.", "Blauw voor een meer, groenig voor een moeras.", "Water te fel → kies een donkerdere kleur."), { place: "terrein" }),
      opacity: tnum("Doorzichtig", "👻", 0.7, 0.1, 1, 0.05, "",
        help("Hoe goed je de bodem ziet (1 = helemaal niet doorzichtig).", "0.6 tot 0.8.", "Bodem niet te zien → lager."), { range: [0.1, 1], more: true }),
      waves: { type: "boolean", required: false, audience: "client", label: "Golfjes",
        ui: ui("〰️", "toggle", "terrein"), default: true,
        help: help("Kleine golfjes op het water. Uit = alleen een kleur (lichter voor een oude laptop).", "Aan voor meren, uit voor een plas.", "Game hapert bij het water → zet uit.") },
      stepSurfaceRef: stepSurfaceField("dit water (bij Doorheen loop je erdoor)", "terrein", { more: true })
    }
  }
};
