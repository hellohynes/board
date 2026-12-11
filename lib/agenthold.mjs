// An agent holds a card until a time, or brings it back, over MCP. Same store write as the user's Status menu.
// A decision still waiting on the user is refused both ways: an agent must not hide it or undo the user's own hold on it.
import { waitingOnUser } from './agentarchive.mjs';
import { setTaskHold } from './storewrites.mjs';

const REASON_MAX = 300;
const row = (db, id) => (id ? db.prepare('SELECT id, title, stream_id, data, hold_until, hold_reason, archived_at FROM tasks WHERE id = ?').get(id) : null);
const refusal = id => `${id} has a decision still waiting on the user, so an agent cannot hold or resume it. Tell the chief (board_reply on the card or a message) so the user can answer or hold it.`;

export function holdByAgent(db, { id, until, reason, log = () => {}, now = new Date() }) {
  id = String(id || '').trim();
  const r = row(db, id);
  if (!r) return { error: `no card with id ${id || '(none)'}` };
  if (r.archived_at) return { error: `${id} is archived; restore it first` };
  const why = String(reason ?? '').replace(/\s+/g, ' ').trim();
  if (why.length > REASON_MAX) return { error: `reason is too long (${why.length} characters, limit ${REASON_MAX}): one plain sentence` };
  if (waitingOnUser(db, r)) return { error: refusal(id) };
  const w = setTaskHold(db, { id, until, reason: why || null, now });
  if (w.error) return w;
  log('held by agent', id, w.until);
  return { held: true, until: w.until, reason: w.reason };
}

export function resumeByAgent(db, { id, log = () => {} }) {
  id = String(id || '').trim();
  const r = row(db, id);
  if (!r) return { error: `no card with id ${id || '(none)'}` };
  if (!r.hold_until) return { already: true };
  if (waitingOnUser(db, r)) return { error: refusal(id) };
  setTaskHold(db, { id, until: null });
  log('resumed by agent', id);
  return { resumed: true };
}
