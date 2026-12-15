// Documents: the briefs, reports, notes, handoffs and plans agents write, stored in the board database instead of Markdown files in session folders.
// One module behind the CLI (bin/doc.mjs), the MCP tools (doc_put, doc_get, doc_list, doc_search) and the page (GET /api/documents).
// A document is never overwritten: a changed title or body is a new row that `supersedes` the old one (a trigger refuses an in-place rewrite).
// "Current" means no later row supersedes it; lists and search show only current versions, getDocument shows any version and names the one that replaced it.
import { secretIn } from './guard.mjs';
import { DOC_KINDS } from './documentschema.mjs';

export { DOC_KINDS };
export const MAX_BODY = 1000000;
const MAX_TITLE = 200;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const clean = v => { const t = String(v ?? '').trim(); return t ? t : null; };
const oneLine = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
export const today = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

// A row, in the shape every caller reads. `supersededBy` is the id of the newer version, or null when this is the current one.
const shape = (db, r) => r && ({
  id: Number(r.id), kind: r.kind, title: r.title, body: r.body, day: r.day, stream: r.stream, card: r.card_id, author: r.author,
  createdAt: r.created_at, updatedAt: r.updated_at, supersedes: r.supersedes === null ? null : Number(r.supersedes), supersededBy: nextOf(db, r.id),
});
const nextOf = (db, id) => { const n = db.prepare('SELECT id FROM documents WHERE supersedes = ? ORDER BY id LIMIT 1').get(id); return n ? Number(n.id) : null; };

function checkText(title, body) {
  if (!title) return 'a document needs a title';
  if (title.length > MAX_TITLE) return `the title is over ${MAX_TITLE} characters: use a short title and put the rest in the body`;
  if (!body) return 'a document needs a body (markdown)';
  if (body.length > MAX_BODY) return `the body is over ${MAX_BODY} characters: split it into two documents`;
  const secret = secretIn(body) || secretIn(title);
  return secret ? `the document contains ${secret}: take it out and write it again` : null;
}

// -> { ok, id } or { ok: false, error }. card is a long card id (the CLI and the MCP dispatcher resolve a short code first).
export function putDocument(db, { kind = 'note', title, body, day = null, stream = null, card = null, author = null, now = new Date() } = {}) {
  if (!DOC_KINDS.includes(kind)) return { ok: false, error: `kind must be one of ${DOC_KINDS.join(', ')}` };
  const t = oneLine(title, MAX_TITLE + 1), text = String(body ?? '').trim();
  const bad = checkText(t, text); if (bad) return { ok: false, error: bad };
  const d = clean(day) || today(now); if (!DAY.test(d)) return { ok: false, error: 'day must look like 2026-12-15' };
  const at = now.toISOString();
  const r = db.prepare('INSERT INTO documents (kind, title, body, day, stream, card_id, author, created_at, updated_at, supersedes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)')
    .run(kind, t, text, d, clean(stream), clean(card), clean(author), at, at);
  return { ok: true, id: Number(r.lastInsertRowid) };
}

// One document by id, any version. -> the document or null.
export const getDocument = (db, id) => shape(db, db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(id)));

const CURRENT = 'NOT EXISTS (SELECT 1 FROM documents n WHERE n.supersedes = d.id)';
const LIST_COLS = 'd.id, d.kind, d.title, d.day, d.stream, d.card_id, d.author, d.created_at, d.updated_at, d.supersedes, length(d.body) AS size';
const listRow = r => ({ id: Number(r.id), kind: r.kind, title: r.title, day: r.day, stream: r.stream, card: r.card_id, author: r.author, createdAt: r.created_at, updatedAt: r.updated_at, supersedes: r.supersedes === null ? null : Number(r.supersedes), size: Number(r.size) });
const clampLimit = (n, dflt = 50) => Math.min(Math.max(Number(n) || dflt, 1), 500);

