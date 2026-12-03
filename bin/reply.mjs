#!/usr/bin/env node
// Chief of staff: answer a comment on a board card without hand-editing JSON.
//   node ~/notes/board/bin/reply.mjs <card-id> "<markdown text>"      (or "-" to read the text from stdin)
// A hand card (id in board.json) gets the reply in its board.json comments; any other card (decision:<date>/<folder>, agent:<t..>, a card seen in the inbox)
// gets it in replies.json beside board.json. The card leaves "Responding" on the board and shows a new-reply dot until the user opens it.
// BOARD_DIR and BOARD_SESSIONS override the defaults (used by tests; the live board.json is the default).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendReply } from '../lib/responding.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const [id, textArg] = process.argv.slice(2);
if (!id || textArg === undefined) { console.error('usage: reply.mjs <card-id> "<markdown text>"   (text "-" reads stdin)'); process.exit(2); }
const text = textArg === '-' ? readFileSync(0, 'utf8') : textArg;
const r = appendReply({ dir: resolve(process.env.BOARD_DIR || HERE), sessions: resolve(process.env.BOARD_SESSIONS || join(homedir(), 'notes', 'sessions')), id, text });
if (r.error) { console.error('reply not written: ' + r.error); process.exit(1); }
console.log(`replied to ${id} (${r.kind}, ${r.where}) at ${r.reply.at}`);
