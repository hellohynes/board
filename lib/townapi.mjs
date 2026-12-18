import { readFileSync } from 'node:fs';
import { DRAFT_AREAS_FILE, effortAreaMap } from './organize.mjs';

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

// The efforts list for the Denver town (GET /api/town/efforts): every effort that was not merged into another, with what the building
// rule needs. Read only: it selects and writes nothing (an effort with no card code yet has code null).
//   { ok: true, efforts: [{ id, title, code, area, areaName, state, mergedPrs, tasks, parentId, createdAt }] }
// area is the Organize area id (lib/organize.mjs; a sub-effort takes its parent's). state is the page's word: active, paused or closed
// (done and archived efforts are closed). mergedPrs counts distinct merged PRs linked to the effort's cards, archived cards included, so it
// never falls when work is archived. tasks counts the effort's cards that are not archived. A sub-effort serves its parent (parentId).
// Which efforts get a building is the client's rule (town/efforts.js), so a closed effort with no merged PRs is listed here.
const STATE = { open: 'active', parked: 'paused', done: 'closed', archived: 'closed' };
export function townEffortsFromDb(db, file = DRAFT_AREAS_FILE) {
  const areaOf = effortAreaMap(db, file), names = new Map(JSON.parse(readFileSync(file, 'utf8')).areas.map(a => [a.id, a.name || a.id]));
  const tasks = new Map(db.prepare('SELECT effort_id AS id, COUNT(*) AS n FROM tasks WHERE effort_id IS NOT NULL AND archived_at IS NULL GROUP BY effort_id').all().map(r => [r.id, r.n]));
  const merged = new Map(db.prepare(`SELECT id, COUNT(*) AS n FROM (SELECT DISTINCT t.effort_id AS id, p.repo, p.n FROM prs p JOIN tasks t ON t.id = p.task_id
    WHERE p.state = 'merged' AND t.effort_id IS NOT NULL) GROUP BY id`).all().map(r => [r.id, r.n]));
  const codes = new Map(db.prepare("SELECT card_id, code FROM card_codes WHERE card_id LIKE 'effort:%'").all().map(r => [r.card_id.slice(7), r.code]));
  const rows = db.prepare('SELECT id, title, state, parent_id, created_at FROM efforts WHERE merged_into IS NULL ORDER BY id').all();
  const ids = new Set(rows.map(r => r.id));
  return {
    ok: true,
    efforts: rows.map(r => ({
      id: r.id, title: r.title || r.id, code: codes.get(r.id) || null, area: areaOf.get(r.id) || null, areaName: names.get(areaOf.get(r.id)) || null,
      state: STATE[r.state] || r.state || 'active', mergedPrs: merged.get(r.id) || 0, tasks: tasks.get(r.id) || 0,
      parentId: r.parent_id && ids.has(r.parent_id) ? r.parent_id : null, createdAt: r.created_at || null,
    })),
  };
}
