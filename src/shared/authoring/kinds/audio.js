// Audio ronde 1 (Kevin 20-12): alle geluiden van een character onder 1 kap.
// - Instellingen > 🔊 Geluidsprofiel: per soort beweging (stappen, geraakt, sterven, aanval, blokken ...) een lijstje
//   varianten. De soorten zijn vast (zelfde lijst als de speleranimaties), dus een profiel past op elke NPC of vijand.
//   Een 🧍 Lichaam kiest zijn profiel (Man, Vrouw); een NPC of vijand kan een ander profiel kiezen (wolf, reus).
// - Instellingen > 🔔 Geluid: één lijstje varianten voor een vaardigheid (bij start, bij de zwaai, bij raak).
// De game kiest steeds willekeurig een variant (nooit twee keer dezelfde na elkaar), iets hoger of lager.
import { HELP_ID, help, ui } from "./ui.js";

export const SOUND_GROUP = "🔊 Geluid";
const FIGHT_GROUP = "⚔️ Vechten";

// De vaste soorten van een geluidsprofiel: veld -> animatiestand in de game.
export const SOUND_PROFILE_ROWS = Object.freeze({
  stepSounds: "step",
  hitSounds: "hit",
  deathSounds: "death",
  attackSounds: "attack",
  castSounds: "cast",
  blockSounds: "block",
  rollSounds: "roll",
  stunnedSounds: "stunned"
});

// Audio A4 (Kevin 20-12): knopgeluiden (Instellingen > 🖱️ Knopgeluiden): veld -> moment in de game.
export const UI_SOUND_ROWS = Object.freeze({
  clickSounds: "click",
  openSounds: "open",
  closeSounds: "close",
  denySounds: "deny",
  // Kevin 22-12: iets in je tas, level omhoog en quest klaar (klinken via het schuifje Effecten).
  pickupSounds: "pickup",
  levelSounds: "level",
  questSounds: "quest"
});
const MOMENT_GROUP = "🎉 Oppakken en vieren";

const soundList = (label, icon, place, extra, helpText) => ({ type: "assetList", assetType: "audio", required: false, minItems: 0, maxItems: 12, maxLength: 160,
  audience: "client", label, ui: ui(icon, "assetList", place, Object.assign({ sound: true }, extra)), default: [], help: helpText });
const int = (label, icon, def, min, max, extra, helpText) => ({ type: "integer", required: false, min, max, audience: "client", label,
  ui: ui(icon, "slider", "instellingen", Object.assign({ step: 1 }, extra)), default: def, help: helpText });

const VOLUME_HELP = help("Hoe hard deze geluiden klinken. Het basisvolume van elk bestand (Assets) en het schuifje van de speler tellen er nog bij.",
  "100 %. Stappen vaak 60-80 %, sterven of een grote klap 100-150 %.", "Te hard naast de muziek → lager. Je hoort het bijna niet → hoger of zet het basisvolume van het bestand hoger.");
const RANGE_HELP = help("Tot hoeveel meter je dit hoort. Hoe dichterbij, hoe harder; op deze afstand is het stil.",
  "15-25 m voor stappen en geraakt; 30-40 m voor een spreuk of een grote klap.", "Je hoort spelers ver weg nog lopen → lager. Je hoort iets pas als het naast je staat → hoger.");
const VARIATION_HELP = help("Hoeveel de toonhoogte en de hardheid per keer verschillen, zodat het niet als een machine klinkt.",
  "5-10 %. 0 % = elke keer precies gelijk.", "Het klinkt raar of te hoog → lager. Het klinkt nog steeds steeds hetzelfde → hoger of zet er meer varianten in.");
// Kevin 21-12: met veel geluiden wordt de lijst in Instellingen te lang; een map houdt ze bij elkaar (Zwaard, Man, Vuur).
const folderField = (kind, voorbeeld) => ({ type: "text", required: false, maxLength: 40, audience: "client", label: "Map",
  ui: ui("📁", "text", "instellingen", { folderOf: kind }), default: "",
  help: help("In welke map dit in de lijst staat, zodat je het later snel terugvindt. Alleen voor de editor; de game doet er niets mee.",
    voorbeeld + " Kies een map die er al is uit de lijst, of typ een nieuwe.", "Je vindt iets niet terug → zoek bovenin de lijst op de naam, of kijk onder Zonder map.") });
