// Read-only facts for one effort, shaped for the town's detail panel (GET /api/town/effort/<id>).
// A pure function of the state payload the page already reads: it adds no write and no new query.
//   { ok: true, effort: { id, title, area, state, code, since }, tasks: [{ id, title, stage, label, since }] }
// stage is the column's name as the page shows it; label is the card's status line (the stage name when it has none);
// since is when the card entered its column. Tasks come in column order, newest first inside a column.
export function townEffort(state, effortId) {
  const e = ((state && state.effortCards) || []).find(x => x.id === effortId);
  if (!e) return null;
  const stages = (state.stages || []).slice().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const rank = new Map(stages.map((s, i) => [s.id, i])), name = new Map(stages.map(s => [s.id, s.name]));
  const byId = new Map((((state.board || {}).cards) || []).map(c => [c.id, c]));
  const tasks = (e.itemIds || []).map(id => byId.get(id)).filter(Boolean).map(c => {
    const col = c.ownCol || c.col, stage = name.get(col) || col || '';
    return { id: c.id, title: c.title || c.id, stage, label: c.ownStatus || c.status || stage, since: c.colSince || c.touchedAt || c.createdAt || null, col };
  });
  tasks.sort((a, b) => (rank.has(a.col) ? rank.get(a.col) : 1e6) - (rank.has(b.col) ? rank.get(b.col) : 1e6) || String(b.since || '').localeCompare(String(a.since || '')));
  return {
    ok: true,
    effort: { id: e.id, title: e.title, area: e.area || null, state: e.state, code: e.code || null, since: e.since || null },
    tasks: tasks.map(({ col, ...t }) => t),
  };
}

// The request handler: the effort id is the last path segment.
export function townEffortResponse(state, rawId) {
  let id; try { id = decodeURIComponent(rawId); } catch (e) { return { code: 400, body: { ok: false, error: 'bad effort id' } }; }
  const out = townEffort(state, id);
  return out ? { code: 200, body: out } : { code: 404, body: { ok: false, error: 'no such effort' } };
}
