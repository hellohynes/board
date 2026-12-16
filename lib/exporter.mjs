// Renders the SQLite store as the board's files: board.json, cards/, inbox/, replies.json, archive.json, events.jsonl and each decision
// folder's decisions.json, decisions.prev.json, board-answers.json and state.json. The files are read-only copies of the database.
// lib/mirrors.mjs keeps them current after every write; `exportBoard` below writes them all once (node bin/db.mjs export).
// Additive: a file the store does not know is never deleted.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileNameFor, isCardFileId } from './cardfiles.mjs';
import { OWN_SOURCES } from './dbsource.mjs';
import { getEnvelope } from './envelope.mjs';

const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

// board.json keeps its contract: a stream there carries only the fields board.schema.json lists (stream-file fields such as status and
// description live in the database), and a stream that has no group yet is a Dialpad one.
const STREAM_FIELDS = Object.keys(parse(readFileSync(new URL('../board.schema.json', import.meta.url), 'utf8'), {}).$defs?.stream?.properties || {});
const boardStream = s => { const o = { group: 'Dialpad' }; for (const k of STREAM_FIELDS) if (s[k] !== undefined) o[k] = s[k]; return o; };
export const writeAtomic = (file, text) => { const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8); writeFileSync(tmp, text); renameSync(tmp, file); };
const DECISION = /^decision:(\d{4}-\d{2}-\d{2})\/([^/\\]+)$/;

// Every kind of mirror there is for this store: the fixed ones, then one per decision card.
export function allKinds(db) {
  return ['board', 'cards', 'inbox', 'replies', 'archive', 'events', ...db.prepare('SELECT task_id FROM decision_docs ORDER BY task_id').all().map(r => 'decision:' + r.task_id)];
}

