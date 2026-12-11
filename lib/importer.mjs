// Import the board's files into the SQLite store: board.json, cards/, events.jsonl, inbox/, replies.json, archive.json,
// the stream markdown and the decision folders. This is the explicit one-time tool (`node bin/db.mjs import`): the running board never
// imports a file as a source, because the database is the source and those files are read-only copies of it (lib/mirrors.mjs).
// Two inputs stay live: the stream markdown (`importStreams`) and decision folders an outside tool writes (lib/decisiondocs.mjs).
// Idempotent: running it again updates rows instead of duplicating them, and events are deduplicated on (at, task, facts). Files are never modified.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseBoard } from './validate.mjs';
import { readEvents } from './events.mjs';
import { loadStreamFiles, mergeStreams } from './streams.mjs';
import { ingestDecisionFolders } from './decisiondocs.mjs';
import { seedEnvelope } from './envelope.mjs';
import { addEvent } from './db.mjs';
import { canonicalId } from './canonical.mjs';
import { upsertTask, deleteTask, isStoreSource } from './storewrites.mjs';

const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

// The stream markdown into the streams table: the files give the current state, the lead and group stay as the store has them.
// `boardStreams` are the streams that carry a lead: board.json's on an explicit import, the stored ones otherwise.
// area/tier/serves/window are kept: a file that does not say them never clears a value set in the store. -> the merged streams.
export function importStreams(db, { streamsDir, boardStreams = null } = {}) {
  const base = boardStreams || db.prepare('SELECT data FROM streams').all().map(r => { try { return JSON.parse(r.data); } catch { return null; } }).filter(x => x && x.id);
  const files = streamsDir && existsSync(streamsDir) ? loadStreamFiles(streamsDir).streams : [];
  const streams = files.length ? mergeStreams(base, files) : base;
  const upStream = db.prepare(`INSERT INTO streams (id, name, status, grp, description, next, lead_terminal, updated_at, source, data, area, tier, serves, window) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status, grp = excluded.grp, description = excluded.description,
      next = excluded.next, lead_terminal = excluded.lead_terminal, updated_at = excluded.updated_at, data = excluded.data,
      area = COALESCE(excluded.area, streams.area), tier = COALESCE(excluded.tier, streams.tier), serves = COALESCE(excluded.serves, streams.serves), window = COALESCE(excluded.window, streams.window)`);
  for (const s of streams) upStream.run(s.id, s.name || s.id, s.status || null, s.group || null, s.description || null, s.next || null, (s.lead && s.lead.terminal) || null, s.updatedAt || null, s.slug ? 'stream-file' : 'board.json', JSON.stringify(s), s.area || null, s.tier || null, s.serves || null, s.window || null);
  return streams;
}

