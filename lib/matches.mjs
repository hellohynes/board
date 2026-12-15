// Search before create. findMatches takes whatever keys a caller has (a PR, a ticket, a branch, a decision folder, a terminal, a run, an effort
// id, a short code, a title) and returns the efforts and items that already carry them, archived and merged ones included, so nobody makes a
// second card for work the board already has. A merged hit reports its survivor. It only reads.
//   exact    same PR, ticket, branch, folder, effort id/alias/code/title slug, or (worker items only) terminal/run
//   similar  title words (Jaccard >= 0.5 with at least 2 shared words), top 5
// What a caller does with a match is the caller's rule (lib/ops.mjs): this module never refuses anything.
import { looksLikeCode } from './cardcodes.mjs';
import { loadAliases, makeResolver } from './effortalias.mjs';
import { folderKeys, isTicketKey, legacyPr, prKey, repoOwners, ticketKey } from './itemkeys.mjs';

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'for', 'in', 'on', 'with', 'from', 'is', 'it', 'at', 'by', 'as', 'be', 'this', 'that', 'into', 'new']);
export const slugOf = title => String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
export const words = title => new Set(String(title || '').toLowerCase().split(/[^a-z0-9]+/)
  .filter(w => w && !STOP.has(w) && !/^\d+$/.test(w) && !/^(r|rev|round|v)\d+$/.test(w)));
function jaccard(a, b) {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  return { shared, score: a.size + b.size - shared ? shared / (a.size + b.size - shared) : 0 };
}

// Follow merged_into to the last row that is not itself merged (a chain is cut at 8 hops so a bad cycle cannot loop).
export function survivorOf(db, table, id) {
  let cur = id;
  for (let i = 0; i < 8; i += 1) {
    const r = db.prepare(`SELECT merged_into FROM ${table} WHERE id = ?`).get(cur);
    if (!r || !r.merged_into) return cur;
    cur = r.merged_into;
  }
  return cur;
}

// The effort an id, alias, effort code or exact title slug names, or null. Does not follow a merge (the caller decides).
export function resolveEffort(db, ref) {
  const raw = String(ref ?? '').trim();
  if (!raw) return null;
  const efforts = db.prepare('SELECT id, stream_id FROM efforts').all();
  const resolve = makeResolver({ efforts, aliases: loadAliases(db) });
  let id = resolve(raw) || resolve(raw.toLowerCase());
  if (!id && looksLikeCode(raw)) {
    const row = db.prepare('SELECT card_id FROM card_codes WHERE code = ?').get(raw.toUpperCase());
    if (row && row.card_id.startsWith('effort:')) id = resolve(row.card_id.slice(7));
  }
  if (!id) id = resolve(slugOf(raw));
  return id || null;
}

// The item an id or a short code names, or null.
export function resolveItem(db, ref) {
  const raw = String(ref ?? '').trim();
  if (!raw) return null;
  let row = db.prepare('SELECT id FROM tasks WHERE id = ?').get(raw);
  if (!row && looksLikeCode(raw)) {
    const c = db.prepare('SELECT card_id FROM card_codes WHERE code = ?').get(raw.toUpperCase());
    if (c) row = db.prepare('SELECT id FROM tasks WHERE id = ?').get(c.card_id);
  }
  return row ? row.id : null;
}

// What a PR argument can look like: 'owner/repo#n', a github URL, a legacy card id ('pr-ada-17194'). -> the key, or null when the owner is unknown.
export function normalizePr(db, v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(s);
  if (m) return prKey(m[1], m[2]);
  m = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(s);
  if (m) return prKey(m[1], m[2]);
  const legacy = legacyPr(s);
  if (legacy) { const full = repoOwners(db).get(legacy.name); return full ? prKey(full, legacy.n) : null; }
  return null;
}

const nameOf = (db, effortId) => (effortId ? (db.prepare('SELECT title FROM efforts WHERE id = ?').get(effortId) || {}).title || effortId : null);

