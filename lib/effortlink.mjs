// Which effort a card belongs to. An effort is a stream promoted to a record: its id is the stream's id (or the canonical id of an alias pair),
// and the card link is tasks.effort_id. Identity is stored, never guessed:
//   - STORED: a link a person or an agent set (effort_id), or a card whose own stream (the task column, else the `stream` in its card file)
//     names a real effort. The catch-all `other` is not a real stream, so such a card is never stored.
//   - SUGGESTED, never stored: a card with no stream of its own that a fact points at: a PR another card of exactly one effort also carries,
//     a ticket key exactly one effort names, or a decision folder name that matches exactly one effort id. The page shows it as an unassigned
//     card with the suggested effort, and a person accepts it.
//   - CONFLICT: the card's own stream names one effort and a PR or ticket points at a different one. Nothing is stored or picked: the card
//     stays unassigned with both candidates for a person to settle.
// Pure planner here, then the store reads. The human writes (assign, bulk assign) are in lib/storewrites.mjs.
import { cardTicketIds } from './columns.mjs';
import { decisionParts, effortBase } from './collapse.mjs';
import { CATCH_ALL, loadAliases, makeResolver } from './effortalias.mjs';
import { supersededMap } from './supersede.mjs';
import { collapsedTaskIds } from './collapse.mjs';

export const CATCH_ALL_STREAM = CATCH_ALL;

// How a card was placed. STORE_METHODS are written to the store; `stored` is a link a card already had (never changed); SUGGEST_METHODS are
// read-time suggestions only. `moved` is a card a person told us to move to an effort by name (MOVES).
export const STORE_METHODS = ['stream', 'stream-field', 'moved'];
export const SUGGEST_METHODS = ['pr', 'ticket', 'folder'];

// Cards moved to an effort by an explicit instruction: a card whose id (so its decision folder) contains `match` goes to `effort`.
export const MOVES = [{ match: 'ask-ada-surface', effort: 'ask-ada-surface' }];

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

// The one effort in a set of candidates, or null when there are none or more than one (ambiguous = no pick).
const only = set => (set.size === 1 ? [...set][0] : null);

// streams: [{ id, name, description, next, data }]; tasks: [{ id, stream_id, effort_id, title, ref, data, ... }]; prs: [{ task_id, repo, n }].
// efforts: [{ id, stream_id }] (default: one per stream); aliases: alias -> canonical effort id; moves: [{ match, effort }].
// -> { placed: Map(taskId -> { effortId, method }), suggested: Map(taskId -> { effortId, method, fact, reason }),
//      conflicts: Map(taskId -> { own: { effortId, method }, suggestion: { effortId, method, fact, reason } }), unassigned: [task], resolve }
// `placed` is what is stored (or would be: method is one of STORE_METHODS or `stored`). Every other card is in `unassigned`, and a suggestion or a
// conflict explains it. Evidence comes only from cards that name their effort themselves, so the result never depends on the order cards are read.
export function planPlacement({ streams = [], tasks = [], prs = [], efforts = null, aliases = new Map(), moves = [] } = {}) {
  const effortList = efforts || streams.filter(s => s.id && s.id !== CATCH_ALL).map(s => ({ id: s.id, stream_id: s.id }));
  const resolve = makeResolver({ efforts: effortList, aliases });
  const effortIds = new Set(effortList.map(e => e.id));
  const cards = new Map(tasks.map(t => [t.id, parse(t.data, {}) || {}]));

  // Each card's own effort: a stored link, an explicit move, then its own stream (the column, else the card's `stream` field).
  const base = new Map();
  for (const t of tasks) {
    if (t.effort_id) { const id = resolve(t.effort_id); if (id) { base.set(t.id, { effortId: id, method: 'stored' }); continue; } }
    const mv = moves.find(m => String(t.id).includes(m.match));
    const moved = mv && resolve(mv.effort);
    if (moved) { base.set(t.id, { effortId: moved, method: 'moved' }); continue; }
    const col = resolve(t.stream_id);
    if (col) { base.set(t.id, { effortId: col, method: 'stream' }); continue; }
    const field = resolve(cards.get(t.id).stream);
    if (field) base.set(t.id, { effortId: field, method: 'stream-field' });
  }

  // Evidence: the PRs and ticket keys each effort already holds, with who contributed them (a card, or the effort's own text), so a card's
  // own PR never counts as support for itself.
  const prEv = new Map(), ticketEv = new Map();
  const add = (map, key, effortId, who) => { if (!map.has(key)) map.set(key, new Map()); const m = map.get(key); if (!m.has(effortId)) m.set(effortId, new Set()); m.get(effortId).add(who); };
  for (const p of prs) { const at = base.get(p.task_id); if (at && p.repo) add(prEv, prKey(p.repo, p.n), at.effortId, p.task_id); }
  for (const t of tasks) {
    const at = base.get(t.id); if (!at) continue;
    for (const k of cardTicketIds({ ...cards.get(t.id), ref: t.ref || cards.get(t.id).ref, title: t.title })) add(ticketEv, k, at.effortId, t.id);
  }
  for (const s of streams) {
    const id = resolve(s.id); if (!id) continue;
    for (const k of keysIn([s.name, s.description, s.next, s.data].join('\n'))) add(ticketEv, k, id, 'stream:' + s.id);
  }
  // The efforts that hold any of `keys` through someone other than `self`: one effort across all the keys is a match, two are ambiguous.
  const pick = (ev, keys, self) => {
    const hits = new Map();
    for (const k of keys) for (const [eid, who] of ev.get(k) || []) if ([...who].some(w => w !== self) && !hits.has(eid)) hits.set(eid, k);
    return hits.size === 1 ? { effortId: [...hits.keys()][0], fact: [...hits.values()][0] } : null;
  };

  // Names: an effort id, its stream id, or an alias matches a folder base or card id exactly or as a "<name>-" prefix.
  const names = new Set([...effortIds, ...effortList.map(e => e.stream_id).filter(Boolean), ...(aliases instanceof Map ? aliases.keys() : Object.keys(aliases))]);
  const byName = base => {
    const hits = new Set();
    for (const name of names) if (base === name || base.startsWith(name + '-')) { const id = resolve(name); if (id) hits.add(id); }
    return { effortId: only(hits), fact: base };
  };
  const prsOf = new Map();
  for (const p of prs) { if (!prsOf.has(p.task_id)) prsOf.set(p.task_id, []); prsOf.get(p.task_id).push(p); }
  const factsOf = t => {
    const card = cards.get(t.id);
    return {
      prKeys: (prsOf.get(t.id) || []).filter(p => p.repo).map(p => prKey(p.repo, p.n)),
      tickets: cardTicketIds({ ...card, ref: t.ref || card.ref, title: t.title }),
    };
  };
  const reason = { pr: f => `PR ${f} is also on a card of this effort`, ticket: f => `ticket ${f} is named by this effort`, folder: f => `decision folder "${f}" matches this effort's id` };
  const byFact = t => {
    const { prKeys, tickets } = factsOf(t);
    const pr = pick(prEv, prKeys, t.id); if (pr) return { ...pr, method: 'pr' };
    const tk = pick(ticketEv, tickets, t.id); if (tk) return { ...tk, method: 'ticket' };
    return null;
  };

  const placed = new Map(), suggested = new Map(), conflicts = new Map(), unassigned = [];
  for (const t of tasks) {
    const own = base.get(t.id);
    if (own && (own.method === 'stored' || own.method === 'moved')) { placed.set(t.id, own); continue; }
    if (own) {
      // Its own stream names an effort. A PR or ticket that names a different one is a conflict: nothing is stored, nothing is picked.
      const hit = byFact(t);
      if (hit && hit.effortId !== own.effortId) {
        conflicts.set(t.id, { own, suggestion: { effortId: hit.effortId, method: hit.method, fact: hit.fact, reason: reason[hit.method](hit.fact) } });
        unassigned.push(t); continue;
      }
      placed.set(t.id, own); continue;
    }
    // No stream of its own: a fact may suggest an effort, which a person accepts.
    let hit = byFact(t);
    if (!hit) { const parts = decisionParts(t.id); const f = byName(parts ? effortBase(parts.folder) : String(t.id).toLowerCase()); if (f.effortId) hit = { ...f, method: 'folder' }; }
    if (hit) suggested.set(t.id, { effortId: hit.effortId, method: hit.method, fact: hit.fact, reason: reason[hit.method](hit.fact) });
    unassigned.push(t);
  }
  return { placed, suggested, conflicts, unassigned, resolve };
}

