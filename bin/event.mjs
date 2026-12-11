#!/usr/bin/env node
// Report one fact to the board (one short line after a real event; the scribe writes the card text from it):
//   node ~/notes/board/bin/event.mjs <card id or short code> <kind> "<facts>" [--pr jira terminal stream]
// kind: pr | ticket | agent | decision | note | blocked | done.  facts "-" reads stdin.  BOARD_DIR overrides the board folder (tests).
// With the store (board.db beside the board, or BOARD_STORE=sqlite) the fact is one row in the store's events table (the FTS index follows by trigger),
// written first; events.jsonl is a read-only copy that follows at once. It opens the database itself, so it works with the board server stopped.
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendEvent, makeEvent, validateEvent, KINDS } from '../lib/events.mjs';
import { appendEventToStore } from '../lib/storewrites.mjs';
import { openDb, storeIsSource } from '../lib/db.mjs';
import { flushMirrors } from '../lib/mirrors.mjs';
import { resolveCardRefAt } from '../lib/cardcodes.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2), pos = [], refs = {};
for (let i = 0; i < args.length; i += 1) { const m = /^--(pr|jira|terminal|stream)$/.exec(args[i]); if (m) { refs[m[1]] = args[++i]; } else pos.push(args[i]); }
const [card, kind, factsArg] = pos;
if (!card || !kind || factsArg === undefined) { console.error(`usage: event.mjs <card> <${KINDS.join('|')}> "<facts>" [--pr owner/repo#n] [--jira KEY-n] [--terminal tNN] [--stream id]`); process.exit(2); }
const ref = resolveCardRefAt(resolve(process.env.BOARD_DB || join(resolve(process.env.BOARD_DIR || HERE), 'board.db')), card); // a short code (C-4F2A) works like the long id
if (ref.error) { console.error('event not written: ' + ref.error); process.exit(1); }
const event = makeEvent(ref.id, kind, factsArg === '-' ? readFileSync(0, 'utf8') : factsArg, refs);
if (storeIsSource(resolve(process.env.BOARD_DIR || HERE))) {
  const dir = resolve(process.env.BOARD_DIR || HERE), dbFile = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
  if (!existsSync(dbFile)) { console.error('event not written: no database at ' + dbFile); process.exit(1); }
  const errs = validateEvent(event);
  if (errs.length) { console.error('event not written: ' + errs.join('; ')); process.exit(1); }
  const db = openDb(dbFile);
  try { appendEventToStore(db, event, 'event.mjs'); flushMirrors(db, { dir }); } finally { db.close(); }
} else {
  const r = appendEvent(join(resolve(process.env.BOARD_DIR || HERE), 'events.jsonl'), event);
  if (r.error) { console.error('event not written: ' + r.error); process.exit(1); }
}
console.log(`event: ${event.card} ${event.kind} at ${event.at}`);