// One item as a match row: where it lives, in what state, and its survivor when it was merged away.
function itemHit(db, row, how) {
  const survivor = row.merged_into ? survivorOf(db, 'tasks', row.id) : null;
  const eff = row.effort_id ? db.prepare('SELECT id, title, state, merged_into FROM efforts WHERE id = ?').get(row.effort_id) : null;
  return {
    type: 'item', id: row.id, title: row.title, kind: row.item_kind, effortId: row.effort_id || null, effortTitle: eff ? eff.title : null,
    state: row.merged_into ? 'merged' : row.archived_at ? 'archived' : row.done_at ? 'done' : eff && eff.state !== 'open' ? eff.state : 'open',
    how: [...how], survivor, updatedAt: row.updated_at || null,
  };
}
function effortHit(db, row, how) {
  return {
    type: 'effort', id: row.id, title: row.title, effortId: row.id, effortTitle: row.title, state: row.state, how: [...how],
    survivor: row.merged_into ? survivorOf(db, 'efforts', row.id) : null, updatedAt: row.updated_at || row.created_at || null,
  };
}
const OPEN_FIRST = (a, b) => ((a.state === 'open' ? 0 : 1) - (b.state === 'open' ? 0 : 1)) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || a.id.localeCompare(b.id);

// -> { exact: [hit], similar: [hit with score] }. `skip` is an item or effort id that is not a match for itself.
export function findMatches(db, q = {}, { skip = null } = {}) {
  const exact = new Map(); // 'item:<id>' / 'effort:<id>' -> hit
  const note = (hit, how) => { const k = hit.type + ':' + hit.id; if (skip && hit.id === skip) return; if (exact.has(k)) { const h = exact.get(k); if (!h.how.includes(how)) h.how.push(how); } else exact.set(k, { ...hit, how: [how] }); };
  const byKey = (kind, key, how, extra = '') => {
    for (const r of db.prepare(`SELECT t.id, t.title, t.item_kind, t.effort_id, t.archived_at, t.done_at, t.merged_into, t.updated_at FROM item_keys k JOIN tasks t ON t.id = k.item_id
      WHERE k.kind = ? AND k.key = ? ${extra}`).all(kind, key)) note(itemHit(db, r, [how]), how);
  };
  if (q.pr) { const k = normalizePr(db, q.pr); if (k) byKey('pr', k, 'pr'); }
  if (q.ticket) for (const t of [].concat(q.ticket)) if (isTicketKey(ticketKey(t))) byKey('ticket', ticketKey(t), 'ticket');
  if (q.branch) byKey('branch', String(q.branch), 'branch');
  if (q.folder) {
    const f = String(q.folder).replace(/^decision:/, '');
    for (const key of f.includes('/') ? folderKeys(f) : [...folderKeys(f), '*/' + f]) {
      if (key.startsWith('*/')) for (const r of db.prepare("SELECT key FROM item_keys WHERE kind = 'folder' AND key LIKE ?").all('%/' + key.slice(2))) byKey('folder', r.key, 'folder');
      else byKey('folder', key, 'folder');
    }
  }
  // A terminal or a run only identifies a worker that is still working: one terminal works many cards, so on any other item it is not a duplicate signal.
  const live = "AND t.item_kind = 'worker' AND t.ended_at IS NULL AND t.archived_at IS NULL AND t.merged_into IS NULL";
  if (q.terminal) byKey('terminal', String(q.terminal), 'terminal', live);
  if (q.run) byKey('run', String(q.run), 'run', live);

  const effortRow = id => db.prepare('SELECT id, title, state, merged_into, created_at, updated_at FROM efforts WHERE id = ?').get(id);
  for (const ref of [q.effort, q.code, q.title && slugOf(q.title), q.id].filter(Boolean)) {
    const id = resolveEffort(db, ref);
    if (id) { const r = effortRow(id); if (r) note(effortHit(db, r, ['id']), 'effort'); }
    if (q.code && ref === q.code) { const it = resolveItem(db, ref); if (it) note(itemHit(db, db.prepare('SELECT * FROM tasks WHERE id = ?').get(it), []), 'code'); }
  }

  // An effort that already has this exact title (same slug) is the same effort whatever its id is.
  if (q.title) {
    const slug = slugOf(q.title);
    if (slug) for (const e of db.prepare('SELECT id, title, state, merged_into, created_at, updated_at FROM efforts').all()) if (slugOf(e.title) === slug) note(effortHit(db, e, ['title']), 'effort');
  }

  const similar = [];
  if (q.title) {
    const mine = words(q.title);
    if (mine.size) {
      const seen = new Set([...exact.keys()]);
      for (const e of db.prepare('SELECT id, title, state, merged_into, created_at, updated_at FROM efforts').all()) {
        if (seen.has('effort:' + e.id) || (skip && e.id === skip)) continue;
        const j = jaccard(mine, words(e.title));
        if (j.shared >= 2 && j.score >= 0.5) similar.push({ ...effortHit(db, e, ['title']), score: Number(j.score.toFixed(2)) });
      }
      for (const t of db.prepare('SELECT id, title, item_kind, effort_id, archived_at, done_at, merged_into, updated_at FROM tasks').all()) {
        if (seen.has('item:' + t.id) || (skip && t.id === skip)) continue;
        const j = jaccard(mine, words(t.title));
        if (j.shared >= 2 && j.score >= 0.5) similar.push({ ...itemHit(db, t, ['title']), score: Number(j.score.toFixed(2)) });
      }
    }
  }
  similar.sort((a, b) => OPEN_FIRST(a, b) || b.score - a.score);
  return { exact: [...exact.values()].sort(OPEN_FIRST), similar: similar.slice(0, 5) };
}

