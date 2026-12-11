// The derived live state (PR, ticket and terminal facts) as one row in `live_cache`. The server writes it after every derive;
// the scribe and the server read it. It replaces live.json, which the board still writes only when it runs from files.
const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

export function writeLiveCache(db, live, now = new Date()) {
  db.prepare('INSERT INTO live_cache (id, data, at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, at = excluded.at').run(JSON.stringify(live), now.toISOString());
}
export function readLiveCache(db) {
  const row = db.prepare('SELECT data FROM live_cache WHERE id = 1').get();
  return row ? parse(row.data) : null;
}
