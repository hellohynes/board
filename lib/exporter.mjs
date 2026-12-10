// Write the SQLite store back to the board's files, so data is never trapped in board.db:
// board.json, cards/, inbox/, replies.json, archive.json and events.jsonl. The inverse of importer.mjs.
// Additive: a file the store does not know is left alone (an export never deletes your edits).
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileNameFor, isCardFileId } from './cardfiles.mjs';
import { OWN_SOURCES } from './dbsource.mjs';

const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const writeAtomic = (file, text) => { const tmp = file + '.tmp-' + process.pid; writeFileSync(tmp, text); renameSync(tmp, file); };

export function exportBoard(db, { dir, now = new Date(), shadow = false } = {}) {
  const counts = { streams: 0, cards: 0, inbox: 0, replies: 0, archive: 0, events: 0 };
  const boardFile = join(dir, 'board.json'), old = readJson(boardFile) || { version: 1 };
  const oldIds = new Set((old.streams || []).map(s => s.id));

  // ---- board.json: the envelope stays, the hand cards and streams come from the store ----
  const streamRows = db.prepare('SELECT id, source, data FROM streams ORDER BY id').all();
  // Stream markdown stays the source for stream fields; board.json keeps the streams it already listed (and all of them
  // when there is no board.json yet, e.g. exporting into an empty folder).
  const keepAllStreams = !existsSync(boardFile);
  const picked = streamRows.filter(r => r.source !== 'stream-file' || oldIds.has(r.id) || keepAllStreams).map(r => parse(r.data, { id: r.id, name: r.id }));
  const pickedById = new Map(picked.map(s => [s.id, s]));
  const streams = [...(old.streams || []).map(s => pickedById.get(s.id)).filter(Boolean), ...picked.filter(s => !oldIds.has(s.id))];
  const hand = db.prepare("SELECT data FROM tasks WHERE source = 'board.json' ORDER BY rowid").all().map(r => parse(r.data));
  const board = { ...old, version: old.version || 1, asOf: old.asOf || now.toISOString(), streams, cards: hand };
  writeAtomic(boardFile, JSON.stringify(board, null, 2) + '\n');
  counts.streams = streams.length; counts.cards = hand.length;

  // ---- cards/: every task that lives in cards/ conceptually (card file, effort, scribe, store, MCP) ----
  const cardsDir = join(dir, 'cards'); mkdirSync(cardsDir, { recursive: true });
  const marks = OWN_SOURCES.map(() => '?').join(', ');
  for (const r of db.prepare(`SELECT id, data FROM tasks WHERE source IN (${marks}) ORDER BY rowid`).all(...OWN_SOURCES)) {
    if (!isCardFileId(r.id)) continue; // decision:<date>/<folder> and agent:t1 are derived, never files
    writeAtomic(join(cardsDir, fileNameFor(r.id)), JSON.stringify(parse(r.data, { id: r.id }), null, 2) + '\n');
  }

  // ---- inbox records (the attachment bytes are already on disk; the record keeps their paths) ----
  const inboxDir = join(dir, 'inbox'); mkdirSync(inboxDir, { recursive: true });
  for (const r of db.prepare('SELECT id, data FROM inbox ORDER BY at, id').all()) {
    writeAtomic(join(inboxDir, r.id + '.json'), JSON.stringify(parse(r.data, { id: r.id }), null, 1) + '\n');
    counts.inbox += 1;
  }

  // ---- replies.json ----
  const replies = {};
  for (const r of db.prepare('SELECT task_id, who, at, text FROM replies ORDER BY id').all()) (replies[r.task_id] = replies[r.task_id] || []).push({ who: r.who, at: r.at, text: r.text });
  writeAtomic(join(dir, 'replies.json'), JSON.stringify({ version: 1, replies }, null, 2) + '\n');
  counts.replies = Object.values(replies).reduce((n, x) => n + x.length, 0);

  // ---- archive.json (keep the file's old key order where it can, so an export diffs cleanly) ----
  const archive = {};
  for (const r of db.prepare('SELECT task_id, at, title, reason, by FROM archive ORDER BY task_id').all()) archive[r.task_id] = { at: r.at, title: r.title, ...(r.reason ? { reason: r.reason } : {}), ...(r.by ? { by: r.by } : {}) };
  const oldArchive = (readJson(join(dir, 'archive.json')) || {}).cards || {};
  const archiveKeys = [...Object.keys(oldArchive).filter(k => archive[k]), ...Object.keys(archive).filter(k => !(k in oldArchive))];
  writeAtomic(join(dir, 'archive.json'), JSON.stringify({ version: 1, cards: Object.fromEntries(archiveKeys.map(k => [k, archive[k]])) }, null, 2) + '\n');
  counts.archive = Object.keys(archive).length;

  // ---- events.jsonl ----
  // Shadow events (Linear) stay in the store unless the export asks for them: a normal export must
  // never feed them back into the board as ordinary events.
  const lines = [];
  for (const r of db.prepare(`SELECT at, task_id, kind, refs, facts, shadow FROM events${shadow ? '' : ' WHERE shadow = 0'} ORDER BY seq`).all()) {
    if (r.kind === 'agent_registered' || r.kind === 'agent_released') continue; // registry facts live in the store only: they name no card, so events.jsonl could not hold them
    const ev = { at: r.at, card: r.task_id || (r.shadow ? 'linear' : ''), kind: r.kind, facts: r.facts };
    const refs = parse(r.refs); if (refs && Object.keys(refs).length) ev.refs = refs;
    if (r.shadow) ev.shadow = true;
    lines.push(JSON.stringify(ev));
  }
  writeAtomic(join(dir, 'events.jsonl'), lines.length ? lines.join('\n') + '\n' : '');
  counts.events = lines.length;
  return counts;
}
