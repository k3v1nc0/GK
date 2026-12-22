// Fase 05 (F5-E1-T02): actordefinitie (archetype) los van de plaatsing (spawn) en van de runtime-instance.
// Stats, gedrag en animatienamen staan als getypeerde velden in het archetype: één formulier voor Kevin.
// Een losse stat_block/faction/animation_set-kind komt pas als hergebruik dat vraagt (zie F5/VOORTGANG.md).
// Werkbank Fase 1: per veld icoon, bediening, plek, standaard en Ⓘ-hulp (zie ./ui.js).
import { MAX_WORLD_MM } from "../../../../apps/web/public/shared/spatial.js";
import { HELP_ID, HELP_MODEL, HELP_NAME, HELP_RESPAWN, HELP_SCALE, help, routeEndField, routeField, ui } from "./ui.js";
import { LOOK_GROUP, bodyModelField, lookFields } from "./look-fields.js";
import { SOUND_GROUP, soundProfileField, soundRangeField } from "./audio.js";

const M = { unit: "m", scale: 1000 };
const POS_HELP = help(
  "Waar de vijand begint en naar terugloopt.",
  "Sleep het icoon in de 3D-view; het getal volgt vanzelf.",
  "Vijand staat in een muur of valt uit de wereld → sleep hem naar een open plek."
);
const mmField = (label, icon) => ({ type: "integer", required: true, min: -MAX_WORLD_MM, max: MAX_WORLD_MM, audience: "server", label,
  ui: ui(icon, "slider", "viewport", Object.assign({ step: 100 }, M)), default: 0, help: POS_HELP });
const clipHelp = (wat) => help(
  "Welke animatie uit het model speelt bij " + wat + ".",
  "Kies uit de lijst; die komt uit het model dat je erop sleepte.",
  "Vijand staat stijf → kies een andere animatie of controleer of het model animaties heeft."
);
const clipField = (label, icon, wat) => ({ type: "text", required: false, maxLength: 120, audience: "client", label,
  ui: ui(icon, "select", "werkbank", { optionsFrom: "clips:modelAssetId", more: true }), default: null, help: clipHelp(wat) });
const soundHelp = (wat) => help(
  "Het geluid dat speelt " + wat + ".",
  "Sleep een kort geluid (onder 1 s) uit de Bibliotheek op dit vak.",
  "Te hard of te zacht → pas het geluidsbestand aan of kies een ander."
);

// Werkbank Fase 10 (Kevin 15-11): "flee" = een wild dier. Valt nooit aan en rent weg als je te dichtbij komt of hem slaat.
export const ACTOR_BEHAVIORS = Object.freeze(["aggressive", "defensive", "flee"]);

const HEAL_GROUP = "💚 Genezen";
const ELITE_GROUP = "💪 Af en toe een sterkere";
const LEVEL_GROUP = "🎚️ Level en groepsbaas";
const BOSS_ONLY = Object.freeze({ key: "groupBoss", is: [true] });
// Kevin 16-11: een vijand kan alles wat een NPC kan: stilstaan, rondlopen of een route (ook in de lucht, bijv. een draak).
const WALK_GROUP = "🚶 Lopen";
const WALKS = Object.freeze({ key: "walkMode", is: ["wander", "route"] });
const ROUTE_ON = Object.freeze({ key: "walkMode", is: ["route"] });
const PACK_GROUP = "👥 Groepje";