// `docs: false` leaves inbox/, replies.json and archive.json alone: in store mode those are written to the store, so a stale
// file must not overwrite them. `prune: true` removes file-sourced tasks whose file is gone (a deleted card).
export function importBoard(db, { dir, streamsDir, sessionsDir, prune = false, docs = true, roots } = {}) {
  const counts = { streams: 0, tasks: 0, prs: 0, decisions: 0, events: 0, inbox: 0, replies: 0, archive: 0, attachments: 0 };
  const board = (() => { const j = readJson(join(dir, 'board.json')); if (!j) return { streams: [], cards: [] }; const p = parseBoard(JSON.stringify(j)); return p.board || { streams: [], cards: j.cards || [] }; })();

  // ---- streams: board.json keeps the lead, the markdown files the current state ----
  const streams = importStreams(db, { streamsDir, boardStreams: board.streams });
  counts.streams = streams.length;
  // The envelope (version, asOf, decisionStreams, linearProjects ...) is a database setting from here on: this explicit import takes it from the file.
  const envFile = readJson(join(dir, 'board.json')); if (envFile) seedEnvelope(db, envFile, { force: true });

  // ---- tasks: board.json cards, decision cards, then cards/ files (a file wins over a hand card of the same id, keeping its comments) ----
  const source = new Map(board.cards.map(c => [c.id, 'board.json']));
  const byId = new Map(board.cards.map(c => [c.id, c]));
  const cardsDir = join(dir, 'cards');
  if (existsSync(cardsDir)) for (const f of readdirSync(cardsDir).filter(n => n.endsWith(".json")).sort()) {
    const c = readJson(join(cardsDir, f)); if (!c || !c.id) continue;
    const hand = byId.get(c.id), extra = hand ? (hand.comments || []).filter(m => !(c.comments || []).some(x => x.who === m.who && x.at === m.at && x.text === m.text)) : [];
    byId.set(c.id, extra.length ? { ...c, comments: [...(c.comments || []), ...extra] } : c); source.set(c.id, 'card-file');
  }
  // Decision folders are ingested as input: a new folder becomes a card, an outside change is taken, answers already stored are kept.
  if (sessionsDir && existsSync(sessionsDir)) { const d = ingestDecisionFolders(db, sessionsDir, { roots }); counts.decisionFolders = d.added + d.changed; }
  const archive = docs ? (readJson(join(dir, 'archive.json')) || { cards: {} }) : { cards: {} };
  for (const c of byId.values()) {
    const existing = db.prepare('SELECT source FROM tasks WHERE id = ?').get(c.id);
    if (existing && isStoreSource(existing.source)) continue; // written by the store path: a stale file never wins
    const sid = c.stream ? canonicalId(c.stream) : null;
    const stream = sid && streams.some(s => s.id === sid) ? sid : null;
    const archived = docs ? archive.cards && archive.cards[c.id] : null;
    upsertTask(db, c, { source: source.get(c.id) || 'board.json', streamId: stream, archivedAt: docs ? (archived ? archived.at : null) : undefined });
    counts.tasks += 1; counts.prs += (c.prs || []).length; counts.decisions += ((c.decision && c.decision.items) || []).length;
  }
  if (docs) for (const [id, a] of Object.entries(archive.cards || {})) { db.prepare('INSERT OR REPLACE INTO archive (task_id, at, title, reason, by) VALUES (?, ?, ?, ?, ?)').run(id, a.at || null, a.title || null, a.reason || null, a.by || null); counts.archive += 1; }
  // A file is gone: its row goes too. Only file-sourced rows are pruned; a store-written card has no file to lose.
  if (prune) {
    const keep = new Set([...byId.keys()]);
    for (const r of db.prepare("SELECT id FROM tasks WHERE source IN ('board.json', 'card-file')").all()) if (!keep.has(r.id)) deleteTask(db, r.id);
  }

  // ---- the event ledger ----
  const ev = readEvents(join(dir, 'events.jsonl'));
  for (const e of ev.events) {
    // the event's own stream ref wins; otherwise the card it names knows its stream
    const card = e.card ? byId.get(e.card) : null;
    addEvent(db, { ...e, shadow: e.shadow === true, stream: canonicalId((e.refs && e.refs.stream) || (card && card.stream) || null) }, 'events.jsonl');
    counts.events += 1;
  }
  // rows imported before the stream was resolved (or events added elsewhere) get their stream on the next import
  db.exec("UPDATE events SET stream_id = COALESCE(json_extract(refs, '$.stream'), (SELECT stream_id FROM tasks WHERE tasks.id = events.task_id)) WHERE stream_id IS NULL");

  // ---- inbox records and their attachments ----
  if (!docs) return counts;
  const inboxDir = join(dir, 'inbox');
  const insInbox = db.prepare('INSERT OR REPLACE INTO inbox (id, client_id, kind, task_id, text, status, delivered_to, at, data, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insAtt = db.prepare('INSERT OR REPLACE INTO attachments (id, task_id, event_seq, inbox_id, path, mime, bytes, width, height, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  if (existsSync(inboxDir)) for (const f of readdirSync(inboxDir).filter(n => n.endsWith('.json'))) {
    const r = readJson(join(inboxDir, f)); if (!r) continue;
    const id = r.id || f.replace(/\.json$/, '');
    insInbox.run(id, r.clientId || null, r.kind || null, r.cardId || null, r.text || null, r.status || null, r.deliveredTo || null, r.at || null, JSON.stringify(r), (r.delivery && r.delivery.role) || r.role || null);
    counts.inbox += 1;
    for (const [i, file] of (r.files || []).entries()) {
      const path = typeof file === 'string' ? file : file.path; if (!path) continue;
      insAtt.run(`${id}:${i}`, r.cardId || null, null, id, path, (file && file.mime) || null, (file && file.bytes) || null, (file && file.width) || null, (file && file.height) || null, (file && file.sha256) || null, r.at || null);
      counts.attachments += 1;
    }
  }

  // ---- replies and the archive ----
  const repliesDoc = readJson(join(dir, 'replies.json')) || {}, replies = repliesDoc.replies || repliesDoc;
  for (const [task, list] of Object.entries(replies)) for (const m of Array.isArray(list) ? list : []) {
    const dup = db.prepare('SELECT 1 FROM replies WHERE task_id = ? AND at = ? AND text = ?').get(task, m.at || null, m.text || '');
    if (dup) continue;
    db.prepare('INSERT INTO replies (task_id, who, at, text, source) VALUES (?, ?, ?, ?, ?)').run(task, m.who || null, m.at || null, m.text || '', 'replies.json');
    counts.replies += 1;
  }
  return counts;
}
