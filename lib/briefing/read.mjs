// "Mark as read" for the Needs-your-response rows: a log of { row id, the newest message time the user had seen } in the board's database
// (table briefing_read). The builder drops a marked row until a newer message arrives. Nothing here talks to an outside system.
const DAY = 864e5;

// -> { [rowId]: seenMs }
export function readMarks(db) {
  const out = {};
  for (const r of db.prepare('SELECT row_id, seen_ms FROM briefing_read').all()) out[r.row_id] = r.seen_ms;
  return out;
}

// Marks a row as read up to `seenMs`. A later mark never moves the time back; entries older than 90 days are dropped on the way.
export function markRead(db, id, seenMs, nowMs = Date.now()) {
  db.prepare('INSERT INTO briefing_read (row_id, seen_ms, marked_ms) VALUES (?, ?, ?) ON CONFLICT(row_id) DO UPDATE SET seen_ms = MAX(seen_ms, excluded.seen_ms), marked_ms = excluded.marked_ms').run(id, seenMs, nowMs);
  db.prepare('DELETE FROM briefing_read WHERE marked_ms < ?').run(nowMs - 90 * DAY);
}
