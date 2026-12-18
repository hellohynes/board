// The one operations layer for the board model: the page menus, the command box, scripts and agents all change efforts and items through
// runOp. Each operation (1) says who may run it (the WHO table), (2) searches before it creates (lib/matches.mjs), (3) writes in one
// transaction and (4) records one event with the actor, the operation, the reason and the steps that undo it.
//
// Rules decided with the user:
//   - Only a person parks, closes, archives, merges, splits, renames or moves. An agent adds and attaches, nothing else.
//     The one exception: a REGISTERED chief of staff (req.chief = { role, address }, checked against the active row in `agents`, the same check
//     spawn_agent uses) may archive_item and archive_effort, only for work that is done, with a reason, recorded as by "chief". A person may also
//     vouch for something not yet done: the chief passes approved_by ("who said so"), which is written into the reason. Nothing else opens up.
//   - There is no reopen. An archived effort stays archived; new work gets a new effort that is linked to the old one as "related".
//   - A merge sets merged_into and never archived_at. Related links and tags survive a merge (they move to the survivor).
//   - Duplicate warnings are soft: the caller must choose to extend what exists or to create new. A person can always create new (create_new);
//     an agent gives one sentence (new_because), which is recorded. The one refusal for an agent is a second item for the same PR; a person may
//     override that too (override). A ticket or a similar title only warns: one ticket may span several cards.
import { holderOf, validAddress } from './agents.mjs';
import { codeFor } from './cardcodes.mjs';
import { addEvent } from './db.mjs';
import { ACTOR_KINDS, IDEA_STATUSES } from './modelschema.mjs';
import { folderKeys, isTicketKey, ticketKey, prKey } from './itemkeys.mjs';
import { KEEP_DAYS, organizeAreaIds } from './organize.mjs';
import { describeMatch, findMatches, normalizePr, resolveEffort, resolveItem, slugOf, survivorOf } from './matches.mjs';
import { backupIfDue, dbFileOf, backupsDirOf } from './backup.mjs';

export class OpError extends Error {
  // code: refused (not allowed to this actor), choose (the caller must pick extend or new), confirm (ask once), invalid, not_found, conflict
  constructor(code, message, extra = {}) { super(message); this.code = code; this.extra = extra; }
}

