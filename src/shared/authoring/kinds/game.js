// Terugbouw zonder nodes (28-10): de spel-onderdelen die vroeger alleen als node bestonden, nu als kaart.
// Valuta, NPC (praten, winkel, crafting), Quest en Recept staan in de Werkbank;
// placed_model blijft het interne document per wereldinstantie, maar staat niet als Bibliotheek-soort in beeld.
// Speler en Game-scherm (HUD) staan onder Instellingen. De wereldbouwer maakt hieruit de spelwereld.
import { HELP_ID, HELP_MODEL, HELP_NAME, HELP_SCALE, help, routeEndField, routeField, ui } from "./ui.js";
import { FLAG_SCOPES, QUEST_LIMITS, QUEST_SPAWN_LIMITS } from "../../../../apps/web/public/shared/quest-graph.js";
import { professionFields, recipeLearnFields, workstationProfessionField } from "./profession.js";
import { lightFields } from "./light-fields.js";

const idField = (label, wat) => ({ type: "id", required: true, maxLength: 120, audience: "client", label,
  ui: ui("🔖", "id", "werkbank", { more: true }), default: null, help: HELP_ID(wat) });
const nameField = (wat) => ({ type: "text", required: true, maxLength: 80, audience: "client", label: "Naam",
  ui: ui("🏷️", "text", "werkbank"), default: "", help: HELP_NAME(wat) });
const int = (label, icon, def, min, max, place, extra, helpText) => ({ type: "integer", required: false, min, max, audience: "client", label,
  ui: ui(icon, "slider", place, Object.assign({ step: 1 }, extra)), default: def, help: helpText });
const toggle = (label, icon, def, place, helpText, extra = {}) => ({ type: "boolean", required: false, audience: "client", label,
  ui: ui(icon, "toggle", place, extra), default: def, help: helpText });
const colorSetting = (label, icon, def, group, helpText) => ({ type: "color", required: false, audience: "client", label,
  ui: ui(icon, "color", "instellingen", { group, more: true }), default: def, help: helpText });
const textSetting = (label, icon, def, group, helpText) => ({ type: "text", required: false, maxLength: 40, audience: "client", label,
  ui: ui(icon, "text", "instellingen", { group, more: true }), default: def, help: helpText });
const selectSetting = (label, icon, def, options, optionLabels, group, helpText) => ({ type: "select", required: false, options,
  optionLabels, audience: "client", label, ui: ui(icon, "select", "instellingen", { group, more: true }), default: def, help: helpText });
const refField = (label, icon, refKind, required, helpText, extra = {}) => ({ type: "ref", refKind, required, audience: "client", label,
  ui: ui(icon, "ref", "werkbank", extra), default: null, help: helpText });
// Een lijst regels { ref, aantal/prijs }: slepen of kiezen per regel (zie werkbank-docs.js refListControl).
const refList = (label, icon, refKinds, columns, place, helpText, extra = {}) => Object.assign({ type: "refList", refKinds, columns,
  required: false, minItems: 0, maxItems: 24, audience: "client", label, ui: ui(icon, "refList", place), default: [], help: helpText }, extra);
// U2b: lijsten voor Character maken (modellen om te slepen en kleuren).
const lookParts = (label, icon, helpText) => ({ type: "assetList", assetType: "model", required: false, minItems: 0, maxItems: 24, maxLength: 160,
  audience: "client", label, ui: ui(icon, "assetList", "instellingen"), default: [], help: helpText });
const colorList = (label, icon, helpText) => ({ type: "colorList", required: false, maxItems: 12, audience: "client", label,
  ui: ui(icon, "colorList", "instellingen"), default: null, help: helpText });
const AMOUNT = Object.freeze({ key: "amount", label: "Aantal", icon: "🔢", min: 1, max: 1000000, default: 1 });

const POS_HELP = help(
  "Waar dit in de wereld staat.",
  "Klik het in de 3D-view en druk G om te verplaatsen; het getal volgt vanzelf.",
  "Staat in een muur of zweeft → klik het in de 3D-view en verplaats het met G."
);
const pos = (label, icon, more = false) => ({ type: "number", required: true, min: -100000, max: 100000, audience: "client", label,
  ui: ui(icon, "slider", "viewport", { step: 0.1, unit: "m", more }), default: 0, help: POS_HELP });
const height = { type: "number", required: false, min: -1000, max: 10000, audience: "client", label: "Hoogte",
  ui: ui("↕️", "slider", "viewport", { step: 0.1, unit: "m", more: true }), default: 0, help: POS_HELP };
const turn = (place, more) => ({ type: "number", required: false, min: 0, max: 359, audience: "client", label: "Draaien",
  ui: ui("🔄", "slider", place, { step: 1, unit: "°", more }), default: 0,
  help: help("Welke kant het op kijkt.", "Schuif tot het de goede kant op kijkt, of klik het in de 3D-view en druk R.", "Staat met de rug naar de speler → draai 180°.") });
const clipField = (label, icon) => ({ type: "text", required: false, maxLength: 120, audience: "client", label,
  ui: ui(icon, "select", "werkbank", { optionsFrom: "clips:modelAssetId", more: true }), default: null,
  help: help("Welke animatie uit het model speelt als hij stilstaat.", "Kies uit de lijst; die komt uit het model dat je erop sleepte.", "Staat stijf → kies een andere animatie of controleer of het model animaties heeft.") });

// Quest Builder stap 9: een NPC of model staat er alleen als een vlag aan (of uit) staat, per speler (bijv. een poort die opengaat).
const flagGate = (wat) => ({
  flagRef: refField("Alleen als vlag", "🚩", "world_flag", false,
    help("Staat " + wat + " er alleen als een vlag aan (of uit) staat? Per speler: de een ziet hem wel, de ander niet. Ook botsen en praten volgen dit.",
      "Leeg = altijd. Sleep een 🚩 Vlag uit de Bibliotheek, bijv. Poort open; een quest zet hem aan.", "Niemand ziet " + wat + " → kijk of een quest de vlag wel aanzet."),
    { more: true }),
  flagOn: { type: "select", required: false, options: ["on", "off"], optionLabels: { on: "De vlag staat aan", off: "De vlag staat uit" }, audience: "client", label: "Wanneer",
    ui: ui("🔁", "select", "werkbank", { more: true }), default: "on",
    help: help("Staat " + wat + " er als de vlag aan is, of juist als hij uit is?", "Aan: verschijnt na de quest. Uit: verdwijnt na de quest (bijv. een dichte poort).", "Het werkt andersom → kies de andere.") }
});

const CLASS_HEAL_GROUP = "💚 Terugkrijgen en genezen";
const CLASS_GROW_GROUP = "📈 Groeit per level";
const SCALE_GROUP = "⚖️ Schaling: oud gebied blijft een gevecht";
const SCALE_ON = Object.freeze({ key: "levelScaling", is: [true] });
const SHIELD_GROUP = "🛡️ Schild van sterkere vijanden";
// U3b (Kevin 1-12): blokken en rollen zoals ESO, zonder extra balk (alleen een wachttijd op rollen).
const MOVE_GROUP = "🤸 Blokken en rollen";
// Werkbank Fase 10: een model dat rondjes vliegt (vogels, draak).
const FLY_GROUP = "🦅 Vliegen";
const FLY_ON = Object.freeze({ key: "fly", is: [true] });
const PLAYER_LOOK_GROUP = "🧍 Uiterlijk en animaties";
// U2b-2: kiesscherm in de wereld (een 🧊 Model als dummy).
const STAGE_GROUP = "🎬 Kiesscherm";
const STAGE_ON = Object.freeze({ key: "characterStage", is: [true] });
// U2b: Character maken, lengte van/tot in een uitklapblok.
const LOOK_HEIGHT_GROUP = "📏 Lengte";
const PLAYER_ANIMATION_STATES = Object.freeze([
  { key: "idle", label: "Idle", icon: "🧍" },
  { key: "walk", label: "Walk", icon: "🚶" },
  { key: "run", label: "Run", icon: "🏃" },
  { key: "attack", label: "Attack", icon: "⚔️" },
  { key: "cast", label: "Cast / skill", icon: "✨" },
  { key: "block", label: "Block", icon: "🛡️" },
  { key: "roll", label: "Roll", icon: "🔄" },
  { key: "hit", label: "Hit", icon: "💥" },
  { key: "stunned", label: "Stunned", icon: "💫" },
  { key: "death", label: "Death", icon: "💀" }
]);
// Werkbank Fase 10 (Kevin 16-11): een eigen route (tekenen in de 3D-view zoals de Weg), voor een NPC en voor vliegers.
const WALK_GROUP = "🚶 Lopen";
// M4 (Kevin 16-12): het lichaam (Model = Man.glb of Vrouw.glb), het uiterlijk en wat de NPC draagt, in 1 uitklapblok.
const LOOK_GROUP = "🧍 Uiterlijk en kleding";
const npcLookPart = (label, icon, list, wat) => ({ type: "text", required: false, maxLength: 160, audience: "client", label,
  ui: ui(icon, "select", "werkbank", { optionsFrom: "look:" + list + ":modelAssetId", group: LOOK_GROUP }), default: null,
  help: help("Welk " + wat + " de NPC heeft. De keuzes komen van zijn lichaam (Instellingen > 🧍 Lichaam, bij het Model) of anders van ✂️ Character maken.",
    "Kies er een uit de lijst; (geen) = wat in het model zelf zit.", "De lijst is leeg of het past niet → kijk of het Model een 🧍 Lichaam-kaart heeft met " + wat + "en erin.") });
const npcLookColor = (label, icon, list) => ({ type: "text", required: false, maxLength: 7, audience: "client", label,
  ui: ui(icon, "select", "werkbank", { optionsFrom: "lookColors:" + list, swatches: true, group: LOOK_GROUP }), default: null,
  help: help("De " + label.toLowerCase() + " van de NPC, uit de kleuren van ✂️ Character maken.", "Klik een kleur; (geen) = de kleur uit Blender.", "Je ziet geen kleuren → zet ze eerst in Instellingen > ✂️ Character maken.") });
const WALKS = Object.freeze({ key: "walkMode", is: ["wander", "route"] });
const NPC_ROUTE_ON = Object.freeze({ key: "walkMode", is: ["route"] });
const FLY_ROUTE_ON = Object.freeze({ key: "flyMode", is: ["route"], also: FLY_ON });
const FLY_CIRCLE_ON = Object.freeze({ key: "flyMode", is: ["circle"], also: FLY_ON });
// Kevin 16-11: winkel, markt en werkplek elk een eigen openingstijd (altijd, alleen overdag, alleen 's nachts).
const hoursField = (label, wat, group, when = null) => ({ type: "select", required: false, options: ["always", "day", "night"], optionIcons: { always: "🕒", day: "☀️", night: "🌙" },
  optionLabels: { always: "Altijd", day: "Alleen overdag", night: "Alleen 's nachts" }, audience: "client", label,
  ui: ui("🕒", "select", "werkbank", when ? { group, when } : { group }), default: "always",
  help: help("Wanneer " + wat + " open is. Dicht = de NPC praat wel, maar " + wat + " zegt hoe lang het nog duurt. Hoe lang dag en nacht duren staat in Instellingen > Wereld > 🌗 Dag en nacht.",
    "Altijd voor de eerste plekken. Alleen overdag voor gewone dingen in het dorp, alleen 's nachts voor iets geheims (een smokkelaar).",
    "Spelers kunnen nergens terecht → zet er minstens één op Altijd.") });
export const STACKING_LABELS = Object.freeze({ refresh: "Opnieuw beginnen", extend: "Tijd erbij", block: "Niet nog eens" });

const MAP_ICON_OPTIONS = Object.freeze(["dot", "diamond", "square", "triangle", "star", "pin", "portal", "cross", "ring", "arrow"]);
const MAP_ICON_LABELS = Object.freeze({ dot: "Rondje", diamond: "Ruit", square: "Vierkant", triangle: "Driehoek", star: "Ster",
  pin: "Pin", portal: "Portalring", cross: "Kruis", ring: "Open ring", arrow: "Pijl" });