const rowHelp = (moment, goed) => help("Wat je hoort " + moment + ". Sleep een paar korte bestanden uit Assets; de game kiest elke keer een andere. ▶ = luisteren.",
  goed, "Klinkt steeds hetzelfde → zet er meer varianten in (3-5). Te laat of te vroeg → knip de stilte aan het begin van het bestand weg.");

// Audio A2 (Kevin 22-12): stappen per ondergrond. Een 👣 Ondergrond (Gras, Steen, Hout, Water ...) kies je bij een textuur in
// Terrein > Verf, bij de Grond (gum), bij een Loopvlak (wint van wat eronder ligt) en bij Water. Elk geluidsprofiel heeft per
// ondergrond een rij stappen; een lege rij = de gewone 👣 Stappen.
export const SURFACE_STEPS_GROUP = "👣 Stappen per ondergrond";

export const AUDIO_KINDS = {
  sound_profile: {
    label: "Geluidsprofiel",
    plural: "Geluidsprofielen",
    icon: "🔊",
    place: "instellingen",
    singleton: false,
    domain: "project",
    idField: "soundProfileId",
    fields: {
      soundProfileId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Profiel-ID",
        ui: ui("🔖", "id", "instellingen", { more: true }), default: null, help: HELP_ID("dit geluidsprofiel") },
      displayName: { type: "text", required: true, maxLength: 40, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "instellingen"), default: "",
        help: help("De naam van dit profiel, bijv. Man, Vrouw, Wolf of Reus.", "Eén kort woord: wie klinkt zo.", "Twee profielen heten hetzelfde → geef ze een eigen naam.") },
      folder: folderField("sound_profile", "Bijv. Mensen, Dieren of Monsters."),
      volumePct: int("Hard", "🔊", 100, 0, 300, { unit: "%", range: [0, 200] }, VOLUME_HELP),
      rangeMeters: int("Hoorbaar tot", "📏", 20, 2, 200, { unit: "m", range: [2, 80] }, RANGE_HELP),
      variationPct: int("Variatie", "🎲", 8, 0, 50, { unit: "%", range: [0, 30], more: true }, VARIATION_HELP),
      stepSounds: soundList("Stappen", "👣", "instellingen", {},
        rowHelp("bij elke stap: precies als een voet neerkomt in de loop- of ren-animatie. Dit is de gewone rij; per ondergrond kan het anders (blok 👣 Stappen per ondergrond)", "3-6 korte stappen (0,2-0,5 s), bijv. Man_Stap_1 t/m Man_Stap_5.")),
      surfaceSteps: { type: "soundMap", refKind: "step_surface", required: false, maxKeys: 40, maxItems: 12, maxLength: 160, audience: "client", label: "Stappen per ondergrond",
        ui: ui("👣", "soundMap", "instellingen", { group: SURFACE_STEPS_GROUP }), default: null,
        help: help("Per ondergrond (Gras, Steen, Hout, Water ...) eigen stappen. De game kijkt bij elke stap wat onder de voet ligt: eerst een Loopvlak, dan Water, dan de verf in Terrein.",
          "3-5 stappen per rij, bijv. Man_Stap_Gras_1 t/m _5. Lege rij = de gewone 👣 Stappen.",
          "Geen rijen te zien → maak eerst ondergronden bij Instellingen > 👣 Ondergronden. Je hoort de gewone stappen → kies bij de textuur in Terrein > Verf een ondergrond.") },
      hitSounds: soundList("Geraakt", "💥", "instellingen", {},
        rowHelp("als hij geraakt wordt (de schrik-animatie)", "3-4 korte kreunen of tikken.")),
      deathSounds: soundList("Sterven", "💀", "instellingen", {},
        rowHelp("als hij neervalt", "2-3 geluiden; mag iets langer (0,5-1,5 s).")),
      attackSounds: soundList("Aanval (stem/zwaai)", "⚔️", "instellingen", { group: FIGHT_GROUP },
        rowHelp("als hij uithaalt (de aanval-animatie begint): een kreun of zwaai. Het wapen- of spreukgeluid zelf staat bij de vaardigheid", "3-4 korte kreunen.")),
      castSounds: soundList("Spreuk (stem)", "✨", "instellingen", { group: FIGHT_GROUP },
        rowHelp("als hij een spreuk begint (de cast-animatie)", "2-3 korte geluiden.")),
      blockSounds: soundList("Blokken", "🛡️", "instellingen", { group: FIGHT_GROUP },
        rowHelp("als hij gaat blokken", "2-3 korte geluiden, bijv. schild omhoog.")),
      rollSounds: soundList("Rollen", "🔄", "instellingen", { group: FIGHT_GROUP },
        rowHelp("als hij rolt", "2-3 korte geluiden, bijv. kleding en een zucht.")),
      stunnedSounds: soundList("Verdoofd", "💫", "instellingen", { group: FIGHT_GROUP },
        rowHelp("als hij verdoofd raakt", "1-3 geluiden."))
    }
  },
  step_surface: {
    label: "Ondergrond",
    plural: "Ondergronden",
    icon: "👣",
    place: "instellingen",
    singleton: false,
    domain: "project",
    idField: "stepSurfaceId",
    fields: {
      stepSurfaceId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Ondergrond-ID",
        ui: ui("🔖", "id", "instellingen", { more: true }), default: null, help: HELP_ID("deze ondergrond") },
      displayName: { type: "text", required: true, maxLength: 40, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "instellingen"), default: "",
        help: help("Waar je over loopt: bijv. Gras, Steen, Zand, Hout of Water. Kies hem bij een textuur in Terrein > Verf, bij een Loopvlak of bij Water; in elk geluidsprofiel vul je per ondergrond de stappen in.",
          "Eén woord. Licht gras, donker gras en bloemen kunnen allemaal Gras zijn: dan vul je maar 1 rij in.", "Twee ondergronden heten hetzelfde → geef ze een eigen naam of gebruik er één.") }
    }
  },
  sound: {
    label: "Geluid",
    plural: "Geluiden",
    icon: "🔔",
    place: "instellingen",
    singleton: false,
    domain: "project",
    idField: "soundId",
    fields: {
      soundId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Geluid-ID",
        ui: ui("🔖", "id", "instellingen", { more: true }), default: null, help: HELP_ID("dit geluid") },
      displayName: { type: "text", required: true, maxLength: 60, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "instellingen"), default: "",
        help: help("De naam van dit geluid, bijv. Zwaard zwaai of Vuurbal raak.", "Zeg wat het is en wanneer.", "Je kunt hem niet vinden bij de vaardigheid → geef hem een duidelijkere naam.") },
      folder: folderField("sound", "Bijv. Zwaard, Boog, Vuur of Ijs (1 map per wapen of soort spreuk)."),
      files: soundList("Varianten", "🔉", "instellingen", {},
        help("De bestanden van dit geluid. De game kiest elke keer een andere. ▶ = luisteren.",
          "3-5 korte bestanden van hetzelfde geluid, bijv. Zwaard_Zwaai_1 t/m Zwaard_Zwaai_4.",
          "Klinkt steeds hetzelfde → zet er meer varianten in. Te laat → knip de stilte aan het begin weg.")),
      volumePct: int("Hard", "🔊", 100, 0, 300, { unit: "%", range: [0, 200] }, VOLUME_HELP),
      rangeMeters: int("Hoorbaar tot", "📏", 30, 2, 200, { unit: "m", range: [2, 80] }, RANGE_HELP),
      variationPct: int("Variatie", "🎲", 8, 0, 50, { unit: "%", range: [0, 30], more: true }, VARIATION_HELP)
    }
  },
  ui_sounds: {
    label: "Knopgeluiden",
    icon: "🖱️",
    place: "instellingen",
    singleton: true,
    domain: "project",
    fields: {
      clickSounds: soundList("Klik", "👆", "instellingen", {},
        rowHelp("als je op een knop in het spelscherm klikt (niet bij de aanvalsknoppen: die hebben hun eigen geluid)", "1-3 heel korte tikjes (0,05-0,15 s).")),
      openSounds: soundList("Venster open", "📂", "instellingen", {},
        rowHelp("als een venster opengaat: tas, kaart, quests, instellingen of een gesprek", "1-2 korte geluiden (0,1-0,4 s), bijv. papier of leer.")),
      closeSounds: soundList("Venster dicht", "📕", "instellingen", {},
        rowHelp("als een venster dichtgaat", "1-2 korte geluiden, iets lager dan Venster open.")),
      denySounds: soundList("Kan niet", "🚫", "instellingen", {},
        rowHelp("als iets niet kan: te weinig mana, een leeg vak, te ver weg of een foutmelding", "1 kort, dof geluid (0,1-0,3 s).")),
      pickupSounds: soundList("Item oppakken", "🎒", "instellingen", { group: MOMENT_GROUP },
        rowHelp("als er iets nieuws in je tas komt (oppakken, buit, geld van een vijand, kopen of een beloning). Heeft een item een eigen Geluid bij oppakken, dan klinkt dat", "2-4 korte geluiden (0,1-0,4 s), bijv. een plof of leer.")),
      levelSounds: soundList("Level omhoog", "⭐", "instellingen", { group: MOMENT_GROUP },
        rowHelp("als je een level omhoog gaat, gelijk met de melding in beeld", "1 vrolijk geluid, mag langer (1-3 s).")),
      questSounds: soundList("Quest klaar", "🏆", "instellingen", { group: MOMENT_GROUP },
        rowHelp("als een quest klaar is, gelijk met Quest voltooid! in beeld", "1 geluid, mag langer (1-3 s).")),
      volumePct: int("Hard", "🔊", 100, 0, 300, { unit: "%", range: [0, 200] },
        help("Hoe hard deze geluiden klinken. Het basisvolume van elk bestand (Assets) telt er nog bij, en het schuifje van de speler: Knoppen, of Effecten voor oppakken, level omhoog en quest klaar.",
          "60-100 %. Knoppen hoor je heel vaak, dus liever te zacht dan te hard.", "Je hoort niets → kijk of er bestanden in de rijen staan en of Knoppen in de game niet op 0 % staat.")),
      variationPct: int("Variatie", "🎲", 4, 0, 50, { unit: "%", range: [0, 30], more: true }, VARIATION_HELP)
    }
  }
};

