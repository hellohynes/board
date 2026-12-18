// The move from the board's eleven stages to five (todo, progress, blocked, review, done), run by migrate() on open.
// Once: the marker meta key `stages_five` records it. A file store is copied first (lib/backup.mjs), the whole move is one transaction, and no card is lost or
// left on a stage that is about to go: every reference is re-mapped before an old stage row is deleted, and a stage something still points at is kept.
// A fresh store already has the five and only gets the marker.
import { dirname, join } from 'node:path';
import { backupDb } from './backup.mjs';

export const STAGES_FIVE_KEY = 'stages_five';
// Old stage id -> the stage it became. Also the reading of an old id anywhere it is still found (lib/placement.mjs LEGACY_COL is the same table).
export const STAGE_MAP = { idle: 'todo', building: 'progress', responding: 'progress', chief: 'progress', 'local-review': 'progress', needs: 'progress', waiting: 'blocked', ready: 'review', blocked: 'blocked', review: 'review', done: 'done' };
// Old stage kind -> new kind (a custom stage keeps its id and name, and moves to the kind that took over).
export const KIND_MAP = { idle: 'todo', building: 'progress', responding: 'progress', needs: 'progress', waiting: 'blocked', ready: 'review', blocked: 'blocked', review: 'review', done: 'done' };

const has = (db, table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

// -> { migrated: false } when already done (or nothing to do), else { migrated: true, backup, moved: { <old id>: <cards moved> }, removed: [ids], kept: [ids still referenced] }.
export function migrateStages(db, defaults) {
  if (db.prepare('SELECT 1 FROM meta WHERE key = ?').get(STAGES_FIVE_KEY)) return { migrated: false };
  const ids = new Set(defaults.map(s => s.id));
  const old = db.prepare('SELECT id FROM stages').all().map(r => r.id).filter(id => !ids.has(id) && STAGE_MAP[id]);
  const stray = db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE stage_id IS NOT NULL AND stage_id NOT IN (SELECT id FROM stages)').get().n; // cannot happen with foreign keys on; counted anyway
  const mark = () => db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run(STAGES_FIVE_KEY, new Date().toISOString());
  if (!old.length && !stray && [...ids].every(id => db.prepare('SELECT 1 FROM stages WHERE id = ?').get(id))) { mark(); return { migrated: false }; }

  // A copy of the file first. An in-memory store has none to make. A failed copy stops the move: nothing has been touched.
  let backup = null;
  const file = db.prepare('PRAGMA database_list').all().find(r => r.name === 'main');
  if (file && file.file) backup = backupDb(file.file, join(dirname(file.file), 'backups'));

  const hasEffortCols = has(db, 'effort_cols');
  const before = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  const moved = {}, removed = [], kept = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT 1 FROM meta WHERE key = ?').get(STAGES_FIVE_KEY)) { db.exec('ROLLBACK'); return { migrated: false }; } // another process did it first
    // 1. the five rows (a kept id is updated in place; the others are added), so every re-map below has a row to point at
    const upsert = db.prepare(`INSERT INTO stages (id, name, kind, sort, color, builtin) VALUES (?, ?, ?, ?, ?, 1)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, sort = excluded.sort, color = excluded.color, builtin = 1`);
    for (const s of defaults) upsert.run(s.id, s.name, s.kind, s.sort, s.color);
    // 2. re-map every reference: the stored stage, the column the page last drew, the effort roll-up's column
    for (const [from, to] of Object.entries(STAGE_MAP)) {
      if (from === to) continue;
      const n = db.prepare('UPDATE tasks SET stage_id = ? WHERE stage_id = ?').run(to, from).changes;
      db.prepare('UPDATE card_cols SET col = ? WHERE col = ?').run(to, from);
      if (hasEffortCols) db.prepare('UPDATE effort_cols SET col = ? WHERE col = ?').run(to, from);
      if (n) moved[from] = n;
    }
    // 3. a custom stage keeps its id and name, on the kind that took over
    for (const r of db.prepare('SELECT id, kind FROM stages WHERE builtin = 0').all()) if (KIND_MAP[r.kind] && KIND_MAP[r.kind] !== r.kind) db.prepare('UPDATE stages SET kind = ? WHERE id = ?').run(KIND_MAP[r.kind], r.id);
    // 4. the old built-in rows go, but only one nothing points at any more
    for (const id of old) {
      const n = db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE stage_id = ?').get(id).n + db.prepare('SELECT COUNT(*) AS n FROM card_cols WHERE col = ?').get(id).n + (hasEffortCols ? db.prepare('SELECT COUNT(*) AS n FROM effort_cols WHERE col = ?').get(id).n : 0);
      if (n) { kept.push(id); continue; }
      db.prepare('DELETE FROM stages WHERE id = ?').run(id);
      removed.push(id);
    }
    const after = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
    if (after !== before) throw new Error(`the stage move changed the number of cards (${before} to ${after}); rolled back`);
    mark();
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
  return { migrated: true, backup, moved, removed, kept };
}
