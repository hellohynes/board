// The one place that writes board things into the SQLite store: tasks (cards), inbox records and their attachments,
// archive entries, replies and events. The server, the binaries and the MCP tools all call these, so the SQL lives here
// and nowhere else. Every helper takes an open write connection; file writing stays in the modules that own it.
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { addEvent } from './db.mjs';
import { canonicalId } from './canonical.mjs';
import { loadAliases, makeResolver } from './effortalias.mjs';
import { normalizeReply, CHIEF_WHO } from './responding.mjs';
import { isNoteOnly } from './questions.mjs';
import { nextRecordId, safeName, MAX_ATTACHMENT } from './record.mjs';
import { registerItem } from './itemkeys.mjs';
import { STAGE, STAGE_IDS, LEGACY_COL, normalizeCol, handKind } from './placement.mjs';

// The column a card's `col` maps to (the stage id), and who owes the next move. Shared with the importer.
// A card's own `col` is the hand column an agent wrote (the old eleven ids or the five stages); the stage it is stored in until the board derives the real one is the five-stage id.
export const COL_STAGE = Object.fromEntries([...STAGE_IDS, ...Object.keys(LEGACY_COL)].map(c => [c, normalizeCol(c)]));
export const COL_OWNER = { waiting: 'you', ready: 'you', chief: 'chief', responding: 'chief', 'local-review': 'you', review: 'reviewer', needs: 'worker', building: 'agent', blocked: 'agent', progress: 'agent' };
export const ownerOf = (c, streamId) => (['chief', 'responding'].includes(c.col) && /^ada-/.test(streamId || '') ? 'ada-chief' : handKind(c) === 'waiting' ? 'you' : COL_OWNER[c.col] || null);

// Sources a file import may own. A row with any other source was written by the store path and is never overwritten
// (or pruned) from a file: in store mode the files are read-only copies of the database.
export const FILE_SOURCES = ['board.json', 'card-file', 'decision'];
export const STORE_SOURCES = ['effort', 'scribe', 'store', 'mcp'];
export const isStoreSource = source => STORE_SOURCES.includes(String(source || ''));
export const isFileSource = source => FILE_SOURCES.includes(String(source || ''));

// ---- tasks (cards) ----
// Insert or update one card as a task row, with its PRs and decisions. `archivedAt` undefined keeps what the row has;
// null clears it. The card's own JSON stays in `data`, exactly as a file import would have stored it.
export function upsertTask(db, card, { source = 'store', streamId = null, archivedAt } = {}) {
  const id = String(card.id);
  const stream = canonicalId(streamId !== undefined ? streamId : (card.stream ?? null));
  const existed = db.prepare('SELECT archived_at FROM tasks WHERE id = ?').get(id);
  const previous = archivedAt === undefined ? existed : null;
  const archived = archivedAt === undefined ? (previous ? previous.archived_at : null) : archivedAt;
  db.prepare(`INSERT INTO tasks (id, stream_id, stage_id, title, status, need, summary, kind, ref, branch, terminal, owner, pin, archived_at, updated_at, source, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET stream_id = CASE WHEN tasks.effort_id IS NOT NULL AND tasks.stream_id IS NOT NULL THEN tasks.stream_id ELSE COALESCE(excluded.stream_id, tasks.stream_id) END, stage_id = excluded.stage_id, title = excluded.title, status = excluded.status,
      need = excluded.need, summary = excluded.summary, kind = excluded.kind, ref = excluded.ref, branch = excluded.branch, terminal = excluded.terminal,
      owner = excluded.owner, pin = excluded.pin, archived_at = excluded.archived_at, updated_at = excluded.updated_at, source = excluded.source, data = excluded.data`)
    .run(id, stream, COL_STAGE[card.col] || STAGE.TODO, card.title || id, card.status || null, card.need || null,
      card.line || (card.drawer && card.drawer.summary) || null, card.auto || 'card', card.ref || null, card.branch || null, card.terminal || null,
      ownerOf(card, stream), card.pin ? 1 : 0, archived, card.updatedAt || null, source, JSON.stringify(stream && stream !== card.stream ? { ...card, stream } : card));
  if (!existed) noteCreatedWithoutEffort(db, id, stream, card, creatingPath(source, id));
  db.prepare('DELETE FROM prs WHERE task_id = ?').run(id);
  const insPr = db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)');
  for (const p of card.prs || []) insPr.run(id, p.repo || null, p.n, p.state || 'open');
  registerItem(db, id, { by: creatingPath(source, id) }); // every writer gives its row a kind and keys, so search before create can find it
  db.prepare('DELETE FROM decisions WHERE task_id = ?').run(id);
  const insDec = db.prepare('INSERT INTO decisions (task_id, question_id, title, type, data, answer, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const it of (card.decision && card.decision.items) || []) {
    const a = ((card.decision.answered && card.decision.answered.sends) || []).flatMap(s => s.answers || []).filter(x => x.id === it.id && !isNoteOnly(x)).pop();
    insDec.run(id, it.id, it.title || null, it.type || null, JSON.stringify(it), a ? JSON.stringify(a) : null, a ? (card.decision.answered.at || null) : null);
  }
  return id;
}

