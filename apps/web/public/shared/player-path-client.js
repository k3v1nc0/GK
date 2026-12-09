// Eén achtergrondwerker per speler. Nieuwe klikken vervangen lopend zoekwerk;
// een laat antwoord van een oude klik mag de speler nooit de verkeerde kant opsturen.
export function nextPlayerRouteWaypoint(route, position, arrivalRadius = 0.15) {
  if (!Array.isArray(route) || !route.length || !position) return null;
  const radius = Math.max(0, Number(arrivalRadius) || 0);
  // Alleen tussenpunten verwijderen. Het laatste doel blijft staan en wordt door
  // de gewone aankomstregel afgehandeld. Zo hoeft een speler een tussenpunt niet
  // op een fractie van een millimeter exact te raken voordat de route doorgaat.
  while (route.length > 1 && Math.hypot(route[0].x - position.x, route[0].z - position.z) <= radius) route.shift();
  return route[0] || null;
}

// Kevin 9-12 (trage lijn): een nieuwe klik stopte de werker (terminate) en startte een nieuwe. Die moest dan eerst zijn
// scripts opnieuw ophalen en de hele wereld opnieuw krijgen; bij een vijand die loopt (elke 150 ms een nieuw doel)
// kwam er nooit een route en bleef je staan. Nu blijft de werker leven: een oud antwoord wordt genegeerd en alleen de
// nieuwste vraag wacht tot hij vrij is. Alleen als hij echt vastzit (8 s op één vraag) begint er een nieuwe.
export function createPlayerPathClient(makeWorker = () => new Worker(new URL("./player-navigation-worker.js?v=20261123-deur1", import.meta.url), { type: "module" })) {
  let worker = null, pending = null, waiting = null, busyId = 0, busySince = 0, contextKey = null, nextId = 0;
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  function stopWorker() {
    worker?.terminate();
    worker = null;
    contextKey = null;
    busyId = 0;
  }
  function ensureWorker() {
    if (worker) return worker;
    worker = makeWorker();
    worker.onmessage = ({ data }) => {
      if (data.id === busyId) busyId = 0;
      if (pending && data.id === pending.id) {
        const request = pending;
        pending = null;
        request.resolve(data.route);
      }
      sendNext();
    };
    worker.onerror = () => {
      const request = pending;
      pending = null;
      waiting = null;
      stopWorker();
      request?.resolve({ ok: false, points: [], reason: "navigation_error" });
    };
    return worker;
  }
  function sendNext() {
    if (busyId || !waiting) return;
    const job = waiting;
    waiting = null;
    try {
      const target = ensureWorker();
      const context = job.context;
      const key = [context.index, context.solids, context.radius, context.index?.heightfield?.revision];
      const changed = !contextKey || key.some((value, i) => value !== contextKey[i]);
      target.postMessage({ id: job.id, start: job.start, goal: job.goal, options: job.options, ...(changed ? { context } : {}) });
      contextKey = key;
      busyId = job.id;
      busySince = now();
    } catch {
      stopWorker();
      if (pending && pending.id === job.id) {
        const request = pending;
        pending = null;
        request.resolve({ ok: false, points: [], reason: "navigation_error" });
      }
    }
  }
  function cancel() {
    waiting = null;
    if (!pending) return;
    const previous = pending;
    pending = null;
    previous.resolve({ ok: false, points: [], reason: "cancelled" });
  }
  function invalidate() {
    cancel();
    contextKey = null;
  }
  function destroy() {
    cancel();
    stopWorker();
  }
  function findPath(start, goal, context, options = {}) {
    cancel();
    return new Promise(resolve => {
      const id = ++nextId;
      pending = { id, resolve };
      waiting = { id, start, goal, context, options };
      if (busyId && now() - busySince > 8000) stopWorker();
      sendNext();
    });
  }
  return { findPath, cancel, invalidate, destroy };
}