const MAP_START_GROUP = "🗺️ Kaart: begin en vorm";
const MAP_SIZE_GROUP = "📐 Kaart: maten en tekst";
const MAP_COLOR_GROUP = "🎨 Kaart: algemene kleuren";
const MAP_DOOR_DEFAULTS = new Set(["Party", "QuestgiverAvailable", "Quest", "Pin"]);
const mapLegendFields = (key, label, color, shape, mini = true, big = true, names = false, edgeMini = false) => {
  const group = "📍 Legenda: " + label;
  const title = label.replace(/:.*$/, "");
  const fields = {
    ["map" + key + "Label"]: textSetting("Naam in legenda", "🏷️", label, group,
      help("De naam van deze soort in de legenda en bij kaartlabels.", label + " is de standaard.", "De kaartnaam is onduidelijk → schrijf hier je eigen naam.")),
    ["map" + key + "Color"]: colorSetting("Kleur", "🎨", color, group,
      help("De kleur van het icoon op de kleine kaart, grote kaart en in de legenda.", "Standaard " + color + ".", "Het icoon valt niet op → kies meer contrast.")),
    ["map" + key + "Icon"]: selectSetting("Icoon", "🔶", shape, MAP_ICON_OPTIONS.slice(), MAP_ICON_LABELS, group,
      help("De vorm van het icoon voor " + title.toLowerCase() + ". De legenda gebruikt dezelfde vorm.", "Standaard: " + MAP_ICON_LABELS[shape] + ".", "Het lijkt te veel op een ander icoon → kies een andere vorm.")),
    // Kevin 8-11: elk icoon een eigen grootte (bovenop de algemene icoongrootte van de minimap en de grote kaart).
    ["map" + key + "SizePct"]: int("Grootte", "📏", 100, 30, 300, "instellingen", { range: [40, 250], unit: "%", group },
      help("Hoe groot dit icoon is op de minimap en de grote kaart, bovenop de algemene icoongrootte.", "100 % is normaal; 120-150 % voor iets belangrijks zoals portals.", "Het icoon valt weg of bedekt andere iconen → schuif kleiner of groter.")),
    // Kevin 8-11: per soort de namen naast de iconen aan of uit (bijv. alleen de namen van je teamgenoten).
    ["map" + key + "NamesMini"]: toggle("Namen op minimap", "🏷️", names, "instellingen",
      help("Schrijft de naam naast elk icoon van deze soort op de kleine kaart.", names ? "Aan: je ziet meteen wie het is." : "Uit: de kleine kaart blijft rustig.", "De minimap is te vol met tekst → zet uit."), { group }),
    ["map" + key + "NamesBig"]: toggle("Namen op grote kaart", "🏷️", names, "instellingen",
      help("Schrijft de naam naast elk icoon van deze soort op de grote kaart.", names ? "Aan: je ziet meteen wie het is." : "Uit: aanwijzen of tikken toont de naam.", "De grote kaart is te vol met tekst → zet uit."), { group }),
    ["map" + key + "ShowMini"]: toggle("Op minimap bij start", "🧭", mini, "instellingen",
      help("Toont deze soort standaard op de kleine kaart. Een speler kan dit later zelf wijzigen in de legenda.", mini ? "Aan: meteen te zien." : "Uit: de speler zet het zelf aan.", "De minimap is te druk → zet uit."), { group, more: true }),
    ["map" + key + "ShowBig"]: toggle("Op grote kaart bij start", "🗺️", big, "instellingen",
      help("Toont deze soort standaard op de grote kaart. Een speler kan dit later zelf wijzigen in de legenda.", big ? "Aan: meteen te zien." : "Uit: de speler zet het zelf aan.", "De grote kaart is te druk → zet uit."), { group, more: true })
  };
  if (key !== "Self") fields["map" + key + "EdgeMini"] = toggle("Op rand van minimap", "↗️", edgeMini, "instellingen",
    help("Blijft het icoon aan de rand van de minimap zichtbaar wanneer de echte plek buiten beeld valt?", edgeMini ? "Aan: het icoon blijft de richting aanwijzen." : "Uit: buiten beeld is het icoon verborgen.", "Je wilt deze soort ook buiten beeld kunnen volgen → zet aan."), { group });
  // Kevin 24-11: staat het ergens anders (binnen in een gebouw, of buiten terwijl jij binnen bent), dan het icoon bij de deur waar je heen moet.
  const door = MAP_DOOR_DEFAULTS.has(key);
  if (key !== "Self") fields["map" + key + "Door"] = toggle("Op deur", "🚪", door, "instellingen",
    help("Staat dit in een andere ruimte dan jij (binnen in een gebouw, of buiten terwijl jij binnen bent)? Dan staat het icoon op de minimap bij de deur waar je heen moet.",
      door ? "Aan: je ziet bij welke deur je moet zijn." : "Uit: in een andere ruimte is het icoon verborgen.", "De deur staat vol met icoontjes → zet dit uit bij minder belangrijke soorten."), { group });
  return fields;
};
const MAP_LEGEND_FIELDS = Object.freeze(Object.assign({},
  mapLegendFields("Self", "Jij", "#ffffff", "arrow"),
  mapLegendFields("Npc", "NPC's", "#ffd34d", "diamond"),
  mapLegendFields("Enemy", "Vijanden", "#ff4b4b", "dot"),
  mapLegendFields("Resource", "Grondstoffen", "#63d65f", "dot", false),
  mapLegendFields("Pickup", "Oppakken", "#8fe3ff", "dot", false),
  mapLegendFields("Player", "Spelers", "#4da3ff", "dot"),
  mapLegendFields("Party", "Groepsleden", "#5ee07a", "dot", true, true, true),
  mapLegendFields("Portal", "Portals", "#c77dff", "portal"),
  mapLegendFields("PortalLocked", "Portal: nog niet vrij", "#8a7d99", "portal"),
  mapLegendFields("QuestgiverAvailable", "Questgever: quest te halen", "#ffe08a", "star", true, true, false, true),
  mapLegendFields("Questgiver", "Questgever: geen nieuwe quest", "#d4a84a", "star"),
  mapLegendFields("Quest", "Quest-doel", "#ffb020", "star", true, true, false, true),
  mapLegendFields("Pin", "Jouw pin", "#ff4fd8", "pin", true, true, false, true)
));

export const QUEST_GOALS = Object.freeze(["deliver", "visit"]);