// The path a card was created by, for the note event below: sweep (the PR sweep's card files), scribe, ask (a decision folder), hand (a hand card,
// a card file or the New effort box) or agent (an agent through the MCP tools).
export function creatingPath(source, id = '') {
  if (source === 'scribe') return 'scribe';
  if (source === 'decision') return 'ask';
  if (source === 'mcp' || source === 'store') return 'agent';
  if (source === 'card-file' && /^pr-/.test(String(id))) return 'sweep';
  return 'hand';
}

// A card created once efforts exist should arrive on an effort: its own stream names one. When it does not, it lands in Unassigned, and one note
// event says which path made it, so a card in Unassigned is a signal that something skipped the contract.
function noteCreatedWithoutEffort(db, id, streamId, card, path) {
  if (!db.prepare('SELECT 1 FROM efforts LIMIT 1').get()) return;
  const resolve = makeResolver({ efforts: db.prepare('SELECT id, stream_id FROM efforts').all(), aliases: loadAliases(db) });
  if (resolve(streamId) || resolve(card && card.stream)) return;
  addEvent(db, { at: new Date().toISOString(), actor: 'board', kind: 'note', card: id, refs: { path }, facts: `Card created with no effort (path: ${path})` }, 'board');
}

// An item merged into this one points at it (a foreign key), so deleting the survivor would fail and stop every scan that does it. The merged items come
// back instead (merged_into cleared, a note says so): nothing is deleted that was only hidden.
export function deleteTask(db, id) {
  id = String(id);
  for (const c of db.prepare('SELECT id, title FROM tasks WHERE merged_into = ?').all(id)) {
    db.prepare('UPDATE tasks SET merged_into = NULL, merged_at = NULL, merged_by = NULL WHERE id = ?').run(c.id);
    addEvent(db, { at: new Date().toISOString(), actor: 'board', kind: 'note', card: c.id, refs: { was: id }, facts: `Shown again: the item ${id} it was merged into was removed` }, 'board');
  }
  return db.prepare('DELETE FROM tasks WHERE id = ?').run(id).changes;
}

// Later is a review card set aside for the next sitting, not an archive: the card keeps its stage and data and
// joins the review session while the time is set. Untoggling clears it.
export function setTaskLater(db, { id, later, now = new Date() }) {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ?').get(String(id || ''));
  if (!task) return { error: 'unknown card' };
  const at = later ? (now instanceof Date ? now : new Date(now)).toISOString() : null;
  db.prepare('UPDATE tasks SET later_at = ? WHERE id = ?').run(at, task.id);
  return { later: !!later, at };
}

// Hold sets any card aside until a time; it returns to its derived column on its own once the time has passed (lib/placement.mjs
// decides that at read time, so nothing here needs a timer). until = null clears it. A past or unreadable time is refused.
export function setTaskHold(db, { id, until, reason = null, now = new Date() }) {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ?').get(String(id || ''));
  if (!task) return { error: 'unknown card' };
  if (until == null) {
    db.prepare('UPDATE tasks SET hold_until = NULL, hold_reason = NULL WHERE id = ?').run(task.id);
    return { held: false, until: null, reason: null };
  }
  const t = Date.parse(until);
  if (Number.isNaN(t)) return { error: 'until must be a date and time, e.g. 2026-12-14T08:00:00Z' };
  if (t <= (now instanceof Date ? now : new Date(now)).getTime()) return { error: 'until must be in the future' };
  const at = new Date(t).toISOString();
  const why = reason ? String(reason).replace(/\s+/g, ' ').trim().slice(0, 500) || null : null;
  db.prepare('UPDATE tasks SET hold_until = ?, hold_reason = ? WHERE id = ?').run(at, why, task.id);
  return { held: true, until: at, reason: why };
}

// Pause is not archive: a paused card keeps its stage and data, it is only held out of its column and the waiting count
// until resumed. The page draws it in the Paused group; the store keeps the original stage_id untouched.
export function setTaskPaused(db, { id, paused, reason = null, now = new Date() }) {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ?').get(String(id || ''));
  if (!task) return { error: 'unknown card' };
  const at = paused ? (now instanceof Date ? now : new Date(now)).toISOString() : null;
  const why = paused && reason ? String(reason).trim().slice(0, 500) || null : null;
  db.prepare('UPDATE tasks SET paused_at = ?, paused_reason = ? WHERE id = ?').run(at, why, task.id);
  return { paused: !!paused, at, reason: why };
}

