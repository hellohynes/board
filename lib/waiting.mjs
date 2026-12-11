// A decision card still waiting on the user: a required question with no real answer, and not replaced by a newer round.
// The rules that follow an archive or a PR merge (lib/rules.mjs) leave such a card alone.
import { openQuestions } from './answered.mjs';
import { supersededTaskIds } from './items.mjs';

const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

export function waitingOnUser(db, row) {
  const card = parse(row.data);
  if (!card || !card.decision) return false;
  const records = db.prepare('SELECT data FROM inbox WHERE task_id = ?').all(row.id).map(r => parse(r.data)).filter(Boolean);
  if (!openQuestions(card, records).length) return false;
  return !supersededTaskIds(db.prepare('SELECT id, title, stream_id, data, updated_at, archived_at FROM tasks').all()).has(row.id);
}
