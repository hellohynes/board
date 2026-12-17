// Where a card filed under Other may belong. Read-only: it suggests, it never moves a card.
// Only used until the efforts table has rows; after the backfill the Unassigned list on the Efforts tab replaces it.
//
// The evidence, strongest first:
//   1. a PR on the card that another card (or a branch ledger row) already files under a stream;
//   2. a ticket the card names that another card files under a stream;
//   3. the best topic match of the card's own text against the stream topics.
// Ties go to the stream named most often, then to the id, so the same store always suggests the same.
import { classify, deriveTopics } from './topics.mjs';
import { cardTicketIds } from './placement.mjs';

export const OTHER_STREAM_ID = 'other';
export const isOtherStream = stream => !stream || stream === OTHER_STREAM_ID;

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const prKey = (repo, n) => `${repo || ''}#${n}`;
const pick = counts => {
  const rows = [...counts].sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0])));
  return rows.length ? { id: rows[0][0], n: rows[0][1] } : null;
};

// Pure: card plus the maps the store read builds. Returns { effortId, name, reason } or null.
export function suggestEffort(card = {}, { streams = [], topics = [], prStreams = new Map(), ticketStreams = new Map() } = {}) {
  const nameOf = id => ((streams || []).find(s => s.id === id) || {}).name || id;
  const prCounts = new Map();
  for (const p of card.prs || []) {
    const sid = prStreams.get(prKey(p.repo, p.n));
    if (sid) prCounts.set(sid, (prCounts.get(sid) || 0) + 1);
  }
  const byPr = pick(prCounts);
  if (byPr) return { effortId: byPr.id, name: nameOf(byPr.id), reason: 'the stream of its PRs' };
  const ticketCounts = new Map();
  for (const key of cardTicketIds(card)) {
    const sid = ticketStreams.get(key);
    if (sid) ticketCounts.set(sid, (ticketCounts.get(sid) || 0) + 1);
  }
  const byTicket = pick(ticketCounts);
  if (byTicket) return { effortId: byTicket.id, name: nameOf(byTicket.id), reason: 'the stream of its tickets' };
  const matches = classify({
    title: card.title, snippet: [card.need, card.line, card.status].filter(Boolean).join(' '),
    taskId: card.id, task: { title: card.title, ref: card.ref, repos: (card.prs || []).map(p => p.repo).filter(Boolean) },
  }, (topics || []).filter(t => t.kind === 'stream' && String(t.id) !== 'stream:other'));
  const best = matches[0];
  if (!best) return null;
  const id = String(best.topicId).replace(/^stream:/, '');
  return { effortId: id, name: nameOf(id), reason: 'the best topic match' };
}

// Every card filed under Other, with its suggestion. A card nothing matches carries null: say so, do not guess.
export function otherSuggestions(db, { limit = 50 } = {}) {
  if (!db) return [];
  const streams = db.prepare('SELECT id, name FROM streams ORDER BY id').all();
  const topics = deriveTopics(db).filter(t => t.kind === 'stream');
  const prStreams = new Map();
  for (const r of db.prepare(`SELECT p.repo, p.n, t.stream_id FROM prs p JOIN tasks t ON t.id = p.task_id
    WHERE t.stream_id IS NOT NULL AND t.stream_id NOT IN ('', 'other')`).all()) {
    if (!prStreams.has(prKey(r.repo, r.n))) prStreams.set(prKey(r.repo, r.n), r.stream_id);
  }
  for (const r of db.prepare("SELECT repo, pr_number, effort FROM branches WHERE pr_number IS NOT NULL AND effort IS NOT NULL AND effort NOT IN ('', 'other')").all()) {
    if (!prStreams.has(prKey(r.repo, r.pr_number))) prStreams.set(prKey(r.repo, r.pr_number), r.effort);
  }
  const ticketStreams = new Map();
  for (const r of db.prepare(`SELECT t.ref, t.stream_id FROM tasks t WHERE t.ref IS NOT NULL AND t.stream_id IS NOT NULL
    AND t.stream_id NOT IN ('', 'other')`).all()) {
    for (const key of String(r.ref).match(/[A-Z][A-Z0-9]+-\d+/g) || []) if (!ticketStreams.has(key)) ticketStreams.set(key, r.stream_id);
  }
  const rows = db.prepare(`SELECT id, title, stream_id, data FROM tasks WHERE archived_at IS NULL
    AND (stream_id IS NULL OR stream_id = '' OR stream_id = 'other') ORDER BY id LIMIT ?`).all(Math.max(1, Math.min(Number(limit) || 50, 500)));
  return rows.map(r => {
    const card = { ...(parse(r.data, {}) || {}), id: r.id, title: (parse(r.data, {}) || {}).title || r.title || r.id };
    const s = suggestEffort(card, { streams, topics, prStreams, ticketStreams });
    return { cardId: r.id, title: card.title, suggestedEffort: s ? { id: s.effortId, name: s.name } : null, reason: s ? s.reason : null };
  });
}
