// Stream files are input; the database is what the board reads. A stream file an outside tool wrote (the memory script, an agent's hand edit,
// the board's own stream line) is ingested when the sha256 of its bytes differs from the one stored for it. One pass:
//  - a changed file: its stream row (the shape the page reads) and its effort_streams row (every frontmatter key and section as written, the hash,
//    the time) are rewritten in one transaction; the lead, group and effort fields the database holds are kept (lib/streams.mjs mergeStreams);
//  - an unchanged file is not parsed into the database again and nothing is written;
//  - a file that is gone, unreadable or malformed keeps its last ingested copy, and a warning is returned (and logged once per file version);
//  - a stream with no effort row gets one (the same rows the step 2 backfill makes) once efforts exist, and an effort_streams row follows its effort.
// Nothing here deletes an effort, a stream or a stored copy, and nothing writes a file.
import { existsSync } from 'node:fs';
import { EFFORT_ID_ALIASES } from './canonical.mjs';
import { insertEfforts, streamEfforts } from './effortbackfill.mjs';
import { loadAliases, makeResolver } from './effortalias.mjs';
import { mergeStreams, readStreamDir, staleDays } from './streams.mjs';

const warned = new Set();
const parseJson = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

const UP_STREAM = `INSERT INTO streams (id, name, status, grp, description, next, lead_terminal, updated_at, source, data, area, tier, serves, window) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status, grp = excluded.grp, description = excluded.description,
    next = excluded.next, lead_terminal = excluded.lead_terminal, updated_at = excluded.updated_at, data = excluded.data,
    area = COALESCE(excluded.area, streams.area), tier = COALESCE(excluded.tier, streams.tier), serves = COALESCE(excluded.serves, streams.serves), window = COALESCE(excluded.window, streams.window)`;

