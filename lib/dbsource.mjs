// The board server's state read from the SQLite store (the source of truth; the files are read-only copies written by lib/mirrors.mjs).
// The store keeps each stream and card exactly as its file shape (the `data` column), so the server's
// derivation, columns and delivery run unchanged on these shapes.
import { join } from 'node:path';
import { staleDays } from './streams.mjs';

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
// A row's card keeps its stored shape; pause, later and hold live in the tasks columns, beside it, so the files stay the contract.
const toCard = r => {
  const c = parse(r.data, { id: r.id, title: r.id });
  if (r.paused_at) { c.pausedAt = r.paused_at; c.pausedReason = r.paused_reason || null; }
  if (r.later_at) c.laterAt = r.later_at;
  if (r.hold_until) { c.holdUntil = r.hold_until; c.holdReason = r.hold_reason || null; }
  return c;
};

// The effort fields live in their own columns (an import never overwrites them), so they are merged onto the
// stream object the files described. Null is omitted: a stream that never said its tier carries no tier.
// The age of the stream file is worked out here from its date, not read from the stored copy: an unchanged file is not ingested again, so a stored age would freeze.
export function dbStreams(db, now = Date.now()) {
  return db.prepare('SELECT id, data, area, tier, serves, window FROM streams').all().map(r => {
    const s = parse(r.data, { id: r.id, name: r.id, group: 'Dialpad' });
    if (s.date) s.staleDays = staleDays(s.date, now);
    for (const k of ['area', 'tier', 'serves', 'window']) if (r[k] != null) s[k] = r[k];
    return s;
  });
}

// The cards of one origin, as the file loader would have given them: board.json hand cards, decision cards, or cards/ files.
export function dbCards(db, source) {
  return db.prepare('SELECT id, data, paused_at, paused_reason, later_at, hold_until, hold_reason FROM tasks WHERE source = ? ORDER BY rowid').all(source).map(toCard);
}

// Every card that lives in cards/ conceptually: card files plus the ones the store wrote (effort, scribe, MCP, store).
// The page draws these exactly like card files, and the file sources stay out so board.json/decision cards are not doubled.
export const OWN_SOURCES = ['card-file', 'effort', 'scribe', 'store', 'mcp'];
export function dbOwnCards(db) {
  const marks = OWN_SOURCES.map(() => '?').join(', ');
  return db.prepare(`SELECT id, data, paused_at, paused_reason, later_at, hold_until, hold_reason FROM tasks WHERE source IN (${marks}) ORDER BY rowid`).all(...OWN_SOURCES).map(toCard);
}

// One card of the cards/ kind by id, or null when the store has none (or has it as a hand or decision card).
export function ownCard(db, id) {
  const marks = OWN_SOURCES.map(() => '?').join(', ');
  const row = db.prepare(`SELECT id, data, paused_at, paused_reason, later_at, hold_until, hold_reason FROM tasks WHERE id = ? AND source IN (${marks})`).get(String(id), ...OWN_SOURCES);
  return row ? toCard(row) : null;
}

export function dbReplies(db) {
  const out = {};
  for (const r of db.prepare('SELECT task_id, who, at, text FROM replies ORDER BY id').all()) (out[r.task_id] = out[r.task_id] || []).push({ who: r.who, at: r.at, text: r.text });
  return out;
}

export function dbArchive(db) {
  const cards = {};
  for (const r of db.prepare('SELECT task_id, at, title, reason, by FROM archive').all()) cards[r.task_id] = { at: r.at, title: r.title, ...(r.reason ? { reason: r.reason } : {}), ...(r.by && r.by !== 'user' ? { by: r.by } : {}) }; // same shape as archive.json: the user's archive carries neither
  return cards;
}

export function dbInbox(db) {
  return db.prepare('SELECT id, data FROM inbox ORDER BY at').all().map(r => ({ ...parse(r.data, { id: r.id }), _file: join('inbox', r.id + '.json') }));
}
