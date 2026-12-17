// Unanswered user messages: a comment or answer you sent is unanswered when no agent reply exists on the same card at or after its time.
// Pure over rows from the `inbox` and `replies` tables, so it needs no new stored state. Same rule the page uses for Responding (lib/responding.mjs).
const ms = iso => { const t = Date.parse(iso); return Number.isNaN(t) ? NaN : t; };
const one = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// The card an inbox row is about: its task_id, else the card id inside the record (older rows carry only the record).
function cardOf(row) {
  if (row.task_id) return row.task_id;
  try { const j = JSON.parse(row.data || '{}'); return (j.card && j.card.id) || null; } catch (e) { return null; }
}

// inboxRows: { id, kind, task_id, text, status, at, data }; replyRows: { task_id, at }.
// -> [{ id, card, kind, at, text }] oldest first. A send the terminal refused (status failed) never reached anyone, so it does not count.
export function unansweredMessages(inboxRows, replyRows, { since = null } = {}) {
  const newestReply = new Map();
  for (const r of replyRows) {
    const t = ms(r.at); if (!r.task_id || Number.isNaN(t)) continue;
    if (!(newestReply.get(r.task_id) >= t)) newestReply.set(r.task_id, t);
  }
  const from = since == null ? NaN : ms(since);
  const out = [];
  for (const r of inboxRows) {
    if (!['comment', 'answer'].includes(r.kind) || r.status === 'failed') continue;
    const t = ms(r.at), card = cardOf(r);
    if (!card || Number.isNaN(t) || (!Number.isNaN(from) && t < from)) continue;
    if (newestReply.get(card) >= t) continue;
    out.push({ id: r.id, card, kind: r.kind, at: r.at, ms: t, text: r.kind === 'answer' && !one(r.text) ? 'Answers sent' : one(r.text) });
  }
  return out.sort((a, b) => a.ms - b.ms).map(({ ms: _ms, ...m }) => m);
}
