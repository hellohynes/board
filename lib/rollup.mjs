// The roll-up: the column an effort's card sits in, from the items inside it. Pure functions plus one cache writer (effort_cols).
//
// An effort card sits in the column of its open item that needs the most attention (the order below, first wins). Rules decided with the user:
//   - Parked items count only when nothing else is open, and Done only when everything is.
//   - Only a person parks. An item sitting in the stored Parked column that nobody paused is not parked: it needs a next step, so it counts as With chief.
//   - A parked effort stays Parked whatever is inside, but an item waiting on the user still shows in Now.
//   - A closed (done) effort is treated as archived: like an archived one and a merged one it has no card in the columns. Search finds it and Restore brings it back.
//   - An open or parked effort with no live item (none yet, or every one archived, merged or done) is empty: it is not drawn in the columns either. Its card
//     still exists for the drawer and the Efforts table (flag `empty`, column EMPTY_COL, which no stage has), so the drawer and its note box still open.
import { codeFor } from './cardcodes.mjs';

// Most attention first. `label` is the badge word ("1 waiting on you").
export const ROLLUP = [
  { col: 'waiting', label: 'waiting on you', status: 'Awaiting you' },
  { col: 'local-review', label: 'in local review', status: 'Local, not pushed' },
  { col: 'ready', label: 'ready to merge', status: 'Mergeable' },
  { col: 'blocked', label: 'blocked', status: 'Blocked' },
  { col: 'needs', label: 'need changes', status: 'Changes requested' },
  { col: 'responding', label: 'responding', status: 'Responding' },
  { col: 'chief', label: 'with chief', status: 'With chief' },
  { col: 'building', label: 'building', status: 'Working' },
  { col: 'review', label: 'in review', status: 'Awaiting review' },
];
const RANK = new Map(ROLLUP.map((r, i) => [r.col, i]));
export const NEXT_STEP = 'Needs a next step';
export const EMPTY_COL = 'empty', EMPTY_STATUS = 'Nothing in this effort yet';
const BADGE = [...ROLLUP.map(r => [r.col, r.label]), ['nextstep', 'need a next step'], ['parked', 'parked']];
const BADGE_ORDER = ['waiting', 'local-review', 'ready', 'blocked', 'needs', 'responding', 'nextstep', 'chief', 'building', 'review', 'parked'];

// Which bucket one item falls in: a column id, 'nextstep' (stored Parked, nobody paused it), 'parked' (a person paused it), 'done', or null (not counted).
export function bucketOf(item) {
  if (item.mergedInto || item.archived) return null;
  if (item.done || item.col === 'done') return 'done';
  if (item.col === 'paused' || item.col === 'hold' || item.pausedAt) return 'parked';
  if (item.col === 'idle') return 'nextstep';
  return RANK.has(item.col) ? item.col : 'chief';
}

// The badge as data for the page: [{ key, n, label }] in attention order, parked last.
export function badgeList(counts) {
  const labels = new Map(BADGE);
  return BADGE_ORDER.filter(k => counts[k] > 0).map(k => ({ key: k, n: counts[k], label: labels.get(k) }));
}
export function badgeText(counts) {
  const labels = new Map(BADGE);
  return BADGE_ORDER.filter(k => counts[k] > 0).map(k => `${counts[k]} ${labels.get(k)}`).join(' · ');
}

// One effort, from its items. items: [{ id, col, status?, pausedAt?, done?, archived?, mergedInto?, updatedAt? }] (the item's own column, not the effort's).
// -> { col, status, counts, badge, driverItemId, nextStep, nowItems } or null when the effort has no card in the columns.
// A placeholder: an item that only repeats its effort (same id, or the same name) and is Done. It tells the person nothing, so the effort leaves it out.
const nameKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
export const isPlaceholder = (effort, item) => bucketOf(item) === 'done' && (item.id === effort.id || (!!item.title && nameKey(item.title) === nameKey(effort.title)));

