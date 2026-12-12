// Decision cards the run machinery raises on an effort (a refused login, a worker stopped for a permission, a repeated block): one card, attached to
// the effort (the text is the board's own: callers withhold anything credential-like before it gets here), made the way a proposal is (database row first, folder copy written at once). -> { ok, id, existing } or { ok: false, error }.
import { createDecisionDoc, docRow } from './decisiondocs.mjs';
import { setTaskEffort } from './storewrites.mjs';
import { flushMirrors } from './mirrors.mjs';
import { addEvent } from './db.mjs';
import { checkSummary } from './ask.mjs';
import { CARD_PREFIX } from './decisions.mjs';

// `effort` may be null (a card about something no effort owns). `folder` is fixed by the caller so the same question is never raised twice: an existing card with that folder is returned as it is.
export function raiseRunCard(db, { effort, folder, title, summary, blocks = [], decisions, sessions, dir = null, now = new Date() }) {
  if (!sessions) return { ok: false, error: 'the sessions folder is not configured' };
  const bad = checkSummary(summary); if (bad) return { ok: false, error: bad };
  const date = now.toISOString().slice(0, 10), id = `${CARD_PREFIX}${date}/${folder}`;
  const prior = db.prepare("SELECT task_id FROM decision_docs WHERE task_id LIKE ?").get(`${CARD_PREFIX}%/${folder}`);
  if (prior) return { ok: true, id: prior.task_id, existing: true };
  const stream = (db.prepare('SELECT stream_id FROM efforts WHERE id = ?').get(effort) || {}).stream_id;
  const doc = { title, summary: summary.trim(), ...(stream ? { stream } : {}), round: 1, ...(blocks.length ? { blocks } : {}), decisions };
  const made = createDecisionDoc(db, { sessions, date, folder, doc, now });
  if (made.error) return { ok: false, error: made.error };
  if (effort) { const placed = setTaskEffort(db, { id: made.id, effortId: effort }); if (placed.error) return { ok: false, error: placed.error }; } // no effort: the card waits on the Unassigned list
  addEvent(db, { at: now.toISOString(), card: made.id, stream: stream || null, kind: 'agent', refs: { effort }, facts: `Card raised: ${title}` }, 'mcp');
  if (dir) flushMirrors(db, { dir, kinds: ['decision:' + made.id], force: true });
  return { ok: true, id: made.id, existing: false, row: docRow(db, made.id) ? true : false };
}