// Assign puts a card on an effort: the human placement write (POST /api/effort-assign, and the bulk form below). Agents never place cards, so no tool
// calls it. The effort may be named by an alias; the canonical id is stored. The card keeps its `stream` field and its id; the stored link
// changes, and the stream column is filled when it was empty.
export function setTaskEffort(db, { id, effortId }) {
  const task = db.prepare('SELECT id, title FROM tasks WHERE id = ?').get(String(id || ''));
  if (!task) return { error: 'this card has no stored record to assign' };
  const resolve = makeResolver({ efforts: db.prepare('SELECT id, stream_id FROM efforts').all(), aliases: loadAliases(db) });
  const wanted = resolve(effortId);
  const effort = wanted && db.prepare('SELECT id, title, stream_id FROM efforts WHERE id = ?').get(wanted);
  if (!effort) return { error: 'unknown effort' };
  db.prepare('UPDATE tasks SET effort_id = ?, stream_id = COALESCE(stream_id, ?) WHERE id = ?').run(effort.id, effort.stream_id || null, task.id);
  return { cardId: task.id, title: task.title, effortId: effort.id, effortTitle: effort.title, streamId: effort.stream_id || null };
}

// Many assignments in one transaction: every item is checked first, and one bad item writes nothing. items: [{ id, effortId }].
export function setTasksEffort(db, items) {
  if (!Array.isArray(items) || !items.length) return { error: 'items must be a non-empty list of { cardId, effortId }' };
  const done = [], errors = [];
  db.exec('BEGIN');
  try {
    for (const it of items) {
      const r = setTaskEffort(db, it);
      if (r.error) errors.push({ cardId: String(it.id || ''), error: r.error }); else done.push(r);
    }
    if (errors.length) { db.exec('ROLLBACK'); return { errors }; }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { assigned: done };
}

// ---- inbox records and attachments ----
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
export function inboxRecord(db, id) {
  const row = db.prepare('SELECT data FROM inbox WHERE id = ?').get(String(id));
  return row ? parse(row.data) : null;
}
// The whole record goes in `data`; the columns are for querying. Attachments are rows that keep the on-disk path.
export function writeInboxRecord(db, record) {
  const id = String(record.id);
  db.prepare('INSERT OR REPLACE INTO inbox (id, client_id, kind, task_id, text, status, delivered_to, at, data, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, record.clientId || null, record.kind || null, record.card ? record.card.id : null, record.text || null, record.delivery ? record.delivery.status : null, record.delivery ? (record.delivery.target || null) : null, record.at || null, JSON.stringify(record), (record.delivery && record.delivery.role) || record.role || null);
  db.prepare('DELETE FROM attachments WHERE inbox_id = ?').run(id);
  const ins = db.prepare('INSERT INTO attachments (id, task_id, event_seq, inbox_id, path, mime, bytes, width, height, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const [i, f] of (record.files || []).entries()) {
    if (!f.path) continue;
    ins.run(`${id}:${i}`, record.card ? record.card.id : null, null, id, f.path, f.type || f.mime || null, f.size ?? f.bytes ?? null, f.width ?? null, f.height ?? null, f.sha256 ?? null, record.at || null);
  }
  return record;
}
// A send from the page: the same id and attachment naming as the file writer, but the upload bytes stay where the server
// saved them (inbox/.uploads) and only their rows and paths go into the store. The record JSON is the whole `data` column.
export function createInboxRecord(db, { inboxDir, rec, uploads = [], now = new Date() }) {
  const id = nextRecordId(inboxDir, rec, now, x => !!db.prepare('SELECT 1 FROM inbox WHERE id = ?').get(x));
  const names = new Set(), files = [];
  for (const u of uploads) {
    if (u.size > MAX_ATTACHMENT) throw new Error(`${u.name} is over ${MAX_ATTACHMENT / 1048576} MB`);
    const base = safeName(u.name);
    let name = base, i = 2; while (names.has(name)) { const ext = base.slice(base.lastIndexOf('.')); name = `${base.slice(0, base.length - ext.length)}-${i}${ext}`; i += 1; }
    names.add(name);
    files.push({ name, path: u.path, size: u.size, type: u.type || 'application/octet-stream', url: `/inbox/.uploads/${encodeURIComponent(basename(u.path))}` });
  }
  const record = { id, at: now.toISOString(), ...rec, files };
  writeInboxRecord(db, record);
  return { record, file: null };
}

export function updateInboxDelivery(db, id, delivery) {
  const rec = inboxRecord(db, id);
  if (!rec) return null;
  rec.delivery = delivery;
  // delivered_to is the address that actually got it (null while held); role is the role the send was for.
  db.prepare('UPDATE inbox SET status = ?, delivered_to = ?, data = ?, role = COALESCE(?, role) WHERE id = ?').run(delivery.status || null, delivery.target || null, JSON.stringify(rec), delivery.role || null, String(id));
  return rec;
}

// A send is `pending` while its hc call is in flight. A restart cuts the call off and leaves the row pending forever, and only `held` rows are retried.
// Rows still pending after olderThanMs (and not in `skip`, the ids the server is sending right now) become held, so releaseHeld sends them again.
// -> the ids it changed. A row with no role is left alone (nothing to resolve a holder from).
export const PENDING_STALE_MS = 30000;
export function holdStalePending(db, { now = new Date(), olderThanMs = PENDING_STALE_MS, skip = new Set() } = {}) {
  const cutoff = new Date(now.getTime() - olderThanMs).toISOString();
  const rows = db.prepare("SELECT id FROM inbox WHERE status = 'pending' AND kind IS NOT 'message' AND role IS NOT NULL AND at <= ? ORDER BY at, id").all(cutoff);
  const held = [];
  for (const { id } of rows) {
    if (skip.has(id)) continue;
    const rec = inboxRecord(db, id), d = (rec && rec.delivery) || {};
    if (!rec || d.status !== 'pending') continue;
    updateInboxDelivery(db, id, { ...d, status: 'held', at: now.toISOString(), error: 'The send was cut off before it finished; it is tried again.' });
    held.push(id);
  }
  return held;
}

// ---- archive ----
// Same rules as archive.json: an already archived card keeps its first `at`; restore removes the entry.
export function setArchivedInStore(db, { id, title = '', archived, reason = null, by = 'user', now = new Date() }) {
  id = String(id || '').trim();
  if (!id) return { error: 'card id missing' };
  if (id.length > 200) return { error: 'card id is too long' };
  if (archived) {
    const at = now.toISOString();
    db.prepare('INSERT INTO archive (task_id, at, title, reason, by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(task_id) DO NOTHING').run(id, at, String(title).slice(0, 200), reason, by);
    const row = db.prepare('SELECT at FROM archive WHERE task_id = ?').get(id);
    db.prepare('UPDATE tasks SET archived_at = ? WHERE id = ?').run(row ? row.at : at, id);
    return { archived: true, at: row ? row.at : at };
  }
  db.prepare('DELETE FROM archive WHERE task_id = ?').run(id);
  db.prepare('UPDATE tasks SET archived_at = NULL WHERE id = ?').run(id);
  return { archived: false, at: null };
}

// ---- replies ----
// The store equivalent of reply.mjs: same text validation and error messages, then one row in `replies`.
// A hand card's comment is a reply row too (the drawer thread merges them), so the board.json comments file is untouched.
export function appendReplyToStore(db, { id, text, who = CHIEF_WHO, now = new Date(), sessions = null, source = 'reply.mjs' }) {
  const v = normalizeReply(id, text);
  if (v.error) return v;
  const task = db.prepare('SELECT source FROM tasks WHERE id = ?').get(v.id);
  let kind = null;
  if (task) kind = task.source === 'board.json' ? 'hand card' : 'card';
  else if (/^agent:t[0-9a-z]+$/i.test(v.id)) kind = 'agent card';
  else if (/^chat:[a-z0-9][\w-]{0,63}$/i.test(v.id)) kind = 'chat';
  else {
    const m = /^decision:(\d{4}-\d{2}-\d{2})\/([^/\\]+)$/.exec(v.id);
    if (m && sessions && existsSync(join(sessions, m[1], 'decisions', m[2]))) kind = 'decision card';
    else if (db.prepare('SELECT 1 FROM inbox WHERE task_id = ? LIMIT 1').get(v.id)) kind = 'card from the inbox';
    else if (/^effort:/.test(v.id) && db.prepare('SELECT 1 FROM efforts WHERE id = ?').get(v.id.slice(7))) kind = 'effort'; // an effort's drawer thread
  }
  if (!kind) return { error: `no card "${v.id}": use the id shown in the drawer or in the inbox record` };
  const reply = { who, at: now.toISOString(), text: v.text };
  db.prepare('INSERT INTO replies (task_id, who, at, text, source) VALUES (?, ?, ?, ?, ?)').run(v.id, reply.who, reply.at, reply.text, source);
  return { where: 'store', reply, kind };
}

// ---- events ----
// The FTS index is kept in sync by the events triggers, so this is the whole write.
export function appendEventToStore(db, event, source = 'event.mjs') {
  return addEvent(db, { ...event, stream: canonicalId((event.refs && event.refs.stream) || event.stream || null) }, source);
}
