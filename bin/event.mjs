#!/usr/bin/env node
// Report one fact to the board (one short line after a real event; the scribe writes the card text from it):
//   node ~/notes/board/bin/event.mjs <card id or short code> <kind> "<facts>" [--pr jira terminal stream effort]
// kind: pr | ticket | agent | decision | note | blocked | done.  facts "-" reads stdin.  BOARD_DIR overrides the board folder (tests).
// With the store (board.db beside the board, or BOARD_STORE=sqlite) the fact is one row in the store's events table (the FTS index follows by trigger),
// written first; events.jsonl is a read-only copy that follows at once. It opens the database itself, so it works with the board server stopped.
// A card the board does not have yet needs --effort: it becomes an item on that effort through the operations layer (lib/writers.mjs), never a bare id.
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendEvent, makeEvent, validateEvent, KINDS } from '../lib/events.mjs';
import { postFact } from '../lib/writers.mjs';
import { openDb, storeIsSource } from '../lib/db.mjs';
import { flushMirrors } from '../lib/mirrors.mjs';
import { resolveCardRefAt } from '../lib/cardcodes.mjs';
import { logScriptCall } from '../lib/calllog.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2), pos = [], refs = {};
for (let i = 0; i < args.length; i += 1) { const m = /^--(pr|jira|terminal|stream|effort)$/.exec(args[i]); if (m) { refs[m[1]] = args[++i]; } else pos.push(args[i]); }
const effort = refs.effort; delete refs.effort;
const [card, kind, factsArg] = pos;
if (!card || !kind || factsArg === undefined) { console.error(`usage: event.mjs <card> <${KINDS.join('|')}> "<facts>" [--pr owner/repo#n] [--jira KEY-n] [--terminal tNN] [--stream id] [--effort id]`); process.exit(2); }
const dbPath = resolve(process.env.BOARD_DB || join(resolve(process.env.BOARD_DIR || HERE), 'board.db'));
// The call log: every run is one row, the same as an MCP call (source script).
const logged = (ok, error, id = card) => logScriptCall(dbPath, { tool: 'board_event', args: { card: id, kind, facts: factsArg === '-' ? '(stdin)' : factsArg, ...refs, ...(effort ? { effort } : {}) }, ok, error });
const fail = msg => { logged(false, msg); console.error('event not written: ' + msg); process.exit(1); };
const ref = resolveCardRefAt(dbPath, card); // a short code (C-4F2A) works like the long id
if (ref.error) fail(ref.error);
const event = makeEvent(ref.id, kind, factsArg === '-' ? readFileSync(0, 'utf8') : factsArg, refs);
if (storeIsSource(resolve(process.env.BOARD_DIR || HERE))) {
  const dir = resolve(process.env.BOARD_DIR || HERE), dbFile = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
  if (!existsSync(dbFile)) fail('no database at ' + dbFile);
  const errs = validateEvent(event);
  if (errs.length) fail(errs.join('; '));
  const db = openDb(dbFile);
  try {
    const r = postFact(db, { card: ref.id, kind, facts: event.facts, refs, effort, actor: process.env.BOARD_ACTOR === 'human' ? 'user' : 'script', actorKind: process.env.BOARD_ACTOR === 'human' ? 'human' : 'agent', source: 'event.mjs', now: new Date(event.at) });
    if (!r.ok) fail(r.error);
    if (r.itemId) event.card = r.itemId;
    if (r.warning) console.error('note: ' + r.warning);
    flushMirrors(db, { dir });
  } finally { db.close(); }
} else {
  const r = appendEvent(join(resolve(process.env.BOARD_DIR || HERE), 'events.jsonl'), event);
  if (r.error) fail(r.error);
}
logged(true, null, event.card);
console.log(`event: ${event.card} ${event.kind} at ${event.at}`);
