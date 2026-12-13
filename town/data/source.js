// Where the town's facts come from. Both sources give the same shape:
//   load()          -> Promise<snapshot>
//   subscribe(fn)   -> unsubscribe; fn(snapshot, note) runs after every change
//   snapshot = { towns, efforts, agents, runs, inbox, refreshes }
//
// The live source will map the board's read API and event stream onto that shape:
//   efforts  <- GET /api/efforts   (id, area -> town, parent -> parentId, created_at -> createdAt, status -> state,
//                                   merged PR count -> mergedPrs, a shipped mark that stays set -> everShipped)
//   agents   <- registrations      (role chief | lead | worker, effort)
//   runs     <- worker runs        (running | blocked | finished | stopped | failed)
//   inbox    <- messages           (deliveredAt)
//   refreshes <- one count per completed board refresh
// and re-read on each event from GET /api/events (server-sent events). Not connected in this phase.

export const SOURCES = [
  { id: 'sample', label: 'Sample data', enabled: true },
  { id: 'live', label: 'Live board (not connected yet)', enabled: false },
];

export function createSource(kind, opts = {}) {
  if (kind === 'sample') return sampleSource(opts);
  if (kind === 'live') return liveSource();
  throw new Error(`unknown data source: ${kind}`);
}

function liveSource() {
  const fail = () => { throw new Error('not connected'); };
  return { kind: 'live', load: async () => fail(), subscribe: fail, replay: fail, script: [] };
}

const clone = x => JSON.parse(JSON.stringify(x));

// Sample: the JSON file plus a timed script of changes, played from when replay() is called.
function sampleSource({ url = './data/sample.json', fetchJson = u => fetch(u).then(r => r.json()), setTimer = setTimeout, clearTimer = clearTimeout, now = () => new Date().toISOString() } = {}) {
  let base = null, snap = null, timers = [];
  const subs = new Set();
  const emit = note => { for (const fn of subs) fn(snap, note); };

  function applyStep(step) {
    for (const [kind, idOrRow, patch] of step.set || []) {
      if (kind === 'refresh') { snap.refreshes++; continue; }
      const list = kind === 'effort' ? snap.efforts : kind === 'run' ? snap.runs : snap.inbox;
      const row = list.find(r => r.id === idOrRow);
      if (row) Object.assign(row, patch);
    }
    for (const [kind, row] of step.add || []) {
      const r = clone(row);
      if (r.deliveredAt === 'now') r.deliveredAt = now();
      (kind === 'effort' ? snap.efforts : kind === 'run' ? snap.runs : snap.inbox).push(r);
    }
  }

  return {
    kind: 'sample',
    get script() { return base ? base.script : []; },
    async load() {
      base = await fetchJson(url);
      snap = clone({ towns: base.towns, efforts: base.efforts, agents: base.agents, runs: base.runs, inbox: base.inbox, refreshes: base.refreshes || 0 });
      return snap;
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    // Restart: back to the file's state, then play every step at its time.
    replay({ speed = 1 } = {}) {
      timers.forEach(clearTimer); timers = [];
      snap = clone({ towns: base.towns, efforts: base.efforts, agents: base.agents, runs: base.runs, inbox: base.inbox, refreshes: base.refreshes || 0 });
      emit({ reset: true });
      for (const step of base.script) timers.push(setTimer(() => { snap = clone(snap); applyStep(step); emit(step); }, (step.at * 1000) / speed));
    },
    stop() { timers.forEach(clearTimer); timers = []; },
  };
}
