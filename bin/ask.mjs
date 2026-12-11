#!/usr/bin/env node
// Agent: ask a follow-up on an existing decision card (a new round on the same card), same behavior as the board_ask MCP tool.
//   node ~/notes/board/bin/ask.mjs <card-id> --questions <file.json | -> [--summary "<markdown>" | --summary-file <file>] [--replace-open]
// The questions file is a JSON list of questions in the decisions.json shape (ids must be new), or { summary, questions, replaceOpen }.
// With the store the round is written to the database first and decisions.json, decisions.prev.json and events.jsonl follow at once; it opens the database
// itself, so it works with the board server stopped. BOARD_DIR, BOARD_DB and BOARD_SESSIONS override the defaults (tests).
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { askOnCard } from '../lib/ask.mjs';
import { resolveCardRefAt } from '../lib/cardcodes.mjs';
import { openDb, storeIsSource } from '../lib/db.mjs';
import { logScriptCall } from '../lib/calllog.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2), opts = {}, pos = [];
for (let i = 0; i < argv.length; i += 1) {
  const m = /^--(questions|summary|summary-file|replace-open)$/.exec(argv[i]);
  if (!m) { pos.push(argv[i]); continue; }
  opts[m[1]] = m[1] === 'replace-open' ? true : argv[++i];
}
const [cardId] = pos;
if (!cardId || opts.questions === undefined) { console.error('usage: ask.mjs <card-id> --questions <file.json | -> [--summary "<markdown>" | --summary-file <file>] [--replace-open]'); process.exit(2); }
let input;
try { input = JSON.parse(opts.questions === '-' ? readFileSync(0, 'utf8') : readFileSync(opts.questions, 'utf8')); }
catch (e) { console.error('round not opened: the questions file is not readable JSON (' + String(e.message).slice(0, 80) + ')'); process.exit(1); }
const body = Array.isArray(input) ? { questions: input } : input || {};
const summary = opts.summary !== undefined ? opts.summary : opts['summary-file'] ? readFileSync(opts['summary-file'], 'utf8') : body.summary;
const dir0 = resolve(process.env.BOARD_DIR || HERE);
const dbPath = resolve(process.env.BOARD_DB || join(dir0, 'board.db'));
const logged = (ok, error, id = cardId) => logScriptCall(dbPath, { tool: 'board_ask', args: { cardId: id, summary: body.summary || opts.summary ? '(summary)' : undefined, questions: `${(body.questions || []).length} questions`, replaceOpen: opts['replace-open'] || body.replaceOpen }, ok, error }); // the call log: one row per run, source script
const ref = resolveCardRefAt(dbPath, cardId); // a short code (C-4F2A) works like the long id
if (ref.error) { logged(false, ref.error); console.error('round not opened: ' + ref.error); process.exit(1); }
const args = { cardId: ref.id, summary, questions: body.questions, replaceOpen: !!(opts['replace-open'] || body.replaceOpen) };

const dir = resolve(process.env.BOARD_DIR || HERE), sessions = resolve(process.env.BOARD_SESSIONS || join(homedir(), 'notes', 'sessions'));
const store = storeIsSource(dir);
let rw = null;
if (store) {
  const dbFile = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
  if (!existsSync(dbFile)) { console.error('round not opened: no database at ' + dbFile); process.exit(1); }
  rw = openDb(dbFile);
}
try {
  const r = askOnCard({ dir, sessions, rw, store, args });
  if (r.error) { console.error('round not opened: ' + r.error); process.exitCode = 1; } else console.log(r.text);
  if (rw) { rw.close(); rw = null; }
  logged(!r.error, r.error || null, ref.id);
} finally { if (rw) rw.close(); }
