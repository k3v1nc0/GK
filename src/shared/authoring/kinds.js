// F3-E1-T01: canonieke kinds. Alleen data: geen code, geen expressies, geen stille defaults bij read.
// Elk veld heeft een audience: "client" komt in het clientpakket, "server" alleen in het serverpakket.
// Fase 04: region en area (ruimte in integer mm, zie apps/web/public/shared/spatial.js).
// Fase 05: actors, aanvallen, loot en grondstoffen (kinds/actor.js, kinds/combat.js, kinds/loot.js).
// Werkbank Fase 1 (bouwrecept §0b): elke soort heeft een icoon en plek (werkbank of instellingen); elk veld heeft
// ui (icoon, bediening, plek, stap, eenheid), default en help (Ⓘ: waarvoor / goede waarden / probleem → oplossing).
// De Werkbank en Instellingen tekenen zichzelf hieruit. De default wordt alleen gebruikt bij "nieuw", nooit bij lezen.
import { AREA_SHAPES, MAX_WORLD_MM, polygonProblem } from "../../../apps/web/public/shared/spatial.js";
import { LEVEL_LIMIT, XP_CURVE_MAX_POINTS } from "../../../apps/web/public/shared/level-math.js";
import { ACTOR_KINDS } from "./kinds/actor.js";
import { COMBAT_KINDS } from "./kinds/combat.js";
import { LOOT_ENTRY_KEYS, LOOT_KINDS } from "./kinds/loot.js";
import { HELP_ID, HELP_NAME, help, ui } from "./kinds/ui.js";
import { ITEM_LIGHT_DEFAULTS, lightFields } from "./kinds/light-fields.js";
import { WORLD_KINDS } from "./kinds/world.js";
import { CAMERA_FIELDS } from "./kinds/camera.js";
import { GAME_KINDS } from "./kinds/game.js";
import { NETWORK_KINDS } from "./kinds/network.js";
import { WATER_WALK_KINDS } from "./kinds/water-walk.js";
import { PARTY_KINDS } from "./kinds/party.js";
import { CHAT_KINDS } from "./kinds/chat.js";
import { BALANCE_KINDS } from "./kinds/balance.js";
import { ECONOMY_KINDS } from "./kinds/economy.js";
import { TRADE_KINDS } from "./kinds/trade.js";
import { PORTAL_KINDS } from "./kinds/portal.js";
import { AUDIO_KINDS, pickupSoundField } from "./kinds/audio.js";
import { DOORWAY_KINDS } from "./kinds/doorway.js";
import { PROFESSION_KINDS, itemProfessionFields } from "./kinds/profession.js";
import { effectFields } from "./kinds/effect-fields.js";
import { ATTACH_POINTS, ATTACH_POINT_KEYS, WEAR_POINT } from "../../../apps/web/public/shared/equipment-attach.js";
import { AREA_SETTING_SPECS, AREA_SOORT_ORDER, AREA_SOORTEN, areaSettingsIssues, areaSoort } from "./kinds/area.js";
import { questSpawnsShapeIssues, questStartShapeIssues, questStepsShapeIssues } from "../../../apps/web/public/shared/quest-graph.js";

const ID_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;
const ASSET_PATTERN = /^[A-Za-z0-9_.:-]+$/;
const TAG_PATTERN = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;

export const KIND_SCHEMA_VERSION = 1;

const MM = { min: -MAX_WORLD_MM, max: MAX_WORLD_MM };
const SHAPE_HELP = help(
  "De vorm op de grond: sleep de hoeken en randen in de 3D-view.",
  "Rechthoek voor de meeste plekken, cirkel voor een open plek, punten voor een grillige rand.",
  "Vorm klopt niet → sleep de hoekpunten in de 3D-view tot hij past."
);
const mmField = (label, required, icon = "📐") => ({ type: "integer", required, min: MM.min, max: MM.max, audience: "client", label,
  ui: ui(icon, "slider", "viewport", { step: 100, unit: "m", scale: 1000 }), default: null, help: SHAPE_HELP });
const INDOOR_GROUP = "🏠 Binnen";
const MUSIC_HELP = help(
  "De muziek die speelt zolang je hier bent.",
  "Sleep een muziekstuk uit de Bibliotheek op dit vak. Rustige muziek voor dorpen.",
  "Muziek te hard → maak het bestand zachter. Geen muziek → controleer of het bestand mp3/ogg is."
);
const shapeSelect = (label) => ({ type: "select", required: true, options: AREA_SHAPES.slice(),
  optionIcons: { box: "⬛", cylinder: "⚪", polygon: "🔷" }, optionLabels: { box: "Rechthoek", cylinder: "Cirkel", polygon: "Punten" },
  audience: "client", label, ui: ui("🔷", "select", "werkbank"), default: "box", help: SHAPE_HELP });
const regionRef = { type: "ref", refKind: "region", required: true, audience: "client", label: "Gebied",
  ui: ui("🗺️", "ref", "viewport", { more: true }), default: null,
  help: help("In welk gebied dit ligt.", "Wordt vanzelf gekozen als je het in de 3D-view tekent.", "Melding 'buiten gebied' → teken het binnen een gebied.") };

const USE_GROUP = "✨ Gebruiken: eten, drinken en effect";
// Uitrusting U1a (25-11): hoe een item aan het lichaam hangt. Afstellen met 🧍 Passen in de 3D-view (G/R/T).
const BODY_GROUP = "👕 Aan het lichaam";
const bodyMove = (label, icon, axis) => ({ type: "number", required: false, min: -2, max: 2, audience: "client", label,
  ui: ui(icon, "slider", "werkbank", { step: 0.005, unit: "m", range: [-0.5, 0.5], group: BODY_GROUP }), default: 0,
  help: help("Schuift het item " + axis + " ten opzichte van het punt op het lichaam (de " + axis + " pijl bij 🧍 Passen).", "Meestal een paar cm. Makkelijkst: 🧍 Passen en dan G.", "Item zweeft naast de hand → zet terug op 0 of pas opnieuw.") });
const bodyTurn = (label, icon, axis) => ({ type: "number", required: false, min: 0, max: 360, audience: "client", label,
  ui: ui(icon, "slider", "werkbank", { step: 1, unit: "°", group: BODY_GROUP }), default: 0,
  help: help("Draait het item om de " + axis + " pijl van het punt op het lichaam.", "0, 90, 180 of 270 is vaak genoeg. Makkelijkst: 🧍 Passen en dan R.", "Item staat de verkeerde kant op → draai 90° of pas opnieuw.") });

