// Done auto-archive: a card that has sat in Done longer than the setting leaves the columns through the ordinary archive_item operation
// (so Undo and Restore work, and the event names the actor `system:done-archive`). The setting lives in the meta table beside the other switches (rules.done_archive).
import { runOp } from './ops.mjs';

export const DONE_ARCHIVE_VALUES = ['never', 'immediately', '1h', '24h', '7d'];
export const DONE_ARCHIVE_DEFAULT = '24h';
export const DONE_ARCHIVE_ACTOR = 'system:done-archive';
const AFTER_MS = { immediately: 0, '1h': 3600e3, '24h': 24 * 3600e3, '7d': 7 * 24 * 3600e3 };
const KEY = 'rules.done_archive';

export function readDoneArchive(db) {
  const r = db && db.prepare('SELECT value FROM meta WHERE key = ?').get(KEY);
  return r && DONE_ARCHIVE_VALUES.includes(r.value) ? r.value : DONE_ARCHIVE_DEFAULT;
}
// -> { doneArchive } or { error }
export function saveDoneArchive(db, value) {
  if (!db) return { error: 'settings need the SQLite store' };
  if (!DONE_ARCHIVE_VALUES.includes(value)) return { error: `doneArchive must be one of ${DONE_ARCHIVE_VALUES.join(', ')}` };
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, value);
  return { doneArchive: value };
}

// The cards in Done (the column the page last drew, card_cols) that are not archived or merged, with when they got there. Read only.
export function doneCards(db) {
  return db.prepare(`SELECT t.id, t.title, c.since AS done_since FROM card_cols c JOIN tasks t ON t.id = c.task_id
    WHERE c.col = 'done' AND t.archived_at IS NULL AND t.merged_into IS NULL ORDER BY c.since, t.id`).all();
}
// The ones the setting would archive now. Read only (the live-store preview uses this).
export function doneArchiveDue(db, { now = new Date(), setting = readDoneArchive(db) } = {}) {
  if (setting === 'never') return [];
  const limit = now.getTime() - AFTER_MS[setting];
  return doneCards(db).filter(r => { const t = Date.parse(r.done_since); return !Number.isNaN(t) && t <= limit; });
}
// Archive every due card. Idempotent: an archived card is no longer listed. -> { setting, archived: [{ id, title, doneSince }], failed: [{ id, error }] }
export function runDoneArchive(db, { now = new Date(), setting } = {}) {
  const s = setting || readDoneArchive(db), archived = [], failed = [];
  for (const r of doneArchiveDue(db, { now, setting: s })) {
    const res = runOp(db, { op: 'archive_item', actorKind: 'rule', actor: DONE_ARCHIVE_ACTOR, now, args: { item: r.id, reason: `Done for more than ${s === 'immediately' ? 'no time' : s}` } });
    if (res.ok && !res.already) archived.push({ id: r.id, title: r.title, doneSince: r.done_since });
    else if (!res.ok) failed.push({ id: r.id, error: res.error });
  }
  return { setting: s, archived, failed };
}
