// Which effort a card belongs to. An effort is a stream promoted to a record: its id is the stream's id, and the card link is tasks.effort_id.
// Placement is by facts, never by guess: a card's own stream first, then a PR, a ticket key or a name the card shares with exactly one
// effort. Anything that matches two efforts, or none, stays unplaced for you to assign. The catch-all `other` is not a real stream.
// Pure planner here, then the store reads. The one human write (assign) is setTaskEffort in lib/storewrites.mjs.
import { cardTicketIds } from './columns.mjs';
import { decisionParts, effortBase } from './collapse.mjs';
import { EFFORT_ID_ALIASES, canonicalId } from './canonical.mjs';
import { supersededMap } from './supersede.mjs';
import { collapsedTaskIds } from './collapse.mjs';

export const CATCH_ALL_STREAM = 'other';

// How a card was placed. Shown in the dry run and logged on apply. `stored` is a link a card already had; it is never changed.
export const METHODS = ['stream', 'stream-field', 'pr', 'ticket', 'folder'];

// The plan for the tracking effort that follows the board rebuild, one sub-effort per step of the build order (the status is stored here, not derived).
export const TRACKER = {
  id: 'board-rebuild', stream: 'board', title: 'Board rebuild',
  steps: [
    ['Run the PR sweep in the server', 'done'],
    ['Make efforts real', 'active'],
    ['Move everything into the database', 'planned'],
    ['Finish the agent contract on MCP', 'planned'],
    ['Delivery and spawn without Herdr', 'planned'],
    ['Build the sweeper', 'planned'],
    ['One rules engine and the efforts table', 'planned'],
    ['Retire the old habits', 'planned'],
    ['Share it with the testers', 'planned'],
  ],
};

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const TICKET = /[A-Z][A-Z0-9]+-\d+/g;
const keysIn = text => new Set(String(text || '').match(TICKET) || []);
const prKey = (repo, n) => `${repo}#${n}`;

// The one effort in a set of candidates, or null when there are none or more than one (ambiguous = unplaced).
const only = set => (set.size === 1 ? [...set][0] : null);

// A card's own stream when it names a real one: the task column first, then the card's `stream` field (scribe rows keep it only in the JSON).
function ownStream(task, card, realIds) {
  const col = canonicalId(task.stream_id);
  if (col && col !== CATCH_ALL_STREAM && realIds.has(col)) return { id: col, method: 'stream' };
  const field = canonicalId(card.stream);
  if (field && field !== CATCH_ALL_STREAM && realIds.has(field)) return { id: field, method: 'stream-field' };
  return null;
}