// -> { files: [{ path, text }], counts }. Nothing is written here.
export function renderKind(db, kind, { dir, now = new Date(), shadow = false } = {}) {
  const files = [], counts = {};
  if (kind === 'board') {
    // The envelope (version, asOf, decisionStreams ...) is a database setting; a store that has none yet falls back to the file once.
    const boardFile = join(dir, 'board.json'), env = getEnvelope(db), old = env || readJson(boardFile) || { version: 1 };
    const { streamIds, streams: oldStreams, cards: oldCards, ...rest } = old;
    const oldIds = new Set(env ? (streamIds || []) : (oldStreams || []).map(s => s.id));
    const streamRows = db.prepare('SELECT id, source, data FROM streams ORDER BY id').all();
    // Stream markdown stays the source for stream fields; board.json keeps the streams it already listed (and all of them when it has none yet).
    const keepAllStreams = !env && !existsSync(boardFile);
    const picked = streamRows.filter(r => r.source !== 'stream-file' || oldIds.has(r.id) || keepAllStreams).map(r => parse(r.data, { id: r.id, name: r.id }));
    const pickedById = new Map(picked.map(s => [s.id, s]));
    const order = env ? (streamIds || []) : (oldStreams || []).map(s => s.id);
    const streams = [...order.map(id => pickedById.get(id)).filter(Boolean), ...picked.filter(s => !oldIds.has(s.id))].map(boardStream);
    const hand = db.prepare("SELECT data FROM tasks WHERE source = 'board.json' ORDER BY rowid").all().map(r => parse(r.data));
    const board = { ...rest, version: rest.version || 1, streams, cards: hand }; // asOf is the envelope's own: a clock here would rewrite the file on every pass
    files.push({ path: boardFile, text: JSON.stringify(board, null, 2) + '\n' });
    counts.streams = streams.length; counts.cards = hand.length;
  } else if (kind === 'cards') {
    // Every task that lives in cards/ conceptually (card file, effort, scribe, store, MCP). decision:<date>/<folder> and agent:t1 are derived, never files.
    const marks = OWN_SOURCES.map(() => '?').join(', ');
    for (const r of db.prepare(`SELECT id, data FROM tasks WHERE source IN (${marks}) ORDER BY rowid`).all(...OWN_SOURCES)) {
      if (!isCardFileId(r.id)) continue;
      files.push({ path: join(dir, 'cards', fileNameFor(r.id)), text: JSON.stringify(parse(r.data, { id: r.id }), null, 2) + '\n' });
    }
  } else if (kind === 'inbox') {
    // The attachment bytes are already on disk; the record keeps their paths.
    for (const r of db.prepare('SELECT id, data FROM inbox ORDER BY at, id').all()) files.push({ path: join(dir, 'inbox', r.id + '.json'), text: JSON.stringify(parse(r.data, { id: r.id }), null, 1) + '\n' });
  } else if (kind === 'replies') {
    const replies = {};
    for (const r of db.prepare('SELECT task_id, who, at, text FROM replies ORDER BY id').all()) (replies[r.task_id] = replies[r.task_id] || []).push({ who: r.who, at: r.at, text: r.text });
    files.push({ path: join(dir, 'replies.json'), text: JSON.stringify({ version: 1, replies }, null, 2) + '\n' });
    counts.replies = Object.values(replies).reduce((n, x) => n + x.length, 0);
  } else if (kind === 'archive') {
    const archive = {};
    for (const r of db.prepare('SELECT task_id, at, title, reason, by FROM archive ORDER BY at, task_id').all()) archive[r.task_id] = { at: r.at, title: r.title, ...(r.reason ? { reason: r.reason } : {}), ...(r.by ? { by: r.by } : {}) };
    files.push({ path: join(dir, 'archive.json'), text: JSON.stringify({ version: 1, cards: archive }, null, 2) + '\n' });
    counts.archive = Object.keys(archive).length;
  } else if (kind === 'events') {
    // Shadow events (Linear) stay in the store unless the export asks for them: a normal export must never feed them back into the board as ordinary events.
    const lines = [];
    for (const r of db.prepare(`SELECT at, task_id, kind, refs, facts, shadow FROM events${shadow ? '' : ' WHERE shadow = 0'} ORDER BY seq`).all()) {
      if (r.kind === 'agent_registered' || r.kind === 'agent_released' || r.kind === 'op') continue; // operation events (lib/ops.mjs) are not a card fact either: they stay in the store; // registry facts live in the store only: they name no card, so events.jsonl could not hold them
      const ev = { at: r.at, card: r.task_id || (r.shadow ? 'linear' : ''), kind: r.kind, facts: r.facts };
      const refs = parse(r.refs);
      if (!r.task_id && refs && refs.scope === 'effort') continue; // an effort-level fact (a message, a finish, a review request) names no card either: it stays in the store
      if (refs && Object.keys(refs).length) ev.refs = refs;
      if (r.shadow) ev.shadow = true;
      lines.push(JSON.stringify(ev));
    }
    files.push({ path: join(dir, 'events.jsonl'), text: lines.length ? lines.join('\n') + '\n' : '' });
    counts.events = lines.length;
  } else if (kind.startsWith('decision:')) {
    const id = kind.slice('decision:'.length), row = db.prepare('SELECT d.*, t.title FROM decision_docs d JOIN tasks t ON t.id = d.task_id WHERE d.task_id = ?').get(id), m = DECISION.exec(id);
    if (row && m) {
      files.push({ path: join(row.dir, 'decisions.json'), text: row.doc });
      if (row.prev != null) files.push({ path: join(row.dir, 'decisions.prev.json'), text: row.prev });
      if (row.state != null) files.push({ path: join(row.dir, 'state.json'), text: row.state });
      const sends = parse(row.sends, []);
      if (sends.length) files.push({ path: join(row.dir, 'board-answers.json'), text: JSON.stringify({ version: 1, card: `${m[1]}/${m[2]}`, title: row.title, sends }, null, 1) + '\n' });
    }
  }
  return { files, counts };
}

// Writes every mirror once, unconditionally (node bin/db.mjs export). The running board keeps them current through lib/mirrors.mjs instead.
export function exportBoard(db, { dir, now = new Date(), shadow = false } = {}) {
  const counts = { streams: 0, cards: 0, inbox: 0, replies: 0, archive: 0, events: 0 };
  mkdirSync(join(dir, 'cards'), { recursive: true }); mkdirSync(join(dir, 'inbox'), { recursive: true });
  for (const kind of allKinds(db)) {
    const r = renderKind(db, kind, { dir, now, shadow });
    for (const f of r.files) { if (kind.startsWith('decision:') && !existsSync(join(f.path, '..'))) continue; writeAtomic(f.path, f.text); }
    if (kind === 'inbox') counts.inbox = r.files.length;
    Object.assign(counts, Object.fromEntries(Object.entries(r.counts).filter(([k]) => k in counts)));
  }
  return counts;
}
