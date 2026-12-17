#!/usr/bin/env node
// Lists the comments and answers you sent that no agent has replied to yet, oldest first. Run it after every compaction, restart and handoff.
//   node ~/notes/board/bin/unanswered.mjs [--since <ISO time>] [--json]
// Reads the database read-only, so it works with the board server stopped. Exit code is always 0; prints "none" when nothing is waiting.
// BOARD_DIR / BOARD_DB choose the database (default: the board folder this script lives in).
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openReadOnly } from '../lib/db.mjs';
import { unansweredMessages } from '../lib/unanswered.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const dbPath = resolve(process.env.BOARD_DB || join(resolve(process.env.BOARD_DIR || HERE), 'board.db'));
const argv = process.argv.slice(2);
let since = null, json = false;
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--json') json = true;
  else if (argv[i] === '--since' && argv[i + 1]) since = argv[++i];
  else { console.log('usage: unanswered.mjs [--since <ISO time>] [--json]'); process.exit(0); }
}
if (since && Number.isNaN(Date.parse(since))) { console.log(`--since needs an ISO time, got "${since}"`); process.exit(0); }
if (!existsSync(dbPath)) { console.log('no database at ' + dbPath); process.exit(0); }

const db = openReadOnly(dbPath);
const inbox = db.prepare("SELECT id, kind, task_id, text, status, at, data FROM inbox WHERE kind IN ('comment', 'answer')").all();
const replies = db.prepare('SELECT task_id, at FROM replies').all();
const rows = unansweredMessages(inbox, replies, { since });
const codes = new Map(db.prepare('SELECT card_id, code FROM card_codes').all().map(r => [r.card_id, r.code]));
const out = rows.map(m => ({ ...m, code: codes.get(m.card) || null, text: m.text.slice(0, 200) }));
if (json) console.log(JSON.stringify(out, null, 2));
else if (!out.length) console.log('none');
else for (const m of out) console.log(`${m.at}  ${m.code || '-'}  ${m.card}  [${m.kind}]  ${m.text}`);
