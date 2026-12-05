// Import the board's files into the SQLite store: board.json, cards/, events.jsonl, inbox/, replies.json, archive.json,
// the stream markdown and the decision folders. Idempotent: running it again updates rows instead of duplicating them,
// and events are deduplicated on (at, task, facts). Files are never modified.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseBoard } from './validate.mjs';
import { readEvents } from './events.mjs';
import { loadStreamFiles, mergeStreams } from './streams.mjs';
import { scanDecisions } from './decisions.mjs';
import { addEvent } from './db.mjs';

const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const COL_STAGE = { responding: 'responding', building: 'building', waiting: 'waiting', blocked: 'blocked', chief: 'chief', review: 'review', needs: 'needs', ready: 'ready', idle: 'idle', done: 'done' };
// Who owes the next move, from the column (the actor axis, so "with an agent" spans several columns). A card on an ada-* stream goes to the Ada chief.
const COL_OWNER = { waiting: 'you', ready: 'you', chief: 'chief', responding: 'chief', review: 'reviewer', needs: 'worker', building: 'agent', blocked: 'agent' };
const ownerOf = (c, streamId) => (['chief', 'responding'].includes(COL_STAGE[c.col]) && /^ada-/.test(streamId || '') ? 'ada-chief' : COL_OWNER[c.col] || null);