// -> { streams, changed: [file], unchanged, warnings: [text], efforts: [effort id made] }.
// `streams` is every stream after the pass (what an import counts). `boardStreams`: the explicit import's streams (board.json keeps the lead), all written;
// without it the stored streams are the base and only a changed file's stream is written. `force` ingests every readable file, changed or not.
export function ingestStreamFiles(db, { streamsDir, boardStreams = null, force = false, log = () => {}, now = new Date() } = {}) {
  const res = { streams: null, changed: [], unchanged: 0, warnings: [], efforts: [] };
  const warn = (key, text) => { res.warnings.push(text); if (!warned.has(key)) { warned.add(key); log(text); } };
  const stored = new Map(db.prepare('SELECT file_name, content_hash FROM effort_streams').all().map(r => [r.file_name, r.content_hash]));
  const storedStreams = () => db.prepare('SELECT data FROM streams').all().map(r => parseJson(r.data)).filter(x => x && x.id);
  const base0 = boardStreams || storedStreams();

  const dirOk = !!streamsDir && existsSync(streamsDir);
  const dir = dirOk ? readStreamDir(streamsDir) : { entries: [], unreadable: [] };
  if (!dirOk && stored.size) warn('nodir', 'the stream folder is missing: keeping the last ingested streams');
  if (dir.error) warn('dirread:' + dir.error, `${dir.error}: keeping the last ingested streams`);
  for (const f of dir.unreadable) warn(`unreadable:${f}`, `${f} cannot be read: keeping its last ingested copy`);
  const ok = [];
  for (const e of dir.entries) {
    if (e.parsed.error) warn(`bad:${e.file}:${e.hash}`, `${e.parsed.error}: keeping its last ingested copy`);
    else if (e.parsed.stream) ok.push(e);
  }
  if (dirOk && !dir.error) {
    const present = new Set(dir.entries.map(e => e.file));
    for (const f of stored.keys()) if (!present.has(f) && !dir.unreadable.includes(f)) warn(`gone:${f}`, `${f} is gone: keeping its last ingested copy`);
  }

  const changed = ok.filter(e => force || stored.get(e.file) !== e.hash);
  res.changed = changed.map(e => e.file); res.unchanged = ok.length - changed.length;
  if (!changed.length && !boardStreams) { res.streams = base0; linkEfforts(db); return res; }

  // The files give the current state; the lead, group and effort fields stay as the base has them. A base stream the file name is an old id of
  // (an alias pair) takes the file as its own, and a new stream whose file name is an old id is stored under the canonical one.
  const aliases = new Map([...Object.entries(EFFORT_ID_ALIASES), ...loadAliases(db)]);
  const names = new Set(ok.map(e => e.parsed.stream.name));
  const base = base0.map(b => { if (b.slug) return b; for (const [a, c] of aliases) if (c === b.id && names.has(a)) return { ...b, slug: a }; return b; });
  const files = ok.map(e => ({ ...e.parsed.stream, staleDays: staleDays(e.parsed.stream.date, now.getTime()) }));
  const merged = mergeStreams(base, files);
  for (const s of merged) if (!s.noFile && s.slug && !base.some(b => b.id === s.id) && aliases.has(s.slug) && s.id === s.slug) s.id = aliases.get(s.slug);

  const changedNames = new Set(changed.map(e => e.parsed.stream.name));
  const toWrite = boardStreams ? merged : merged.filter(s => !s.noFile && changedNames.has(s.slug));
  const own = !db.isTransaction;
  if (own) db.exec('BEGIN IMMEDIATE');
  try {
    const up = db.prepare(UP_STREAM);
    for (const s of toWrite) up.run(s.id, s.name || s.id, s.status || null, s.group || null, s.description || null, s.next || null, (s.lead && s.lead.terminal) || null, s.updatedAt || null, s.slug ? 'stream-file' : 'board.json', JSON.stringify(s), s.area || null, s.tier || null, s.serves || null, s.window || null);

    // Efforts exist only once the step 2 backfill has run; before that every stream is listed as an effort and a new row would hide the rest.
    if (db.prepare('SELECT 1 FROM efforts LIMIT 1').get()) {
      const touched = new Set(toWrite.map(s => s.id));
      const made = streamEfforts({ streams: db.prepare('SELECT id, name FROM streams ORDER BY id').all(), aliases: loadAliases(db), have: new Set(db.prepare('SELECT id FROM efforts').all().map(r => r.id)), at: now.toISOString(), source: 'stream-file' })
        .filter(e => touched.has(e.stream_id));
      insertEfforts(db, made);
      for (const e of made) { res.efforts.push(e.id); log(`effort ${e.id} made from its stream file`); }
    }

    const idByName = new Map(merged.filter(s => !s.noFile && s.slug).map(s => [s.slug, s.id]));
    const upRec = db.prepare(`INSERT INTO effort_streams (file_name, stream_id, effort_id, content_hash, ingested_at, frontmatter, sections) VALUES (?, ?, NULL, ?, ?, ?, ?)
      ON CONFLICT(file_name) DO UPDATE SET stream_id = excluded.stream_id, content_hash = excluded.content_hash, ingested_at = excluded.ingested_at, frontmatter = excluded.frontmatter, sections = excluded.sections`);
    for (const e of changed) {
      const sid = idByName.get(e.parsed.stream.name); if (!sid) continue;
      upRec.run(e.file, sid, e.hash, now.toISOString(), JSON.stringify(e.parsed.record.frontmatter), JSON.stringify(e.parsed.record.sections));
    }
    linkEfforts(db);
    if (own) db.exec('COMMIT');
  } catch (err) { if (own) { try { db.exec('ROLLBACK'); } catch { /* nothing open */ } } throw err; }
  res.streams = merged;
  return res;
}

// Each effort_streams row points at the effort its stream resolves to (an alias goes to its canonical effort). Re-checked every pass, so a stream
// ingested before its effort existed is linked once the effort does. A stream that names no effort leaves the link empty.
function linkEfforts(db) {
  const resolve = makeResolver({ efforts: db.prepare('SELECT id, stream_id FROM efforts').all(), aliases: loadAliases(db) });
  const set = db.prepare('UPDATE effort_streams SET effort_id = ? WHERE file_name = ? AND effort_id IS NOT ?');
  for (const r of db.prepare('SELECT file_name, stream_id FROM effort_streams').all()) { const id = resolve(r.stream_id); set.run(id, r.file_name, id); }
}

// The stored copy of one effort's stream file: { file, hash, ingestedAt, frontmatter, sections } or null.
export function effortStreamRecord(db, effortId) {
  const r = db.prepare('SELECT file_name, content_hash, ingested_at, frontmatter, sections FROM effort_streams WHERE effort_id = ?').get(effortId);
  return r ? { file: r.file_name, hash: r.content_hash, ingestedAt: r.ingested_at, frontmatter: parseJson(r.frontmatter) || {}, sections: parseJson(r.sections) || [] } : null;
}
