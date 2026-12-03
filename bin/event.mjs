#!/usr/bin/env node
// Report one fact to the board (one short line after a real event; the scribe writes the card text from it):
//   node ~/notes/board/bin/event.mjs <card> <kind> "<facts>" [--pr owner/repo#n] [--jira KEY-n] [--terminal tNN] [--stream <stream-id>]
// kind: pr | ticket | agent | decision | note | blocked | done.  facts "-" reads stdin.  BOARD_DIR overrides the board folder (tests).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendEvent, makeEvent, KINDS } from '../lib/events.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2), pos = [], refs = {};
for (let i = 0; i < args.length; i += 1) { const m = /^--(pr|jira|terminal|stream)$/.exec(args[i]); if (m) { refs[m[1]] = args[++i]; } else pos.push(args[i]); }
const [card, kind, factsArg] = pos;
if (!card || !kind || factsArg === undefined) { console.error(`usage: event.mjs <card> <${KINDS.join('|')}> "<facts>" [--pr owner/repo#n] [--jira KEY-n] [--terminal tNN] [--stream id]`); process.exit(2); }
const r = appendEvent(join(resolve(process.env.BOARD_DIR || HERE), 'events.jsonl'), makeEvent(card, kind, factsArg === '-' ? readFileSync(0, 'utf8') : factsArg, refs));
if (r.error) { console.error('event not written: ' + r.error); process.exit(1); }
console.log(`event: ${r.event.card} ${r.event.kind} at ${r.event.at}`);