export const GAME_KINDS = {
  currency: {
    label: "Valuta",
    plural: "Valuta",
    icon: "🪙",
    place: "werkbank",
    singleton: false,
    domain: "economy",
    idField: "currencyId",
    fields: {
      currencyId: idField("Valuta-ID", "deze valuta"),
      displayName: nameField("deze valuta"),
      iconAssetId: { type: "asset", assetType: "image", required: false, maxLength: 160, audience: "client", label: "Icoon",
        ui: ui("🖼️", "asset", "werkbank"), default: null,
        help: help("Het plaatje van deze valuta.", "Een klein rond plaatje, bijv. een gouden munt. Leeg mag ook.", "Wazig plaatje → kies een groter plaatje (64-128 px).") }
    }
  },
  npc: {
    label: "NPC",
    plural: "NPC's",
    icon: "🧑",
    place: "werkbank",
    singleton: false,
    domain: "npcs",
    idField: "npcId",
    fields: {
      npcId: idField("NPC-ID", "deze NPC"),
      displayName: nameField("deze NPC"),
      // Kevin 16-12: knoppen 🧍 Man / Vrouw (de lichamen) boven de lijst; een ander model (dier, monster) kan nog steeds.
      modelAssetId: { type: "asset", assetType: "model", required: false, maxLength: 160, audience: "client", label: "Model",
        ui: ui("🧊", "asset", "werkbank", { bodyChoices: true }), default: null, help: HELP_MODEL },
      // M4 (Kevin 16-12): wat hij draagt (sleep items of een hele set-map) en zijn uiterlijk. De vrouwversie van elk stuk zoekt de game zelf (M2).
      wears: refList("Draagt", "👕", ["item_definition"], [], "werkbank",
        help("Wat de NPC aanheeft of in zijn hand heeft: harnas, outfit, muts, wapen. Puur uiterlijk; hij vecht er niet mee.",
          "Sleep items uit de Bibliotheek, of een hele set-map 🗂️ (dan komen alle stukken erin). Bij een Vrouw-model pakt de game vanzelf de vrouwversie van elk stuk.",
          "Een stuk is niet te zien → kijk bij het item of er een versie voor dit lichaam is (👕 Per lichaam), of dat een outfit het bedekt."),
        { maxItems: 16, ui: ui("👕", "refList", "werkbank", { group: LOOK_GROUP, acceptsSets: true }) }),
      lookFace: npcLookPart("Gezicht", "🙂", "faces", "gezicht"),
      lookHair: npcLookPart("Kapsel", "💇", "hair", "kapsel"),
      lookBeard: npcLookPart("Baard", "🧔", "beards", "baard"),
      lookSkin: npcLookColor("Huidkleur", "🎨", "skinColors"),
      lookHairColor: npcLookColor("Haarkleur", "🖌️", "hairColors"),
      lookHeightPct: { type: "integer", required: false, min: 50, max: 150, audience: "client", label: "Lengte",
        ui: ui("📏", "slider", "werkbank", { step: 1, unit: "%", group: LOOK_GROUP }), default: 100,
        help: help("Hoe groot de NPC is ten opzichte van het model.", "90-110 % voor gewone mensen; een kind kleiner, een reus groter.", "Zweeft of zakt in de grond → zet terug op 100 % en gebruik Modelschaal.") },
      // Kevin 16-12: net als de knop Hoofddeksel tonen in C. Uit = geen helm, muts of kap (het haar komt terug).
      showHeadwear: toggle("Hoofddeksel tonen", "🧢", true, "werkbank",
        help("Zie je de helm, muts of kap van de NPC, of zijn haar en gezicht?", "Aan voor een wachter met helm; uit voor een smid die zijn helm in de winkel niet op heeft.", "De helm blijft weg → zet dit aan en kijk of er een helm bij 👕 Draagt staat."),
        { group: LOOK_GROUP }),
      greeting: { type: "text", required: false, maxLength: 300, audience: "client", label: "Wat zegt hij",
        ui: ui("💬", "text", "werkbank"), default: null,
        help: help("Wat de NPC zegt als je met hem praat.", "Eén of twee korte zinnen, bijv. \"Hallo reiziger! Kan ik je helpen?\"", "Spelers lezen het niet → maak het korter.") },
      // Fase 8: prijs 0 = automatisch (Verkoopwaarde × opslag uit Instellingen > Geld). Een eigen prijs gaat voor.
      // Fase 9 herstel (Kevin 14-11): een winkel kan ook een recept verkopen (kopen = leren).
      shopOffers: refList("Winkel: verkoopt", "🛒", ["item_definition", "recipe"], [
        { key: "price", label: "Eigen prijs", icon: "🪙", min: 0, max: 1000000000, default: 0 },
        { key: "buyBack", label: "Eigen terugkoopprijs", icon: "↩️", min: 0, max: 1000000000, default: 0 }
      ], "werkbank", help("Wat je bij deze NPC kunt kopen (en aan hem kunt verkopen). Een recept kun je ook verkopen: kopen = het recept leren.", "Sleep items of recepten uit de Bibliotheek. Laat de prijzen op 0: dan rekent de winkel met de Verkoopwaarde van het item en de opslag uit Instellingen > 💰 Geld. Vul je er wel iets in, dan geldt dat bedrag voor dit item.", "Alles te duur of te goedkoop → pas de opslag aan in Instellingen > 💰 Geld (dan veranderen alle prijzen mee).")),
      shopCurrencyRef: refField("Betalen met", "🪙", "currency", false,
        help("Met welke valuta je bij deze NPC betaalt.", "Sleep een valuta (bijv. Goud) uit de Bibliotheek op dit vak.", "Melding 'winkel zonder valuta' → sleep hier een valuta op.")),
      crafting: toggle("Kan dingen maken", "🔨", false, "werkbank",
        help("Kun je bij deze NPC recepten maken (crafting)? Bij 🔨 Werkplek kies je voor welk beroep.", "Aan voor een smid of kok, en sleep bij 🔨 Werkplek het beroep erop (bijv. Smeden).", "Je ziet geen recepten → zet dit aan, kies het beroep en geef de recepten hetzelfde beroep.")),
      // Fase 9: een werkplek hoort bij één beroep (de smid bij Smeden).
      craftProfessionRef: workstationProfessionField("deze NPC", "🔨 Werkplek"),
      // Fase 8 herstel: bij deze NPC zetten spelers dingen op de markt en kopen ze van elkaar.
      market: toggle("Markt (spelers handelen hier)", "🏪", false, "werkbank",
        help("Is deze NPC een markt? Dan zetten spelers hier dingen neer voor hun eigen prijs en kopen ze van elkaar.", "Zet dit aan bij één NPC op een plein. Hoe lang iets blijft staan en hoeveel per speler staat in Instellingen > 🤝 Handel; de marktbelasting in 💰 Geld.", "Je ziet in de game geen knop Markt → zet dit aan, SAVE TO GAME en praat met deze NPC.")),
      talkRange: { type: "number", required: false, min: 1, max: 10, audience: "client", label: "Praat-afstand",
        // Fase 8 herstel: onder ⚙️ meer, zodat het vinkje Markt erbij past (hooguit ±6 velden in beeld).
        ui: ui("🗣️", "slider", "werkbank", { step: 0.5, unit: "m", more: true }), default: 2.5,
        help: help("Hoe dichtbij de speler moet staan om te praten, te handelen of te maken.", "2 tot 3 meter voelt natuurlijk.", "Je moet te ver lopen → maak hem groter. Je praat al van ver → maak hem kleiner.") },
      modelScaleBp: { type: "integer", required: false, min: 100, max: 100000, audience: "client", label: "Modelschaal",
        ui: ui("📏", "slider", "werkbank", { step: 100, unit: "%", scale: 100, range: [1000, 40000], more: true }), default: 10000, help: HELP_SCALE },
      idleClip: clipField("Animatie stilstaan", "🧍"),
      // Stap 8: een NPC die je begeleidt loopt mee.
      walkClip: { type: "text", required: false, maxLength: 120, audience: "client", label: "Animatie lopen",
        ui: ui("🚶", "select", "werkbank", { optionsFrom: "clips:modelAssetId", group: WALK_GROUP }), default: null,
        help: help("Welke animatie uit het model speelt als hij loopt (rondlopen, een route, of als je hem begeleidt in een quest).", "Kies uit de lijst; die komt uit het model dat je erop sleepte.", "Hij glijdt over de grond → kies hier een loop-animatie.") },
      // Werkbank Fase 10 (keuze van Kevin 15-11): dag en nacht. Een winkel kan 's nachts dicht zijn.
      openHours: { type: "select", required: false, options: ["always", "day", "night"], optionIcons: { always: "🕒", day: "☀️", night: "🌙" },
        optionLabels: { always: "Altijd", day: "Alleen overdag", night: "Alleen 's nachts" }, audience: "client", label: "Winkel open",
        ui: ui("🕒", "select", "werkbank", { group: "🌗 Dag en nacht" }), default: "always",
        help: help("Wanneer je bij deze NPC kunt kopen en verkopen. Dicht = hij praat wel, maar de winkel zegt hoe lang het nog duurt. Hoe lang dag en nacht duren staat in Instellingen > Wereld > 🌗 Dag en nacht.",
          "Altijd voor de eerste winkels. Alleen overdag voor een gewone winkel in het dorp, alleen 's nachts voor een smokkelaar.",
          "Spelers kunnen nergens kopen → zet minstens één winkel op Altijd.") },
      marketHours: hoursField("Markt open", "de markt", "🌗 Dag en nacht"),
      craftHours: hoursField("Werkplek open", "de werkplek", "🌗 Dag en nacht"),
      // Werkbank Fase 10 (Kevin 15-11): een NPC kan rondlopen. Hij blijft staan als een speler bij hem is (om te praten).
      walkMode: { type: "select", required: false, options: ["stand", "wander", "route"], optionIcons: { stand: "🧍", wander: "🚶", route: "🛣️" },
        optionLabels: { stand: "Staat stil", wander: "Loopt rond", route: "Loopt een route" }, audience: "server", label: "Lopen",
        ui: ui("🚶", "select", "werkbank", { group: WALK_GROUP }), default: "stand",
        help: help("Staat de NPC op zijn plek, loopt hij rond, of loopt hij een route die jij tekent? Praat een speler met hem, dan blijft hij staan en kijkt hem aan; langslopen laat hem gewoon doorlopen.",
          "Loopt rond voor een kind in het dorp (over de 🛣️ Weg als die er ligt). Loopt een route voor een wachter of een boer: kies hem in de 3D-view, druk F en klik de punten. Een NPC met 'Alleen als vlag' blijft staan.",
          "Hij loopt door een huis of muur → kies een open plek, of teken een route om het huis heen.") },
      walkRadius: { type: "number", required: false, min: 1, max: 60, audience: "server", label: "Hoe ver",
        ui: ui("📏", "slider", "werkbank", { step: 1, unit: "m", range: [2, 30], group: WALK_GROUP, when: { key: "walkMode", is: ["wander"] } }), default: 8,
        help: help("Hoe ver de NPC van zijn plek af loopt.", "5-10 m op een plein, 15-30 m langs een weg.", "Hij is te vaak weg als je hem zoekt → kleiner.") },
      route: routeField("Route", "server", WALK_GROUP, NPC_ROUTE_ON, "deze NPC"),
      routeEnd: routeEndField("server", WALK_GROUP, NPC_ROUTE_ON),
      walkSpeed: { type: "number", required: false, min: 0.3, max: 8, audience: "server", label: "Hoe snel",
        ui: ui("💨", "slider", "werkbank", { step: 0.1, unit: "m/s", range: [0.5, 5], group: WALK_GROUP, when: WALKS }), default: 1.2,
        help: help("Hoe snel de NPC loopt.", "1-1,5 m/s is gewoon wandelen, 3-5 m/s is rennen (kies dan ook een ren-animatie).", "Zijn benen gaan sneller dan hij vooruit komt → maak hem sneller of kies een rustiger animatie.") },
      walkSound: { type: "asset", assetType: "audio", required: false, maxLength: 160, audience: "client", label: "Geluid tijdens lopen",
        ui: ui("🔊", "asset", "werkbank", { group: WALK_GROUP, when: WALKS }), default: null,
        help: help("Een geluid dat speelt terwijl de NPC loopt (voetstappen, belletjes, gerammel). Hoe dichterbij, hoe harder.", "Sleep een kort geluid (mp3, ogg of wav) dat mooi rondloopt. Leeg = stil.", "Het is te hard of te druk → kies een zachter geluid; spelers zetten het uit met Muziek en geluid.") },
      // Werkbank Fase 10 (10a): een NPC zegt soms een praatje (ballon boven zijn hoofd) als je in de buurt bent.
      chatter: { type: "text", required: false, maxLength: 400, audience: "client", label: "Praatjes (één per regel)",
        ui: ui("💬", "text", "werkbank", { multiline: true, group: "💬 Praatjes" }), default: null,
        help: help("Wat de NPC soms zomaar zegt als je in de buurt bent (een ballon boven zijn hoofd). Elke regel is een praatje; hij kiest er af en toe één.", "Twee tot vier korte zinnen, bijv. \"Mooi weer vandaag.\" en \"Heb jij de smid gezien?\"", "Het wordt te druk → minder regels; zonder regels zegt hij niets.") },
      ...flagGate("deze NPC"),
      x: pos("X", "↔️"),
      y: height,
      z: pos("Z", "↕️"),
      rotationY: turn("viewport", true)
    }
  },
  // Quest Builder stap 9: wereldstatus. Een quest zet de vlag aan of uit (⚡ regel of bij een einde);
  // een NPC of model kan er alleen zijn als de vlag aan (of uit) staat.
  world_flag: {
    label: "Vlag",
    plural: "Vlaggen",
    icon: "🚩",
    place: "werkbank",
    singleton: false,
    domain: "flags",
    idField: "flagId",
    fields: {
      flagId: idField("Vlag-ID", "deze vlag"),
      displayName: nameField("deze vlag"),
      scope: { type: "select", required: false, options: Object.keys(FLAG_SCOPES), optionLabels: Object.fromEntries(Object.entries(FLAG_SCOPES).map(([key, entry]) => [key, entry.icon + " " + entry.label])),
        audience: "client", label: "Voor wie", ui: ui("👥", "select", "werkbank"), default: "group",
        help: help("Voor wie de vlag aangaat als een quest hem zet.", "Groep voor een poort die voor jullie opengaat; Iedereen voor iets dat de hele wereld verandert (bijv. na een wereld-event).", "Een ander ziet het ook → kies Alleen voor de speler of Voor de groep.") }
    }
  },
  // Werkbank Fase 10 (10b): een verhaal-kaart (een grafsteen, een boek, een bord). Zet hem op een model (📜 Lezen):
  // de speler leest hem daar, en daarna staat hij in zijn 📚 kennisboek (per account bewaard).
  lore_entry: {
    label: "Verhaal",
    plural: "Verhalen",
    icon: "📕",
    place: "werkbank",
    singleton: false,
    domain: "quests",
    idField: "loreId",
    fields: {
      loreId: idField("Verhaal-ID", "dit verhaal"),
      displayName: Object.assign(nameField("dit verhaal"), { label: "Titel" }),
      text: { type: "text", required: true, maxLength: 2000, audience: "client", label: "Tekst",
        ui: ui("📜", "text", "werkbank", { multiline: true }), default: "",
        help: help("Wat de speler leest: het opschrift van een grafsteen, een bladzijde uit een boek, een bord.", "Een paar zinnen tot een korte bladzijde. Een witregel = een nieuwe alinea.", "Niemand leest het → korter, en vertel iets wat de speler nog niet wist.") },
      category: { type: "text", required: false, maxLength: 40, audience: "client", label: "Kopje in het kennisboek",
        ui: ui("🗂️", "text", "werkbank"), default: "",
        help: help("Onder welk kopje dit verhaal in het 📚 kennisboek staat.", "Bijv. Geschiedenis, Personen of Plekken. Leeg = Verhalen.", "Het boek is een rommeltje → geef verhalen die bij elkaar horen hetzelfde kopje.") }
    }
  },
  quest: {
    label: "Quest",
    plural: "Quests",
    icon: "📜",
    place: "werkbank",
    singleton: false,
    domain: "quests",
    idField: "questId",
    fields: {
      questId: idField("Quest-ID", "deze quest"),
      displayName: nameField("deze quest"),
      // Quest Builder stap 4: hoe de quest start (NPC, item lezen, gebied, vanzelf) en de voorwaarden (EN/OF).
      start: { type: "questStart", required: false, audience: "client", label: "Start en voorwaarden",
        ui: ui("🚪", "questStart", "questbuilder"), default: null,
        help: help("Hoe de quest begint (bij een NPC, een brief lezen, een gebied in of vanzelf) en wat je nodig hebt (level, item, quest af, klasse).", "Meestal: bij een NPC zonder voorwaarden. Een brief uit een kist met 'Level minstens 10' voor een verborgen quest.", "Niemand kan de quest beginnen → kijk in de Quest Builder (🧪 Testen) wat de quest-check zegt.") },
      // Alleen nodig als de quest bij een NPC start (stap 4); de quest-check zegt het als hij ontbreekt.
      giverRef: refField("Wie geeft hem", "🧑", "npc", false,
        help("Bij welke NPC je deze quest aanneemt.", "Sleep een NPC uit de Bibliotheek op dit vak.", "Niemand biedt de quest aan → controleer of de NPC in de wereld staat."),
        { place: "questbuilder", when: { key: "start.mode", is: ["npc"], fallback: "npc" } }),
      goal: { type: "select", required: false, options: QUEST_GOALS.slice(), optionIcons: { deliver: "📦", visit: "🚶" },
        optionLabels: { deliver: "Breng spullen", visit: "Ga naar iemand" }, audience: "client", label: "Doel",
        ui: ui("🎯", "select", "questbuilder", { hideWhen: "steps" }), default: "deliver",
        help: help("Wat de speler moet doen.", "Breng spullen = verzamel items en lever ze in. Ga naar iemand = loop naar een andere NPC.", "Quest wordt nooit klaar → controleer item en aantal, of kies bij 'Ga naar iemand' een NPC bij 🏁 Inleveren bij.") },
      itemRef: refField("Welk item", "🎒", "item_definition", false,
        help("Welk item de speler moet brengen (alleen bij Breng spullen).", "Sleep een item uit de Bibliotheek; bijv. een item dat vijanden laten vallen.", "Quest wordt nooit klaar → kies een item dat je echt kunt krijgen."), { place: "questbuilder", hideWhen: "steps" }),
      amount: int("Hoeveel", "🔢", 1, 1, 9999, "questbuilder", { range: [1, 50], hideWhen: "steps" },
        help("Hoeveel van het item de speler moet brengen.", "1 tot 10 voor een eerste quest.", "Duurt te lang → minder.")),
      // Quest Builder stap 1: de quest als netwerk van stappen. Leeg = de snelle quest hierboven (1 stap + einde).
      // 5-11: het paneel toont hier één samenvatting (start + stappen) met één knop; de velden met plek questbuilder staan alleen in de Quest Builder.
      steps: { type: "questSteps", required: false, maxItems: QUEST_LIMITS.steps, audience: "client", label: "Stappen",
        ui: ui("🪜", "questSteps", "werkbank"), default: null,
        help: help("De stappen van de quest: doelen per stap en waar de quest daarna heen gaat.", "Begin met de snelle quest (1 doel). Meer nodig? Open de Quest Builder en voeg stappen toe.", "Rode melding in de Quest Builder → klik de stap en los op wat er staat.") },
      // Quest Builder stap 5: wat de quest laat verschijnen (vijanden met een eigen naam, voor wie, wanneer weg). Een regel bij een stap
      // (⚡ Als → Dan) laat het verschijnen. Hoort bij de quest, niet bij een stap.
      spawns: { type: "questSpawns", required: false, maxItems: QUEST_SPAWN_LIMITS.spawns, audience: "client", label: "Verschijnen",
        ui: ui("👾", "questSpawns", "questbuilder"), default: null,
        help: help("Vijanden die deze quest laat verschijnen, bijv. een wolvengroep bij het 5e hout.", "Geef ze een naam (Wolvengroep), kies voor wie (meestal de groep) en zet bij een stap (⚡ Wat gebeurt er onderweg) een regel: Dan 👾 laat vijanden verschijnen.", "Ze verschijnen nooit → kijk in de Quest Builder (🧪 Testen) wat de quest-check zegt.") },
      rewards: refList("Beloning", "🎁", ["item_definition", "currency", "ability", "recipe"], [AMOUNT], "werkbank",
        help("Wat de speler krijgt als de quest klaar is: items, geld, een vaardigheid of een recept (die leert hij dan; het aantal telt niet).", "Sleep items, valuta, een vaardigheid of een recept uit de Bibliotheek, bijv. 10 goud of een zwaard. Een vaardigheid met 'Alleen via een quest' of een recept met 'Van een quest' komt zo vrij.", "Spelers worden te snel rijk → minder of goedkopere beloningen. Vaardigheid komt niet vrij → staat hij bij de klasse van de speler?")),
      rewardXp: int("XP", "⭐", 50, 0, 1000000, "werkbank", { range: [0, 1000] },
        help("Hoeveel ervaring de speler krijgt bij het inleveren.", "50-200 voor een eerste quest.", "Spelers stijgen te snel → minder XP.")),
      // 5-11: het verhaal bij de start, in de Quest Builder (tab 🚪 Start). Bij een NPC vertelt de NPC het; bij een brief,
      // gebied of vanzelf toont de game een venster met dit verhaal, het plaatje en de doelen.
      description: { type: "text", required: false, maxLength: 1000, audience: "client", label: "Verhaal bij de start",
        ui: ui("📖", "text", "questbuilder", { multiline: true }), default: null,
        help: help("Het verhaal dat de speler leest als de quest begint: wat de NPC vertelt, wat er in de brief staat, wat er in de buurt gebeurt of een heads-up na de vorige quest.", "Twee tot vijf zinnen: wat er aan de hand is en wat de speler moet doen, bijv. \"Soldaat Bart heeft je hard nodig. Reis naar het kamp bij de brug.\"", "Spelers snappen het niet → zeg precies wat, waar en hoeveel.") },
      imageAssetId: { type: "asset", assetType: "image", required: false, maxLength: 160, audience: "client", label: "Plaatje",
        ui: ui("🖼️", "asset", "questbuilder"), default: null,
        help: help("Een plaatje in het startvenster van de quest, bijv. de brief, een kaart of de persoon die je nodig heeft.", "Een vierkant plaatje (PNG of JPG). Leeg = een icoon past bij hoe de quest start.", "Plaatje wazig → gebruik een groter plaatje (minstens 256 × 256).") },
      targetNpcRef: refField("Inleveren bij", "🏁", "npc", false,
        help("Bij welke NPC je de quest inlevert. Leeg = bij wie hem gaf.", "Bij 'Ga naar iemand' verplicht: de NPC waar de speler heen moet.", "Quest niet in te leveren → controleer of die NPC in de wereld staat."), { place: "questbuilder", hideWhen: "steps" }),
      previousQuestRef: refField("Pas na quest", "⛓️", "quest", false,
        help("Deze quest komt pas als de speler een andere quest af heeft.", "Gebruik dit om een verhaal in stappen te maken.", "Quest komt nooit → controleer of de vorige quest te doen is."), { place: "questbuilder" }),
      // Quest Builder stap 2: wat er gebeurt als je de groep verlaat (alleen bij Team samen-doelen).
      partyLeave: { type: "select", required: false, options: ["keep", "wait", "fail"], optionIcons: { keep: "🎒", wait: "⏸️", fail: "❌" },
        optionLabels: { keep: "Meenemen: alleen verder", wait: "Wachten tot je weer in een groep zit", fail: "Quest mislukt" }, audience: "client", label: "Bij groep verlaten",
        ui: ui("🚪", "select", "questbuilder"), default: "keep",
        help: help("Wat er met Team samen-doelen gebeurt als iemand de groep verlaat. Je eigen bijdrage blijft altijd; er worden nooit vijanden of NPC's gekopieerd.", "Meenemen voor zijquests, Wachten voor groepsquests en bosses.", "Spelers verlaten de groep om sneller klaar te zijn → kies Wachten.") },
      // Oud (voor stap 6): aan = zo vaak als hij wil. Staat niet meer in het paneel; 🔁 Herhalen in de Quest Builder vervangt het.
      repeatable: toggle("Herhaalbaar", "🔁", false, "questbuilder",
        help("Mag de speler deze quest vaker doen?", "Uit voor verhaal-quests, aan voor klusjes (bijv. hout brengen).", "Spelers farmen beloningen → zet dit uit.")),
      // Quest Builder stap 6: hoe vaak (1 keer, altijd, elke dag of week op een vast uur, of na een wachttijd). Tab 🚪 Start.
      repeat: { type: "select", required: false, options: ["once", "always", "daily", "weekly", "cooldown"],
        optionIcons: { once: "1️⃣", always: "🔁", daily: "📅", weekly: "🗓️", cooldown: "⏳" },
        optionLabels: { once: "1 keer", always: "Zo vaak als hij wil", daily: "Elke dag opnieuw", weekly: "Elke week opnieuw (maandag)", cooldown: "Opnieuw na een wachttijd" },
        audience: "client", label: "Herhalen", ui: ui("🔁", "select", "questbuilder"), default: null,
        help: help("Hoe vaak een speler deze quest mag doen.", "1 keer voor het verhaal; elke dag voor klusjes; een wachttijd voor een boss.", "Spelers farmen beloningen → kies 1 keer of een langere wachttijd.") },
      repeatHour: int("Vanaf hoe laat (uur)", "🕕", 6, 0, 23, "questbuilder", { range: [0, 23] },
        help("Hoe laat de quest elke dag (of maandag) weer te doen is. Tijd van de server.", "6 = vanaf 06:00 's ochtends.", "Spelers klagen dat het te laat is → kies een vroeger uur.")),
      repeatMinutes: int("Wachttijd (minuten)", "⏳", 60, 1, 43200, "questbuilder", { range: [1, 1440] },
        help("Hoeveel minuten een speler moet wachten voor hij de quest weer mag doen.", "30-120 minuten voor een boss of een klusje.", "Spelers farmen hem → langer wachten.")),
    }
  },
  recipe: {
    label: "Recept",
    plural: "Recepten",
    icon: "🔨",
    place: "werkbank",
    singleton: false,
    domain: "economy",
    idField: "recipeId",
    fields: {
      recipeId: idField("Recept-ID", "dit recept"),
      displayName: nameField("dit recept"),
      ingredients: refList("Nodig", "🧺", ["item_definition"], [AMOUNT], "werkbank",
        help("Welke items je nodig hebt (die gaan op).", "Sleep items uit de Bibliotheek; 1 tot 3 soorten is genoeg.", "Niemand kan het maken → minder of makkelijkere items."),
        { required: true, minItems: 1, maxItems: 8 }),
      outputItemRef: refField("Maakt", "🎁", "item_definition", true,
        help("Welk item je krijgt.", "Sleep een item uit de Bibliotheek op dit vak.", "Verkeerd item → sleep een ander item erop.")),
      outputAmount: int("Aantal", "🔢", 1, 1, 9999, "werkbank", { range: [1, 20] },
        help("Hoeveel je er krijgt per keer.", "Meestal 1; bij pijlen of brood meer.", "Te veel → minder.")),
      craftSeconds: int("Duurt", "⏱️", 0, 0, 3600, "werkbank", { unit: "s", range: [0, 120] },
        help("Hoe lang maken duurt. 0 = meteen.", "0 voor eenvoudige dingen; 10-60 s voor waardevolle.", "Te traag → korter. Na de tijd haal je het op in het crafting-venster.")),
      // Fase 9: beroep, niveau, beroeps-XP en hoe je het recept leert. Maken kan alleen bij een werkplek van dat beroep.
      ...professionFields("dit recept", "maken", "maakt"),
      ...recipeLearnFields()
    }
  },
  placed_model: {
    label: "Model",
    plural: "Modellen",
    icon: "🧊",
    place: "werkbank",
    singleton: false,
    domain: "world",
    idField: "placedModelId",
    fields: {
      placedModelId: idField("Model-ID", "dit model"),
      displayName: nameField("dit model"),
      modelAssetId: { type: "asset", assetType: "model", required: true, maxLength: 160, audience: "client", label: "Model",
        ui: ui("🧊", "asset", "werkbank"), default: null, help: HELP_MODEL },
      scale: { type: "number", required: false, min: 0.01, max: 100, audience: "client", label: "Grootte",
        ui: ui("📏", "slider", "werkbank", { step: 0.05, unit: "×", range: [0.1, 5] }), default: 1, help: HELP_SCALE },
      rotationY: turn("werkbank", false),
      // Kevin 9-11: kantelen om de X- en Y-as van de 3D-view (R en dan X of Y). In three.js heet jouw Y-as Z.
      rotationX: { type: "number", required: false, min: 0, max: 359, audience: "client", label: "Kantelen (X)",
        ui: ui("↪️", "slider", "werkbank", { step: 1, unit: "°", more: true }), default: 0,
        help: help("Kantelt het model om de rode X-as.", "Klik het in de 3D-view, druk R en dan X. 0 = rechtop.", "Staat scheef → zet op 0.") },
      rotationZ: { type: "number", required: false, min: 0, max: 359, audience: "client", label: "Kantelen (Y)",
        ui: ui("↩️", "slider", "werkbank", { step: 1, unit: "°", more: true }), default: 0,
        help: help("Kantelt het model om de groene Y-as.", "Klik het in de 3D-view, druk R en dan Y. 0 = rechtop.", "Staat scheef → zet op 0.") },
      solid: toggle("Er niet doorheen lopen", "🧱", false, "werkbank",
        help("Botst de speler tegen dit model?", "Aan voor huizen, rotsen en bomen. Uit voor gras en bloemen.", "Spelers blijven haken → zet uit of maak de botsstraal kleiner.")),
      collisionRadius: { type: "number", required: false, min: 0.1, max: 50, audience: "client", label: "Botsstraal",
        ui: ui("⭕", "slider", "werkbank", { step: 0.1, unit: "m", range: [0.1, 10], more: true }), default: 1,
        help: help("Hoe groot het stuk is waar je niet doorheen kunt.", "Ongeveer de halve breedte van het model.", "Je botst al ver ervoor → kleiner.") },
      idleClip: clipField("Animatie", "🎞️"),
      // Brug-stand (31-10): met deze schakelaar zet de editor Hoogte zelf, zodat de onderkant op het hoogste grondpunt eronder ligt.
      restOnHighest: toggle("Op hoogste grond eronder", "🌉", false, "werkbank",
        help("Legt de onderkant van het model op het hoogste stuk grond eronder, dus bij een brug op de oevers.",
          "Aan voor een brug over een rivier of een plank over een kuil. Na verplaatsen (G), draaien of groter maken zoekt hij opnieuw.",
          "Wil je Hoogte zelf bijstellen → zet dit uit; het model blijft liggen waar het lag.")),
      // Fase 9: een model (bijv. een aambeeld) kan een werkplek zijn, net als een NPC.
      crafting: toggle("Werkplek (hier maken)", "🔨", false, "werkbank",
        help("Kun je bij dit model dingen maken? Loop erheen en druk E (of klik het).", "Aan voor een aambeeld, oven of kookpot, en sleep bij Werkplek voor het beroep erop.", "Je kunt er niets maken → zet dit aan, kies het beroep en geef de recepten hetzelfde beroep."),
        { group: "🔨 Werkplek" }),
      craftProfessionRef: workstationProfessionField("dit model", "🔨 Werkplek"),
      craftHours: hoursField("Werkplek open", "de werkplek", "🔨 Werkplek", { key: "crafting", is: [true] }),
      // Werkbank Fase 10 (10b): een verhaal op dit model (grafsteen, boek, bord): klik het en lees; daarna staat het in het 📚 kennisboek.
      loreRef: refField("Verhaal om te lezen", "📕", "lore_entry", false,
        help("Kun je dit model lezen? Sleep een 📕 Verhaal uit de Bibliotheek hierop.", "Voor een grafsteen, een boek op een tafel of een bord bij de weg. De speler klikt het model en leest het verhaal; daarna staat het in zijn kennisboek.", "Je kunt het niet lezen → staat er een verhaal op, en sta je dichtbij genoeg (4 m)?"),
        { group: "📕 Lezen" }),
      // Werkbank Fase 10 (Kevin 15-11): vogels of een draak die rondjes vliegen boven deze plek (alleen om naar te kijken).
      fly: { type: "boolean", required: false, audience: "client", label: "Vliegt",
        ui: ui("🦅", "toggle", "werkbank", { group: FLY_GROUP }), default: false,
        help: help("Vliegt dit model in rondjes boven deze plek? Alleen om naar te kijken: je kunt het niet aanvallen.",
          "Aan voor vogels of een draak. Sleep een model met een vlieg-animatie (kies die bij Animatie). In de editor staat het model op het midden van het rondje; in de game vliegt het.",
          "Het vliegt door een berg → maak de hoogte groter of het rondje kleiner.") },
      // Werkbank Fase 10 (Kevin 16-11): rondjes, of een eigen route met per punt een hoogte (of aan de grond = landen), wachten en een animatie.
      flyMode: { type: "select", required: false, options: ["circle", "route"], optionIcons: { circle: "⭕", route: "🛣️" },
        optionLabels: { circle: "Rondjes", route: "Een route" }, audience: "client", label: "Hoe",
        ui: ui("🧭", "select", "werkbank", { group: FLY_GROUP, when: FLY_ON }), default: "circle",
        help: help("Vliegen ze rondjes boven deze plek, of een route die jij tekent?",
          "Rondjes voor vogels boven een bos. Een route voor een draak die van de berg naar het dorp vliegt, landt (punt aan de grond, wachten + animatie) en terugvliegt.",
          "Ze vliegen door een berg → zet de punten hoger (G en dan Z) of kies Rondjes.") },
      flyRoute: routeField("Vliegroute", "client", FLY_GROUP, FLY_ROUTE_ON, "dit model"),
      flyEnd: routeEndField("client", FLY_GROUP, FLY_ROUTE_ON),
      flyCount: { type: "integer", required: false, min: 1, max: 12, audience: "client", label: "Hoeveel",
        ui: ui("🔢", "slider", "werkbank", { step: 1, group: FLY_GROUP, when: FLY_ON }), default: 3,
        help: help("Hoeveel er samen rondvliegen.", "3-6 vogels, 1 draak.", "Het wordt te druk of de game hapert → minder.") },
      flyRadius: { type: "number", required: false, min: 3, max: 150, audience: "client", label: "Grootte rondje",
        ui: ui("⭕", "slider", "werkbank", { step: 1, unit: "m", range: [5, 80], group: FLY_GROUP, when: FLY_CIRCLE_ON }), default: 20,
        help: help("Hoe groot het rondje is (straal).", "10-20 m voor vogels, 40-80 m voor een draak.", "Je ziet ze nooit → kleiner rondje.") },
      flyHeight: { type: "number", required: false, min: 2, max: 200, audience: "client", label: "Hoogte",
        ui: ui("⬆️", "slider", "werkbank", { step: 1, unit: "m", range: [5, 120], group: FLY_GROUP, when: FLY_CIRCLE_ON }), default: 25,
        help: help("Hoe hoog boven de grond ze vliegen.", "15-30 m voor vogels, 40-80 m voor een draak.", "Ze vliegen door bomen of bergen → hoger.") },
      flySpeed: { type: "number", required: false, min: 1, max: 60, audience: "client", label: "Snelheid",
        ui: ui("💨", "slider", "werkbank", { step: 0.5, unit: "m/s", range: [1, 30], group: FLY_GROUP, when: FLY_ON }), default: 6,
        help: help("Hoe snel ze vliegen.", "4-8 m/s voor vogels, 10-15 m/s voor een draak.", "Ze schieten voorbij → langzamer.") },
      flySound: { type: "asset", assetType: "audio", required: false, maxLength: 160, audience: "client", label: "Geluid",
        ui: ui("🔊", "asset", "werkbank", { group: FLY_GROUP, when: FLY_ON }), default: null,
        help: help("Een geluid dat je hoort als ze in de buurt vliegen (gekwetter, vleugels, gebrul). Hoe dichterbij, hoe harder.", "Sleep een geluid (mp3, ogg of wav) dat mooi rondloopt. Leeg = stil.", "Het is te hard of te druk → kies een zachter geluid; spelers zetten het uit met Muziek en geluid.") },
      // U2b-2 (Kevin 2-12): dit model is de dummy van het kiesscherm. Een nieuwe speler (of wie uitlogt) staat hier in de
      // wereld en draait 360° om zijn character heen. De dummy zelf zie je alleen in de editor.
      characterStage: { type: "boolean", required: false, audience: "client", label: "Hier kies je je character",
        ui: ui("🎬", "toggle", "werkbank", { group: STAGE_GROUP }), default: false,
        help: help("Is dit de plek van het kiesscherm? Een nieuwe speler, en wie uitlogt, staat hier met zijn character in de wereld en kiest klasse, lichaam en uiterlijk.",
          "Zet een dummy neer (bijv. Man.glb), draai hem naar waar de camera moet staan (R) en bouw de scène eromheen. Maar 1 model met dit vinkje; de dummy zie je niet in de game.",
          "Je ziet in de game de dummy → dan staat het vinkje uit. Er staat een verkeerde plek → kijk of een ander model het vinkje ook heeft.") },
      stageCamDistance: { type: "number", required: false, min: 1, max: 15, audience: "client", label: "Camera-afstand",
        ui: ui("🎥", "slider", "werkbank", { step: 0.1, unit: "m", range: [1.5, 8], group: STAGE_GROUP, when: STAGE_ON }), default: 3.5,
        help: help("Hoe ver de camera van je character staat als het kiesscherm begint.", "3-4 m: je ziet het hele character. De speler kan daarna zelf zoomen.", "Character te klein → kleiner.") },
      stageCamHeight: { type: "number", required: false, min: 0, max: 3, audience: "client", label: "Camera kijkt naar hoogte",
        ui: ui("↕️", "slider", "werkbank", { step: 0.05, unit: "m", range: [0, 2], group: STAGE_GROUP, when: STAGE_ON }), default: 1,
        help: help("Naar welke hoogte van het character de camera kijkt (en waar hij omheen draait).", "1 m = midden van het lijf; 1,6 m = het gezicht.", "Je kijkt naar de voeten → hoger.") },
      // L1 (26-11): een lantaarn, fakkel of kampvuur geeft licht (gloed + lichtplek op de grond), zie light-fields.js.
      ...lightFields("dit model"),
      ...flagGate("dit model"),
      x: pos("X", "↔️"),
      y: Object.assign({}, height, { ui: ui("↕️", "slider", "werkbank", { step: 0.1, unit: "m", range: [-20, 20] }) }),
      z: pos("Z", "↕️")
    }
  },
  // Klassen (29-10): er is geen losse kaart Speler meer. Elke klasse heeft eigen levens, kracht, pantser, heal-kracht,
  // start-spullen en een lijst modellen. Elk account heeft per klasse een eigen character met eigen voortgang.
  // Zonder klassen speelt iedereen met de standaardwaarden hieronder.
  player_class: {
    label: "Klasse",
    plural: "Klassen",
    icon: "🧙",
    place: "instellingen",
    singleton: false,
    domain: "project",
    idField: "classId",
    fields: {
      classId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Klasse-ID",
        ui: ui("🔖", "id", "instellingen", { more: true }), default: null, help: HELP_ID("deze klasse") },
      displayName: { type: "text", required: true, maxLength: 40, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "instellingen"), default: "",
        help: help("De naam die spelers zien, bijv. DPS, Healer of Tank.", "Eén kort woord.", "Spelers snappen de keuze niet → zet er onder ⚙️ meer een korte uitleg bij.") },
      description: { type: "text", required: false, maxLength: 160, audience: "client", label: "Uitleg",
        ui: ui("💬", "text", "instellingen", { more: true }), default: null,
        help: help("Eén zin onder de naam in het Characters-venster.", "Bijv. \"Veel levens en pantser; houdt vijanden bezig.\"", "Iedereen kiest hetzelfde → maak de andere klassen aantrekkelijker.") },
      abilityRef: { type: "ref", refKind: "ability", required: false, audience: "client", label: "Auto-aanval (vak 1)",
        ui: ui("⚔️", "ref", "instellingen"), default: null,
        help: help("De vaste aanval van deze klasse op vak 1 (toets 1). Hij slaat vanzelf door zolang je een vijand als doel hebt; genoeg voor gewone vijanden, maar een sterkere vijand met schild breek je met vak 2 of 3.", "Sleep een vaardigheid met soort Schade uit de Bibliotheek (Werkbank) hierop; bijv. een snelle steek voor DPS en een schildslag voor Tank.", "Leeg → een simpele standaardklap; kies hier een vaardigheid.") },
      // Fase 5: de vaardigheden die een speler van deze klasse zelf op vak 2 en 3 zet (vrij vanaf level of via een quest).
      skills: refList("Vaardigheden (vak 2 en 3)", "📖", ["ability"], [], "instellingen",
        help("De vaardigheden die deze klasse kan leren. De speler sleept ze in de game uit het 📖 vaardighedenboek naar vak 2 of 3. Wanneer ze vrijkomen staat bij de vaardigheid zelf (Vrij vanaf level, Alleen via een quest).", "Minstens één vaardigheid vanaf level 1 (voor vak 2), bijv. een genees-spreuk voor de Healer en een harde klap voor DPS en Tank. Een sterkere vijand met schild breek je alleen met vak 2 of 3.", "Speler heeft niets op vak 2 → zet hier een vaardigheid met Vrij vanaf level 1.")),
      healthMax: int("Levens", "❤️", 100, 1, 1000000, "instellingen", { range: [10, 1000] },
        help("Hoeveel levens deze klasse heeft.", "DPS 80, Healer 60, Tank 100; vijanden doen 5-20 schade per klap.", "Deze klasse gaat te snel dood → hoger.")),
      attackPower: int("Kracht", "💪", 10, 0, 1000000, "instellingen", { range: [0, 200] },
        help("Hoe hard deze klasse slaat (telt op bij de schade van de aanval).", "DPS 10, Healer en Tank 5.", "Vijanden gaan te langzaam dood → hoger.")),
      armor: int("Pantser", "🛡️", 0, 0, 1000000, "instellingen", { range: [0, 200] },
        help("Hoeveel schade deze klasse tegenhoudt zonder uitrusting.", "Tank 10, de rest 0.", "Te sterk → lager.")),
      healPower: int("Heal-kracht", "💚", 5, 0, 1000000, "instellingen", { range: [0, 200], group: CLASS_HEAL_GROUP },
        help("Hoe goed deze klasse kan genezen (telt op bij een heal).", "5 voor de meeste klassen, 10 voor de Healer.", "Healer geneest te weinig → hoger.")),
      // Healing (2-11): vanzelf levens en mana terugkrijgen (buiten gevecht), in een uitklapblok. Fase 5: heal-kracht erbij.
      healthRegenBp: int("Levens terug", "❤️", 100, 0, 10000, "instellingen", { step: 10, range: [0, 1000], unit: "%/s", scale: 100, group: CLASS_HEAL_GROUP },
        help("Hoeveel procent van je levens je per seconde vanzelf terugkrijgt, buiten een gevecht. 0 % = niets.", "0,5-2 %/s. Bij 1 %/s ben je in 100 seconden weer vol.", "Spelers moeten te lang wachten → hoger. Gevechten voelen zonder risico → lager.")),
      manaRegenBp: int("Mana terug", "🔵", 200, 0, 10000, "instellingen", { step: 10, range: [0, 1000], unit: "%/s", scale: 100, group: CLASS_HEAL_GROUP },
        help("Hoeveel procent van je mana je per seconde vanzelf terugkrijgt, buiten een gevecht. 0 % = niets.", "1-3 %/s; meer voor de Healer.", "Mana is te lang op → hoger.")),
      // Kevin 10-11: ook tijdens een gevecht iets terug (voor een vaste rotatie: je weet wanneer je mana weer genoeg is).
      healthRegenCombatBp: int("Levens terug in gevecht", "💓", 0, 0, 10000, "instellingen", { step: 10, range: [0, 1000], unit: "%/s", scale: 100, group: CLASS_HEAL_GROUP },
        help("Hoeveel procent van je levens je per seconde terugkrijgt TIJDENS een gevecht. 0 % = niets (alleen buiten gevecht).", "0-0,5 %/s; hoger voor een Tank.", "Spelers gaan te snel neer in lange gevechten → iets hoger.")),
      manaRegenCombatBp: int("Mana terug in gevecht", "🌀", 0, 0, 10000, "instellingen", { step: 10, range: [0, 1000], unit: "%/s", scale: 100, group: CLASS_HEAL_GROUP },
        help("Hoeveel procent van je mana je per seconde terugkrijgt TIJDENS een gevecht. Zo kun je een vaste volgorde (rotatie) spelen zonder dat je mana steeds op is.", "0,5-2 %/s. Reken: kost je vaardigheid 10 mana en is je mana 100, dan geeft 1 %/s elke 10 s genoeg voor één keer.", "Mana is in een gevecht steeds op → hoger. Spelers spammen eindeloos → lager.")),
      // Fase 6: elk level erbij maakt de klasse sterker. Level 1 = de waarden hierboven; daarna telt dit er per level bij.
      healthPerLevel: int("Levens per level", "❤️", 10, 0, 100000, "instellingen", { range: [0, 100], group: CLASS_GROW_GROUP },
        help("Hoeveel levens deze klasse er per level bij krijgt. Level 1 heeft de gewone Levens; level 5 heeft er 4 keer dit bij.", "Ongeveer 10 % van de Levens: bij 100 levens dus 10. Tank iets meer, Healer iets minder.", "Hoge levels gaan nog steeds snel dood → hoger.")),
      attackPerLevel: int("Kracht per level", "💪", 1, 0, 100000, "instellingen", { range: [0, 50], group: CLASS_GROW_GROUP },
        help("Hoeveel kracht deze klasse er per level bij krijgt.", "1 voor de meeste klassen, 2 voor DPS.", "Een hoger level voelt niet sterker → hoger. Staat schaling aan, dan merk je dit vooral tegen vijanden van je eigen level.")),
      armorPerLevel: int("Pantser per level", "🛡️", 0, 0, 100000, "instellingen", { range: [0, 50], group: CLASS_GROW_GROUP },
        help("Hoeveel pantser deze klasse er per level bij krijgt.", "0 voor de meeste klassen, 1 voor de Tank. Pantser gaat recht van de schade af, dus houd dit klein.", "Hoge levels krijgen nergens meer schade van → lager.")),
      manaPerLevel: int("Mana per level", "🔵", 5, 0, 100000, "instellingen", { range: [0, 100], group: CLASS_GROW_GROUP },
        help("Hoeveel mana deze klasse er per level bij krijgt.", "Ongeveer 10 % van de Mana: bij 50 mana dus 5.", "Hoge levels zitten steeds zonder mana → hoger.")),
      healPerLevel: int("Heal-kracht per level", "💚", 1, 0, 100000, "instellingen", { range: [0, 50], group: CLASS_GROW_GROUP },
        help("Hoeveel heal-kracht deze klasse er per level bij krijgt.", "1 voor de meeste klassen, 2 voor de Healer.", "Een Healer van een hoog level geneest te weinig → hoger.")),
      manaMax: int("Mana", "🔵", 50, 0, 1000000, "instellingen", { range: [0, 1000], more: true },
        help("Hoeveel mana deze klasse heeft (blauwe balk onder de levens).", "Healer 100, DPS 50, Tank 30. 0 = geen manabalk.", "Spreuken raken te snel op → hoger.")),
      startItems: refList("Start-spullen", "🎒", ["item_definition", "currency"], [AMOUNT], "instellingen",
        help("Wat een nieuw character van deze klasse één keer krijgt (onder ⚙️ meer).", "Bijv. een zwaard voor de DPS en een schild voor de Tank. Uitrusting wordt meteen aangedaan.", "Character krijgt niets → kies hier iets. Bestaande characters krijgen het niet nog eens."),
        { ui: ui("🎒", "refList", "instellingen", { more: true }) }),
      models: { type: "assetList", assetType: "model", required: false, minItems: 0, maxItems: 40, maxLength: 160, audience: "client", label: "Uiterlijk",
        ui: ui("🧍", "assetList", "instellingen", { group: PLAYER_LOOK_GROUP }), default: [],
        help: help("De modellen waaruit een speler van deze klasse zijn uiterlijk kiest.", "Sleep modellen uit de Bibliotheek hierop, bijv. 10 tovenaars voor DPS, elfen voor Healer, dwergen voor Tank. De eerste is de standaard.", "Speler ziet er standaard uit → sleep hier minstens één model op.") },
      animationProfiles: { type: "animationProfiles", required: false, maxItems: 40, maxLength: 120, states: PLAYER_ANIMATION_STATES,
        audience: "client", label: "Animaties per uiterlijk", ui: ui("🎞️", "animationProfiles", "instellingen", { group: PLAYER_LOOK_GROUP }), default: null,
        help: help("Welke animatie ieder uiterlijk van deze klasse gebruikt voor bewegen en vechten.", "Kies per model Idle, Walk, Run, Attack, Cast/skill, Block, Roll, Hit, Stunned en Death uit de clips van dat model.", "Een uiterlijk gebruikt de verkeerde beweging → wijzig alleen de dropdowns van dat uiterlijk.") },
      // Uitrusting U1a (25-11): per uiterlijk waar een item hangt (rechterhand, linkerhand, rug, heup). Het bot wordt
      // vanzelf gevonden op naam; afstellen doe je op een item met 👕 Aan het lichaam > 🧍 Passen.
      attachPoints: { type: "attachPoints", required: false, maxItems: 40, audience: "client", label: "Bevestigpunten per uiterlijk",
        ui: ui("✋", "attachPoints", "instellingen", { group: PLAYER_LOOK_GROUP }), default: null,
        help: help("Waar een wapen, schild of fakkel aan het lichaam van ieder uiterlijk hangt. Het bot (bijv. RightHand) wordt vanzelf gevonden.", "Meestal niets doen. Zit een wapen bij één uiterlijk scheef, open dan een item, blok 👕 Aan het lichaam, kies dat uiterlijk bij 🧍 Passen en zet ✋ Punt aan.", "Wapen zit bij alle items van één uiterlijk scheef → pas het punt van dat uiterlijk aan (niet het item).") },
    }
  },
  // M1 (Kevin 15-12): lichamen (Man, Vrouw, later kind of ork). Een gezicht of kapsel past alleen op zijn eigen lijf
  // (hals, maten, huid), dus elk lichaam heeft zijn eigen lijsten. Welke lichamen een klasse mag kiezen staat bij de
  // klasse (🧍 Uiterlijk); deze kaart hoort bij een lichaam via het model.
  body_type: {
    label: "Lichaam",
    plural: "Lichamen",
    icon: "🧍",
    place: "instellingen",
    singleton: false,
    domain: "project",
    idField: "bodyTypeId",
    fields: {
      bodyTypeId: { type: "id", required: true, maxLength: 120, audience: "client", label: "Lichaam-ID",
        ui: ui("🔖", "id", "instellingen", { more: true }), default: null, help: HELP_ID("dit lichaam") },
      displayName: { type: "text", required: true, maxLength: 40, audience: "client", label: "Naam",
        ui: ui("🏷️", "text", "instellingen"), default: "",
        help: help("De naam die spelers zien bij het kiezen, bijv. Man of Vrouw.", "Eén kort woord.", "Twee lichamen heten hetzelfde → geef ze een eigen naam.") },
      modelAssetId: { type: "asset", assetType: "model", required: true, maxLength: 160, audience: "client", label: "Model",
        ui: ui("🧍", "asset", "instellingen"), default: null,
        help: help("Het lijf (glb met de losse stukken, skelet en animaties), bijv. Man.glb of Vrouw.glb.",
          "Hetzelfde model als bij de klasse onder 🧍 Uiterlijk. Zet het daar ook bij elke klasse die dit lichaam mag kiezen.",
          "Speler kan dit lichaam niet kiezen → sleep het model ook bij de klasse onder 🧍 Uiterlijk.") },
      // M2 (15-12): kleding per lichaam. Een kledingstuk "Man_IJzer_Borst" heeft bij dit lichaam "Vrouw_IJzer_Borst".
      namePart: { type: "text", required: false, maxLength: 40, audience: "client", label: "Naamdeel",
        ui: ui("🔤", "text", "instellingen", { more: true }), default: "",
        help: help("Het begin van de naam van kleding voor dit lichaam. De game zoekt bij elk kledingstuk zelf de versie voor dit lichaam: Man_IJzer_Borst wordt Vrouw_IJzer_Borst.",
          "Leeg = de Naam (Man, Vrouw). Alleen invullen als je bestanden anders heten, bijv. M of F.",
          "Item toont bij 👕 Aan het lichaam \"ontbreekt\" → er is geen asset met die naam; importeer hem of hernoem hem precies zo.") },
      faces: lookParts("Gezichten", "🙂",
        help("Hoofden voor dit lichaam. Een gezicht vervangt het hoofd van het lijf.",
          "Een glb met alleen het hoofd en het skelet van dit lichaam (bijv. Vrouw_Hoofd_02). Een oud gezicht is gewoon een extra gezicht hier.",
          "Hoofd past niet op de hals → het hoort bij een ander lichaam; zet het bij dat lichaam.")),
      hair: lookParts("Kapsels", "💇",
        help("Kapsels voor dit lichaam. De speler kan ook Geen kiezen.",
          "Een glb met het kapsel en het skelet van dit lichaam, alles 100 % aan het bot Head.",
          "Kapsel zweeft of staat naast het hoofd → het is gemaakt voor een ander lichaam.")),
      beards: lookParts("Baarden", "🧔",
        help("Baarden (en snorren) voor dit lichaam. De speler kan ook Geen kiezen.",
          "Een glb met de baard en het skelet van dit lichaam, 100 % aan het bot Head.",
          "Leeg = dit lichaam heeft geen baard om te kiezen."))
    }
  },
  // U2b (Kevin 2-12): character maken. Eén kaart voor alle klassen: de keuzes die een speler heeft bij een nieuw character
  // (en later via ✂️ Uiterlijk in Characters). Het lichaam blijft per klasse (Klasse > 🧍 Uiterlijk).
  // M1 (15-12): gezichten, kapsels en baarden staan nu per lichaam (🧍 Lichamen); deze lijsten gelden alleen nog voor
  // een lichaam zonder eigen kaart. Kleuren en lengte gelden voor iedereen.
  character_look_settings: {
    label: "Character maken",
    icon: "✂️",
    place: "instellingen",
    singleton: true,
    domain: "project",
    fields: {
      faces: lookParts("Gezichten", "🙂",
        help("Alleen voor een lichaam zonder eigen kaart 🧍 Lichaam (zet ze liever daar). Andere hoofden waaruit een speler kiest; een gezicht vervangt het hoofd van het lichaam.",
          "Een glb met alleen het hoofd en hetzelfde skelet als het lichaam, net als een harnasstuk; noem het bijv. Man_Hoofd_02. Leeg = iedereen het hoofd van zijn lichaam.",
          "Gezicht zweeft of buigt niet mee → het hoofd heeft niet hetzelfde skelet; doe in Blender Data Transfer zoals bij harnas.")),
      hair: lookParts("Kapsels", "💇",
        help("Alleen voor een lichaam zonder eigen kaart 🧍 Lichaam (zet ze liever daar). Kapsels waaruit een speler kiest; hij kan ook Geen kiezen.",
          "Een glb met het kapsel en hetzelfde skelet als het lichaam. Maak de haartextuur licht of grijs; dan wordt de haarkleur het mooist.",
          "Kapsel prikt door een helm → zet bij de helm (👕 Aan het lichaam) Verbergt van het lijf op haar.")),
      beards: lookParts("Baarden", "🧔",
        help("Alleen voor een lichaam zonder eigen kaart 🧍 Lichaam (zet ze liever daar). Baarden waaruit een speler kiest; hij kan ook Geen kiezen.",
          "Een glb met de baard en hetzelfde skelet als het lichaam. De baard krijgt dezelfde kleur als het haar.",
          "Baard prikt door een helm → zet bij de helm Verbergt van het lijf op baard.")),
      skinColors: colorList("Huidkleuren", "🎨",
        help("De huidkleuren waaruit een speler kiest. De kleur gaat over de textuur heen: wit = niets anders, donkerder = donkerder.",
          "4 tot 8 kleuren, licht beginnen. Huid kleurt alleen een materiaal met huid of skin in de naam (Blender); heeft het lichaam dat niet, dan kleurt het hele lichaam mee, kleren ook.",
          "Kleren kleuren mee → maak in Blender van de huid een eigen materiaal met Huid in de naam (dezelfde textuur).")),
      hairColors: colorList("Haarkleuren", "🖌️",
        help("De haarkleuren waaruit een speler kiest (voor kapsel en baard).",
          "4 tot 8 kleuren: blond, bruin, zwart, rood, grijs.",
          "Kleur is te donker → maak de haartextuur in Blender lichter.")),
      heightMinPct: int("Kleinste lengte", "📏", 95, 50, 150, "instellingen", { range: [80, 120], unit: "%", group: LOOK_HEIGHT_GROUP },
        help("Hoe klein een speler zichzelf mag maken, in procent van het lichaam.", "90-95 %.", "Te kleine spelers zie je niet meer achter een hek → hoger.")),
      heightMaxPct: int("Grootste lengte", "📏", 105, 50, 150, "instellingen", { range: [80, 120], unit: "%", group: LOOK_HEIGHT_GROUP },
        help("Hoe groot een speler zichzelf mag maken, in procent van het lichaam.", "105-110 %. Gelijk aan Kleinste lengte = geen keuze.", "Te grote spelers passen niet door een deur → lager."))
    }
  },
  // Healing (2-11): de regels voor regeneratie, effecten, doodgaan en level omhoog. Gelden voor alle klassen.
  combat_settings: {
    label: "Genezen en effecten",
    icon: "💚",
    place: "instellingen",
    singleton: true,
    domain: "project",
    fields: {
      regenDelayS: int("Terugkrijgen start na", "⏱️", 5, 0, 600, "instellingen", { range: [0, 60], unit: "s" },
        help("Hoeveel seconden na de laatste klap (geven of krijgen) je vanzelf levens en mana terugkrijgt. Effecten van eten en drinken werken altijd, ook in een gevecht.", "3-10 seconden.", "Tank is onsterfelijk door regeneratie → langer.")),
      effectStacking: { type: "select", required: false, options: ["refresh", "extend", "block"], optionIcons: { refresh: "🔄", extend: "➕", block: "⛔" },
        optionLabels: STACKING_LABELS, audience: "client", label: "Twee keer hetzelfde",
        ui: ui("🥪", "select", "instellingen"), default: "refresh",
        help: help("Wat gebeurt er als je hetzelfde broodje (of hetzelfde gif) nog eens krijgt terwijl het effect nog werkt?", "Opnieuw beginnen: de tijd begint opnieuw. Tijd erbij: de tijd telt op. Niet nog eens: kan pas als het op is (het item blijft dan in je tas).", "Spelers eten 10 broodjes voor 50 minuten kracht → kies Opnieuw beginnen of Niet nog eens.") },
      maxEffects: int("Effecten tegelijk", "🔢", 8, 1, 30, "instellingen", { range: [1, 16], more: true },
        help("Hoeveel effecten een speler tegelijk mag hebben.", "6 tot 10 effecten.", "Spelers stapelen te veel → lager.")),
      clearBuffsOnDeath: toggle("Goede effecten weg bij doodgaan", "💀", true, "instellingen",
        help("Gaan eten- en drankeffecten weg als je doodgaat? Slechte effecten (gif, bloeden) gaan altijd weg.", "Aan: doodgaan kost iets. Uit: lange effecten (5 uur) blijven.", "Spelers balen van een verloren drankje van 5 uur → zet dit uit.")),
      respawnHealthPct: int("Levens na respawn", "❤️", 100, 1, 100, "instellingen", { unit: "%" },
        help("Met hoeveel procent van je levens je terugkomt na doodgaan.", "50-100 %.", "Je gaat na respawn meteen weer dood → hoger.")),
      respawnManaPct: int("Mana na respawn", "🔵", 100, 0, 100, "instellingen", { unit: "%" },
        help("Met hoeveel procent van je mana je terugkomt na doodgaan.", "50-100 %.", "Healer kan na respawn niets → hoger.")),
      levelUpRestore: toggle("Level omhoog = vol", "⭐", true, "instellingen",
        help("Krijg je volle levens en mana als je een level omhoog gaat?", "Meestal aan: dat voelt als een beloning.", "Spelers misbruiken het midden in een gevecht → zet dit uit.")),
      // Fase 5: het schild van een sterkere vijand of baas. Vak 2 of 3 breekt het; daarna doet vak 1 weer gewone schade.
      shieldAutoPct: int("Auto-aanval tegen schild", "🛡️", 25, 0, 100, "instellingen", { range: [0, 100], unit: "%", group: SHIELD_GROUP },
        help("Hoeveel procent van zijn gewone schade de auto-aanval (vak 1) aan het blauwe schild van een sterkere vijand of baas doet.", "20-30 %: je merkt dat je vak 2 of 3 nodig hebt, maar je staat niet stil. 0 % = met alleen vak 1 lukt het nooit.", "Spelers verslaan een sterkere met alleen vak 1 → lager. Healers komen er solo niet doorheen → hoger.")),
      // Kevin 30-11: het schild is een blauwe balk boven de rode levens die eerst leeg moet.
      // Kevin 30-11: grootte en terugkomen staan nu per vijand (Werkbank > vijand). Deze twee blijven alleen zodat oude
      // opgeslagen instellingen geldig blijven; ze worden niet meer getoond of gebruikt.
      shieldSizePct: int("Grootte van het schild (oud)", "🟦", 30, 1, 500, "instellingen", { range: [5, 200], unit: "%", group: SHIELD_GROUP, retired: true },
        help("Hoe groot het blauwe schild is, in procent van de levens van de vijand. Eerst moet het blauw leeg, dan pas gaan de rode levens omlaag.", "20-50 %.", "Het schild is zo weg → groter. Het duurt eindeloos → kleiner.")),
      shieldSkillPct: int("Vaardigheid tegen schild", "💥", 100, 0, 100, "instellingen", { range: [0, 100], unit: "%", group: SHIELD_GROUP },
        help("Hoeveel procent van zijn schade een vaardigheid (vak 2 of 3) aan het blauwe schild doet.", "100 %: met een vaardigheid is het schild snel weg (vak 1 doet maar een deel).", "Vak 2/3 maakt geen verschil → hoger, of vak 1 lager.")),
      shieldBackS: int("Schild komt terug na (oud)", "⏳", 15, 1, 600, "instellingen", { range: [1, 120], unit: "s", group: SHIELD_GROUP, retired: true },
        help("Na hoeveel seconden het gebroken schild terugkomt.", "10-20 seconden: lang genoeg om met vak 1 flink schade te doen.", "Het schild is er bijna nooit → korter. Spelers moeten steeds vak 2 drukken → langer.")),
      blockPct: int("Blokken: minder schade", "🛡️", 60, 0, 100, "instellingen", { range: [0, 100], unit: "%", group: MOVE_GROUP },
        help("Hoeveel minder schade je krijgt zolang je blokt (pc: Q vasthouden, telefoon: de schild-knop vasthouden). Blokkend word je ook niet verdoofd.", "50-70 %: blokken loont, maar je wint er niet mee.", "Blokken voelt nutteloos → hoger. Spelers blokken en winnen alles → lager.")),
      blockSpeedPct: int("Blokken: loopsnelheid", "🐢", 50, 10, 100, "instellingen", { range: [10, 100], unit: "%", group: MOVE_GROUP, more: true },
        help("Hoe snel je loopt terwijl je blokt, in procent van gewoon lopen. Zolang je blokt sla je ook niet vanzelf.", "40-60 %.", "Blokkend wegrennen is te makkelijk → lager.")),
      rollDistanceM: int("Rollen: afstand", "🤸", 3, 1, 10, "instellingen", { range: [1, 8], unit: "m", group: MOVE_GROUP },
        help("Hoe ver je rolt (pc: Spatie, telefoon: de rol-knop). Je rolt de kant op die je loopt; sta je stil, dan naar achteren. Nooit door muren of water.", "3 m: net uit een klap of een rode cirkel.", "Je komt niet uit de cirkel van een baas → verder.")),
      rollMs: int("Rollen: duur (niet te raken)", "⚡", 400, 150, 1500, "instellingen", { range: [150, 1000], unit: "ms", group: MOVE_GROUP, more: true },
        help("Hoe lang de rol duurt. Zolang je rolt raakt geen klap je.", "300-500 ms.", "Rollen is te sterk (alles ontwijken) → korter of de wachttijd langer.")),
      rollCooldownS: int("Rollen: wachttijd", "⏳", 3, 0, 30, "instellingen", { range: [0, 15], unit: "s", group: MOVE_GROUP },
        help("Hoe lang je moet wachten voor je weer kunt rollen. De rol-knop telt het af.", "2-4 seconden: genoeg om een grote klap te ontwijken, niet elke klap.", "Spelers rollen door elk gevecht heen → langer.")),
      // Fase 6: schaling zoals ESO. Tegen een vijand telt iedereen als het level van die vijand (klasse-stats op dat level,
      // uitrusting naar verhouding). De levensbalk blijft je eigen balk; de server rekent schade en genezing om.
      levelScaling: toggle("Schaling aan", "⚖️", true, "instellingen",
        help("Aan: tegen een vijand telt iedereen als het level van die vijand. Een oud gebied blijft zo een gevecht, en level 1 en level 15 kunnen samen tegen dezelfde vijand. Je levensbalk blijft gelijk; de server rekent om.", "Aan. Uit = je echte level telt: een hoog level slaat een oude baas in één klap om en een laag level maakt geen kans tegen een hoge vijand.", "Een hoog level voelt in een oud gebied te zwak → zet Verschil per level hoger."),
        { group: SCALE_GROUP }),
      levelDiffPct: int("Verschil per level", "📶", 3, 0, 50, "instellingen", { range: [0, 20], unit: "%", group: SCALE_GROUP, when: SCALE_ON },
        help("Hoeveel procent voordeel je per level boven de vijand houdt (meer schade doen, minder schade krijgen). Sta je onder het level van de vijand, dan is het evenveel nadeel.", "3 %: drie levels hoger is 9 % sterker. 0 % = iedereen even hard, alleen gelijktrekken.", "Hoger level voelt niet sterker → hoger. Lage levels hebben niets te doen bij een baas → lager.")),
      levelDiffMaxPct: int("Verschil hooguit", "🧱", 20, 0, 500, "instellingen", { range: [0, 100], unit: "%", group: SCALE_GROUP, when: SCALE_ON },
        help("Het grootste voordeel (of nadeel) dat het levelverschil kan geven, hoe groot het verschil ook is.", "20 %: een oude baas gaat sneller, maar niet in één klap.", "Oude bazen vallen te snel om → lager. Farmen in een oud gebied duurt te lang → hoger."))
    }
  },
  hud_settings: {
    label: "Game-scherm",
    icon: "🖥️",
    place: "instellingen",
    singleton: true,
    domain: "project",
    fields: {
      showHealth: toggle("Levensbalk", "❤️", true, "instellingen", help("Toont de levens linksboven, naast het portret.", "Meestal aan.", "Spelers zien niet dat ze doodgaan → zet aan.")),
      showXp: toggle("XP-balk", "⭐", true, "instellingen", help("Toont het level bij het portret en een dun XP-lijntje onder de levens.", "Aan als je levels gebruikt.", "Scherm te vol → zet uit.")),
      showHotbar: toggle("Actiebalk", "🎛️", true, "instellingen", help("De ronde knoppen onderin: de aanval van je klasse en 🤝 doen.", "Aan als spelers aanvallen hebben.", "Spelers kunnen niet aanvallen met een tik → zet aan.")),
      showBag: toggle("Tas", "🎒", true, "instellingen", help("Het tabblad 🎒 Tas in het paneel, met Uitrusten, Gebruiken en Weggooien.", "Meestal aan.", "Spelers vinden hun spullen niet → zet aan.")),
      showEquipment: toggle("Uitrusting", "🧥", true, "instellingen", help("Het tabblad ⛑️ Uitrusting: wat de speler draagt, met Uitdoen.", "Aan als je wapens of kleding hebt.", "Geen wapens of kleding in je game → zet uit.")),
      showWallet: toggle("Portemonnee", "🪙", true, "instellingen", help("Het tabblad 🪙 Geld: hoeveel van elke valuta de speler heeft.", "Aan als je een winkel hebt.", "Geen geld in je game → zet uit.")),
      showQuests: toggle("Quests", "📜", true, "instellingen", help("Het tabblad 📜 Quests, de quest-regel bij het portret en praten met NPC's.", "Aan als je quests of NPC's hebt.", "Praten werkt niet → zet aan.")),
      showInteractions: toggle("Doen-knop", "🤝", true, "instellingen", help("De knop 🤝 onderin: praten, oppakken of verzamelen bij wat het dichtstbij is.", "Aan; handig op een telefoon of laptop zonder muis.", "Spelers moeten precies op kleine dingen tikken → zet aan."), { more: true }),
      clickAreaExtraPercent: int("Klikruimte extra", "👆", 10, 0, 200, "instellingen", { range: [0, 100], unit: "%", group: "🎯 Objecten, NPC's en namen", more: true },
        help("Hoeveel procent extra klikruimte er rondom de echte breedte, hoogte en diepte van iedere mesh komt.", "10 % met 0,15 m extra werkt meestal prettig. De klikruimte volgt automatisch het formaat van NPC's, items en andere doelen.", "Je selecteert iets terwijl je er ruim naast klikt → lager.")),
      clickAreaExtraMeters: { type: "number", required: false, min: 0, max: 10, audience: "client", label: "Klikruimte extra in meters",
        ui: ui("📐", "slider", "instellingen", { step: 0.05, unit: "m", range: [0, 2], group: "🎯 Objecten, NPC's en namen", more: true }), default: 0.15,
        help: help("Hoeveel meter extra klikruimte er aan iedere kant van de mesh komt, boven op het percentage.", "0,10 tot 0,25 m maakt kleine items makkelijker aanklikbaar zonder een groot onzichtbaar vlak te maken.", "De klikruimte is nog te breed of te hoog → lager; kleine items zijn lastig → iets hoger.") },
      showWorldRings: toggle("Cirkels om doelen", "⭕", true, "instellingen",
        help("Toont de gekleurde cirkel op de grond rond NPC's, vijanden, items en andere interactieve doelen.", "Zet uit voor een rustiger spelbeeld; aanklikken en de Doen-knop blijven werken.", "Je wilt de doelen weer duidelijk zien → zet aan."),
        { group: "🎯 Objecten, NPC's en namen", more: true }),
      worldNameOffsetMeters: { type: "number", required: false, min: 0, max: 10, audience: "client", label: "Namen boven mesh",
        ui: ui("↕️", "slider", "instellingen", { step: 0.05, unit: "m", range: [0, 3], group: "🎯 Objecten, NPC's en namen", more: true }), default: 0.2,
        help: help("Hoeveel meter boven het hoogste punt van de echte mesh de 2D-naam staat.", "0,15 tot 0,30 m. De hoogte wordt voor ieder model apart gemeten.", "Naam zit in het model → hoger. Naam zweeft te ver erboven → lager.") },
      worldNameFontSizePx: int("Tekstgrootte namen", "🔤", 13, 8, 48, "instellingen", { range: [8, 32], unit: "px", group: "🎯 Objecten, NPC's en namen", more: true },
        help("De grootte van de 2D-namen boven meshes en spelers.", "13 px is de standaard; 16-20 px leest makkelijker op een klein scherm.", "Namen bedekken te veel van het spel → kleiner.")),
      // Kevin 10-11: in de editor onder elke naam waar het ding in de Werkbank aan vastzit (winkel, quests, loot ...).
      editorInfo: { type: "boolean", required: false, audience: "client", label: "Editor: extra info onder namen",
        ui: ui("🔗", "toggle", "instellingen", { group: "🎯 Objecten, NPC's en namen", more: true }), default: true,
        help: help("Alleen in de editor: onder de naam van een NPC, vijand, grondstof, pickup, portal of model een regel met waar hij aan vastzit (winkel, maakt, quests, loot, vlag ...). De game ziet dit nooit.", "Aan tijdens het bouwen; uit als je de wereld wilt zien zoals een speler.", "Te druk in beeld → zet dit uit of maak de tekst kleiner.") },
      showShop: toggle("Winkel en crafting", "🛒", true, "instellingen", help("Kopen, verkopen en maken bij een NPC: het paneel splitst dan in waren en je tas.", "Aan als een NPC iets verkoopt of maakt.", "Winkel niet te zien → zet aan."), { more: true }),
      mapMinimapVisible: toggle("Minimap zichtbaar bij start", "🧭", true, "instellingen",
        help("Of een nieuwe speler begint met de kleine kaart rechtsboven in beeld. De speler kan hem later zelf uitzetten.", "Aan (standaard).", "De kaart mag pas later gebruikt worden → zet uit."), { group: MAP_START_GROUP, more: true }),
      mapLargeStartOpen: toggle("Start met grote kaart open", "🗺️", false, "instellingen",
        help("Opent de grote kaart meteen wanneer een nieuwe speler het spel binnenkomt.", "Uit (standaard).", "De kaart moet als beginscherm dienen → zet aan."), { group: MAP_START_GROUP, more: true }),
      mapShape: selectSetting("Vorm minimap", "🔲", "round", ["round", "square"], { round: "Rond", square: "Vierkant" }, MAP_START_GROUP,
        help("De vorm van de kleine kaart rechtsboven.", "Rond (standaard).", "Je wilt de hoeken van de kaart gebruiken → kies Vierkant.")),
      mapRotate: toggle("Minimap draait mee", "🧭", false, "instellingen",
        help("Aan = de kijkrichting van de speler blijft boven. Uit = het noorden blijft boven.", "Uit: noorden boven.", "De speler raakt de richting kwijt → probeer de andere stand."), { group: MAP_START_GROUP, more: true }),
      mapAllowPin: toggle("Speler mag een pin plaatsen", "📍", true, "instellingen",
        help("Laat de speler op een lege plek van de grote kaart klikken om een eigen pin te plaatsen en erheen te lopen.", "Aan (standaard).", "Je wilt geen persoonlijke routepunten → zet uit."), { group: MAP_START_GROUP, more: true }),
      mapMiniClickToMove: toggle("Klik op minimap = lopen", "👣", true, "instellingen",
        help("Laat de speler op de kleine kaart klikken of tikken om daarheen te lopen. Dezelfde veilige route via wegen, bruggen en om obstakels heen wordt gebruikt.",
          "Aan om het uit te proberen.", "Een klik op de minimap mag alleen de kaart bedienen → zet uit."), { group: MAP_START_GROUP }),
      mapMiniShowRegionName: toggle("Gebiedsnaam onder minimap", "🏷️", true, "instellingen",
        help("Toont de naam van het huidige gebied onder de kleine kaart.", "Aan (standaard).", "De naam neemt te veel ruimte in → zet uit."), { group: MAP_START_GROUP, more: true }),
      mapBigShowRegionName: toggle("Gebiedsnaam boven grote kaart", "🏷️", true, "instellingen",
        help("Toont de naam van het huidige gebied als titel van de grote kaart.", "Aan (standaard).", "Je wilt alleen 'Kaart' als titel → zet uit."), { group: MAP_START_GROUP, more: true }),
      mapBigShowScale: toggle("Schaalbalk grote kaart", "📏", true, "instellingen",
        help("Toont linksonder hoeveel meter een lijn op de grote kaart is.", "Aan (standaard).", "Je wilt een rustigere kaart → zet uit."), { group: MAP_START_GROUP, more: true }),
      mapBigShowCoordinates: toggle("Coördinaten grote kaart", "🔢", true, "instellingen",
        help("Toont rechtsonder de X- en Z-positie van de speler.", "Aan (standaard).", "Spelers mogen geen coördinaten zien → zet uit."), { group: MAP_START_GROUP, more: true }),
      mapMiniSizePx: int("Maximumgrootte minimap", "📐", 120, 64, 320, "instellingen", { range: [80, 240], unit: "px", group: MAP_SIZE_GROUP, more: true },
        help("De maximale breedte en hoogte van de minimap, ook op desktop. Op kleinere schermen bepaalt het schermpercentage de maat.", "120 tot 168 px.", "Te groot op desktop → verlaag dit maximum; te groot op mobiel → verlaag het schermpercentage.")),
      mapMiniViewportPercent: int("Minimap schermpercentage", "📱", 22, 10, 40, "instellingen", { range: [10, 40], unit: "%", group: MAP_SIZE_GROUP, more: true },
        help("Percentage van de kortste zijde van het beschikbare spelbeeld. Werkt staand en liggend en houdt rekening met het geopende paneel. De kaart blijft tussen 64 px en de maximumgrootte, met ruimte voor de andere HUD-elementen.", "22 %: circa 79 px op een spelbeeld van 360 px breed.", "Te groot op mobiel → lager; te klein → hoger. Het pixelmaximum blijft de bovengrens.")),
      mapMiniZoomNearMeters: int("Minimap zoom dichtbij", "➕", 30, 10, 1000, "instellingen", { range: [15, 120], unit: "m", group: MAP_SIZE_GROUP, more: true },
        help("Hoeveel meter vanaf het midden zichtbaar is in de dichtstbij-stand.", "30 m (standaard).", "Je ziet te weinig vlak om je heen → hoger.")),
      mapMiniZoomNormalMeters: int("Minimap zoom normaal", "🔍", 60, 10, 2000, "instellingen", { range: [30, 250], unit: "m", group: MAP_SIZE_GROUP, more: true },
        help("Hoeveel meter vanaf het midden zichtbaar is in de normale stand.", "60 m (standaard).", "De normale kaart staat te ver weg → lager.")),
      mapMiniZoomFarMeters: int("Minimap zoom ver", "➖", 120, 10, 4000, "instellingen", { range: [60, 500], unit: "m", group: MAP_SIZE_GROUP, more: true },
        help("Hoeveel meter vanaf het midden zichtbaar is in de verste stand.", "120 m (standaard).", "Je wilt meer van de omgeving zien → hoger.")),
      mapMiniDefaultZoom: selectSetting("Beginzoom minimap", "🔍", "normal", ["near", "normal", "far"], { near: "Dichtbij", normal: "Normaal", far: "Ver" }, MAP_SIZE_GROUP,
        help("Met welke van de drie zoomstanden een nieuwe speler begint.", "Normaal.", "Belangrijke dingen zijn buiten beeld → kies Ver.")),
      mapBigSpanMeters: int("Beginzoom grote kaart", "🗺️", 160, 30, 10000, "instellingen", { step: 10, range: [50, 1000], unit: "m", group: MAP_SIZE_GROUP, more: true },
        help("Hoeveel meter breed de grote kaart bij het openen begint. De speler kan daarna zelf zoomen.", "160 m (standaard).", "De kaart begint te ver ingezoomd → hoger.")),
      mapMiniIconScalePct: int("Icoongrootte minimap", "🔶", 100, 40, 250, "instellingen", { range: [50, 200], unit: "%", group: MAP_SIZE_GROUP, more: true },
        help("Grootte van alle markeringen op de kleine kaart.", "100 % (standaard).", "De icoontjes bedekken elkaar → lager.")),
      mapBigIconScalePct: int("Icoongrootte grote kaart", "🔶", 80, 40, 250, "instellingen", { range: [50, 200], unit: "%", group: MAP_SIZE_GROUP, more: true },
        help("Grootte van alle markeringen op de grote kaart.", "80 % (standaard).", "De icoontjes zijn moeilijk te zien → hoger.")),
      mapMiniFixedIconSize: toggle("Alles boven minimap vast bij zoomen", "📌", true, "instellingen",
        help("Aan = alle iconen, namen en gebiedsteksten boven op de kaart-bake houden exact dezelfde pixelgrootte bij in- en uitzoomen. Uit = deze lagen schalen mee met de zoom.", "Aan voor altijd even grote en leesbare kaartlagen.", "Iconen of teksten worden groter of kleiner tijdens zoomen → zet aan."), { group: MAP_SIZE_GROUP, more: true }),
      mapBigFixedIconSize: toggle("Alles boven grote kaart vast bij zoomen", "📌", true, "instellingen",
        help("Aan = alle iconen, namen en gebiedsteksten boven op de grote kaart-bake houden exact dezelfde pixelgrootte bij in- en uitzoomen. Uit = deze lagen schalen mee met de zoom.", "Aan voor altijd even grote en leesbare kaartlagen.", "Iconen of teksten worden groter of kleiner tijdens zoomen → zet aan."), { group: MAP_SIZE_GROUP, more: true }),
      mapMiniAreaTextScalePct: int("Gebiedstekst minimap", "🔤", 100, 40, 250, "instellingen", { range: [50, 200], unit: "%", group: MAP_SIZE_GROUP, more: true },
        help("Grootte van de namen die in de kaart zelf staan.", "100 % (standaard).", "Gebiedsnamen bedekken de kaart → lager.")),
      mapBigAreaTextScalePct: int("Gebiedstekst grote kaart", "🔤", 100, 40, 250, "instellingen", { range: [50, 200], unit: "%", group: MAP_SIZE_GROUP, more: true },
        help("Grootte van gebiedsnamen op de grote kaart.", "100 % (standaard).", "Gebiedsnamen zijn onleesbaar → hoger.")),
      mapMiniShowMarkerNames: toggle("Namen naast minimap-iconen", "🏷️", false, "instellingen",
        help("Schrijft de naam van NPC's, spelers, vijanden, portals en andere markeringen naast hun icoon op de minimap.", "Uit om de kleine kaart rustig te houden.", "Je wilt direct zien wat ieder punt is → zet aan."), { group: MAP_SIZE_GROUP, more: true }),
      mapBigShowMarkerNames: toggle("Namen naast grote-kaart-iconen", "🏷️", false, "instellingen",
        help("Schrijft de naam van iedere markering naast het icoon op de grote kaart.", "Uit; aanwijzen of tikken toont de naam.", "De kaart moet alle namen meteen tonen → zet aan."), { group: MAP_SIZE_GROUP, more: true }),
      mapMiniMarkerNameSizePx: int("Naamgrootte minimap", "🔤", 10, 6, 32, "instellingen", { range: [7, 20], unit: "px", group: MAP_SIZE_GROUP, more: true },
        help("Tekstgrootte van namen naast markeringen op de minimap.", "10 px (standaard).", "Namen zijn te klein → hoger.")),
      mapBigMarkerNameSizePx: int("Naamgrootte grote kaart", "🔤", 12, 6, 40, "instellingen", { range: [8, 28], unit: "px", group: MAP_SIZE_GROUP, more: true },
        help("Tekstgrootte van namen naast markeringen op de grote kaart.", "12 px (standaard).", "Namen bedekken elkaar → lager.")),
      mapBackgroundColor: colorSetting("Achtergrond buiten de wereld", "⬛", "#0b1220", MAP_COLOR_GROUP,
        help("De kleur achter kaarttegels en buiten de rand van de wereld.", "Donkerblauw.", "De lege kaartdelen vallen te veel op → kies een donkerdere kleur.")),
      mapBorderColor: colorSetting("Randkleur kaarten", "🟨", "#b99446", MAP_COLOR_GROUP,
        help("De rand om de kleine en grote kaart.", "Goudbruin.", "De rand past niet bij je HUD → kies een andere kleur.")),
      mapBorderWidthPx: int("Dikte kaartrand", "📏", 3, 0, 12, "instellingen", { range: [0, 8], unit: "px", group: MAP_COLOR_GROUP, more: true },
        help("De dikte van de rand om de kleine en grote kaart.", "3 px (standaard).", "Geen rand gewenst → 0.")),
      mapAreaLabel: textSetting("Naam in legenda", "🏷️", "Gebiedsnamen", "📍 Legenda: Gebiedsnamen",
        help("De naam van de gebiedstekst in de legenda.", "Gebiedsnamen.", "Gebruik een kortere naam als de legenda te breed wordt.")),
      mapAreaColor: colorSetting("Kleur gebiedsnamen", "🎨", "#f3e2b3", "📍 Legenda: Gebiedsnamen",
        help("De kleur van gebiedsnamen in de kaart en het voorbeeld in de legenda.", "Licht perkament.", "Tekst heeft te weinig contrast → kies lichter.")),
      mapAreaShowMini: toggle("Op minimap bij start", "🧭", true, "instellingen",
        help("Toont gebiedsnamen standaard op de minimap.", "Aan (standaard).", "De minimap is te druk → zet uit."), { group: "📍 Legenda: Gebiedsnamen", more: true }),
      mapAreaShowBig: toggle("Op grote kaart bij start", "🗺️", true, "instellingen",
        help("Toont gebiedsnamen standaard op de grote kaart.", "Aan (standaard).", "De grote kaart is te druk → zet uit."), { group: "📍 Legenda: Gebiedsnamen", more: true }),
      mapMarkerNameColor: colorSetting("Kleur namen bij iconen", "🎨", "#ffffff", MAP_COLOR_GROUP,
        help("De tekstkleur van namen naast kaarticonen.", "Wit (standaard).", "De namen zijn slecht leesbaar → kies meer contrast.")),
      mapFogColor: colorSetting("Kleur van de mist", "🌫️", "#05070a", MAP_COLOR_GROUP,
        help("De kleur waarmee nog niet ontdekte kaartdelen worden bedekt.", "Bijna zwart.", "Je wilt gekleurde mist → kies hier een tint.")),
      ...MAP_LEGEND_FIELDS,
      fogOfWar: toggle("Mist op de kaart", "🌫️", true, "instellingen", help("Fog of war: op de minimap en de grote kaart is alles donker tot je er geweest bent. Ontdekte plekken blijven bewaard.", "Aan voor een avontuurgevoel.", "Spelers zien meteen de hele kaart → zet aan."), { more: true }),
      fogRevealMeters: int("Zicht in de mist", "👁️", 40, 8, 400, "instellingen", { range: [10, 150], more: true },
        help("Hoe ver om je heen de mist weggaat terwijl je loopt (in meters).", "30-60 m.", "De kaart gaat te langzaam open → hoger.")),
      // Kevin 24-11: binnen een eigen, kleiner zicht; de mist gaat alleen weg in de kamer waar je bent (niet door de muren).
      fogRevealIndoorMeters: int("Zicht in de mist (binnen)", "🏠", 6, 1, 40, "instellingen", { range: [1, 20], unit: "m", more: true },
        help("Hoe ver om je heen de mist binnen weggaat terwijl je loopt (in meters). Alleen in de kamer waar je bent, nooit door een muur heen.",
          "3 tot 8 m voor kleine kamers; groter = een kamer is meteen helemaal te zien.", "Een kamer gaat te langzaam open → hoger. Je ziet een grote hal meteen helemaal → lager.")),
      questArrowDistanceMeters: int("Questpijl binnen afstand", "⭐", 200, 0, 2000, "instellingen", { step: 10, range: [0, 2000], unit: "m", more: true },
        help("Binnen deze afstand tot een questgever of quest-doel verschijnt de richtingspijl aan de rand van de minimap of grote kaart als het punt buiten beeld ligt. De queststerren blijven zichtbaar volgens hun eigen mistregels.", "200 m. 0 m = geen questpijlen; de sterren blijven op de kaart.", "Questpijlen verschijnen te vroeg → lager. Je wilt eerder de richting zien → hoger.")),
      fogDarkness: int("Donkerte van de mist", "🌑", 100, 0, 100, "instellingen", { range: [0, 100], more: true },
        help("Hoe donker de mist op de kaart is, in procent. 100 = helemaal dicht, je ziet er niets doorheen.", "90 tot 100.", "Je ziet de kaart door de mist heen → hoger.")),
      // Healing (2-11): effect-icoontjes bij het portret en kleine zwevende getallen (spelers kunnen ze in de game zelf uitzetten).
      showEffects: toggle("Effecten", "✨", true, "instellingen", help("Toont de icoontjes van actieve effecten (eten, drankjes, gif) bij het portret, met hoe lang nog.", "Meestal aan.", "Spelers weten niet dat hun broodje nog werkt → zet dit aan."), { more: true }),
      showFloatNumbers: toggle("Zwevende getallen", "🔢", true, "instellingen", help("Kleine getallen boven spelers en vijanden: rood schade, groen genezen, blauw mana. Spelers kunnen ze in de game zelf uitzetten (Instellingen).", "Meestal aan.", "Te druk in beeld → zet dit uit."), { more: true }),
      fogFadeMeters: int("Zachte rand van de mist", "🌗", 8, 0, 64, "instellingen", { range: [0, 32], more: true },
        help("Hoe breed de zachte overgang aan de rand van de mist is, in meters. 0 = een harde rand.", "4 tot 16 m.", "Je ziet te veel door de rand heen → lager. De rand is te hoekig → hoger."))
    }
  },
  minimap_settings: {
    label: "Minimap",
    icon: "🗺️",
    place: "instellingen",
    singleton: true,
    domain: "project",
    fields: {}
  }
};

// De kaartvelden staan hierboven bij elkaar met de andere HUD-presentatievelden,
// maar vormen in de editor bewust een zelfstandige instellingenpagina.
for (const key of Object.keys(GAME_KINDS.hud_settings.fields)) {
  if (!key.startsWith("map") && !["fogOfWar", "fogRevealMeters", "fogRevealIndoorMeters", "questArrowDistanceMeters", "fogDarkness", "fogFadeMeters"].includes(key)) continue;
  GAME_KINDS.minimap_settings.fields[key] = GAME_KINDS.hud_settings.fields[key];
  delete GAME_KINDS.hud_settings.fields[key];
}