export function rollupEffort(effort, items) {
  if (['archived', 'merged', 'done'].includes(effort.state)) return null;
  const counts = {}, byBucket = new Map();
  for (const it of items) {
    const b = isPlaceholder(effort, it) ? null : bucketOf(it);
    if (!b) continue;
    counts[b] = (counts[b] || 0) + 1;
    if (!byBucket.has(b)) byBucket.set(b, []);
    byBucket.get(b).push(it);
  }
  const newest = list => [...list].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || String(a.id).localeCompare(String(b.id)))[0];
  const nowItems = (byBucket.get('waiting') || []).map(i => i.id);
  const base = { counts, badge: badgeText(counts), badges: badgeList(counts), nowItems, empty: false };
  // Nothing live inside (done items are finished business): no card in the columns, and the text says so instead of asking for a next step.
  if (![...byBucket.keys()].some(k => k !== 'done')) return { ...base, empty: true, col: EMPTY_COL, status: byBucket.has('done') ? 'Nothing open' : EMPTY_STATUS, driverItemId: null, nextStep: false };
  if (effort.state === 'parked') {
    // Parked is one state: everything still open in it counts as parked; only what waits on you keeps its own count.
    const parkedCounts = { ...(counts.waiting ? { waiting: counts.waiting } : {}), ...(counts.done ? { done: counts.done } : {}) };
    const n = Object.entries(counts).reduce((t, [k, v]) => t + (k === 'waiting' || k === 'done' ? 0 : v), 0);
    if (n) parkedCounts.parked = n;
    return { ...base, counts: parkedCounts, badge: badgeText(parkedCounts), badges: badgeList(parkedCounts), col: 'idle', status: 'Parked', driverItemId: null, nextStep: false };
  }
  // Open: the open bucket with the most attention. A stored-Parked item that nobody paused ranks as With chief.
  const open = [...byBucket.keys()].filter(k => k !== 'done' && k !== 'parked');
  if (open.length) {
    const rank = k => (k === 'nextstep' ? RANK.get('chief') : RANK.get(k));
    const top = open.sort((a, b) => rank(a) - rank(b) || (a === 'nextstep' ? -1 : 1))[0];
    const driver = newest(byBucket.get(top));
    if (top === 'nextstep') return { ...base, col: 'chief', status: NEXT_STEP, driverItemId: driver.id, nextStep: true };
    // With chief with only real chief items, or an item that carries its own status: that text names the reason.
    return { ...base, col: top, status: driver.status || ROLLUP[RANK.get(top)].status, driverItemId: driver.id, nextStep: false };
  }
  return { ...base, col: 'idle', status: 'Parked', driverItemId: newest(byBucket.get('parked')).id, nextStep: false }; // only parked items are left
}

// Effort cards for a list of efforts and the items on them (items carry effortId). A sub-effort is a section inside its parent's card, with its own
// small roll-up; the parent's roll-up counts its own items and its sections' items.
// A worker item whose terminal closed more than a day ago is finished business: it stays counted but leaves the drawer's list.
export const HIDE_FINISHED_MS = 24 * 3600e3;
export const isHiddenWorker = (item, now = Date.now()) => item.kind === 'worker' && !!item.endedAt && now - Date.parse(item.endedAt) > HIDE_FINISHED_MS;

export function rollupCards(efforts, items, { now = Date.now() } = {}) {
  const byEffort = new Map();
  for (const it of items) { if (!it.effortId) continue; if (!byEffort.has(it.effortId)) byEffort.set(it.effortId, []); byEffort.get(it.effortId).push(it); }
  const live = efforts.filter(e => !e.merged_into && e.state !== 'merged');
  const kids = new Map();
  for (const e of live) if (e.parent_id) { if (!kids.has(e.parent_id)) kids.set(e.parent_id, []); kids.get(e.parent_id).push(e); }
  const out = [];
  for (const e of live) {
    if (e.parent_id && live.some(p => p.id === e.parent_id)) continue;
    const shown = (list, owner = e) => list.filter(i => bucketOf(i) && !isHiddenWorker(i, now) && !isPlaceholder(owner, i)).map(i => i.id); // archived, merged and placeholder items are not in the card at all
    const sections = (kids.get(e.id) || []).map(k => ({ id: k.id, title: k.title, state: k.state, itemIds: shown(byEffort.get(k.id) || [], k), ...(rollupEffort(k, byEffort.get(k.id) || []) || { col: null, counts: {}, badge: '' }) }));
    const own = byEffort.get(e.id) || [], all = [...own, ...sections.flatMap(s => byEffort.get(s.id) || [])];
    const r = rollupEffort(e, all);
    if (!r) continue;
    out.push({ id: e.id, title: e.title, area: e.area || null, state: e.state, parentId: null, ...r, itemIds: shown(own), hiddenItems: own.filter(i => bucketOf(i) && isHiddenWorker(i, now)).length, sections });
  }
  return out;
}