// Een item met een eigen geluid bij oppakken (een zwaard rinkelt, een drankje klokt).
export const pickupSoundField = (place) => ({ type: "ref", refKind: "sound", required: false, audience: "client", label: "Geluid bij oppakken",
  ui: ui("🎒", "ref", place, { group: SOUND_GROUP }), default: null,
  help: help("Wat je hoort als dit item in je tas komt.", "Leeg = Item oppakken bij Instellingen > 🖱️ Knopgeluiden. Kies een 🔔 Geluid voor iets dat anders klinkt, bijv. Zwaard of Drankje.",
    "Je hoort het gewone geluid → kijk of het 🔔 Geluid bestanden heeft en doe SAVE TO GAME.") });

// Audio A4: Hoorbaar tot bij "Geluid tijdens lopen" (NPC, vijand) en het geluid van een vlieger.
export const soundRangeField = (wie, def, place, extra = {}) => ({ type: "number", required: false, min: 2, max: 200, audience: "client", label: "Hoorbaar tot",
  ui: ui("📏", "slider", place, Object.assign({ step: 1, unit: "m", range: [5, 100] }, extra)), default: def,
  help: help("Tot hoeveel meter je dit geluid van " + wie + " hoort. Hoe dichterbij, hoe harder; op deze afstand is het stil.",
    "15-25 m voor voetstappen of belletjes, 60-100 m voor een draak.", "Je hoort het door het hele dorp → lager. Je hoort het pas als je ernaast staat → hoger.") });

