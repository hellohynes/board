// Ideas on an effort: the list the drawer shows, and "Send to chief to evaluate" (add the idea, then store one message for the effort's chief).
// The operations themselves (add_item kind idea, set_idea_status, evaluate_idea) are in lib/ops.mjs; an idea is a row in `ideas`, not a card.
import { reportsTo } from './agents.mjs';
import { runOp } from './ops.mjs';
import { sendMessage } from './contract.mjs';

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// The ideas of one effort, oldest first, for the effort card. `delivery` is 'sent' once the chief read the evaluation request, 'held' while it waits.
export function ideasForEffort(db, effortId) {
  const rows = db.prepare('SELECT * FROM ideas WHERE effort_id = ? ORDER BY created_at, id').all(effortId);
  if (!rows.length) return [];
  const read = db.prepare('SELECT read_at FROM inbox WHERE id = ?');
  return rows.map(r => {
    const m = r.message_id ? read.get(r.message_id) : null;
    return {
      id: r.id, title: r.title, note: r.note || '', status: r.status, evaluation: r.evaluation || '', evaluatedAt: r.evaluated_at || null, evaluatedBy: r.evaluated_by || null,
      createdAt: r.created_at, statusAt: r.status_at || null, delivery: !r.message_id ? null : m && m.read_at ? 'sent' : 'held',
    };
  });
}

// Every effort's ideas in one read, keyed by effort id (the payload builder calls this once per state build).
export function ideasByEffort(db) {
  const out = new Map();
  for (const r of db.prepare('SELECT DISTINCT effort_id FROM ideas').all()) out.set(r.effort_id, ideasForEffort(db, r.effort_id));
  return out;
}

// The role that evaluates ideas for an effort: its chief (the Ada chief for an Ada effort).
export const chiefRoleFor = (db, effortId) => reportsTo(db, 'lead:' + effortId) || 'chief:dialpad';

export function ideaMessage(effortTitle, idea) {
  const note = idea.note ? `\n\nNote from the user: ${idea.note}` : '';
  return `Idea on ${effortTitle}: ${idea.title}. Evaluate how it could be done and reply on the idea.${note}\n\nIdea id: ${idea.id}. Write the result with evaluate_idea (item = that id, evaluation = how it could be done, plain text) as a registered chief; the status moves to evaluated and the user sees it in the effort drawer.`;
}

// A person adds an idea and asks the chief to evaluate it: the idea (status potential) and one message to the effort's chief, in one call.
// If the message cannot be stored (too long, or it holds a credential), the idea is undone so nothing is half done.
// -> { ok, ideaId, effortId, messageId, to } or { ok: false, error }.
export function addIdeaAndAsk(db, { effort, title, note, dir = null, now = new Date() } = {}) {
  const added = runOp(db, { op: 'add_item', actorKind: 'human', actor: 'user', now, args: { effort, kind: 'idea', title, note: oneLine(note) ? String(note).trim() : undefined } });
  if (!added.ok) return added;
  const e = db.prepare('SELECT id, title FROM efforts WHERE id = ?').get(added.effortId);
  const sent = sendMessage(db, { to: chiefRoleFor(db, e.id), text: ideaMessage(e.title, { id: added.ideaId, title: oneLine(title), note: oneLine(note) }), from: 'user', effort: e.id, dir, now });
  if (!sent.ok) {
    runOp(db, { op: 'undo', actorKind: 'human', actor: 'user', args: { seq: added.seq, reason: 'the message to the chief was not stored' }, now });
    return { ok: false, code: 'invalid', error: sent.error };
  }
  db.prepare('UPDATE ideas SET message_id = ? WHERE id = ?').run(sent.id, added.ideaId);
  return { ok: true, ideaId: added.ideaId, effortId: e.id, messageId: sent.id, to: sent.to };
}
