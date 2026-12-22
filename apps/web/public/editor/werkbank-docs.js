// Werkbank Fase 1 (bouwrecept §0b): de Werkbank en Instellingen tekenen zichzelf uit het schema (kinds.js).
// Geen scherm per functie: elk veld wordt vanzelf een slider, aan/uit, keuzeknoppen, sleep-vak of tekstvak,
// met icoon en Ⓘ-hulp. Alles schrijft naar documenten (/api/authoring/command), nooit naar de node-graph.
import { api, command, el, friendlyError, slug } from "./canonical-api.js";
import { createAssetPicker, createMiniPicker } from "./mini-asset-picker.js?v=20261106-thumbs150";
import { convertShape } from "./werkbank-world.js?v=20261122-doorgang1";
import { renderUsers } from "./werkbank-users.js?v=20261115-fase10";
import { computeDamage, rollLoot } from "../shared/combat-math.js";
import { cleanXpCurve, xpCostAt, xpTotals } from "../shared/level-math.js";
import { areaCenterMm, areaCirclePointsMm, areaRectPointsMm, areaSoort, convertAreaSoort } from "../shared/area-soorten.js?v=20261123-muur14";
import { QUEST_START_MODES, hasOwnSteps, objectiveText, questGraphIssues, questStartIssues, questStartMode, requirementText, stepsFromSimple } from "../shared/quest-graph.js?v=20261110-fase5";
import { openQuestBuilder } from "./quest-builder.js?v=20261110-fase5";
import { ATTACH_POINTS, WEAR_POINT, attachPointDef, attachPointForItem, normalizeBodyHides, tintOfItem } from "../shared/equipment-attach.js?v=20261215-m2";
import { assetNameIndex, assetSets, bodyModelsFor, bodyNamePart, setOfItem, setVersions, splitBodyName } from "../shared/character-look.js?v=20261216-m7";
import { tintImage, tintedIconUrl } from "../shared/tint-icon.js?v=20261202-kleur";

const DOC_MIME = "application/x-gk-doc";
// Kevin 21-12: meerdere assets tegelijk uit de Bibliotheek (zie editor.js pickedAssetIds).
const ASSETS_MIME = "text/gk-assets";
// M4 (Kevin 16-12): een hele set-map (Items of Assets) slepen = de items van de set (JSON-lijst met docKeys).
export const SET_MIME = "application/x-gk-set";

// Fase 8: waarom er geld bij kwam of wegging, in gewone woorden (grootboek-redenen).
const REASON_TEXT = {
  actor_defeated: "Vijand verslagen", resource_gathered: "Verzameld", pickup_claimed: "Opgepakt", quest_reward: "Questbeloning",
  vendor_buy: "Gekocht in een winkel", vendor_sell: "Verkocht aan een winkel", vendor_buy_back: "Teruggekocht",
  market_sale: "Verkocht op de markt", market_purchase: "Gekocht op de markt", market_tax: "Marktbelasting",
  market_listing_fee: "Kosten om op de markt te zetten", crafting_cost: "Craftkosten", crafting_input: "Grondstoffen (craften)",
  crafting_output: "Gemaakt met craften", portal_travel: "Reiskosten", trade: "Geruild met een speler", mail_claim: "Uit de post",
  market_buy: "Gekocht op de markt", mail_send: "Met de post verstuurd", recipe_learn: "Recept geleerd",
  starting_character: "Startgeld", hud_debug_add: "Maker: geld erbij", maker_xp: "Maker"
};

// Wat de Bibliotheek als filtertabs toont (volgorde = schema-volgorde van soorten met plek "werkbank").
// Plek-soorten (pickup, region, ...) zet je in de 3D-view (stuk 2), die staan niet als kaart in de Bibliotheek.
// Een placed_model is een losse wereldinstantie, geen herbruikbare Bibliotheek-kaart.
// De bron blijft de asset (of bij een pickup: het item); zo groeit de Werkbank niet
// uit tot een lijst met iedere boom/stoel/steen die ooit in de wereld is neergezet.
const LIBRARY_KINDS = ["item_definition", "currency", "ability", "loot_table", "resource_definition", "actor_archetype", "npc", "portal", "doorway", "quest", "lore_entry", "recipe", "profession", "world_flag"];
// Kaarten met een plek in de wereld: klik in de 3D-view, G = verplaatsen (R = draaien, T = groter/kleiner waar het kan).
// Een pickup draait per plek; zijn grootte komt van het item (Grootte op de grond).
// tilt = kantelen (R en dan X of Y); NPC's en portals blijven rechtop staan.
export const PLACED_KINDS = Object.freeze({
  pickup: { move: true, rotate: true, tilt: true },
  npc: { move: true, rotate: true },
  // Portals (8-11): sleep de kaart op de wereld; G, R en T zoals bij een model.
  portal: { move: true, rotate: true, scale: true },
  // Doorgangen (22-11): elke kant apart (klik kant A of kant B in de 3D-view).
  doorway: { move: true, rotate: true, scale: true },
  placed_model: { move: true, rotate: true, scale: true, tilt: true },
  actor_spawn: { move: true, rotate: true },
  resource_spawn: { move: true, rotate: true, tilt: true }
});