// Een NPC, vijand of lichaam kiest zijn profiel (slepen of kiezen uit de lijst).
export const soundProfileField = (wie, place, extra = {}) => ({ type: "ref", refKind: "sound_profile", required: false, audience: "client", label: "Geluidsprofiel",
  ui: ui("🔊", "ref", place, extra), default: null,
  help: help("Welke geluiden " + wie + " maakt: stappen, geraakt, sterven, aanval, blokken en rollen (Instellingen > 🔊 Geluidsprofiel).",
    "Leeg = het profiel van zijn 🧍 Lichaam (Man, Vrouw). Kies alleen iets voor een dier of monster, of iemand die anders klinkt.",
    "Je hoort niets → kies een profiel, of zet er bij het Lichaam een, en kijk of de rijen in het profiel bestanden hebben.") });

const timelineMs = (label, wat, leeg) => ({ type: "integer", required: false, min: 0, max: 3000, audience: "client", label,
  ui: ui("🎬", "slider", "werkbank", { group: SOUND_GROUP, timeline: true, unit: "ms", step: 10, range: [0, 3000] }), default: null,
  help: help("Wanneer " + wat + " begint, in ms vanaf het begin van de animatie. Zet je door de balk op de 🎬 Tijdlijn te schuiven.",
    "Leeg = " + leeg + ".", "Klinkt te vroeg of te laat → schuif de balk op de tijdlijn.") });

