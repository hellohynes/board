// One id per effort. A stream picked up a new name over time, so the old id and the new one
// both exist in the files and the store. This is the one map; everything that writes or reads
// an effort id can canonicalise through it (bin/db.mjs canonicalize does a whole store).
export const EFFORT_ID_ALIASES = Object.freeze({
  'skills-and-plugins': 'skills',
  'prototype-data-model': 'data-model',
  'dialtone-lint-burndown': 'lint',
  'callbarkit-and-ui-kits': 'callbarkit',
});

export const canonicalId = id => (id === null || id === undefined || id === '' ? id : EFFORT_ID_ALIASES[String(id)] || String(id));

const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

// Rewrites the alias ids to their canonical id in streams, tasks, events and items (the columns and
// the JSON a card/event carries). Idempotent: a second run changes nothing. Caller owns the connection.
export function canonicalizeStore(db) {
  const counts = { streams: 0, tasks: 0, events: 0, items: 0, efforts: 0 };
  db.exec('BEGIN');
  try {
    for (const [from, to] of Object.entries(EFFORT_ID_ALIASES)) {
      const fromRow = db.prepare('SELECT * FROM streams WHERE id = ?').get(from);
      if (fromRow) {
        const toRow = db.prepare('SELECT id FROM streams WHERE id = ?').get(to);
        if (!toRow) {
          const data = parse(fromRow.data);
          if (data && data.id === from) data.id = to;
          db.prepare(`INSERT INTO streams (id, name, status, grp, description, next, lead_terminal, updated_at, source, data)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(to, fromRow.name, fromRow.status, fromRow.grp, fromRow.description, fromRow.next,
            fromRow.lead_terminal, fromRow.updated_at, fromRow.source, data ? JSON.stringify(data) : fromRow.data);
        }
      }
      // The columns. events and items have no foreign key; tasks and efforts point at a stream, so
      // they move only when the canonical stream exists (it does when the alias stream did).
      if (db.prepare('SELECT 1 FROM streams WHERE id = ?').get(to)) {
        counts.tasks += Number(db.prepare('UPDATE tasks SET stream_id = ? WHERE stream_id = ?').run(to, from).changes);
        counts.efforts += Number(db.prepare('UPDATE efforts SET stream_id = ? WHERE stream_id = ?').run(to, from).changes);
      }
      counts.events += Number(db.prepare('UPDATE events SET stream_id = ? WHERE stream_id = ?').run(to, from).changes);
      counts.items += Number(db.prepare('UPDATE items SET stream_id = ? WHERE stream_id = ?').run(to, from).changes);
      // Only now that nothing points at the alias stream can it go.
      if (fromRow) { db.prepare('DELETE FROM streams WHERE id = ?').run(from); counts.streams += 1; }
      // JSON inside the rows: the card's stream and the event's stream ref.
      for (const r of db.prepare("SELECT id, data FROM tasks WHERE data IS NOT NULL AND json_extract(data, '$.stream') = ?").all(from)) {
        const j = parse(r.data); if (!j) continue; j.stream = to;
        db.prepare('UPDATE tasks SET data = ? WHERE id = ?').run(JSON.stringify(j), r.id); counts.tasks += 1;
      }
      for (const r of db.prepare("SELECT seq, refs FROM events WHERE refs IS NOT NULL AND json_extract(refs, '$.stream') = ?").all(from)) {
        const j = parse(r.refs); if (!j) continue; j.stream = to;
        db.prepare('UPDATE events SET refs = ? WHERE seq = ?').run(JSON.stringify(j), r.seq); counts.events += 1;
      }
      for (const r of db.prepare("SELECT id, payload FROM items WHERE payload IS NOT NULL AND json_extract(payload, '$.streamId') = ?").all(from)) {
        const j = parse(r.payload); if (!j) continue; j.streamId = to;
        db.prepare('UPDATE items SET payload = ? WHERE id = ?').run(JSON.stringify(j), r.id); counts.items += 1;
      }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return counts;
}