// The cards the page draws today, as items: id, own column, and the facts the roll-up reads. `ownCol` is set on a card that a parked effort moved to Parked.
export function itemsFromCards(db, cards) {
  const stored = new Map(db.prepare('SELECT id, done_at, merged_into, archived_at, item_kind, ended_at FROM tasks').all().map(r => [r.id, r]));
  const out = [];
  for (const c of cards) {
    if (c.collapsedInto) continue;
    const s = stored.get(c.id) || {};
    // A merged card still on the page is one whose questions wait on you (lib/modelstate.mjs): it counts as live, not merged.
    out.push({ id: c.id, effortId: c.effortId || null, col: c.ownCol || c.col, title: c.title || '', status: c.ownStatus || c.status, pausedAt: c.pausedAt || null, done: !!s.done_at, archived: !!(c.archived || s.archived_at), mergedInto: null, kind: s.item_kind || null, endedAt: s.ended_at || null, updatedAt: c.updatedAt || c.touchedAt || null });
  }
  return out;
}

export function effortRowsForRollup(db) {
  return db.prepare("SELECT id, title, area, state, parent_id, merged_into FROM efforts WHERE state <> 'archived' ORDER BY title, id").all();
}

// The cards for the payload, from the page's card list.
export function rollupFromCards(db, cards, opts) {
  const tags = new Map();
  for (const r of db.prepare('SELECT effort, tag FROM effort_tags ORDER BY tag').all()) { if (!tags.has(r.effort)) tags.set(r.effort, []); tags.get(r.effort).push(r.tag); }
  return rollupCards(effortRowsForRollup(db), itemsFromCards(db, cards), opts).map(c => ({ ...c, code: codeFor(db, 'effort:' + c.id), tags: tags.get(c.id) || [] }));
}

// The same from what is stored (each task's own stage): what the migration writes, and what a reader with no live data sees.
export function rollupFromStore(db) {
  const rows = db.prepare('SELECT id, effort_id, stage_id, archived_at, merged_into, done_at, paused_at, updated_at, item_kind, ended_at FROM tasks WHERE effort_id IS NOT NULL').all();
  const items = rows.map(r => ({ id: r.id, effortId: r.effort_id, col: r.stage_id, pausedAt: r.paused_at, done: !!r.done_at, archived: !!r.archived_at, mergedInto: r.merged_into, kind: r.item_kind, endedAt: r.ended_at, updatedAt: r.updated_at }));
  return rollupCards(effortRowsForRollup(db), items);
}

// effort_cols is the cache of each card's column: `since` moves only when the column changes. A card that left the columns loses its row.
export function saveEffortCols(db, cards, now = new Date()) {
  const known = new Map(db.prepare('SELECT effort_id, col, since, driver_item_id, counts FROM effort_cols').all().map(r => [r.effort_id, r]));
  const stamp = now.toISOString(), writes = [];
  for (const c of cards) {
    const was = known.get(c.id), counts = JSON.stringify(c.counts);
    c.since = was && was.col === c.col ? was.since : stamp; // the card shows how long it has sat in this column
    if (!was || was.col !== c.col || was.driver_item_id !== (c.driverItemId || null) || was.counts !== counts) writes.push([c.id, c.col, was && was.col === c.col ? was.since : stamp, c.driverItemId || null, counts]);
  }
  const seen = new Set(cards.map(c => c.id)), gone = [...known.keys()].filter(id => !seen.has(id));
  if (!writes.length && !gone.length) return 0;
  db.exec('BEGIN');
  try {
    const up = db.prepare('INSERT INTO effort_cols (effort_id, col, since, driver_item_id, counts) VALUES (?, ?, ?, ?, ?) ON CONFLICT(effort_id) DO UPDATE SET col = excluded.col, since = excluded.since, driver_item_id = excluded.driver_item_id, counts = excluded.counts');
    for (const w of writes) up.run(...w);
    for (const id of gone) db.prepare('DELETE FROM effort_cols WHERE effort_id = ?').run(id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return writes.length + gone.length; // rows written or dropped
}