export const CANONICAL_KINDS = {
  project_settings: {
    label: "Project",
    icon: "🎮",
    place: "instellingen",
    singleton: true,
    domain: "project",
    fields: {
      gameName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam van de game",
        ui: ui("🎮", "text", "instellingen"), default: "",
        help: help("De naam van je game, bovenaan in de game en bij inloggen.", "Kort en herkenbaar, bijv. \"GK\".", "Oude naam in de game → klik SAVE TO GAME.") },
      motd: { type: "text", required: false, maxLength: 200, audience: "client", label: "Welkomsttekst",
        ui: ui("👋", "text", "instellingen"), default: null,
        help: help("Het berichtje dat spelers zien als ze binnenkomen.", "Eén korte zin, bijv. \"Welkom! Praat met de smid.\"", "Niemand leest het → maak het korter.") },
      // Fase 05: de aanval die een speler gebruikt tegen canonieke vijanden (geen hardcoded ability.basic_attack).
      // Klassen (29-10): de aanval van de speler staat nu per klasse (Instellingen > Klassen), niet meer hier.
      // Klassen (29-10): de levelregels gelden voor alle klassen samen (stonden eerst op de kaart Speler).
      xpPerLevel: { type: "integer", required: false, min: 10, max: 1000000, audience: "client", label: "XP per level",
        ui: ui("⭐", "slider", "instellingen", { step: 10, range: [10, 5000], hideWhen: "xpCurve" }), default: 100,
        help: help("Hoeveel XP je nodig hebt voor elk volgend level (alle klassen). Zodra je in de grafiek hieronder punten zet, geldt de grafiek.", "100 aan het begin.", "Spelers stijgen te snel → hoger.") },
      maxLevel: { type: "integer", required: false, min: 1, max: 500, audience: "client", label: "Hoogste level",
        ui: ui("🏆", "slider", "instellingen", { step: 1, range: [1, 100] }), default: 50,
        help: help("Het hoogste level dat een character kan halen.", "20 tot 60.", "Spelers zitten vast op het hoogste level → hoger.") },
      // Fase 6: de XP-curve als grafiek. Elk punt is [level, XP die dat level kost]; ertussen loopt de lijn recht.
      // Leeg = overal "XP per level". Characters houden hun XP; hun level volgt de nieuwe lijn.
      xpCurve: { type: "pointList", required: false, minItems: 2, maxItems: XP_CURVE_MAX_POINTS, min: 1, max: 100000000, audience: "client", label: "XP-grafiek",
        ui: ui("📈", "curve", "instellingen"), default: null,
        help: help("Hoeveel XP elk level kost, als lijn. Links de eerste levels, rechts het hoogste level. Sleep een punt omhoog om die levels langer te laten duren.", "Laag beginnen en langzaam oplopen: bijv. level 1 kost 100 XP, level 10 kost 600 en level 50 kost 5.000. Klik op de lijn voor een extra punt.", "Spelers zijn in een uur op het hoogste level → sleep de punten rechts omhoog. Characters houden hun XP; hun level past zich aan.") },
      // Camera-keuze (Kevin 19-11): top-down of third-person, met alle camera-instellingen (kinds/camera.js).
      ...CAMERA_FIELDS
    }
  },
  item_definition: {
    label: "Item",
    plural: "Items",
    icon: "🎒",
    place: "werkbank",
    singleton: false,
    domain: "items",
    idField: "itemId",
    fields: {
      itemId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Item-ID",
        ui: ui("🔖", "id", "werkbank", { more: true }), default: null, help: HELP_ID("dit item") },
      displayName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "werkbank"), default: "", help: HELP_NAME("dit item") },
      category: { type: "select", required: true, options: ["material", "consumable", "equipment", "quest", "misc", "custom"],
        optionIcons: { material: "🪵", consumable: "🍞", equipment: "🗡️", quest: "📜", misc: "📦", custom: "✨" },
        optionLabels: { material: "Materiaal", consumable: "Eten/drinken", equipment: "Uitrusting", quest: "Quest", misc: "Overig", custom: "Eigen" },
        audience: "client", label: "Soort", ui: ui("🗂️", "select", "werkbank"), default: "material",
        help: help("Wat voor ding dit is; bepaalt het filtertabje in de tas.", "Eten = Eten/drinken, zwaard = Uitrusting, erts = Materiaal.", "Item staat in het verkeerde tas-tabje → kies een andere soort.") },
      rarity: { type: "select", required: true, options: ["common", "uncommon", "rare", "epic", "legendary", "quest", "custom"],
        optionIcons: { common: "⚪", uncommon: "🟢", rare: "🔵", epic: "🟣", legendary: "🟠", quest: "🟡", custom: "✨" },
        optionLabels: { common: "Gewoon", uncommon: "Ongewoon", rare: "Zeldzaam", epic: "Episch", legendary: "Legendarisch", quest: "Quest", custom: "Eigen" },
        audience: "client", label: "Zeldzaamheid", ui: ui("💎", "select", "werkbank"), default: "common",
        help: help("Hoe bijzonder het item is; geeft de rand in de tas een kleur.", "Meeste items Gewoon; maar een paar Zeldzaam of hoger.", "Alles lijkt bijzonder → zet meer items op Gewoon.") },
      stackable: { type: "boolean", required: true, audience: "client", label: "Stapelbaar",
        ui: ui("📚", "toggle", "werkbank"), default: true,
        help: help("Kunnen meer van dit item in één vakje?", "Aan voor erts, eten en pijlen. Uit voor wapens en kleding.", "Uitrusting gaat niet op stapel → zet Stapelbaar uit.") },
      stackLimit: { type: "integer", required: true, min: 1, max: 1000000, audience: "client", label: "Max. op stapel",
        ui: ui("🔢", "slider", "werkbank", { step: 1, range: [1, 999], more: true }), default: 99,
        help: help("Hoeveel er maximaal in één vakje passen.", "20-99 voor grondstoffen, 1 voor uitrusting.", "Tas raakt snel vol → hoger.") },
      bindPolicy: { type: "select", required: false, options: ["unbound", "bind_on_pickup", "bind_on_equip", "character_bound", "account_bound", "quest_bound"],
        optionIcons: { unbound: "🔓", bind_on_pickup: "✋", bind_on_equip: "🧥", character_bound: "🧍", account_bound: "👤", quest_bound: "📜" },
        optionLabels: { unbound: "Vrij", bind_on_pickup: "Vast bij oppakken", bind_on_equip: "Vast bij aantrekken", character_bound: "Vast aan character", account_bound: "Vast aan account", quest_bound: "Vast aan quest" },
        audience: "client", label: "Binding", ui: ui("🔗", "select", "werkbank", { more: true }), default: null,
        help: help("Mag een speler dit item aan een ander geven?", "Vrij voor de meeste dingen; Vast bij oppakken voor beloningen.", "Spelers verhandelen beloningen → kies Vast bij oppakken.") },
      tradable: { type: "boolean", required: false, audience: "client", label: "Verhandelbaar",
        ui: ui("🤝", "toggle", "werkbank", { more: true }), default: true,
        help: help("Mag het item verhandeld of verkocht worden?", "Aan voor gewone items, uit voor questitems.", "Questitem belandt op de markt → zet dit uit.") },
      questItem: { type: "boolean", required: false, audience: "client", label: "Questitem",
        ui: ui("📜", "toggle", "werkbank", { more: true }), default: false,
        help: help("Is dit een item dat alleen voor een quest is? Dan staat het in het tas-vak 🔑 Quest, kun je het niet weggooien of verkopen en gaat het weg als de quest klaar is.", "Aan voor brieven, sleutels en bewijsstukken.", "Questitem kan weggegooid worden → zet dit aan.") },
      // Quest Builder stap 4: zoals in ESO/WoW kun je een uniek item maar 1× bij je hebben.
      unique: { type: "boolean", required: false, audience: "client", label: "Uniek (max 1)",
        ui: ui("1️⃣", "toggle", "werkbank", { more: true }), default: false,
        help: help("Een speler kan hier maar 1 van hebben. Oppakken, buit en kopen geven er niet nog een.", "Aan voor een brief die een quest start, een sleutel of een bijzonder bewijsstuk.", "Spelers hebben er meer dan 1 → zet dit aan.") },
      iconAssetId: { type: "asset", assetType: "image", required: false, maxLength: 160, audience: "client", label: "Eigen icoon",
        ui: ui("🖼️", "asset", "werkbank", { more: true }), default: null,
        help: help("Een eigen plaatje voor in de tas. Leeg = het plaatje van het 3D-model.", "Meestal leeg laten; vierkant plaatje van 64-128 px als je toch wilt.", "Icoon ziet er wazig uit → gebruik een groter plaatje.") },
      worldModelAssetId: { type: "asset", assetType: "model", required: false, maxLength: 160, audience: "client", label: "Model",
        ui: ui("🧊", "asset", "werkbank"), default: null,
        help: help("Het 3D-model als het item op de grond ligt (en het plaatje in de tas).", "Sleep een model uit de Bibliotheek op dit vak.", "Item onzichtbaar op de grond → sleep hier een model op.") },
      modelScaleBp: { type: "integer", required: false, min: 100, max: 100000, audience: "client", label: "Grootte op de grond",
        ui: ui("📏", "slider", "werkbank", { step: 100, unit: "%", scale: 100, range: [1000, 40000], more: true }), default: 10000,
        help: help("Hoe groot het item op de grond ligt.", "100 % = zoals het model is gemaakt. Een stuk vlees naast een speler van 1,5 m: ongeveer 20-30 cm.", "Item te klein of te groot → schuif naar rechts (groter) of links (kleiner).") },
      tags: { type: "tagList", required: false, maxItems: 32, audience: "client", label: "Labels",
        ui: ui("🏷️", "tags", "werkbank", { more: true }), default: null,
        help: help("Extra labels waar regels naar kunnen kijken (bijv. 'vis', 'ijzer').", "Kleine letters, kort. Een paar per item is genoeg.", "Label werkt niet → controleer de spelling (alleen a-z, 0-9, _ . : -).") },
      vendorValue: { type: "integer", required: false, min: 0, max: 100000000000, audience: "server", label: "Verkoopwaarde",
        ui: ui("🪙", "slider", "werkbank", { step: 1, range: [0, 1000] }), default: 0,
        help: help("Hoeveel een winkel je ervoor betaalt.", "1-10 voor gewone spullen, meer voor zeldzame.", "Spelers worden te snel rijk → lager.") },
      // Fase 05 (F5-E2-T04): uitrusting. Het slot komt uit de bestaande slotlijst (Nodes); bonussen tellen mee in gevechten.
      equipSlot: { type: "id", required: false, maxLength: 120, audience: "client", label: "Uitrustingsplek",
        ui: ui("⛑️", "select", "werkbank", { optionsFrom: "equipmentSlots" }), default: null,
        help: help("Waar je het aantrekt (hoofd, hand...). Leeg = geen uitrusting.", "Alleen invullen voor wapens en kleding. Met een plek krijgt het in de tas de knop Uitrusten (en stapelt het niet).", "Geen knop Uitrusten in de tas → kies hier een plek.") },
      attackPowerBonus: { type: "integer", required: false, min: 0, max: 1000000, audience: "client", label: "Extra kracht",
        ui: ui("💪", "slider", "werkbank", { step: 1, range: [0, 100], more: true }), default: 0,
        help: help("Hoeveel harder je slaat als je dit draagt.", "1-5 voor de eerste wapens.", "Wapen maakt geen verschil → hoger.") },
      armorBonus: { type: "integer", required: false, min: 0, max: 1000000, audience: "client", label: "Extra pantser",
        ui: ui("🛡️", "slider", "werkbank", { step: 1, range: [0, 100], more: true }), default: 0,
        help: help("Hoeveel minder schade je krijgt als je dit draagt.", "1-5 voor de eerste kleding.", "Spelers onkwetsbaar → lager.") },
      // Fase 6: uitrusting vanaf een level. Onder dat level kun je het niet aandoen; tegen een vijand van een lager level
      // telt de bonus naar verhouding (schaling, Instellingen > Genezen en effecten).
      requiredLevel: { type: "integer", required: false, min: 1, max: LEVEL_LIMIT, audience: "client", label: "Vanaf level",
        ui: ui("🎚️", "slider", "werkbank", { step: 1, range: [1, 100], more: true }), default: 1,
        help: help("Vanaf welk level je dit kunt aandoen. Staat schaling aan, dan telt de bonus tegen een vijand van een lager level maar voor een deel (een zwaard vanaf level 10 telt tegen een level-5 vijand voor de helft).", "1 voor de eerste spullen; daarna het level van het gebied waar je het vindt.", "Beginners lopen met het sterkste zwaard → zet hier een hoger level.") },
      // Uitrusting U1a (25-11): het blok 👕 Aan het lichaam. Leeg model = het model op de grond. Het punt komt vanzelf
      // uit de uitrustingsplek (wapenhand = rechterhand, andere hand = linkerhand). De game toont het vanaf U1b.
      bodyModelAssetId: { type: "asset", assetType: "model", required: false, maxLength: 160, audience: "client", label: "Model in de hand",
        ui: ui("🗡️", "asset", "werkbank", { group: BODY_GROUP }), default: null,
        help: help("Het 3D-model als je het item draagt (in de hand, op de rug of als harnasstuk op het lijf). Leeg = hetzelfde model als op de grond. Een harnasstuk is een glb met het stuk en het skelet van het lijf (zelfde botnamen).", "Wapens: meestal leeg laten. Harnas: het stuk uit Blender (bijv. Man_IJzer_Borst.glb).", "Je ziet het verkeerde model → sleep hier een ander model op.") },
      bodyPoint: { type: "select", required: false, options: ["auto"].concat(ATTACH_POINT_KEYS, [WEAR_POINT]),
        optionIcons: Object.assign({ auto: "✨", [WEAR_POINT]: "🦺" }, Object.fromEntries(ATTACH_POINTS.map((point) => [point.key, point.icon]))),
        optionLabels: Object.assign({ auto: "Vanzelf (uit de plek)", [WEAR_POINT]: "Op het lijf (harnas, buigt mee)" }, Object.fromEntries(ATTACH_POINTS.map((point) => [point.key, point.name]))),
        audience: "client", label: "Waar op het lichaam", ui: ui("📍", "select", "werkbank", { group: BODY_GROUP }), default: "auto",
        help: help("Aan welk punt van het lichaam het item hangt. Vanzelf: wapenhand = rechterhand, andere hand = linkerhand; hoofd, borst, handen, benen en voeten = op het lijf (buigt mee met het skelet).", "Vanzelf, behalve voor iets op de rug of de heup.", "Item zit in de verkeerde hand → kies hier de andere hand. Harnas zweeft of staat stil → het model mist het skelet.") },
      // U3 (30-11): welke stukken van het lijf weg moeten als je dit harnasstuk draagt (anders prikt het lijf erdoor).
      bodyHides: { type: "tagList", required: false, maxItems: 16, audience: "client", label: "Verbergt van het lijf",
        ui: ui("🙈", "tags", "werkbank", { group: BODY_GROUP }), default: null,
        help: help("Welke stukken van het lijf verdwijnen als je dit draagt. Het woord na de laatste _ in Blender telt: borst verbergt Man_Borst en Vrouw_Borst.", "Klik de stukken aan bij 🧍 Passen. Borstharnas: borst. Handschoenen: handen. Een helm meestal niets.", "Het lijf prikt door het harnas → zet dat stuk hier aan. Er zit een gat → zet het stuk uit.") },
      // Kostuum K1 (Kevin 11-12): een outfit verbergt het harnas op borst, handen, benen en voeten (telt wel mee).
      // K1b: de kap zit in dezelfde glb als los object (naam eindigt op _Kap). Kap op = haar en het vak Hoofd (helm, muts)
      // weg; knop Hoofddeksel tonen (C) uit = de kap weg. De naam van het veld (outfitHidesHead) is van K1 gebleven.
      outfitHidesHead: { type: "boolean", required: false, audience: "client", label: "Heeft een kap (object _Kap)",
        ui: ui("🧢", "toggle", "werkbank", { group: BODY_GROUP, when: { key: "equipSlot", is: ["equipment_slot.outfit"] } }), default: false,
        help: help("Alleen voor een outfit. Aan = de outfit heeft een kap: een los object in hetzelfde glb-bestand waarvan de naam eindigt op _Kap (bijv. Bakker_Kap). Met de kap op gaan het haar en de helm of muts uit het vak Hoofd weg; het gezicht blijft. Zet de speler in C Hoofddeksel tonen uit, dan gaat alleen de kap af en is het haar terug.",
          "Uit voor een outfit zonder kap (dan kun je er een muts of helm bij dragen). Aan voor een outfit met kap of capuchon.",
          "Haar prikt door de kap → zet dit aan. Kap gaat niet af met de knop → het object in Blender moet op _Kap eindigen.") },
      bodyX: bodyMove("Schuiven (X)", "🔴", "rode"),
      bodyY: bodyMove("Schuiven (Y)", "🟢", "groene"),
      bodyZ: bodyMove("Schuiven (Z)", "🔵", "blauwe"),
      bodyRotX: bodyTurn("Draaien (X)", "🔴", "rode"),
      bodyRotY: bodyTurn("Draaien (Y)", "🟢", "groene"),
      bodyRotZ: bodyTurn("Draaien (Z)", "🔵", "blauwe"),
      bodyScaleBp: { type: "integer", required: false, min: 100, max: 100000, audience: "client", label: "Grootte aan het lichaam",
        ui: ui("📏", "slider", "werkbank", { step: 100, unit: "%", scale: 100, range: [1000, 40000], group: BODY_GROUP }), default: 10000,
        help: help("Hoe groot het item is als je het draagt. 100 % = zoals het model is gemaakt.", "Een zwaard is ongeveer 1 m, een schild 50-70 cm. Makkelijkst: 🧍 Passen en dan T.", "Wapen veel te groot of te klein in de hand → schuif hier of druk T bij 🧍 Passen.") },
      // U4 (Kevin 1-12): kleur op het lichaam. Eén model voor veel items: ijzer, staal en goud zijn hetzelfde model met een
      // andere kleur (elk gemaakt bij de smid met een eigen recept, Fase 9). De game kleurt een gedeelde kopie van het materiaal.
      bodyTintOn: { type: "select", required: false, options: ["none", "metal", "all"],
        optionIcons: { none: "⬜", metal: "🪙", all: "🎨" },
        optionLabels: { none: "Niet kleuren (kleur uit Blender)", metal: "Alleen metaal (Metallic in Blender)", all: "Het hele stuk" },
        audience: "client", label: "Kleuren", ui: ui("🎨", "select", "werkbank", { group: BODY_GROUP }), default: "none",
        help: help("Kleurt het item: het model als je het draagt, het Model op de grond en het plaatje in de tas (een eigen icoon niet). Het asset zelf blijft zoals het is. Zo maak je met 1 model meerdere items: een ijzeren en een stalen borst met dezelfde vorm en een andere kleur. Alleen metaal: leer en stof houden hun eigen kleur.", "Alleen metaal. Geef het metaal in Blender een eigen materiaal met Metallic op 1 en een lichtgrijze kleur.", "Het leer kleurt mee → kies Alleen metaal en geef het metaal in Blender een eigen materiaal. Er kleurt niets → Metallic in Blender staat onder 0,5.") },
      bodyTint: { type: "color", required: false, audience: "client", label: "Kleur van het item",
        ui: ui("🖌️", "color", "werkbank", { group: BODY_GROUP, when: { key: "bodyTintOn", is: ["metal", "all"] } }), default: "#c8d2dc",
        help: help("De kleur die over het model gaat. Hij mengt met de kleur uit Blender, dus het werkt het mooist op licht grijs of wit metaal.", "Staal licht blauwgrijs (#c8d2dc), ijzer donkergrijs (#8a8a8a), brons oranjebruin (#c08040), goud geel (#ffc845).", "Te donker → maak het metaal in Blender lichter of kies een lichtere kleur. Te glimmend of te dof → Instellingen > Zon en schaduw > Metaal.") },
      bodyTintPct: { type: "integer", required: false, min: 0, max: 100, audience: "client", label: "Sterkte van de kleur",
        ui: ui("💧", "slider", "werkbank", { step: 5, unit: "%", range: [0, 100], group: BODY_GROUP, more: true, when: { key: "bodyTintOn", is: ["metal", "all"] } }), default: 100,
        help: help("Hoeveel van de kleur over het model gaat. 100 % = de hele kleur, 50 % = half de kleur uit Blender.", "100 %. Lager als het model al een mooie textuur heeft die je wilt blijven zien.", "De textuur verdwijnt onder de kleur → lager. Je ziet de kleur nauwelijks → hoger.") },
      // L3 (26-11): een fakkel of lantaarn die licht geeft in de hand; dezelfde velden als 💡 Licht op een model.
      ...lightFields("dit item", ITEM_LIGHT_DEFAULTS, true),
      pickupSoundRef: pickupSoundField("werkbank"),
      // Stap 4 (HUD): eten en drinken. Met een waarde boven 0 krijgt het item in de tas de knop Gebruiken.
      // Healing (2-11): alles over gebruiken staat samen in het uitklapblok "Gebruiken" onderaan het item.
      healAmount: { type: "integer", required: false, min: 0, max: 1000000, audience: "client", label: "Geneest meteen",
        ui: ui("💚", "slider", "werkbank", { step: 1, range: [0, 200], group: USE_GROUP }), default: 0,
        help: help("Hoeveel levens je meteen terugkrijgt als je dit gebruikt.", "10-30 voor brood en drankjes. 0 = niet meteen genezen (een effect hieronder mag wel).", "Geen knop Gebruiken in de tas → zet hier meer dan 0 of geef het item een effect.") },
      useCooldownS: { type: "integer", required: false, min: 0, max: 86400, audience: "client", label: "Wachttijd",
        ui: ui("⏱️", "slider", "werkbank", { step: 1, range: [0, 300], unit: "s", group: USE_GROUP }), default: 0,
        help: help("Hoe lang je moet wachten voor je dit item nog eens kunt gebruiken. Je ziet de tijd in de tas.", "10-30 s voor drankjes, 0 voor gewoon eten.", "Spelers drinken 20 drankjes in een gevecht → langer.") },
      ...effectFields(USE_GROUP, { unit: "min", what: "het item" }),
      ...itemProfessionFields()
    }
  },
  pickup: {
    label: "Pickup",
    icon: "✨",
    place: "werkbank",
    singleton: false,
    domain: "pickups",
    idField: "pickupId",
    fields: {
      pickupId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Pickup-ID",
        ui: ui("🔖", "id", "werkbank", { more: true }), default: null, help: HELP_ID("deze pickup") },
      itemRef: { type: "ref", refKind: "item_definition", required: true, audience: "client", label: "Item",
        ui: ui("🎒", "ref", "werkbank"), default: null,
        help: help("Welk item hier op de grond ligt.", "Sleep een item uit de Bibliotheek op dit vak.", "Verkeerd item → sleep een ander item erop.") },
      // Fase 7: er is één wereld, een pickup heeft geen zone meer nodig. Het veld blijft alleen bestaan voor oude kaarten
      // (verborgen: hideWhen op een veld dat altijd gevuld is); de wereldbouwer legt elke pickup in de wereld.
      zoneRef: { type: "id", required: false, maxLength: 120, audience: "client", label: "Zone (oud)",
        ui: ui("🗺️", "select", "viewport", { optionsFrom: "zones", more: true, hideWhen: "pickupId" }), default: null,
        help: help("Oud veld: er is één wereld, een pickup heeft geen zone meer nodig.", "Leeg laten.", "Niets: dit veld doet niets meer.") },
      x: { type: "number", required: true, min: -100000, max: 100000, audience: "client", label: "X",
        ui: ui("↔️", "slider", "viewport", { step: 0.1, unit: "m" }), default: 0,
        help: help("Waar de pickup ligt (links-rechts).", "Sleep het icoon in de 3D-view.", "Ligt in een muur → sleep hem naar een open plek.") },
      y: { type: "number", required: true, min: -1000, max: 10000, audience: "client", label: "Hoogte",
        ui: ui("↕️", "slider", "viewport", { step: 0.1, unit: "m", more: true }), default: 0,
        help: help("Hoe hoog de pickup ligt.", "0 = op de grond.", "Zweeft of zit in de grond → zet op 0.") },
      z: { type: "number", required: true, min: -100000, max: 100000, audience: "client", label: "Z",
        ui: ui("↕️", "slider", "viewport", { step: 0.1, unit: "m" }), default: 0,
        help: help("Waar de pickup ligt (voor-achter).", "Sleep het icoon in de 3D-view.", "Ligt in een muur → sleep hem naar een open plek.") },
      // 9-11: draaien per pickup (R in de 3D-view); de grootte komt van het item (Grootte op de grond).
      rotationY: { type: "number", required: false, min: 0, max: 359, audience: "client", label: "Draaien",
        ui: ui("🔄", "slider", "viewport", { step: 1, unit: "°", more: true }), default: 0,
        help: help("Welke kant de pickup op ligt.", "Klik hem in de 3D-view en druk R, of schuif hier.", "Ligt de verkeerde kant op → draai hem.") },
      // Kevin 9-11: kantelen om de X- en Y-as van de 3D-view (R en dan X of Y). In three.js heet jouw Y-as Z.
      rotationX: { type: "number", required: false, min: 0, max: 359, audience: "client", label: "Kantelen (X)",
        ui: ui("↪️", "slider", "viewport", { step: 1, unit: "°", more: true }), default: 0,
        help: help("Kantelt de pickup om de rode X-as.", "Klik hem in de 3D-view, druk R en dan X. 0 = rechtop; 90 = op zijn kant.", "Staat scheef → zet op 0.") },
      rotationZ: { type: "number", required: false, min: 0, max: 359, audience: "client", label: "Kantelen (Y)",
        ui: ui("↩️", "slider", "viewport", { step: 1, unit: "°", more: true }), default: 0,
        help: help("Kantelt de pickup om de groene Y-as.", "Klik hem in de 3D-view, druk R en dan Y. 0 = rechtop; 90 = op zijn kant.", "Staat scheef → zet op 0.") },
      amount: { type: "integer", required: true, min: 1, max: 9999, audience: "server", label: "Aantal",
        ui: ui("🔢", "slider", "werkbank", { step: 1, range: [1, 50] }), default: 1,
        help: help("Hoeveel je krijgt als je hem oppakt.", "1 tot 5 stuks.", "Spelers hebben te snel genoeg → lager.") },
      respawnPolicyRef: { type: "id", required: false, maxLength: 120, audience: "server", label: "Terugkomen",
        ui: ui("⏳", "select", "werkbank", { optionsFrom: "respawnPolicies" }), default: null,
        help: help("Hoe snel de pickup terugkomt nadat iemand hem pakt (bij Ieder zijn eigen: voor die speler).", "Kies uit de lijst; leeg = Snel (30 s - 1 min). Nooit terug: zet Oppakken op Ieder 1×.", "Komt te snel terug → kies Langzaam of Zeldzaam.") },
      // Quest Builder stap 4: een quest-object is per speler (ESO/WoW): iedereen pakt zijn eigen, of ieder maar 1×.
      claimMode: { type: "select", required: false, options: ["shared", "personal", "once"], optionIcons: { shared: "🌍", personal: "🧍", once: "1️⃣" },
        optionLabels: { shared: "Gedeeld: één voor iedereen", personal: "Ieder zijn eigen", once: "Ieder 1× (komt niet terug)" }, audience: "server", label: "Oppakken",
        ui: ui("🫳", "select", "werkbank"), default: "shared",
        help: help("Wie hem kan pakken. Gedeeld: wie het eerst komt; daarna is hij voor iedereen weg tot hij terugkomt. Ieder zijn eigen: voor jou weg, anderen zien hem nog. Ieder 1×: elke speler kan hem precies één keer pakken.", "Gedeeld voor gewone spullen; Ieder 1× voor een brief of sleutel voor een quest.", "Spelers pakken hem voor elkaar weg → kies Ieder zijn eigen of Ieder 1×.") }
    }
  },
  // F4-E1-T02: een Region is een exclusieve rechthoek in world-mm. Regions overlappen nooit (half-open grenzen).
  region: {
    label: "Gebied",
    icon: "🗺️",
    place: "werkbank",
    singleton: false,
    domain: "world",
    idField: "regionId",
    fields: {
      regionId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Gebied-ID",
        ui: ui("🔖", "id", "werkbank", { more: true }), default: null, help: HELP_ID("dit gebied") },
      displayName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "werkbank"), default: "", help: HELP_NAME("dit gebied") },
      minXMm: mmField("Links", true, "⬅️"),
      maxXMm: mmField("Rechts", true, "➡️"),
      minZMm: mmField("Voor", true, "⬆️"),
      maxZMm: mmField("Achter", true, "⬇️"),
      musicAssetId: { type: "asset", assetType: "audio", required: false, maxLength: 160, audience: "client", label: "Muziek",
        ui: ui("🎵", "asset", "werkbank"), default: null, help: MUSIC_HELP },
      // F4-E3-T03: expliciete koppeling met een oude zone uit Nodes (alleen voor het parityrapport).
      legacyZoneRef: { type: "text", required: false, maxLength: 120, audience: "server", label: "Oude zone",
        ui: ui("🕰️", "text", "werkbank", { more: true }), default: null,
        help: help("Welke oude zone uit Nodes hier hoorde (alleen voor het verhuisrapport).", "Laat staan zoals het is.", "Verhuisrapport mist een zone → vul de oude zonenaam in.") }
    }
  },
  // F4-E1-T02: een Area is een betekenisvorm binnen precies één Region: box, cylinder of polygon. Areas mogen overlappen.
  area: {
    label: "Vlak",
    icon: "🔷",
    place: "werkbank",
    singleton: false,
    domain: "world",
    idField: "areaId",
    fields: {
      areaId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Vlak-ID",
        ui: ui("🔖", "id", "werkbank", { more: true }), default: null, help: HELP_ID("dit deelgebied") },
      displayName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "werkbank"), default: "", help: HELP_NAME("dit deelgebied") },
      // Ombouw stap 2: één Area tool voor alle vlakken en lijnen. Leeg = deelgebied (zo maakte Fase 04 ze).
      soort: { type: "select", required: false, options: AREA_SOORT_ORDER.slice(), audience: "client", label: "Soort",
        optionIcons: Object.fromEntries(AREA_SOORT_ORDER.map((key) => [key, AREA_SOORTEN[key].icon])),
        optionLabels: Object.fromEntries(AREA_SOORT_ORDER.map((key) => [key, AREA_SOORTEN[key].label])),
        ui: ui("🧩", "select", "werkbank"), default: null,
        help: help("Wat dit vlak is: begroeiing, weg, blokkade, muur (een kamer met muren rondom), loopvlak, deelgebied of questgebied (voor quests).", "Kies het icoon; de punten blijven staan als je wisselt.", "Verkeerde soort → klik een ander icoon; zet daarna de instellingen opnieuw.") },
      settings: { type: "areaSettings", required: false, audience: "client", label: "Instellingen", soorten: AREA_SETTING_SPECS,
        ui: ui("🎛️", "areaSettings", "werkbank"), default: null,
        help: help("De instellingen die bij deze soort horen (textuur, modellen, breedte).", "Begin met de velden in beeld; de rest staat onder ⚙️ meer.", "Ziet er raar uit → zet een veld terug op de standaard.") },
      regionRef: Object.assign({}, regionRef, { required: false, ui: ui("🗺️", "ref", "viewport", { more: true, soorten: ["deelgebied"] }) }),
      shape: Object.assign(shapeSelect("Vorm"), { required: false, ui: ui("🔷", "select", "werkbank", { soorten: ["deelgebied"] }) }),
      minXMm: mmField("Links", false, "⬅️"),
      maxXMm: mmField("Rechts", false, "➡️"),
      minZMm: mmField("Voor", false, "⬆️"),
      maxZMm: mmField("Achter", false, "⬇️"),
      centerXMm: mmField("Midden X", false, "🎯"),
      centerZMm: mmField("Midden Z", false, "🎯"),
      radiusMm: { type: "integer", required: false, min: 1000, max: MAX_WORLD_MM, audience: "client", label: "Straal",
        ui: ui("⭕", "slider", "viewport", { step: 100, unit: "m", scale: 1000, range: [1000, 100000] }), default: null, help: SHAPE_HELP },
      // Een 🛣️ Weg (het hele wegennet) mag tot 4096 punten; andere vlakken blijven op 512 (areaShapeIssues).
      pointsMm: { type: "pointList", required: false, minItems: 2, maxItems: 4096, allowHeight: true, min: MM.min, max: MM.max, audience: "client", label: "Punten",
        ui: ui("🔷", "points", "viewport"), default: null, help: SHAPE_HELP },
      // 🛣️ Weg (8-11): welk punt met welk punt verbonden is ([punt, punt]); zonder = punten op een rij.
      links: { type: "linkList", required: false, maxItems: 8192, audience: "client", label: "Lijnen",
        ui: ui("〰️", "points", "viewport", { soorten: ["pad", "muur"] }), default: null,
        help: help("De lijnen van het wegennet: welk punt aan welk punt vastzit. Aan één punt kunnen zoveel lijnen als je wilt.",
          "Teken in de 3D-view: F = punt of lijn erbij, twee punten kiezen + F = vastmaken.", "Een stuk weg zit nergens aan vast → kies een punt van dat stuk en een punt van de weg en druk F.") },
      // Alleen de server kiest de Area bij overlap; de client hoeft de prioriteit niet te kennen.
      priority: { type: "integer", required: false, min: 0, max: 100, audience: "server", label: "Voorrang",
        ui: ui("🥇", "slider", "werkbank", { step: 1, more: true, soorten: ["deelgebied"] }), default: 0,
        help: help("Welk deelgebied wint als twee elkaar overlappen.", "0 voor gewone plekken; hoger voor een klein plekje binnen een groter gebied.", "Verkeerde muziek op een overlap → geef het kleine gebied meer voorrang.") },
      musicAssetId: { type: "asset", assetType: "audio", required: false, maxLength: 160, audience: "client", label: "Muziek",
        ui: ui("🎵", "asset", "werkbank", { soorten: ["deelgebied"] }), default: null, help: MUSIC_HELP },
      // Werkbank Fase 10 (10b): bij binnenkomst zie je de naam groot in beeld, met deze ene zin eronder.
      enterText: { type: "text", required: false, maxLength: 140, audience: "client", label: "Zin bij binnenkomst",
        ui: ui("📜", "text", "werkbank", { soorten: ["deelgebied"] }), default: "",
        help: help("Eén korte zin die de speler ziet als hij dit deelgebied binnenloopt, onder de naam.", "Bijv. \"Hier hangt altijd mist.\" Leeg = alleen de naam.", "Zin te lang → hooguit 140 tekens.") },
      // Kevin 8-11: een loopvlak (bijv. een brug) is er alleen als een vlag aan (of uit) staat, per speler (zoals een NPC of model).
      flagRef: { type: "ref", refKind: "world_flag", required: false, audience: "client", label: "Alleen als vlag",
        ui: ui("🚩", "ref", "werkbank", { more: true, soorten: ["loopvlak"] }), default: null,
        help: help("Kun je hier alleen lopen als een vlag aan (of uit) staat? Per speler: de een loopt over de brug, de ander niet.",
          "Leeg = altijd. Sleep dezelfde 🚩 Vlag als op het model van de brug, dan horen ze bij elkaar.", "Je loopt over een brug die er niet is → zet hier de vlag van de brug.") },
      flagOn: { type: "select", required: false, options: ["on", "off"], optionLabels: { on: "De vlag staat aan", off: "De vlag staat uit" }, audience: "client", label: "Wanneer",
        ui: ui("🔁", "select", "werkbank", { more: true, soorten: ["loopvlak"] }), default: "on",
        help: help("Is het loopvlak er als de vlag aan is, of juist als hij uit is?", "Aan: na de quest kun je erover. Uit: na de quest is hij weg.", "Het werkt andersom → kies de andere.") },
      // Fase 05: veilig gebied. Hier weigert de server elke aanval (van en op spelers) en jagen vijanden niet.
      safe: { type: "boolean", required: false, audience: "client", label: "Veilig (geen gevechten)",
        ui: ui("🕊️", "toggle", "werkbank", { soorten: ["deelgebied"] }), default: false,
        help: help("Hier kan niemand aanvallen of aangevallen worden.", "Aan voor dorpen en het startpunt.", "Vijanden jagen in het dorp → zet Veilig aan.") },
      // Binnenruimtes (22-11): een deelgebied met 🏠 Binnen is de binnenkant van een huis, grot of etage (bereikbaar met een 🚪 Doorgang).
      // De camera is daar altijd van boven, lucht en mist van buiten staan uit en het licht is van het gebied zelf.
      indoor: { type: "boolean", required: false, audience: "client", label: "Binnen",
        ui: ui("🏠", "toggle", "werkbank", { soorten: ["deelgebied"], group: INDOOR_GROUP }), default: false,
        help: help("Is dit de binnenkant van een huis, grot of etage? Dan is het een eigen zwarte ruimte: lucht, wolken, mist en alles van buiten staan uit.",
          "Aan voor elke binnenruimte die je met een 🚪 Doorgang bereikt. Teken het vlak om de hele kamer heen.",
          "Je ziet binnen nog wolken of gras → zet Binnen aan en kijk of het vlak de hele kamer bedekt.") },
      // Kevin 23-11: binnen houdt de speler zijn eigen camera; van boven alleen als je dit aanzet.
      indoorTopDown: { type: "boolean", required: false, audience: "client", label: "Camera van boven",
        ui: ui("🎥", "toggle", "werkbank", { soorten: ["deelgebied"], group: INDOOR_GROUP, when: { key: "indoor", is: [true] } }), default: false,
        help: help("Kijkt de camera binnen altijd recht van boven? Uit = de speler houdt zijn eigen camera, net als buiten.",
          "Meestal uit. Aan voor een doolhof of een kamer waar je alles tegelijk moet zien.", "De camera blijft achter een muur hangen → zet dit aan, of maak die muur lager.") },
      indoorCameraDistance: { type: "number", required: false, min: 4, max: 80, audience: "client", label: "Camera-afstand",
        ui: ui("🎥", "slider", "werkbank", { step: 1, unit: "m", range: [6, 40], soorten: ["deelgebied"], group: INDOOR_GROUP, when: { key: "indoorTopDown", is: [true] } }), default: 16,
        help: help("Hoe ver de camera binnen boven de speler hangt.", "12 tot 20 m voor een kamer, verder voor een grote zaal.",
          "Je ziet de hele kamer niet → verder. Alles is te klein → dichterbij.") },
      indoorCameraPitch: { type: "integer", required: false, min: 30, max: 89, audience: "client", label: "Camera-hoek",
        ui: ui("📐", "slider", "werkbank", { step: 1, unit: "°", soorten: ["deelgebied"], group: INDOOR_GROUP, when: { key: "indoorTopDown", is: [true] } }), default: 65,
        help: help("Hoe schuin de camera binnen naar beneden kijkt. 89 = recht van boven.", "60 tot 75°: je ziet de vloer goed en de muren een beetje.",
          "Muren aan de voorkant staan in de weg → steiler (hoger getal).") },
      indoorBackground: { type: "color", required: false, audience: "client", label: "Achtergrond",
        ui: ui("🎨", "color", "werkbank", { soorten: ["deelgebied"], group: INDOOR_GROUP, when: { key: "indoor", is: [true] } }), default: "#000000",
        help: help("De kleur van alles buiten dit deelgebied (er is binnen geen lucht en geen omgeving).", "Zwart voor een huis of grot. Teken het deelgebied precies langs de buitenmuren.",
          "Je ziet een stuk van de kamer niet → maak het deelgebied groter. Je ziet nog gras of bomen erbuiten → kleiner.") },
      // Kevin 23-11: binnen is een eigen zwarte ruimte. Met een vloer is het terrein daar weg en tekent de game alleen de kamer.
      indoorFloorRef: { type: "ref", refKind: "terrain_texture", required: false, audience: "client", label: "Vloer",
        ui: ui("🟫", "ref", "werkbank", { soorten: ["deelgebied"], group: INDOOR_GROUP, when: { key: "indoor", is: [true] } }), default: null,
        help: help("De vloer van de kamer: een terreintextuur uit de Bibliotheek, plat over het hele deelgebied. Met een vloer is het terrein hier weg, dus je kunt de kamer overal neerzetten, ook buiten de kaart in het niets.",
          "Kies bijvoorbeeld je stenen of houten textuur. Leeg = het terrein (met verf) is de vloer.", "Je zakt door de vloer of ziet gras → kies een vloer. De tegels zijn te groot → maak de tegelmaat van de textuur kleiner.") },
      indoorLight: { type: "integer", required: false, min: 0, max: 200, audience: "client", label: "Licht binnen",
        ui: ui("💡", "slider", "werkbank", { step: 5, unit: "%", soorten: ["deelgebied"], group: INDOOR_GROUP, when: { key: "indoor", is: [true] } }), default: 80,
        help: help("Hoe licht het binnen is, los van dag en nacht (het licht van lampen en fakkels).", "60 tot 100 % voor een huis, 20 tot 40 % voor een donkere grot.",
          "Binnen is alles te donker → hoger. Te fel → lager.") },
      indoorSun: { type: "integer", required: false, min: 0, max: 100, audience: "client", label: "Zon door ramen",
        ui: ui("🌤️", "slider", "werkbank", { step: 5, unit: "%", soorten: ["deelgebied"], group: INDOOR_GROUP, when: { key: "indoor", is: [true] } }), default: 20,
        help: help("Hoeveel zonlicht er binnen komt. Dit volgt dag en nacht: 's nachts is het vanzelf minder.", "0 % voor een grot, 20 tot 40 % voor een huis met ramen.",
          "Het is binnen net zo licht als buiten → lager.") }
    }
  },
  // F4-E1-T03: statische collider (obstakel) binnen een Region. Server-movement én client-prediction lezen exact
  // deze vorm (via world.collision.blockers), en de latere navtile-bake leest dezelfde mm-geometrie uit de build.
  collider: {
    label: "Obstakel",
    icon: "🧱",
    place: "werkbank",
    singleton: false,
    domain: "world",
    idField: "colliderId",
    fields: {
      colliderId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Obstakel-ID",
        ui: ui("🔖", "id", "werkbank", { more: true }), default: null, help: HELP_ID("dit obstakel") },
      displayName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "werkbank"), default: "", help: HELP_NAME("dit obstakel") },
      // Ronde 3: gebieden zijn weg; een obstakel staat gewoon in de wereld (oude kaarten mogen het veld nog hebben).
      regionRef: Object.assign({}, regionRef, { required: false }),
      shape: shapeSelect("Vorm"),
      minXMm: mmField("Links", false, "⬅️"),
      maxXMm: mmField("Rechts", false, "➡️"),
      minZMm: mmField("Voor", false, "⬆️"),
      maxZMm: mmField("Achter", false, "⬇️"),
      centerXMm: mmField("Midden X", false, "🎯"),
      centerZMm: mmField("Midden Z", false, "🎯"),
      radiusMm: { type: "integer", required: false, min: 100, max: MAX_WORLD_MM, audience: "client", label: "Straal",
        ui: ui("⭕", "slider", "viewport", { step: 100, unit: "m", scale: 1000, range: [100, 50000] }), default: null, help: SHAPE_HELP },
      pointsMm: { type: "pointList", required: false, minItems: 3, maxItems: 64, min: MM.min, max: MM.max, audience: "client", label: "Punten",
        ui: ui("🔷", "points", "viewport"), default: null, help: SHAPE_HELP }
    }
  },
  ...COMBAT_KINDS,
  ...LOOT_KINDS,
  ...ACTOR_KINDS,
  ...WORLD_KINDS,
  ...GAME_KINDS,
  ...PROFESSION_KINDS,
  ...PORTAL_KINDS,
  ...AUDIO_KINDS,
  ...DOORWAY_KINDS,
  ...NETWORK_KINDS,
  ...WATER_WALK_KINDS,
  ...PARTY_KINDS,
  ...CHAT_KINDS,
  ...BALANCE_KINDS,
  ...ECONOMY_KINDS,
  ...TRADE_KINDS
};

