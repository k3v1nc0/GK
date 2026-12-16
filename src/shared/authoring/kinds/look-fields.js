// M4/M5 (Kevin 16-12): lichaam, uiterlijk en kleding van een NPC of vijand. Dezelfde velden op beide kaarten, in 1 uitklapblok.
// De runtime maakt er gewone uitrustingsrijen van (character-look wearFromFields → world-runtime wearRowsFor).
import { HELP_MODEL, help, ui } from "./ui.js";

export const LOOK_GROUP = "🧍 Uiterlijk en kleding";

// Model met knoppen 🧍 Man / Vrouw (de lichamen) boven de lijst; een ander model (dier, monster) kan nog steeds.
export const bodyModelField = () => ({ type: "asset", assetType: "model", required: false, maxLength: 160, audience: "client", label: "Model",
  ui: ui("🧊", "asset", "werkbank", { bodyChoices: true }), default: null, help: HELP_MODEL });

const lookPart = (label, icon, list, wat, wie) => ({ type: "text", required: false, maxLength: 160, audience: "client", label,
  ui: ui(icon, "select", "werkbank", { optionsFrom: "look:" + list + ":modelAssetId", group: LOOK_GROUP }), default: null,
  help: help("Welk " + wat + " " + wie + " heeft. De keuzes komen van het lichaam (Instellingen > 🧍 Lichaam, bij het Model) of anders van ✂️ Character maken.",
    "Kies er een uit de lijst; (geen) = wat in het model zelf zit.", "De lijst is leeg of het past niet → kijk of het Model een 🧍 Lichaam-kaart heeft met " + wat + "en erin.") });
const lookColor = (label, icon, list, wie) => ({ type: "text", required: false, maxLength: 7, audience: "client", label,
  ui: ui(icon, "select", "werkbank", { optionsFrom: "lookColors:" + list, swatches: true, group: LOOK_GROUP }), default: null,
  help: help("De " + label.toLowerCase() + " van " + wie + ", uit de kleuren van ✂️ Character maken.", "Klik een kleur; (geen) = de kleur uit Blender.", "Je ziet geen kleuren → zet ze eerst in Instellingen > ✂️ Character maken.") });

// wie = "de NPC" of "de vijand".
export function lookFields(wie) {
  return {
    wears: { type: "refList", refKinds: ["item_definition"], columns: [], required: false, minItems: 0, maxItems: 16, audience: "client", label: "Draagt",
      ui: ui("👕", "refList", "werkbank", { group: LOOK_GROUP, acceptsSets: true }), default: [],
      help: help("Wat " + wie + " aanheeft of in de hand heeft: harnas, outfit, muts, wapen. Puur uiterlijk; het telt niet mee bij vechten.",
        "Sleep items uit de Bibliotheek, of een hele set-map 🗂️ (dan komen alle stukken erin). Bij een Vrouw-model pakt de game vanzelf de vrouwversie van elk stuk.",
        "Een stuk is niet te zien → kijk bij het item of er een versie voor dit lichaam is (👕 Per lichaam), of dat een outfit het bedekt.") },
    lookFace: lookPart("Gezicht", "🙂", "faces", "gezicht", wie),
    lookHair: lookPart("Kapsel", "💇", "hair", "kapsel", wie),
    lookBeard: lookPart("Baard", "🧔", "beards", "baard", wie),
    lookSkin: lookColor("Huidkleur", "🎨", "skinColors", wie),
    lookHairColor: lookColor("Haarkleur", "🖌️", "hairColors", wie),
    lookHeightPct: { type: "integer", required: false, min: 50, max: 150, audience: "client", label: "Lengte",
      ui: ui("📏", "slider", "werkbank", { step: 1, unit: "%", group: LOOK_GROUP }), default: 100,
      help: help("Hoe groot " + wie + " is ten opzichte van het model.", "90-110 % voor gewone mensen; een kind kleiner, een reus groter.", "Zweeft of zakt in de grond → zet terug op 100 % en gebruik Modelschaal.") },
    // Kevin 16-12: net als de knop Hoofddeksel tonen in C. Uit = geen helm, muts of kap (het haar komt terug).
    showHeadwear: { type: "boolean", required: false, audience: "client", label: "Hoofddeksel tonen", ui: ui("🧢", "toggle", "werkbank", { group: LOOK_GROUP }), default: true,
      help: help("Zie je de helm, muts of kap van " + wie + ", of het haar en gezicht?", "Aan voor een wachter met helm; uit als de helm af moet.", "De helm blijft weg → zet dit aan en kijk of er een helm bij 👕 Draagt staat.") }
  };
}