// ---- store reads ----

// The stream a card's round group is judged by: the stream its card file names (what the page groups rounds by), else the stream column, else other.
// The column is not used first because the backfill fills it, and filling it must not change which rounds count as the same work.
export const roundStream = row => (parse(row.data, {}) || {}).stream || row.stream_id || CATCH_ALL;

// The older rounds of one piece of work: replaced by a newer card, or folded into one effort card. They are not shown, so they are never unassigned.
// rows: tasks rows with id, stream_id, title, data, updated_at, archived_at.
export function foldedTaskIds(rows) {
  const grouped = rows.map(t => ({ ...t, stream_id: roundStream(t) }));
  const folded = supersededMap(grouped.map(t => { const c = parse(t.data, {}) || {}; return { id: t.id, stream: t.stream_id, title: t.title, at: (c.decision && c.decision.updatedAt) || t.updated_at }; }));
  for (const id of collapsedTaskIds(grouped).keys()) folded.set(id, true);
  return new Set(folded.keys());
}

export const effortRows = db => db.prepare('SELECT id, stream_id, title, status, created_at, source, parent_id FROM efforts ORDER BY id').all();
export const hasEfforts = db => !!db.prepare('SELECT 1 FROM efforts LIMIT 1').get();

// The placement of every card in the store, read once: planPlacement over the efforts table and the alias table. Empty until efforts exist.
export function readPlacement(db) {
  const efforts = effortRows(db);
  const empty = { efforts, tasks: [], placed: new Map(), suggested: new Map(), conflicts: new Map(), unassigned: [], resolve: () => null };
  if (!efforts.length) return empty;
  const tasks = db.prepare('SELECT id, stream_id, effort_id, stage_id, title, ref, source, updated_at, archived_at, data FROM tasks ORDER BY id').all();
  const streams = db.prepare('SELECT id, name, description, next, data FROM streams').all();
  const prs = db.prepare('SELECT task_id, repo, n FROM prs').all();
  return { efforts, tasks, ...planPlacement({ streams, tasks, prs, efforts, aliases: loadAliases(db) }) };
}

// Card id -> effort id for the state payload (a card with no row, such as an agent card, has no entry; a conflict card has none either).
export function effortLinks(db, placement = readPlacement(db)) {
  return new Map([...placement.placed].map(([id, p]) => [id, p.effortId]));
}