// streams: [{ id, name, description, next, data }]; tasks: [{ id, stream_id, title, ref, data, ... }]; prs: [{ task_id, repo, n }].
// -> { placed: Map(taskId -> { effortId, method }), unplaced: [task] }. Only cards placed by their own stream count as evidence for the
// fact methods, so the result never depends on the order cards are looked at.
export function planPlacement({ streams = [], tasks = [], prs = [] } = {}) {
  const realIds = new Set(streams.map(s => s.id).filter(id => id && id !== CATCH_ALL_STREAM));
  const cards = new Map(tasks.map(t => [t.id, parse(t.data, {}) || {}]));
  const placed = new Map();
  for (const t of tasks) {
    if (t.effort_id) { placed.set(t.id, { effortId: t.effort_id, method: 'stored' }); continue; } // already linked: kept, and still evidence for the others
    const own = ownStream(t, cards.get(t.id), realIds);
    if (own) placed.set(t.id, { effortId: own.id, method: own.method });
  }

  // Evidence: the PRs and ticket keys each effort already holds, from its own cards (and the stream's text for tickets).
  const prEfforts = new Map(), ticketEfforts = new Map();
  const add = (map, key, effortId) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(effortId); };
  for (const p of prs) {
    const at = placed.get(p.task_id);
    if (at && p.repo) add(prEfforts, prKey(p.repo, p.n), at.effortId);
  }
  for (const t of tasks) {
    const at = placed.get(t.id); if (!at) continue;
    for (const k of cardTicketIds({ ...cards.get(t.id), ref: t.ref || cards.get(t.id).ref, title: t.title })) add(ticketEfforts, k, at.effortId);
  }
  for (const s of streams) {
    if (!realIds.has(s.id)) continue;
    for (const k of keysIn([s.name, s.description, s.next, s.data].join('\n'))) add(ticketEfforts, k, s.id);
  }

  // Names: an effort id (or an old id of it) matches a folder base or card id exactly or as a "<id>-" prefix.
  const names = [...realIds].map(id => [id, id]);
  for (const [old, canon] of Object.entries(EFFORT_ID_ALIASES)) if (realIds.has(canon)) names.push([old, canon]);
  const byName = base => {
    const hits = new Set();
    for (const [name, id] of names) if (base === name || base.startsWith(name + '-')) hits.add(id);
    return only(hits);
  };

  const prsOf = new Map();
  for (const p of prs) { if (!prsOf.has(p.task_id)) prsOf.set(p.task_id, []); prsOf.get(p.task_id).push(p); }

  const unplaced = [];
  for (const t of tasks) {
    if (placed.has(t.id)) continue;
    const card = cards.get(t.id);
    // 1. a PR on the card that other cards already file under an effort
    const prHits = new Set();
    for (const p of prsOf.get(t.id) || []) if (p.repo) for (const id of prEfforts.get(prKey(p.repo, p.n)) || []) prHits.add(id);
    let id = only(prHits);
    if (id) { placed.set(t.id, { effortId: id, method: 'pr' }); continue; }
    // 2. a ticket key the card names that exactly one effort's cards or stream text also name
    const ticketHits = new Set();
    for (const k of cardTicketIds({ ...card, ref: t.ref || card.ref, title: t.title })) for (const e of ticketEfforts.get(k) || []) ticketHits.add(e);
    id = only(ticketHits);
    if (id) { placed.set(t.id, { effortId: id, method: 'ticket' }); continue; }
    // 3. the decision folder's base name, or the card id, matching exactly one effort's id
    const parts = decisionParts(t.id);
    id = byName(parts ? effortBase(parts.folder) : String(t.id).toLowerCase());
    if (id) { placed.set(t.id, { effortId: id, method: 'folder' }); continue; }
    unplaced.push(t);
  }
  return { placed, unplaced };
}

// ---- store reads ----

// The older rounds of one piece of work: replaced by a newer card, or folded into one effort card. They are not shown, so they are never unassigned.
// rows: tasks rows with id, stream_id, title, data, updated_at, archived_at.
export function foldedTaskIds(rows) {
  const folded = supersededMap(rows.map(t => { const c = parse(t.data, {}) || {}; return { id: t.id, stream: t.stream_id, title: t.title, at: (c.decision && c.decision.updatedAt) || t.updated_at }; }));
  for (const id of collapsedTaskIds(rows).keys()) folded.set(id, true);
  return new Set(folded.keys());
}

export const effortRows = db => db.prepare('SELECT id, stream_id, title, status, created_at, source, parent_id FROM efforts ORDER BY id').all();
export const hasEfforts = db => !!db.prepare('SELECT 1 FROM efforts LIMIT 1').get();

// The effort a task is on: its stored link when that effort exists; else, for a card created after the backfill, the effort named by
// its own stream (the same fact the backfill uses first). Null when neither says. `effortIds` is the set of effort ids.
export function effortOfTask(task, card, effortIds) {
  if (task.effort_id && effortIds.has(task.effort_id)) return task.effort_id;
  const sid = canonicalId(task.stream_id || (card && card.stream) || null);
  return sid && sid !== CATCH_ALL_STREAM && effortIds.has(sid) ? sid : null;
}

// Card id -> effort id for the state payload (a card with no row, such as an agent card, has no entry).
export function effortLinks(db) {
  const ids = new Set(effortRows(db).map(e => e.id));
  if (!ids.size) return new Map();
  const out = new Map();
  for (const t of db.prepare('SELECT id, stream_id, effort_id, data FROM tasks').all()) {
    const card = t.effort_id || t.stream_id ? null : parse(t.data, {}); // the card's JSON is read only when the columns say nothing
    const id = effortOfTask(t, card, ids);
    if (id) out.set(t.id, id);
  }
  return out;
}
