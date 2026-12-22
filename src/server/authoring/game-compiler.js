// Terugbouw zonder nodes: Valuta, Speler, Game-scherm, NPC, Quest, Recept en Model -> buildsectie "game".
// Pure functie: zelfde kaarten -> zelfde sectie. Zonder zulke kaarten geen sectie (oudere builds blijven bytegelijk).
// De wereldbouwer (world-builder.js) maakt hier de catalogus, NPC's, quests, winkels en de HUD van.
import { CANONICAL_KINDS } from "../../shared/authoring/kinds.js";
import { networkValues } from "../../shared/authoring/kinds/network.js";
import { waterWalkValues } from "../../shared/authoring/kinds/water-walk.js";
import { partyValues } from "../../shared/authoring/kinds/party.js";
import { balanceValues } from "../../shared/authoring/kinds/balance.js";
import { economyValues } from "../../shared/authoring/kinds/economy.js";
import { tradeValues } from "../../shared/authoring/kinds/trade.js";
import { portalSettingsValues } from "../../shared/authoring/kinds/portal.js";
import { doorwaySideB } from "../../shared/authoring/kinds/doorway.js";
import { chatValues } from "../../shared/authoring/kinds/chat.js";
import { lightOf } from "../../shared/authoring/kinds/light-fields.js";
import { hasOwnSteps, questGraphIssues, questStartIssues, questRepeatOf, questStartMode, questSteps, worldEventEvery, worldEventLasts } from "../../../apps/web/public/shared/quest-graph.js";
import { areaPointsMeters, areaSoort } from "../../shared/authoring/kinds/area.js";
import { routePointsOf } from "../../shared/authoring/route-points.js";
import { wearFromFields } from "../../../apps/web/public/shared/character-look.js";
import { SOUND_PROFILE_ROWS, UI_SOUND_ROWS } from "../../shared/authoring/kinds/audio.js";
// Kevin 16-11: openingstijd van een winkel, markt of werkplek.
const hoursOf = (value) => (value === "day" || value === "night" ? value : "always");

export const GAME_SECTION_VERSION = "gk-game-1";
export const GAME_DOC_KINDS = Object.freeze(["currency", "player_class", "hud_settings", "minimap_settings", "combat_settings", "network_settings", "water_walk_settings", "party_settings", "chat_settings", "balance_settings", "respawn_settings", "equipment_settings", "economy_settings", "trade_settings", "npc", "sound_profile", "sound", "ui_sounds", "quest", "recipe", "profession", "placed_model", "world_flag", "portal", "doorway", "portal_settings", "lore_entry", "character_look_settings", "body_type"]);

const idFromRef = (ref) => String(ref || "").replace(/^[a-z_]+:/, "");
const kindOfRef = (ref) => String(ref || "").split(":")[0];

// Waarden van een instellingenkaart, aangevuld met de schema-standaard (ook zonder kaart).
export function settingsValues(kind, body = null) {
  const values = {};
  for (const [key, field] of Object.entries(CANONICAL_KINDS[kind].fields)) {
    const value = body ? body[key] : undefined;
    values[key] = value === undefined || value === null || value === "" ? field.default : value;
  }
  return values;
}

// Regels { ref, amount } -> { itemId | currencyId, amount }.
// Fase 5: een vaardigheid als questbeloning -> { abilityId } (het aantal telt niet).
function grants(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => (kindOfRef(row.ref) === "currency"
    ? { currencyId: idFromRef(row.ref), amount: row.amount }
    : kindOfRef(row.ref) === "ability" ? { abilityId: idFromRef(row.ref), amount: 1 }
      // Fase 9: een recept als questbeloning (dan ken je het).
      : kindOfRef(row.ref) === "recipe" ? { recipeId: idFromRef(row.ref), amount: 1 }
        : { itemId: idFromRef(row.ref), amount: row.amount }));
}

// Stap 9: "alleen als vlag" op een NPC of model -> { flagId, flagOn } (niets als hij er altijd is).
const flagGateOf = (body) => (body?.flagRef ? { flagId: idFromRef(body.flagRef), flagOn: body.flagOn !== "off" } : {});