function emptyValue(value) {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function cleanBody(body) {
  const out = {};
  for (const [key, value] of Object.entries(body || {})) if (!emptyValue(value)) out[key] = value;
  return out;
}

function shownNumber(value, field) {
  const scale = field.ui?.scale || 1;
  const shown = Number(value) / scale;
  return Math.round(shown * 1000) / 1000;
}

function storedNumber(shown, field) {
  const scale = field.ui?.scale || 1;
  const raw = Number(shown) * scale;
  return field.type === "integer" ? Math.round(raw) : Math.round(raw * 1000) / 1000;
}

function fieldUnit(field) {
  return field.ui?.unit ? " " + field.ui.unit : "";
}

function helpText(field) {
  const help = field.help || {};
  return [help.waarvoor, help.goed ? "Goed: " + help.goed : "", help.probleem ? "Probleem → " + help.probleem : ""].filter(Boolean).join("\n");
}

export function createDocBench(options = {}) {
  const getAssets = options.getAssets || (() => []);
  // Kevin 16-12: een eigen plaatje voor een kaart (NPC of vijand met zijn uiterlijk en kleding); null = de thumbnail van het model.
  const docImage = typeof options.docImage === "function" ? options.docImage : () => null;
  const onUndoable = options.onUndoable || (() => {});
  const setStatus = options.setStatus || (() => {});
  const onChanged = options.onChanged || (() => {});
  // Mag de inhoud vlak voor opslaan aanvullen (bijv. Hoogte bij "Op hoogste grond eronder").
  const beforeSave = options.beforeSave || null;
  // Mag onder een instellingenkaart iets extra's tekenen (bijv. "🎮 Game ernaast" bij Verbinding).
  const settingsCardExtra = options.settingsCardExtra || null;
  // Fase 7: op een melding of een plek klikken opent die kaart (editor.js: Werkbank + camera naar de plek).
  const openDoc = options.openDoc || null;
  const pendingSaves = new Set();

  const bench = {
    workspace: null,
    loading: null,
    selectedDocKey: null,
    newKind: null,
    settingsView: "project_settings",
    async load() {
      if (bench.loading) return bench.loading;
      bench.loading = api("/api/authoring/workspace?archived=1").then((workspace) => {
        bench.workspace = workspace;
        return workspace;
      }).finally(() => { bench.loading = null; });
      return bench.loading;
    },
    kinds() { return bench.workspace?.kinds || {}; },
    spec(kind) { return bench.kinds()[kind] || null; },
    docs(kind, includeArchived = false) {
      return (bench.workspace?.documents || []).filter((doc) => doc.kind === kind && (includeArchived || !doc.archived));
    },
    doc(docKey) { return (bench.workspace?.documents || []).find((doc) => doc.docKey === docKey) || null; },
    libraryKinds() { return LIBRARY_KINDS.filter((kind) => bench.spec(kind)); },
    settingsKinds() { return Object.keys(bench.kinds()).filter((kind) => bench.spec(kind).place === "instellingen"); },
    // §5.2/§10.7: hoeveel documenten zijn gewijzigd sinds de actieve build (de teller op SAVE TO GAME).
    pendingCount() {
      const ws = bench.workspace;
      if (!ws) return 0;
      // Een build is inhoud-gebaseerd: dezelfde inhoud geeft dezelfde build-ID. Daarom telt de laatste
      // publicatie (ook als die dezelfde build opnieuw actief zette), anders de aanmaaktijd van de actieve build.
      const active = (ws.builds || []).find((build) => build.buildId === ws.release?.activeBuildId);
      const last = (ws.audit || [])[0];
      const since = last && last.action === "publish" ? Date.parse(last.created_at) : (active ? Date.parse(active.createdAt) : 0);
      return (ws.documents || []).filter((doc) => Date.parse(doc.updatedAt) > since).length;
    },
    async flushPendingSaves() {
      while (pendingSaves.size) await Promise.all([...pendingSaves]);
    },
    async publish() {
      await bench.flushPendingSaves();
      // Altijd vers laden: een andere tab of eerdere publicatie kan de releaserevisie al verhoogd hebben.
      await bench.load();
      // Een expliciete SAVE TO GAME altijd uitvoeren; de teller is alleen een indicatie.
      let result;
      try {
        result = await api("/api/authoring/publish", { method: "POST", body: {}, revision: bench.workspace.release.revision });
      } catch (error) {
        if (error.code !== "STALE_RELEASE") throw error;
        await bench.load();
        result = await api("/api/authoring/publish", { method: "POST", body: {}, revision: bench.workspace.release.revision });
      }
      await bench.load();
      return result;
    }
  };

  // Alleen tijdelijke UI-invoer. Bestaande kaarten worden al meteen via de API
  // opgeslagen; een nog niet aangemaakte kaart moet wel mee kunnen naar een ander
  // apparaat van dezelfde gebruiker.
  bench.resumeState = function resumeState() {
    return clone({
      selectedDocKey: bench.selectedDocKey || null,
      newKind: bench.newKind || null,
      settingsView: bench.settingsView || "project_settings",
      draft: bench.draft || null,
      childDocKey: bench.childDocKey || null,
      groupOpen: bench.groupOpen || null,
      moreOpen: bench.moreOpen === true,
      questOpenSteps: bench.questOpenSteps || null
    });
  };

  bench.restoreResumeState = function restoreResumeState(value) {
    if (!value || typeof value !== "object") return;
    bench.selectedDocKey = typeof value.selectedDocKey === "string" ? value.selectedDocKey : null;
    bench.newKind = typeof value.newKind === "string" ? value.newKind : null;
    bench.settingsView = typeof value.settingsView === "string" ? value.settingsView : "project_settings";
    bench.draft = value.draft && typeof value.draft === "object" ? clone(value.draft) : null;
    bench.childDocKey = value.childDocKey && typeof value.childDocKey === "object" ? clone(value.childDocKey) : {};
    bench.groupOpen = value.groupOpen && typeof value.groupOpen === "object" ? clone(value.groupOpen) : {};
    bench.moreOpen = value.moreOpen === true;
    // Quest Builder: welke stappen per quest open stonden.
    bench.questOpenSteps = value.questOpenSteps && typeof value.questOpenSteps === "object" ? clone(value.questOpenSteps) : {};
  };

  function assetById(id) {
    return getAssets().find((asset) => asset.id === id) || null;
  }

  function docName(doc) {
    if (!doc) return "?";
    return doc.body?.displayName || doc.body?.gameName || doc.docKey.replace(/^[a-z_]+:/, "");
  }

  function docThumbAsset(doc) {
    const body = doc?.body || {};
    return assetById(body.worldModelAssetId || body.modelAssetId || body.iconAssetId || body.effectIconAssetId || "");
  }

  // Kevin 2-12: een item met 🎨 Kleuren toont zijn model-plaatje in die kleur (het asset en zijn thumbnail blijven gelijk).
  // Alleen het plaatje van het Model; een eigen icoon blijft zoals het is.
  function docThumbTint(doc, asset) {
    const body = doc?.body || {};
    if (!asset || !body.worldModelAssetId || asset.id !== body.worldModelAssetId || !body.bodyTintOn) return null;
    return tintOfItem(Object.assign({}, body, { bodyTint: body.bodyTint || "#c8d2dc" }));
  }
  function docThumbPath(doc) {
    const own = doc ? docImage(doc) : null;
    if (own) return own;
    const asset = docThumbAsset(doc);
    return tintedIconUrl(asset?.thumbnailPath || "", docThumbTint(doc, asset));
  }

  function thumb(doc, kindIcon) {
    const box = el("div", { class: "wbdThumb" });
    const own = doc ? docImage(doc) : null;
    if (own) { box.append(el("img", { src: own, alt: "", loading: "lazy", draggable: "false" })); return box; }
    const asset = docThumbAsset(doc);
    if (asset?.thumbnailPath) box.append(tintImage(el("img", { src: asset.thumbnailPath, alt: "", loading: "lazy", draggable: "false" }), asset.thumbnailPath, docThumbTint(doc, asset)));
    else box.append(el("span", { class: "wbdThumbIcon", text: kindIcon || "📄" }));
    return box;
  }

  // ---------- opslaan met Ctrl+Z ----------

  function saveDoc(kind, doc, body, label) {
    if (beforeSave) body = beforeSave(kind, doc, body) || body;
    const saving = persistDoc(kind, doc, body, label);
    pendingSaves.add(saving);
    const done = () => pendingSaves.delete(saving);
    saving.then(done, done);
    return saving;
  }

  async function persistDoc(kind, doc, body, label) {
    // Een ouder singleton-document kan nog velden bevatten die intussen naar een
    // andere instellingenkaart zijn verhuisd. Stuur alleen het huidige schema;
    // anders weigert de strikte validator iedere wijziging aan de hele kaart.
    const fields = bench.spec(kind)?.fields || null;
    const current = fields
      ? Object.fromEntries(Object.entries(body || {}).filter(([key]) => Object.prototype.hasOwnProperty.call(fields, key)))
      : body;
    const clean = cleanBody(current);
    try {
      let result;
      if (doc) {
        result = await command({ command: "update", docKey: doc.docKey, body: clean }, doc.revision);
        onUndoable({ label, docKey: doc.docKey, kind, before: clone(doc.body), after: clone(clean) });
      } else {
        result = await command({ command: "create", kind, body: clean });
        onUndoable({ label, docKey: result.docKey, kind, before: null, after: clone(clean) });
      }
      await bench.load();
      bench.clearBalance();
      setStatus(label + " opgeslagen. Druk SAVE TO GAME om het in de game te zetten.", "success");
      onChanged();
      return result;
    } catch (error) {
      setStatus(friendlyError(error), "error");
      if (error.code === "STALE_REVISION") await bench.load();
      throw error;
    }
  }

  // Ombouw stap 2: weghalen (Del in de 3D-view) = archiveren, met Ctrl+Z terug.
  bench.archiveDoc = async function archiveDoc(docKey, label) {
    const doc = bench.doc(docKey);
    if (!doc || doc.archived) return false;
    try {
      await command({ command: "archive", docKey: doc.docKey }, doc.revision);
      onUndoable({ label: label || "Weggehaald", docKey: doc.docKey, kind: doc.kind, archive: true });
      await bench.load();
      bench.clearBalance();
      setStatus((label || "Weggehaald") + ". ↶ zet het terug.", "success");
      onChanged();
      return true;
    } catch (error) {
      setStatus(friendlyError(error), "error");
      return false;
    }
  };

  // Werkbank Fase 1 stuk 2: de 3D-view bewaart verplaatsen/tekenen ook via deze weg (met Ctrl+Z).
  bench.saveDoc = saveDoc;
  bench.docName = docName;

  // Dezelfde Ctrl+Z als de Werkbank al had: editor.js zet dit item op zijn undo-stapel en roept dit terug.
  bench.applyHistory = async function applyHistory(entry, direction) {
    if (!bench.workspace) await bench.load();
    const current = bench.doc(entry.docKey);
    if (!current) throw new Error("Document niet gevonden: " + entry.docKey);
    if (entry.archive !== undefined) {
      const wantArchived = direction === "undo" ? !entry.archive : entry.archive;
      if (current.archived !== wantArchived) await command({ command: wantArchived ? "archive" : "restore", docKey: current.docKey }, current.revision);
      await bench.load();
      onChanged();
      return;
    }
    const target = direction === "undo" ? entry.before : entry.after;
    if (target === null) {
      await command({ command: "archive", docKey: current.docKey }, current.revision);
    } else {
      if (current.archived) {
        const restored = await command({ command: "restore", docKey: current.docKey }, current.revision);
        current.revision = restored.revision;
      }
      if (JSON.stringify(cleanBody(current.body)) !== JSON.stringify(cleanBody(target))) {
        await command({ command: "update", docKey: current.docKey, body: target }, current.revision);
      }
    }
    await bench.load();
    onChanged();
  };

  // ---------- velden ----------

  function infoButton(field, row) {
    const button = el("button", { type: "button", class: "wbdInfo", title: field.help?.waarvoor || "", "aria-label": "Uitleg", text: "i" });
    button.addEventListener("click", () => {
      const open = row.querySelector(".wbdHelp");
      if (open) { open.remove(); return; }
      const help = field.help || {};
      row.append(el("div", { class: "wbdHelp" }, [
        el("div", {}, [el("b", { text: "Waarvoor: " }), help.waarvoor || ""]),
        el("div", {}, [el("b", { text: "Goede waarden: " }), help.goed || ""]),
        el("div", {}, [el("b", { text: "Probleem → oplossing: " }), help.probleem || ""])
      ]));
    });
    return button;
  }

  // Kevin 21-12: een lijst kiezers (gezichten, kapsels, geluiden, vaardigheden, kleuren) staat in Instellingen in dezelfde
  // kolom als de gewone kiezers (zo breed), met de i-knop helemaal rechts (wbdFieldList, zie werkbank-docs.css).
  const LIST_CONTROLS = ["refList", "assetList", "colorList"];
  function fieldRow(key, field, control, wide = false) {
    const list = wide && LIST_CONTROLS.includes(field.ui?.control);
    const row = el("div", { class: "wbdField" + (wide ? " wbdFieldWide" : "") + (list ? " wbdFieldList" : ""), "data-field": key, title: helpText(field) });
    const label = el("div", { class: "wbdLabel" }, [el("span", { class: "wbdIcon", text: field.ui?.icon || "•" }), el("span", { text: field.label })]);
    row.append(label, el("div", { class: "wbdControl" }, control), infoButton(field, row));
    return row;
  }

  function sliderControl(field, value, onChange) {
    const range = field.ui?.range || [field.min, field.max];
    const step = field.ui?.step || 1;
    const lo = shownNumber(range[0], field);
    const hi = shownNumber(range[1], field);
    const stepShown = shownNumber(step, field);
    const start = emptyValue(value) ? (emptyValue(field.default) ? range[0] : field.default) : value;
    const slider = el("input", { type: "range", min: lo, max: hi, step: stepShown, class: "wbdSlider" });
    const box = el("input", { type: "number", min: shownNumber(field.min, field), max: shownNumber(field.max, field), step: stepShown, class: "wbdNumber" });
    slider.value = String(Math.min(hi, Math.max(lo, shownNumber(start, field))));
    box.value = emptyValue(value) ? "" : String(shownNumber(value, field));
    if (emptyValue(value)) box.placeholder = String(shownNumber(start, field));
    const paint = () => slider.style.setProperty("--wbd-fill", ((Number(slider.value) - lo) / Math.max(1e-9, hi - lo) * 100) + "%");
    paint();
    // Ronde 3b: tijdens het schuiven al laten zien (alleen waar de pagina een voorbeeld kan tonen, bijv. water).
    slider.addEventListener("input", () => { box.value = slider.value; paint(); if (onChange.preview) onChange.preview(storedNumber(slider.value, field)); });
    slider.addEventListener("change", () => onChange(storedNumber(slider.value, field)));
    box.addEventListener("change", () => {
      if (box.value === "") { onChange(null); return; }
      const stored = storedNumber(box.value, field);
      slider.value = String(Math.min(hi, Math.max(lo, shownNumber(stored, field)))); paint();
      onChange(stored);
    });
    return el("div", { class: "wbdSliderRow" }, [slider, el("label", { class: "wbdNumberWrap" }, [box, el("span", { class: "wbdUnit", text: fieldUnit(field).trim() })])]);
  }

  function toggleControl(field, value, onChange) {
    const input = el("input", { type: "checkbox", class: "wbdToggle" });
    input.checked = emptyValue(value) ? Boolean(field.default) : Boolean(value);
    input.addEventListener("change", () => onChange(input.checked));
    return input;
  }

  // Werkbank Fase 10 (Kevin 16-11): de punten van een route (NPC of vlieger). Tekenen in de 3D-view (F); hier per punt:
  // aan de grond of een hoogte, hoe lang hij daar wacht en welke animatie hij dan speelt. Klik het nummer = punt kiezen in 3D.
  function routeControl(field, value, body, onChange) {
    const points = Array.isArray(value) ? value : [];
    // Een vijand-plek heeft zijn model op de vijand zelf (archetype).
    const modelBody = !body.modelAssetId && body.archetypeRef ? bench.doc(body.archetypeRef)?.body || body : body;
    const clips = dynamicOptions({ ui: { optionsFrom: "clips:modelAssetId" } }, modelBody);
    const sounds = getAssets().filter((asset) => asset.assetType === "audio");
    const box = el("div", { class: "wbdRoute" });
    box.append(el("div", { class: "wbdNote", text: points.length
      ? "🛣️ " + points.length + (points.length === 1 ? " punt" : " punten") + ". In de 3D-view: F = punten erbij, klik een punt + G = schuiven, G en Z = hoogte, Del = weg."
      : "🛣️ Nog geen punten. Kies hem in de 3D-view, druk F en klik op de grond: klik, klik, klik. Esc = klaar." }));
    const change = (index, patch) => {
      const next = points.map((point, i) => {
        if (i !== index) return point;
        const out = Object.assign({}, point, patch);
        for (const [k, v] of Object.entries(out)) if (v === null || v === undefined || v === "" || (k === "waitS" && !(Number(v) > 0))) delete out[k];
        return out;
      });
      onChange(next);
    };
    points.forEach((point, index) => {
      const air = Number.isFinite(Number(point.h));
      const num = el("button", { type: "button", class: "wbdRouteNum", text: String(index + 1), title: "Kies dit punt in de 3D-view" });
      num.addEventListener("click", () => { if (typeof bench.onRoutePick === "function") bench.onRoutePick(index); });
      const ground = el("input", { type: "checkbox", class: "wbdToggle", title: "Aan de grond (uit = op een hoogte)" });
      ground.checked = !air;
      ground.addEventListener("change", () => change(index, { h: ground.checked ? null : 3 }));
      const height = el("input", { type: "number", class: "wbdNumber wbdRouteH", min: "0", max: "300", step: "0.5", value: air ? String(point.h) : "0", title: "Hoogte boven de grond (m)" });
      height.disabled = !air;
      height.addEventListener("change", () => change(index, { h: Math.max(0, Math.min(300, Number(height.value) || 0)) }));
      const wait = el("input", { type: "number", class: "wbdNumber wbdRouteWait", min: "0", max: "600", step: "1", value: String(Number(point.waitS) || 0), title: "Hoe lang hij hier wacht (seconden)" });
      wait.addEventListener("change", () => change(index, { waitS: Math.max(0, Math.min(600, Number(wait.value) || 0)) }));
      const clip = el("select", { class: "wbdSelect wbdRouteClip", title: "Animatie als hij hier wacht" }, [el("option", { value: "", text: "🎞️ (gewoon)" })]
        .concat(clips.map((option) => el("option", { value: option.value, text: option.label }))));
      if (point.clip && !clips.some((option) => option.value === point.clip)) clip.append(el("option", { value: point.clip, text: point.clip }));
      clip.value = point.clip || "";
      clip.addEventListener("change", () => change(index, { clip: clip.value || null }));
      const del = el("button", { type: "button", class: "wbdGhost wbdRouteDel", text: "✕", title: "Punt weghalen" });
      del.addEventListener("click", () => onChange(points.length > 1 ? points.filter((_, i) => i !== index) : null));
      // Kevin 16-11: per punt een zin (tekstwolkje) en een geluid, als hij daar aankomt.
      const say = el("input", { type: "text", class: "wbdText wbdRouteSay", maxlength: "200", value: point.say || "", placeholder: "💬 Zegt hier... (leeg = niets)", title: "Wat hij zegt als hij hier aankomt" });
      say.addEventListener("change", () => change(index, { say: say.value.trim().slice(0, 200) || null }));
      const sound = el("select", { class: "wbdSelect wbdRouteSound", title: "Geluid als hij hier aankomt" }, [el("option", { value: "", text: "🔊 (geen geluid)" })]
        .concat(sounds.map((asset) => el("option", { value: asset.id, text: "🔊 " + (asset.name || asset.id) }))));
      if (point.sound && !sounds.some((asset) => asset.id === point.sound)) sound.append(el("option", { value: point.sound, text: "🔊 " + point.sound }));
      sound.value = point.sound || "";
      sound.addEventListener("change", () => change(index, { sound: sound.value || null }));
      box.append(el("div", { class: "wbdRouteRow", "data-route-index": String(index) }, [
        num,
        el("label", { class: "wbdRouteCell", title: "Aan de grond" }, [ground, el("span", { text: "⛰️" })]),
        el("label", { class: "wbdRouteCell", title: "Hoogte (m)" }, [el("span", { text: "↕️" }), height]),
        el("label", { class: "wbdRouteCell", title: "Wachten (s)" }, [el("span", { text: "⏸️" }), wait]),
        clip, del,
        el("div", { class: "wbdRouteLine" }, [say, sound])
      ]));
    });
    if (points.length) box.append(el("div", { class: "wbdNote", text: "⛰️ aan = aan de grond, uit = op ↕️ meter hoogte. ⏸️ = seconden wachten op dat punt, met de animatie ernaast. 💬 en 🔊 = wat hij zegt en welk geluid speelt als hij er aankomt." }));
    return box;
  }

  function dynamicOptions(field, body) {
    const from = field.ui?.optionsFrom || "";
    const ws = bench.workspace || {};
    if (from === "zones") return (ws.zones || []).map((zone) => ({ value: zone.zoneId || zone.id, label: zone.label || zone.name || zone.zoneId || zone.id }));
    if (from === "respawnPolicies") return (ws.respawnPolicies || []).map((policy) => ({ value: policy.id, label: policy.label || policy.name || policy.id }));
    if (from === "equipmentSlots") return (ws.equipmentSlots || []).map((slot) => ({ value: slot.id, label: slot.label || slot.name || slot.id }));
    // M4: gezichten, kapsels en baarden van het lichaam bij het model (🧍 Lichaam), anders van ✂️ Character maken.
    if (from.startsWith("look:")) {
      const [, list, modelField] = from.split(":");
      const model = body[modelField || "modelAssetId"];
      const lichaam = model ? bench.docs("body_type").map((doc) => doc.body || {}).find((entry) => entry.modelAssetId === model) : null;
      const source = lichaam || bench.docs("character_look_settings")[0]?.body || {};
      return (Array.isArray(source[list]) ? source[list] : []).filter(Boolean).map((id) => ({ value: id, label: assetById(id)?.name || id }));
    }
    if (from.startsWith("lookColors:")) {
      const list = from.slice("lookColors:".length);
      const colors = bench.docs("character_look_settings")[0]?.body?.[list];
      return (Array.isArray(colors) ? colors : []).filter((color) => /^#[0-9a-f]{6}$/i.test(String(color))).map((color) => ({ value: String(color).toLowerCase(), label: String(color).toLowerCase() }));
    }
    if (from.startsWith("clips:")) {
      const modelId = body[from.slice(6)];
      const asset = (ws.assets || []).find((entry) => entry.id === modelId);
      return (asset?.animations || []).map((name) => ({ value: typeof name === "string" ? name : name.name, label: typeof name === "string" ? name : name.name }));
    }
    return [];
  }

  function selectControl(field, value, body, onChange) {
    const options = field.options
      ? field.options.map((option) => ({ value: option, label: field.optionLabels?.[option] || option, icon: field.optionIcons?.[option] || "" }))
      : dynamicOptions(field, body);
    const current = emptyValue(value) ? "" : value;
    // M4: kleuren als vakjes (huid- en haarkleur van een NPC); (geen) = de kleur uit Blender.
    if (field.ui?.swatches) {
      const group = el("div", { class: "wbdSwatches", role: "radiogroup" });
      const none = el("button", { type: "button", class: "wbdSwatch wbdSwatchNone" + (!current ? " active" : ""), title: "Geen (kleur uit Blender)", text: "∅" });
      none.addEventListener("click", () => onChange(null));
      group.append(none);
      for (const option of options) {
        const button = el("button", { type: "button", class: "wbdSwatch" + (option.value === current ? " active" : ""), title: option.label, "aria-pressed": String(option.value === current) });
        button.style.background = option.value;
        button.addEventListener("click", () => onChange(option.value));
        group.append(button);
      }
      return group;
    }
    // Kinderlijk simpel: weinig keuzes met icoon = grote knoppen; anders een keuzelijst.
    if (field.optionIcons && options.length <= 6) {
      const group = el("div", { class: "wbdChoices", role: "radiogroup" });
      for (const option of options) {
        const button = el("button", { type: "button", class: "wbdChoice" + (option.value === current ? " active" : ""), "aria-pressed": String(option.value === current), title: option.label },
          [el("span", { class: "wbdChoiceIcon", text: option.icon }), el("span", { text: option.label })]);
        button.addEventListener("click", () => onChange(option.value));
        group.append(button);
      }
      return group;
    }
    const select = el("select", { class: "wbdSelect" }, [el("option", { value: "", text: field.required ? "Kies..." : "(geen)" })]
      .concat(options.map((option) => el("option", { value: option.value, text: (option.icon ? option.icon + " " : "") + option.label }))));
    if (current && !options.some((option) => option.value === current)) select.append(el("option", { value: current, text: current }));
    select.value = current;
    select.addEventListener("change", () => onChange(select.value || null));
    // Uitleg bij de gekozen keuze (bijv. waarom een standaard van Verbinding bestaat).
    const reason = field.optionHelp ? field.optionHelp[current || field.default] : "";
    if (reason) return el("div", { class: "wbdSelectWithNote" }, [select, el("div", { class: "wbdNote", text: reason })]);
    return select;
  }

  function dropSlot({ value, filled, icon, name, thumbPath, accepts, onDrop, onClear, pickerOptions, onPick, emptyText }) {
    return createMiniPicker({
      value, label: emptyText || name || "Kiezen", placeholder: emptyText,
      selected: filled ? { label: name, thumbnailPath: thumbPath, icon } : null,
      accepts, onDrop, onClear, onChange: onPick,
      getOptions: () => (pickerOptions || []).map((option) => {
        const doc = bench.doc(option.value);
        const asset = doc ? docThumbAsset(doc) : assetById(option.value);
        return { ...option, thumbnailPath: doc ? docThumbPath(doc) : asset?.thumbnailPath || "", icon: doc ? bench.spec(doc.kind)?.icon : icon };
      })
    });
  }

  function assetControl(field, value, onChange) {
    const picker = createAssetPicker({ getAssets, value, assetTypes: [field.assetType], label: field.label,
      onChange, allowClear: !field.required, onError: (message) => setStatus(message, "error") });
    // Kevin 16-12: bij een NPC eerst het lichaam kiezen met 1 klik (Man / Vrouw), zonder te zoeken tussen alle set-stukken.
    const bodies = field.ui?.bodyChoices ? bench.docs("body_type").map((doc) => doc.body || {}).filter((body) => body.modelAssetId)
      .sort((a, b) => String(a.displayName || "").localeCompare(String(b.displayName || ""))) : [];
    if (!bodies.length) return picker;
    const choices = el("div", { class: "wbdChoices wbdBodyChoices", role: "radiogroup" });
    for (const body of bodies) {
      const active = value === body.modelAssetId;
      const button = el("button", { type: "button", class: "wbdChoice" + (active ? " active" : ""), "aria-pressed": String(active), title: "Lichaam " + (body.displayName || "") },
        [el("span", { class: "wbdChoiceIcon", text: "🧍" }), el("span", { text: body.displayName || body.modelAssetId })]);
      button.addEventListener("click", () => { if (!active) onChange(body.modelAssetId); });
      choices.append(button);
    }
    return el("div", { class: "wbdBodyPick" }, [choices, picker]);
  }

  function refControl(field, value, onChange) {
    const target = value ? bench.doc(value) : null;
    const refSpec = bench.spec(field.refKind);
    return dropSlot({
      value, filled: Boolean(value),
      icon: refSpec?.icon || field.ui?.icon || "🔗",
      name: target ? docName(target) : value,
      thumbPath: docThumbPath(target),
      emptyText: "Sleep hier een " + (refSpec?.label || field.refKind).toLowerCase() + " op",
      accepts: (transfer) => Array.from(transfer.types || []).includes(DOC_MIME),
      onDrop: (transfer) => {
        const docKey = transfer.getData(DOC_MIME);
        if (!docKey.startsWith(field.refKind + ":")) { setStatus("Dit vak wil een " + (refSpec?.label || field.refKind).toLowerCase() + ".", "error"); return; }
        onChange(docKey);
      },
      onClear: field.required ? null : () => onChange(null),
      pickerOptions: pickLabels(field.refKind),
      onPick: (docKey) => onChange(docKey)
    });
  }

  // Kevin 21-12: soorten met een 📁 Map (Geluiden, Geluidsprofielen): in de keuzelijst "Map › Naam", op map gesorteerd.
  function hasFolders(kind) { return Boolean(bench.spec(kind)?.fields?.folder?.ui?.folderOf); }
  function docFolder(doc) { return String(doc?.body?.folder || "").trim(); }
  // Kevin 21-12: een lege map (＋ Map) bestaat alleen in deze editor tot er iets in staat.
  const EMPTY_FOLDERS_KEY = "gk.wbdEmptyFolders.v1";
  function emptyFolders(kind) {
    try { const all = JSON.parse(window.localStorage.getItem(EMPTY_FOLDERS_KEY) || "{}"); return Array.isArray(all[kind]) ? all[kind] : []; } catch { return []; }
  }
  function setEmptyFolders(kind, list) {
    try {
      const all = JSON.parse(window.localStorage.getItem(EMPTY_FOLDERS_KEY) || "{}");
      all[kind] = Array.from(new Set(list.filter(Boolean)));
      window.localStorage.setItem(EMPTY_FOLDERS_KEY, JSON.stringify(all));
    } catch {}
  }
  function docFolders(kind) {
    return Array.from(new Set(bench.docs(kind).map(docFolder).filter(Boolean).concat(emptyFolders(kind))))
      .sort((a, b) => a.localeCompare(b, "nl", { sensitivity: "base" }));
  }
  async function moveDocToFolder(kind, docKey, folder) {
    const doc = bench.doc(docKey);
    if (!doc || !docKey.startsWith(kind + ":") || docFolder(doc) === folder) return false;
    const body = clone(doc.body);
    if (folder) body.folder = folder; else delete body.folder;
    try { await saveDoc(kind, doc, body, docName(doc) + " → 📁 " + (folder || "Zonder map")); } catch { return false; }
    if (folder) setEmptyFolders(kind, emptyFolders(kind).filter((name) => name !== folder));
    return true;
  }
  function pickLabels(kind) {
    const options = bench.docs(kind).map((doc) => ({ value: doc.docKey, label: (hasFolders(kind) && docFolder(doc) ? docFolder(doc) + " › " : "") + docName(doc) }));
    if (hasFolders(kind)) options.sort((a, b) => a.label.localeCompare(b.label, "nl", { sensitivity: "base", numeric: true }));
    return options;
  }
  // Waar een kaart gekozen is (bijv. welk geluid bij welke vaardigheid): elk ref-veld van elke soort dat naar deze soort wijst.
  function docUsers(docKey, kind) {
    const users = [];
    for (const [otherKind, spec] of Object.entries(bench.kinds())) {
      const keys = Object.entries(spec.fields || {}).filter(([, field]) => field.type === "ref" && field.refKind === kind).map(([key, field]) => [key, field.label]);
      if (!keys.length) continue;
      for (const doc of bench.docs(otherKind)) {
        for (const [key, label] of keys) if (doc.body?.[key] === docKey) users.push((spec.icon || "") + " " + docName(doc) + (String(label).startsWith("Geluid bij ") ? " (" + String(label).slice(7) + ")" : ""));
      }
    }
    return users;
  }

  // Terugbouw zonder nodes: een lijst regels { ref, getallen } (start-spullen, winkel, beloning, ingrediënten).
  // Slepen uit de Bibliotheek of kiezen uit de lijst; per regel de getallen uit field.columns.
  function refListControl(field, value, onChange) {
    const rows = Array.isArray(value) ? value.map((row) => Object.assign({}, row)) : [];
    const wrap = el("div", { class: "wbdLoot" });
    const commit = () => onChange(rows.length ? rows.map((row) => Object.assign({}, row)) : null);
    const kindOk = (docKey) => field.refKinds.some((kind) => String(docKey || "").startsWith(kind + ":"));
    const kindNames = field.refKinds.map((kind) => (bench.spec(kind)?.label || kind).toLowerCase()).join(" of ");
    const options = () => field.refKinds.flatMap((kind) => bench.docs(kind).map((doc) => ({ value: doc.docKey, label: (bench.spec(kind)?.icon || "") + " " + docName(doc) })));
    const taken = (docKey, except = -1) => rows.some((row, index) => index !== except && row.ref === docKey);
    const setRef = (index, docKey) => {
      if (!kindOk(docKey)) { setStatus("Dit vak wil een " + kindNames + ".", "error"); return; }
      if (taken(docKey, index)) { setStatus("Die staat er al in; pas het aantal aan.", "error"); return; }
      if (index < 0) rows.push(Object.assign({ ref: docKey }, Object.fromEntries(field.columns.map((column) => [column.key, column.default]))));
      else rows[index].ref = docKey;
      commit();
    };
    rows.forEach((row, index) => {
      const target = bench.doc(row.ref);
      const slot = dropSlot({
        value: row.ref, filled: Boolean(row.ref), icon: bench.spec(String(row.ref).split(":")[0])?.icon || "🔗",
        name: target ? docName(target) : row.ref, thumbPath: docThumbPath(target), emptyText: "Sleep hier",
        accepts: (transfer) => Array.from(transfer.types || []).includes(DOC_MIME),
        onDrop: (transfer) => setRef(index, transfer.getData(DOC_MIME)),
        onClear: null, pickerOptions: options(), onPick: (docKey) => setRef(index, docKey)
      });
      const numbers = field.columns.map((column) => {
        const input = el("input", { type: "number", min: column.min, max: column.max, step: 1, class: "wbdQty", title: column.label });
        input.value = String(row[column.key] ?? column.default);
        input.addEventListener("change", () => {
          const next = Math.round(Number(input.value));
          row[column.key] = Number.isFinite(next) ? Math.min(column.max, Math.max(column.min, next)) : column.default;
          commit();
        });
        return el("label", { class: "wbdLootQty", title: column.label }, [column.icon + " " + column.label, input]);
      });
      const remove = el("button", { type: "button", class: "wbdMini", title: "Regel weg", text: "✕" });
      remove.addEventListener("click", () => { rows.splice(index, 1); commit(); });
      wrap.append(el("div", { class: "wbdLootRow" + (numbers.length ? "" : " wbdRefRow") }, [slot].concat(numbers, [remove])));
    });
    // M4: een hele set-map erop = alle items van de set erbij (wat er al staat blijft).
    const addSet = (raw) => {
      let keys = [];
      try { keys = JSON.parse(raw || "[]"); } catch { keys = []; }
      let added = 0;
      for (const docKey of Array.isArray(keys) ? keys : []) {
        if (rows.length >= (field.maxItems || 24)) break;
        if (!kindOk(docKey) || taken(docKey)) continue;
        rows.push(Object.assign({ ref: docKey }, Object.fromEntries(field.columns.map((column) => [column.key, column.default]))));
        added += 1;
      }
      if (added) commit(); else setStatus("Die stukken staan er al in.", "");
    };
    if (rows.length < (field.maxItems || 24)) {
      const add = dropSlot({
        filled: false, icon: "➕", name: "", emptyText: "Sleep een " + kindNames + (field.ui?.acceptsSets ? " of een set-map 🗂️" : "") + " hier (of kies)",
        accepts: (transfer) => Array.from(transfer.types || []).some((type) => type === DOC_MIME || (field.ui?.acceptsSets && type === SET_MIME)),
        onDrop: (transfer) => (field.ui?.acceptsSets && Array.from(transfer.types || []).includes(SET_MIME) ? addSet(transfer.getData(SET_MIME)) : setRef(-1, transfer.getData(DOC_MIME))),
        pickerOptions: options(), onPick: (docKey) => setRef(-1, docKey)
      });
      add.classList.add("wbdSlotAdd");
      wrap.append(add);
    }
    // Fase 8 herstel 2 (Kevin 12-11): oude winkelregels hebben nog een eigen prijs (vaak 10 van vroeger).
    // Die gaat voor de opslag uit Instellingen > Geld. Eén knop zet alles terug op automatisch (0).
    const priceKeys = field.columns.map((column) => column.key).filter((key) => key === "price" || key === "buyBack");
    if (priceKeys.length && rows.some((row) => priceKeys.some((key) => Number(row[key]) > 0))) {
      const money = bench.docs("economy_settings")[0]?.body || {};
      const markup = Number(money.shopMarkupPct) > 0 ? Number(money.shopMarkupPct) : 150;
      const buyPct = money.shopBuyPct == null || !Number.isFinite(Number(money.shopBuyPct)) ? 100 : Number(money.shopBuyPct);
      const auto = el("button", { type: "button", class: "wbdGhost", text: "🪙 Alle prijzen automatisch",
        title: "Zet alle eigen prijzen op 0. Dan kost een item Verkoopwaarde × " + markup + " % en koopt de winkel terug voor " + buyPct + " %." });
      auto.addEventListener("click", () => {
        if (!window.confirm("Alle eigen prijzen hier op 0 (automatisch) zetten?\nKopen = Verkoopwaarde × " + markup + " %, terugkopen = " + buyPct + " %.")) return;
        rows.forEach((row) => { priceKeys.forEach((key) => { row[key] = 0; }); });
        commit();
      });
      wrap.append(el("div", { class: "wbdMuted", text: "Een eigen prijs boven 0 gaat voor de opslag uit Instellingen > 💰 Geld." }), auto);
    }
    return wrap;
  }

  // Klassen: een lijst modellen (uiterlijk). Elk vak is een gewone asset-kiezer; het lege vak onderaan voegt toe.
  // (Eigen naam: assetListControl bestaat al voor begroeiing.)
  function modelListControl(field, value, onChange) {
    const list = Array.isArray(value) ? value.slice() : [];
    const wrap = el("div", { class: "wbdLoot" });
    const commit = () => onChange(list.length ? list.slice() : null);
    list.forEach((assetId, index) => {
      const picker = createAssetPicker({ getAssets, value: assetId, assetTypes: [field.assetType], label: field.label + " " + (index + 1),
        allowClear: true, onError: (message) => setStatus(message, "error"),
        onChange: (next) => {
          if (!next) list.splice(index, 1);
          else if (list.includes(next) && next !== assetId) { setStatus("Dat model staat er al in.", "error"); return; }
          else list[index] = next;
          commit();
        } });
      wrap.append(el("div", { class: "wbdLootRow wbdPickRow" }, [el("span", { class: "wbdMuted", text: index === 0 ? "⭐" : String(index + 1) }), picker]));
    });
    if (list.length < (field.maxItems || 40)) {
      const add = createAssetPicker({ getAssets, value: null, assetTypes: [field.assetType], label: "➕ " + field.label,
        allowClear: false, onError: (message) => setStatus(message, "error"),
        onChange: (next) => {
          if (!next) return;
          if (list.includes(next)) { setStatus("Dat model staat er al in.", "error"); return; }
          list.push(next);
          commit();
        } });
      wrap.append(el("div", { class: "wbdLootRow wbdPickRow wbdSlotAdd" }, [el("span", { class: "wbdMuted", text: "➕" }), add]));
    }
    return wrap;
  }

  // Audio ronde 1 (Kevin 20-12): een lijst geluiden (varianten) met ▶ per bestand en ▶ Luister (een paar varianten na elkaar,
  // net als in de game: willekeurig, nooit twee keer dezelfde na elkaar, met de Variatie van de kaart).
  let soundPreview = null;
  function stopSoundPreview() {
    if (!soundPreview) return;
    for (const timer of soundPreview.timers) window.clearTimeout(timer);
    for (const audio of soundPreview.audios) { try { audio.pause(); } catch {} }
    soundPreview = null;
  }
  function playSoundAsset(assetId, body) {
    const asset = getAssets().find((entry) => entry.id === assetId) || null;
    if (!asset?.sourcePath) { setStatus("Dit geluid is (nog) niet te vinden in Assets.", "error"); return null; }
    const audio = new Audio(asset.sourcePath);
    const base = Number(asset.metadata?.audioVolumePct ?? 100) / 100;
    const card = Number(body?.volumePct ?? 100) / 100;
    audio.volume = Math.max(0, Math.min(1, base * card * 0.7));
    const variation = Math.max(0, Math.min(0.5, (Number(body?.variationPct ?? 8) || 0) / 100));
    audio.preservesPitch = false;
    audio.playbackRate = 1 + (Math.random() * 2 - 1) * variation;
    audio.play().catch(() => setStatus("Kon het geluid niet afspelen.", "error"));
    return audio;
  }
  // Kevin 22-12: de ID van een nieuwe kaart maakt de editor zelf bij ✓ Maken: <soort>.<naam>, bestaat die al dan
  // een willekeurig nummer erachter. Hij is alleen voor de database; je hoeft hem nooit te zien of in te vullen.
  const ID_PREFIX = { item_definition: "item", ability: "ability", loot_table: "loot", resource_definition: "resource", actor_archetype: "actor",
    currency: "currency", npc: "npc", portal: "portal", doorway: "door", quest: "quest", recipe: "recipe", placed_model: "model", player_class: "class",
    terrain_texture: "tex", terrain_stamp: "stamp", terrain_water: "water", world_flag: "flag", profession: "profession", lore_entry: "lore" };
  const DOC_ID_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;
  function freeDocId(kind, id) {
    if (typeof id !== "string" || !DOC_ID_PATTERN.test(id)) return false;
    return !bench.docs(kind, true).some((doc) => doc.docKey === kind + ":" + id);
  }
  function freshDocId(kind, body) {
    const spec = bench.spec(kind);
    const max = Number(spec?.fields?.[spec.idField]?.maxLength) || 120;
    const prefix = ID_PREFIX[kind] || kind;
    const base = (prefix + "." + slug(body?.displayName || body?.name || "")).slice(0, Math.max(8, max - 6)).replace(/[._]+$/, "");
    let id = base;
    for (let tries = 0; !freeDocId(kind, id) && tries < 50; tries += 1) id = base + "_" + Math.floor(1000 + Math.random() * 9000);
    return id;
  }

  // Audio A2: { "step_surface:gras": [geluiden] } als een rij per ondergrond (zelfde lijst + ▶ als 👣 Stappen).
  function soundMapRows(key, field, body, onChange) {
    const current = body[key] && typeof body[key] === "object" && !Array.isArray(body[key]) ? clone(body[key]) : {};
    const surfaces = bench.docs(field.refKind).slice().sort((a, b) => docName(a).localeCompare(docName(b), "nl", { sensitivity: "base" }));
    const spec = bench.spec(field.refKind);
    if (!surfaces.length) {
      return [el("div", { class: "wbdNote", text: "Nog geen ondergronden. Maak ze bij Instellingen > " + (spec?.icon || "👣") + " " + (spec?.plural || "Ondergronden")
        + " (bijv. Gras, Steen, Hout) en kies ze bij een textuur in Terrein > Verf. Dan komt hier per ondergrond een rij." })];
    }
    const rows = surfaces.map((surface) => {
      const rowField = Object.assign({}, field, { type: "assetList", assetType: "audio", label: "Stappen",
        ui: Object.assign({}, field.ui, { control: "assetList", icon: "👣", sound: true }) });
      const input = soundListControl(rowField, current[surface.docKey] || [], body, (next) => {
        if (Array.isArray(next) && next.length) current[surface.docKey] = next; else delete current[surface.docKey];
        onChange(Object.keys(current).length ? clone(current) : null);
      });
      return fieldRow(key + ":" + surface.docKey, Object.assign({}, rowField, { label: docName(surface) }), input, true);
    });
    // Rijen van een weggehaalde ondergrond blijven bewaard maar doen niets: laat zien dat ze er nog staan.
    const gone = Object.keys(current).filter((ref) => !surfaces.some((surface) => surface.docKey === ref));
    if (gone.length) rows.push(el("div", { class: "wbdNote", text: gone.length + " rij(en) van een weggehaalde ondergrond (doen niets meer)." }));
    return rows;
  }
  function soundListControl(field, value, body, onChange) {
    const list = Array.isArray(value) ? value.slice() : [];
    const wrap = el("div", { class: "wbdLoot" });
    const commit = () => onChange(list.length ? list.slice() : null);
    if (list.length) {
      const steps = field.label === "Stappen";
      const listen = el("button", { type: "button", class: "wbdChoice", text: "▶ Luister", title: steps ? "4 stappen op looptempo, zoals in de game" : "3 varianten na elkaar, zoals in de game" });
      listen.addEventListener("click", () => {
        stopSoundPreview();
        soundPreview = { timers: [], audios: [] };
        let last = -1;
        const count = steps ? 4 : 3;
        for (let i = 0; i < count; i += 1) {
          soundPreview.timers.push(window.setTimeout(() => {
            let index = list.length > 1 ? Math.floor(Math.random() * (list.length - 1)) : 0;
            if (list.length > 1 && index >= last) index += 1;
            last = index;
            const audio = playSoundAsset(list[index], body);
            if (audio && soundPreview) soundPreview.audios.push(audio);
          }, i * (steps ? 450 : 900)));
        }
      });
      wrap.append(el("div", { class: "wbdLootRow wbdPickRow" }, [el("span", { class: "wbdMuted", text: "🔊" }), listen]));
    }
    list.forEach((assetId, index) => {
      const picker = createAssetPicker({ getAssets, value: assetId, assetTypes: ["audio"], label: field.label + " " + (index + 1),
        allowClear: true, onError: (message) => setStatus(message, "error"),
        onChange: (next) => {
          if (!next) list.splice(index, 1);
          else if (list.includes(next) && next !== assetId) { setStatus("Dat geluid staat er al in.", "error"); return; }
          else list[index] = next;
          commit();
        } });
      const play = el("button", { type: "button", class: "wbdMoreToggle", text: "▶", title: "Dit bestand afspelen" });
      play.addEventListener("click", () => { stopSoundPreview(); playSoundAsset(assetId, body); });
      wrap.append(el("div", { class: "wbdLootRow wbdPickRow" }, [el("span", { class: "wbdMuted", text: String(index + 1) }), picker, play]));
    });
    if (list.length < (field.maxItems || 12)) {
      const add = createAssetPicker({ getAssets, value: null, assetTypes: ["audio"], label: "➕ " + field.label,
        allowClear: false, onError: (message) => setStatus(message, "error"),
        onChange: (next) => {
          if (!next) return;
          if (list.includes(next)) { setStatus("Dat geluid staat er al in.", "error"); return; }
          list.push(next);
          commit();
        } });
      wrap.append(el("div", { class: "wbdLootRow wbdPickRow wbdSlotAdd" }, [el("span", { class: "wbdMuted", text: "➕" }), add]));
    }
    // Kevin 21-12: meerdere gekozen assets uit de Bibliotheek in 1 keer op deze rij slepen = allemaal varianten.
    const many = (transfer) => Array.from(transfer?.types || []).includes(ASSETS_MIME);
    wrap.addEventListener("dragover", (event) => {
      if (!many(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      wrap.classList.add("over");
    }, true);
    wrap.addEventListener("dragleave", (event) => { if (!wrap.contains(event.relatedTarget)) wrap.classList.remove("over"); });
    wrap.addEventListener("drop", (event) => {
      wrap.classList.remove("over");
      if (!many(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      let ids = [];
      try { ids = JSON.parse(event.dataTransfer.getData(ASSETS_MIME) || "[]"); } catch {}
      const audio = new Set(getAssets().filter((asset) => asset.assetType === "audio").map((asset) => asset.id));
      const max = field.maxItems || 12;
      let added = 0, skipped = 0, full = 0;
      for (const id of Array.isArray(ids) ? ids : []) {
        if (!audio.has(id)) { skipped += 1; continue; }
        if (list.includes(id)) continue;
        if (list.length >= max) { full += 1; continue; }
        list.push(id);
        added += 1;
      }
      if (added) commit();
      setStatus(added + " geluid(en) toegevoegd aan " + field.label + "." + (skipped ? " " + skipped + " geen geluid, overgeslagen." : "")
        + (full ? " " + full + " niet: er passen er " + max + "." : ""), added ? "success" : "error");
    }, true);
    return wrap;
  }

  const BODY_GROUP = "👕 Aan het lichaam";
  // Kevin 26-11: ✋ Vlam verplaatsen bovenaan het blok 💡 Licht van een model (zie lamp-fit-editor.js).
  const LIGHT_GROUP = "💡 Licht";
  const LAMP_FIT_FIELD = { label: "Vlam verplaatsen", ui: { icon: "✋" },
    help: { waarvoor: "Zet de vlam (gloed en lichtplek) met de muis precies in de lantaarn of op de fakkel, net als een wapen bij 🧍 Passen.", goed: "Druk ✋ Vlam verplaatsen, dan in de 3D-view G en schuif. X/Y/Z = langs de rode/groene/blauwe pijl (blauw = omhoog). Klik of Enter = vast.", probleem: "Je ziet geen pijlen → wacht tot het model in de 3D-view staat, of zet Geeft licht aan." } };
  function lampFitRow(doc) {
    const active = bench.lampFit && bench.lampFit.docKey === doc.docKey;
    const go = el("button", { type: "button", class: "wbdChoice" + (active ? " active" : ""), text: active ? "✓ Klaar" : "✋ Vlam verplaatsen" });
    go.addEventListener("click", () => { if (typeof bench.onLampFit === "function") bench.onLampFit(active ? "stop" : "start"); });
    const wrap = el("div", { class: "wbdBodyFit" }, [go]);
    if (active) wrap.append(el("div", { class: "wbdNote", text: "In de 3D-view: G = schuiven, daarna X/Y/Z = langs de rode/groene/blauwe pijl (blauw = omhoog). Klik of Enter = vast, Esc = terug, nog eens Esc = klaar." }));
    return fieldRow("lampFit", LAMP_FIT_FIELD, wrap, true);
  }
  const BODY_FIT_FIELD = { label: "Passen", ui: { icon: "🧍" },
    help: { waarvoor: "Zet een uiterlijk met dit item aan zijn punt in de 3D-view, zodat je het goed kunt zetten.", goed: "Kies een uiterlijk, druk 🧍 Passen, en zet het item met G (schuiven), R (draaien) en T (grootte) goed in de hand. Zit het bij alle items van één uiterlijk scheef, kies dan ✋ Punt.", probleem: "Je ziet geen item in de hand → geef het item eerst een Model (of Model in de hand)." } };

  // Klassen: ieder uiterlijk kan een andere rig en andere clipnamen hebben. Daarom staan de
  // speleranimaties per model, in plaats van één set animaties voor de hele wereld of klasse.
  function animationProfilesControl(field, value, body, onChange) {
    const modelIds = Array.isArray(body.models) ? body.models : [];
    if (!modelIds.length) return el("div", { class: "wbdNote", text: "Voeg eerst één of meer modellen toe bij Uiterlijk." });
    const profiles = value && typeof value === "object" && !Array.isArray(value) ? clone(value) : {};
    const states = Array.isArray(field.states) ? field.states : [];
    const box = el("div", { class: "wbdAnimationProfiles" });
    const save = (assetId, stateKey, clip) => {
      const profile = Object.assign({}, profiles[assetId] || {});
      if (clip) profile[stateKey] = clip; else delete profile[stateKey];
      if (Object.keys(profile).length) profiles[assetId] = profile; else delete profiles[assetId];
      onChange(Object.keys(profiles).length ? profiles : null);
    };
    for (const assetId of modelIds) {
      const asset = getAssets().find((entry) => entry.id === assetId) || null;
      // getAssets() bevat de volledige bibliotheek-assets; GLB-clips staan daar onder metadata.
      // De compacte workspace-samenvatting gebruikt animations direct, dus ondersteun beide vormen.
      const animations = Array.isArray(asset?.metadata?.animations) ? asset.metadata.animations : (asset?.animations || []);
      const clips = animations.map((entry) => typeof entry === "string" ? entry : entry?.name).filter(Boolean);
      const profile = profiles[assetId] || {};
      const rows = el("div", { class: "wbdAnimationProfileRows" });
      for (const state of states) {
        const current = profile[state.key] || "";
        const select = el("select", { class: "wbdSelect" }, [el("option", { value: "", text: "Automatisch" })]
          .concat(clips.map((clip) => el("option", { value: clip, text: clip }))));
        if (current && !clips.includes(current)) select.append(el("option", { value: current, text: "⚠️ " + current }));
        select.value = current;
        select.addEventListener("change", () => save(assetId, state.key, select.value || null));
        rows.append(el("label", { class: "wbdAnimationProfileRow" }, [
          el("span", { class: "wbdAnimationProfileState", text: (state.icon || "🎞️") + " " + state.label }),
          select
        ]));
      }
      box.append(el("section", { class: "wbdAnimationProfile" }, [
        el("div", { class: "wbdAnimationProfileTitle", text: "🧍 " + (asset?.name || assetId) }),
        clips.length ? rows : el("div", { class: "wbdNote", text: "Dit model heeft geen gevonden animatieclips." })
      ]));
    }
    return box;
  }

  // Uitrusting U1a (25-11): per uiterlijk de 4 bevestigpunten. Hier alleen zien en terugzetten; afstellen doe je op een
  // item: blok 👕 Aan het lichaam > 🧍 Passen, met ✋ Punt aan.
  function attachPointsControl(field, value, body, onChange) {
    const modelIds = Array.isArray(body.models) ? body.models : [];
    if (!modelIds.length) return el("div", { class: "wbdNote", text: "Voeg eerst één of meer modellen toe bij Uiterlijk." });
    const all = value && typeof value === "object" && !Array.isArray(value) ? clone(value) : {};
    const box = el("div", { class: "wbdAnimationProfiles" });
    for (const assetId of modelIds) {
      const asset = getAssets().find((entry) => entry.id === assetId) || null;
      const rows = el("div", { class: "wbdAnimationProfileRows" });
      for (const point of ATTACH_POINTS) {
        const entry = all[assetId]?.[point.key] || null;
        const moved = entry && ["x", "y", "z", "rx", "ry", "rz"].some((name) => Number(entry[name]));
        const text = (entry?.bone ? "bot " + entry.bone : "bot vanzelf (" + point.bones[0] + ")") + (moved ? " · aangepast" : "");
        const reset = el("button", { type: "button", class: "wbdMini", title: "Terug naar vanzelf", text: "↺" });
        reset.disabled = !entry;
        reset.addEventListener("click", () => {
          const points = Object.assign({}, all[assetId] || {});
          delete points[point.key];
          if (Object.keys(points).length) all[assetId] = points; else delete all[assetId];
          onChange(Object.keys(all).length ? all : null);
        });
        rows.append(el("div", { class: "wbdAnimationProfileRow" }, [
          el("span", { class: "wbdAnimationProfileState", text: point.icon + " " + point.name }),
          el("span", { class: "wbdMuted", text }), reset
        ]));
      }
      box.append(el("section", { class: "wbdAnimationProfile" }, [el("div", { class: "wbdAnimationProfileTitle", text: "🧍 " + (asset?.name || assetId) }), rows]));
    }
    box.append(el("div", { class: "wbdNote", text: "Afstellen: open een item met een model, blok 👕 Aan het lichaam, en druk 🧍 Passen." }));
    return box;
  }

  // Uitrusting U1a (25-11): in het blok 👕 Aan het lichaam van een item: uiterlijk kiezen en 🧍 Passen in de 3D-view.
  // ---------- Kevin 21-12: 🎬 Tijdlijn van een vaardigheid ----------
  // Zoals in Blender of Premiere: bovenaan de animatie, daaronder 💥 het Moment van de klap en de drie geluiden als balken.
  // Schuif de afspeelkop (het lijf in de 3D-view staat op die tijd), sleep een balk of de klap naar de goede plek,
  // en ▶ speelt het langzaam af met de geluiden erbij. Loslaten = bewaren.
  const ABILITY_SOUND_GROUP = "🔊 Geluid";
  const TIMELINE_SOUNDS = [["start", "soundStartRef", "soundStartAtMs", "▶️ Start"], ["release", "soundReleaseRef", "soundReleaseAtMs", "💨 Zwaai"], ["hit", "soundHitRef", "soundHitAtMs", "🎯 Raak"]];
  const soundLengthMs = new Map();
  function soundLength(assetId, done) {
    if (soundLengthMs.has(assetId)) return soundLengthMs.get(assetId);
    const asset = getAssets().find((entry) => entry.id === assetId);
    if (!asset?.sourcePath) return 300;
    soundLengthMs.set(assetId, 300);
    const audio = new Audio();
    audio.preload = "metadata";
    audio.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) { soundLengthMs.set(assetId, Math.round(audio.duration * 1000)); done(); }
    }, { once: true });
    audio.src = asset.sourcePath;
    return 300;
  }
  function timelineModels() {
    const seen = new Set();
    const list = [];
    const add = (assetId, label) => {
      if (!assetId || seen.has(assetId)) return;
      seen.add(assetId);
      list.push({ value: assetId, label });
    };
    for (const docItem of bench.docs("body_type")) add(docItem.body?.modelAssetId, "🧍 " + docName(docItem));
    for (const docItem of bench.docs("player_class")) {
      for (const assetId of Array.isArray(docItem.body?.models) ? docItem.body.models : []) {
        add(assetId, "🧙 " + (getAssets().find((asset) => asset.id === assetId)?.name || assetId));
      }
    }
    return list;
  }
  function abilityClipNames(body) {
    const names = String(body?.animClips || "").split(",").map((name) => name.trim()).filter(Boolean);
    return names.length ? names : [body?.animStyle === "cast" ? "Cast" : body?.animStyle === "shot" ? "Shoot" : "Attack", "Attack"];
  }
  bench.closeTimeline = function closeTimeline(keepDocKey = null) {
    const tl = bench.timeline;
    if (!tl || (keepDocKey && tl.docKey === keepDocKey)) return;
    if (tl.raf) window.cancelAnimationFrame(tl.raf);
    if (tl.watch) window.clearInterval(tl.watch);
    bench.timeline = null;
    bench.clipPreview?.clear?.();
  };
  function timelineRow(doc, body) {
    const wrap = el("div", { class: "wbdTimelineWrap" });
    const open = bench.timeline?.docKey === doc.docKey;
    const toggle = el("button", { type: "button", class: "wbdChoice" + (open ? " active" : ""), text: open ? "✓ Tijdlijn sluiten" : "🎬 Tijdlijn: animatie en geluid" });
    toggle.addEventListener("click", () => {
      if (bench.timeline?.docKey === doc.docKey) { bench.closeTimeline(); wrap.replaceWith(timelineRow(doc, body)); return; }
      bench.closeTimeline();
      const models = timelineModels();
      bench.timeline = { docKey: doc.docKey, timeMs: 0, speed: 0.5, playing: false, raf: 0, model: models[0]?.value || null,
        clipNames: abilityClipNames(body), clips: [], durationMs: 0, shown: null };
      wrap.replaceWith(timelineRow(doc, body));
    });
    wrap.append(el("div", { class: "wbdInline" }, [toggle]));
    if (!open) return wrap;
    const tl = bench.timeline;
    const panel = el("div", { class: "wbdTimeline" });
    wrap.append(panel);
    // Kaart dicht of andere kaart open = tijdlijn dicht en het lijf weg uit de 3D-view.
    tl.wrap = wrap;
    if (!tl.watch) tl.watch = window.setInterval(() => { if (bench.timeline === tl && !tl.wrap?.isConnected) bench.closeTimeline(); }, 1000);
    // Wat er op de tijdlijn staat (de kaart zoals hij nu is).
    const times = () => {
      const now = bench.doc(doc.docKey)?.body || body;
      const release = Math.max(0, Number(now.releaseMs) || 0);
      const rows = TIMELINE_SOUNDS.map(([moment, refKey, atKey, label]) => {
        const sound = now[refKey] ? bench.doc(now[refKey]) : null;
        const files = Array.isArray(sound?.body?.files) ? sound.body.files : [];
        const fallback = moment === "start" ? 0 : release;
        const at = Number.isFinite(Number(now[atKey])) ? Number(now[atKey]) : fallback;
        return { moment, refKey, atKey, label, sound, files, at, length: files[0] ? soundLength(files[0], draw) : 0 };
      });
      return { now, release, rows };
    };
    const showPreview = () => {
      if (!tl.model) return;
      if (tl.shown === tl.model) return;
      tl.shown = tl.model;
      const started = bench.clipPreview?.set?.({ lookAssetId: tl.model, clipNames: tl.clipNames, timeMs: tl.timeMs,
        onReady: (info) => {
          if (bench.timeline !== tl) return;
          if (!info || info.failed) { setStatus("🎬 Dit lijf kon niet laden.", "error"); return; }
          tl.clips = info.clips || [];
          tl.durationMs = info.durationMs || 0;
          tl.clipName = info.clipName || "";
          drawHead(true);
          draw();
        } });
      if (!started) setStatus("🎬 Geen lijf om te laten zien: zet een model bij 🧍 Lichaam of bij een klasse.", "error");
    };
    // Bovenbalk: lijf, animatie, snelheid, afspelen.
    const modelSelect = el("select", { class: "wbdSelect", title: "Welk lijf je ziet in de 3D-view" },
      timelineModels().map((option) => el("option", { value: option.value, text: option.label })));
    modelSelect.value = tl.model || "";
    modelSelect.addEventListener("change", () => { tl.model = modelSelect.value; tl.shown = null; showPreview(); });
    const clipSelect = el("select", { class: "wbdSelect", title: "Welke animatie (Animatie-namen van deze vaardigheid gaan voor)" });
    clipSelect.addEventListener("change", () => {
      tl.clipNames = [clipSelect.value];
      const info = bench.clipPreview?.update?.({ clipNames: tl.clipNames, timeMs: tl.timeMs });
      if (info) { tl.durationMs = info.durationMs || tl.durationMs; tl.clipName = info.clipName || ""; }
      draw();
    });
    const speedSelect = el("select", { class: "wbdSelect", title: "Afspeelsnelheid" },
      [["0.25", "¼× langzaam"], ["0.5", "½×"], ["1", "1× echt"]].map(([value, text]) => el("option", { value, text })));
    speedSelect.value = String(tl.speed);
    speedSelect.addEventListener("change", () => { tl.speed = Number(speedSelect.value) || 0.5; });
    const playButton = el("button", { type: "button", class: "wbdChoice", text: "▶ Afspelen" });
    const timeLabel = el("span", { class: "wbdMuted wbdTimelineTime", text: "0 ms" });
    panel.append(el("div", { class: "wbdTimelineBar" }, [modelSelect, clipSelect, speedSelect, playButton, timeLabel]));
    // De sporen.
    const lanes = el("div", { class: "wbdTimelineLanes" });
    const head = el("div", { class: "wbdTimelineHead" });
    panel.append(lanes, el("div", { class: "wbdMuted", text: "Klik of sleep op de bovenste balk = afspeelkop. Sleep 💥 of een geluidsbalk om hem te verplaatsen (loslaten = bewaard). ▶ speelt af met geluid." }));
    const totalMs = (state) => Math.max(1000, tl.durationMs || 0, state.release + 200,
      ...state.rows.map((row) => row.files.length ? row.at + row.length + 100 : 0));
    let laneEls = null;
    const pct = (ms, total) => (Math.max(0, ms) / total * 100) + "%";
    const msAt = (clientX, track, total) => {
      const rect = track.getBoundingClientRect();
      return Math.max(0, Math.min(total, Math.round(((clientX - rect.left) / Math.max(1, rect.width)) * total / 10) * 10));
    };
    const drawHead = (pose) => {
      if (!laneEls) return;
      head.style.setProperty("--t", String(Math.max(0, Math.min(1, tl.timeMs / laneEls.total))));
      timeLabel.textContent = Math.round(tl.timeMs) + " ms" + (tl.durationMs ? " / " + tl.durationMs : "");
      if (pose) bench.clipPreview?.update?.({ timeMs: tl.timeMs });
    };
    const save = async (patch, label) => {
      const current = bench.doc(doc.docKey);
      if (!current) return;
      const next = Object.assign(clone(current.body), patch);
      for (const [key, value] of Object.entries(patch)) if (value === null) delete next[key];
      try { await saveDoc("ability", current, next, "Tijdlijn · " + label); } catch {}
    };
    // Sleep iets over de tijdlijn; onMove(ms), onUp(ms).
    const drag = (event, track, total, onMove, onUp) => {
      event.preventDefault();
      const move = (moveEvent) => onMove(msAt(moveEvent.clientX, track, total));
      const up = (upEvent) => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        onUp(msAt(upEvent.clientX, track, total));
      };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      move(event);
    };
    function draw() {
      if (bench.timeline !== tl) return;
      const state = times();
      const total = totalMs(state);
      // Keuzelijst animaties (pas als het lijf geladen is).
      if (tl.clips.length && clipSelect.options.length !== tl.clips.length) {
        clipSelect.replaceChildren(...tl.clips.map((name) => el("option", { value: name, text: "🎞️ " + name })));
      }
      if (tl.clipName) clipSelect.value = tl.clipName;
      lanes.replaceChildren();
      const lane = (label, children, extraClass = "") => {
        const track = el("div", { class: "wbdTimelineTrack " + extraClass }, children);
        lanes.append(el("div", { class: "wbdTimelineLane" }, [el("span", { class: "wbdTimelineLabel", text: label }), track]));
        return track;
      };
      // Liniaal met streepjes per 100 ms.
      const ticks = [];
      for (let ms = 0; ms <= total; ms += 100) {
        ticks.push(el("span", { class: "wbdTimelineTick" + (ms % 500 === 0 ? " big" : ""), style: "left:" + pct(ms, total) }, ms % 500 === 0 ? [el("small", { text: String(ms) })] : []));
      }
      const ruler = lane("⏱️ ms", ticks, "wbdTimelineRuler");
      const anim = lane("🎞️ Animatie", [el("div", { class: "wbdTimelineClip", style: "left:0;width:" + pct(tl.durationMs || total, total),
        text: tl.clipName || (tl.model ? "laden..." : "geen lijf") })]);
      for (const track of [ruler, anim]) {
        track.addEventListener("pointerdown", (event) => {
          stop();
          drag(event, track, total, (ms) => { tl.timeMs = ms; drawHead(true); }, (ms) => { tl.timeMs = ms; drawHead(true); });
        });
      }
      const klap = el("div", { class: "wbdTimelineKlap", style: "left:" + pct(state.release, total), title: "💥 Moment van de klap: " + state.release + " ms" }, [el("span", { text: "💥 " + state.release })]);
      const klapTrack = lane("💥 Klap", [klap]);
      klap.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
        stop();
        drag(event, klapTrack, total, (ms) => { klap.style.left = pct(ms, total); klap.firstChild.textContent = "💥 " + ms; tl.timeMs = ms; drawHead(true); },
          (ms) => { void save({ releaseMs: ms }, "Moment van de klap " + ms + " ms"); });
      });
      for (const row of state.rows) {
        const bar = row.files.length
          ? el("div", { class: "wbdTimelineSound wbdTl-" + row.moment, style: "left:" + pct(row.at, total) + ";width:" + pct(Math.max(40, row.length), total),
            title: docName(row.sound) + " · begint op " + row.at + " ms (" + row.files.length + " varianten)" }, [el("span", { text: docName(row.sound) })])
          : el("div", { class: "wbdMuted wbdTimelineEmpty", text: row.sound ? "geen bestanden" : "geen geluid gekozen" });
        const track = lane(row.label, [bar]);
        if (!row.files.length) continue;
        bar.addEventListener("pointerdown", (event) => {
          event.stopPropagation();
          stop();
          const grab = msAt(event.clientX, track, total) - row.at;
          const startAt = row.at;
          drag(event, track, total, (ms) => { const at = Math.max(0, ms - grab); bar.style.left = pct(at, total); bar.title = at + " ms"; },
            (ms) => {
              const at = Math.max(0, ms - grab);
              if (at !== startAt) void save({ [row.atKey]: at }, row.label + " op " + at + " ms");
              else playSoundAsset(row.files[Math.floor(Math.random() * row.files.length)], row.sound?.body);
            });
        });
      }
      laneEls = { total };
      head.remove();
      lanes.append(head);
      drawHead(false);
    }
    function stop() {
      if (tl.raf) window.cancelAnimationFrame(tl.raf);
      tl.raf = 0;
      tl.playing = false;
      playButton.textContent = "▶ Afspelen";
    }
    playButton.addEventListener("click", () => {
      if (tl.playing) { stop(); return; }
      const state = times();
      const total = totalMs(state);
      if (tl.timeMs >= total - 10) tl.timeMs = 0;
      tl.playing = true;
      playButton.textContent = "⏸ Pauze";
      let last = performance.now();
      const step = (now) => {
        if (bench.timeline !== tl || !tl.playing) return;
        const before = tl.timeMs;
        tl.timeMs = Math.min(total, tl.timeMs + (now - last) * tl.speed);
        last = now;
        for (const row of state.rows) {
          const starts = row.at === 0 ? before === 0 || (before < 0) : before < row.at && tl.timeMs >= row.at;
          if (row.files.length && starts) {
            const audio = playSoundAsset(row.files[Math.floor(Math.random() * row.files.length)], row.sound?.body);
            // Langzaam afspelen = het geluid ook langzamer (zoals een tijdlijn in Blender); 1× = echt.
            if (audio) audio.playbackRate = Math.max(0.25, tl.speed);
          }
        }
        drawHead(true);
        if (tl.timeMs >= total) { stop(); return; }
        tl.raf = window.requestAnimationFrame(step);
      };
      // Een geluid op 0 ms klinkt meteen.
      if (tl.timeMs === 0) step(last);
      else tl.raf = window.requestAnimationFrame(step);
    });
    draw();
    showPreview();
    return wrap;
  }

  function bodyFitRow(doc) {
    const fit = bench.bodyFit && bench.bodyFit.itemKey === doc.docKey ? bench.bodyFit : null;
    const looks = typeof bench.bodyFitLooks === "function" ? bench.bodyFitLooks() : [];
    const wrap = el("div", { class: "wbdBodyFit" });
    if (!looks.length) {
      wrap.append(el("div", { class: "wbdNote", text: "Er is nog geen uiterlijk: zet eerst een model bij Instellingen > Klasse > Uiterlijk." }));
      return fieldRow("bodyFit", BODY_FIT_FIELD, wrap, true);
    }
    const select = el("select", { class: "wbdSelect", title: "Op welk uiterlijk je past" }, looks.map((look) => el("option", { value: look.assetId, text: look.name })));
    select.value = fit?.lookAssetId || bench.bodyFitLook || looks[0].assetId;
    if (!looks.some((look) => look.assetId === select.value)) select.value = looks[0].assetId;
    const go = el("button", { type: "button", class: "wbdChoice" + (fit ? " active" : ""), text: fit ? "✓ Klaar" : "🧍 Passen" });
    go.addEventListener("click", () => {
      bench.bodyFitLook = select.value;
      if (typeof bench.onBodyFit === "function") bench.onBodyFit(fit ? "stop" : "start", select.value);
    });
    select.addEventListener("change", () => {
      bench.bodyFitLook = select.value;
      if (fit && typeof bench.onBodyFit === "function") bench.onBodyFit("start", select.value);
    });
    wrap.append(el("div", { class: "wbdInline" }, [select, go]));
    if (!doc.body?.bodyModelAssetId && !doc.body?.worldModelAssetId) {
      wrap.append(el("div", { class: "wbdNote", text: "Dit item heeft nog geen model: sleep eerst een model op 🧊 Model of 🗡️ Model in de hand." }));
    }
    if (!attachPointForItem(doc.body)) {
      wrap.append(el("div", { class: "wbdNote", text: "Dit item heeft geen wapenhand of andere hand als plek. Kies bij 📍 Waar op het lichaam een punt (anders past het in de rechterhand)." }));
    }
    // U3 (30-11): een harnasstuk buigt mee met het lijf. Geen G/R/T; wel kiezen welke stukken van het lijf weg moeten.
    if (fit && fit.wear) {
      if (fit.failed) wrap.append(el("div", { class: "wbdNote", text: "⚠️ Dit uiterlijk kon niet laden." }));
      else if (!fit.ready) wrap.append(el("div", { class: "wbdNote", text: "Laden…" }));
      else {
        if (fit.noVariant) wrap.append(el("div", { class: "wbdNote", text: "⚠️ Dit lichaam heeft geen eigen versie van dit stuk (zie 🧍 Per lichaam hieronder), dus je ziet het lijf zonder het stuk." }));
        else if (fit.wearMissing) wrap.append(el("div", { class: "wbdNote", text: "⚠️ Dit model buigt niet mee: het heeft geen skelet met dezelfde botnamen als het lijf. Exporteer het stuk samen met het skelet (Selected Objects)." }));
        else wrap.append(el("div", { class: "wbdNote", text: "🦺 Harnasstuk: buigt mee met het lijf. Schuiven of draaien is niet nodig." }));
        const hides = normalizeBodyHides(doc.body?.bodyHides);
        if (fit.parts.length) {
          wrap.append(el("div", { class: "wbdNote", text: "🙈 Verbergt van het lijf (klik aan of uit):" }));
          wrap.append(el("div", { class: "wbdInline", title: "Welke stukken van het lijf weg moeten als je dit draagt" }, fit.parts.map((tag) => {
            const on = hides.includes(tag);
            const button = el("button", { type: "button", class: "wbdChoice" + (on ? " active" : ""), text: (on ? "🙈 " : "") + tag });
            button.addEventListener("click", () => bench.onBodyFit?.("hide", tag));
            return button;
          })));
        } else wrap.append(el("div", { class: "wbdNote", text: "Dit uiterlijk is 1 stuk: er valt niets te verbergen. Knip het lijf in Blender in stukken (Man_Borst, Man_Benen...)." }));
      }
      return fieldRow("bodyFit", BODY_FIT_FIELD, wrap, true);
    }
    if (fit) {
      const target = (value, label) => {
        const button = el("button", { type: "button", class: "wbdChoice" + (fit.target === value ? " active" : ""), text: label });
        button.addEventListener("click", () => bench.onBodyFit?.("target", value));
        return button;
      };
      const pointName = attachPointDef(attachPointForItem(doc.body) || "right_hand")?.name || "";
      // Kevin 26-11: geeft het item licht, dan kun je ook 🔥 de vlam apart verschuiven (G).
      wrap.append(el("div", { class: "wbdInline", title: "Wat G/R/T verschuift" }, [target("item", "🗡️ Item"), target("point", "✋ Punt " + pointName.toLowerCase() + " (alle items)")]
        .concat(doc.body?.light === true ? [target("flame", "🔥 Vlam")] : [])));
      if (fit.failed) wrap.append(el("div", { class: "wbdNote", text: "⚠️ Dit uiterlijk kon niet laden." }));
      else if (!fit.ready) wrap.append(el("div", { class: "wbdNote", text: "Laden…" }));
      else {
        if (fit.bones.length) {
          const bone = el("select", { class: "wbdSelect", title: "Aan welk bot het punt hangt" },
            [el("option", { value: "", text: "Bot: vanzelf" })].concat(fit.bones.map((name) => el("option", { value: name, text: "Bot: " + name }))));
          const lookDoc = bench.docs("player_class").find((entry) => Array.isArray(entry.body?.models) && entry.body.models.includes(fit.lookAssetId));
          const ownBone = lookDoc?.body?.attachPoints?.[fit.lookAssetId]?.[attachPointForItem(doc.body) || "right_hand"]?.bone || "";
          bone.value = fit.bones.includes(ownBone) ? ownBone : "";
          bone.addEventListener("change", () => bench.onBodyFit?.("bone", bone.value));
          wrap.append(bone);
        }
        if (fit.boneMissing) wrap.append(el("div", { class: "wbdNote", text: "⚠️ Geen handbot gevonden: kies hierboven een bot." }));
        wrap.append(el("div", { class: "wbdNote", text: "In de 3D-view: G = schuiven, R = draaien, T = groter/kleiner. Daarna X/Y/Z = langs de rode/groene/blauwe pijl. Klik of Enter = vast, Esc = terug, nog eens Esc = klaar." }));
      }
    }
    return fieldRow("bodyFit", BODY_FIT_FIELD, wrap, true);
  }

  // M2 (Kevin 15-12): kleding per lichaam. Laat per 🧍 Lichaam zien welke versie van dit stuk dat lijf draagt; de game
  // zoekt die zelf op naam (Man_IJzer_Borst → Vrouw_IJzer_Borst), net als hier. Ontbreekt = dat lijf ziet dit stuk niet.
  const BODY_VARIANTS_FIELD = { label: "Per lichaam", ui: { icon: "🧍" },
    help: { waarvoor: "Welke versie van dit kledingstuk elk lichaam (Instellingen > 🧍 Lichamen) draagt. De game zoekt die zelf op naam: Man_IJzer_Borst hoort bij de Man, Vrouw_IJzer_Borst bij de Vrouw.",
      goed: "✓ bij elk lichaam. Het item zelf houdt 1 model (bijv. de Man-versie); de rest wordt gevonden.",
      probleem: "Ontbreekt → importeer het stuk voor dat lichaam met precies de naam die erachter staat. Tot dan ziet dat lichaam dit stuk niet (het lijf eronder blijft zichtbaar)." } };
  function bodyVariantsRow(doc) {
    const bodies = bench.docs("body_type").map((entry) => entry.body || {}).filter((body) => body.modelAssetId)
      .sort((a, b) => String(a.displayName || "").localeCompare(String(b.displayName || "")));
    if (bodies.length < 2) return null;
    const assetId = String(doc.body?.bodyModelAssetId || doc.body?.worldModelAssetId || "");
    if (!assetId) return null;
    const { nameOf, findAssetId } = assetNameIndex(getAssets());
    const name = nameOf(assetId);
    const split = splitBodyName(name, bodies);
    const map = bodyModelsFor(assetId, name, bodies, findAssetId);
    const wrap = el("div", { class: "wbdAnimationProfileRows" });
    if (!split || !map) {
      // Alleen bij kleding melden (een zwaard is voor iedereen hetzelfde).
      if (attachPointForItem(doc.body) !== WEAR_POINT) return null;
      wrap.append(el("div", { class: "wbdNote", text: "Iedereen draagt hetzelfde model: de naam (" + (name || assetId) + ") begint niet met het naamdeel van een lichaam (" + bodies.map((body) => bodyNamePart(body) + "_").join(", ") + ")." }));
      return fieldRow("bodyVariants", BODY_VARIANTS_FIELD, wrap, true);
    }
    for (const body of split.bodies) {
      const found = map[body.modelAssetId];
      const wanted = bodyNamePart(body) + split.rest;
      wrap.append(el("div", { class: "wbdAnimationProfileRow" }, [
        el("span", { class: "wbdAnimationProfileState", text: "🧍 " + (body.displayName || bodyNamePart(body)) }),
        el("span", { class: "wbdMuted", text: found ? "✓ " + (nameOf(found) || wanted) : "⚠️ ontbreekt (" + wanted + ")" })
      ]));
    }
    return fieldRow("bodyVariants", BODY_VARIANTS_FIELD, wrap, true);
  }

  function lootControl(field, value, onChange) {
    const rows = Array.isArray(value) ? value.map((entry) => Object.assign({}, entry)) : [];
    const wrap = el("div", { class: "wbdLoot" });
    const commit = () => onChange(rows.length ? rows.map((entry) => Object.assign({}, entry)) : null);
    rows.forEach((entry, index) => {
      const ref = entry.itemRef || entry.tableRef || entry.currencyRef || "";
      const target = bench.doc(ref);
      const slot = dropSlot({
        value: ref, filled: Boolean(ref), icon: entry.tableRef ? "🎁" : entry.currencyRef ? "🪙" : "🎒", name: target ? docName(target) : ref,
        thumbPath: docThumbPath(target), emptyText: "Sleep item",
        accepts: (transfer) => Array.from(transfer.types || []).includes(DOC_MIME),
        onDrop: (transfer) => {
          const docKey = transfer.getData(DOC_MIME);
          delete entry.itemRef; delete entry.tableRef; delete entry.currencyRef;
          if (docKey.startsWith("item_definition:")) entry.itemRef = docKey;
          else if (docKey.startsWith("loot_table:")) entry.tableRef = docKey;
          // Fase 8: geld uit een loottabel.
          else if (docKey.startsWith("currency:")) entry.currencyRef = docKey;
          else { setStatus("Sleep een item, een valuta of een loottabel.", "error"); return; }
          commit();
        },
        onClear: null,
        pickerOptions: bench.docs("item_definition").map((doc) => ({ value: doc.docKey, label: "🎒 " + docName(doc) }))
          .concat(bench.docs("currency").map((doc) => ({ value: doc.docKey, label: "🪙 " + docName(doc) })))
          .concat(bench.docs("loot_table").map((doc) => ({ value: doc.docKey, label: "🎁 " + docName(doc) }))),
        onPick: (docKey) => {
          delete entry.itemRef; delete entry.tableRef; delete entry.currencyRef;
          if (docKey.startsWith("loot_table:")) entry.tableRef = docKey;
          else if (docKey.startsWith("currency:")) entry.currencyRef = docKey;
          else entry.itemRef = docKey;
          commit();
        }
      });
      const chanceField = { type: "integer", min: 1, max: 10000, ui: { step: 100, unit: "%", scale: 100 } };
      const chance = sliderControl(chanceField, entry.chanceBp ?? 10000, (next) => { entry.chanceBp = Math.max(1, next || 1); commit(); });
      const qty = (key) => {
        const input = el("input", { type: "number", min: 1, max: 9999, step: 1, class: "wbdQty", title: key === "minQty" ? "Minimaal" : "Maximaal" });
        input.value = String(entry[key] ?? 1);
        input.addEventListener("change", () => { entry[key] = Math.max(1, Math.round(Number(input.value) || 1)); commit(); });
        return input;
      };
      const remove = el("button", { type: "button", class: "wbdMini", title: "Regel weg", text: "✕" });
      remove.addEventListener("click", () => { rows.splice(index, 1); commit(); });
      wrap.append(el("div", { class: "wbdLootRow" }, [slot, el("div", { class: "wbdLootChance", title: "Kans" }, ["🎲", chance]), el("div", { class: "wbdLootQty", title: "Aantal" }, ["🔢", qty("minQty"), "–", qty("maxQty")]), remove]));
    });
    // Fase 8 herstel (Kevin 12-11): ook het lege ➕-vak neemt een valuta aan (slepen én kiezen in de lijst),
    // net als een bestaande regel. Eerst kon geld alleen via een omweg in de loottabel.
    const add = dropSlot({
      filled: false, icon: "➕", name: "", emptyText: "Sleep een item, valuta of loottabel hier om een regel toe te voegen",
      accepts: (transfer) => Array.from(transfer.types || []).includes(DOC_MIME),
      onDrop: (transfer) => {
        const docKey = transfer.getData(DOC_MIME);
        const entry = { chanceBp: 10000, minQty: 1, maxQty: 1 };
        if (docKey.startsWith("item_definition:")) entry.itemRef = docKey;
        else if (docKey.startsWith("loot_table:")) entry.tableRef = docKey;
        else if (docKey.startsWith("currency:")) entry.currencyRef = docKey;
        else { setStatus("Sleep een item, een valuta of een loottabel.", "error"); return; }
        rows.push(entry); commit();
      },
      pickerOptions: bench.docs("item_definition").map((doc) => ({ value: doc.docKey, label: "🎒 " + docName(doc) }))
        .concat(bench.docs("currency").map((doc) => ({ value: doc.docKey, label: "🪙 " + docName(doc) })))
        .concat(bench.docs("loot_table").map((doc) => ({ value: doc.docKey, label: "🎁 " + docName(doc) }))),
      onPick: (docKey) => {
        const entry = { chanceBp: 10000, minQty: 1, maxQty: 1 };
        if (docKey.startsWith("loot_table:")) entry.tableRef = docKey;
        else if (docKey.startsWith("currency:")) entry.currencyRef = docKey;
        else entry.itemRef = docKey;
        rows.push(entry); commit();
      }
    });
    add.classList.add("wbdSlotAdd");
    wrap.append(add);
    return wrap;
  }

  // Ombouw stap 2: de instellingen van een vlak, per soort uit het schema (field.soorten).
  // Geeft gewone veldrijen terug (zelfde breedte en ⓘ-plek als de andere velden): main in beeld, extra onder ⚙️ meer.
  function areaSettingsRows(field, body, onChange) {
    const soort = areaSoort(body);
    const specs = field.soorten?.[soort]?.fields || {};
    const current = Object.assign({}, body.settings || {});
    const rows = { main: [], extra: [] };
    const set = (key, next) => {
      if (emptyValue(next)) delete current[key]; else current[key] = next;
      onChange(Object.keys(current).length ? Object.assign({}, current) : null);
    };
    for (const [key, spec] of Object.entries(specs)) {
      if (spec.type === "json") continue;
      const value = current[key];
      const asField = { type: spec.type, label: spec.label, min: spec.min, max: spec.max, default: spec.default, help: spec.help,
        ui: { icon: spec.icon, step: spec.step, range: spec.range } };
      let input;
      if (spec.type === "number") input = sliderControl(asField, value ?? spec.default, (next) => set(key, next));
      else if (spec.type === "boolean") input = toggleControl(asField, value, (next) => set(key, next === spec.default ? null : next));
      else if (spec.type === "select") {
        const choice = Object.assign({}, asField, { options: spec.options.map((option) => option.value),
          optionLabels: Object.fromEntries(spec.options.map((option) => [option.value, option.label])),
          optionIcons: spec.options.some((option) => option.icon) ? Object.fromEntries(spec.options.map((option) => [option.value, option.icon || "•"])) : undefined });
        input = selectControl(choice, value ?? spec.default, body, (next) => set(key, next));
      } else if (spec.type === "color") {
        input = el("input", { type: "color", class: "wbdColor" });
        input.value = value || spec.default || "#888888";
        input.addEventListener("change", () => set(key, input.value));
      } else if (spec.type === "asset") input = assetControl(Object.assign({}, asField, { assetType: "image" }), value, (next) => set(key, next));
      else if (spec.type === "ref") input = refControl(Object.assign({}, asField, { refKind: spec.refKind }), value || null, (next) => set(key, next));
      else if (spec.type === "assetList") {
        input = assetListControl(Array.isArray(value) ? value : [], current.sourceScaleMultipliers || {}, (next, scales) => {
          if (next.length) current[key] = next; else delete current[key];
          const kept = Object.fromEntries(Object.entries(scales || {}).filter(([id, scale]) => next.includes(id) && scale !== 1));
          if (Object.keys(kept).length) current.sourceScaleMultipliers = kept; else delete current.sourceScaleMultipliers;
          onChange(Object.keys(current).length ? Object.assign({}, current) : null);
        });
      }
      else {
        input = el("input", { type: "text", class: "wbdText", maxlength: spec.maxLength || 120 });
        input.value = emptyValue(value) ? "" : String(value);
        input.placeholder = emptyValue(spec.default) ? "" : String(spec.default);
        input.addEventListener("change", () => set(key, input.value.trim() || null));
      }
      (spec.more ? rows.extra : rows.main).push(fieldRow(key, asField, input, spec.type === "assetList"));
    }
    return rows;
  }

  // Meerdere modellen in één vak (begroeiing): slepen om toe te voegen, ✕ om weg te halen,
  // en per model een maat-slider (begint een model te groot, schuif hem kleiner).
  function assetListControl(ids, scales, onChange) {
    const list = ids.slice();
    const sizes = Object.assign({}, scales || {});
    const wrap = el("div", { class: "wbdAssetList" });
    const sizeField = { type: "number", min: 0.01, max: 100, ui: { step: 0.05, range: [0.05, 3] } };
    list.forEach((id, index) => {
      const slot = createAssetPicker({ getAssets: () => getAssets().filter((asset) => asset.id === id || !list.includes(asset.id)),
        value: id, assetTypes: ["model"], label: "Model voor begroeiing", onError: (message) => setStatus(message, "error"),
        onChange: (next) => {
          if (!next) list.splice(index, 1);
          else { list[index] = next; sizes[next] = sizes[id] ?? 1; }
          if (next !== id) delete sizes[id];
          onChange(list, sizes);
        } });
      const size = sliderControl(sizeField, sizes[id] ?? 1, (next) => { sizes[id] = next || 1; onChange(list, sizes); });
      wrap.append(el("div", { class: "wbdAssetListItem", title: "Maat van dit model (1 = normaal)" }, [slot, el("span", { class: "wbdNote", text: "📏 maat" }), size]));
    });
    const add = createAssetPicker({ getAssets: () => getAssets().filter((asset) => !list.includes(asset.id)), assetTypes: ["model"],
      label: "Model toevoegen", placeholder: "Kies of sleep een model…", allowClear: false,
      onError: (message) => setStatus(message, "error"), onChange: (id) => { if (id && !list.includes(id)) onChange(list.concat([id]), sizes); } });
    add.classList.add("wbdSlotAdd");
    wrap.append(add);
    return wrap;
  }

  // U2b (Kevin 2-12): een lijstje kleuren (huidkleuren, haarkleuren). Klik een vakje om de kleur te wijzigen, ✕ haalt hem
  // weg, ➕ voegt een kleur toe.
  function colorListControl(field, value, onChange) {
    const list = Array.isArray(value) ? value.slice() : [];
    const wrap = el("div", { class: "wbdColorList" });
    const save = (next) => onChange(next.length ? next : null);
    list.forEach((color, index) => {
      const input = el("input", { type: "color", class: "wbdColor", title: "Klik om deze kleur te wijzigen" });
      input.value = color;
      input.addEventListener("change", () => {
        const next = list.slice();
        next[index] = input.value.toLowerCase();
        save(Array.from(new Set(next)));
      });
      const remove = el("button", { type: "button", class: "wbdColorRemove", title: "Kleur weghalen", text: "✕" });
      remove.addEventListener("click", () => save(list.filter((_, at) => at !== index)));
      wrap.append(el("span", { class: "wbdColorItem" }, [input, remove]));
    });
    if (list.length < (field.maxItems || 12)) {
      const add = el("button", { type: "button", class: "wbdMini wbdColorAdd", title: "Kleur toevoegen", text: "➕ kleur" });
      add.addEventListener("click", () => {
        const fresh = ["#f1c9a5", "#d9a47a", "#b07850", "#7a4e30", "#4a2e1c", "#e8d08a", "#8a5a30", "#2a2018", "#b04020", "#a0a0a0"].find((color) => !list.includes(color)) || "#888888";
        save(list.concat([fresh]));
      });
      wrap.append(add);
    }
    return wrap;
  }

  // Fase 6: de XP-grafiek. Links level 1, rechts het hoogste level; de hoogte van de lijn = hoeveel XP dat level kost.
  // Sleep een punt, klik op een lege plek voor een nieuw punt, dubbelklik (of ✕) haalt een punt weg.
  // Zonder punten geldt overal "XP per level": dat zie je als stippellijn.
  function curveControl(field, value, body, onChange) {
    const project = bench.spec("project_settings")?.fields || {};
    const maxLevel = Math.max(2, Number(body.maxLevel) || Number(project.maxLevel?.default) || 50);
    const flat = Math.max(1, Number(body.xpPerLevel) || Number(project.xpPerLevel?.default) || 100);
    const own = Array.isArray(value) && value.length >= 2;
    let points = own ? cleanXpCurve(value, maxLevel) : [[1, flat], [maxLevel, flat]];
    const W = 320; const H = 170; const L = 44; const R = 10; const T = 10; const B = 22;
    const nice = (amount) => { const base = Math.pow(10, Math.floor(Math.log10(Math.max(10, amount)))); return Math.ceil(amount / base) * base; };
    let top = nice(Math.max(200, ...points.map((point) => point[1])) * 1.3);
    const xOf = (level) => L + (W - L - R) * (level - 1) / (maxLevel - 1);
    const yOf = (cost) => H - B - (H - T - B) * Math.min(1, cost / top);
    const levelAt = (x) => Math.max(1, Math.min(maxLevel, Math.round(1 + (x - L) / (W - L - R) * (maxLevel - 1))));
    const costAt = (y) => { const raw = (H - B - y) / (H - T - B) * top; const step = top > 2000 ? 50 : 10; return Math.max(step, Math.min(top, Math.round(raw / step) * step)); };
    const svgEl = (tag, attrs) => { const node = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, String(val)); return node; };
    const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, class: "wbdCurve", role: "img", "aria-label": "XP-grafiek" });
    const summary = el("div", { class: "wbdNote wbdCurveSum" });
    const list = el("div", { class: "wbdCurveList" });
    const number = (amount) => Math.round(amount).toLocaleString("nl-NL");
    const save = () => onChange(points.map((point) => [point[0], point[1]]));
    let drag = null;
    const toLocal = (event) => { const box = svg.getBoundingClientRect(); return { x: (event.clientX - box.left) / Math.max(1, box.width) * W, y: (event.clientY - box.top) / Math.max(1, box.height) * H }; };
    const draw = () => {
      svg.replaceChildren();
      for (let step = 0; step <= 4; step += 1) {
        const cost = top * step / 4;
        svg.append(svgEl("line", { x1: L, x2: W - R, y1: yOf(cost), y2: yOf(cost), class: "wbdCurveGrid" }));
        const label = svgEl("text", { x: L - 5, y: yOf(cost) + 3, class: "wbdCurveText", "text-anchor": "end" });
        label.textContent = number(cost);
        svg.append(label);
      }
      for (const level of Array.from(new Set([1, Math.round(maxLevel / 4), Math.round(maxLevel / 2), Math.round(maxLevel * 3 / 4), maxLevel])).filter((entry) => entry >= 1)) {
        const label = svgEl("text", { x: xOf(level), y: H - 7, class: "wbdCurveText", "text-anchor": "middle" });
        label.textContent = "Lv " + level;
        svg.append(label);
      }
      const path = [[1, xpCostAt(points, 1, flat)]].concat(points, [[maxLevel, xpCostAt(points, maxLevel, flat)]]);
      svg.append(svgEl("polyline", { points: path.map((point) => xOf(point[0]).toFixed(1) + "," + yOf(point[1]).toFixed(1)).join(" "), class: "wbdCurveLine" + (own || drag ? "" : " wbdCurveGhost") }));
      points.forEach((point, index) => {
        const dot = svgEl("circle", { cx: xOf(point[0]), cy: yOf(point[1]), r: 6, class: "wbdCurveDot", "data-index": index });
        const title = svgEl("title", {});
        title.textContent = "Level " + point[0] + " kost " + number(point[1]) + " XP. Slepen = aanpassen, dubbelklik = weg.";
        dot.append(title);
        svg.append(dot);
      });
      const totals = xpTotals(points, maxLevel, flat);
      const marks = Array.from(new Set([2, Math.min(maxLevel, 10), Math.round(maxLevel / 2), maxLevel])).filter((level) => level >= 2 && level <= maxLevel).sort((a, b) => a - b);
      summary.textContent = (own ? "" : "Nog geen eigen punten: overal " + number(flat) + " XP per level. Sleep een punt om te beginnen. ")
        + "In totaal: " + marks.map((level) => "level " + level + " na " + number(totals[level]) + " XP").join(" · ") + ".";
    };
    const drawList = () => {
      list.replaceChildren();
      points.forEach((point, index) => {
        const level = el("input", { type: "number", class: "wbdQty", min: 1, max: maxLevel, step: 1, value: point[0], title: "Level" });
        const cost = el("input", { type: "number", class: "wbdNumber wbdCurveCost", min: 1, max: field.max, step: 10, value: point[1], title: "XP die dit level kost" });
        const remove = el("button", { type: "button", class: "wbdMini", text: "✕", title: "Punt weghalen", disabled: points.length <= 2 });
        const commit = () => {
          points[index] = [Math.max(1, Math.min(maxLevel, Math.round(Number(level.value) || point[0]))), Math.max(1, Math.min(field.max, Math.round(Number(cost.value) || point[1])))];
          points = cleanXpCurve(points, maxLevel);
          if (points.length < 2) points = [[1, points[0]?.[1] || flat], [maxLevel, points[0]?.[1] || flat]];
          save();
        };
        level.addEventListener("change", commit);
        cost.addEventListener("change", commit);
        remove.addEventListener("click", () => { if (points.length <= 2) return; points.splice(index, 1); save(); });
        list.append(el("label", { class: "wbdCurveRow" }, [el("span", { class: "wbdMuted", text: "Level" }), level, el("span", { class: "wbdMuted", text: "kost" }), cost, el("span", { class: "wbdMuted", text: "XP" }), remove]));
      });
    };
    svg.addEventListener("pointerdown", (event) => {
      const at = toLocal(event);
      const index = event.target?.dataset?.index;
      if (index !== undefined) drag = { index: Number(index), moved: false };
      else if (points.length < field.maxItems && at.x >= L - 4 && at.x <= W - R + 4 && at.y >= T - 4 && at.y <= H - B + 4) {
        // Klik op een lege plek: een nieuw punt (op een level waar nog geen punt staat), meteen te verslepen.
        const level = levelAt(at.x);
        if (points.some((point) => point[0] === level)) return;
        points.push([level, costAt(at.y)]);
        points.sort((a, b) => a[0] - b[0]);
        drag = { index: points.findIndex((point) => point[0] === level), moved: true };
      } else return;
      event.preventDefault();
      try { svg.setPointerCapture(event.pointerId); } catch {}
      draw();
    });
    svg.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const at = toLocal(event);
      const before = points[drag.index - 1];
      const after = points[drag.index + 1];
      const level = Math.max(before ? before[0] + 1 : 1, Math.min(after ? after[0] - 1 : maxLevel, levelAt(at.x)));
      points[drag.index] = [level, costAt(at.y)];
      drag.moved = true;
      draw();
    });
    const drop = () => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      if (moved) save(); else draw();
    };
    svg.addEventListener("pointerup", drop);
    svg.addEventListener("pointercancel", drop);
    svg.addEventListener("dblclick", (event) => {
      const index = event.target?.dataset?.index;
      if (index === undefined || points.length <= 2) return;
      points.splice(Number(index), 1);
      save();
    });
    draw();
    if (own) drawList();
    const reset = el("button", { type: "button", class: "wbdMoreToggle", text: "↺ Terug naar een rechte lijn", title: "Haalt de punten weg; dan geldt overal weer XP per level." });
    reset.addEventListener("click", () => onChange(null));
    return el("div", { class: "wbdCurveBox" }, [svg, summary, own ? list : null, own ? reset : null]);
  }

  function control(key, field, body, isNew, onChange) {
    const value = body[key];
    const type = field.ui?.control;
    const rememberTypedDraft = (next) => {
      if (!isNew || !bench.draft || bench.draft.body !== body) return;
      if (emptyValue(next)) delete body[key]; else body[key] = next;
    };
    if (type === "slider") return sliderControl(field, value, onChange);
    if (type === "toggle") return toggleControl(field, value, onChange);
    if (type === "select") return selectControl(field, value, body, onChange);
    if (type === "asset") return assetControl(field, value, onChange);
    if (type === "ref") return refControl(field, value, onChange);
    if (type === "loot") return lootControl(field, value, onChange);
    if (type === "refList") return refListControl(field, value, onChange);
    if (type === "assetList" && field.assetType === "audio") return soundListControl(field, value, body, onChange);
    if (type === "assetList") return modelListControl(field, value, onChange);
    if (type === "animationProfiles") return animationProfilesControl(field, value, body, onChange);
    if (type === "attachPoints") return attachPointsControl(field, value, body, onChange);
    if (type === "color") {
      const input = el("input", { type: "color", class: "wbdColor" });
      input.value = emptyValue(value) ? (field.default || "#888888") : value;
      input.addEventListener("input", () => { if (onChange.preview) onChange.preview(input.value); });
      input.addEventListener("change", () => onChange(input.value));
      return input;
    }
    if (type === "colorList") return colorListControl(field, value, onChange);
    if (type === "tags") {
      const input = el("input", { type: "text", class: "wbdText", placeholder: "label, label" });
      input.value = Array.isArray(value) ? value.join(", ") : "";
      input.addEventListener("input", () => rememberTypedDraft(Array.from(new Set(input.value.split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean)))));
      input.addEventListener("change", () => {
        const tags = Array.from(new Set(input.value.split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean)));
        onChange(tags.length ? tags : null);
      });
      return input;
    }
    if (type === "curve") return curveControl(field, value, body, onChange);
    if (type === "route") return routeControl(field, value, body, onChange);
    if (type === "points") {
      const count = Array.isArray(value) ? value.length : 0;
      const what = field.type === "linkList" ? " lijnen" : " punten";
      return el("span", { class: "wbdNote", text: count ? count + what + " (tekenen in de 3D-view)" : "Teken in de 3D-view" });
    }
    // 5-11: een langere tekst (bijv. het verhaal van een quest) in een vak met meerdere regels.
    if (field.ui?.multiline) {
      const area = el("textarea", { class: "wbdText wbdTextArea", rows: 4, maxlength: field.maxLength || 1000 });
      area.value = emptyValue(value) ? "" : String(value);
      area.addEventListener("input", () => rememberTypedDraft(area.value));
      area.addEventListener("change", () => onChange(area.value.trim() || null));
      return area;
    }
    const input = el("input", { type: "text", class: "wbdText", maxlength: field.maxLength || 200 });
    input.value = emptyValue(value) ? "" : String(value);
    if (type === "id" && !isNew) input.disabled = true;
    // Kevin 21-12: 📁 Map: de mappen die er al zijn als keuzelijst (typen mag ook).
    if (field.ui?.folderOf) {
      const listId = "wbdFolders-" + field.ui.folderOf;
      const options = el("datalist", { id: listId }, docFolders(field.ui.folderOf).map((folder) => el("option", { value: folder })));
      input.setAttribute("list", listId);
      return el("span", { class: "wbdFolderInput" }, [input, options]);
    }
    input.addEventListener("input", () => rememberTypedDraft(input.value));
    input.addEventListener("change", () => onChange(input.value.trim() || null));
    if (field.ui?.clipPicker) return clipPickerControl(input, value, onChange);
    return input;
  }

  // Kevin 30-11: Animatie-namen kiezen zonder Blender te openen. Knoppen met alle animaties van de uiterlijken van alle
  // klassen, zonder het begin van de naam ("Man_Attack" wordt "Attack", zodat het voor elk lijf werkt). Klik = erbij of eraf.
  function clipPickerControl(input, value, onChange) {
    const names = [];
    for (const doc of bench.docs("player_class")) {
      for (const assetId of Array.isArray(doc.body?.models) ? doc.body.models : []) {
        const asset = getAssets().find((entry) => entry.id === assetId) || null;
        const animations = Array.isArray(asset?.metadata?.animations) ? asset.metadata.animations : (asset?.animations || []);
        for (const entry of animations) {
          const full = String(typeof entry === "string" ? entry : entry?.name || "").trim();
          const short = full.split(/[_\s|]+/).filter(Boolean).pop() || "";
          if (short && !names.includes(short)) names.push(short);
        }
      }
    }
    const chosen = String(value || "").split(",").map((name) => name.trim()).filter(Boolean);
    const wrap = el("div", { class: "wbdClipPicker" }, [input]);
    if (!names.length) {
      wrap.append(el("div", { class: "wbdNote", text: "Nog geen animaties: zet eerst een model bij Klasse > Uiterlijk." }));
      return wrap;
    }
    wrap.append(el("div", { class: "wbdInline", title: "Klik = erbij of eraf (meerdere = om de beurt)" }, names.map((name) => {
      const on = chosen.some((entry) => entry.toLowerCase() === name.toLowerCase());
      const button = el("button", { type: "button", class: "wbdChoice" + (on ? " active" : ""), text: (on ? "🎞️ " : "") + name });
      button.addEventListener("click", () => {
        const next = on ? chosen.filter((entry) => entry.toLowerCase() !== name.toLowerCase()) : chosen.concat([name]);
        onChange(next.length ? next.join(", ") : null);
      });
      return button;
    })));
    return wrap;
  }

  // Quest (5-11): het paneel is de kaart van de quest (naam, beloning, verhaal). Hoe hij werkt staat hier als één korte
  // samenvatting met één knop; start, voorwaarden en stappen stel je in de Quest Builder in.
  const START_SHORT = { npc: "bij een NPC", item: "item lezen", area: "gebied in", auto: "vanzelf" };
  function questSummary(body, doc) {
    if (!doc) return el("span", { class: "wbdNote", text: "Eerst ✓ Maken, dan stel je in de Quest Builder in hoe hij start en wat de speler moet doen." });
    const nameOf = (ref) => { const target = ref ? bench.doc(ref) : null; return target ? docName(target) : String(ref || "…").replace(/^[a-z_]+:/, ""); };
    const refExists = (ref) => { const target = bench.doc(ref); return Boolean(target) && !target.archived && (target.kind !== "area" || target.body?.soort === "questgebied"); };
    const mode = questStartMode(body);
    const start = body.start || {};
    const who = mode === "npc" ? body.giverRef : mode === "item" ? start.itemRef : mode === "area" ? start.areaRef : null;
    const rules = Array.isArray(start.rules) ? start.rules : [];
    const need = rules.map((rule) => requirementText(rule, nameOf));
    if (body.previousQuestRef) need.unshift("na " + nameOf(body.previousQuestRef));
    const startLine = QUEST_START_MODES[mode].icon + " Start: " + START_SHORT[mode] + (who ? " (" + nameOf(who) + ")" : "")
      + " · " + (need.length ? (rules.length > 1 ? (start.match === "any" ? "OF: " : "EN: ") : "") + need.join(", ") : "iedereen mag");
    const own = hasOwnSteps(body);
    const count = (kind) => body.steps.filter((step) => step?.kind === kind).length;
    const spawnCount = Array.isArray(body.spawns) ? body.spawns.length : 0;
    const stepsLine = own ? "🪜 " + count("step") + " stap(pen) · 🏁 " + count("end") + " einde(s)" + (spawnCount ? " · 👾 " + spawnCount + " verschijning(en)" : "")
      : "🪜 Snelle quest: " + objectiveText(stepsFromSimple(body)[0].objectives[0], nameOf);
    const maxLevel = bench.docs("project_settings")[0]?.body?.maxLevel || 50;
    const startIssues = questStartIssues(body, { refExists, refLabel: nameOf, selfRef: doc.docKey, maxLevel }).length;
    const issues = startIssues + (own ? questGraphIssues(body.steps, { refExists, partyLeave: body.partyLeave, spawns: body.spawns }).length : 0);
    const button = el("button", { type: "button", class: "wbdPrimary", text: "📜 Quest Builder" });
    button.addEventListener("click", () => openQuestBuilder(bench, doc.docKey, { setStatus, tab: startIssues ? "start" : "stappen" }));
    return el("div", { class: "wbdQuestSteps" }, [
      el("div", { class: "wbdQuestLines" }, [
        el("span", { class: "wbdNote", text: startLine }),
        el("span", { class: "wbdNote", text: stepsLine }),
        el("span", { class: "wbdNote", text: issues ? "⚠️ " + issues + (issues === 1 ? " melding" : " meldingen") : "✅ Quest-check OK" })
      ]),
      button
    ]);
  }
  const QUEST_SUMMARY_FIELD = { label: "Zo werkt hij", ui: { icon: "📜", control: "questSteps" },
    help: { waarvoor: "Hoe de quest start, wie hem mag doen en wat de speler moet doen.", goed: "Klik 📜 Quest Builder: tab 🚪 Start, 🪜 Stappen, 👾 Verschijnen en 🧪 Testen.", probleem: "⚠️ melding → open de Quest Builder; de tab 🧪 Testen zegt wat er mis is." } };
  bench.refControl = refControl;
  bench.refListControl = refListControl;

  // ---------- het paneel dat zichzelf tekent ----------

  // Tekent één document (of een nieuw document) uit het schema. Bestaande documenten slaan elke wijziging
  // meteen op (realtime, met Ctrl+Z); een nieuw document heeft een ✓ Maken-knop.
  // only = alleen deze velden; bare = zonder kop en knoppen (de Quest Builder tekent zo een paar velden in zijn eigen tab);
  // onSaved = na opslaan dit doen in plaats van dit formulier opnieuw tekenen.
  bench.renderForm = function renderForm(host, { kind, docKey = null, title = null, onDone = null, place = null, onPreview = null, skip = [], only = null, bare = false, onSaved = null, labels = null } = {}) {
    const spec = bench.spec(kind);
    host.replaceChildren();
    if (!spec) { host.append(el("div", { class: "wbdEmpty", text: "Onbekende soort." })); return; }
    const doc = docKey ? bench.doc(docKey) : (spec.singleton ? bench.docs(kind)[0] || null : null);
    const isNew = !doc;
    // Een nieuw document onthoudt zijn invoer in bench.draft tot ✓ Maken of ✕ Annuleren.
    if (isNew && (!bench.draft || bench.draft.kind !== kind)) {
      const start = {};
      for (const [key, field] of Object.entries(spec.fields)) if (!emptyValue(field.default)) start[key] = clone(field.default);
      // De editor kan een nieuwe kaart een plek geven (bijv. kant B van een doorgang in de 🏠 Binnen-zone).
      if (typeof bench.onNewDraft === "function") { try { bench.onNewDraft(kind, start); } catch {} }
      bench.draft = { kind, body: start, idTouched: false };
    }
    const body = isNew ? bench.draft.body : clone(doc.body);
    if (kind === "ability" && bench.timeline && bench.timeline.docKey !== doc?.docKey) bench.closeTimeline();
    // Camera-keuze (19-11): camera-afstand en -hoek stonden vroeger op de kaart Wereld. Toon (en bewaar bij de
    // volgende wijziging) die oude waarde op Project, zodat de editor hetzelfde laat zien als de game.
    if (kind === "project_settings") {
      const oldWorld = bench.docs("world_settings")[0]?.body || null;
      for (const key of ["cameraDistance", "cameraPitch"]) {
        if (emptyValue(body[key]) && oldWorld && !emptyValue(oldWorld[key])) body[key] = oldWorld[key];
      }
    }
    const where = place || spec.place;
    const head = el("div", { class: "wbdHead" }, [
      el("span", { class: "wbdHeadIcon", text: kind === "area" ? (spec.fields.soort.optionIcons?.[areaSoort(body)] || spec.icon) : spec.icon }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: isNew ? "Nieuw: " + spec.label : spec.label }), el("div", { class: "wbdHeadName", text: title || (isNew ? "" : docName(doc)) })])
    ]);
    if (doc?.archived) head.append(el("span", { class: "wbdBadge", text: "gearchiveerd" }));
    if (!bare) host.append(head);

    const visible = el("div", { class: "wbdFields" });
    const more = el("div", { class: "wbdFields wbdMore", hidden: true });
    const viewportOnly = [];
    // Healing (2-11): velden met ui.group staan samen in een uitklapblok op de plek van het eerste veld (bijv. "💚 Genezen").
    const groups = new Map();
    const groupBox = (name) => {
      let entry = groups.get(name);
      if (entry) return entry;
      const open = Boolean(bench.groupOpen && bench.groupOpen[name]);
      const fields = el("div", { class: "wbdFields wbdGroupFields", hidden: !open });
      const toggle = el("button", { type: "button", class: "wbdMoreToggle wbdGroupToggle", "aria-expanded": String(open) });
      toggle.addEventListener("click", () => {
        fields.hidden = !fields.hidden;
        toggle.setAttribute("aria-expanded", String(!fields.hidden));
        bench.groupOpen = Object.assign({}, bench.groupOpen || {}, { [name]: !fields.hidden });
        toggle.textContent = (fields.hidden ? "▸ " : "▾ ") + name + " (" + fields.childElementCount + ")";
      });
      const head = el("div", { class: "wbdGroupHead" }, [toggle]);
      entry = { fields, toggle, head };
      groups.set(name, entry);
      visible.append(el("div", { class: "wbdGroup" }, [head, fields]));
      return entry;
    };
    // ui.when: { key, is: [...] } = alleen tonen als dat andere veld zo staat (bijv. Geneest alleen bij soort Genezen).
    // ui.when.also: nog een voorwaarde erbij (bijv. Vliegroute: alleen als Vliegt aan staat én Hoe = Een route).
    const whenHolds = (when) => {
      if (!when) return true;
      // Een pad (bijv. "start.mode") kijkt in een object-veld; fallback = de waarde als het leeg is.
      const value = String(when.key).split(".").reduce((part, name) => (part && typeof part === "object" ? part[name] : undefined), body);
      const current = emptyValue(value) ? (when.fallback !== undefined ? when.fallback : spec.fields[when.key]?.default) : value;
      return when.is.includes(current) && whenHolds(when.also);
    };
    const shownWhen = (field) => {
      // ui.hideWhen: weg zodra dat andere veld gevuld is (snelle questvelden zodra de quest eigen stappen heeft).
      if (field.ui?.hideWhen && !emptyValue(body[field.ui.hideWhen])) return false;
      // M4: Gezicht, Kapsel, Baard en de kleuren alleen als er iets te kiezen is.
      const from = String(field.ui?.optionsFrom || "");
      if ((from.startsWith("look:") || from.startsWith("lookColors:")) && !dynamicOptions(field, body).length) return false;
      return whenHolds(field.ui?.when);
    };
    for (const [key, field] of Object.entries(spec.fields)) {
      if (field.ui?.place === "viewport") { viewportOnly.push([key, field]); continue; }
      if (field.ui?.place !== where) continue;
      // Kevin 30-11: oude velden die alleen nog bestaan zodat opgeslagen kaarten geldig blijven.
      if (field.ui?.retired || field.ui?.timeline) continue;
      // Kevin 22-12: de ID is voor de database; bij een nieuwe kaart maakt ✓ Maken hem zelf (niet invullen).
      if (isNew && key === spec.idField) continue;
      if (skip.includes(key) || (only && !only.includes(key))) continue;
      if (kind === "area" && field.ui?.soorten && !field.ui.soorten.includes(areaSoort(body))) continue;
      if (!shownWhen(field)) continue;
      const onChange = async (next) => {
        // Ombouw stap 2: soort wisselen houdt de punten; de instellingen van de oude soort gaan weg.
        if (kind === "area" && key === "soort") {
          if (!isNew && areaSoort(body) === "pad" && next !== "pad") {
            setStatus("Een Weg is een vast wegennet en kan geen ander vlak worden.", "error");
            rerender();
            return;
          }
          const converted = convertAreaSoort(body, next || "deelgebied");
          for (const old of Object.keys(body)) delete body[old];
          Object.assign(body, converted);
          if (isNew) { rerender(); return; }
          try { await saveDoc(kind, doc, body, "Vlak · soort " + (field.optionLabels?.[next] || next)); } catch {}
          rerender();
          return;
        }
        // Vorm wisselen (⬛/⚪/🔷): de nieuwe vorm komt op dezelfde plek, zonder half-ingevulde velden.
        if (key === "shape" && body.shape && next && next !== body.shape) {
          const converted = convertShape(body, next);
          for (const old of Object.keys(body)) delete body[old];
          Object.assign(body, converted);
        }
        // Verbinding (3-11): een standaard kiezen zet alle schuiven tegelijk; zelf schuiven maakt het weer Custom.
        const presetField = spec.presetField ? spec.fields[spec.presetField] : null;
        if (presetField?.presets) {
          if (key === spec.presetField && presetField.presets[next]) Object.assign(body, clone(presetField.presets[next]));
          else if (key !== spec.presetField && Object.values(presetField.presets).some((values) => Object.prototype.hasOwnProperty.call(values, key))) body[spec.presetField] = "custom";
        }
        if (emptyValue(next)) delete body[key]; else body[key] = next;
        if (kind === "player_class" && key === "models" && body.animationProfiles) {
          const allowed = new Set(Array.isArray(next) ? next : []);
          const profiles = Object.fromEntries(Object.entries(body.animationProfiles).filter(([assetId]) => allowed.has(assetId)));
          if (Object.keys(profiles).length) body.animationProfiles = profiles; else delete body.animationProfiles;
        }
        if (kind === "player_class" && key === "models" && body.attachPoints) {
          const allowed = new Set(Array.isArray(next) ? next : []);
          const points = Object.fromEntries(Object.entries(body.attachPoints).filter(([assetId]) => allowed.has(assetId)));
          if (Object.keys(points).length) body.attachPoints = points; else delete body.attachPoints;
        }
        if (isNew && key === spec.idField) bench.draft.idTouched = true;
        if (isNew && !spec.singleton) { rerender(); return; }
        try { await saveDoc(kind, doc, body, spec.label + " · " + field.label); } catch {}
        if (onSaved) onSaved(); else rerender();
      };
      if (onPreview && !isNew) onChange.preview = (next) => onPreview(Object.assign({}, body, { [key]: next }));
      if (field.ui?.control === "questSteps") {
        visible.append(fieldRow(key, QUEST_SUMMARY_FIELD, questSummary(body, doc), true));
        continue;
      }
      // Start en voorwaarden tekent de Quest Builder zelf (tab 🚪 Start).
      if (field.ui?.control === "questStart" || field.ui?.control === "questSpawns") continue;
      if (field.ui?.control === "areaSettings") {
        const rows = areaSettingsRows(field, body, onChange);
        visible.append(...rows.main);
        more.append(...rows.extra);
        // Kevin 23-11 (2): 🧱 Muur: de gekozen lijnen (in de 3D-view) worden Muur, Deur, Raam of Open, bij de deur- en raaminstellingen.
        if (kind === "area" && !isNew && doc && areaSoort(body) === "muur") {
          const buttons = [["wall", "🧱 Muur"], ["door", "🚪 Deur (gat)"], ["window", "🪟 Raam"], ["open", "Open"], ["deco1", "🚪 Deco 1 (deur)"], ["deco2", "🖼️ Deco 2"], ["deco3", "🖼️ Deco 3"]].map(([edgeKind, label]) => {
            const button = el("button", { type: "button", class: "wbdChoice", text: label });
            button.addEventListener("click", () => { if (typeof bench.onWallEdgeKind === "function") bench.onWallEdgeKind(edgeKind, label); });
            return button;
          });
          more.append(fieldRow("wallLinkKind", { label: "Gekozen lijnen", ui: { icon: "〰️" },
            help: { waarvoor: "Maak de lijnen die je in de 3D-view hebt gekozen een muur, deur, raam of open stuk. Deur (gat) = je loopt erdoor; Deco 1-3 = muur met een plaatje erop (deur, schilderij, gordijn; velden Deco 1-3), door een deur ga je met een doorgang of portal.", goed: "Klik een lijn van de muur (Shift+klik voor meer) en dan een knop. Oranje = muur, groen = deur (gat), blauw = raam, grijs = open, bruin/paars/roze = Deco 1/2/3.", probleem: "Er gebeurt niets → kies eerst een lijn in de 3D-view (niet een punt)." } },
            el("div", { class: "wbdInline" }, buttons)));
        }
        continue;
      }
      if (kind === "minimap_settings" && key.endsWith("EdgeMini") && field.ui?.group?.startsWith("📍 Legenda:")) {
        const edgeInput = document.createElement("input");
        edgeInput.type = "checkbox";
        edgeInput.checked = emptyValue(body[key]) ? field.default === true : body[key] === true;
        edgeInput.addEventListener("change", function () { onChange(edgeInput.checked); });
        const edge = el("label", {
          class: "wbdGroupEdge",
          title: "Toon deze soort aan de rand wanneer de echte plek buiten de minimap valt"
        }, [edgeInput, document.createTextNode("Op rand")]);
        groupBox(field.ui.group).head.append(edge);
        continue;
      }
      // Audio A2 (Kevin 22-12): 👣 Stappen per ondergrond: een rij per ondergrond, elk met ▶ Luister en slepen uit Assets.
      if (field.ui?.control === "soundMap") {
        const target = field.ui?.group ? groupBox(field.ui.group).fields : (field.ui?.more && !bare ? more : visible);
        for (const row of soundMapRows(key, field, body, onChange)) target.append(row);
        continue;
      }
      const shown = labels && labels[key] ? Object.assign({}, field, { label: labels[key] }) : field;
      const lockedRoadType = kind === "area" && key === "soort" && !isNew && areaSoort(body) === "pad";
      const fieldControl = lockedRoadType
        ? el("div", { class: "wbdNote", text: "🛣️ Weg is een vast type en kan niet in een ander vlak worden veranderd." })
        : control(key, field, body, isNew, onChange);
      const row = fieldRow(key, shown, fieldControl, ["loot", "refList", "assetList", "animationProfiles", "attachPoints", "curve", "route", "colorList"].includes(field.ui?.control) || field.ui?.multiline);
      if (field.ui?.group) groupBox(field.ui.group).fields.append(row);
      else (field.ui?.more && !bare ? more : visible).append(row);
    }
    // Quest Builder stap 3: een Questgebied snel als cirkel of rechthoek met een maat in meters (vrij = punten slepen).
    if (kind === "area" && where === "werkbank" && !isNew && doc && areaSoort(body) === "questgebied") {
      const now = areaCenterMm(body.pointsMm);
      const size = el("input", { type: "number", class: "wbdNumber", min: "1", max: "500", step: "1", value: String(Math.max(1, Math.round(now.radius / 1000))), title: "Straal (cirkel) of halve breedte (rechthoek) in meters" });
      const shapeTo = (make, label) => async () => {
        const meters = Math.max(1, Math.min(500, Number(size.value) || 10));
        body.pointsMm = make(now.x, now.z, meters * 1000);
        try { await saveDoc(kind, doc, body, "Questgebied · " + label + " " + meters + " m"); } catch {}
        rerender();
      };
      const circle = el("button", { type: "button", class: "wbdChoice", text: "⭕ Cirkel" });
      const rect = el("button", { type: "button", class: "wbdChoice", text: "⬛ Rechthoek" });
      circle.addEventListener("click", shapeTo(areaCirclePointsMm, "cirkel"));
      rect.addEventListener("click", shapeTo(areaRectPointsMm, "rechthoek"));
      visible.append(fieldRow("questArea", { label: "Vorm (m)", ui: { icon: "⭕" },
        help: { waarvoor: "Maak het gebied een cirkel (straal in meter) of rechthoek (halve breedte in meter) op dezelfde plek.", goed: "10 tot 40 m voor een zoekgebied.", probleem: "Andere vorm nodig → sleep de punten in de 3D-view (F = punt erbij)." } },
        el("div", { class: "wbdInline" }, [size, circle, rect])));
    }
    // Uitrusting U1a (25-11): 🧍 Passen bovenaan het blok 👕 Aan het lichaam.
    // Kevin 21-12: 🎬 Tijdlijn bovenaan het blok 🔊 Geluid van een vaardigheid.
    if (kind === "ability" && !isNew && doc && groups.has(ABILITY_SOUND_GROUP)) groups.get(ABILITY_SOUND_GROUP).fields.prepend(timelineRow(doc, body));
    if (kind === "item_definition" && !isNew && doc && groups.has(BODY_GROUP)) {
      const fields = groups.get(BODY_GROUP).fields;
      fields.prepend(bodyFitRow(doc));
      // M2: daaronder per lichaam welke versie (✓ of ontbreekt).
      const variants = bodyVariantsRow(doc);
      if (variants) fields.insertBefore(variants, fields.children[1] || null);
    }
    if (kind === "placed_model" && !isNew && doc?.body?.light === true && groups.has(LIGHT_GROUP)) {
      const fields = groups.get(LIGHT_GROUP).fields;
      fields.insertBefore(lampFitRow(doc), fields.children[1] || null);
    }
    for (const [name, entry] of groups) entry.toggle.textContent = (entry.fields.hidden ? "▸ " : "▾ ") + name + " (" + entry.fields.childElementCount + ")";
    host.append(visible);
    if (bare) return;
    if (more.childElementCount) {
      const toggle = el("button", { type: "button", class: "wbdMoreToggle", "aria-expanded": "false", text: "⚙️ meer (" + more.childElementCount + ")" });
      toggle.addEventListener("click", () => {
        more.hidden = !more.hidden;
        toggle.setAttribute("aria-expanded", String(!more.hidden));
        bench.moreOpen = !more.hidden;
      });
      if (bench.moreOpen) { more.hidden = false; toggle.setAttribute("aria-expanded", "true"); }
      host.append(toggle, more);
    }
    if (viewportOnly.length && !spec.singleton) {
      const summary = viewportOnly.filter(([key, field]) => !emptyValue(body[key]) && (Array.isArray(body[key]) || ["integer", "number"].includes(field.type)))
        .map(([key, field]) => field.ui.icon + " " + (Array.isArray(body[key]) ? body[key].length + " punten" : shownNumber(body[key], field) + fieldUnit(field))).join(" · ");
      const moves = PLACED_KINDS[kind];
      const how = moves ? "Verplaatsen: klik het in de 3D-view en druk G" + (moves.rotate ? ", R = draaien" : "") + (moves.scale ? ", S = groter/kleiner" : "") + "."
          + (kind === "npc" ? " Of sleep deze kaart uit de Bibliotheek op de wereld." : "")
        : kind === "area" ? "Vorm aanpassen in de 3D-view: punten slepen, G/R/T voor het hele vlak, F = punt erbij, Del = punt weg."
        : "Verplaatsen in de 3D-view komt in een volgende ombouwstap.";
      host.append(el("div", { class: "wbdNote", text: "📍 Plek in de wereld: " + (summary || "nog niet gezet") + ". " + how }));
    }
    const actions = el("div", { class: "wbdActions" });
    if (isNew) {
      const create = el("button", { type: "button", class: "wbdPrimary", text: "✓ Maken" });
      let creating = false;
      const doCreate = async () => {
        if (creating) return;
        creating = true;
        create.disabled = true;
        // Kevin 22-12: het vak waar je nog in typt eerst bewaren; anders ving de klik alleen dat op en moest je 2x klikken.
        const active = document.activeElement;
        if (active && active !== create && host.contains(active) && typeof active.blur === "function") active.blur();
        // De ID maakt de editor zelf (naam + zo nodig een nummer erachter, nooit dubbel).
        if (spec.idField && !freeDocId(kind, body[spec.idField])) body[spec.idField] = freshDocId(kind, body);
        try {
          const result = await saveDoc(kind, null, body, spec.label + " gemaakt");
          bench.selectedDocKey = result.docKey;
          bench.newKind = null;
          bench.draft = null;
          if (onDone) onDone(result.docKey);
        } catch { creating = false; create.disabled = false; }
      };
      create.addEventListener("pointerdown", (event) => { if (event.button === 0) { event.preventDefault(); void doCreate(); } });
      create.addEventListener("click", () => { void doCreate(); });
      const cancel = el("button", { type: "button", class: "wbdGhost", text: "✕ Annuleren" });
      cancel.addEventListener("click", () => { bench.newKind = null; bench.draft = null; if (onDone) onDone(null); });
      actions.append(create, cancel);
    } else if (!spec.singleton) {
      const archive = el("button", { type: "button", class: "wbdGhost", text: doc.archived ? "↩︎ Terugzetten"
        : (kind === "area" || kind === "placed_model" || kind === "pickup" ? "🗑️ Uit wereld halen (Del)" : "🗄️ Archiveren") });
      archive.addEventListener("click", async () => {
        try {
          const before = doc.archived;
          await command({ command: before ? "restore" : "archive", docKey: doc.docKey }, doc.revision);
          onUndoable({ label: spec.label + (before ? " teruggezet" : " gearchiveerd"), docKey: doc.docKey, kind, archive: !before });
          await bench.load();
          onChanged();
          // Kevin 21-12: in een lijst in Instellingen (Geluiden, Klassen...) is archiveren = weg uit de lijst (Ctrl+Z zet hem terug).
          if (!before && where === "instellingen" && onDone) {
            setStatus(spec.label + " " + docName(doc) + " weggehaald. Ctrl+Z zet hem terug.", "success");
            onDone(null);
            return;
          }
          rerender();
        } catch (error) { setStatus(friendlyError(error), "error"); }
      });
      actions.append(archive);
    }
    if (!isNew && kind === "item_definition") host.append(pickupPlaces(doc));
    if (!isNew && kind === "actor_archetype") host.append(actorTrial(body));
    if (!isNew && kind === "loot_table") host.append(lootTrial(body));
    if (actions.childElementCount) host.append(actions);

    function rerender() {
      bench.renderForm(host, { kind, docKey: isNew ? null : doc.docKey, title, onDone, place, skip, only, bare, onSaved, labels });
    }
  };

  // ---------- Fase 7: waar ligt dit item in de wereld? ----------

  // Op de item-kaart: "✨ Ligt 3× in de wereld", met een knop per plek (klik = erheen in de 3D-view).
  function pickupPlaces(doc) {
    const pickups = bench.docs("pickup").filter((pickup) => pickup.body.itemRef === doc.docKey);
    const box = el("div", { class: "wbdGroup" });
    box.append(el("div", { class: "wbdNote", text: pickups.length
      ? "✨ Ligt " + pickups.length + "× in de wereld. Sleep dit item uit de Bibliotheek op de 3D-view om er een bij te leggen."
      : "✨ Ligt nergens in de wereld. Sleep dit item uit de Bibliotheek op de 3D-view om het neer te leggen." }));
    if (!pickups.length) return box;
    const list = el("div", { class: "wbdChildList" });
    for (const pickup of pickups) {
      const where = "x " + Math.round(Number(pickup.body.x) || 0) + ", z " + Math.round(Number(pickup.body.z) || 0);
      const button = el("button", { type: "button", class: "wbdGhost", text: "📍 " + where + (pickup.body.amount > 1 ? " (" + pickup.body.amount + "×)" : "") });
      button.addEventListener("click", () => { if (openDoc) openDoc(pickup.docKey); });
      list.append(button);
    }
    box.append(list);
    return box;
  }

  // ---------- Fase 7: Instellingen > ⚖️ Balans ----------

  bench.balance = null;
  let balanceLoading = null;

  bench.clearBalance = function clearBalance() { bench.balance = null; };

  bench.loadBalance = function loadBalance() {
    if (bench.balance) return Promise.resolve(bench.balance);
    if (balanceLoading) return balanceLoading;
    balanceLoading = api("/api/authoring/balance").then((data) => {
      bench.balance = data && data.report ? data : { report: { findings: [], counts: { red: 0, orange: 0 }, xpByArea: [], strength: [] }, legacy: [] };
      return bench.balance;
    }).catch(() => {
      bench.balance = { report: { findings: [], counts: { red: 0, orange: 0 }, xpByArea: [], strength: [] }, legacy: [], failed: true };
      return bench.balance;
    }).finally(() => { balanceLoading = null; });
    return balanceLoading;
  };

  // 🔴 of 🟠 voor een kaart (het Contentoverzicht zet er een stip bij).
  bench.balanceDot = function balanceDot(docKey) {
    const findings = bench.balance?.report?.findings || [];
    let dot = null;
    for (const finding of findings) {
      if (finding.docKey !== docKey) continue;
      if (finding.severity === "red") return "🔴";
      dot = "🟠";
    }
    return dot;
  };

  function renderBalanceReport(host, rerender) {
    const data = bench.balance;
    if (!data) {
      host.append(el("div", { class: "wbdNote", text: "⚖️ Balans wordt bekeken…" }));
      bench.loadBalance().then(rerender);
      return;
    }
    const report = data.report || {};
    const box = el("div", { class: "wbdBalance" });
    if (data.failed) box.append(el("div", { class: "wbdNote", text: "Het rapport kon niet worden opgehaald. Druk op ↻ Opnieuw bekijken." }));
    const again = el("button", { type: "button", class: "wbdGhost", text: "↻ Opnieuw bekijken" });
    again.addEventListener("click", () => { bench.clearBalance(); rerender(); });
    box.append(again);

    // Meldingen: rood = aantoonbaar kapot, oranje = advies.
    const counts = report.counts || { red: 0, orange: 0 };
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: counts.red ? "🔴" : counts.orange ? "🟠" : "🟢" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Meldingen" }),
        el("div", { class: "wbdHeadName", text: counts.red ? counts.red + " kapot, " + counts.orange + " advies" : counts.orange ? counts.orange + " advies" : "Alles klopt" })])]));
    if (!(report.findings || []).length) box.append(el("div", { class: "wbdNote", text: "🟢 Niets kapot en geen adviezen." }));
    for (const finding of report.findings || []) {
      const row = el("div", { class: "wbdFinding " + (finding.severity === "red" ? "red" : "orange") });
      row.append(el("div", { class: "wbdFindingText", text: (finding.severity === "red" ? "🔴 " : "🟠 ") + finding.message }));
      if (finding.docKey && openDoc) {
        const go = el("button", { type: "button", class: "wbdGhost", text: "➡️ Open de kaart" });
        go.addEventListener("click", () => openDoc(finding.docKey));
        row.append(go);
      }
      box.append(row);
    }

    // XP per gebied: eenmalig als budget, herhaalbaar als tempo per uur.
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "⭐" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "XP per gebied" }),
        el("div", { class: "wbdHeadName", text: "Hoogste level: " + (report.maxLevel || 1) })])]));
    box.append(el("div", { class: "wbdNote", text: report.assumption || "" }));
    if (!(report.xpByArea || []).length) box.append(el("div", { class: "wbdNote", text: "Nog geen vijanden of quests die XP geven." }));
    for (const area of report.xpByArea || []) {
      const lines = [el("div", { class: "wbdFindingText", text: "🗺️ " + area.name })];
      lines.push(el("div", { class: "wbdNote", text: "Eenmalig: " + area.onceXp + " XP uit " + area.onceCount + " quest(s) = " + area.onceLevels + " level(s). "
        + "Blijven doen: " + area.hourXp + " XP per uur = " + area.hourLevels + " level(s) per uur (" + area.enemyCount + " vijandplek(ken), " + area.repeatQuestCount + " herhaalbare quest(s))." }));
      const row = el("div", { class: "wbdFinding" }, lines);
      if (area.top) {
        const go = el("button", { type: "button", class: "wbdGhost", text: "➡️ " + area.top.name + " (" + area.top.text + ")" });
        if (openDoc) go.addEventListener("click", () => openDoc(area.top.docKey));
        row.append(go);
      }
      box.append(row);
    }

    // Sterkte per level: klappen nodig en klappen overleven, op het level van de vijand.
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "💪" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Sterkte per level" }),
        el("div", { class: "wbdHeadName", text: (report.strength || []).length + " vijand(en)" })])]));
    if (!(report.strength || []).length) box.append(el("div", { class: "wbdNote", text: "Nog geen vijanden." }));
    for (const enemy of report.strength || []) {
      const text = (enemy.classes || []).map((cls) => cls.name + ": " + (cls.hitsNeeded === null ? "geen aanval" : cls.hitsNeeded + " klappen nodig")
        + ", " + (cls.hitsSurvive === null ? "wordt niet geraakt" : cls.hitsSurvive + " klappen overleven")).join(" · ");
      const row = el("div", { class: "wbdFinding" }, [
        el("div", { class: "wbdFindingText", text: "👹 " + enemy.name + " — level " + enemy.level + (enemy.groupBoss ? ", groepsbaas" : "") + (enemy.shield ? ", altijd een schild" : "") + ", " + enemy.health + " levens" }),
        el("div", { class: "wbdNote", text: text || "Nog geen klassen." })]);
      if (openDoc) {
        const go = el("button", { type: "button", class: "wbdGhost", text: "➡️ Open de kaart" });
        go.addEventListener("click", () => openDoc(enemy.docKey));
        row.append(go);
      }
      box.append(row);
    }

    // Werkbank Fase 10: de Game Bible tegenover de game (geen rood of oranje: de bijbel loopt vaak voor).
    const bible = report.bible || null;
    if (bible) {
      const head = el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "📖" }),
        el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Bijbel" }),
          el("div", { class: "wbdHeadName", text: bible.counts.inGame + " in de game · " + bible.counts.missing + " nog niet · " + bible.counts.extra + " niet in de bijbel" })])]);
      box.append(head);
      if (typeof options.openBible === "function") {
        const open = el("button", { type: "button", class: "wbdGhost", text: "📖 Open de bijbel" });
        open.addEventListener("click", () => options.openBible());
        box.append(open);
      }
      if (bible.missing.length) {
        box.append(el("div", { class: "wbdFinding" }, [
          el("div", { class: "wbdFindingText", text: "📖 In de bijbel, nog niet in de game" + (bible.counts.missing > bible.missing.length ? " (eerste " + bible.missing.length + ")" : "") }),
          el("div", { class: "wbdNote", text: bible.missing.map((entry) => entry.name + " (" + entry.kind + (entry.lost ? ", koppeling kwijt" : "") + ")").join(" · ") })]));
      }
      for (const entry of bible.extra) {
        const row = el("div", { class: "wbdFinding" }, [el("div", { class: "wbdFindingText", text: "🆕 " + entry.kind + " " + entry.name + " staat in de game, maar nog niet in de bijbel" })]);
        if (openDoc) {
          const go = el("button", { type: "button", class: "wbdGhost", text: "➡️ Open de kaart" });
          go.addEventListener("click", () => openDoc(entry.docKey));
          row.append(go);
        }
        box.append(row);
      }
    }

    // Fase 9: beroepen, waar de grondstoffen voor recepten vandaan komen, en uitrusting per levelbereik.
    const professions = report.professions || [];
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "🧰" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Beroepen" }),
        el("div", { class: "wbdHeadName", text: professions.length ? professions.length + " beroep(en)" : "Nog geen beroepen" })])]));
    for (const prof of professions) {
      const row = el("div", { class: "wbdFinding" }, [
        el("div", { class: "wbdFindingText", text: "🧰 " + prof.name + " — tot niveau " + prof.maxLevel + (prof.reachable < prof.maxLevel ? " (te halen: " + prof.reachable + ")" : "") }),
        el("div", { class: "wbdNote", text: prof.recipes + " recept(en), " + prof.resources + " grondstof(fen)" + (prof.items ? ", " + prof.items + " item(s)" : "") + ". Werkplek: " + (prof.stations.length ? prof.stations.join(", ") : "geen")
          + ". XP uit: " + (prof.xpSources.length ? prof.xpSources.join(", ") : "niets") + "." })]);
      if (openDoc) {
        const go = el("button", { type: "button", class: "wbdGhost", text: "➡️ Open de kaart" });
        go.addEventListener("click", () => openDoc(prof.docKey));
        row.append(go);
      }
      box.append(row);
    }
    const sources = report.ingredientSources || [];
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "🪨" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Grondstofbronnen" }),
        el("div", { class: "wbdHeadName", text: sources.length ? sources.length + " grondstof(fen) in recepten" : "Nog geen recepten" })])]));
    for (const entry of sources) {
      box.append(el("div", { class: "wbdFinding" + (entry.sources.length ? "" : " red") }, [
        el("div", { class: "wbdFindingText", text: (entry.sources.length ? "" : "🔴 ") + entry.name + " (voor " + entry.recipes.join(", ") + ")" }),
        el("div", { class: "wbdNote", text: entry.sources.length ? entry.sources.join(" · ") : "Nergens te krijgen." })]));
    }
    const gear = report.gearByLevel || [];
    if (gear.length) {
      box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "🗡️" }),
        el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Uitrusting per level" }),
          el("div", { class: "wbdHeadName", text: "Te vinden of te maken" })])]));
      for (const range of gear) {
        const empty = !range.findCount && !range.makeCount;
        box.append(el("div", { class: "wbdFinding" + (empty ? " orange" : "") }, [
          el("div", { class: "wbdFindingText", text: (empty ? "🟠 " : "") + "Level " + range.from + "-" + range.to }),
          el("div", { class: "wbdNote", text: "Te vinden: " + (range.findCount ? range.find.join(", ") : "niets") + " · Te maken: " + (range.makeCount ? range.make.join(", ") : "niets") })]));
      }
    }

    // Wat nog aan de oude route (nodes) hangt.
    const legacy = data.legacy || [];
    const total = legacy.reduce((sum, row) => sum + row.count, 0);
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: total ? "📦" : "✅" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Nog aan de oude route (nodes)" }),
        el("div", { class: "wbdHeadName", text: total ? total + " nodes in " + legacy.length + " soorten" : "Niets meer in nodes" })])]));
    if (total) box.append(el("div", { class: "wbdNote", text: legacy.map((row) => row.label + " " + row.count).join(" · ") }));
    host.append(box);
  }

  // ---------- Fase 8: Instellingen > 💰 Geld: geld erin en eruit ----------

  function renderMoneyReport(host, rerender) {
    const data = bench.balance;
    if (!data) {
      host.append(el("div", { class: "wbdNote", text: "💰 Geld wordt bekeken…" }));
      bench.loadBalance().then(rerender);
      return;
    }
    const money = data.money || { days: [], reasons: [] };
    const names = new Map(bench.docs("currency").map((doc) => [doc.body.currencyId, docName(doc)]));
    const nameOf = (id) => names.get(id) || id;
    const box = el("div", { class: "wbdBalance" });
    const again = el("button", { type: "button", class: "wbdGhost", text: "↻ Opnieuw bekijken" });
    again.addEventListener("click", () => { bench.clearBalance(); rerender(); });
    box.append(again);
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "📈" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Geld erin en eruit" }),
        el("div", { class: "wbdHeadName", text: money.days.length ? "Per dag, nieuwste eerst" : "Nog geen geld verdiend of besteed" })])]));
    for (const row of money.days) {
      box.append(el("div", { class: "wbdFinding" }, [
        el("div", { class: "wbdFindingText", text: "📅 " + row.day + " · " + nameOf(row.currencyId) }),
        el("div", { class: "wbdNote", text: "Erin: " + row.inAmount + " · Eruit: " + row.outAmount + " · Verschil: " + (row.inAmount - row.outAmount > 0 ? "+" : "") + (row.inAmount - row.outAmount) })]));
    }
    // Waar komt het vandaan en waar gaat het heen (de grootste redenen).
    if (money.reasons.length) {
      box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "🧾" }),
        el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Waarvandaan en waarnaartoe" }),
          el("div", { class: "wbdHeadName", text: money.reasons.length + " soorten" })])]));
      const lines = money.reasons.map((row) => REASON_TEXT[row.reason] || row.reason)
        .map((label, index) => label + ": +" + money.reasons[index].inAmount + " / −" + money.reasons[index].outAmount + " " + nameOf(money.reasons[index].currencyId));
      box.append(el("div", { class: "wbdNote", text: lines.join(" · ") }));
    }
    // De geldlussen staan in ⚖️ Balans; hier alleen een verwijzing als er een is.
    const loops = (data.report?.findings || []).filter((finding) => finding.code === "MONEY_LOOP");
    for (const loop of loops) {
      const row = el("div", { class: "wbdFinding red" }, [el("div", { class: "wbdFindingText", text: "🔴 " + loop.message })]);
      if (loop.docKey && openDoc) {
        const go = el("button", { type: "button", class: "wbdGhost", text: "➡️ Open de kaart" });
        go.addEventListener("click", () => openDoc(loop.docKey));
        row.append(go);
      }
      box.append(row);
    }
    host.append(box);
  }

  // ---------- Fase 8b: Instellingen > 🤝 Handel: het handelslogboek ----------

  function renderTradeLog(host, rerender) {
    const data = bench.balance;
    if (!data) {
      host.append(el("div", { class: "wbdNote", text: "🤝 Handel wordt bekeken…" }));
      bench.loadBalance().then(rerender);
      return;
    }
    const log = data.trades || { swaps: [], market: [], busiest: [] };
    const itemNames = new Map(bench.docs("item_definition").map((doc) => [doc.body.itemId, docName(doc)]));
    const moneyNames = new Map(bench.docs("currency").map((doc) => [doc.body.currencyId, docName(doc)]));
    const lineText = (entry) => (entry.quantity > 1 ? entry.quantity + "× " : "")
      + (entry.kind === "currency" ? (moneyNames.get(entry.id) || entry.id) : (itemNames.get(entry.id) || entry.id));
    const sideText = (list) => (list.length ? list.map(lineText).join(", ") : "niets");
    const dayText = (stamp) => String(stamp || "").replace("T", " ").slice(0, 16);
    const box = el("div", { class: "wbdBalance" });
    const again = el("button", { type: "button", class: "wbdGhost", text: "↻ Opnieuw bekijken" });
    again.addEventListener("click", () => { bench.clearBalance(); rerender(); });
    box.append(again);
    box.append(el("div", { class: "wbdNote", text: "Deze kaart is nu de enige plek voor ruilen, markt en post. Oude Trade/Market/Mail Policy-nodes van de oude route doen niets meer; wat er nog aan nodes staat zie je bij ⚖️ Balans." }));
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "🤝" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Geruild tussen spelers" }),
        el("div", { class: "wbdHeadName", text: log.swaps.length ? log.swaps.length + " ruilen, nieuwste eerst" : "Nog niemand heeft geruild" })])]));
    for (const swap of log.swaps) {
      box.append(el("div", { class: "wbdFinding" }, [
        el("div", { class: "wbdFindingText", text: "🤝 " + swap.aName + " gaf " + sideText(swap.aGave) + " aan " + swap.bName }),
        el("div", { class: "wbdNote", text: dayText(swap.at) + " · " + swap.bName + " gaf " + sideText(swap.bGave) })]));
    }
    box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "🏪" }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Verkocht op de markt" }),
        el("div", { class: "wbdHeadName", text: log.market.length ? log.market.length + " verkopen" : "Nog niets verkocht op de markt" })])]));
    for (const sale of log.market) {
      const money = moneyNames.get(sale.currencyId) || sale.currencyId;
      box.append(el("div", { class: "wbdFinding" }, [
        el("div", { class: "wbdFindingText", text: "🏪 " + sale.buyerName + " kocht " + (sale.quantity > 1 ? sale.quantity + "× " : "")
          + (itemNames.get(sale.itemId) || sale.itemId) + " van " + sale.sellerName }),
        // Fase 8 herstel 2: de koper betaalt de belasting erbovenop; betaald = wat de verkoper kreeg + de belasting.
        el("div", { class: "wbdNote", text: dayText(sale.at) + " · betaald " + (Number(sale.toSeller || 0) + Number(sale.tax || 0)) + " " + money
          + " · belasting " + sale.tax + " · naar de verkoper " + sale.toSeller })]));
    }
    if (log.busiest.length) {
      box.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "🛡️" }),
        el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Wie handelt het meest" }),
          el("div", { class: "wbdHeadName", text: "Handig om een bot of een lek te zien" })])]));
      box.append(el("div", { class: "wbdNote", text: log.busiest.map((row) => row.name + ": " + row.total).join(" · ") }));
    }
    host.append(box);
  }

  // ---------- Proef (rekent in de browser met dezelfde regels als de server, schrijft niets) ----------

  const idOf = (ref) => String(ref || "").replace(/^[a-z_]+:/, "");

  function trialBox(buttonText, run) {
    const out = el("div", { class: "wbdNote", "data-wbd": "trial-out", hidden: true });
    const button = el("button", { type: "button", class: "wbdGhost", "data-wbd": "trial", text: buttonText });
    button.addEventListener("click", () => { out.hidden = false; out.textContent = run(); });
    return el("div", { class: "wbdTrial" }, [button, out]);
  }

  function actorTrial(body) {
    return trialBox("🧪 Proef: hoeveel slagen?", () => {
      const enemyAbility = bench.doc(body.abilityRef)?.body;
      const project = bench.docs("project_settings")[0]?.body || {};
      const playerAbility = bench.doc(project.playerAbilityRef)?.body || { baseDamage: 16, powerScalingBp: 5000, armorFactorBp: 3500, cooldownMs: 250 };
      const playerHit = computeDamage(playerAbility, 10, body.armor || 0);
      // Fase 6: level = sterkte (level 2 = 200 % levens en kracht); een groepsbaas heeft daarbovenop extra leven.
      const level = Math.max(1, Number(body.level) || 1);
      const health = Math.round((body.healthMax || 1) * level * (body.groupBoss ? (Number(body.bossHealthPct) || 300) / 100 : 1));
      const hits = Math.ceil(health / Math.max(1, playerHit));
      const enemyHit = enemyAbility ? computeDamage(enemyAbility, (body.attackPower || 0) * level, 0) : null;
      return (level > 1 || body.groupBoss ? "🎚️ Level " + level + (body.groupBoss ? " groepsbaas" : "") + ": " + health + " levens. " : "")
        + "⚔️ Speler (kracht 10) raakt voor " + playerHit + " → " + hits + " slagen (" + (hits * (playerAbility.cooldownMs || 250) / 1000).toFixed(1) + " s). "
        + (enemyHit === null ? "Sleep een aanval op de vijand." : "👹 Vijand raakt een speler zonder pantser voor " + enemyHit + " per " + ((enemyAbility.cooldownMs || 1000) / 1000) + " s.");
    });
  }

  function lootTrial(body) {
    return trialBox("🧪 Proef: 100 keer rollen", () => {
      const tables = {};
      for (const doc of bench.docs("loot_table")) tables[doc.body.lootTableId] = doc.body;
      tables[body.lootTableId] = body;
      const runtime = {};
      for (const [id, table] of Object.entries(tables)) {
        runtime[id] = { entries: (table.entries || []).map((entry) => Object.assign({ chanceBp: entry.chanceBp, minQty: entry.minQty, maxQty: entry.maxQty },
          entry.itemRef ? { itemId: idOf(entry.itemRef) } : entry.currencyRef ? { currencyId: idOf(entry.currencyRef) } : { lootTableId: idOf(entry.tableRef) })) };
      }
      const totals = new Map();
      for (let i = 0; i < 100; i += 1) for (const drop of rollLoot(runtime, body.lootTableId, "proef|" + i)) {
        const key = drop.currencyId ? "🪙" + drop.currencyId : drop.itemId;
        totals.set(key, (totals.get(key) || 0) + drop.quantity);
      }
      const names = new Map(bench.docs("item_definition").map((doc) => [doc.body.itemId, doc.body.displayName])
        .concat(bench.docs("currency").map((doc) => ["🪙" + doc.body.currencyId, doc.body.displayName])));
      return totals.size ? "🎁 Gemiddeld per keer: " + Array.from(totals, ([id, total]) => (names.get(id) || id) + " " + (total / 100).toFixed(2)).join(", ") : "Niets gevallen in 100 keer.";
    });
  }

  // ---------- Bibliotheek: kaarten uit documenten ----------

  // M3 (Kevin 16-12): items van een set (modellen Man_IJzer_Borst...) staan in Items als 1 map 🗂️. Alleen sets met 2+ items.
  function itemSetFolders() {
    const bodies = bench.docs("body_type").map((doc) => doc.body || {}).filter((body) => body.modelAssetId)
      .sort((a, b) => String(a.displayName || "").localeCompare(String(b.displayName || "")));
    if (!bodies.length) return [];
    const items = bench.docs("item_definition");
    const sets = assetSets(getAssets(), bodies).map((set) => ({ set, docs: items.filter((doc) => setOfItem(doc.body, [set])) }));
    const folders = sets.filter((entry) => !entry.set.outfit && entry.docs.length >= 2);
    // Kevin 16-12: hele outfits (Man + Vrouw) samen in 1 map 🎭 Outfits, net als de sets. Ook losse items in vak Outfit.
    const inSet = new Set(folders.flatMap((entry) => entry.docs.map((doc) => doc.docKey)));
    const outfitSets = sets.filter((entry) => entry.set.outfit && entry.docs.length);
    const outfitDocs = items.filter((doc) => !inSet.has(doc.docKey) && (outfitSets.some((entry) => entry.docs.includes(doc)) || doc.body?.equipSlot === "equipment_slot.outfit"));
    if (outfitDocs.length) folders.unshift({ set: { key: OUTFITS_KEY, name: "Outfits", outfit: true, cover: outfitSets[0]?.set || null }, docs: outfitDocs, outfits: true });
    return folders;
  }
  const OUTFITS_KEY = "outfits:alle";

  bench.libraryFolder = null;
  let setClickTimer = 0;
  bench.renderLibraryTiles = function renderLibraryTiles(host, args) {
    const { kinds, query = "", onSelect, onNew, onSet, setImage } = args;
    host.replaceChildren();
    const q = query.trim().toLowerCase();
    const grid = el("div", { class: "wbdTiles" });
    // Sets: 1 klik = set-paneel (alles van de set aanpassen), dubbelklik = de map in; ◀ = terug.
    const folders = kinds.includes("item_definition") && !q ? itemSetFolders() : [];
    const open = bench.libraryFolder ? folders.find((entry) => entry.set.key === bench.libraryFolder) || null : null;
    if (bench.libraryFolder && !open) bench.libraryFolder = null;
    const inFolder = new Set(folders.flatMap((entry) => entry.docs.map((doc) => doc.docKey)));
    if (open) {
      const back = el("button", { type: "button", class: "wbdTile wbdTileBack", title: "Terug naar alle items" }, [el("div", { class: "wbdThumb" }, el("span", { class: "wbdThumbIcon", text: "◀" })), el("span", { class: "wbdTileName", text: "Alle items" })]);
      back.addEventListener("click", () => { bench.libraryFolder = null; renderLibraryTiles(host, args); });
      grid.append(back);
    } else {
      for (const { set, docs, outfits } of folders) {
        const tile = el("button", { type: "button", class: "wbdTile wbdTileSet" + (bench.setPanelKey === set.key ? " active" : ""), draggable: "true", title: outfits
          ? "🎭 Outfits: " + docs.length + " hele outfits · klik = map openen, slepen = alle outfits op Draagt (met 🎲 Elke keer anders kiest een vijand er 1)"
          : "Set " + set.name + ": " + docs.length + " items · klik = set aanpassen, dubbelklik = map openen, slepen = op Draagt van een NPC" });
        // M4: slepen = de items van de eerste versie van de set (bijv. IJzeren) op 👕 Draagt.
        tile.addEventListener("dragstart", (event) => {
          const version = outfits ? null : setVersions(set, docs)[0];
          event.dataTransfer.setData(SET_MIME, JSON.stringify((version ? version.items.map((entry) => entry.doc) : docs).map((doc) => doc.docKey)));
          event.dataTransfer.setData("text/plain", set.name);
          event.dataTransfer.effectAllowed = "copyLink";
        });
        // Kevin 16-12: het plaatje = de man met de hele set aan (getekend door de 3D-view); tot dan het eerste item.
        const icon = set.outfit ? "🎭" : "🗂️";
        const image = typeof setImage === "function" && (outfits ? set.cover : set) ? setImage(outfits ? set.cover : set) : null;
        const cover = image ? el("div", { class: "wbdThumb" }, el("img", { src: image, alt: "", draggable: "false" })) : thumb(docs[0], icon);
        tile.append(cover, el("span", { class: "wbdTileName", text: icon + " " + set.name }), el("span", { class: "wbdTileKind", text: String(docs.length) }));
        // De map Outfits heeft geen set-paneel (elk outfit wel, in Assets): 1 klik = de map in.
        if (outfits) {
          tile.addEventListener("click", () => { bench.libraryFolder = set.key; renderLibraryTiles(host, args); });
          grid.append(tile);
          continue;
        }
        // Even wachten met de enkele klik: bij een dubbelklik gaat alleen de map open.
        tile.addEventListener("click", () => {
          window.clearTimeout(setClickTimer);
          setClickTimer = window.setTimeout(() => { if (typeof onSet === "function") onSet(set.key); }, 260);
        });
        tile.addEventListener("dblclick", () => { window.clearTimeout(setClickTimer); bench.libraryFolder = set.key; renderLibraryTiles(host, args); });
        grid.append(tile);
      }
    }
    for (const kind of kinds) {
      const spec = bench.spec(kind);
      if (!spec) continue;
      for (const doc of bench.docs(kind)) {
        if (open ? !open.docs.includes(doc) : inFolder.has(doc.docKey)) continue;
        const name = docName(doc);
        if (q && !name.toLowerCase().includes(q)) continue;
        const tile = el("button", { type: "button", class: "wbdTile" + (bench.selectedDocKey === doc.docKey ? " active" : ""), draggable: "true", title: spec.label + ": " + name });
        // Kevin 24-11: een vlak toont het icoon van zijn soort (🧱 muur, 🛣️ weg, ...), niet voor allemaal de blauwe ruit.
        const tileIcon = kind === "area" ? (spec.fields?.soort?.optionIcons?.[areaSoort(doc.body || {})] || spec.icon) : spec.icon;
        tile.append(thumb(doc, tileIcon), el("span", { class: "wbdTileName", text: name }), el("span", { class: "wbdTileKind", text: tileIcon }));
        tile.addEventListener("dragstart", (event) => {
          event.dataTransfer.setData(DOC_MIME, doc.docKey);
          event.dataTransfer.setData("text/plain", name);
          event.dataTransfer.effectAllowed = "copyLink";
        });
        tile.addEventListener("click", () => onSelect(doc.docKey));
        grid.append(tile);
      }
    }
    if (kinds.length === 1 && onNew) {
      const spec = bench.spec(kinds[0]);
      const add = el("button", { type: "button", class: "wbdTile wbdTileNew", title: "Nieuw: " + spec.label }, [el("div", { class: "wbdThumb" }, el("span", { class: "wbdThumbIcon", text: "➕" })), el("span", { class: "wbdTileName", text: "Nieuw" })]);
      add.addEventListener("click", () => onNew(kinds[0]));
      grid.append(add);
    }
    if (!grid.childElementCount) host.append(el("div", { class: "wbdEmpty", text: q ? "Niets gevonden." : "Nog leeg." }));
    else host.append(grid);
  };

  // ---------- Instellingen ----------

  bench.settingsMenu = function settingsMenu() {
    return bench.settingsKinds().map((kind) => ({ id: kind, icon: bench.spec(kind).icon, label: bench.spec(kind).singleton ? bench.spec(kind).label : (bench.spec(kind).plural || bench.spec(kind).label) }))
      .concat([{ id: "builds", icon: "🚀", label: "Builds" }])
      .concat(bench.workspace?.user?.role === "admin" ? [{ id: "users", icon: "👥", label: "Gebruikers" }] : []);
  };

  bench.renderSettingsMenu = function renderSettingsMenu(host, onSelect) {
    host.replaceChildren();
    for (const item of bench.settingsMenu()) {
      const button = el("button", { type: "button", class: "wbdMenuItem" + (bench.settingsView === item.id ? " active" : "") }, [el("span", { class: "wbdMenuIcon", text: item.icon }), el("span", { text: item.label })]);
      button.addEventListener("click", () => { bench.settingsView = item.id; onSelect(item.id); });
      host.append(button);
    }
  };

  bench.renderSettingsCard = function renderSettingsCard(host, rerender) {
    const enteredSettingsView = bench.renderedSettingsView !== bench.settingsView;
    bench.renderedSettingsView = bench.settingsView;
    if (enteredSettingsView && bench.settingsView === "minimap_settings") {
      bench.groupOpen = Object.fromEntries(Object.entries(bench.groupOpen || {}).map(function ([name, open]) {
        return [name, name.startsWith("📍 Legenda:") ? false : open];
      }));
    }
    if (bench.settingsView === "builds") return renderBuilds(host, rerender);
    if (bench.settingsView === "users") return renderUsers(host, { setStatus, rerender });
    // Instellingen met meerdere kaarten (bijv. Klassen): lijst + nieuw + bewerken op dezelfde plek.
    if (bench.spec(bench.settingsView) && !bench.spec(bench.settingsView).singleton) return renderChildKind(host, bench.settingsView);
    bench.renderForm(host, { kind: bench.settingsView, place: "instellingen" });
    // Fase 7: onder de knoppen van Balans staat het rapport (meldingen, XP per gebied, sterkte per level).
    if (bench.settingsView === "balance_settings") renderBalanceReport(host, () => bench.renderSettingsCard(host, rerender));
    // Fase 8: onder de knoppen van Geld staat wat erin en eruit ging per dag.
    if (bench.settingsView === "economy_settings") renderMoneyReport(host, () => bench.renderSettingsCard(host, rerender));
    // Fase 8b: onder de knoppen van Handel staat het handelslogboek.
    if (bench.settingsView === "trade_settings") renderTradeLog(host, () => bench.renderSettingsCard(host, rerender));
    if (settingsCardExtra) settingsCardExtra(bench.settingsView, host);
  };

  // Een lijst kaarten in Instellingen (Klassen): kiezen, nieuw maken en bewerken op dezelfde plek.
  bench.childDocKey = {};
  function renderChildKind(host, kind) {
    const spec = bench.spec(kind);
    const plural = spec.plural || spec.label;
    const docs = bench.docs(kind);
    host.replaceChildren(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: spec.icon }),
      el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: plural }), el("div", { class: "wbdHeadName", text: docs.length + " stuks" })])]));
    if (kind === "player_class") {
      host.append(el("div", { class: "wbdNote", text: docs.length
        ? "Elke speler heeft per klasse een eigen character met eigen tas en level, en wisselt in de game via 🧙 Characters. Nieuwe spelers beginnen met de eerste klasse."
        : "Nog geen klassen: iedereen speelt dan met 100 levens, 10 kracht en geen start-spullen. Maak bijvoorbeeld DPS, Healer en Tank." }));
    }
    const list = el("div", { class: "wbdChildList" });
    const selected = bench.childDocKey[kind] || null;
    const add = el("button", { type: "button", class: "wbdGhost" + (selected === "new" ? " active" : ""), text: "＋ Nieuwe " + spec.label.toLowerCase() });
    add.addEventListener("click", () => { bench.childDocKey[kind] = "new"; bench.draft = null; renderChildKind(host, kind); });
    if (hasFolders(kind)) {
      host.append(folderList(host, kind, docs, selected, add));
    } else {
      for (const doc of docs) {
        const button = el("button", { type: "button", class: "wbdGhost" + (selected === doc.docKey ? " active" : ""), text: spec.icon + " " + docName(doc) });
        button.addEventListener("click", () => { bench.childDocKey[kind] = selected === doc.docKey ? null : doc.docKey; renderChildKind(host, kind); });
        list.append(button);
      }
      list.append(add);
      host.append(list);
    }
    if (!selected) return;
    const form = el("div", { class: "wbdChildForm" });
    host.append(form);
    bench.renderForm(form, { kind, docKey: selected === "new" ? null : selected, place: "instellingen",
      onDone: (docKey) => { bench.childDocKey[kind] = docKey || null; renderChildKind(host, kind); },
      // Kevin 21-12: na bewaren ook de lijst erboven bijwerken (bijv. een andere 📁 Map).
      onSaved: hasFolders(kind) ? () => renderChildKind(host, kind) : null });
  }

  // Kevin 21-12: veel Geluiden = een lange rij knoppen. Nu: zoeken, per 📁 Map een uitklapblok en per regel waar hij
  // gebruikt wordt (bijv. "⚔️ Zwaardslag (bij de zwaai)") en hoeveel varianten erin zitten.
  bench.childSearch = bench.childSearch || {};
  bench.folderOpen = bench.folderOpen || {};
  function folderList(host, kind, docs, selected, add) {
    const spec = bench.spec(kind);
    const box = el("div", { class: "wbdFolderList" });
    const search = el("input", { type: "search", class: "wbdText", placeholder: "🔎 Zoek op naam of map..." });
    search.value = bench.childSearch[kind] || "";
    const rows = el("div", { class: "wbdFolderRows" });
    const fileCount = (doc) => Object.entries(spec.fields || {}).filter(([, field]) => field.type === "assetList")
      .reduce((sum, [key]) => sum + (Array.isArray(doc.body?.[key]) ? doc.body[key].length : 0), 0);
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      bench.childSearch[kind] = search.value;
      const groups = new Map();
      if (!q) for (const folder of emptyFolders(kind)) groups.set(folder, []);
      for (const doc of docs) {
        const folder = docFolder(doc);
        if (q && !(docName(doc) + " " + folder).toLowerCase().includes(q)) continue;
        if (!groups.has(folder)) groups.set(folder, []);
        groups.get(folder).push(doc);
      }
      const names = Array.from(groups.keys()).sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b, "nl", { sensitivity: "base" }));
      rows.replaceChildren();
      for (const folder of names) {
        const inFolder = groups.get(folder).sort((a, b) => docName(a).localeCompare(docName(b), "nl", { sensitivity: "base", numeric: true }));
        const openKey = kind + ":" + folder;
        const hasSelected = inFolder.some((doc) => doc.docKey === selected);
        const details = el("details", { class: "wbdFolder" });
        details.open = Boolean(q) || hasSelected || bench.folderOpen[openKey] === true || (names.length === 1);
        details.addEventListener("toggle", () => { bench.folderOpen[openKey] = details.open; });
        details.append(el("summary", { text: "📁 " + (folder || "Zonder map") + "  (" + inFolder.length + ")" }));
        if (!inFolder.length) details.append(el("div", { class: "wbdMuted", text: "Leeg: sleep hier " + spec.plural.toLowerCase() + " in." }));
        // Een regel op een map slepen = in die map (op Zonder map = uit de map).
        details.addEventListener("dragover", (event) => {
          if (!Array.from(event.dataTransfer?.types || []).includes(DOC_MIME)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          details.classList.add("over");
        });
        details.addEventListener("dragleave", (event) => { if (!details.contains(event.relatedTarget)) details.classList.remove("over"); });
        details.addEventListener("drop", async (event) => {
          details.classList.remove("over");
          const docKey = event.dataTransfer?.getData(DOC_MIME) || "";
          if (!docKey) return;
          event.preventDefault();
          if (!docKey.startsWith(kind + ":")) { setStatus("Hier passen alleen " + spec.plural.toLowerCase() + ".", "error"); return; }
          bench.folderOpen[kind + ":" + folder] = true;
          if (await moveDocToFolder(kind, docKey, folder)) renderChildKind(host, kind);
        });
        for (const doc of inFolder) {
          const users = docUsers(doc.docKey, kind);
          const files = fileCount(doc);
          const info = [files + (files === 1 ? " bestand" : " bestanden"), users.length ? "bij " + users.slice(0, 3).join(", ") + (users.length > 3 ? " +" + (users.length - 3) : "") : "nog nergens gekozen"].join(" · ");
          const button = el("button", { type: "button", class: "wbdFolderRow" + (selected === doc.docKey ? " active" : ""), draggable: "true",
            title: (users.join("\n") || "Nog nergens gekozen") + "\nSleep naar een map, of op een vak (bijv. Geluidsprofiel van een NPC)." },
            [el("span", { class: "wbdFolderName", text: spec.icon + " " + docName(doc) }), el("span", { class: "wbdMuted", text: info })]);
          button.addEventListener("dragstart", (event) => {
            event.dataTransfer.setData(DOC_MIME, doc.docKey);
            event.dataTransfer.setData("text/plain", docName(doc));
            event.dataTransfer.effectAllowed = "copyMove";
          });
          button.addEventListener("click", () => { bench.childDocKey[kind] = selected === doc.docKey ? null : doc.docKey; renderChildKind(host, kind); });
          details.append(button);
        }
        rows.append(details);
      }
      if (!names.length) rows.append(el("div", { class: "wbdEmpty", text: q ? "Niets gevonden." : "Nog leeg." }));
    };
    search.addEventListener("input", draw);
    draw();
    const addFolder = el("button", { type: "button", class: "wbdGhost", text: "＋ Map", title: "Een nieuwe lege map; sleep er daarna " + spec.plural.toLowerCase() + " in" });
    addFolder.addEventListener("click", () => {
      const name = String(window.prompt("Naam van de nieuwe map (bijv. Zwaard, Man, Monsters):", "") || "").trim().slice(0, 40);
      if (!name) return;
      if (!docFolders(kind).includes(name)) setEmptyFolders(kind, emptyFolders(kind).concat([name]));
      bench.folderOpen[kind + ":" + name] = true;
      renderChildKind(host, kind);
    });
    box.append(el("div", { class: "wbdFolderTop" }, [search, addFolder, add]), rows);
    return box;
  }

  function renderBuilds(host, rerender) {
    host.replaceChildren();
    const ws = bench.workspace;
    const { release, builds = [], audit = [], user } = ws;
    const pending = bench.pendingCount();
    host.append(el("div", { class: "wbdHead" }, [el("span", { class: "wbdHeadIcon", text: "🚀" }), el("div", { class: "wbdHeadText" }, [el("div", { class: "wbdHeadKind", text: "Builds" }), el("div", { class: "wbdHeadName", text: release.activeBuildId ? "Actief: " + release.activeBuildId.slice(0, 10) : "Nog geen build" })])]));
    host.append(el("div", { class: "wbdNote", text: pending ? "🟠 " + pending + " wijziging(en) nog niet in de game. Druk SAVE TO GAME bovenin." : "🟢 Alles staat in de game." }));
    const list = el("div", { class: "wbdBuilds" });
    for (const build of builds) {
      const active = build.buildId === release.activeBuildId;
      const back = el("button", { type: "button", class: "wbdGhost", text: active ? "✓ actief" : "↩︎ terugzetten", disabled: active || user.role !== "admin", title: "Zet de game terug naar deze build" });
      back.addEventListener("click", async () => {
        const reason = window.prompt("Waarom terugzetten?", "Terug naar vorige versie");
        if (!reason) return;
        try {
          await api("/api/authoring/rollback", { method: "POST", body: { buildId: build.buildId, reason }, revision: release.revision });
          setStatus("Build " + build.buildId.slice(0, 10) + " staat weer in de game.", "success");
          await bench.load(); rerender();
        } catch (error) { setStatus(friendlyError(error), "error"); }
      });
      list.append(el("div", { class: "wbdBuild" + (active ? " active" : "") }, [
        el("span", { class: "wbdBuildIcon", text: active ? "🟢" : "⚪" }),
        el("div", { class: "wbdBuildText" }, [el("div", { text: new Date(build.createdAt).toLocaleString() }), el("div", { class: "wbdMuted", text: build.provenance.documents.length + " kaarten · " + build.buildId.slice(0, 10) })]),
        back
      ]));
    }
    host.append(list.childElementCount ? list : el("div", { class: "wbdEmpty", text: "Nog geen builds." }));
    if (audit.length) {
      host.append(el("details", { class: "wbdDetails" }, [el("summary", { text: "📒 Logboek" }),
        el("ul", {}, audit.map((row) => el("li", { text: new Date(row.created_at).toLocaleString() + " · " + (row.action === "publish" ? "🚀 gepubliceerd" : "↩︎ teruggezet") + (row.reason ? " · " + row.reason : "") })))]));
    }
    host.append(renderCutover(rerender));
    host.append(renderRegionCleanup(rerender));
  }

  // Ronde 3: de oude gebieden (zoals Sunny Meadow1) gaan weg. Deelgebieden, obstakels en vijand- of grondstofplekken
  // die erbij hoorden blijven gewoon staan, los in de wereld. Elke stap is een gewone opslag (↶ zet het terug).
  function renderRegionCleanup(rerender) {
    const regions = bench.docs("region");
    const box = el("details", { class: "wbdDetails" }, [el("summary", { text: "🗺️ Oude gebieden weghalen (" + regions.length + ")" })]);
    if (!regions.length) {
      box.append(el("div", { class: "wbdNote", text: "Er zijn geen oude gebieden meer. Deelgebieden staan los in de wereld." }));
      return box;
    }
    const keys = new Set(regions.map((doc) => doc.docKey));
    const linked = ["area", "collider", "actor_spawn", "resource_spawn"].flatMap((kind) => bench.docs(kind)).filter((doc) => keys.has(doc.body?.regionRef));
    const list = el("ul", {}, regions.map((doc) => el("li", { text: "🗺️ " + docName(doc) })));
    const go = el("button", { type: "button", class: "wbdPrimary", "data-wbd": "remove-regions",
      text: "Haal " + regions.length + " gebied(en) weg (" + linked.length + " kaart(en) blijven staan)" });
    go.addEventListener("click", async () => {
      go.disabled = true;
      const failed = [];
      for (const doc of linked) {
        const body = Object.assign({}, doc.body);
        delete body.regionRef;
        try { await saveDoc(doc.kind, bench.doc(doc.docKey) || doc, body, docName(doc) + " los van gebied"); }
        catch (error) { failed.push(docName(doc) + ": " + friendlyError(error)); }
      }
      for (const doc of regions) {
        if (!(await bench.archiveDoc(doc.docKey, "Gebied " + docName(doc) + " weggehaald"))) failed.push(docName(doc));
      }
      setStatus(failed.length ? "Niet alles gelukt: " + failed.join("; ") : "Oude gebieden weggehaald. Druk SAVE TO GAME.", failed.length ? "error" : "success");
      rerender();
    });
    box.append(el("div", { class: "wbdNote", text: "Een gebied was een onzichtbare doos om deelgebieden heen. Die is niet meer nodig: deelgebieden staan los in de wereld." }), list, go);
    return box;
  }

  // A6: verhuizen uit Nodes per domein (zelfde rapport en zelfde server-regels als in Canoniek).
  function renderCutover(rerender) {
    const labels = { project: "🎮 Projectnaam", items: "🎒 Items", pickups: "✨ Item-pickups", areas: "🧩 Vlakken en paden" };
    const box = el("details", { class: "wbdDetails" }, [el("summary", { text: "📦 Verhuizen uit Nodes" })]);
    const output = el("div");
    const load = el("button", { type: "button", class: "wbdGhost", text: "Bekijk verhuisrapport" });
    load.addEventListener("click", async () => {
      load.disabled = true;
      try {
        const report = await api("/api/authoring/cutover");
        output.replaceChildren(...report.plans.map((plan) => {
          const done = plan.writer === "canonical";
          const accept = el("input", { type: "checkbox" });
          const go = el("button", { type: "button", class: "wbdPrimary", text: "Verhuis", disabled: done || bench.workspace.user.role !== "admin" || plan.blocking.length > 0 });
          go.addEventListener("click", async () => {
            if (!window.confirm("Na verhuizen beheer je dit alleen nog in de Werkbank. In Nodes wordt het alleen-lezen. Doorgaan?")) return;
            go.disabled = true;
            try {
              const result = await api("/api/authoring/cutover/finalize", { method: "POST", body: { domain: plan.domain, acceptDiffs: accept.checked }, revision: report.graphRevision });
              setStatus(labels[plan.domain] + " verhuisd: " + result.created.length + " nieuw. Druk SAVE TO GAME.", "success");
              await bench.load(); rerender();
            } catch (error) { go.disabled = false; setStatus(friendlyError(error), "error"); }
          });
          const state = done ? "✅ verhuisd" : plan.ok ? "🟢 klaar om te verhuizen" : plan.blocking.length ? "⛔ blokkeert" : "🟠 " + plan.diffCount + " verschillen";
          const detail = el("pre", { class: "wbdReport" });
          detail.textContent = JSON.stringify({ blokkerend: plan.blocking, verschillen: plan.parity.filter((entry) => entry.diffs.length), nieuw: plan.create.length }, null, 2);
          return el("div", { class: "wbdCutover" }, [
            el("div", { class: "wbdCutoverHead" }, [el("b", { text: labels[plan.domain] || plan.domain }), el("span", { text: state })]),
            plan.diffCount > 0 && !done ? el("label", { class: "wbdCheck" }, [accept, el("span", { text: "Ik heb de verschillen bekeken" })]) : null,
            done ? null : go,
            el("details", {}, [el("summary", { text: "details" }), detail])
          ]);
        }));
      } catch (error) { setStatus(friendlyError(error), "error"); }
      finally { load.disabled = false; }
    });
    box.append(el("div", { class: "wbdNote", text: "Volgorde: Projectnaam, Items, daarna Item-pickups. Vlakken en paden (begroeiing, paden, blokkades, loopvlakken) mogen los. Het rapport schrijft niets." }), load, output);
    return box;
  }

  return bench;
}