// Velden per Area-vorm. Een veld van een andere vorm is een fout (geen half-ingevulde vormen).
export const AREA_SHAPE_FIELDS = Object.freeze({
  box: ["minXMm", "maxXMm", "minZMm", "maxZMm"],
  cylinder: ["centerXMm", "centerZMm", "radiusMm"],
  polygon: ["pointsMm"]
});

export function kindSpec(kind) {
  return Object.prototype.hasOwnProperty.call(CANONICAL_KINDS, kind) ? CANONICAL_KINDS[kind] : null;
}

// Ref naar een ander document: altijd de doc-key van dat document (bijv. item_definition:item.ore).
export function docKeyFor(kind, body) {
  const spec = kindSpec(kind);
  if (!spec) return null;
  if (spec.singleton) return kind;
  return kind + ":" + String(body?.[spec.idField] || "");
}

function issue(field, code, message) {
  return { field, code, message };
}

// Valideert body tegen het schema. Geeft { ok, issues, refs } terug; vult niets aan.
export function validateDocument(kind, body) {
  const spec = kindSpec(kind);
  if (!spec) return { ok: false, issues: [issue("kind", "KIND_UNKNOWN", "Onbekend soort document: " + kind)], refs: [] };
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, issues: [issue("body", "BODY_INVALID", "Document moet een object zijn.")], refs: [] };
  }
  const issues = [];
  const refs = [];
  for (const key of Object.keys(body)) {
    if (!spec.fields[key]) issues.push(issue(key, "FIELD_UNKNOWN", "Onbekend veld: " + key));
  }
  for (const [key, field] of Object.entries(spec.fields)) {
    const value = body[key];
    const missing = value === undefined || value === null || value === "";
    if (missing) {
      if (field.required) issues.push(issue(key, "FIELD_REQUIRED", field.label + " is verplicht."));
      continue;
    }
    if (field.type === "text" || field.type === "id" || field.type === "select" || field.type === "ref") {
      if (typeof value !== "string") { issues.push(issue(key, "FIELD_TYPE", field.label + " moet tekst zijn.")); continue; }
      if (field.maxLength && value.length > field.maxLength) issues.push(issue(key, "FIELD_TOO_LONG", field.label + " is te lang."));
      if (field.type === "id" && !ID_PATTERN.test(value)) issues.push(issue(key, "FIELD_ID_INVALID", field.label + " mag alleen a-z, 0-9, _ en . bevatten."));
      if (field.type === "select" && !field.options.includes(value)) issues.push(issue(key, "FIELD_OPTION", field.label + " heeft een ongeldige keuze."));
      if (field.type === "ref") {
        if (!value.startsWith(field.refKind + ":")) issues.push(issue(key, "REF_KIND", field.label + " moet naar een " + field.refKind + " wijzen."));
        else refs.push(value);
      }
      continue;
    }
    if (field.type === "color") {
      if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) issues.push(issue(key, "FIELD_COLOR", field.label + " moet een kleur zijn (#rrggbb)."));
      continue;
    }
    if (field.type === "colorList") {
      // U2b: een lijstje kleuren (#rrggbb), bijv. huidkleuren.
      if (!Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een lijst zijn.")); continue; }
      if (value.length > (field.maxItems || 12)) issues.push(issue(key, "FIELD_LIST_SIZE", field.label + ": hooguit " + (field.maxItems || 12) + " kleuren."));
      if (value.some((entry) => typeof entry !== "string" || !/^#[0-9a-fA-F]{6}$/.test(entry))) issues.push(issue(key, "FIELD_COLOR", field.label + " bevat iets dat geen kleur is (#rrggbb)."));
      else if (new Set(value.map((entry) => entry.toLowerCase())).size !== value.length) issues.push(issue(key, "FIELD_DUPLICATE", field.label + " bevat dezelfde kleur twee keer."));
      continue;
    }
    if (field.type === "boolean") {
      if (typeof value !== "boolean") issues.push(issue(key, "FIELD_TYPE", field.label + " moet waar of onwaar zijn."));
      continue;
    }
    if (field.type === "asset") {
      if (typeof value !== "string" || value.length > field.maxLength || !ASSET_PATTERN.test(value)) issues.push(issue(key, "FIELD_ASSET", field.label + " is geen geldig asset."));
      continue;
    }
    if (field.type === "assetList") {
      if (!Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een lijst zijn.")); continue; }
      if (value.length > (field.maxItems || 40)) issues.push(issue(key, "FIELD_LIST_SIZE", field.label + ": hooguit " + (field.maxItems || 40) + " stuks."));
      if (value.some((entry) => typeof entry !== "string" || entry.length > field.maxLength || !ASSET_PATTERN.test(entry))) issues.push(issue(key, "FIELD_ASSET", field.label + " bevat een ongeldig asset."));
      else if (new Set(value).size !== value.length) issues.push(issue(key, "FIELD_DUPLICATE", field.label + " bevat hetzelfde model twee keer."));
      continue;
    }
    if (field.type === "soundMap") {
      // Audio A2: { "step_surface:gras": [audio-assets] } (stappen per ondergrond).
      if (typeof value !== "object" || Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een object zijn.")); continue; }
      const entries = Object.entries(value);
      if (entries.length > (field.maxKeys || 40)) issues.push(issue(key, "FIELD_LIST_SIZE", field.label + ": hooguit " + (field.maxKeys || 40) + " rijen."));
      for (const [ref, list] of entries) {
        if (!ref.startsWith(field.refKind + ":") || ref.length > 160) { issues.push(issue(key, "REF_KIND", field.label + " moet naar een " + field.refKind + " wijzen.")); continue; }
        refs.push(ref);
        if (!Array.isArray(list) || list.length > (field.maxItems || 12)
          || list.some((entry) => typeof entry !== "string" || entry.length > (field.maxLength || 160) || !ASSET_PATTERN.test(entry))) {
          issues.push(issue(key, "FIELD_ASSET", field.label + " bevat een ongeldige lijst geluiden."));
        }
      }
      continue;
    }
    if (field.type === "animationProfiles") {
      if (typeof value !== "object" || Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een object zijn.")); continue; }
      const entries = Object.entries(value);
      const allowedStates = new Set((field.states || []).map((state) => state.key));
      if (entries.length > (field.maxItems || 40)) issues.push(issue(key, "FIELD_LIST_SIZE", field.label + ": hooguit " + (field.maxItems || 40) + " uiterlijken."));
      for (const [assetId, profile] of entries) {
        if (!ASSET_PATTERN.test(assetId) || assetId.length > 160 || !profile || typeof profile !== "object" || Array.isArray(profile)) {
          issues.push(issue(key, "FIELD_ANIMATION_PROFILE", field.label + " bevat een ongeldig uiterlijk."));
          continue;
        }
        const unknown = Object.keys(profile).filter((state) => !allowedStates.has(state));
        if (unknown.length) issues.push(issue(key, "FIELD_UNKNOWN", field.label + ": onbekende animatie " + unknown.join(", ") + "."));
        if (Object.values(profile).some((clip) => typeof clip !== "string" || !clip.trim() || clip.length > (field.maxLength || 120))) {
          issues.push(issue(key, "FIELD_ANIMATION_PROFILE", field.label + ": animatienamen moeten tekst van hooguit " + (field.maxLength || 120) + " tekens zijn."));
        }
      }
      continue;
    }
    if (field.type === "attachPoints") {
      // Uitrusting U1a (25-11): { [uiterlijk]: { [punt]: { bone?, x?, y?, z? (m), rx?, ry?, rz? (graden) } } }.
      if (typeof value !== "object" || Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een object zijn.")); continue; }
      const entries = Object.entries(value);
      if (entries.length > (field.maxItems || 40)) issues.push(issue(key, "FIELD_LIST_SIZE", field.label + ": hooguit " + (field.maxItems || 40) + " uiterlijken."));
      const okNumber = (n, min, max) => typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
      const badPoint = (point) => !point || typeof point !== "object" || Array.isArray(point)
        || Object.keys(point).some((name) => !["bone", "x", "y", "z", "rx", "ry", "rz"].includes(name))
        || (point.bone !== undefined && (typeof point.bone !== "string" || !point.bone.trim() || point.bone.length > 120))
        || ["x", "y", "z"].some((name) => point[name] !== undefined && !okNumber(point[name], -2, 2))
        || ["rx", "ry", "rz"].some((name) => point[name] !== undefined && !okNumber(point[name], 0, 360));
      for (const [assetId, points] of entries) {
        if (!ASSET_PATTERN.test(assetId) || assetId.length > 160 || !points || typeof points !== "object" || Array.isArray(points)
          || Object.keys(points).some((name) => !ATTACH_POINT_KEYS.includes(name)) || Object.values(points).some(badPoint)) {
          issues.push(issue(key, "FIELD_ATTACH_POINT", field.label + ": ongeldig punt bij uiterlijk " + assetId + "."));
        }
      }
      continue;
    }
    if (field.type === "tagList") {
      if (!Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een lijst zijn.")); continue; }
      if (value.length > field.maxItems) issues.push(issue(key, "FIELD_TOO_LONG", field.label + ": maximaal " + field.maxItems + "."));
      if (value.some((tag) => typeof tag !== "string" || !TAG_PATTERN.test(tag))) issues.push(issue(key, "FIELD_TAG", field.label + ": alleen kleine letters, cijfers, _ . : -"));
      if (new Set(value).size !== value.length) issues.push(issue(key, "FIELD_DUPLICATE", field.label + " bevat dubbele waarden."));
      continue;
    }
    if (field.type === "lootEntries") {
      lootEntryIssues(key, field, value, issues, refs);
      continue;
    }
    if (field.type === "refList") {
      refListIssues(key, field, value, issues, refs);
      continue;
    }
    if (field.type === "pointList") {
      if (!Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een lijst zijn.")); continue; }
      if (value.length < field.minItems || value.length > field.maxItems) issues.push(issue(key, "FIELD_RANGE", field.label + ": " + field.minItems + " tot " + field.maxItems + " punten."));
      const lengthOk = (point) => point.length === 2 || (field.allowHeight && point.length === 3);
      const bad = value.some((point) => !Array.isArray(point) || !lengthOk(point) || point.some((n) => !Number.isInteger(n) || n < field.min || n > field.max));
      if (bad) issues.push(issue(key, "FIELD_POINT", field.label + ": elk punt is [x, z] in hele mm" + (field.allowHeight ? " (een loopvlak mag [x, z, hoogte])." : ".")));
      continue;
    }
    if (field.type === "route") {
      // Werkbank Fase 10 (Kevin 16-11): { x, z } in meter; h = hoogte boven de grond (zonder h = aan de grond), waitS, clip, say (tekst), sound (geluid).
      if (!Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een lijst zijn.")); continue; }
      if (value.length > field.maxItems) issues.push(issue(key, "FIELD_RANGE", field.label + ": hooguit " + field.maxItems + " punten."));
      const inRange = (n, min, max) => typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
      const badPoint = (point) => !point || typeof point !== "object" || Array.isArray(point)
        || Object.keys(point).some((name) => !["x", "z", "h", "waitS", "clip", "say", "sound"].includes(name))
        || !inRange(point.x, MM.min / 1000, MM.max / 1000) || !inRange(point.z, MM.min / 1000, MM.max / 1000)
        || (point.h !== undefined && !inRange(point.h, 0, 300)) || (point.waitS !== undefined && !inRange(point.waitS, 0, 600))
        || (point.clip !== undefined && (typeof point.clip !== "string" || point.clip.length > 120))
        || (point.say !== undefined && (typeof point.say !== "string" || point.say.length > 200))
        || (point.sound !== undefined && (typeof point.sound !== "string" || point.sound.length > 160));
      if (value.some(badPoint)) issues.push(issue(key, "FIELD_POINT", field.label + ": elk punt is { x, z } in meter, met hoogte 0-300 m, wachten 0-600 s en een animatie."));
      continue;
    }
    if (field.type === "linkList") {
      if (!Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een lijst zijn.")); continue; }
      if (value.length > field.maxItems) issues.push(issue(key, "FIELD_RANGE", field.label + ": hooguit " + field.maxItems + "."));
      // Kevin 23-11: bij een 🧱 Muur mag een lijn een derde getal hebben (1 = deur, 2 = raam, 3 = open).
      if (value.some((link) => !Array.isArray(link) || link.length < 2 || link.length > 3 || link.slice(0, 2).some((n) => !Number.isInteger(n) || n < 0) || link[0] === link[1]
        || (link.length === 3 && ![1, 2, 3, 4, 5, 6].includes(link[2])))) {
        issues.push(issue(key, "FIELD_LINK", field.label + ": elke lijn is [punt, ander punt]."));
      }
      continue;
    }
    if (field.type === "terrainChunks") {
      // Wereld tekenen: { "cx:cz": sha1 } (vak → vingerafdruk van het bestand in assets/terrain).
      if (typeof value !== "object" || Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een object zijn.")); continue; }
      const entries = Object.entries(value);
      if (entries.length > 16384) issues.push(issue(key, "FIELD_RANGE", field.label + ": te veel vakken."));
      if (entries.some(([chunk, sha1]) => !/^-?\d{1,5}:-?\d{1,5}$/.test(chunk) || typeof sha1 !== "string" || !/^[0-9a-f]{40}$/.test(sha1))) {
        issues.push(issue(key, "FIELD_TERRAIN", field.label + ": elk vak is \"x:z\" met een vingerafdruk (40 tekens)."));
      }
      continue;
    }
    if (field.type === "terrainPaint") {
      // Ronde 2: { "cx:cz": { file: sha1 (PNG in assets/terrain), layers: [terreintextuur-sleutel of "", x3] } }.
      if (typeof value !== "object" || Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een object zijn.")); continue; }
      const entries = Object.entries(value);
      if (entries.length > 16384) issues.push(issue(key, "FIELD_RANGE", field.label + ": te veel vakken."));
      const badEntry = ([chunk, ref]) => !/^-?\d{1,5}:-?\d{1,5}$/.test(chunk) || !ref || typeof ref !== "object" || Array.isArray(ref)
        || typeof ref.file !== "string" || !/^[0-9a-f]{40}$/.test(ref.file) || !Array.isArray(ref.layers) || ref.layers.length > 3
        || ref.layers.some((layer) => typeof layer !== "string" || layer.length > 160 || (layer && !layer.startsWith("terrain_texture:")));
      if (entries.some(badEntry)) issues.push(issue(key, "FIELD_TERRAIN", field.label + ": elk vak is \"x:z\" met { file, layers }."));
      continue;
    }
    if (field.type === "questSteps") {
      const shape = questStepsShapeIssues(value);
      for (const message of shape.issues) issues.push(issue(key, "QUEST_STEPS", message));
      refs.push(...shape.refs);
      continue;
    }
    if (field.type === "questStart") {
      // Quest Builder stap 4: hoe de quest start en de voorwaarden (EN/OF).
      const shape = questStartShapeIssues(value);
      for (const message of shape.issues) issues.push(issue(key, "QUEST_START", message));
      refs.push(...shape.refs);
      continue;
    }
    if (field.type === "questSpawns") {
      // Quest Builder stap 5: wat de quest laat verschijnen.
      const shape = questSpawnsShapeIssues(value);
      for (const message of shape.issues) issues.push(issue(key, "QUEST_SPAWNS", message));
      refs.push(...shape.refs);
      continue;
    }
    if (field.type === "areaSettings") {
      if (typeof value !== "object" || Array.isArray(value)) issues.push(issue(key, "FIELD_TYPE", field.label + " moet een object zijn."));
      continue;
    }
    if (field.type === "number" || field.type === "integer") {
      if (typeof value !== "number" || !Number.isFinite(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een getal zijn.")); continue; }
      if (field.type === "integer" && !Number.isInteger(value)) issues.push(issue(key, "FIELD_INTEGER", field.label + " moet een heel getal zijn."));
      if (value < field.min || value > field.max) issues.push(issue(key, "FIELD_RANGE", field.label + " moet tussen " + field.min + " en " + field.max + " liggen."));
    }
  }
  if (!issues.length) shapeIssues(kind, body, issues);
  return { ok: issues.length === 0, issues, refs: Array.from(new Set(refs)) };
}

// Fase 05: een loottabelregel wijst naar een item óf een andere loottabel, met kans (basispunten) en aantallen.
function lootEntryIssues(key, field, value, issues, refs) {
  if (!Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een lijst zijn.")); return; }
  if (value.length < field.minItems || value.length > field.maxItems) issues.push(issue(key, "FIELD_RANGE", field.label + ": " + field.minItems + " tot " + field.maxItems + " regels."));
  value.forEach((entry, index) => {
    const where = "Regel " + (index + 1);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) { issues.push(issue(key, "LOOT_ENTRY", where + " is ongeldig.")); return; }
    const unknown = Object.keys(entry).filter((name) => !LOOT_ENTRY_KEYS.includes(name));
    if (unknown.length) issues.push(issue(key, "FIELD_UNKNOWN", where + ": onbekend veld " + unknown.join(", ")));
    const hasItem = typeof entry.itemRef === "string" && entry.itemRef !== "";
    const hasTable = typeof entry.tableRef === "string" && entry.tableRef !== "";
    // Fase 8: een regel mag ook geld geven (valuta).
    const hasCurrency = typeof entry.currencyRef === "string" && entry.currencyRef !== "";
    if ([hasItem, hasTable, hasCurrency].filter(Boolean).length !== 1) issues.push(issue(key, "LOOT_ENTRY_TARGET", where + ": kies één ding: een item, geld (valuta) of een loottabel."));
    if (hasItem) {
      if (!entry.itemRef.startsWith("item_definition:")) issues.push(issue(key, "REF_KIND", where + ": item moet naar een item_definition wijzen."));
      else refs.push(entry.itemRef);
    }
    if (hasTable) {
      if (!entry.tableRef.startsWith("loot_table:")) issues.push(issue(key, "REF_KIND", where + ": tabel moet naar een loot_table wijzen."));
      else refs.push(entry.tableRef);
    }
    if (hasCurrency) {
      if (!entry.currencyRef.startsWith("currency:")) issues.push(issue(key, "REF_KIND", where + ": geld moet naar een valuta wijzen."));
      else refs.push(entry.currencyRef);
    }
    const intIn = (name, min, max) => Number.isInteger(entry[name]) && entry[name] >= min && entry[name] <= max;
    if (!intIn("chanceBp", 1, 10000)) issues.push(issue(key, "LOOT_CHANCE", where + ": kans moet 1 tot 10000 basispunten zijn (10000 = altijd)."));
    if (!intIn("minQty", 1, 9999) || !intIn("maxQty", 1, 9999)) issues.push(issue(key, "LOOT_QTY", where + ": aantal moet 1 tot 9999 zijn."));
    else if (entry.minQty > entry.maxQty) issues.push(issue(key, "LOOT_QTY", where + ": minimum is groter dan maximum."));
  });
}

// Terugbouw zonder nodes: een lijst regels { ref, ...getallen } (startitems, winkel, beloning, ingrediënten).
function refListIssues(key, field, value, issues, refs) {
  if (!Array.isArray(value)) { issues.push(issue(key, "FIELD_TYPE", field.label + " moet een lijst zijn.")); return; }
  if (value.length < (field.minItems || 0) || value.length > field.maxItems) issues.push(issue(key, "FIELD_RANGE", field.label + ": " + (field.minItems || 0) + " tot " + field.maxItems + " regels."));
  const allowed = ["ref"].concat(field.columns.map((column) => column.key));
  const seen = new Set();
  value.forEach((row, index) => {
    const where = field.label + " regel " + (index + 1);
    if (!row || typeof row !== "object" || Array.isArray(row)) { issues.push(issue(key, "LIST_ROW", where + " is ongeldig.")); return; }
    const unknown = Object.keys(row).filter((name) => !allowed.includes(name));
    if (unknown.length) issues.push(issue(key, "FIELD_UNKNOWN", where + ": onbekend veld " + unknown.join(", ")));
    if (typeof row.ref !== "string" || !field.refKinds.some((kind) => row.ref.startsWith(kind + ":"))) {
      issues.push(issue(key, "REF_KIND", where + ": kies een " + field.refKinds.join(" of ") + "."));
    } else {
      if (seen.has(row.ref)) issues.push(issue(key, "FIELD_DUPLICATE", where + ": staat er al in."));
      seen.add(row.ref);
      refs.push(row.ref);
    }
    for (const column of field.columns) {
      const number = row[column.key];
      if (!Number.isInteger(number) || number < column.min || number > column.max) issues.push(issue(key, "FIELD_RANGE", where + ": " + column.label + " moet " + column.min + " tot " + column.max + " zijn."));
    }
  });
}

// Vormregels die over meerdere velden gaan (alleen als de losse velden al kloppen).
function shapeIssues(kind, body, issues) {
  if (kind === "actor_archetype") {
    if (body.leashRangeMm < body.aggroRangeMm) issues.push(issue("leashRangeMm", "LEASH_TOO_SMALL", "Max. afstand van huis moet minstens zo groot zijn als de afstand waarop de vijand je ziet."));
    return;
  }
  if (kind === "loot_table") {
    const own = "loot_table:" + body.lootTableId;
    if (body.entries.some((entry) => entry.tableRef === own)) issues.push(issue("entries", "LOOT_CYCLE", "Een loottabel kan niet naar zichzelf wijzen."));
    return;
  }
  // Quest en NPC: doel/winkel-regels controleert de build (zo kun je velden in elke volgorde invullen).
  if (kind === "quest") {
    if (body.previousQuestRef && body.previousQuestRef === "quest:" + body.questId) issues.push(issue("previousQuestRef", "QUEST_SELF", "Een quest kan niet na zichzelf komen."));
    return;
  }
  if (kind === "project_settings") {
    // Fase 6: de XP-grafiek. Elk punt is [level, XP]; één punt per level en geen level boven de grens.
    const curve = Array.isArray(body.xpCurve) ? body.xpCurve : [];
    const levels = curve.map((point) => point[0]);
    if (levels.some((level) => level > LEVEL_LIMIT)) issues.push(issue("xpCurve", "XP_CURVE_LEVEL", "XP-grafiek: een punt staat boven level " + LEVEL_LIMIT + "."));
    if (new Set(levels).size !== levels.length) issues.push(issue("xpCurve", "XP_CURVE_DOUBLE", "XP-grafiek: twee punten op hetzelfde level."));
    return;
  }
  if (kind === "item_definition") {
    // Uitrusting stapelt nooit: de build maakt er vanzelf een los stuk van (runtime-overlay), dus geen blokkade hier.
    return;
  }
  if (kind === "player_class") {
    const models = new Set(Array.isArray(body.models) ? body.models : []);
    const profiles = body.animationProfiles && typeof body.animationProfiles === "object" ? Object.keys(body.animationProfiles) : [];
    if (profiles.some((assetId) => !models.has(assetId))) issues.push(issue("animationProfiles", "ANIMATION_MODEL_UNKNOWN", "Animaties horen bij een uiterlijk dat niet meer in deze klasse staat."));
    return;
  }
  if (kind === "character_look_settings") {
    const min = Number.isFinite(body.heightMinPct) ? body.heightMinPct : 95;
    const max = Number.isFinite(body.heightMaxPct) ? body.heightMaxPct : 105;
    if (min > max) issues.push(issue("heightMaxPct", "LOOK_HEIGHT_ORDER", "Grootste lengte is kleiner dan Kleinste lengte."));
    return;
  }
  if (kind === "terrain_texture") {
    if (!body.textureAssetId && !body.color) issues.push(issue("textureAssetId", "TEXTURE_OR_COLOR", "Kies een plaatje of een kleur."));
    return;
  }
  if (kind === "region") {
    if (body.minXMm >= body.maxXMm || body.minZMm >= body.maxZMm) issues.push(issue("maxXMm", "REGION_EMPTY", "Een Region moet breedte en diepte hebben (min < max)."));
    return;
  }
  if (kind === "area" && areaSoort(body) !== "deelgebied") { areaShapeIssues(body, issues); return; }
  if (kind === "area") {
    if (body.settings) issues.push(issue("settings", "SOORT_FIELD", "Een deelgebied heeft geen instellingen."));
    if (body.links) issues.push(issue("links", "SOORT_FIELD", "Lijnen horen alleen bij een weg."));
    if (!body.shape) issues.push(issue("shape", "FIELD_REQUIRED", "Vorm is verplicht."));
    if (Array.isArray(body.pointsMm) && body.pointsMm.some((point) => point.length !== 2)) issues.push(issue("pointsMm", "FIELD_POINT", "Alleen een loopvlak heeft een hoogte per punt."));
    if (Array.isArray(body.pointsMm) && body.pointsMm.length < 3) issues.push(issue("pointsMm", "FIELD_RANGE", "Een deelgebied heeft minstens 3 punten."));
    if (issues.length) return;
  }
  if (kind !== "area" && kind !== "collider") return;
  const own = AREA_SHAPE_FIELDS[body.shape];
  for (const [shape, fields] of Object.entries(AREA_SHAPE_FIELDS)) {
    for (const field of fields) {
      const present = body[field] !== undefined && body[field] !== null && body[field] !== "";
      if (shape === body.shape && !present) issues.push(issue(field, "FIELD_REQUIRED", "Vorm " + body.shape + " vraagt " + field + "."));
      if (shape !== body.shape && !own.includes(field) && present) issues.push(issue(field, "SHAPE_FIELD", field + " hoort niet bij vorm " + body.shape + "."));
    }
  }
  if (issues.length) return;
  if (body.shape === "box" && (body.minXMm >= body.maxXMm || body.minZMm >= body.maxZMm)) issues.push(issue("maxXMm", "AREA_EMPTY", "Een rechthoek moet breedte en diepte hebben (min < max)."));
  if (body.shape === "polygon") {
    const problem = polygonProblem(body.pointsMm);
    if (problem) issues.push(issue("pointsMm", problem, "De polygoon is ongeldig (" + problem + ")."));
  }
}

// Ombouw stap 2: begroeiing, pad, blokkade en loopvlak zijn altijd punten (getekend met de Area tool).
const DEELGEBIED_ONLY = ["regionRef", "priority", "musicAssetId", "safe", "indoor", "indoorTopDown", "indoorCameraDistance", "indoorCameraPitch", "indoorBackground", "indoorFloorRef", "indoorLight", "indoorSun", "minXMm", "maxXMm", "minZMm", "maxZMm", "centerXMm", "centerZMm", "radiusMm"];
function areaShapeIssues(body, issues) {
  const soort = areaSoort(body);
  const def = AREA_SOORTEN[soort];
  for (const field of DEELGEBIED_ONLY) {
    // De standaard (voorrang 0, veilig uit) telt als leeg: zo kan "nieuw met standaarden" elke soort maken.
    if (body[field] === CANONICAL_KINDS.area.fields[field]?.default) continue;
    if (body[field] !== undefined && body[field] !== null && body[field] !== "") issues.push(issue(field, "SOORT_FIELD", field + " hoort alleen bij een deelgebied."));
  }
  if (body.shape && body.shape !== "polygon") issues.push(issue("shape", "SOORT_SHAPE", def.label + " is altijd getekend met punten."));
  const points = Array.isArray(body.pointsMm) ? body.pointsMm : [];
  if (points.length < def.minPoints) issues.push(issue("pointsMm", "FIELD_REQUIRED", def.label + " heeft minstens " + def.minPoints + " punten nodig."));
  if (!def.road && points.length > 512) issues.push(issue("pointsMm", "FIELD_RANGE", def.label + ": hooguit 512 punten."));
  if (!def.road && !def.network && body.links) issues.push(issue("links", "SOORT_FIELD", "Lijnen horen alleen bij een weg of muur."));
  if (def.road && Array.isArray(body.links) && body.links.some((link) => Array.isArray(link) && link.length === 3)) issues.push(issue("links", "FIELD_LINK", "Een weg heeft geen soort per lijn."));
  if ((def.road || def.network) && Array.isArray(body.links) && body.links.some((link) => Array.isArray(link) && link.slice(0, 2).some((n) => n >= points.length))) {
    issues.push(issue("links", "FIELD_LINK", "Een lijn wijst naar een punt dat er niet is."));
  }
  if (!def.height && points.some((point) => point.length !== 2)) issues.push(issue("pointsMm", "FIELD_POINT", "Alleen een loopvlak heeft een hoogte per punt."));
  for (const message of areaSettingsIssues(soort, body.settings)) issues.push(issue("settings", "SETTING_INVALID", message));
}

// Splitst een gevalideerde body per audience.
export function splitByAudience(kind, body) {
  const spec = kindSpec(kind);
  const client = {};
  const server = {};
  for (const [key, field] of Object.entries(spec.fields)) {
    if (body[key] === undefined || body[key] === null || body[key] === "") continue;
    server[key] = body[key];
    if (field.audience === "client") client[key] = body[key];
  }
  return { client, server };
}
