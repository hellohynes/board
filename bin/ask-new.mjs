#!/usr/bin/env node
// Agent: ask the user something with one command, same behavior as the board_ask MCP tool.
//   node ~/notes/board/bin/ask-new.mjs <request.json | -> [--card <id or code>] [--effort <id or code>] [--title "..."] [--stream <id>] [--summary "<md>"] [--source "..."] [--replace-open | --keep-open]
// The request is JSON: { title, stream?, summary, source?, questions: [{ title?, question, options?: ["Label" | { label, detail? }], recommended? }], card? }.
// A question with options is a choice; one without is a free-text question. With no card it creates a decision card and prints its id and link;
// --effort (or "effort" in the request) places the new card on that effort; with --card (or "card" in the request) it opens a new round on that card. It opens the database itself, so it works with the board server stopped.
// BOARD_DIR, BOARD_DB and BOARD_SESSIONS override the defaults (tests).
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { askNew } from '../lib/asknew.mjs';
import { resolveCardRefAt } from '../lib/cardcodes.mjs';
import { openDb, storeIsSource } from '../lib/db.mjs';
import { logScriptCall } from '../lib/calllog.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2), opts = {}, pos = [];
for (let i = 0; i < argv.length; i += 1) {
  const m = /^--(card|effort|title|stream|summary|summary-file|source|replace-open|keep-open)$/.exec(argv[i]);
  if (!m) { pos.push(argv[i]); continue; }
  opts[m[1]] = /^(replace|keep)-open$/.test(m[1]) ? true : argv[++i];
}
const usage = 'usage: ask-new.mjs <request.json | -> [--card <id or code>] [--effort <id or code>] [--title "..."] [--stream <id>] [--summary "<md>" | --summary-file <file>] [--source "..."] [--replace-open | --keep-open]';
if (pos.length !== 1) { console.error(usage); process.exit(2); }
let input;
try { input = JSON.parse(pos[0] === '-' ? readFileSync(0, 'utf8') : readFileSync(pos[0], 'utf8')); }
catch (e) { console.error('not asked: the request is not readable JSON (' + String(e.message).slice(0, 80) + ')'); process.exit(1); }
const body = Array.isArray(input) ? { questions: input } : input || {};
const args = { ...body };
for (const k of ['title', 'stream', 'source', 'card', 'effort']) if (opts[k] !== undefined) args[k] = opts[k];
if (opts.summary !== undefined) args.summary = opts.summary; else if (opts['summary-file']) args.summary = readFileSync(opts['summary-file'], 'utf8');
if (opts['replace-open']) args.replaceOpen = true; else if (opts['keep-open']) args.replaceOpen = false;

const dir = resolve(process.env.BOARD_DIR || HERE), dbFile = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
const sessions = resolve(process.env.BOARD_SESSIONS || join(homedir(), 'notes', 'sessions'));
const logged = (ok, error, id = args.card) => logScriptCall(dbFile, { tool: 'board_ask', args: { card: id || undefined, title: args.title, stream: args.stream, questions: `${Array.isArray(args.questions) ? args.questions.length : 0} questions` }, ok, error });
const fail = msg => { logged(false, msg); console.error('not asked: ' + msg); process.exit(1); };
if (args.card) { const ref = resolveCardRefAt(dbFile, args.card); if (ref.error) fail(ref.error); args.card = ref.id; } // a short code (C-4F2A) works like the long id
const store = storeIsSource(dir);
if (!store || !existsSync(dbFile)) fail(`no board database at ${dbFile}`);
const rw = openDb(dbFile);
try {
  const r = askNew({ rw, dir, sessions, store, args });
  if (!r.ok) fail(r.error);
  console.log(r.text);
  logged(true, null, r.id);
} finally { rw.close(); }
