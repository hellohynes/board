// The roll-up cards: one per effort, built from its items. The column an effort's card sits in (the rules, the order, the badge) is decided in lib/placement.mjs;
// this file gathers the items, adds sections, and keeps the cache writer (effort_cols).
import { codeFor } from './cardcodes.mjs';
import { bucketOf, isPlaceholder, rollupEffort } from './placement.mjs';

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
    out.push({ id: c.id, effortId: c.effortId || null, col: c.ownCol || c.col, title: c.title || '', status: c.ownStatus || c.status, activity: c.activity || null, pausedAt: c.pausedAt || null, done: !!s.done_at, archived: !!(c.archived || s.archived_at), mergedInto: null, kind: s.item_kind || null, endedAt: s.ended_at || null, updatedAt: c.updatedAt || c.touchedAt || null });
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
  const rows = db.prepare('SELECT id, effort_id, stage_id, status, archived_at, merged_into, done_at, paused_at, updated_at, item_kind, ended_at FROM tasks WHERE effort_id IS NOT NULL').all();
  const items = rows.map(r => ({ id: r.id, effortId: r.effort_id, col: r.stage_id, status: r.status, pausedAt: r.paused_at, done: !!r.done_at, archived: !!r.archived_at, mergedInto: r.merged_into, kind: r.item_kind, endedAt: r.ended_at, updatedAt: r.updated_at }));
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
