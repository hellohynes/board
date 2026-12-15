// Item kinds and the keys search looks up. An item is a row of `tasks`; its kind says what it is (a PR, a decision, a worker ...) and its keys
// (a PR, a ticket, a branch, a decision folder, a terminal, a run) are what findMatches compares. Pure helpers first, then the backfill that
// gives every row without a kind its kind and keys. The backfill only touches rows whose item_kind is null, so it is safe to run on every open.
import { roundBase } from './roundbase.mjs';

const TICKET = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;
const TICKET_IN_ID = /(?:^|[^a-z0-9])([a-z]{2,6}-\d{1,6})(?![a-z0-9])/gi;
// Words that look like TICKET-123 and are not tickets.
const NOT_TICKET = new Set(['PR', 'R', 'ROUND', 'REV', 'V', 'T', 'STEP', 'SLICE', 'OK', 'UTF', 'SHA', 'SQL']);
// A decision folder the run machinery raises (a login, a worker's permission, a rule, a stuck start, a report): a question, not a decision.
const QUESTION_FOLDER = /^(login|run|rule|stuck|report|inbox)-/;

export const prKey = (repo, n) => `${String(repo).toLowerCase()}#${Number(n)}`;
export const ticketKey = k => String(k).toUpperCase();
export const isTicketKey = k => /^[A-Z][A-Z0-9]{1,9}-\d+$/.test(String(k));
export const decisionFolder = id => (/^decision:(.+)$/.exec(String(id || '')) || [])[1] || null; // '2026-12-10/chat-organization-r10'

// Uppercase ticket keys named in free text (a ref, a title, a branch).
export function ticketsIn(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(TICKET)) { const prefix = m[0].split('-')[0]; if (!NOT_TICKET.has(prefix)) out.add(m[0]); }
  return [...out];
}
// A slug id such as `ddt-2614` or `dlt-3511-decision` names a ticket in lowercase.
export function ticketsInId(id) {
  const out = new Set();
  for (const m of String(id || '').matchAll(TICKET_IN_ID)) { const k = ticketKey(m[1]); if (!NOT_TICKET.has(k.split('-')[0])) out.add(k); }
  return [...out];
}

// 'pr-ada-17194' -> { name: 'ada', n: 17194 }; 'pr-adasupport-monorepo-17194' -> { name: 'adasupport-monorepo', n: 17194 }
export function legacyPr(id) {
  const m = /^pr-(.+)-(\d+)$/.exec(String(id || ''));
  return m ? { name: m[1], n: Number(m[2]) } : null;
}

// The folder keys of a decision folder: the exact date/folder, and the same work without its round marker ('base:chat-organization').
export function folderKeys(folder) {
  const name = String(folder || '').split('/').pop();
  return [String(folder), 'base:' + roundBase(name)];
}

// -> the kind of one stored row. Rules in order, first wins. `hasPrs` is whether the row lists PRs in the prs table.
export function classify({ id, ref = null, terminal = null, hasPrs = false }) {
  const s = String(id || '');
  if (s.startsWith('decision:')) return QUESTION_FOLDER.test((decisionFolder(s) || '').split('/').pop() || '') ? 'question' : 'decision';
  if (s.startsWith('pr-')) return 'pr';
  if (hasPrs) return terminal ? 'worker' : 'pr';
  if (terminal) return 'worker';
  if (ref && isTicketKey(ticketKey(ref))) return 'ticket';
  return 'todo';
}

// The keys of one row: [{ kind, key }]. `prs` is [{ repo, n }]; `owners` maps a bare repo name to its owner/repo when exactly one is known.
export function keysOf(row, { prs = [], owners = new Map(), kind = null, runs = [] } = {}) {
  const out = [], seen = new Set();
  const add = (k, key) => { if (!key) return; const id = k + '\0' + key; if (!seen.has(id)) { seen.add(id); out.push({ kind: k, key }); } };
  for (const p of prs) if (p.repo && p.n != null) add('pr', prKey(p.repo, p.n));
  if (!prs.length) {
    const legacy = legacyPr(row.id);
    if (legacy) { const full = owners.get(legacy.name); if (full) add('pr', prKey(full, legacy.n)); }
  }
  for (const t of [...ticketsIn(row.ref), ...ticketsIn(row.title), ...ticketsIn(row.branch), ...(String(row.id).startsWith('pr-') ? [] : ticketsInId(row.id))]) add('ticket', t);
  if (row.branch) add('branch', String(row.branch));
  const folder = decisionFolder(row.id);
  if (folder) for (const k of folderKeys(folder)) add('folder', k);
  // A terminal is a duplicate signal only for a worker: one terminal works many cards, so on any other kind it would link unrelated items.
  if (kind === 'worker' && row.terminal) add('terminal', String(row.terminal));
  for (const r of runs) add('run', r);
  return out;
}