// options.assetInfo: Map assetId -> { assetType } (zonder: geen assetcontrole).
export function compileGameSection(documents, options = {}) {
  const active = documents.filter((doc) => !doc.archived);
  const gameDocs = active.filter((doc) => GAME_DOC_KINDS.includes(doc.kind)).sort((a, b) => a.docKey.localeCompare(b.docKey));
  if (!gameDocs.length) return null;
  const errors = [];
  const byKey = new Map(active.map((doc) => [doc.docKey, doc]));
  const of = (kind) => gameDocs.filter((doc) => doc.kind === kind);
  const fail = (doc, code, message, location = null) => errors.push(Object.assign({ code, docKey: doc.docKey, message }, location || {}));
  const needRef = (doc, ref, label) => {
    if (!ref) return;
    const target = byKey.get(ref);
    if (!target || target.kind !== kindOfRef(ref)) fail(doc, "REF_UNRESOLVED", label + " wijst naar " + ref + ", maar die bestaat niet (meer).");
  };
  const needRows = (doc, rows, label) => { for (const row of Array.isArray(rows) ? rows : []) needRef(doc, row.ref, label); };
  const assetInfo = options.assetInfo || null;
  const needAsset = (doc, assetId, types, label) => {
    if (!assetId || !assetInfo) return;
    const info = assetInfo.get(assetId);
    if (!info) fail(doc, "ASSET_UNKNOWN", label + " gebruikt onbekend asset " + assetId);
    else if (!types.includes(info.assetType)) fail(doc, "ASSET_TYPE", label + ": " + assetId + " is geen " + types.join("/"));
  };

  // Fase 9: beroepen (naam, icoon, hoogste niveau, XP per niveau).
  const professions = of("profession").map((doc) => {
    needAsset(doc, doc.body.iconAssetId, ["image", "texture"], "Beroep " + doc.body.displayName);
    return { professionId: doc.body.professionId, displayName: doc.body.displayName, iconAssetId: doc.body.iconAssetId || null,
      maxLevel: Number.isInteger(doc.body.maxLevel) ? doc.body.maxLevel : 10, xpPerLevel: Number.isInteger(doc.body.xpPerLevel) ? doc.body.xpPerLevel : 100 };
  });
  const professionIdOf = (doc, ref, label) => {
    if (!ref) return null;
    needRef(doc, ref, label);
    return idFromRef(ref);
  };

  const currencies = {};
  for (const doc of of("currency")) {
    needAsset(doc, doc.body.iconAssetId, ["image", "texture"], "Valuta " + doc.body.displayName);
    currencies[doc.body.currencyId] = { currencyId: doc.body.currencyId, displayName: doc.body.displayName, iconAssetId: doc.body.iconAssetId || null };
  }

  // Klassen: elke klasse een eigen character. De levelregels staan op de kaart Project en gelden voor alle klassen.
  const projectValues = settingsValues("project_settings", active.find((doc) => doc.kind === "project_settings")?.body || null);
  const classValues = (body) => {
    const values = settingsValues("player_class", body);
    return { classId: values.classId, displayName: values.displayName, description: values.description || "",
      healthMax: values.healthMax, attackPower: values.attackPower, armor: values.armor, healPower: values.healPower, manaMax: values.manaMax,
      healthRegenBp: values.healthRegenBp, manaRegenBp: values.manaRegenBp,
      healthRegenCombatBp: values.healthRegenCombatBp, manaRegenCombatBp: values.manaRegenCombatBp,
      // Fase 6: groei per level.
      healthPerLevel: values.healthPerLevel, attackPerLevel: values.attackPerLevel, armorPerLevel: values.armorPerLevel,
      manaPerLevel: values.manaPerLevel, healPerLevel: values.healPerLevel,
      startGrants: grants(values.startItems), models: Array.isArray(values.models) ? values.models.slice() : [],
      animationProfiles: values.animationProfiles && typeof values.animationProfiles === "object"
        ? JSON.parse(JSON.stringify(values.animationProfiles)) : {},
      // Uitrusting U1b (25-11): bevestigpunten per uiterlijk (Klasse > ✋).
      attachPoints: values.attachPoints && typeof values.attachPoints === "object"
        ? JSON.parse(JSON.stringify(values.attachPoints)) : {} };
  };
  const classDocs = of("player_class").slice().sort((a, b) => String(a.body.displayName).localeCompare(String(b.body.displayName)) || a.docKey.localeCompare(b.docKey));
  const classes = classDocs.map((doc) => {
    const label = "Klasse " + doc.body.displayName;
    needRows(doc, doc.body.startItems, label + " (start-spullen)");
    for (const assetId of Array.isArray(doc.body.models) ? doc.body.models : []) needAsset(doc, assetId, ["model"], label + " (uiterlijk)");
    return classValues(doc.body);
  });
  const player = Object.assign(classValues(null), { xpPerLevel: projectValues.xpPerLevel, maxLevel: projectValues.maxLevel,
    // Fase 6: de XP-grafiek (leeg = overal XP per level).
    xpCurve: Array.isArray(projectValues.xpCurve) && projectValues.xpCurve.length >= 2 ? projectValues.xpCurve.map((point) => point.slice(0, 2)) : null });
  if (classes.length) player.classes = classes;

  const legacyHudBody = of("hud_settings")[0]?.body || null;
  const hud = settingsValues("hud_settings", legacyHudBody);
  // Bestaande projecten bewaarden mist/kaartvelden vroeger in Game-scherm. Zolang
  // er nog geen eigen Minimap-kaart is, nemen we die waarden één keer als bron mee.
  const minimapDoc = of("minimap_settings")[0] || null;
  const minimap = settingsValues("minimap_settings", Object.assign({}, legacyHudBody || {}, minimapDoc?.body || {}));
  // Healing (2-11): regels voor regeneratie, effecten, respawn en level omhoog.
  const combat = settingsValues("combat_settings", of("combat_settings")[0]?.body || null);
  // Verbinding (3-11): alleen als de kaart er is; anders houden game en server hun eigen standaard.
  const networkDoc = of("network_settings")[0] || null;
  const network = networkDoc ? networkValues(networkDoc.body) : null;
  // Water (lopen) (3-11): alleen als de kaart er is; anders de standaard van de loopregels.
  const waterWalkDoc = of("water_walk_settings")[0] || null;
  const waterWalk = waterWalkDoc ? waterWalkValues(waterWalkDoc.body) : null;
  // Groep (MMO) (3-11): alleen als de kaart er is; anders de standaard (wereldbouwer).
  const partyDoc = of("party_settings")[0] || null;
  const party = partyDoc ? partyValues(partyDoc.body) : null;
  const chatDoc = of("chat_settings")[0] || null;
  const chat = chatDoc ? chatValues(chatDoc.body) : null;
  // Fase 7: Balans (XP-tempo, Terugkomen), Terugkomtijden en Uitrustingsvakken: alleen als de kaart er is.
  const balanceDoc = of("balance_settings")[0] || null;
  const respawnDoc = of("respawn_settings")[0] || null;
  const equipmentDoc = of("equipment_settings")[0] || null;
  // U2b (Kevin 2-12): Instellingen > ✂️ Character maken (gezichten, kapsels, baarden, kleuren, lengte). Alleen met kaart.
  const lookDoc = of("character_look_settings")[0] || null;
  let characterLook = null;
  if (lookDoc) {
    const values = settingsValues("character_look_settings", lookDoc.body);
    const parts = (list, label) => (Array.isArray(list) ? list : []).filter((assetId) => {
      needAsset(lookDoc, assetId, ["model"], "Character maken (" + label + ")");
      return typeof assetId === "string" && assetId;
    });
    const colors = (list) => Array.from(new Set((Array.isArray(list) ? list : []).map((color) => String(color).toLowerCase())));
    characterLook = { faces: parts(values.faces, "gezichten"), hair: parts(values.hair, "kapsels"), beards: parts(values.beards, "baarden"),
      skinColors: colors(values.skinColors), hairColors: colors(values.hairColors),
      heightMinPct: Math.min(values.heightMinPct, values.heightMaxPct), heightMaxPct: Math.max(values.heightMinPct, values.heightMaxPct) };
  }
  // M1 (Kevin 15-12): 🧍 Lichamen. Per lijf eigen gezichten, kapsels en baarden (een vrouwenhoofd past niet op de Man).
  // Twee kaarten met hetzelfde model: de eerste (op naam) telt.
  const characterBodies = [];
  for (const doc of of("body_type").slice().sort((a, b) => String(a.body.displayName).localeCompare(String(b.body.displayName)) || a.docKey.localeCompare(b.docKey))) {
    const values = settingsValues("body_type", doc.body);
    const label = "Lichaam " + (values.displayName || doc.docKey);
    needAsset(doc, values.modelAssetId, ["model"], label);
    if (!values.modelAssetId || characterBodies.some((body) => body.modelAssetId === values.modelAssetId)) continue;
    const parts = (list, what) => (Array.isArray(list) ? list : []).filter((assetId) => {
      needAsset(doc, assetId, ["model"], label + " (" + what + ")");
      return typeof assetId === "string" && assetId;
    });
    characterBodies.push({ bodyTypeId: values.bodyTypeId || doc.docKey, displayName: values.displayName || "", modelAssetId: values.modelAssetId,
      namePart: String(values.namePart || values.displayName || "").trim(),
      faces: parts(values.faces, "gezichten"), hair: parts(values.hair, "kapsels"), beards: parts(values.beards, "baarden") });
  }
  // Audio ronde 1 (Kevin 20-12): geluidsprofielen (alles van een character onder 1 kap) en losse geluiden (vaardigheden).
  // Alleen asset-ids; de world-builder maakt er paden van. Wie welk profiel heeft: lichaam (op model), NPC, vijand.
  const sfx = compileSfx(active, { of, needRef, needAsset });
  // Fase 8: 💰 Geld (winkelprijzen, terugkopen, marktbelasting, craftkosten).
  const economyDoc = of("economy_settings")[0] || null;
  const tradeDoc = of("trade_settings")[0] || null;

  const npcs = of("npc").map((doc) => {
    const label = "NPC " + doc.body.displayName;
    needAsset(doc, doc.body.modelAssetId, ["model"], label);
    needRows(doc, doc.body.shopOffers, label + " (winkel)");
    needRef(doc, doc.body.shopCurrencyRef, label + " (betalen met)");
    const offers = Array.isArray(doc.body.shopOffers) ? doc.body.shopOffers : [];
    if (offers.length && !doc.body.shopCurrencyRef) fail(doc, "SHOP_CURRENCY", label + " verkoopt iets maar heeft geen valuta: sleep er een op 'Betalen met'.");
    needRef(doc, doc.body.flagRef, label + " (alleen als vlag)");
    // M4 (Kevin 16-12): uiterlijk en wat hij draagt.
    needRows(doc, doc.body.wears, label + " (draagt)");
    for (const key of ["lookFace", "lookHair", "lookBeard"]) if (doc.body[key]) needAsset(doc, doc.body[key], ["model"], label + " (uiterlijk)");
    const wear = wearFromFields(doc.body, characterBodies.find((body) => body.modelAssetId === doc.body.modelAssetId) || characterLook || null);
    return Object.assign({
      npcId: doc.body.npcId, displayName: doc.body.displayName, modelAssetId: doc.body.modelAssetId || null,
      modelScaleBp: doc.body.modelScaleBp || 10000, idleClip: doc.body.idleClip || null, greeting: doc.body.greeting || "",
      x: doc.body.x, y: Number(doc.body.y) || 0, z: doc.body.z, rotationY: Number(doc.body.rotationY) || 0,
      crafting: doc.body.crafting === true, market: doc.body.market === true, talkRange: Number(doc.body.talkRange) > 0 ? Number(doc.body.talkRange) : 2.5,
      openHours: hoursOf(doc.body.openHours), marketHours: hoursOf(doc.body.marketHours), craftHours: hoursOf(doc.body.craftHours),
      // Werkbank Fase 10: loopt hij rond of een route (de actor-runtime laat hem lopen), dan staat hij niet als blok op zijn plek.
      walks: (doc.body.walkMode === "wander" || (doc.body.walkMode === "route" && Array.isArray(doc.body.route) && doc.body.route.length > 0)) && !doc.body.flagRef,
      craftProfessionId: doc.body.crafting === true ? professionIdOf(doc, doc.body.craftProfessionRef, label + " (werkplek voor)") : null,
      shopCurrencyId: doc.body.shopCurrencyRef ? idFromRef(doc.body.shopCurrencyRef) : null,
      // Fase 9 herstel: een recept in de winkel (kopen = leren).
      shopOffers: offers.map((row) => (kindOfRef(row.ref) === "recipe" ? { recipeId: idFromRef(row.ref), price: row.price, buyBack: 0 }
        : { itemId: idFromRef(row.ref), price: row.price, buyBack: row.buyBack }))
    }, wear ? { wear } : {}, flagGateOf(doc.body));
  });

  const questDocs = of("quest");
  // Quest Builder stap 1: de quest-check (zelfde regels als in de Quest Builder) houdt een onspeelbare quest tegen.
  // Een gebied in een quest moet een Questgebied zijn (geen pad of bos).
  const refExists = (ref) => { const target = byKey.get(ref); return Boolean(target) && target.kind === kindOfRef(ref) && (target.kind !== "area" || areaSoort(target.body) === "questgebied"); };
  const refLabel = (ref) => { const target = byKey.get(ref); return target?.body?.displayName || ref; };
  for (const doc of questDocs) {
    const label = "Quest " + doc.body.displayName;
    // Stap 4: hoe start hij en kloppen de voorwaarden (de NPC alleen als de quest bij een NPC start).
    needRef(doc, doc.body.previousQuestRef, label);
    for (const found of questStartIssues(doc.body, { refExists, refLabel, selfRef: doc.docKey, maxLevel: projectValues.maxLevel })) {
      fail(doc, "QUEST_START", label + ": " + found.message, { editorTab: "start" });
    }
    needRows(doc, doc.body.rewards, label + " (beloning)");
    if (hasOwnSteps(doc.body)) {
      const titles = new Map(doc.body.steps.map((step, index) => [step.stepId, step.title || String(index + 1)]));
      for (const found of questGraphIssues(doc.body.steps, { refExists, refLabel, spawns: doc.body.spawns })) {
        fail(doc, "QUEST_CHECK", label + (found.stepId ? ", stap '" + (titles.get(found.stepId) || found.stepId) + "'" : "") + ": " + found.message,
          Object.assign({ editorTab: found.spawnId && !found.stepId ? "verschijnen" : "stappen" }, found.stepId ? { stepId: found.stepId } : {}, found.spawnId ? { spawnId: found.spawnId } : {}));
      }
      continue;
    }
    for (const field of ["targetNpcRef", "itemRef"]) needRef(doc, doc.body[field], label);
    const goal = doc.body.goal || "deliver";
    if (goal === "deliver" && !doc.body.itemRef) fail(doc, "QUEST_ITEM", label + ": kies welk item de speler moet brengen.");
    if (goal === "visit" && !doc.body.targetNpcRef) fail(doc, "QUEST_TARGET", label + ": kies in de Quest Builder (🪜 Stappen) bij 🏁 Inleveren bij naar welke NPC de speler moet gaan.");
    if (goal === "visit" && doc.body.targetNpcRef && doc.body.targetNpcRef === doc.body.giverRef) fail(doc, "QUEST_SAME_NPC", label + ": 'Ga naar iemand' moet een andere NPC zijn dan wie de quest geeft.");
    // Snelle quest die niet bij een NPC start: dan is er geen 'wie gaf hem' om in te leveren.
    if (goal === "deliver" && questStartMode(doc.body) !== "npc" && !doc.body.targetNpcRef) fail(doc, "QUEST_TARGET", label + ": kies in de Quest Builder (🪜 Stappen) bij 🏁 Inleveren bij wie de speler inlevert.");
  }
  // Een kring van "Pas na quest" maakt quests onbereikbaar.
  const previous = new Map(questDocs.map((doc) => [doc.docKey, doc.body.previousQuestRef || null]));
  for (const doc of questDocs) {
    const seen = new Set([doc.docKey]);
    for (let ref = previous.get(doc.docKey); ref; ref = previous.get(ref)) {
      if (seen.has(ref)) { fail(doc, "QUEST_CYCLE", "Quest " + doc.body.displayName + ": 'Pas na quest' maakt een kring; deze quest komt dan nooit."); break; }
      seen.add(ref);
    }
  }
  // Stap 4: start en voorwaarden met ID's. Een NPC geeft de quest alleen als hij bij een NPC start.
  const startOf = (body) => {
    const mode = questStartMode(body);
    const start = body.start || {};
    const rules = (Array.isArray(start.rules) ? start.rules : []).map((rule) => (rule.type === "level"
      ? { type: "level", min: Number.isInteger(rule.min) ? rule.min : 1 }
      : Object.assign({ type: rule.type, id: idFromRef(rule.ref) }, rule.type === "item" ? { amount: Number.isInteger(rule.amount) ? rule.amount : 1 } : {},
        rule.type === "flag" ? { on: rule.on !== false } : {})));
    return Object.assign({ startMode: mode, startItemId: mode === "item" ? idFromRef(start.itemRef) : null,
      startAreaId: mode === "area" || mode === "world" ? idFromRef(start.areaRef) : null,
      requirements: { match: start.match === "any" ? "any" : "all", rules } },
      // Stap 9: wereld-event (elke zoveel minuten, zo lang).
      mode === "world" ? { eventEvery: worldEventEvery(body), eventLasts: worldEventLasts(body) } : {});
  };
  const quests = questDocs.map((doc) => Object.assign({
    questId: doc.body.questId, displayName: doc.body.displayName, description: doc.body.description || "", imageAssetId: doc.body.imageAssetId || null,
    goal: doc.body.goal || "deliver", giverNpcId: questStartMode(doc.body) === "npc" && doc.body.giverRef ? idFromRef(doc.body.giverRef) : null,
    targetNpcId: doc.body.targetNpcRef ? idFromRef(doc.body.targetNpcRef) : null,
    itemId: doc.body.itemRef ? idFromRef(doc.body.itemRef) : null, amount: doc.body.amount || 1,
    rewards: grants(doc.body.rewards), rewardXp: Number.isInteger(doc.body.rewardXp) ? doc.body.rewardXp : 0,
    previousQuestId: doc.body.previousQuestRef ? idFromRef(doc.body.previousQuestRef) : null,
    repeatable: doc.body.repeatable === true,
    // Stap 6: hoe vaak (oud: Herhaalbaar aan = altijd).
    repeat: questRepeatOf(doc.body), repeatHour: Number.isInteger(doc.body.repeatHour) ? doc.body.repeatHour : 6,
    repeatMinutes: Number.isInteger(doc.body.repeatMinutes) ? doc.body.repeatMinutes : 60,
    partyLeave: doc.body.partyLeave === "wait" || doc.body.partyLeave === "fail" ? doc.body.partyLeave : "keep",
    // Quest Builder stap 1: de stappen (of de snelle quest omgezet naar 1 stap + einde), met ID's in plaats van verwijzingen.
    steps: questSteps(doc.body).map((step) => ({
      stepId: step.stepId, kind: step.kind, title: step.title || "", text: step.text || "", match: step.match === "any" ? "any" : "all",
      next: (Array.isArray(step.next) ? step.next : []).map((link) => link.to),
      objectives: (Array.isArray(step.objectives) ? step.objectives : []).map((objective) => ({
        objectiveId: objective.objectiveId, type: objective.type, targetId: objective.ref ? idFromRef(objective.ref) : null,
        npcId: objective.npcRef ? idFromRef(objective.npcRef) : null, amount: Number.isInteger(objective.amount) ? objective.amount : 1,
        role: objective.role || "required", share: objective.share === "team" ? "team" : "personal",
        credit: objective.credit === "fighters" || objective.credit === "nearby" ? objective.credit : "group",
        ...(objective.areaRef ? { areaId: idFromRef(objective.areaRef) } : {}),
        // Kevin 5-11: ⭐ op de kaart waar de vijand (of grondstof) nu is.
        ...(objective.mark === "star" ? { mark: "star" } : {}),
        // Stap 5: Versla telt alleen de vijanden van deze verschijning.
        ...(objective.type === "defeat" && objective.spawnId ? { spawnId: objective.spawnId } : {}),
        // Stap 7: de vraag, de antwoorden (elk naar een eigen stap) en wie er kiest.
        ...(objective.type === "choose" ? { question: objective.text || "", decide: ["leader", "vote"].includes(objective.decide) ? objective.decide : "self",
          options: (Array.isArray(objective.options) ? objective.options : []).map((option) => ({ optionId: option.optionId, label: option.label || "", to: option.to || null })) } : {}),
        // Stap 8: begeleiden (hoe hij meegaat, levens, wat hij zegt, als hij doodgaat). Naar = areaId hierboven.
        ...(objective.type === "escort" ? { walk: objective.walk === "lead" ? "lead" : "follow", health: Number.isInteger(objective.health) ? objective.health : 100,
          say: objective.text || "", death: ["fail", "step"].includes(objective.death) ? objective.death : "restart", deathTo: objective.death === "step" ? objective.deathTo || null : null,
          fight: objective.fight === true, power: Number.isInteger(objective.power) ? objective.power : 5 } : {})
      })),
      // Stap 3: het gebied van deze stap op de kaart (zoekgebied, punt of verborgen).
      ...(step.mapRef ? { mapAreaId: idFromRef(step.mapRef), mapShow: ["point", "hidden"].includes(step.mapShow) ? step.mapShow : "area" } : {}),
      // Stap 5: Als → Dan (alleen als er regels zijn).
      ...(Array.isArray(step.rules) && step.rules.length ? { rules: step.rules.map((rule) => ({
        ruleId: rule.ruleId, when: rule.when, objectiveId: rule.objectiveId || null, amount: Number.isInteger(rule.amount) ? rule.amount : 1,
        then: rule.then, spawnId: rule.spawnId || null, text: rule.text || "",
        ...(rule.then === "flag" ? { flagId: rule.flagRef ? idFromRef(rule.flagRef) : null, on: rule.on !== false } : {})
      })) } : {}),
      // Stap 9: de wereld verandert bij dit einde (vlaggen aan of uit).
      ...(step.kind === "end" && Array.isArray(step.flags) && step.flags.some((flag) => flag?.ref) ? {
        flags: step.flags.filter((flag) => flag?.ref).map((flag) => ({ flagId: idFromRef(flag.ref), on: flag.on !== false }))
      } : {}),
      // Stap 6: de klok (alleen als er een tijd staat).
      ...(step.kind === "step" && step.timer && Number.isInteger(step.timer.seconds) ? { timer: {
        seconds: step.timer.seconds, start: step.timer.start === "rule" ? "rule" : "step", share: step.timer.share === "group" ? "group" : "personal",
        late: ["restart", "step"].includes(step.timer.late) ? step.timer.late : "fail", lateTo: step.timer.late === "step" ? step.timer.lateTo || null : null,
        logout: step.timer.logout === "pause" ? "pause" : "run"
      } } : {}),
      // Stap 7: een einde met een eigen beloning (bovenop de gewone), eventueel kiest de speler er 1.
      ...(step.kind === "end" && ((Array.isArray(step.rewards) && step.rewards.length) || Number.isInteger(step.xp)) ? {
        rewards: grants((step.rewards || []).filter((row) => row && row.ref).map((row) => ({ ref: row.ref, amount: Number.isInteger(row.amount) ? row.amount : 1 }))), xp: Number.isInteger(step.xp) ? step.xp : 0, pick: step.pick === true
      } : {})
    })),
    // Stap 5: wat de quest laat verschijnen.
    ...(Array.isArray(doc.body.spawns) && doc.body.spawns.length ? { spawns: doc.body.spawns.map((spawn) => ({
      spawnId: spawn.spawnId, name: spawn.name || "", actorId: spawn.actorRef ? idFromRef(spawn.actorRef) : null, count: Number.isInteger(spawn.count) ? spawn.count : 1,
      areaId: spawn.areaRef ? idFromRef(spawn.areaRef) : null, audience: spawn.audience || "group", despawn: spawn.despawn || "quest"
    })) } : {})
  }, startOf(doc.body)));
  // Stap 3: Questgebieden (Area tool) in meters, voor de quest-motor (ga naar, verlaat, alleen hier tellen, zoekgebied).
  const questAreas = active.filter((doc) => doc.kind === "area" && areaSoort(doc.body) === "questgebied")
    .sort((a, b) => a.docKey.localeCompare(b.docKey))
    .map((doc) => ({ areaId: doc.body.areaId, displayName: doc.body.displayName, points: areaPointsMeters(doc.body) }));

  const recipes = of("recipe").map((doc) => {
    const label = "Recept " + doc.body.displayName;
    needRows(doc, doc.body.ingredients, label);
    needRef(doc, doc.body.outputItemRef, label);
    const professionId = professionIdOf(doc, doc.body.professionRef, label + " (beroep)");
    const learn = ["start", "buy", "quest", "level"].includes(doc.body.learn) ? doc.body.learn : "start";
    return {
      recipeId: doc.body.recipeId, displayName: doc.body.displayName,
      ingredients: grants(doc.body.ingredients), outputItemId: idFromRef(doc.body.outputItemRef),
      outputAmount: doc.body.outputAmount || 1, craftSeconds: doc.body.craftSeconds || 0,
      // Fase 9: beroep, niveau, beroeps-XP en hoe je het leert.
      professionId, professionLevel: professionId && Number.isInteger(doc.body.professionLevel) ? doc.body.professionLevel : 1,
      professionXp: professionId ? (Number.isInteger(doc.body.professionXp) ? doc.body.professionXp : 10) : 0,
      learn, learnPrice: Number.isInteger(doc.body.learnPrice) ? doc.body.learnPrice : 50
    };
  });
  const flyOf = (body) => {
    const clamp = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : fallback));
    const fly = { count: Math.round(clamp(body.flyCount, 3, 1, 12)), radius: clamp(body.flyRadius, 20, 3, 150), height: clamp(body.flyHeight, 25, 2, 200), speed: clamp(body.flySpeed, 6, 1, 60) };
    // Werkbank Fase 10 (Kevin 16-11): een getekende vliegroute (minstens 2 punten, anders rondjes) en een geluid.
    const route = body.flyMode === "route" ? routePointsOf(body.flyRoute) : [];
    if (route.length >= 2) Object.assign(fly, { route, loop: body.flyEnd !== "back" });
    if (body.flySound) fly.soundAssetId = body.flySound;
    if (body.flySound && Number(body.flySoundRange) > 0) fly.soundRange = Number(body.flySoundRange);
    return fly;
  };
  // Werkbank Fase 10 (10b): het verhaal op een model, alleen als die kaart bestaat (een vliegend model lees je niet).
  const loreOf = (doc) => {
    if (!doc.body.loreRef || doc.body.fly === true) return null;
    return byKey.get(doc.body.loreRef)?.kind === "lore_entry" ? idFromRef(doc.body.loreRef) : null;
  };
  for (const doc of of("placed_model")) if (doc.body.loreRef) needRef(doc, doc.body.loreRef, "Model " + doc.body.displayName + " (verhaal om te lezen)");
  const placedModels = of("placed_model").map((doc) => {
    needAsset(doc, doc.body.modelAssetId, ["model"], "Model " + doc.body.displayName);
    if (doc.body.fly === true && doc.body.flySound) needAsset(doc, doc.body.flySound, ["audio"], "Model " + doc.body.displayName + " (geluid bij vliegen)");
    // Kevin 16-11: een geluid per routepunt (bijv. de draak landt).
    if (doc.body.fly === true && doc.body.flyMode === "route") for (const point of routePointsOf(doc.body.flyRoute)) if (point.sound) needAsset(doc, point.sound, ["audio"], "Model " + doc.body.displayName + " (geluid op de route)");
    return {
      placedModelId: doc.body.placedModelId, displayName: doc.body.displayName, modelAssetId: doc.body.modelAssetId,
      scale: Number(doc.body.scale) || 1, rotationY: Number(doc.body.rotationY) || 0, solid: doc.body.solid === true,
      rotationX: Number(doc.body.rotationX) || 0, rotationZ: Number(doc.body.rotationZ) || 0,
      collisionRadius: Number(doc.body.collisionRadius) || 1, idleClip: doc.body.idleClip || null,
      // Fase 9: een model als werkplek (aambeeld, oven).
      crafting: doc.body.crafting === true, craftHours: hoursOf(doc.body.craftHours),
      craftProfessionId: doc.body.crafting === true ? professionIdOf(doc, doc.body.craftProfessionRef, "Model " + doc.body.displayName + " (werkplek voor)") : null,
      x: doc.body.x, y: Number(doc.body.y) || 0, z: doc.body.z, ...flagGateOf(doc.body),
      // Werkbank Fase 10: vliegt rondjes (vogels, draak). Alleen om naar te kijken.
      ...(doc.body.fly === true ? { fly: flyOf(doc.body) } : {}),
      // Werkbank Fase 10 (10b): een verhaal om te lezen (een vliegend model lees je niet).
      ...(loreOf(doc) ? { loreId: loreOf(doc) } : {}),
      // L1 (26-11): 💡 Licht (gloed + lichtplek); een vliegend model geeft geen licht.
      ...(doc.body.fly !== true && lightOf(doc.body) ? { light: lightOf(doc.body) } : {}),
      // U2b-2: de dummy van het kiesscherm (camera-afstand en kijkhoogte).
      ...(doc.body.characterStage === true ? { characterStage: {
        camDistance: Math.min(15, Math.max(1, Number(doc.body.stageCamDistance) || 3.5)),
        camHeight: Math.min(3, Math.max(0, Number.isFinite(Number(doc.body.stageCamHeight)) ? Number(doc.body.stageCamHeight) : 1)) } } : {})
    };
  });
  // Werkbank Fase 10 (10b): verhalen (📚 kennisboek). De tekst gaat naar de game; de server kent ze om het lezen te bewaren.
  const lore = of("lore_entry").map((doc) => ({ loreId: doc.body.loreId, title: doc.body.displayName, text: String(doc.body.text || ""),
    category: String(doc.body.category || "").trim() || "Verhalen" }));
  // Portals (8-11): plekken om naartoe te reizen (zelfde wereld) en om na doodgaan terug te komen.
  const portals = of("portal").map((doc) => {
    const label = "Portal " + doc.body.displayName;
    needAsset(doc, doc.body.modelAssetId, ["model"], label);
    needRef(doc, doc.body.flagRef, label + " (alleen als vlag)");
    const meters = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : fallback));
    return Object.assign({
      portalId: doc.body.portalId, displayName: doc.body.displayName, modelAssetId: doc.body.modelAssetId || null,
      scale: Number(doc.body.scale) || 1, rotationY: Number(doc.body.rotationY) || 0,
      unlockMeters: meters(doc.body.unlockMeters, 4, 1, 50), interactMeters: meters(doc.body.interactMeters, 10, 1, 100),
      arriveMeters: meters(doc.body.arriveMeters, 2.5, 0, 30),
      startUnlocked: doc.body.startUnlocked === true, respawnHere: doc.body.respawnHere !== false,
      x: doc.body.x, y: Number(doc.body.y) || 0, z: doc.body.z
    }, flagGateOf(doc.body));
  });
  // Doorgangen (22-11): precies twee kanten (A en B). De server zet je van de ene kant naar de andere.
  const doorways = of("doorway").map((doc) => {
    const label = "Doorgang " + doc.body.displayName;
    needAsset(doc, doc.body.modelAssetId, ["model"], label + " (kant A)");
    needAsset(doc, doc.body.bModelAssetId, ["model"], label + " (kant B)");
    needRef(doc, doc.body.flagRef, label + " (alleen als vlag)");
    needRef(doc, doc.body.keyItemRef, label + " (sleutel)");
    const clampNum = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : fallback));
    const b = doorwaySideB(doc.body);
    return Object.assign({
      doorwayId: doc.body.doorwayId, displayName: doc.body.displayName,
      useMode: doc.body.useMode === "walk" ? "walk" : "click", useMeters: clampNum(doc.body.useMeters, 2, 1, 20),
      arriveMeters: clampNum(doc.body.arriveMeters, 2.5, 0, 30), oneWay: doc.body.oneWay === true,
      keyItemId: doc.body.keyItemRef ? idFromRef(doc.body.keyItemRef) : null,
      minLevel: Math.round(clampNum(doc.body.minLevel, 1, 1, 1000)), combatBlockSeconds: Math.round(clampNum(doc.body.combatBlockSeconds, 5, 0, 120)),
      a: { x: Number(doc.body.x) || 0, y: Number(doc.body.y) || 0, z: Number(doc.body.z) || 0, rotationY: Number(doc.body.rotationY) || 0,
        modelAssetId: doc.body.modelAssetId || null, scale: Number(doc.body.scale) || 1, name: String(doc.body.sideName || "").trim().slice(0, 80) || null },
      b: { x: b.x, y: b.y, z: b.z, rotationY: Number(doc.body.bRotationY) || 0, modelAssetId: doc.body.bModelAssetId || null, scale: Number(doc.body.bScale) || 1,
        name: String(doc.body.bSideName || "").trim().slice(0, 80) || null }
    }, flagGateOf(doc.body));
  });
  const portalDoc = of("portal_settings")[0] || null;
  const portalValues = portalSettingsValues(portalDoc?.body || null);
  if (portalDoc) needRef(portalDoc, portalValues.costCurrencyRef, "Portals (betalen met)");
  if (portalDoc && !portalValues.costCurrencyRef && (portalValues.costFlat > 0 || portalValues.costPer100m > 0)) {
    fail(portalDoc, "PORTAL_COST_CURRENCY", "Portals kosten iets, maar er is geen valuta: sleep er een op 'Betalen met' (of zet de kosten op 0).");
  }
  const portalRules = { travelFrom: portalValues.travelFrom, costCurrencyId: portalValues.costCurrencyRef ? idFromRef(portalValues.costCurrencyRef) : null,
    costFlat: portalValues.costFlat, costPer100m: portalValues.costPer100m, freeAtPortal: portalValues.freeAtPortal,
    cooldownSeconds: portalValues.cooldownSeconds, combatBlockSeconds: portalValues.combatBlockSeconds, respawnAtPortal: portalValues.respawnAtPortal };

  // Stap 9: vlaggen (wereldstatus). Een vlag die iets laat verschijnen of verdwijnen, maar die geen quest zet, doet nooit iets.
  const flags = of("world_flag").map((doc) => ({ flagId: doc.body.flagId, displayName: doc.body.displayName, scope: ["player", "server"].includes(doc.body.scope) ? doc.body.scope : "group" }));
  const setFlags = new Set();
  for (const doc of questDocs) {
    for (const step of questSteps(doc.body)) {
      for (const rule of Array.isArray(step.rules) ? step.rules : []) if (rule?.then === "flag" && rule.flagRef) setFlags.add(rule.flagRef);
      for (const flag of Array.isArray(step.flags) ? step.flags : []) if (flag?.ref) setFlags.add(flag.ref);
    }
  }
  const usesFlag = (doc, ref, what) => {
    if (ref && byKey.get(ref)?.kind === "world_flag" && !setFlags.has(ref)) fail(doc, "FLAG_NEVER_SET", "🚩 " + (byKey.get(ref).body.displayName || ref) + ": geen quest zet deze vlag aan of uit, dus " + what + " verandert nooit. Zet hem in een quest (⚡ regel of bij een einde).");
  };
  for (const doc of of("npc").concat(of("placed_model"))) usesFlag(doc, doc.body.flagRef, (doc.kind === "npc" ? "NPC " : "model ") + doc.body.displayName);
  for (const doc of of("portal")) usesFlag(doc, doc.body.flagRef, "portal " + doc.body.displayName);
  for (const doc of of("doorway")) usesFlag(doc, doc.body.flagRef, "doorgang " + doc.body.displayName);
  // Kevin 8-11: een loopvlak (brug) met "Alleen als vlag".
  for (const doc of active.filter((entry) => entry.kind === "area" && entry.body?.soort === "loopvlak" && entry.body?.flagRef)) {
    needRef(doc, doc.body.flagRef, "Loopvlak " + doc.body.displayName + " (alleen als vlag)");
    usesFlag(doc, doc.body.flagRef, "loopvlak " + doc.body.displayName);
  }
  for (const doc of questDocs) for (const rule of Array.isArray(doc.body.start?.rules) ? doc.body.start.rules : []) if (rule?.type === "flag") usesFlag(doc, rule.ref, "de voorwaarde van quest " + doc.body.displayName);
  for (const doc of of("placed_model")) needRef(doc, doc.body.flagRef, "Model " + doc.body.displayName + " (alleen als vlag)");

  return {
    server: Object.assign({ schema: GAME_SECTION_VERSION, currencies, player, hud, minimap, combat, network, waterWalk, party, chat, npcs, quests, recipes, placedModels },
      professions.length ? { professions } : {},
      questAreas.length ? { questAreas } : {}, flags.length ? { flags } : {}, portals.length || portalDoc ? { portals, portalRules } : {}, doorways.length ? { doorways } : {},
      lore.length ? { lore } : {},
      balanceDoc ? { balance: balanceValues(balanceDoc.body) } : {},
      respawnDoc ? { respawn: settingsValues("respawn_settings", respawnDoc.body) } : {},
      equipmentDoc ? { equipment: settingsValues("equipment_settings", equipmentDoc.body) } : {},
      economyDoc ? { economy: economyValues(economyDoc.body) } : {},
      tradeDoc ? { trade: tradeValues(tradeDoc.body) } : {},
      characterLook ? { characterLook } : {},
      characterBodies.length ? { characterBodies } : {},
      sfx ? { sfx } : {}),
    errors
  };
}

