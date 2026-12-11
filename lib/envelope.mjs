// The board.json envelope that is not a card or a stream (version, asOf, decisionStreams, linearProjects, ...), kept in the meta table.
// board.json is a read-only copy now, so these settings live in the database; `node bin/db.mjs import` and the first start after the
// move read the file once to fill the row. `streamIds` is the list of streams the copy keeps naming, so it stays what it was.
const KEY = 'board_envelope';
const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

export function getEnvelope(db) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(KEY);
  return row ? parse(row.value) : null;
}
export function setEnvelope(db, env) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(env));
  return env;
}
// From a parsed board.json: every top-level key except the cards and the streams, plus the ids of the streams it listed.
export function envelopeFromBoard(board) {
  const { streams, cards, ...rest } = board || {};
  return { ...rest, streamIds: (Array.isArray(streams) ? streams : []).map(s => s && s.id).filter(Boolean) };
}
// Fills the row once from board.json (a missing or unreadable file gives an empty envelope). { force } replaces an existing row.
export function seedEnvelope(db, board, { force = false } = {}) {
  if (!force && getEnvelope(db)) return false;
  setEnvelope(db, envelopeFromBoard(board));
  return true;
}