// A line for a person: what matched, in words.
export function describeMatch(db, hit) {
  const where = hit.type === 'effort' ? `the effort ${hit.title}` : `${hit.kind || 'item'} "${hit.title}"${hit.effortTitle ? ` on ${hit.effortTitle}` : ''}`;
  const what = hit.how.map(h => ({ pr: 'the same PR', ticket: 'the same ticket', branch: 'the same branch', folder: 'the same decision folder', terminal: 'the same terminal', run: 'the same run', effort: 'the same effort', id: 'the same effort', title: 'a similar title', code: 'the same code' }[h] || h)).join(', ');
  const tail = hit.survivor ? ` (merged into ${hit.survivor})` : hit.state !== 'open' ? ` (${hit.state})` : '';
  return `${where}: ${what}${tail}`;
}

// The efforts a person can pick (for "Merge into", "Move to", "Related cards"): by id, title words, alias, code or tag. Archived and done ones are in by default
// so a new effort can point back at the work it picks up; merged ones never are (their survivor is).
export function findEfforts(db, text = '', { includeArchived = true, limit = 12, exclude = [] } = {}) {
  const q = String(text || '').trim().toLowerCase();
  const rows = db.prepare('SELECT id, title, state, area, created_at, updated_at, parent_id FROM efforts WHERE merged_into IS NULL').all();
  const tags = new Map();
  for (const r of db.prepare('SELECT effort, tag FROM effort_tags').all()) { if (!tags.has(r.effort)) tags.set(r.effort, []); tags.get(r.effort).push(r.tag); }
  const aliases = new Map();
  for (const [a, e] of loadAliases(db)) { if (!aliases.has(e)) aliases.set(e, []); aliases.get(e).push(a); }
  const mine = words(q), ex = new Set(exclude);
  const out = [];
  for (const e of rows) {
    if (ex.has(e.id) || (!includeArchived && (e.state === 'archived' || e.state === 'done'))) continue;
    const hay = [e.id, e.title, ...(aliases.get(e.id) || []), ...(tags.get(e.id) || [])].join(' ').toLowerCase();
    let rank = null;
    if (!q) rank = 3;
    else if (e.id === q || String(e.title).toLowerCase() === q) rank = 0;
    else if (hay.includes(q)) rank = 1;
    else if (mine.size && [...mine].every(w => hay.includes(w))) rank = 2;
    if (rank == null) continue;
    out.push({ id: e.id, title: e.title, state: e.state, area: e.area || null, parentId: e.parent_id || null, tags: (tags.get(e.id) || []).sort(), rank, updatedAt: e.updated_at || e.created_at || null });
  }
  out.sort((a, b) => (a.rank - b.rank) || ((a.state === 'open' ? 0 : 1) - (b.state === 'open' ? 0 : 1)) || a.title.localeCompare(b.title));
  return out.slice(0, limit).map(({ rank, ...r }) => r);
}
