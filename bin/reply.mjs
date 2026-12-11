#!/usr/bin/env node
// Chief of staff: answer a comment on a board card without hand-editing JSON.
//   node ~/notes/board/bin/reply.mjs <card-id or short code> "<markdown text>"      (or "-" to read the text from stdin)
// A hand card (id in board.json) gets the reply in its board.json comments; any other card (decision:<date>/<folder>, agent:<t..>, a card seen in the inbox)
// gets it in replies.json beside board.json. With the store (board.db beside the board, or BOARD_STORE=sqlite) the reply is one row in the store's replies table, written
// first; replies.json is a read-only copy that follows at once. It opens the database itself, so it works with the board server stopped.
// The card leaves "Responding" on the board and shows a new-reply dot until the user opens it.
// BOARD_DIR, BOARD_DB and BOARD_SESSIONS override the defaults (used by tests; the live board.json is the default).
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendReply } from '../lib/responding.mjs';
import { appendReplyToStore } from '../lib/storewrites.mjs';
import { openDb, storeIsSource } from '../lib/db.mjs';
import { flushMirrors } from '../lib/mirrors.mjs';
import { resolveCardRefAt } from '../lib/cardcodes.mjs';
import { logScriptCall } from '../lib/calllog.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const [idArg, textArg] = process.argv.slice(2);
if (!idArg || textArg === undefined) { console.error('usage: reply.mjs <card-id> "<markdown text>"   (text "-" reads stdin)'); process.exit(2); }
const text = textArg === '-' ? readFileSync(0, 'utf8') : textArg;
const dir = resolve(process.env.BOARD_DIR || HERE), sessions = resolve(process.env.BOARD_SESSIONS || join(homedir(), 'notes', 'sessions'));
const dbPath = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
const logged = (ok, error, id = idArg) => logScriptCall(dbPath, { tool: 'board_reply', args: { id, text }, ok, error }); // the call log: one row per run, source script
const ref = resolveCardRefAt(dbPath, idArg); // a short code (C-4F2A) works like the long id
if (ref.error) { logged(false, ref.error); console.error('reply not written: ' + ref.error); process.exit(1); }
const id = ref.id;
if (storeIsSource(dir)) {
  const dbFile = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
  if (!existsSync(dbFile)) { console.error('reply not written: no database at ' + dbFile); process.exit(1); }
  const db = openDb(dbFile);
  try {
    const r = appendReplyToStore(db, { id, text, sessions });
    if (r.error) { console.error('reply not written: ' + r.error); process.exitCode = 1; }
    else { flushMirrors(db, { dir }); console.log(`replied to ${id} (${r.kind}, ${r.where}) at ${r.reply.at}`); }
  } finally { db.close(); }
  logged(process.exitCode !== 1, process.exitCode === 1 ? 'not written' : null, id);
} else {
  const r = appendReply({ dir, sessions, id, text });
  if (r.error) { logged(false, r.error, id); console.error('reply not written: ' + r.error); process.exit(1); }
  logged(true, null, id);
  console.log(`replied to ${id} (${r.kind}, ${r.where}) at ${r.reply.at}`);
}
