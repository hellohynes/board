// An agent archives or restores a card over MCP. Same store writes and card_resolved event as the user's archive,
// plus who and why, so the Archived view can show the reason. Nothing is ever deleted: the card keeps its data.
import { setArchivedInStore } from './storewrites.mjs';
import { addEvent } from './db.mjs';
import { openQuestions } from './answered.mjs';
import { supersededTaskIds } from './items.mjs';

export const REASON_MAX = 300;
const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// A decision card still waiting on the user: a required question with no real answer, and not replaced by a newer round.
export function waitingOnUser(db, row) {
  const card = parse(row.data);
  if (!card || !card.decision) return false;
  const records = db.prepare('SELECT data FROM inbox WHERE task_id = ?').all(row.id).map(r => parse(r.data)).filter(Boolean);
  if (!openQuestions(card, records).length) return false;
  return !supersededTaskIds(db.prepare('SELECT id, title, stream_id, data, updated_at, archived_at FROM tasks').all()).has(row.id);
}

const taskRow = (db, id) => db.prepare('SELECT id, title, stream_id, data, archived_at FROM tasks WHERE id = ?').get(id);

export function archiveByAgent(db, { id, reason, by, log = () => {}, now = new Date() }) {
  id = String(id || '').trim();
  const why = oneLine(reason), who = oneLine(by) || 'agent';
  if (!why) return { error: 'reason is required: say in one plain sentence why this card is dead, superseded, finished or wrong' };
  if (why.length > REASON_MAX) return { error: `reason is too long (${why.length} characters, limit ${REASON_MAX}): one plain sentence` };
  const row = id ? taskRow(db, id) : null;
  if (!row) return { error: `no card with id ${id || '(none)'}` };
  if (row.archived_at) {
    const e = db.prepare('SELECT reason, by FROM archive WHERE task_id = ?').get(id) || {};
    return { already: true, at: row.archived_at, by: e.by || 'user', reason: e.reason || null };
  }
  if (waitingOnUser(db, row)) {
    return { error: `${id} has a decision still waiting on the user, so an agent cannot archive it. Tell the chief (board_reply on the card or a message) so the user can answer or archive it, or supersede it by opening a new round of the same card (rev2, round2), which resolves this one.` };
  }
  const r = setArchivedInStore(db, { id, title: row.title, archived: true, reason: why, by: who, now });
  if (r.error) return r;
  addEvent(db, { at: now.toISOString(), card: id, stream: row.stream_id, kind: 'card_resolved', facts: `Card archived by the agent ${who}: ${why}`.slice(0, 600) }, 'mcp');
  log('archived by agent', id, who, why);
  return { archived: true, at: r.at, by: who, reason: why };
}

export function restoreByAgent(db, { id, log = () => {} }) {
  id = String(id || '').trim();
  const row = id ? taskRow(db, id) : null;
  if (!row) return { error: `no card with id ${id || '(none)'}` };
  if (!row.archived_at) return { already: true };
  const e = db.prepare('SELECT reason, by FROM archive WHERE task_id = ?').get(id) || {};
  setArchivedInStore(db, { id, archived: false });
  log('restored by agent', id, 'was archived by', e.by || 'user');
  return { restored: true, wasBy: e.by || 'user', wasReason: e.reason || null };
}
