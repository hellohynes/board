#!/usr/bin/env node
// Write and read board documents (briefs, reports, notes, handoffs, plans) from any folder and any login; it opens the database itself, so the server can be stopped.
//   node ~/notes/board/bin/doc.mjs put --kind brief --title "..." [--stream id] [--card <id or C-4F2A>] [--day YYYY-MM-DD] [--author name] <file | ->
//   node ~/notes/board/bin/doc.mjs get <id> [--meta]          list [--kind k] [--day d] [--stream s] [--card c] [--limit n]
//   node ~/notes/board/bin/doc.mjs search "<words>" [filters]  append <id> <file | ->
// put and append print the document id (append prints the new version's id: the old text stays). A file argument of "-" reads stdin.
// BOARD_DIR / BOARD_DB choose the database (default: the board folder this script lives in). One row in the call log per run (source script).
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { putDocument, getDocument, listDocuments, searchDocuments, appendDocument, DOC_KINDS } from '../lib/documents.mjs';
import { resolveCardRefAt } from '../lib/cardcodes.mjs';
import { logScriptCall } from '../lib/calllog.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const dbPath = resolve(process.env.BOARD_DB || join(resolve(process.env.BOARD_DIR || HERE), 'board.db'));
const USAGE = `usage:
  doc.mjs put --kind <${DOC_KINDS.join('|')}> --title "<title>" [--stream <id>] [--card <id|code>] [--day YYYY-MM-DD] [--author <name>] <file | ->
  doc.mjs get <id> [--meta]
  doc.mjs list [--kind k] [--day d] [--stream s] [--card c] [--limit n]
  doc.mjs search "<words>" [--kind k] [--day d] [--stream s] [--card c] [--limit n]
  doc.mjs append <id> <file | -> [--author <name>]`;

const FLAGS = new Set(['kind', 'title', 'stream', 'card', 'day', 'author', 'limit']), BOOLS = new Set(['meta']);
const argv = process.argv.slice(2), cmd = argv.shift(), pos = [], opt = {};
for (let i = 0; i < argv.length; i += 1) {
  const m = /^--([a-z]+)$/.exec(argv[i]);
  if (m && BOOLS.has(m[1])) opt[m[1]] = true;
  else if (m && FLAGS.has(m[1])) { if (argv[i + 1] === undefined) usage(`--${m[1]} needs a value`); opt[m[1]] = argv[++i]; }
  else if (m) usage(`unknown option ${argv[i]}`);
  else pos.push(argv[i]);
}
function usage(msg) { if (msg) console.error(msg); console.error(USAGE); process.exit(2); }
const logged = (ok, error, args = {}) => logScriptCall(dbPath, { tool: `doc_${cmd}`, args: { ...args, ...(opt.title ? { title: opt.title } : {}) }, ok, error });
const fail = msg => { logged(false, msg); console.error(`doc ${cmd}: ${msg}`); process.exit(1); };
const readText = src => { try { return readFileSync(src === '-' ? 0 : src, 'utf8'); } catch (e) { return fail(`cannot read ${src === '-' ? 'stdin' : src}: ${e.code || e.message}`); } };
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const row = d => `${d.id} · ${d.kind} · ${d.day}${d.stream ? ' · ' + d.stream : ''}${d.card ? ' · card ' + d.card : ''} · ${clip(d.title, 90)}`;
const filters = () => ({ kind: opt.kind, day: opt.day, stream: opt.stream, card: opt.card ? cardId(opt.card) : null, limit: opt.limit });
function cardId(ref) { const r = resolveCardRefAt(dbPath, ref); if (r.error) fail(r.error); return r.id; }

if (!['put', 'get', 'list', 'search', 'append'].includes(cmd)) usage(cmd ? `unknown command ${cmd}` : '');
if (!existsSync(dbPath)) fail('no database at ' + dbPath);
const db = openDb(dbPath);
try {
  if (cmd === 'put') {
    if (pos.length !== 1) usage('put needs one body: a file path, or - for stdin');
    if (!opt.title) usage('put needs --title');
    const r = putDocument(db, { kind: opt.kind || 'note', title: opt.title, body: readText(pos[0]), day: opt.day, stream: opt.stream, card: opt.card ? cardId(opt.card) : null, author: opt.author || process.env.BOARD_AUTHOR });
    if (!r.ok) fail(r.error);
    logged(true, null, { id: r.id, kind: opt.kind || 'note' });
    console.log(r.id);
  } else if (cmd === 'append') {
    if (pos.length !== 2) usage('append needs an id and the text: a file path, or - for stdin');
    const r = appendDocument(db, pos[0], readText(pos[1]), { author: opt.author || process.env.BOARD_AUTHOR });
    if (!r.ok) fail(r.error);
    logged(true, null, { id: pos[0] });
    console.log(r.id);
  } else if (cmd === 'get') {
    if (pos.length !== 1) usage('get needs an id');
    const d = getDocument(db, pos[0]);
    if (!d) fail(`no document ${pos[0]}`);
    logged(true, null, { id: pos[0] });
    console.log(opt.meta ? row(d) + (d.supersededBy ? ` · replaced by ${d.supersededBy}` : '') : (d.supersededBy ? `<!-- version ${d.id}; replaced by ${d.supersededBy} -->\n` : '') + d.body);
  } else {
    if (cmd === 'search' && pos.length < 1) usage('search needs words');
    const rows = cmd === 'list' ? listDocuments(db, filters()) : (() => { try { return searchDocuments(db, pos.join(' '), filters()); } catch (e) { return fail(String(e && e.message || e)); } })();
    logged(true, null, cmd === 'search' ? { query: pos.join(' ') } : {});
    console.log(`${rows.length} document${rows.length === 1 ? '' : 's'}`);
    for (const d of rows) console.log(row(d) + (d.snippet ? `\n  ${clip(d.snippet, 160)}` : ''));
  }
} finally { db.close(); }