// Vaardigheid: geluid bij start, bij de zwaai (valt op Moment van de klap) en bij raak. Kevin 21-12: "klap" heet "zwaai".
export const abilitySoundFields = (place) => ({
  soundStartRef: { type: "ref", refKind: "sound", required: false, audience: "client", label: "Geluid bij start",
    ui: ui("▶️", "ref", place, { group: SOUND_GROUP }), default: null,
    help: help("Wat je hoort zodra de animatie begint (wapen ophalen, spreuk laden).", "Een 🔔 Geluid met 2-4 varianten. Leeg = niets.", "Je hoort het te vroeg → zet het bij Geluid bij de zwaai.") },
  soundReleaseRef: { type: "ref", refKind: "sound", required: false, audience: "client", label: "Geluid bij de zwaai",
    ui: ui("💨", "ref", place, { group: SOUND_GROUP }), default: null,
    help: help("Wat je hoort als het wapen zwaait, de pijl wegschiet of de spreuk loskomt. Klinkt op het Moment van de klap (bij Speler), dus gelijk met de animatie.",
      "Een 🔔 Geluid met 3-5 varianten.", "Niet gelijk met de animatie → schuif Moment van de klap (bij Speler) tot het klopt.") },
  // Kevin 21-12: waar de geluiden op de 🎬 Tijdlijn staan (ms vanaf het begin van de animatie). Leeg = vanzelf:
  // start op 0, zwaai en raak op het Moment van de klap. Je zet ze door de balken te schuiven (geen eigen vak).
  soundStartAtMs: timelineMs("Start-geluid op", "het geluid bij start", "0"),
  soundReleaseAtMs: timelineMs("Zwaai-geluid op", "het geluid bij de zwaai", "het Moment van de klap"),
  soundHitAtMs: timelineMs("Raak-geluid op", "het geluid bij raak", "het Moment van de klap (bij een schot of spreuk komt de vlucht er nog bij)"),
  soundHitRef: { type: "ref", refKind: "sound", required: false, audience: "client", label: "Geluid bij raak",
    ui: ui("🎯", "ref", place, { group: SOUND_GROUP }), default: null,
    help: help("Wat je hoort als de klap of spreuk het doel raakt (de inslag bij de vijand).", "Een 🔔 Geluid met 3-5 varianten, bijv. Zwaard raak.", "Je hoort het ook bij missen → dat kan niet: het klinkt alleen bij een echte raak.") }
});

// Audio A2: welke ondergrond iets is (textuur, grond, loopvlak, water). Leeg = de gewone stappen.
export const stepSurfaceField = (wat, place, extra = {}) => ({ type: "ref", refKind: "step_surface", required: false, audience: "client", label: "Ondergrond (stappen)",
  ui: ui("👣", "ref", place, extra), default: null,
  help: help("Hoe stappen klinken op " + wat + " (Gras, Steen, Hout ...). Elk geluidsprofiel heeft per ondergrond een rij stappen.",
    "Kies uit de lijst. Leeg = de gewone 👣 Stappen van het profiel.",
    "Je hoort de gewone stappen → kies hier een ondergrond en vul in het geluidsprofiel die rij in. Lijst leeg → maak ondergronden bij Instellingen > 👣 Ondergronden.") });