// Current versions, newest first, without bodies. Filters: kind, day, stream, card. -> rows
export function listDocuments(db, { kind = null, day = null, stream = null, card = null, limit = 50 } = {}) {
  const f = [['kind', kind], ['day', day], ['stream', stream], ['card_id', card]].map(([c, v]) => [c, clean(v)]);
  return db.prepare(`SELECT ${LIST_COLS} FROM documents d WHERE ${f.map(([c]) => `(? IS NULL OR d.${c} = ?)`).join(' AND ')} AND ${CURRENT} ORDER BY d.day DESC, d.id DESC LIMIT ?`)
    .all(...f.flatMap(([, v]) => [v, v]), clampLimit(limit)).map(listRow);
}

// Keyword search over title and body of the current versions (SQLite FTS5: sidebar, "exact phrase", pr AND review). A query FTS5 cannot parse
// (a hyphen, a card code) is tried again as plain words, each quoted. -> rows with a snippet ([match])
export function searchDocuments(db, q, { kind = null, day = null, stream = null, card = null, limit = 20 } = {}) {
  const query = String(q ?? '').trim(); if (!query) return [];
  const f = [['kind', kind], ['day', day], ['stream', stream], ['card_id', card]].map(([c, v]) => [c, clean(v)]);
  const run = match => db.prepare(`SELECT ${LIST_COLS}, snippet(documents_fts, -1, '[', ']', '…', 16) AS snippet FROM documents_fts JOIN documents d ON d.id = documents_fts.rowid
    WHERE documents_fts MATCH ? AND ${f.map(([c]) => `(? IS NULL OR d.${c} = ?)`).join(' AND ')} AND ${CURRENT} ORDER BY rank LIMIT ?`)
    .all(match, ...f.flatMap(([, v]) => [v, v]), clampLimit(limit, 20)).map(r => ({ ...listRow(r), snippet: r.snippet }));
  try { return run(query); } catch (e) {
    if (!/fts5|syntax|no such column|unterminated/i.test(String(e && e.message))) throw e;
    return run(query.split(/\s+/).map(w => `"${w.replace(/"/g, '""')}"`).join(' '));
  }
}

// A changed title or body writes a new row that supersedes the current version; nothing is overwritten. An id that was already superseded
// updates the current version of its chain (so a retry or a second writer never forks it). Nothing changed -> the same id, changed false.
// -> { ok, id, previous, changed } or { ok: false, error }
export function updateDocument(db, id, { title, body, author = null, now = new Date() } = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    let head = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(id));
    if (!head) { db.exec('ROLLBACK'); return { ok: false, error: `no document ${id}` }; }
    for (let n = nextOf(db, head.id); n; n = nextOf(db, head.id)) head = db.prepare('SELECT * FROM documents WHERE id = ?').get(n);
    const t = title === undefined || title === null ? head.title : oneLine(title, MAX_TITLE + 1), text = body === undefined || body === null ? head.body : String(body).trim();
    if (t === head.title && text === head.body) { db.exec('ROLLBACK'); return { ok: true, id: Number(head.id), previous: Number(head.id), changed: false }; }
    const bad = checkText(t, text); if (bad) { db.exec('ROLLBACK'); return { ok: false, error: bad }; }
    const at = now.toISOString();
    const r = db.prepare('INSERT INTO documents (kind, title, body, day, stream, card_id, author, created_at, updated_at, supersedes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(head.kind, t, text, head.day, head.stream, head.card_id, clean(author) || head.author, head.created_at, at, head.id);
    db.exec('COMMIT');
    return { ok: true, id: Number(r.lastInsertRowid), previous: Number(head.id), changed: true };
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* already closed */ } throw e; }
}

// Add text to the end of the current version (a new version, a blank line between). -> as updateDocument
export function appendDocument(db, id, text, opts = {}) {
  const add = String(text ?? '').trim(); if (!add) return { ok: false, error: 'nothing to append' };
  const head = (() => { let cur = getDocument(db, id); while (cur && cur.supersededBy) cur = getDocument(db, cur.supersededBy); return cur; })();
  if (!head) return { ok: false, error: `no document ${id}` };
  return updateDocument(db, id, { body: `${head.body}\n\n${add}`, ...opts });
}