// Audio ronde 1: { profiles, sounds, bodies: { model: profiel }, npcs, actors, abilities: { id: { start, release, hit } } }.
// Leeg (geen profielen en geen geluiden) = null.
function compileSfx(active, { of, needRef, needAsset }) {
  const pct = (value, def) => (Number.isFinite(Number(value)) ? Number(value) : def);
  const files = (doc, list, label) => (Array.isArray(list) ? list : []).filter((assetId) => {
    needAsset(doc, assetId, ["audio"], label);
    return typeof assetId === "string" && assetId;
  });
  // Audio A2 (Kevin 22-12): 👣 Ondergronden. Een weggehaalde ondergrond telt gewoon niet meer mee (geen bouwfout).
  const surfaceKeys = new Set(active.filter((item) => item.kind === "step_surface").map((item) => item.docKey));
  const surfaceOf = (ref) => (typeof ref === "string" && surfaceKeys.has(ref) ? ref : null);
  const profiles = {};
  for (const doc of of("sound_profile").slice().sort((a, b) => a.docKey.localeCompare(b.docKey))) {
    const label = "Geluidsprofiel " + (doc.body.displayName || doc.docKey);
    const rows = {};
    for (const [field, stateName] of Object.entries(SOUND_PROFILE_ROWS)) {
      const list = files(doc, doc.body[field], label);
      if (list.length) rows[stateName] = list;
    }
    const profile = { name: doc.body.displayName || "", volumePct: pct(doc.body.volumePct, 100), rangeMeters: pct(doc.body.rangeMeters, 20),
      variationPct: pct(doc.body.variationPct, 8), rows };
    // Stappen per ondergrond (alleen rijen met bestanden van een ondergrond die er nog is).
    const surfaces = {};
    for (const [ref, list] of Object.entries(doc.body.surfaceSteps && typeof doc.body.surfaceSteps === "object" ? doc.body.surfaceSteps : {})) {
      const found = surfaceOf(ref) ? files(doc, list, label + " (stappen per ondergrond)") : [];
      if (found.length) surfaces[ref] = found;
    }
    if (Object.keys(surfaces).length) profile.surfaces = surfaces;
    profiles[doc.docKey] = profile;
  }
  const sounds = {};
  for (const doc of of("sound").slice().sort((a, b) => a.docKey.localeCompare(b.docKey))) {
    sounds[doc.docKey] = { name: doc.body.displayName || "", files: files(doc, doc.body.files, "Geluid " + (doc.body.displayName || doc.docKey)),
      volumePct: pct(doc.body.volumePct, 100), rangeMeters: pct(doc.body.rangeMeters, 30), variationPct: pct(doc.body.variationPct, 8) };
  }
  const profileOf = (doc, label) => {
    const ref = doc.body?.soundProfileRef || null;
    needRef(doc, ref, label + " (geluidsprofiel)");
    return ref && profiles[ref] ? ref : null;
  };
  const bodies = {};
  for (const doc of active.filter((item) => item.kind === "body_type")) {
    const profile = profileOf(doc, "Lichaam " + (doc.body.displayName || doc.docKey));
    if (profile && doc.body.modelAssetId && !bodies[doc.body.modelAssetId]) bodies[doc.body.modelAssetId] = profile;
  }
  const npcs = {};
  for (const doc of active.filter((item) => item.kind === "npc")) {
    const profile = profileOf(doc, "NPC " + (doc.body.displayName || doc.docKey));
    if (profile && doc.body.npcId) npcs[doc.body.npcId] = profile;
  }
  const actors = {};
  for (const doc of active.filter((item) => item.kind === "actor_archetype")) {
    const profile = profileOf(doc, "Vijand " + (doc.body.displayName || doc.docKey));
    if (profile && doc.body.actorId) actors[doc.body.actorId] = profile;
  }
  const abilities = {};
  for (const doc of active.filter((item) => item.kind === "ability")) {
    const label = "Vaardigheid " + (doc.body.displayName || doc.docKey);
    const entry = {};
    for (const [field, moment] of [["soundStartRef", "start"], ["soundReleaseRef", "release"], ["soundHitRef", "hit"]]) {
      const ref = doc.body[field] || null;
      needRef(doc, ref, label + " (geluid)");
      if (ref && sounds[ref]) entry[moment] = ref;
    }
    // Kevin 21-12: 🎬 Tijdlijn: wanneer elk geluid begint (ms vanaf het begin van de animatie); leeg = vanzelf.
    const at = {};
    for (const [field, moment] of [["soundStartAtMs", "start"], ["soundReleaseAtMs", "release"], ["soundHitAtMs", "hit"]]) {
      if (entry[moment] && Number.isFinite(Number(doc.body[field]))) at[moment] = Math.max(0, Math.min(3000, Math.round(Number(doc.body[field]))));
    }
    if (Object.keys(at).length) entry.at = at;
    if (Object.keys(entry).length && doc.body.abilityId) abilities[doc.body.abilityId] = entry;
  }
  // Wat ligt waar: verf (textuur-kaart), de grond zonder verf, water. Een loopvlak draagt zijn ondergrond zelf (stepSurface).
  const ground = { textures: {}, base: null, waters: {} };
  for (const doc of active.filter((item) => item.kind === "terrain_texture")) {
    const ref = surfaceOf(doc.body.stepSurfaceRef);
    if (ref) ground.textures[doc.docKey] = ref;
  }
  ground.base = surfaceOf(active.find((item) => item.kind === "world_settings")?.body?.groundStepSurfaceRef);
  for (const doc of active.filter((item) => item.kind === "terrain_water")) {
    const ref = surfaceOf(doc.body.stepSurfaceRef);
    if (ref && doc.body.waterId) ground.waters[doc.body.waterId] = ref;
  }
  // Audio A4: knopgeluiden (klik, venster open/dicht, kan niet).
  const uiDoc = of("ui_sounds")[0] || null;
  const uiRows = {};
  for (const [field, moment] of Object.entries(UI_SOUND_ROWS)) {
    const list = uiDoc ? files(uiDoc, uiDoc.body[field], "Knopgeluiden") : [];
    if (list.length) uiRows[moment] = list;
  }
  // Kevin 22-12: items met een eigen geluid bij oppakken: { itemId: geluid }.
  const items = {};
  for (const doc of active.filter((item) => item.kind === "item_definition" && item.body?.pickupSoundRef)) {
    const ref = doc.body.pickupSoundRef;
    needRef(doc, ref, "Item " + (doc.body.displayName || doc.docKey) + " (geluid bij oppakken)");
    if (sounds[ref] && doc.body.itemId) items[doc.body.itemId] = ref;
  }
  if (!Object.keys(profiles).length && !Object.keys(sounds).length && !Object.keys(uiRows).length) return null;
  const out = { profiles, sounds, bodies, npcs, actors, abilities };
  if (Object.keys(items).length) out.items = items;
  if (Object.keys(uiRows).length) out.ui = { volumePct: pct(uiDoc.body.volumePct, 100), variationPct: pct(uiDoc.body.variationPct, 4), rows: uiRows };
  if (Object.keys(ground.textures).length || ground.base || Object.keys(ground.waters).length) out.ground = ground;
  return out;
}
