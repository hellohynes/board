// Decision cards the run machinery raises on an effort (a refused login, a worker stopped for a permission, a repeated block): one card, attached to
// the effort (the text is the board's own: callers withhold anything credential-like before it gets here), made the way a proposal is (database row first, folder copy written at once). -> { ok, id, existing } or { ok: false, error }.
import { createDecisionDoc, docRow, refreshCard } from './decisiondocs.mjs';
import { runOp } from './ops.mjs';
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
  // The card is a question item on the effort (the board's own rule places it, through the operations layer). No effort: it waits on the Unassigned list.
  if (effort) { const placed = runOp(db, { op: 'add_item', actorKind: 'rule', actor: 'board', now, args: { effort, kind: 'question', title, item: made.id } }); if (!placed.ok) return { ok: false, error: placed.error }; }
  addEvent(db, { at: now.toISOString(), card: made.id, stream: stream || null, kind: 'agent', refs: { effort }, facts: `Card raised: ${title}` }, 'mcp');
  if (dir) flushMirrors(db, { dir, kinds: ['decision:' + made.id], force: true });
  return { ok: true, id: made.id, existing: false, row: docRow(db, made.id) ? true : false };
}

// A card whose cause went away (a stuck run that moved, or ended): every open question is marked decided with the answer "resolved", so nothing is waiting and the card leaves the board.
// The folder row stays, so the same cause never raises the card a second time. -> { ok, closed } (closed false when it was already closed or is not a run card).
export function closeRunCard(db, id, { dir = null, now = new Date() } = {}) {
  const row = docRow(db, id); if (!row) return { ok: false, error: `no card ${id}` };
  let doc; try { doc = JSON.parse(row.doc); } catch { return { ok: false, error: `${id} has an unreadable document` }; }
  let n = 0;
  const next = { ...doc, decisions: (doc.decisions || []).map(d => { if (!d || typeof d !== 'object' || d.status === 'decided') return d; n += 1; return { ...d, status: 'decided', answer: 'resolved' }; }) };
  if (!n) return { ok: true, closed: false };
  db.prepare('UPDATE decision_docs SET prev = ?, doc = ?, updated_at = ? WHERE task_id = ?').run(row.doc, JSON.stringify(next, null, 2) + '\n', now.toISOString(), id);
  refreshCard(db, id);
  if (dir) flushMirrors(db, { dir, kinds: ['decision:' + id], force: true });
  return { ok: true, closed: true };
}