export function importBoard(db, { dir, streamsDir, sessionsDir } = {}) {
  const counts = { streams: 0, tasks: 0, prs: 0, decisions: 0, events: 0, inbox: 0, replies: 0, archive: 0, attachments: 0 };
  const board = (() => { const j = readJson(join(dir, 'board.json')); if (!j) return { streams: [], cards: [] }; const p = parseBoard(JSON.stringify(j)); return p.board || { streams: [], cards: j.cards || [] }; })();

  // ---- streams: board.json keeps the lead, the markdown files the current state ----
  const files = streamsDir && existsSync(streamsDir) ? loadStreamFiles(streamsDir).streams : [];
  const streams = files.length ? mergeStreams(board.streams, files) : board.streams;
  const upStream = db.prepare(`INSERT INTO streams (id, name, status, grp, description, next, lead_terminal, updated_at, source, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status, grp = excluded.grp, description = excluded.description,
      next = excluded.next, lead_terminal = excluded.lead_terminal, updated_at = excluded.updated_at, data = excluded.data`);
  for (const s of streams) { upStream.run(s.id, s.name || s.id, s.status || null, s.group || null, s.description || null, s.next || null, (s.lead && s.lead.terminal) || null, s.updatedAt || null, s.slug ? 'stream-file' : 'board.json', JSON.stringify(s)); counts.streams += 1; }

  // ---- tasks: board.json cards, decision cards, then cards/ files (a file wins over a hand card of the same id, keeping its comments) ----
  const source = new Map(board.cards.map(c => [c.id, 'board.json']));
  const byId = new Map(board.cards.map(c => [c.id, c]));
  if (sessionsDir && existsSync(sessionsDir)) for (const c of scanDecisions(sessionsDir, { streams, mapping: board.decisionStreams }).cards) { byId.set(c.id, c); source.set(c.id, 'decision'); }
  const cardsDir = join(dir, 'cards');
  if (existsSync(cardsDir)) for (const f of readdirSync(cardsDir).filter(n => n.endsWith(".json")).sort()) {
    const c = readJson(join(cardsDir, f)); if (!c || !c.id) continue;
    const hand = byId.get(c.id), extra = hand ? (hand.comments || []).filter(m => !(c.comments || []).some(x => x.who === m.who && x.at === m.at && x.text === m.text)) : [];
    byId.set(c.id, extra.length ? { ...c, comments: [...(c.comments || []), ...extra] } : c); source.set(c.id, 'card-file');
  }
  const archive = readJson(join(dir, 'archive.json')) || { cards: {} };
  const upTask = db.prepare(`INSERT INTO tasks (id, stream_id, stage_id, title, status, need, summary, kind, ref, branch, terminal, owner, pin, archived_at, updated_at, source, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET stream_id = excluded.stream_id, stage_id = excluded.stage_id, title = excluded.title, status = excluded.status,
      need = excluded.need, summary = excluded.summary, kind = excluded.kind, ref = excluded.ref, branch = excluded.branch, terminal = excluded.terminal,
      owner = excluded.owner, pin = excluded.pin, archived_at = excluded.archived_at, updated_at = excluded.updated_at, source = excluded.source, data = excluded.data`);
  const delPrs = db.prepare('DELETE FROM prs WHERE task_id = ?'), insPr = db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)');
  const delDec = db.prepare('DELETE FROM decisions WHERE task_id = ?'), insDec = db.prepare('INSERT INTO decisions (task_id, question_id, title, type, data, answer, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const c of byId.values()) {
    const stream = c.stream && streams.some(s => s.id === c.stream) ? c.stream : null;
    const archived = archive.cards && archive.cards[c.id];
    upTask.run(c.id, stream, COL_STAGE[c.col] || 'idle', c.title || c.id, c.status || null, c.need || null,
      c.line || (c.drawer && c.drawer.summary) || null, c.auto || 'card', c.ref || null, c.branch || null, c.terminal || null,
      ownerOf(c, stream), c.pin ? 1 : 0, archived ? archived.at : null, c.updatedAt || null, source.get(c.id) || 'board.json', JSON.stringify(c));
    counts.tasks += 1;
    delPrs.run(c.id); for (const p of c.prs || []) { insPr.run(c.id, p.repo || null, p.n, p.state || 'open'); counts.prs += 1; }
    delDec.run(c.id);
    for (const it of (c.decision && c.decision.items) || []) {
      const a = ((c.decision.answered && c.decision.answered.sends) || []).flatMap(s => s.answers || []).filter(x => x.id === it.id).pop();
      insDec.run(c.id, it.id, it.title || null, it.type || null, JSON.stringify(it), a ? JSON.stringify(a) : null, a ? (c.decision.answered.at || null) : null);
      counts.decisions += 1;
    }
  }
  for (const [id, a] of Object.entries(archive.cards || {})) { db.prepare('INSERT OR REPLACE INTO archive (task_id, at, title) VALUES (?, ?, ?)').run(id, a.at || null, a.title || null); counts.archive += 1; }

  // ---- the event ledger ----
  const ev = readEvents(join(dir, 'events.jsonl'));
  for (const e of ev.events) {
    // the event's own stream ref wins; otherwise the card it names knows its stream
    const card = e.card ? byId.get(e.card) : null;
    addEvent(db, { ...e, stream: (e.refs && e.refs.stream) || (card && card.stream) || null }, 'events.jsonl');
    counts.events += 1;
  }
  // rows imported before the stream was resolved (or events added elsewhere) get their stream on the next import
  db.exec("UPDATE events SET stream_id = COALESCE(json_extract(refs, '$.stream'), (SELECT stream_id FROM tasks WHERE tasks.id = events.task_id)) WHERE stream_id IS NULL");

  // ---- inbox records and their attachments ----
  const inboxDir = join(dir, 'inbox');
  const insInbox = db.prepare('INSERT OR REPLACE INTO inbox (id, client_id, kind, task_id, text, status, delivered_to, at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insAtt = db.prepare('INSERT OR REPLACE INTO attachments (id, task_id, event_seq, inbox_id, path, mime, bytes, width, height, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  if (existsSync(inboxDir)) for (const f of readdirSync(inboxDir).filter(n => n.endsWith('.json'))) {
    const r = readJson(join(inboxDir, f)); if (!r) continue;
    const id = r.id || f.replace(/\.json$/, '');
    insInbox.run(id, r.clientId || null, r.kind || null, r.cardId || null, r.text || null, r.status || null, r.deliveredTo || null, r.at || null, JSON.stringify(r));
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
