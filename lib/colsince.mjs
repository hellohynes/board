// When each card got into the column it is in now. Columns are derived at read time (live PR and terminal evidence beats the
// stored col), so no event marks a move. This remembers the column seen last time and stamps the time when it differs.
// A card seen for the first time gets its first-seen time (createdAt), else its last activity (a hand card has no createdAt), so a fresh table does not make every old card "just arrived".
// The same pass writes the derived stage back to tasks.stage_id (storedStageOf), so the stored stage, the card_cols column and the page agree, and every count
// and filter that reads the store sees what the page shows.
import { storedStageOf } from './placement.mjs';
export function trackColSince(db, cards, now = new Date()) {
  const out = new Map();
  try {
    const known = new Map(db.prepare('SELECT task_id, col, since FROM card_cols').all().map(r => [r.task_id, r]));
    const stored = new Map(db.prepare('SELECT id, stage_id FROM tasks').all().map(r => [r.id, r.stage_id]));
    const stamp = now.toISOString(), writes = [], stages = [];
    for (const c of cards) {
      const stage = storedStageOf(c);
      if (stage && stored.has(c.id) && stored.get(c.id) !== stage) stages.push([stage, c.id]);
      const r = known.get(c.id);
      if (r && r.col === c.col) { out.set(c.id, r.since); continue; }
      const first = [c.createdAt, c.touchedAt, c.updatedAt].find(v => !Number.isNaN(Date.parse(v || '')));
      const since = r ? stamp : (first || stamp);
      out.set(c.id, since); writes.push([c.id, c.col, since]);
    }
    if (writes.length || stages.length) {
      const up = db.prepare('INSERT INTO card_cols (task_id, col, since) VALUES (?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET col = excluded.col, since = excluded.since');
      const setStage = db.prepare('UPDATE tasks SET stage_id = ? WHERE id = ?');
      db.exec('BEGIN');
      try { for (const w of writes) up.run(...w); for (const s of stages) setStage.run(...s); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  } catch { /* the sort falls back to first-seen; a failed write must never break the payload */ }
  return out;
}
