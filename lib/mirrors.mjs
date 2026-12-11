// The mirrors: board.json, cards/, inbox/, replies.json, archive.json, events.jsonl and each decision folder's decisions.json,
// decisions.prev.json, board-answers.json and state.json are read-only copies of the database, kept current here until they are retired.
// Triggers bump a counter in `mirror_dirty` on every write to a mirrored table, from any process; this module exports the dirty kinds.
//  - debounced after a write (the server), or flushed at once (the bin scripts, which have no server to do it);
//  - atomic: a temp file, then a rename;
//  - a file whose content is unchanged is skipped (the last written hash is kept in `meta`, key `mirror:<path>`);
//  - nothing it does not know is ever deleted;
//  - meta `mirrors` = 'off' stops every write (a later step retires the files).
// A hand edit to a copy is not picked up: the next write of that kind replaces it.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { allKinds, renderKind, writeAtomic } from './exporter.mjs';

export const hashText = text => createHash('sha256').update(text).digest('hex');
const metaKey = path => 'mirror:' + path;
export const recordedHash = (db, path) => { const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(metaKey(path)); return r ? r.value : null; };
export const recordHash = (db, path, hash) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(metaKey(path), hash);

export const mirrorsOn = db => { const r = db.prepare("SELECT value FROM meta WHERE key = 'mirrors'").get(); return !r || r.value !== 'off'; };
export function setMirrors(db, on) {
  db.prepare("INSERT INTO meta (key, value) VALUES ('mirrors', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? 'on' : 'off');
  if (on) touchAll(db); // everything that changed while they were off is written on the next flush
}
// Marks every kind out of date; the flush then writes only the files whose content differs from what it last wrote.
export function touchAll(db) {
  const up = db.prepare('INSERT INTO mirror_dirty (kind, n) VALUES (?, 1) ON CONFLICT(kind) DO UPDATE SET n = n + 1');
  for (const k of allKinds(db)) up.run(k);
}

// Writes one file when its content is not the one last written. -> true when the file was written.
function put(db, path, text, { force, mustExist, verify }) {
  const h = hashText(text), had = recordedHash(db, path), there = existsSync(path);
  if (mustExist && !existsSync(dirname(path))) return false; // a decision folder that is gone is never recreated
  if (!force && there && !verify && had === h) return false;
  if (!force && there && (verify || had == null) && readFileSync(path, 'utf8') === text) { recordHash(db, path, h); return false; } // already the same: just remember it (verify reads the file instead of trusting the recorded hash)
  mkdirSync(dirname(path), { recursive: true });
  writeAtomic(path, text);
  recordHash(db, path, h);
  return true;
}

// Exports the given kinds, or every dirty one. `verify` compares each file with what it should hold instead of trusting the recorded hash (a start-up check: a hand-edited copy is put back). Each kind runs under the database's write lock, so two processes never write the same
// files from different snapshots. -> { written: [paths], kinds: [kind], failed: [{ kind, error }] }
export function flushMirrors(db, { dir, kinds = null, force = false, verify = false, now = new Date() } = {}) {
  const out = { written: [], kinds: [], failed: [] };
  if (!force && !mirrorsOn(db)) return out;
  if (db.isTransaction) return out; // called inside someone's transaction: the next flush gets it
  const list = kinds || db.prepare('SELECT kind FROM mirror_dirty ORDER BY kind').all().map(r => r.kind);
  for (const kind of list) {
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        const m = db.prepare('SELECT n FROM mirror_dirty WHERE kind = ?').get(kind);
        const r = renderKind(db, kind, { dir, now });
        for (const f of r.files) if (put(db, f.path, f.text, { force, verify, mustExist: kind.startsWith('decision:') })) out.written.push(f.path);
        if (m) db.prepare('DELETE FROM mirror_dirty WHERE kind = ? AND n = ?').run(kind, m.n);
        db.exec('COMMIT');
        out.kinds.push(kind);
      } catch (e) { try { db.exec('ROLLBACK'); } catch { /* nothing open */ } throw e; }
    } catch (e) { out.failed.push({ kind, error: e.message }); }
  }
  return out;
}

// The server's side: poke() after a write (debounced), a slow poll for writes made by other processes, flush() to write now.
export function createMirrors({ db, dir, log = () => {}, debounceMs = 150, intervalMs = 1000 }) {
  let timer = null, closed = false;
  const run = () => {
    timer = null;
    if (closed) return { written: [], kinds: [], failed: [] };
    const r = flushMirrors(db, { dir });
    for (const f of r.failed) log(`mirror ${f.kind} not written: ${f.error}`);
    return r;
  };
  const poll = setInterval(() => { if (!closed && !timer) { try { if (db.prepare('SELECT 1 FROM mirror_dirty LIMIT 1').get() && mirrorsOn(db)) run(); } catch (e) { log('mirror poll failed:', e.message); } } }, intervalMs);
  if (poll.unref) poll.unref();
  return {
    poke() { if (closed || timer) return; timer = setTimeout(run, debounceMs); if (timer.unref) timer.unref(); },
    flush(kinds = null) { clearTimeout(timer); timer = null; return kinds ? flushMirrors(db, { dir, kinds }) : run(); },
    close() { if (closed) return; clearTimeout(timer); timer = null; try { flushMirrors(db, { dir }); } catch { /* closing */ } closed = true; clearInterval(poll); },
  };
}