export const ACTOR_KINDS = {
  actor_archetype: {
    label: "Vijand",
    plural: "Vijanden",
    icon: "👹",
    place: "werkbank",
    singleton: false,
    domain: "actors",
    idField: "actorId",
    fields: {
      actorId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Vijand-ID",
        ui: ui("🔖", "id", "werkbank", { more: true }), default: null, help: HELP_ID("deze vijand") },
      displayName: { type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "werkbank"), default: "", help: HELP_NAME("deze vijand") },
      // M5 (Kevin 16-12): knoppen 🧍 Man / Vrouw, uiterlijk en kleding zoals bij een NPC, en 🎲 elke keer anders.
      modelAssetId: bodyModelField(),
      ...lookFields("de vijand"),
      // Audio ronde 1 (Kevin 20-12): eigen geluidsprofiel (leeg = van het lichaam).
      soundProfileRef: soundProfileField("de vijand", "werkbank", { group: SOUND_GROUP }),
      randomLook: { type: "boolean", required: false, audience: "client", label: "Elke keer anders", ui: ui("🎲", "toggle", "werkbank", { group: LOOK_GROUP }), default: false,
        help: help("Ziet elke vijand er anders uit? Dan kiest de game bij elke keer verschijnen een gezicht, kapsel, baard, kleuren en lengte, en per vak 1 stuk uit 👕 Draagt.",
          "Aan voor bandieten of soldaten: zet bij Draagt een paar borststukken, broeken en mutsen; elke bandiet krijgt er per vak één van.",
          "Ze lijken nog op elkaar → zet meer gezichten en kapsels op de 🧍 Lichaam-kaart en meer stukken per vak bij Draagt.") },
      randomBody: { type: "boolean", required: false, audience: "client", label: "Man of vrouw (willekeurig)", ui: ui("⚧️", "toggle", "werkbank", { group: LOOK_GROUP }), default: false,
        help: help("Kan de vijand bij elke keer verschijnen een man of een vrouw zijn (alle 🧍 Lichamen)?",
          "Aan voor een gemengde groep bandieten. Zorg dat elk lichaam dezelfde animatienamen heeft.",
          "Een lichaam staat stijf → dat lichaam mist de animaties van deze vijand; geef het dezelfde animaties.") },
      // Kevin 16-12: zuinig met geheugen. Elke andere look = een eigen samengevoegd plaatje; met een vast aantal varianten
      // delen vijanden die er hetzelfde uitzien dat plaatje (10 bandieten met 4 varianten = hooguit 4 plaatjes).
      lookVariants: { type: "integer", required: false, min: 1, max: 20, audience: "client", label: "Aantal varianten",
        ui: ui("🧬", "slider", "werkbank", { step: 1, range: [1, 20], group: LOOK_GROUP, when: { key: "randomLook", is: [true] } }), default: 4,
        help: help("Uit hoeveel verschillende looks kiest de game bij 🎲 Elke keer anders? Elke look kost een eigen plaatje in het geheugen.",
          "4 is genoeg voor een groep bandieten; 1 = allemaal gelijk; meer = meer verschil maar meer geheugen (oude laptop, mobiel).",
          "Te veel gelijke vijanden → zet hem hoger; game wordt traag of haperig bij veel vijanden → zet hem lager.") },
      modelScaleBp: { type: "integer", required: false, min: 100, max: 100000, audience: "client", label: "Modelschaal",
        ui: ui("📏", "slider", "werkbank", { step: 100, unit: "%", scale: 100, range: [1000, 40000], more: true }), default: 10000, help: HELP_SCALE },
      idleClip: clipField("Animatie stilstaan", "🧍", "stilstaan"),
      walkClip: clipField("Animatie lopen", "🚶", "lopen"),
      attackClip: clipField("Animatie aanvallen", "🤺", "aanvallen"),
      deathClip: clipField("Animatie neervallen", "💀", "neervallen"),
      healthMax: { type: "integer", required: true, min: 1, max: 1000000, audience: "client", label: "Levenspunten",
        ui: ui("❤️", "slider", "werkbank", { step: 1, range: [1, 1000] }), default: 50,
        help: help("Hoeveel schade de vijand kan hebben voor hij neervalt.", "30-80 voor een vijand aan het begin, 500+ voor een baas.", "Te snel dood → hoger. Gevecht duurt te lang → lager.") },
      attackPower: { type: "integer", required: true, min: 0, max: 1000000, audience: "server", label: "Aanvalskracht",
        ui: ui("💪", "slider", "werkbank", { step: 1, range: [0, 200] }), default: 5,
        help: help("Hoe hard de vijand slaat (telt op bij de schade van zijn aanval).", "3-10 aan het begin van de game.", "Spelers gaan te snel dood → lager.") },
      // Healing (2-11): regeneratie en een genees-spreuk (vijand-healer), samen in een uitklapblok onder Aanvalskracht.
      regenEnabled: { type: "boolean", required: false, audience: "server", label: "Regeneratie",
        ui: ui("💚", "toggle", "werkbank", { group: HEAL_GROUP }), default: false,
        help: help("Krijgt de vijand vanzelf levens terug, ook tijdens het gevecht?", "Uit voor gewone vijanden; aan voor taaie vijanden zoals trollen.", "Vijand is niet kapot te krijgen → zet dit uit of de snelheid lager.") },
      regenBp: { type: "integer", required: false, min: 0, max: 10000, audience: "server", label: "Regeneratie-snelheid",
        ui: ui("⏩", "slider", "werkbank", { step: 10, range: [0, 1000], unit: "%/s", scale: 100, group: HEAL_GROUP, when: { key: "regenEnabled", is: [true] } }), default: 100,
        help: help("Hoeveel procent van zijn levens de vijand per seconde terugkrijgt (alleen als Regeneratie aan staat). 0 % = niets.", "0,5-2 %/s.", "Vijand geneest sneller dan jij schade doet → lager.") },
      healAbilityRef: { type: "ref", refKind: "ability", required: false, audience: "server", label: "Genees-spreuk",
        ui: ui("✨", "ref", "werkbank", { group: HEAL_GROUP }), default: null,
        help: help("Een spreuk waarmee deze vijand zichzelf of de zwakste vijand in de buurt geneest (een vijand-healer).", "Sleep een aanval met soort Genezen hierop. Leeg = geen healer.", "Healer geneest te vaak → maak de wachttijd van de spreuk langer.") },
      // Fase 6 (Kevin 11-11): level = sterkte. 100 % = level 1, 200 % = level 2 ... 1000 % = level 10. Het level staat voor de naam;
      // met schaling aan telt iedereen die hem aanvalt als dit level. Een sterkere van een plek telt er bovenop (level 2 x 200 % = 4).
      level: { type: "integer", required: false, min: 1, max: 10, audience: "client", label: "Level",
        ui: ui("🎚️", "slider", "werkbank", { step: 1, range: [1, 10], group: LEVEL_GROUP }), default: 1,
        help: help("Hoe sterk deze vijand is; het cijfer staat voor zijn naam. Level 1 = de kaart zoals hij is (100 %), level 2 = 200 %, level 5 = 500 %: zoveel keer de levens, de kracht en de XP. Staat schaling aan (Instellingen > Genezen en effecten), dan telt iedereen die hem aanvalt als dit level.", "1 voor gewone vijanden, 3-5 voor een baas. Een sterkere van een plek (Hoeveel sterker 200 %) telt er bovenop.", "Baas valt te snel om → hoger level of zet Groepsbaas aan.") },
      // Fase 6: groepsbaas. Meer leven, en om de zoveel tijd een grote klap met eerst een rode cirkel op de grond.
      groupBoss: { type: "boolean", required: false, audience: "client", label: "Groepsbaas",
        ui: ui("👑", "toggle", "werkbank", { group: LEVEL_GROUP }), default: false,
        help: help("Een baas voor een groep: hij heeft meer leven en doet af en toe een grote klap. Eerst zie je een rode cirkel op de grond; wie er op het raakmoment nog in staat, krijgt de klap. Iedereen die meedeed (slaan, genezen of klappen opvangen) krijgt zijn eigen beloning.", "Aan voor een eindbaas. Zet hem samen met Altijd een schild (baas) voor een echt gevecht.", "Groep is te snel klaar → meer Extra leven. Niemand kan de cirkel ontwijken → langere Waarschuwing.") },
      bossHealthPct: { type: "integer", required: false, min: 100, max: 5000, audience: "server", label: "Extra leven",
        ui: ui("❤️", "slider", "werkbank", { step: 10, unit: "%", range: [100, 1000], group: LEVEL_GROUP, when: BOSS_ONLY }), default: 300,
        help: help("Hoeveel leven de groepsbaas heeft vergeleken met zijn Levenspunten.", "300 % = drie keer zoveel, goed voor een groep van 3.", "Gevecht duurt te lang → lager.") },
      slamEveryS: { type: "integer", required: false, min: 3, max: 600, audience: "server", label: "Grote klap elke",
        ui: ui("💥", "slider", "werkbank", { step: 1, unit: "s", range: [3, 60], group: LEVEL_GROUP, when: BOSS_ONLY }), default: 12,
        help: help("Om de hoeveel seconden de groepsbaas zijn grote klap doet.", "10-15 seconden.", "Spelers rennen alleen nog maar → langer.") },
      slamWarnS: { type: "number", required: false, min: 0.5, max: 10, audience: "server", label: "Waarschuwing",
        ui: ui("🔴", "slider", "werkbank", { step: 0.5, unit: "s", range: [0.5, 6], group: LEVEL_GROUP, when: BOSS_ONLY }), default: 2.5,
        help: help("Hoe lang de rode cirkel op de grond ligt voordat de klap komt. In die tijd kun je wegstappen.", "2-3 seconden; op een telefoon liever 3.", "Niemand komt op tijd weg → langer.") },
      slamRadiusMm: { type: "integer", required: false, min: 1000, max: 20000, audience: "server", label: "Grootte cirkel",
        ui: ui("⭕", "slider", "werkbank", Object.assign({ step: 500, range: [1000, 12000], group: LEVEL_GROUP, when: BOSS_ONLY }, M)), default: 4000,
        help: help("Hoe groot de rode cirkel is (straal). Hij komt op de plek van de speler die de baas op dat moment aanvalt.", "3-5 meter: met een paar stappen ben je eruit.", "Wegstappen lukt nooit → kleiner of een langere Waarschuwing.") },
      slamPowerPct: { type: "integer", required: false, min: 100, max: 2000, audience: "server", label: "Kracht grote klap",
        ui: ui("🔨", "slider", "werkbank", { step: 10, unit: "%", range: [100, 1000], group: LEVEL_GROUP, when: BOSS_ONLY }), default: 300,
        help: help("Hoe hard de grote klap is vergeleken met een gewone klap van deze baas.", "300 %: het doet echt pijn, maar één keer raak is niet meteen dood.", "Iedereen is in één klap dood → lager.") },
      armor: { type: "integer", required: true, min: 0, max: 1000000, audience: "server", label: "Pantser",
        ui: ui("🛡️", "slider", "werkbank", { step: 1, range: [0, 200], more: true }), default: 0,
        help: help("Hoeveel schade de vijand tegenhoudt.", "0-5 voor gewone vijanden.", "Je doet bijna geen schade → lager.") },
      abilityRef: { type: "ref", refKind: "ability", required: true, audience: "server", label: "Aanval",
        ui: ui("⚔️", "ref", "werkbank"), default: null,
        help: help("Welke aanval (vaardigheid) de vijand gebruikt.", "Sleep een vaardigheid uit de Bibliotheek op dit vak.", "Vijand doet niets → controleer of hier een aanval op staat.") },
      // Fase 5: een baas heeft altijd een schild (een sterkere vijand van een plek krijgt het vanzelf).
      shieldAlways: { type: "boolean", required: false, audience: "client", label: "Altijd een schild (baas)",
        ui: ui("🛡️", "toggle", "werkbank", { more: true }), default: false,
        help: help("Heeft deze vijand altijd een schild? Het schild is een blauwe balk over de rode levens: eerst moet het blauw weg, dan pas gaan de levens omlaag. Hoeveel vak 1 en vak 2/3 eraf halen staat in Instellingen > Genezen en effecten.", "Aan voor een baas. Gewone vijanden: uit (een sterkere vijand van een plek krijgt vanzelf een schild, met de grootte hieronder).", "Baas valt om met alleen vak 1 → zet dit aan.") },
      // Kevin 30-11: grootte en terugkomen van het schild per vijand (geldt ook voor een sterkere van een plek).
      shieldPct: { type: "integer", required: false, min: 1, max: 500, audience: "server", label: "Grootte van het schild",
        ui: ui("🟦", "slider", "werkbank", { step: 5, unit: "%", range: [5, 200], more: true }), default: 30,
        help: help("Hoe groot het blauwe schild is, in procent van de levens van deze vijand (100 % = even lang als de rode balk). Geldt als Altijd een schild aan staat, of als hij als sterkere vijand verschijnt.", "20-50 % voor een sterkere vijand, 50-100 % voor een baas.", "Het schild is zo weg → groter. Het duurt eindeloos → kleiner.") },
      shieldBackS: { type: "integer", required: false, min: 0, max: 600, audience: "server", label: "Schild komt terug na",
        ui: ui("⏳", "slider", "werkbank", { step: 5, unit: "s", range: [0, 600], more: true }), default: 15,
        help: help("Na hoeveel seconden het kapotte schild weer vol is. 0 = het komt niet terug (pas weer als de vijand opnieuw verschijnt).", "10-30 s voor een baas die je steeds opnieuw moet openbreken. 0 voor één keer breken.", "Spelers moeten steeds opnieuw het schild slopen → langer of 0.") },
      // U3b (Kevin 1-12): deze vijand kan je even verdoven (niet lopen of aanvallen). Blokken of rollen voorkomt het.
      stunChancePct: { type: "integer", required: false, min: 0, max: 100, audience: "server", label: "Verdooft: kans per klap",
        ui: ui("💫", "slider", "werkbank", { step: 5, unit: "%", range: [0, 100], more: true }), default: 0,
        help: help("Hoe groot de kans is dat een klap van deze vijand je even verdooft: je kunt dan niet lopen of aanvallen. Blokken of rollen voorkomt het.", "0 % voor gewone vijanden, 10-30 % voor een sterke of een baas.", "Spelers staan steeds stil → lager. Blokken heeft geen nut → hoger (blokken voorkomt het).") },
      stunMs: { type: "integer", required: false, min: 200, max: 10000, audience: "server", label: "Verdooft: hoe lang",
        ui: ui("⏱️", "slider", "werkbank", { step: 100, unit: "ms", range: [200, 5000], more: true }), default: 1500,
        help: help("Hoe lang je verdoofd bent.", "1000-2000 ms.", "Verdoofd voelt oneerlijk → korter.") },
      behavior: { type: "select", required: true, options: ACTOR_BEHAVIORS.slice(), optionIcons: { aggressive: "😠", defensive: "🙂", flee: "🐇" }, optionLabels: { aggressive: "Valt aan", defensive: "Alleen terug", flee: "Wild dier (rent weg)" }, audience: "server", label: "Gedrag",
        ui: ui("🧠", "select", "werkbank"), default: "aggressive",
        help: help("Valt de vijand je zelf aan, alleen als jij eerst slaat, of is het een wild dier dat nooit aanvalt en wegrent?", "Valt aan voor gevaarlijke plekken, Alleen terug voor dieren bij het startpunt, Wild dier voor een hert of konijn (rent weg als je dichterbij komt dan 'Ziet je op' of als je hem slaat).", "Beginners worden steeds aangevallen → Alleen terug. Een hert vecht terug → kies Wild dier.") },
      aggroRangeMm: { type: "integer", required: true, min: 0, max: 50000, audience: "server", label: "Ziet je op",
        ui: ui("👁️", "slider", "werkbank", Object.assign({ step: 100, more: true }, M)), default: 8000,
        help: help("Vanaf welke afstand de vijand je opmerkt.", "5 tot 10 meter.", "Vijanden rennen van ver op je af → lager.") },
      leashRangeMm: { type: "integer", required: true, min: 1000, max: 200000, audience: "server", label: "Max. van huis",
        ui: ui("🏠", "slider", "werkbank", Object.assign({ step: 500, range: [1000, 60000], more: true }, M)), default: 20000,
        help: help("Hoe ver de vijand je volgt voor hij terugloopt naar zijn plek.", "Minstens zo groot als 'Ziet je op'; 15-30 m.", "Vijanden volgen je door de hele wereld → lager.") },
      moveSpeedMmPerS: { type: "integer", required: true, min: 0, max: 20000, audience: "server", label: "Loopsnelheid",
        ui: ui("🏃", "slider", "werkbank", { step: 100, unit: "m/s", scale: 1000, more: true }), default: 3000,
        help: help("Hoe snel de vijand loopt.", "2-4 m/s; iets langzamer dan de speler zodat je kunt vluchten.", "Je kunt nooit ontsnappen → lager.") },
      radiusMm: { type: "integer", required: true, min: 200, max: 5000, audience: "client", label: "Botsstraal",
        ui: ui("⭕", "slider", "werkbank", Object.assign({ step: 100, more: true }, M)), default: 600,
        help: help("Hoe breed de vijand is om tegenaan te lopen en aan te klikken.", "Ongeveer de breedte van het model: 0,4-1 m.", "Moeilijk aan te klikken → groter.") },
      lootTableRef: { type: "ref", refKind: "loot_table", required: false, audience: "server", label: "Loot",
        ui: ui("🎁", "ref", "werkbank"), default: null,
        help: help("Wat er valt als de vijand neergaat.", "Sleep een loottabel uit de Bibliotheek op dit vak.", "Er valt niets → controleer de kansen in de loottabel.") },
      xpReward: { type: "integer", required: false, min: 0, max: 1000000, audience: "server", label: "XP",
        ui: ui("⭐", "slider", "werkbank", { step: 1, range: [0, 500], more: true }), default: 10,
        help: help("Hoeveel ervaring je krijgt als je de vijand verslaat.", "10-30 voor gewone vijanden aan het begin.", "Spelers worden te snel sterk → lager.") },
      respawnMs: { type: "integer", required: true, min: 1000, max: 86400000, audience: "server", label: "Terug na",
        ui: ui("⏳", "slider", "werkbank", { step: 1000, unit: "s", scale: 1000, range: [1000, 900000], more: true }), default: 30000, help: HELP_RESPAWN },
      hitSoundAssetId: { type: "asset", assetType: "audio", required: false, maxLength: 160, audience: "client", label: "Geluid bij raak",
        ui: ui("🔊", "asset", "werkbank", { more: true }), default: null, help: soundHelp("als de vijand geraakt wordt") },
      deathSoundAssetId: { type: "asset", assetType: "audio", required: false, maxLength: 160, audience: "client", label: "Geluid bij neervallen",
        ui: ui("🔇", "asset", "werkbank", { more: true }), default: null, help: soundHelp("als de vijand neervalt") }
    }
  },
  actor_spawn: {
    label: "Vijand (plek)",
    icon: "📍",
    place: "werkbank",
    singleton: false,
    domain: "actors",
    idField: "spawnId",
    fields: {
      spawnId: { type: "id", required: true, maxLength: 120, audience: "server", label: "Plek-ID",
        ui: ui("🔖", "id", "werkbank", { more: true }), default: null, help: HELP_ID("deze plek") },
      archetypeRef: { type: "ref", refKind: "actor_archetype", required: true, audience: "server", label: "Vijand",
        ui: ui("👹", "ref", "werkbank"), default: null,
        help: help("Welke vijand hier staat.", "Sleep een vijand uit de Bibliotheek op dit vak.", "Verkeerde vijand → sleep een andere erop.") },
      regionRef: { type: "ref", refKind: "region", required: false, audience: "server", label: "Gebied",
        ui: ui("🗺️", "ref", "viewport", { more: true }), default: null,
        help: help("In welk gebied deze plek ligt (leeg = gewoon in de wereld).", "Wordt vanzelf gekozen als je de plek in een gebied zet; leeg mag ook.", "Melding 'buiten gebied' → sleep de plek binnen het gebied of maak dit vak leeg.") },
      xMm: mmField("X", "↔️"),
      zMm: mmField("Z", "↕️"),
      // Kevin 10-11: welke kant de vijand op kijkt als hij thuis staat (R in de 3D-view).
      rotationY: { type: "number", required: false, min: 0, max: 359, audience: "server", label: "Draaien",
        ui: ui("🔄", "slider", "viewport", { step: 1, unit: "°", more: true }), default: 0,
        help: help("Welke kant de vijand op kijkt als hij op zijn plek staat.", "Klik hem in de 3D-view en druk R, of schuif hier.", "Staat met zijn rug naar het pad → draai hem.") },
      // Fase 5: af en toe verschijnt hier een sterkere (meer levens, harder, met schild en meer XP).
      eliteChancePct: { type: "integer", required: false, min: 0, max: 100, audience: "server", label: "Kans op een sterkere",
        ui: ui("🎲", "slider", "werkbank", { step: 1, unit: "%", group: ELITE_GROUP }), default: 10,
        help: help("Hoe vaak hier een sterkere vijand verschijnt in plaats van de gewone (bij elke keer dat hij terugkomt). Een sterkere heeft een schild (icoon boven de naam) dat je met vak 2 of 3 breekt.", "10 % = ongeveer 1 op de 10. 0 % = nooit.", "Spelers lopen steeds tegen sterkere aan → lager. Nooit een uitdaging → hoger.") },
      eliteStrengthPct: { type: "integer", required: false, min: 100, max: 1000, audience: "server", label: "Hoeveel sterker",
        ui: ui("💪", "slider", "werkbank", { step: 10, unit: "%", range: [100, 500], group: ELITE_GROUP }), default: 200,
        help: help("Hoeveel levens, schade en XP een sterkere heeft vergeleken met de gewone vijand.", "200 % = dubbel zoveel levens, schade en XP.", "Sterkere is niet te doen → lager.") },
      walkMode: { type: "select", required: false, options: ["stand", "wander", "route"], optionIcons: { stand: "🧍", wander: "🚶", route: "🛣️" },
        optionLabels: { stand: "Staat stil", wander: "Loopt rond", route: "Loopt een route" }, audience: "server", label: "Lopen",
        ui: ui("🚶", "select", "werkbank", { group: WALK_GROUP }), default: "stand",
        help: help("Staat de vijand op zijn plek, loopt hij rond, of loopt hij een route die jij tekent (ook door de lucht)? Ziet hij je, dan vecht hij; daarna loopt hij terug en gaat verder.",
          "Staat stil voor een wachter bij een poort, Loopt rond voor een wolf, Loopt een route voor een patrouille of een draak die rondvliegt: kies hem in de 3D-view, druk F en klik de punten.",
          "Hij loopt door een muur → teken een punt om de muur heen. Hij vliegt te hoog om te raken → hij landt vanzelf als hij vecht.") },
      // Werkbank Fase 10 (Kevin 15-11): rondwandelen rond zijn plek als hij niet vecht (0 = blijft staan).
      wanderRadiusMm: { type: "integer", required: false, min: 0, max: 50000, audience: "server", label: "Rondwandelen",
        ui: ui("📏", "slider", "werkbank", Object.assign({ step: 500, range: [0, 30000], group: WALK_GROUP, when: { key: "walkMode", is: ["wander"] } }, M)), default: 0,
        help: help("Hoe ver de vijand rondwandelt rond zijn plek als hij niet vecht. 0 m = hij blijft staan.", "3-8 m voor een wolf of een wild dier, 0 m voor een wachter bij een poort.", "Loopt te ver weg van zijn plek → kleiner. Staat er stijf bij → groter.") },
      route: routeField("Route", "server", WALK_GROUP, ROUTE_ON, "deze vijand"),
      routeEnd: routeEndField("server", WALK_GROUP, ROUTE_ON),
      walkSpeed: { type: "number", required: false, min: 0.3, max: 30, audience: "server", label: "Hoe snel",
        ui: ui("💨", "slider", "werkbank", { step: 0.1, unit: "m/s", range: [0.5, 20], group: WALK_GROUP, when: ROUTE_ON }), default: 2,
        help: help("Hoe snel de vijand zijn route loopt (of vliegt) als hij niet vecht. Vechten gaat met de Loopsnelheid van de vijand.", "1-2 m/s voor een patrouille, 8-15 m/s voor een draak in de lucht.", "Zijn benen gaan sneller dan hij vooruit komt → maak hem sneller of kies een rustiger animatie.") },
      walkSound: { type: "asset", assetType: "audio", required: false, maxLength: 160, audience: "server", label: "Geluid tijdens lopen",
        ui: ui("🔊", "asset", "werkbank", { group: WALK_GROUP, when: WALKS }), default: null,
        help: help("Een geluid dat speelt terwijl de vijand loopt of vliegt (voetstappen, vleugels). Hoe dichterbij, hoe harder.", "Sleep een kort geluid dat mooi rondloopt. Leeg = stil.", "Te druk → kies een zachter geluid; spelers zetten het uit met Muziek en geluid.") },
      walkSoundRange: soundRangeField("deze vijand", 25, "werkbank", { group: WALK_GROUP, when: WALKS }),
      // Kevin 16-11: een groepje rond deze vijand (bijv. 5 wolven rond een groepsbaas). Ze lopen met hem mee en vechten samen.
      followers: { type: "refList", refKinds: ["actor_archetype"], columns: [{ key: "count", label: "Hoeveel", icon: "🔢", min: 1, max: 12, default: 1 }],
        required: false, minItems: 0, maxItems: 6, audience: "server", label: "Met een groepje",
        ui: ui("👥", "refList", "werkbank", { group: PACK_GROUP }), default: [],
        help: help("Vijanden die bij deze vijand horen. Ze staan of lopen in een kring om hem heen, lopen zijn route mee, en vallen je allemaal tegelijk aan als je er één raakt of te dichtbij komt.",
          "Sleep een vijand uit de Bibliotheek erop en zet Hoeveel op 3-6. Zet bij deze vijand zelf eventueel Groepsbaas aan.",
          "Te zwaar voor één speler → minder in het groepje, of een zwakkere vijand erin.") },
      patrolPointsMm: { type: "pointList", required: false, minItems: 2, maxItems: 16, min: -MAX_WORLD_MM, max: MAX_WORLD_MM, audience: "server", label: "Looproute",
        ui: ui("🧭", "points", "viewport"), default: null,
        help: help("De punten waar de vijand langs loopt als hij niet vecht.", "2-5 punten dicht bij de plek; teken ze in de 3D-view.", "Vijand loopt door muren → zet de punten op een open pad.") }
    }
  }
};
