// Decision cards in the store (step 3a). The database is the source for a decision card's questions, answers, rounds and summary:
// `decision_docs` keeps decisions.json (doc), the file before the last round (prev), state.json and the sends of board-answers.json,
// and the card in tasks.data is built from them. The files in the decision folder are copies written by lib/mirrors.mjs.
// A folder written by an outside tool (the decision-surface skill writes decisions.json for a new card) is INGESTED here as input:
// a new folder becomes a card once, and a changed decisions.json that is not the file we last wrote is taken as new input.
// An ingest never replaces the sends the database already holds.
import { readdirSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CARD_PREFIX, readFolderFiles, cardFromParts } from './decisions.mjs';
import { upsertTask, deleteTask } from './storewrites.mjs';
import { dbStreams } from './dbsource.mjs';
import { getEnvelope } from './envelope.mjs';
import { canonicalId } from './canonical.mjs';
import { hashText, recordedHash, recordHash } from './mirrors.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const DECISION_ID = /^decision:(\d{4}-\d{2}-\d{2})\/([^/\\]+)$/;
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const dirs = p => { try { return readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort(); } catch (e) { return []; } };
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const docRow = (db, id) => db.prepare('SELECT * FROM decision_docs WHERE task_id = ?').get(id) || null;

// Runs fn in one transaction unless the caller already has one open.
function tx(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch { /* nothing open */ } throw e; }
}

function cardCtx(db, opts = {}) {
  const env = getEnvelope(db) || {};
  return { streams: dbStreams(db), mapping: env.decisionStreams, roots: opts.roots, prior: id => { const r = db.prepare('SELECT data FROM tasks WHERE id = ?').get(id); return r ? parse(r.data) : null; } };
}
const partsOf = row => { const m = DECISION_ID.exec(row.task_id); return { date: m[1], folder: m[2], dir: row.dir, dj: parse(row.doc), sj: parse(row.state), sends: parse(row.sends, []), updatedAt: row.updated_at }; };

// Builds the card from a row and stores it as the task. -> the card, or null when nothing is open any more (the card is removed, as a folder with nothing open always was).
export function refreshCard(db, id, opts = {}) {
  const row = docRow(db, id);
  if (!row) return null;
  const ctx = cardCtx(db, opts), r = cardFromParts(partsOf(row), ctx);
  if (r.skip) { deleteTask(db, id); return null; }
  const sid = r.card.stream ? canonicalId(r.card.stream) : null;
  upsertTask(db, r.card, { source: 'decision', streamId: sid && ctx.streams.some(s => s.id === sid) ? sid : null });
  return r.card;
}

// A folder whose decisions.json did not change still has files the card reads (the plan a link block points at): rebuild the card and store it only if it differs.
function refreshIfChanged(db, id, opts) {
  const row = docRow(db, id), ctx = cardCtx(db, opts), r = cardFromParts(partsOf(row), ctx);
  const stored = db.prepare('SELECT data FROM tasks WHERE id = ?').get(id);
  if (r.skip) { if (stored) refreshCard(db, id, opts); return; }
  const sid = r.card.stream ? canonicalId(r.card.stream) : null, card = sid && sid !== r.card.stream ? { ...r.card, stream: sid } : r.card;
  if (!stored || stored.data !== JSON.stringify(card)) refreshCard(db, id, opts);
}

// One folder: -> { status: 'added' | 'changed' | 'same' | 'removed' | 'none' | 'error', id, error? }.
export function ingestFolder(db, sessionsDir, date, folder, opts = {}) {
  const id = `${CARD_PREFIX}${date}/${folder}`, row = docRow(db, id);
  const f = readFolderFiles(sessionsDir, date, folder);
  if (f.error) return { status: 'error', id, error: f.error }; // the card stays as the database has it
  if (f.skip) { if (row) { deleteTask(db, id); return { status: 'removed', id }; } return { status: 'none', id }; }
  const file = join(f.dir, 'decisions.json'), hash = hashText(f.docText);
  if (row) {
    if (recordedHash(db, file) === hash) { refreshIfChanged(db, id, opts); return { status: 'same', id }; }
    if (sameJson(f.dj, parse(row.doc))) { recordHash(db, file, hash); refreshIfChanged(db, id, opts); return { status: 'same', id }; } // the file we wrote, or the same content, formatted differently
  }
  // A new folder, or an outside change to one: the file is input. The sends the database holds are kept as they are.
  const sends = row ? parse(row.sends, []) : f.sends;
  const built = cardFromParts({ date, folder, dir: f.dir, dj: f.dj, sj: f.sj, sends, updatedAt: f.mtime }, cardCtx(db, opts));
  if (built.skip) { if (row) { deleteTask(db, id); return { status: 'removed', id }; } return { status: 'none', id }; }
  let prev = row ? row.prev : null;
  if (!row) { try { const pf = join(f.dir, 'decisions.prev.json'); if (existsSync(pf)) prev = readFileSync(pf, 'utf8'); } catch { /* no previous file to keep */ } }
  tx(db, () => {
    const ctx = cardCtx(db, opts), sid = built.card.stream ? canonicalId(built.card.stream) : null;
    upsertTask(db, built.card, { source: 'decision', streamId: sid && ctx.streams.some(s => s.id === sid) ? sid : null });
    db.prepare(`INSERT INTO decision_docs (task_id, dir, doc, prev, state, sends, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(task_id) DO UPDATE SET dir = excluded.dir, doc = excluded.doc, prev = excluded.prev, state = excluded.state, sends = excluded.sends, updated_at = excluded.updated_at`)
      .run(id, f.dir, f.docText, prev, f.stateText, JSON.stringify(sends), f.mtime);
    recordHash(db, file, hash);
  });
  return { status: row ? 'changed' : 'added', id };
}