const H = 'human', A = 'agent', R = 'rule';
// Who may run what. A rule (the PR sweep) only runs the ones listed for it, and some of those carry a further check in the operation itself.
export const WHO = {
  create_effort: [H, A],
  add_item: [H, A, R],
  attach_key: [H, A, R],
  mark_item_done: [H, A, R], // an agent only on a worker item that names it; a rule only for a merged PR
  reopen_item: [H],
  rename_item: [H, A],
  archive_item: [H, R], // one item out of the columns, still searchable; a person, a registered chief for done work (CHIEF_MAY), or the Done auto-archive rule (done items only)
  move_item: [H],
  merge_items: [H, R], // a rule only when both items carry the same PR on the same effort
  split_effort: [H],
  merge_efforts: [H],
  rename_effort: [H],
  set_area: [H],
  set_organize_area: [H], keep_effort: [H], // the Organize page: the area a person chose, and "keep" for a quiet effort
  set_parent: [H],
  park_effort: [H], unpark_effort: [H], close_effort: [H], archive_effort: [H], // archive_effort: a person, or a registered chief for done work (CHIEF_MAY)
  restore_effort: [H], restore_item: [H], // pull an archived effort or item back (a person only)
  add_tag: [H], remove_tag: [H],
  link_related: [H], unlink_related: [H],
  set_idea_status: [H], evaluate_idea: [H], // ideas: a person sets any status; a registered chief may only mark one evaluating or evaluated (CHIEF_MAY)
  undo: [H],
};
export const OPS = Object.keys(WHO);
// The only operations a registered chief may run on top of what any agent may. Everything else in WHO stays person-only.
export const CHIEF_MAY = ['archive_item', 'archive_effort', 'set_idea_status', 'evaluate_idea'];
export const AGENT_NEVER = ['park_effort', 'unpark_effort', 'close_effort', 'move_item', 'restore_effort', 'restore_item', 'split_effort', 'merge_efforts', 'merge_items', 'rename_effort', 'set_area', 'set_organize_area', 'keep_effort', 'set_parent', 'undo', 'add_tag', 'remove_tag', 'link_related', 'unlink_related', 'reopen_item'];

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const slugTag = t => oneLine(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
const AREA = /^[a-z][a-z-]{0,23}$/;
const STATE_BY_HUMAN = 'user';

const st = (ctx, sql, ...p) => ctx.db.prepare(sql).get(...p);

// ---- lookups that follow the model's rules ----
function effortOf(ctx, ref, { survivor = false, label = 'effort' } = {}) {
  const id = resolveEffort(ctx.db, ref);
  if (!id) throw new OpError('not_found', `No ${label} "${ref}".`);
  const row = st(ctx, 'SELECT * FROM efforts WHERE id = ?', id);
  if (!row) throw new OpError('not_found', `No ${label} "${ref}".`);
  if (row.merged_into && survivor) return st(ctx, 'SELECT * FROM efforts WHERE id = ?', survivorOf(ctx.db, 'efforts', id));
  return row;
}
function itemOf(ctx, ref) {
  const id = resolveItem(ctx.db, ref);
  if (!id) throw new OpError('not_found', `No item "${ref}".`);
  return st(ctx, 'SELECT * FROM tasks WHERE id = ?', id);
}
const notMerged = (row, what) => { if (row.merged_into) throw new OpError('invalid', `${what} was merged into ${row.merged_into}; use that one.`, { survivor: row.merged_into }); };
const effortTitle = (ctx, id) => (id ? (st(ctx, 'SELECT title FROM efforts WHERE id = ?', id) || {}).title || id : null);

// ---- writes that remember how to undo themselves ----
// Every change goes through these so an operation's event carries the steps that reverse it. `expect` is what the row held right after, so an undo
// can tell that something changed it since.
function setCols(ctx, table, id, changes) {
  const cur = st(ctx, `SELECT * FROM ${table} WHERE id = ?`, id);
  const before = {}, after = {};
  for (const [k, v] of Object.entries(changes)) { const nv = v === undefined ? null : v; if ((cur[k] ?? null) !== nv) { before[k] = cur[k] ?? null; after[k] = nv; } }
  const keys = Object.keys(after);
  if (!keys.length) return false;
  ctx.db.prepare(`UPDATE ${table} SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map(k => after[k]), id);
  ctx.steps.push({ t: table, id, set: before, expect: after });
  return true;
}
function insertRow(ctx, table, row, undoBy) {
  const cols = Object.keys(row);
  const r = ctx.db.prepare(`INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map(c => row[c]));
  if (r.changes) ctx.steps.push({ t: table, del: undoBy || row });
  return !!r.changes;
}
function deleteRow(ctx, table, key) {
  const cols = Object.keys(key);
  const where = cols.map(c => c + ' = ?').join(' AND ');
  const cur = ctx.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(...cols.map(c => key[c]));
  if (!cur) return false;
  ctx.db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(...cols.map(c => key[c]));
  ctx.steps.push({ t: table, ins: cur });
  return true;
}
const linkPair = (x, y) => (x < y ? [x, y] : [y, x]);

// ---- the event ----
function recordOp(ctx, { op, item = null, effort = null, items = [], facts, reason = null, extra = {} }) {
  const eff = effort || (item ? item.effort_id : null);
  const refs = { op, effort: eff || null, ...(item ? { item: item.id } : {}), ...(items.length ? { items } : {}), steps: ctx.steps, ...extra, ...(ctx.batch ? { batch: ctx.batch } : {}), scope: item ? undefined : 'effort' };
  if (refs.scope === undefined) delete refs.scope;
  const stream = eff ? (st(ctx, 'SELECT stream_id FROM efforts WHERE id = ?', eff) || {}).stream_id || null : null;
  let at = ctx.now.getTime();
  for (let i = 0; i < 20; i += 1, at += 1) {
    const r = ctx.db.prepare('INSERT OR IGNORE INTO events (at, actor, kind, task_id, stream_id, refs, facts, source, shadow, op, actor_kind, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)')
      .run(new Date(at).toISOString(), ctx.actor, 'op', item ? item.id : null, stream, JSON.stringify(refs), oneLine(facts).slice(0, 600), 'ops', op, ctx.kind, reason ? oneLine(reason).slice(0, 400) : null);
    if (r.changes) { ctx.lastSeq = Number(r.lastInsertRowid); return ctx.lastSeq; }
  }
  throw new Error('could not write the operation event');
}

// ---- searching before creating ----
const cardPhrase = (hit) => (hit.type === 'effort' ? `card "${hit.title}"` : `card "${hit.effortTitle || hit.title}"`);
const ASK = 'Does this match what you already have? Extend it, or create new?';
function guardDuplicates(ctx, args, matches) {
  const prHits = matches.exact.filter(h => h.type === 'item' && h.how.includes('pr'));
  const choices = [{ action: 'extend', ids: matches.exact.map(h => h.id) }, { action: 'new' }];
  if (prHits.length) {
    const text = `This PR is already on ${cardPhrase(prHits[0])}. ${ASK}`;
    if (ctx.kind !== H) throw new OpError('refused', `${text} A PR is one item on one card: add your note to that card.`, { matches, choices: [{ action: 'extend', ids: prHits.map(h => h.id) }] });
    if (!args.override) throw new OpError('choose', text, { matches, choices, overridable: 'override' });
    return { reason: oneLine(args.reason) || 'override: the same PR on another card' };
  }
  const warn = [...matches.exact, ...matches.similar];
  if (!warn.length) return { reason: oneLine(args.reason) || null };
  const lines = warn.slice(0, 4).map(h => describeMatch(ctx.db, h));
  const text = `${lines.join('; ')}. ${ASK}`;
  if (ctx.kind === R) throw new OpError('refused', `${text} A rule does not create over a match.`, { matches, choices });
  if (ctx.kind === H) {
    if (!args.create_new) throw new OpError('choose', text, { matches, choices, overridable: 'create_new' });
    return { reason: oneLine(args.reason) || null };
  }
  const why = oneLine(args.new_because);
  if (!why) throw new OpError('choose', `${text} To create a new one anyway, pass new_because with one sentence on why.`, { matches, choices, overridable: 'new_because' });
  return { reason: why };
}

const KEYARGS = ['pr', 'ticket', 'branch', 'folder', 'terminal', 'run'];
function keysFromArgs(db, args) {
  const out = [];
  const pr = args.pr && normalizePr(db, args.pr);
  if (args.pr && !pr) throw new OpError('invalid', `Cannot read the PR "${args.pr}": use owner/repo#number or the GitHub link.`);
  if (pr) out.push({ kind: 'pr', key: pr });
  for (const t of [].concat(args.ticket || [])) { if (!isTicketKey(ticketKey(t))) throw new OpError('invalid', `"${t}" is not a ticket key like DLT-3511.`); out.push({ kind: 'ticket', key: ticketKey(t) }); }
  if (args.branch) out.push({ kind: 'branch', key: String(args.branch) });
  if (args.folder) { const f = String(args.folder).replace(/^decision:/, ''); for (const key of folderKeys(f)) out.push({ kind: 'folder', key }); }
  if (args.terminal) out.push({ kind: 'terminal', key: String(args.terminal) });
  if (args.run) out.push({ kind: 'run', key: String(args.run) });
  return out;
}

function freshId(ctx, table, base) {
  let id = base, n = 2;
  while (st(ctx, `SELECT 1 FROM ${table} WHERE id = ?`, id) || (table === 'efforts' && st(ctx, 'SELECT 1 FROM effort_aliases WHERE alias = ?', id))) id = `${base}-${n++}`;
  return id;
}
const iso = ctx => ctx.now.toISOString();

function addTagTo(ctx, effort, tag) {
  const t = slugTag(tag);
  if (!t) throw new OpError('invalid', 'A tag needs letters or digits.');
  return insertRow(ctx, 'effort_tags', { effort, tag: t });
}
function linkTo(ctx, x, y, kind = 'related') {
  if (x === y) throw new OpError('invalid', 'An effort cannot be related to itself.');
  const [a, b] = linkPair(x, y);
  return insertRow(ctx, 'effort_links', { a, b, kind, at: iso(ctx), by: ctx.actor });
}

// ---- the operations ----
const impl = {};

// 1. create_effort: title, area?, parent?, tags?, related? (efforts it picks up from, archived ones included), pr/ticket/branch/folder? (to search with)
function newEffort(ctx, args, { title, reason }) {
  const id = freshId(ctx, 'efforts', (args.prefix || '') + (slugOf(title) || 'effort'));
  ctx.db.prepare("INSERT INTO efforts (id, stream_id, title, status, created_at, source, parent_id, area, state, state_at, state_by, state_reason, updated_at) VALUES (?, NULL, ?, 'active', ?, ?, NULL, ?, 'open', ?, ?, ?, ?)")
    .run(id, title, iso(ctx), args.source || 'ops', args.area ? String(args.area).toLowerCase() : null, iso(ctx), ctx.kind === H ? STATE_BY_HUMAN : ctx.actor, reason, iso(ctx));
  ctx.steps.push({ t: 'efforts', drop: id }); // first, so an undo removes the effort last
  if (args.area && !AREA.test(String(args.area).toLowerCase())) throw new OpError('invalid', `"${args.area}" is not an area word (lowercase letters and hyphens).`);
  if (args.parent) {
    const p = effortOf(ctx, args.parent, { label: 'parent effort' });
    notMerged(p, 'The parent effort');
    if (p.parent_id) throw new OpError('invalid', `"${p.title}" is itself a sub-effort: sub-efforts go one level deep.`);
    setCols(ctx, 'efforts', id, { parent_id: p.id });
  }
  for (const t of [].concat(args.tags || [])) addTagTo(ctx, id, t);
  for (const r of [].concat(args.related || [])) {
    const other = effortOf(ctx, r, { survivor: true, label: 'related effort' });
    if (other.id !== id) linkTo(ctx, id, other.id);
  }
  codeFor(ctx.db, 'effort:' + id);
  return id;
}
impl.create_effort = (ctx, args) => {
  const title = oneLine(args.title);
  if (!/[\p{L}\p{N}]/u.test(title)) throw new OpError('invalid', 'An effort needs a title with letters or digits.');
  const matches = findMatches(ctx.db, { title, pr: args.pr, ticket: args.ticket, branch: args.branch, folder: args.folder });
  const { reason } = guardDuplicates(ctx, args, matches);
  const id = newEffort(ctx, args, { title, reason });
  recordOp(ctx, { op: 'create_effort', effort: id, facts: `Effort created: ${title}${args.related && [].concat(args.related).length ? ' (related to ' + [].concat(args.related).join(', ') + ')' : ''}`, reason });
  return { effortId: id, title, code: codeFor(ctx.db, 'effort:' + id) };
};

// 2. add_item: effort, kind, title, keys (pr, ticket, branch, folder, terminal, run), note?
function itemIdFor(ctx, effort, kind, title, keys) {
  const pr = keys.find(k => k.kind === 'pr');
  if (kind === 'pr' && pr) { const [path, n] = pr.key.split('#'); return freshId(ctx, 'tasks', `pr-${path.replace('/', '-')}-${n}`); }
  if (kind === 'decision') { const f = keys.find(k => k.kind === 'folder' && !k.key.startsWith('base:')); if (f) return freshId(ctx, 'tasks', 'decision:' + f.key); }
  if (kind === 'ticket') { const t = keys.find(k => k.kind === 'ticket'); if (t) return freshId(ctx, 'tasks', `ticket:${effort.id}/${t.key}`); }
  return freshId(ctx, 'tasks', `${kind}:${effort.id}/${slugOf(title) || kind}`);
}
const CALLER_ID = /^[a-z0-9][\w:./#-]{0,119}$/i;
// The repo as the caller wrote it (case kept, for the prs table): 'dialpad/design' from 'dialpad/design#612' or a GitHub link.
function prParts(db, raw, key) {
  const s = String(raw ?? '').trim();
  const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(s) || /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(s);
  if (m) return { repo: m[1], n: Number(m[2]) };
  const [repo, n] = String(key).split('#');
  return { repo, n: Number(n) };
}
impl.add_item = (ctx, args) => {
  const effort = effortOf(ctx, args.effort, { survivor: true });
  const kind = String(args.kind || '');
  if (!['worker', 'pr', 'decision', 'ticket', 'todo', 'question', 'idea'].includes(kind)) throw new OpError('invalid', `Unknown item kind "${kind}". Kinds: worker, pr, decision, ticket, todo, question, idea.`);
  const title = oneLine(args.title);
  if (!title) throw new OpError('invalid', 'An item needs a title.');
  if (kind === 'idea') return addIdea(ctx, effort, title, args);
  const keys = keysFromArgs(ctx.db, args);
  // Adopting a row a writer already stored (a proposal's decision card, a card the PR sweep made): it only gains an effort, and only while it has none.
  // Nothing is created, so there is nothing to search for.
  if (args.item) {
    const row = itemOf(ctx, args.item);
    notMerged(row, 'This item');
    if (row.effort_id === effort.id) return { itemId: row.id, existing: true, effortId: effort.id };
    if (row.effort_id) throw new OpError('refused', `${row.id} is already on card "${effortTitle(ctx, row.effort_id)}". Moving an item is the user's.`);
    setCols(ctx, 'tasks', row.id, { effort_id: effort.id, stream_id: row.stream_id || effort.stream_id || null });
    if (!row.item_kind) setCols(ctx, 'tasks', row.id, { item_kind: kind });
    for (const k of keys) insertRow(ctx, 'item_keys', { kind: k.kind, key: k.key, item_id: row.id, added_at: iso(ctx), added_by: ctx.actor });
    recordOp(ctx, { op: 'add_item', item: { ...row, effort_id: effort.id }, effort: effort.id, facts: `${row.item_kind || kind} placed on ${effort.title}: ${row.title}`, reason: args.new_because || args.reason });
    return { itemId: row.id, existing: false, adopted: true, effortId: effort.id };
  }
  const matches = findMatches(ctx.db, { title, pr: args.pr, ticket: args.ticket, branch: args.branch, folder: args.folder, terminal: args.terminal, run: args.run });
  // The same PR already on this effort is the same item: extend it.
  const same = matches.exact.find(h => h.type === 'item' && h.how.includes('pr') && h.effortId === effort.id && !h.survivor);
  if (same) {
    if (args.note) addEvent(ctx.db, { at: iso(ctx), actor: ctx.actor, card: same.id, kind: 'note', facts: oneLine(args.note).slice(0, 500) }, 'ops');
    return { itemId: same.id, existing: true, effortId: effort.id };
  }
  const { reason } = guardDuplicates(ctx, args, matches);
  let id;
  if (args.id) {
    id = String(args.id).trim();
    if (!CALLER_ID.test(id)) throw new OpError('invalid', `"${id}" is not a usable item id.`);
    if (st(ctx, 'SELECT 1 FROM tasks WHERE id = ?', id) || resolveEffort(ctx.db, id)) throw new OpError('invalid', `"${id}" already names a card or an effort: use it, or pick another id.`);
  } else id = itemIdFor(ctx, effort, kind, title, keys);
  const prKey = keys.find(k => k.kind === 'pr'), pr = prKey && prParts(ctx.db, args.pr, prKey.key);
  const col = kind === 'pr' && pr ? 'review' : 'todo';
  const card = { id, title, stream: effort.stream_id || effort.id, col, ...(pr ? { status: 'Awaiting review', prs: [{ n: pr.n, repo: pr.repo, state: 'open' }] } : {}) };
  ctx.db.prepare("INSERT INTO tasks (id, stream_id, effort_id, stage_id, title, status, kind, ref, branch, terminal, updated_at, source, data, item_kind) VALUES (?, ?, ?, ?, ?, ?, 'card', ?, ?, ?, ?, 'store', ?, ?)")
    .run(id, effort.stream_id || null, effort.id, col, title, pr ? 'Awaiting review' : null, (keys.find(k => k.kind === 'ticket') || {}).key || null, args.branch || null, args.terminal || null, iso(ctx), JSON.stringify(card), kind);
  ctx.steps.push({ t: 'tasks', drop: id });
  if (pr) ctx.db.prepare("INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, 'open')").run(id, pr.repo, pr.n);
  for (const k of keys) insertRow(ctx, 'item_keys', { kind: k.kind, key: k.key, item_id: id, added_at: iso(ctx), added_by: ctx.actor });
  const item = st(ctx, 'SELECT * FROM tasks WHERE id = ?', id);
  recordOp(ctx, { op: 'add_item', item, effort: effort.id, facts: `${kind} added: ${title}`, reason });
  return { itemId: id, existing: false, effortId: effort.id };
};

// An idea is not a card: it has no column, no keys and no duplicate search (an idea is free text), and it never counts toward a next step. It lives in
// the `ideas` table (lib/modelschema.mjs) and is listed at the top of its effort's drawer.
const IDEA_NOTE_MAX = 4000, IDEA_EVAL_MAX = 8000, IDEA_TITLE_MAX = 200;
function addIdea(ctx, effort, title, args) {
  if (effort.state === 'archived') throw new OpError('invalid', `"${effort.title}" is archived: ideas go on an open effort.`);
  if (title.length > IDEA_TITLE_MAX) throw new OpError('invalid', `An idea title holds at most ${IDEA_TITLE_MAX} characters; put the rest in the note.`);
  const note = String(args.note ?? '').trim();
  if (note.length > IDEA_NOTE_MAX) throw new OpError('invalid', `An idea note holds at most ${IDEA_NOTE_MAX} characters.`);
  const id = freshId(ctx, 'ideas', `idea:${effort.id}/${slugOf(title) || 'idea'}`);
  insertRow(ctx, 'ideas', { id, effort_id: effort.id, title, note: note || null, status: 'potential', created_at: iso(ctx), created_by: ctx.kind === H ? STATE_BY_HUMAN : ctx.actor, status_at: iso(ctx), status_by: ctx.kind === H ? STATE_BY_HUMAN : ctx.actor }, { id });
  recordOp(ctx, { op: 'add_item', effort: effort.id, facts: `idea added: ${title}`, reason: args.reason, extra: { idea: id } });
  return { itemId: id, ideaId: id, existing: false, effortId: effort.id };
}
function ideaOf(ctx, ref) {
  const row = st(ctx, 'SELECT * FROM ideas WHERE id = ?', String(ref ?? '').trim());
  if (!row) throw new OpError('not_found', `No idea "${ref}".`);
  return row;
}
// The statuses only the user sets. Once one is set, a chief no longer touches the idea.
const USER_DECIDED = ['accepted', 'dropped', 'proceeding', 'researching', 'archived'];
const decidedWord = s => ({ accepted: 'accepted', dropped: 'dropped', proceeding: 'started', researching: 'asked for research on', archived: 'archived' })[s];
// set_idea_status: item (the idea id), status. A person sets any status (accepted, dropped, proceeding, researching, archived included); a registered chief
// only evaluating or evaluated, and evaluated only through evaluate_idea (the write-up is the point of it).
impl.set_idea_status = (ctx, args) => {
  const idea = ideaOf(ctx, args.item), status = String(args.status || '');
  if (!IDEA_STATUSES.includes(status)) throw new OpError('invalid', `"${status}" is not an idea status. Statuses: ${IDEA_STATUSES.join(', ')}.`);
  if (ctx.chief && !['evaluating', 'evaluated'].includes(status)) throw new OpError('refused', 'A chief of staff marks an idea evaluating or evaluated. Accepting or dropping one is the user\'s.');
  if (status === 'evaluated' && !idea.evaluation) throw new OpError('invalid', 'An idea is evaluated by writing how it could be done: use evaluate_idea.');
  if (ctx.chief && USER_DECIDED.includes(idea.status)) throw new OpError('refused', `The user already ${decidedWord(idea.status)} this idea.`);
  if (!setCols(ctx, 'ideas', idea.id, { status, status_at: iso(ctx), status_by: ctx.kind === H ? STATE_BY_HUMAN : ctx.actor })) return { itemId: idea.id, unchanged: true };
  recordOp(ctx, { op: 'set_idea_status', effort: idea.effort_id, facts: `Idea ${status}: ${idea.title}`, reason: args.reason, extra: { idea: idea.id, status } });
  return { itemId: idea.id, ideaId: idea.id, status };
};
// evaluate_idea: item (the idea id), evaluation (how it could be done, plain text). Stores the text and sets the status to evaluated. A person may write one too.
impl.evaluate_idea = (ctx, args) => {
  const idea = ideaOf(ctx, args.item), text = String(args.evaluation ?? '').trim();
  if (!text) throw new OpError('invalid', 'An evaluation says how the idea could be done: give evaluation text.');
  if (text.length > IDEA_EVAL_MAX) throw new OpError('invalid', `An evaluation holds at most ${IDEA_EVAL_MAX} characters; put the detail in a document (doc.mjs put) and link it.`);
  if (USER_DECIDED.includes(idea.status)) throw new OpError('refused', `The user already ${decidedWord(idea.status)} this idea.`);
  setCols(ctx, 'ideas', idea.id, { evaluation: text, evaluated_at: iso(ctx), evaluated_by: ctx.kind === H ? STATE_BY_HUMAN : ctx.actor, status: 'evaluated', status_at: iso(ctx), status_by: ctx.kind === H ? STATE_BY_HUMAN : ctx.actor });
  recordOp(ctx, { op: 'evaluate_idea', effort: idea.effort_id, facts: `Idea evaluated: ${idea.title}`, reason: args.reason, extra: { idea: idea.id } });
  return { itemId: idea.id, ideaId: idea.id, status: 'evaluated' };
};

// 3. attach_key: item, kind (pr|ticket|branch|folder), key
impl.attach_key = (ctx, args) => {
  const item = itemOf(ctx, args.item);
  notMerged(item, 'This item');
  const kind = String(args.kind || '');
  if (!['pr', 'ticket', 'branch', 'folder'].includes(kind)) throw new OpError('invalid', 'A key is a pr, ticket, branch or folder.');
  const keys = keysFromArgs(ctx.db, { [kind]: args.key });
  const other = findMatches(ctx.db, { [kind]: args.key }, { skip: item.id });
  const elsewhere = { ...other, exact: other.exact.filter(h => h.type === 'item' && h.effortId !== item.effort_id), similar: [] };
  if (elsewhere.exact.length) guardDuplicates(ctx, args, elsewhere);
  let added = 0;
  for (const k of keys) added += insertRow(ctx, 'item_keys', { kind: k.kind, key: k.key, item_id: item.id, added_at: iso(ctx), added_by: ctx.actor }) ? 1 : 0;
  if (!added) return { itemId: item.id, added: 0 };
  recordOp(ctx, { op: 'attach_key', item, facts: `${kind} ${args.key} attached to ${item.title}`, reason: args.reason });
  return { itemId: item.id, added };
};

// 5/6. mark_item_done, reopen_item (the item, not the effort)
impl.mark_item_done = (ctx, args) => {
  const item = itemOf(ctx, args.item);
  notMerged(item, 'This item');
  if (ctx.kind === A) {
    const mine = item.item_kind === 'worker' && [item.terminal, ...(args.runs || [])].includes(ctx.actor);
    if (!mine) throw new OpError('refused', 'An agent can only mark its own worker item done (through finish). Ask the chief or the user for any other.');
  }
  if (ctx.kind === R && !st(ctx, "SELECT 1 FROM item_keys WHERE kind = 'pr' AND item_id = ?", item.id)) throw new OpError('refused', 'A rule marks only an item that carries a merged PR done.');
  if (item.done_at) return { itemId: item.id, already: true };
  setCols(ctx, 'tasks', item.id, { done_at: iso(ctx), done_by: ctx.kind === H ? STATE_BY_HUMAN : ctx.actor });
  recordOp(ctx, { op: 'mark_item_done', item, facts: `Marked done: ${item.title}`, reason: args.note || args.reason });
  return { itemId: item.id };
};
impl.reopen_item = (ctx, args) => {
  const item = itemOf(ctx, args.item);
  notMerged(item, 'This item');
  if (!setCols(ctx, 'tasks', item.id, { done_at: null, done_by: null })) return { itemId: item.id, already: true };
  recordOp(ctx, { op: 'reopen_item', item, facts: `Reopened: ${item.title}`, reason: args.reason });
  return { itemId: item.id };
};
impl.rename_item = (ctx, args) => {
  const item = itemOf(ctx, args.item);
  notMerged(item, 'This item');
  const title = oneLine(args.title);
  if (!title) throw new OpError('invalid', 'An item needs a title.');
  if (!setCols(ctx, 'tasks', item.id, { title })) return { itemId: item.id, unchanged: true };
  recordOp(ctx, { op: 'rename_item', item, facts: `Item renamed: ${item.title} -> ${title}`, reason: args.reason });
  return { itemId: item.id };
};

// ---- a registered chief archives work that is done ----
// A chief is a caller whose role (chief:dialpad or chief:ada) and address match the ACTIVE row in `agents`: the check spawn_agent and stop_agent use.
// The caller says who it claims to be (req.chief); it never says that it is a person, and a lead, worker or unregistered agent is refused.
export function checkChief(db, { role, address } = {}) {
  const r = String(role || '').trim().toLowerCase();
  if (!/^chief:(dialpad|ada)$/.test(r)) return { ok: false, error: 'Only a chief of staff may archive: the role must be chief:dialpad or chief:ada.' };
  if (!validAddress(address)) return { ok: false, error: 'Give the terminal address you registered the chief role with (a terminal such as t1).' };
  const h = holderOf(db, r);
  if (!h || h.address !== address) return { ok: false, error: `${r} is not held by ${address} right now. Register first: node ~/notes/board/bin/board-register.mjs --role ${r} --address ${address}` };
  return { ok: true, role: r, address };
}
// Done means the board can see it: the item is marked done, or the column the page last drew for it is Done (a merged or closed PR, an answered
// decision, a finished worker), or the stored stage is done, or every PR on it is merged or closed.
function itemDone(ctx, it) {
  if (it.done_at) return true;
  const col = st(ctx, 'SELECT col FROM card_cols WHERE task_id = ?', it.id);
  if (col) return col.col === 'done';
  if (it.stage_id === 'done') return true;
  const prs = ctx.db.prepare('SELECT state FROM prs WHERE task_id = ?').all(it.id);
  return prs.length > 0 && prs.every(p => p.state === 'merged' || p.state === 'closed');
}
const APPROVED_HINT = 'If the user told you to archive it anyway, pass approved_by with who said so.';
// What a chief must write: a reason (one sentence), and optionally who approved archiving something not done. -> the text stored as the reason.
function chiefReason(args) {
  const why = oneLine(args.reason);
  if (!why) throw new OpError('invalid', 'A chief archives with a reason: one plain sentence on why this is done.');
  const by = oneLine(args.approved_by);
  return { text: by ? `${why} (approved by ${by})` : why, approvedBy: by || null };
}
const KIND_WORD = { worker: 'agent still working', decision: 'decision still open', pr: 'PR not merged', ticket: 'ticket open', todo: 'to-do open', question: 'question open' };
function openNote(open) {
  const by = new Map();
  for (const i of open) { const w = KIND_WORD[i.item_kind] || 'item open'; by.set(w, (by.get(w) || 0) + 1); }
  return [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([w, n]) => `${n} ${w}`).join(', ');
}

// archive_item: item, reason?. The item leaves the columns and stays searchable (the archive list). A person, or a registered chief (reason required,
// only when the item is done unless approved_by names who said to archive it); undo restores it.
impl.archive_item = (ctx, args) => {
  const item = itemOf(ctx, args.item);
  notMerged(item, 'This item');
  const chief = ctx.chief ? chiefReason(args) : null;
  if (item.archived_at) return { itemId: item.id, already: true };
  if (ctx.kind === R && !itemDone(ctx, item)) throw new OpError('refused', `"${item.title}" is not done: a rule archives only done work.`);
  if (chief && !chief.approvedBy && !itemDone(ctx, item)) throw new OpError('refused', `"${item.title}" is not done yet (${KIND_WORD[item.item_kind] || 'item open'}). ${APPROVED_HINT}`, { open: [item.id] });
  const at = iso(ctx), reason = chief ? chief.text : oneLine(args.reason) || null;
  setCols(ctx, 'tasks', item.id, { archived_at: at });
  insertRow(ctx, 'archive', { task_id: item.id, at, title: String(item.title).slice(0, 200), reason, by: chief ? 'chief' : STATE_BY_HUMAN }, { task_id: item.id });
  recordOp(ctx, { op: 'archive_item', item, facts: `Archived${chief ? ' by chief' : ''}: ${item.title}`, reason, extra: chief ? { by: 'chief', chief: ctx.chief.role, ...(chief.approvedBy ? { approvedBy: chief.approvedBy } : {}) } : {} });
  return { itemId: item.id };
};

// 7. move_item: item, to (effort), reason?
impl.move_item = (ctx, args) => {
  const item = itemOf(ctx, args.item);
  notMerged(item, 'This item');
  const to = effortOf(ctx, args.to, { label: 'effort to move to' });
  if (to.merged_into) throw new OpError('invalid', `"${to.title}" was merged into ${to.merged_into}: move it there.`, { survivor: to.merged_into });
  if (to.state === 'archived') throw new OpError('invalid', `"${to.title}" is archived and stays archived. Create a new effort (related to it) and move the item there.`);
  if (item.effort_id === to.id) return { itemId: item.id, unchanged: true };
  const from = item.effort_id;
  setCols(ctx, 'tasks', item.id, { effort_id: to.id, stream_id: item.stream_id || to.stream_id || null });
  recordOp(ctx, { op: 'move_item', item, effort: to.id, facts: `Moved ${item.title} from ${effortTitle(ctx, from) || 'no effort'} to ${to.title}`, reason: args.reason, extra: { from } });
  return { itemId: item.id, from, to: to.id };
};

// 8. merge_items: item (the duplicate), into (the survivor), reason?, confirm? (different efforts)
impl.merge_items = (ctx, args) => {
  const dup = itemOf(ctx, args.item), keep0 = itemOf(ctx, args.into);
  notMerged(dup, 'The duplicate');
  const keepId = survivorOf(ctx.db, 'tasks', keep0.id), keep = st(ctx, 'SELECT * FROM tasks WHERE id = ?', keepId);
  if (keep.id === dup.id) throw new OpError('invalid', 'An item cannot be merged into itself.');
  if (ctx.kind === R) {
    const prs = id => new Set(ctx.db.prepare("SELECT key FROM item_keys WHERE kind = 'pr' AND item_id = ?").all(id).map(r => r.key));
    const a = prs(dup.id), shared = [...prs(keep.id)].some(k => a.has(k));
    if (!shared || dup.effort_id !== keep.effort_id) throw new OpError('refused', 'A rule merges two items only when they carry the same PR on the same effort.');
  } else if (dup.effort_id !== keep.effort_id && !args.confirm) {
    throw new OpError('confirm', `These two sit on different efforts (${effortTitle(ctx, dup.effort_id) || 'none'} and ${effortTitle(ctx, keep.effort_id) || 'none'}). Merge anyway?`, { dup: dup.id, into: keep.id });
  }
  setCols(ctx, 'tasks', dup.id, { merged_into: keep.id, merged_at: iso(ctx), merged_by: ctx.kind === H ? STATE_BY_HUMAN : ctx.actor });
  for (const child of ctx.db.prepare('SELECT id FROM tasks WHERE merged_into = ?').all(dup.id)) if (child.id !== dup.id) setCols(ctx, 'tasks', child.id, { merged_into: keep.id });
  recordOp(ctx, { op: 'merge_items', item: dup, effort: keep.effort_id, items: [keep.id], facts: `Merged ${dup.title} into ${keep.title}`, reason: args.reason, extra: { into: keep.id } });
  return { itemId: dup.id, into: keep.id };
};

// 9. split_effort: effort, title, items (ids or codes), reason?
impl.split_effort = (ctx, args) => {
  const effort = effortOf(ctx, args.effort);
  notMerged(effort, 'This effort');
  const title = oneLine(args.title);
  if (!/[\p{L}\p{N}]/u.test(title)) throw new OpError('invalid', 'The new effort needs a title with letters or digits.');
  const chosen = [...new Set([].concat(args.items || []).map(r => itemOf(ctx, r).id))];
  if (!chosen.length) throw new OpError('invalid', 'Choose at least one item to move to the new effort.');
  const mine = new Set(ctx.db.prepare('SELECT id FROM tasks WHERE effort_id = ? AND merged_into IS NULL').all(effort.id).map(r => r.id));
  const stray = chosen.filter(id => !mine.has(id));
  if (stray.length) throw new OpError('invalid', `${stray.join(', ')} is not an item of ${effort.title}.`);
  if (chosen.length === mine.size) throw new OpError('invalid', 'Choosing every item is a rename, not a split.');
  const matches = findMatches(ctx.db, { title });
  const { reason } = guardDuplicates(ctx, args, matches);
  const id = newEffort(ctx, { area: effort.area, tags: args.tags }, { title, reason: oneLine(args.reason) || reason });
  linkTo(ctx, effort.id, id);
  for (const itemId of chosen) { const it = st(ctx, 'SELECT * FROM tasks WHERE id = ?', itemId); setCols(ctx, 'tasks', itemId, { effort_id: id, stream_id: it.stream_id }); }
  recordOp(ctx, { op: 'split_effort', effort: id, items: chosen, facts: `${effort.title} split: ${chosen.length} item${chosen.length === 1 ? '' : 's'} moved to the new effort ${title}`, reason: args.reason, extra: { from: effort.id } });
  return { effortId: id, from: effort.id, moved: chosen };
};

// 10. merge_efforts: effort (the duplicate), into (the survivor), reason?
impl.merge_efforts = (ctx, args) => {
  const dup = effortOf(ctx, args.effort);
  notMerged(dup, 'The duplicate');
  const keep = effortOf(ctx, args.into, { survivor: true, label: 'effort to merge into' });
  if (keep.id === dup.id) throw new OpError('invalid', 'An effort cannot be merged into itself.');
  if (keep.state === 'archived') throw new OpError('invalid', `"${keep.title}" is archived and stays archived: merge into a live effort.`);
  const kids = ctx.db.prepare('SELECT id FROM efforts WHERE parent_id = ?').all(dup.id);
  // The Organize page does not merge milestones (an effort with a parent), or an effort that has them: they stay put.
  if (args.no_milestones && (dup.parent_id || keep.parent_id || kids.length)) throw new OpError('invalid', `Milestones are not merged: "${(dup.parent_id || kids.length ? dup : keep).title}" is a milestone or has milestones.`);
  if (kids.length && keep.parent_id) throw new OpError('invalid', `"${dup.title}" has sub-efforts and "${keep.title}" is itself a sub-effort: sub-efforts go one level deep.`);
  if (keep.parent_id === dup.id) throw new OpError('invalid', `"${keep.title}" is a sub-effort of "${dup.title}": merge it out first.`);
  const moved = ctx.db.prepare('SELECT id, stream_id FROM tasks WHERE effort_id = ?').all(dup.id);
  for (const t of moved) setCols(ctx, 'tasks', t.id, { effort_id: keep.id });
  for (const k of kids) setCols(ctx, 'efforts', k.id, { parent_id: keep.id });
  for (const { tag } of ctx.db.prepare('SELECT tag FROM effort_tags WHERE effort = ?').all(dup.id)) { addTagTo(ctx, keep.id, tag); deleteRow(ctx, 'effort_tags', { effort: dup.id, tag }); }
  // Related links follow the survivor (a link between the two of them just goes).
  for (const l of ctx.db.prepare('SELECT * FROM effort_links WHERE a = ? OR b = ?').all(dup.id, dup.id)) {
    const other = l.a === dup.id ? l.b : l.a;
    deleteRow(ctx, 'effort_links', { a: l.a, b: l.b, kind: l.kind });
    if (other !== keep.id && other !== dup.id) linkTo(ctx, keep.id, other, l.kind);
  }
  insertRow(ctx, 'effort_aliases', { alias: dup.id, effort_id: keep.id });
  setCols(ctx, 'efforts', dup.id, { state: 'merged', merged_into: keep.id, state_at: iso(ctx), state_by: STATE_BY_HUMAN, state_reason: oneLine(args.reason) || null, updated_at: iso(ctx), parent_id: null });
  setCols(ctx, 'efforts', keep.id, { updated_at: iso(ctx) });
  recordOp(ctx, { op: 'merge_efforts', effort: keep.id, items: moved.map(t => t.id), facts: `Merged ${dup.title} into ${keep.title}: ${moved.length} item${moved.length === 1 ? '' : 's'} moved`, reason: args.reason, extra: { merged: dup.id } });
  return { effortId: dup.id, into: keep.id, moved: moved.length };
};

impl.rename_effort = (ctx, args) => {
  const e = effortOf(ctx, args.effort);
  notMerged(e, 'This effort');
  const title = oneLine(args.title);
  if (!title) throw new OpError('invalid', 'An effort needs a title.');
  if (!setCols(ctx, 'efforts', e.id, { title, updated_at: iso(ctx) })) return { effortId: e.id, unchanged: true };
  recordOp(ctx, { op: 'rename_effort', effort: e.id, facts: `Effort renamed: ${e.title} -> ${title}`, reason: args.reason });
  return { effortId: e.id };
};
impl.set_area = (ctx, args) => {
  const e = effortOf(ctx, args.effort);
  notMerged(e, 'This effort');
  const area = String(args.area || '').trim().toLowerCase();
  const known = new Set(['dialpad', 'ada', ...ctx.db.prepare('SELECT DISTINCT area FROM efforts WHERE area IS NOT NULL').all().map(r => r.area), ...ctx.db.prepare('SELECT DISTINCT area FROM streams WHERE area IS NOT NULL').all().map(r => String(r.area).toLowerCase())]);
  if (!AREA.test(area)) throw new OpError('invalid', `"${args.area}" is not an area word (lowercase letters and hyphens).`);
  if (!known.has(area) && !args.new_area) throw new OpError('invalid', `Unknown area "${area}". Known areas: ${[...known].sort().join(', ')}. Pass new_area to add one.`, { known: [...known].sort() });
  if (!setCols(ctx, 'efforts', e.id, { area, updated_at: iso(ctx) })) return { effortId: e.id, unchanged: true };
  recordOp(ctx, { op: 'set_area', effort: e.id, facts: `${e.title}: area set to ${area}`, reason: args.reason });
  return { effortId: e.id, area };
};
// set_organize_area: effort, area (an id from organize/draft-areas.json, Unsorted included). The area a person chose on the Organize page; it wins over the
// draft file. It is its own column: `efforts.area` is the login org and is never touched here. A sub-effort follows its parent, so it has none.
impl.set_organize_area = (ctx, args) => {
  const e = effortOf(ctx, args.effort);
  notMerged(e, 'This effort');
  if (e.parent_id) throw new OpError('invalid', `"${e.title}" is a milestone: it follows its parent effort's area.`);
  const area = String(args.area || '').trim().toLowerCase(), known = organizeAreaIds();
  if (!known.includes(area)) throw new OpError('invalid', `Unknown area "${args.area}". Areas: ${known.join(', ')}.`, { known });
  if (!setCols(ctx, 'efforts', e.id, { organize_area: area })) return { effortId: e.id, area, unchanged: true };
  recordOp(ctx, { op: 'set_organize_area', effort: e.id, facts: `${e.title}: organize area set to ${area}`, reason: args.reason });
  return { effortId: e.id, area };
};
// keep_effort: effort. Quiet means open with no card activity for 14 days; Keep snoozes that flag for 14 more days. It changes nothing else.
impl.keep_effort = (ctx, args) => {
  const e = effortOf(ctx, args.effort);
  notMerged(e, 'This effort');
  if (e.state !== 'open') throw new OpError('invalid', `"${e.title}" is ${e.state}: only an open effort can be quiet.`);
  const until = new Date(ctx.now.getTime() + KEEP_DAYS * 864e5).toISOString();
  setCols(ctx, 'efforts', e.id, { quiet_until: until });
  recordOp(ctx, { op: 'keep_effort', effort: e.id, facts: `${e.title}: kept, no longer shown as quiet until ${until.slice(0, 10)}`, reason: args.reason });
  return { effortId: e.id, until };
};
impl.set_parent = (ctx, args) => {
  const e = effortOf(ctx, args.effort);
  notMerged(e, 'This effort');
  let parent = null;
  if (args.parent) {
    parent = effortOf(ctx, args.parent, { label: 'parent effort' });
    notMerged(parent, 'The parent effort');
    if (parent.id === e.id) throw new OpError('invalid', 'An effort cannot be its own parent.');
    if (parent.parent_id) throw new OpError('invalid', `"${parent.title}" is itself a sub-effort: sub-efforts go one level deep.`);
    if (st(ctx, 'SELECT 1 FROM efforts WHERE parent_id = ?', e.id)) throw new OpError('invalid', `"${e.title}" has sub-efforts of its own: sub-efforts go one level deep.`);
  }
  if (!setCols(ctx, 'efforts', e.id, { parent_id: parent ? parent.id : null, updated_at: iso(ctx) })) return { effortId: e.id, unchanged: true };
  recordOp(ctx, { op: 'set_parent', effort: e.id, facts: parent ? `${e.title} is now a sub-effort of ${parent.title}` : `${e.title} is no longer a sub-effort`, reason: args.reason });
  return { effortId: e.id, parent: parent ? parent.id : null };
};

// 15-17. the lifecycle: park, unpark, close, archive. A person only (a registered chief may also archive a done effort); an archived effort is never opened again.
function transition(op, { from, to, verb }) {
  return (ctx, args) => {
    const e = effortOf(ctx, args.effort);
    notMerged(e, 'This effort');
    if (!from.includes(e.state)) throw new OpError('invalid', `"${e.title}" is ${e.state}: it cannot be ${verb}${e.state === 'archived' ? '. Restore it first' : ''}.`);
    const chief = to === 'archived' && ctx.chief ? chiefReason(args) : null;
    if (chief) {
      // A chief archives only a finished effort: every live item done (so no agent is working and nothing waits on the user), no open sub-effort.
      // approved_by is for the chief passing on the user's word that an unfinished one may go.
      if (!chief.approvedBy) {
        const items = ctx.db.prepare('SELECT * FROM tasks WHERE effort_id = ? AND archived_at IS NULL AND merged_into IS NULL').all(e.id);
        const open = items.filter(i => !itemDone(ctx, i));
        const kids = ctx.db.prepare("SELECT title FROM efforts WHERE parent_id = ? AND state IN ('open', 'parked')").all(e.id);
        if (open.length) throw new OpError('refused', `"${e.title}" is not done: ${open.length} item${open.length === 1 ? ' is' : 's are'} still open (${openNote(open)}). ${APPROVED_HINT}`, { open: open.map(i => i.id) });
        if (kids.length) throw new OpError('refused', `"${e.title}" is not done: its sub-effort${kids.length === 1 ? '' : 's'} ${kids.map(k => `"${k.title}"`).join(', ')} ${kids.length === 1 ? 'is' : 'are'} still open. ${APPROVED_HINT}`);
        if (!items.length) throw new OpError('refused', `"${e.title}" has no items, so nothing shows that it is done. ${APPROVED_HINT}`);
      }
    } else if (to === 'archived' && !args.confirm) {
      const open = ctx.db.prepare("SELECT item_kind k, COUNT(*) n FROM tasks WHERE effort_id = ? AND archived_at IS NULL AND merged_into IS NULL AND done_at IS NULL AND stage_id <> 'done' GROUP BY 1").all(e.id);
      const n = open.reduce((s, r) => s + r.n, 0);
      if (n) throw new OpError('confirm', `${n} item${n === 1 ? ' is' : 's are'} still open on "${e.title}" (${open.map(r => `${r.n} ${r.k || 'item'}`).join(', ')}). Archive anyway?`, { open });
    }
    const reason = chief ? chief.text : oneLine(args.reason) || null;
    setCols(ctx, 'efforts', e.id, { state: to, state_at: iso(ctx), state_by: chief ? 'chief' : STATE_BY_HUMAN, state_reason: reason, updated_at: iso(ctx) });
    recordOp(ctx, { op, effort: e.id, facts: `${e.title}: ${to === 'open' ? 'unparked' : to === 'done' ? 'closed' : to}${chief ? ' by chief' : ''}`, reason: chief ? chief.text : args.reason, extra: chief ? { by: 'chief', chief: ctx.chief.role, ...(chief.approvedBy ? { approvedBy: chief.approvedBy } : {}) } : {} });
    return { effortId: e.id, state: to };
  };
}
impl.park_effort = transition('park_effort', { from: ['open'], to: 'parked', verb: 'parked' });
impl.unpark_effort = transition('unpark_effort', { from: ['parked'], to: 'open', verb: 'unparked' });
impl.close_effort = transition('close_effort', { from: ['open', 'parked'], to: 'done', verb: 'closed' });
// restore_effort: effort, reason?. An archived (or closed) effort is open again, with its items as they were. A person only; undo archives it again.
impl.restore_effort = (ctx, args) => {
  const e = effortOf(ctx, args.effort);
  notMerged(e, 'This effort');
  if (!['archived', 'done'].includes(e.state)) throw new OpError('invalid', `"${e.title}" is ${e.state}, not archived.`);
  setCols(ctx, 'efforts', e.id, { state: 'open', state_at: iso(ctx), state_by: STATE_BY_HUMAN, state_reason: oneLine(args.reason) || null, updated_at: iso(ctx) });
  recordOp(ctx, { op: 'restore_effort', effort: e.id, facts: `${e.title}: restored`, reason: args.reason });
  return { effortId: e.id, state: 'open' };
};
// restore_item: item, reason?. An archived item is back in its column; a done one is open again. A person only; undo puts it back.
impl.restore_item = (ctx, args) => {
  const item = itemOf(ctx, args.item);
  notMerged(item, 'This item');
  if (!item.archived_at && !item.done_at) return { itemId: item.id, already: true };
  if (item.archived_at) { setCols(ctx, 'tasks', item.id, { archived_at: null }); deleteRow(ctx, 'archive', { task_id: item.id }); }
  if (item.done_at) setCols(ctx, 'tasks', item.id, { done_at: null, done_by: null });
  recordOp(ctx, { op: 'restore_item', item, facts: `Restored: ${item.title}`, reason: args.reason });
  return { itemId: item.id };
};
impl.archive_effort = transition('archive_effort', { from: ['open', 'parked', 'done'], to: 'archived', verb: 'archived' });

impl.add_tag = (ctx, args) => {
  const e = effortOf(ctx, args.effort);
  notMerged(e, 'This effort');
  if (!addTagTo(ctx, e.id, args.tag)) return { effortId: e.id, unchanged: true };
  recordOp(ctx, { op: 'add_tag', effort: e.id, facts: `${e.title}: tag ${slugTag(args.tag)} added`, reason: args.reason });
  return { effortId: e.id, tag: slugTag(args.tag) };
};
impl.remove_tag = (ctx, args) => {
  const e = effortOf(ctx, args.effort);
  if (!deleteRow(ctx, 'effort_tags', { effort: e.id, tag: slugTag(args.tag) })) return { effortId: e.id, unchanged: true };
  recordOp(ctx, { op: 'remove_tag', effort: e.id, facts: `${e.title}: tag ${slugTag(args.tag)} removed`, reason: args.reason });
  return { effortId: e.id, tag: slugTag(args.tag) };
};
impl.link_related = (ctx, args) => {
  const e = effortOf(ctx, args.effort, { survivor: true }), o = effortOf(ctx, args.other, { survivor: true, label: 'related effort' });
  if (!linkTo(ctx, e.id, o.id)) return { effortId: e.id, unchanged: true };
  recordOp(ctx, { op: 'link_related', effort: e.id, facts: `${e.title} is now related to ${o.title}`, reason: args.reason, extra: { other: o.id } });
  return { effortId: e.id, other: o.id };
};
impl.unlink_related = (ctx, args) => {
  const e = effortOf(ctx, args.effort), o = effortOf(ctx, args.other, { label: 'related effort' });
  const [a, b] = linkPair(e.id, o.id);
  if (!deleteRow(ctx, 'effort_links', { a, b, kind: 'related' })) return { effortId: e.id, unchanged: true };
  recordOp(ctx, { op: 'unlink_related', effort: e.id, facts: `${e.title} is no longer related to ${o.title}`, reason: args.reason, extra: { other: o.id } });
  return { effortId: e.id, other: o.id };
};

// 19. undo: reverse one operation from its stored steps. Refused when a later operation changed the same field.
const UNDO_TABLES = new Set(['archive', 'efforts', 'tasks', 'ideas', 'effort_tags', 'effort_links', 'item_keys', 'effort_aliases']);
function undoOne(ctx, seq, reason) {
  const ev = st(ctx, "SELECT seq, op, task_id, refs, facts FROM events WHERE seq = ? AND kind = 'op'", Number(seq));
  if (!ev) throw new OpError('not_found', `No operation ${seq}.`);
  const refs = JSON.parse(ev.refs || '{}');
  if (ev.op === 'undo' || !Array.isArray(refs.steps) || !refs.steps.length) throw new OpError('invalid', 'This operation cannot be undone.');
  if (ctx.db.prepare("SELECT 1 FROM events WHERE kind = 'op' AND op = 'undo' AND json_extract(refs, '$.undid') = ?").get(ev.seq)) throw new OpError('invalid', 'This operation was already undone.');
  const steps = [...refs.steps].reverse();
  // Check every step before changing anything, so a conflict leaves everything as it was.
  for (const s of steps) {
    if (!UNDO_TABLES.has(s.t)) throw new OpError('invalid', 'This operation cannot be undone (unknown step).');
    if (s.set) {
      const cur = st(ctx, `SELECT * FROM ${s.t} WHERE id = ?`, s.id);
      if (!cur) throw new OpError('conflict', `${s.id} no longer exists, so this cannot be undone.`);
      for (const [k, v] of Object.entries(s.expect || {})) if ((cur[k] ?? null) !== v) throw new OpError('conflict', `A later change touched ${s.id} (${k} is now ${cur[k] ?? 'empty'}), so this cannot be undone safely.`, { field: k, id: s.id });
    }
  }
  for (const s of steps) {
    if (s.set) {
      const keys = Object.keys(s.set);
      ctx.db.prepare(`UPDATE ${s.t} SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map(k => s.set[k]), s.id);
    } else if (s.drop) ctx.db.prepare(`DELETE FROM ${s.t} WHERE id = ?`).run(s.drop);
    else if (s.del) { const c = Object.keys(s.del); ctx.db.prepare(`DELETE FROM ${s.t} WHERE ${c.map(k => k + ' = ?').join(' AND ')}`).run(...c.map(k => s.del[k])); }
    else if (s.ins) { const c = Object.keys(s.ins); ctx.db.prepare(`INSERT OR IGNORE INTO ${s.t} (${c.join(', ')}) VALUES (${c.map(() => '?').join(', ')})`).run(...c.map(k => s.ins[k])); }
  }
  ctx.steps = [];
  const item = ev.task_id ? st(ctx, 'SELECT * FROM tasks WHERE id = ?', ev.task_id) : null;
  recordOp(ctx, { op: 'undo', item, effort: refs.effort || null, facts: `Undid: ${ev.facts}`, reason, extra: { undid: ev.seq } });
  return ev.seq;
}
// undo: { seq } reverses one operation. { batch } reverses every operation a batch ran, newest first, as one transaction: if any of them
// can no longer be undone (a later change touched it) none is, and the answer says which.
impl.undo = (ctx, args) => {
  if (args.batch) {
    const evs = ctx.db.prepare("SELECT seq FROM events WHERE kind = 'op' AND op != 'undo' AND json_extract(refs, '$.batch') = ? ORDER BY seq DESC").all(String(args.batch));
    const todo = evs.filter(e => !ctx.db.prepare("SELECT 1 FROM events WHERE kind = 'op' AND op = 'undo' AND json_extract(refs, '$.undid') = ?").get(e.seq));
    if (!todo.length) throw new OpError('not_found', evs.length ? 'This batch was already undone.' : `No batch ${args.batch}.`);
    const undid = todo.map(e => { ctx.steps = []; return undoOne(ctx, e.seq, args.reason); });
    return { undid: undid[0], undidAll: undid, batch: String(args.batch) };
  }
  return { undid: undoOne(ctx, args.seq, args.reason) };
};

// ---- a restore point before the operations that rewrite many rows ----
// A batch, an effort merge or split and an effort archive touch every item of an effort. Before one runs, the store is copied to backups/ beside it
// (lib/backup.mjs), unless a copy under 30 minutes old exists (a series of operations shares the first one's). A store with no file (:memory:) has nothing to copy.
// A copy that fails stops the operation and nothing is written.
export const BULK_OPS = ['merge_efforts', 'split_effort', 'archive_effort'];
const BULK_COPY_MS = 30 * 60e3;
function restorePoint(db, req) {
  const file = dbFileOf(db);
  if (!file) return null;
  try { backupIfDue(file, backupsDirOf(file), { now: req.now || new Date(), minAgeMs: BULK_COPY_MS }); return null; }
  catch (e) { return { ok: false, code: 'backup_failed', error: `No restore point could be taken, so nothing was changed: ${e.message}` }; }
}

// ---- the entry point ----
// req: { op, args, actor, actorKind ('human' | 'agent' | 'rule'), chief?: { role, address }, now? }. `chief` only matters to an agent running a CHIEF_MAY operation.
// -> { ok: true, ...result } or { ok: false, code, error, ...extra } and nothing written.
export function runOp(db, req = {}) {
  const op = String(req.op || '');
  const kind = ACTOR_KINDS.includes(req.actorKind) && req.actorKind !== 'board' ? req.actorKind : A;
  const ctx = { db, kind, actor: oneLine(req.actor) || (kind === H ? STATE_BY_HUMAN : 'unknown'), now: req.now || new Date(), steps: [] };
  const args = req.args && typeof req.args === 'object' ? req.args : {};
  if (!impl[op]) return { ok: false, code: 'invalid', error: `Unknown operation "${op}". Operations: ${OPS.join(', ')}.` };
  if (!WHO[op].includes(kind)) {
    // A registered chief may run the CHIEF_MAY operations; every other caller, and every other operation, is refused as before.
    if (kind === A && CHIEF_MAY.includes(op) && req.chief) {
      const c = checkChief(db, req.chief);
      if (!c.ok) return { ok: false, code: 'refused', error: c.error };
      ctx.chief = c;
    } else {
      const tail = kind === A ? ' Agents add and attach; they never change how work is organized. Raise a question item or message the chief.' + (CHIEF_MAY.includes(op) ? ' A registered chief of staff may archive work that is done (pass its role and address).' : '') : '';
      return { ok: false, code: 'refused', error: `${kind === A ? 'An agent' : 'A rule'} may not run ${op}.${tail}` };
    }
  }
  if (BULK_OPS.includes(op) && !req.dry) { const bad = restorePoint(db, req); if (bad) return bad; }
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = impl[op](ctx, args);
    // dry: the same checks and the same result, and nothing kept (a caller that must know whether an op would be refused before it does other work).
    db.exec(req.dry ? 'ROLLBACK' : 'COMMIT');
    return { ok: true, op, ...(ctx.lastSeq && !req.dry ? { seq: ctx.lastSeq } : {}), ...(req.dry ? { dry: true } : {}), ...result };
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    if (e instanceof OpError) return { ok: false, code: e.code, error: e.message, ...e.extra };
    throw e;
  }
}

// ---- a batch: several operations as one transaction and one undo ----
// req: { ops: [{ op, args }], actor, actorKind: 'human', now? }. Every operation is checked and run in one transaction, each writing its own event
// (so History still lists them) tagged with one batch id. Any refusal rolls the whole batch back and names the operation that failed. An operation
// that asks for a confirm stops the batch with that question; ask again with `confirm: true` to run every operation with it.
// -> { ok: true, batch, results: [{ op, ...result }] } or { ok: false, code, error, index }. Undo the whole batch with runOp({ op: 'undo', args: { batch } }).
// A person's batch may name an earlier result in an argument: "$1.effortId" is the effortId that operation 1 returned. That is how "create an effort, then
// merge into it" is one transaction and one undo. An agent's arguments are never rewritten.
const BACKREF = /^\$(\d+)\.(\w+)$/;
function resolveRefs(args, results, index) {
  const out = {};
  for (const [k, v] of Object.entries(args)) {
    const m = typeof v === 'string' && BACKREF.exec(v);
    if (!m) { out[k] = v; continue; }
    const at = Number(m[1]) - 1, got = at >= 0 && at < index ? results[at][m[2]] : undefined;
    if (got === undefined) throw new OpError('invalid', `"${v}" names no earlier result.`);
    out[k] = got;
  }
  return out;
}
export function runBatch(db, req = {}) {
  const kind = req.actorKind === H ? H : A;
  const list = Array.isArray(req.ops) ? req.ops : [];
  if (!list.length) return { ok: false, code: 'invalid', error: 'A batch needs at least one operation.' };
  if (list.length > 200) return { ok: false, code: 'invalid', error: 'A batch holds at most 200 operations.' };
  for (const [index, o] of list.entries()) {
    if (!o || !impl[o.op] || o.op === 'undo') return { ok: false, code: 'invalid', error: `Operation ${index + 1} is not one a batch can run.`, index };
    if (!WHO[o.op].includes(kind)) return { ok: false, code: 'refused', error: `${kind === A ? 'An agent' : 'A rule'} may not run ${o.op}.`, index };
  }
  { const bad = restorePoint(db, req); if (bad) return bad; }
  const batch = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const actor = oneLine(req.actor) || (kind === H ? STATE_BY_HUMAN : 'unknown');
  db.exec('BEGIN IMMEDIATE');
  let index = 0;
  try {
    const results = [];
    for (; index < list.length; index += 1) {
      const o = list[index];
      const ctx = { db, kind, actor, now: req.now || new Date(), steps: [], batch };
      const given = o.args && typeof o.args === 'object' ? o.args : {};
      const args = { ...(kind === H ? resolveRefs(given, results, index) : given), ...(req.confirm ? { confirm: true } : {}) };
      results.push({ op: o.op, ...impl[o.op](ctx, args), ...(ctx.lastSeq ? { seq: ctx.lastSeq } : {}) });
    }
    db.exec('COMMIT');
    return { ok: true, op: 'batch', batch, results };
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* already closed */ }
    if (e instanceof OpError) return { ok: false, code: e.code, error: `${e.message}${list.length > 1 ? ` (operation ${index + 1} of ${list.length}; nothing was changed)` : ''}`, index, ...e.extra };
    throw e;
  }
}

// ---- reading the audit trail ----
// The operations on an effort or an item (newest first), each with whether it can still be undone.
export function listOps(db, { effort = null, item = null, actor = null, limit = 50 } = {}) {
  const where = ["kind = 'op'"], p = [];
  if (effort) { where.push("(json_extract(refs, '$.effort') = ? OR json_extract(refs, '$.merged') = ? OR json_extract(refs, '$.from') = ?)"); p.push(effort, effort, effort); }
  if (item) { where.push("(task_id = ? OR EXISTS (SELECT 1 FROM json_each(refs, '$.items') WHERE value = ?) OR json_extract(refs, '$.into') = ?)"); p.push(item, item, item); }
  if (actor) { where.push('actor = ?'); p.push(actor); }
  const undone = new Set(db.prepare("SELECT json_extract(refs, '$.undid') u FROM events WHERE kind = 'op' AND op = 'undo'").all().map(r => r.u));
  return db.prepare(`SELECT seq, at, actor, actor_kind, op, reason, facts, task_id, refs FROM events WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`).all(...p, limit).map(r => {
    const refs = JSON.parse(r.refs || '{}');
    return { seq: r.seq, at: r.at, actor: r.actor, actorKind: r.actor_kind, op: r.op, reason: r.reason, facts: r.facts, itemId: r.task_id, effortId: refs.effort || null, batch: refs.batch || null, undone: undone.has(r.seq), undoable: r.op !== 'undo' && Array.isArray(refs.steps) && refs.steps.length > 0 && !undone.has(r.seq) };
  });
}