// owner/repo by bare repo name, kept only when the name is unambiguous: 'monorepo' -> 'adasupport/monorepo'.
export function repoOwners(db) {
  const byName = new Map();
  for (const { repo } of db.prepare('SELECT DISTINCT repo FROM prs WHERE repo IS NOT NULL').all()) {
    const lower = String(repo).toLowerCase(), name = lower.split('/').pop();
    byName.set(name, byName.has(name) && byName.get(name) !== lower ? null : lower);
  }
  const org = new Map();
  for (const [name, full] of byName) if (full) { org.set(name, full); org.set(full.replace('/', '-'), full); }
  // A legacy id carried the owner's short name: pr-ada-17194 is AdaSupport/monorepo, the only PR repo of that owner.
  const owners = new Map();
  for (const [name, full] of org) owners.set(name, full);
  const byOwner = new Map();
  for (const full of byName.values()) if (full) { const o = full.split('/')[0]; byOwner.set(o, byOwner.has(o) ? null : full); }
  for (const [o, full] of byOwner) if (full) { const short = o.replace(/support$/, ''); if (!owners.has(short)) owners.set(short, full); if (!owners.has(o)) owners.set(o, full); }
  return owners;
}

// Gives rows with no kind their kind and keys. -> { kinded, keys }. Rows that already have a kind are never touched, so a kind a person
// fixed stays fixed; keys are only added (INSERT OR IGNORE), never removed. `ids` limits it to those rows (a writer registering one new row).
export function backfillItems(db, { at = new Date().toISOString(), by = 'migration', ids = null } = {}) {
  const cols = 'id, title, ref, branch, terminal, item_kind';
  const rows = ids ? ids.map(id => db.prepare(`SELECT ${cols} FROM tasks WHERE id = ?`).get(id)).filter(Boolean) : db.prepare(`SELECT ${cols} FROM tasks WHERE item_kind IS NULL`).all();
  if (!rows.length) return { kinded: 0, keys: 0 };
  // The whole table for a backfill; only these rows (and the owner map only when a legacy id needs it) for one registered row.
  const prsOf = new Map(), runsOf = new Map();
  const prRows = ids ? rows.flatMap(r => db.prepare('SELECT task_id, repo, n FROM prs WHERE task_id = ?').all(r.id)) : db.prepare('SELECT task_id, repo, n FROM prs').all();
  for (const p of prRows) { if (!prsOf.has(p.task_id)) prsOf.set(p.task_id, []); prsOf.get(p.task_id).push(p); }
  try {
    const runRows = ids ? rows.flatMap(r => db.prepare('SELECT blocked_card, id FROM agent_runs WHERE blocked_card = ?').all(r.id)) : db.prepare('SELECT blocked_card, id FROM agent_runs WHERE blocked_card IS NOT NULL').all();
    for (const r of runRows) { if (!runsOf.has(r.blocked_card)) runsOf.set(r.blocked_card, []); runsOf.get(r.blocked_card).push(r.id); }
  } catch { /* a store without runs */ }
  let owners = null;
  const ownersFor = row => (ids ? (!(prsOf.get(row.id) || []).length && legacyPr(row.id) ? (owners = owners || repoOwners(db)) : new Map()) : (owners = owners || repoOwners(db)));
  const setKind = db.prepare('UPDATE tasks SET item_kind = ? WHERE id = ? AND item_kind IS NULL');
  const addKey = db.prepare('INSERT OR IGNORE INTO item_keys (kind, key, item_id, added_at, added_by) VALUES (?, ?, ?, ?, ?)');
  let keys = 0, kinded = 0;
  const own = !db.isTransaction;
  if (own) db.exec('BEGIN');
  try {
    for (const row of rows) {
      const prs = prsOf.get(row.id) || [];
      const kind = row.item_kind || classify({ id: row.id, ref: row.ref, terminal: row.terminal, hasPrs: prs.length > 0 });
      if (!row.item_kind) kinded += Number(setKind.run(kind, row.id).changes);
      for (const k of keysOf(row, { prs, owners: ownersFor(row), kind, runs: runsOf.get(row.id) || [] })) keys += Number(addKey.run(k.kind, k.key, row.id, at, by).changes);
    }
    if (own) db.exec('COMMIT');
  } catch (e) { if (own) db.exec('ROLLBACK'); throw e; }
  return { kinded, keys };
}

// One row a writer just stored (or changed): its kind when it has none yet, and its keys (a PR it now lists joins its keys). Safe to call on every write.
export function registerItem(db, id, { by = 'writer', at = new Date().toISOString() } = {}) {
  return backfillItems(db, { ids: [id], by, at });
}