// Every decision folder under sessionsDir. A card whose folder is gone, moved to _closed or _held, or has no decisions.json is removed (moving a
// folder there is how a card is closed); a folder that cannot be read keeps the card it has. -> { added, changed, removed, errors: [] }.
export function ingestDecisionFolders(db, sessionsDir, opts = {}) {
  const out = { added: 0, changed: 0, removed: 0, errors: [] };
  if (!sessionsDir || !existsSync(sessionsDir)) return out;
  const seen = new Set();
  for (const date of dirs(sessionsDir)) {
    if (!DATE.test(date)) continue;
    for (const folder of dirs(join(sessionsDir, date, 'decisions'))) {
      if (folder.startsWith('_')) continue;
      const id = `${CARD_PREFIX}${date}/${folder}`;
      let r;
      try { r = ingestFolder(db, sessionsDir, date, folder, opts); } catch (e) { r = { status: 'error', id, error: `${date}/${folder}: ${e.message}` }; }
      if (r.status !== 'none' && r.status !== 'removed') seen.add(id);
      if (r.status === 'error') out.errors.push(r.error); else if (r.status === 'added') out.added += 1; else if (r.status === 'changed') out.changed += 1; else if (r.status === 'removed') out.removed += 1;
    }
  }
  for (const r of db.prepare("SELECT id FROM tasks WHERE source = 'decision'").all()) {
    if (!seen.has(r.id)) { deleteTask(db, r.id); out.removed += 1; }
  }
  return out;
}

// A new decision card made by the board itself (a proposal from an agent): the database row first, the card built from it, and the folder made so the
// mirror can write decisions.json into it. The caller flushes that mirror at once (a folder with no file is dropped by the next scan).
// -> { error } or { id, dir }. `doc` is the decisions.json content.
export function createDecisionDoc(db, { sessions, date, folder, doc, now = new Date() }) {
  const id = `${CARD_PREFIX}${date}/${folder}`;
  if (!DATE.test(String(date)) || !folder || folder.includes('..') || /[/\\]/.test(folder) || folder.startsWith('_')) return { error: `${id} is not a valid decision card id` };
  if (!sessions) return { error: 'the sessions folder is not configured' };
  if (docRow(db, id) || db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(id)) return { error: `${id} already exists` };
  const dir = join(sessions, date, 'decisions', folder);
  const at = now.toISOString(), ctx = cardCtx(db), built = cardFromParts({ date, folder, dir, dj: doc, sj: null, sends: [], updatedAt: at }, ctx);
  if (built.skip) return { error: 'the decision document has nothing open' };
  tx(db, () => { // the task row comes first: decision_docs points at it
    const sid = built.card.stream ? canonicalId(built.card.stream) : null;
    upsertTask(db, built.card, { source: 'decision', streamId: sid && ctx.streams.some(s => s.id === sid) ? sid : null });
    db.prepare('INSERT INTO decision_docs (task_id, dir, doc, prev, state, sends, updated_at) VALUES (?, ?, ?, NULL, NULL, ?, ?)').run(id, dir, JSON.stringify(doc, null, 2) + '\n', '[]', at);
  });
  mkdirSync(dir, { recursive: true });
  return { id, dir };
}

// ---- answers: the database first, then board-answers.json follows through the mirror ----
// One entry per send, merged by recordId (a delivery update fills in the entry the send wrote).
export function recordSend(db, cardId, send, opts = {}) {
  const row = docRow(db, cardId);
  if (!row) return null;
  const sends = parse(row.sends, []), i = sends.findIndex(s => s.recordId === send.recordId);
  if (i >= 0) sends[i] = { ...sends[i], ...send }; else sends.push(send);
  tx(db, () => { db.prepare('UPDATE decision_docs SET sends = ? WHERE task_id = ?').run(JSON.stringify(sends), cardId); refreshCard(db, cardId, opts); });
  return sends;
}
