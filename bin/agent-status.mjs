#!/usr/bin/env node
// Say what a worker is doing on a card, for the status strip on that card. Any tool can call this; nothing here knows which terminal program the worker runs in.
//   node ~/notes/board/bin/agent-status.mjs --card <card id or short code> --agent <name> --state working|idle|waiting|done [--note "one line"]
// Upserts by agent name and counts as a sign of life: call it again on each change. The board shows a worker as stale when nothing has been written for 10 minutes.
// BOARD_DB / BOARD_DIR select the board (a copy for tests). It opens the database itself, so it works with the board server stopped.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKER_STATES } from '../lib/workerstatus.mjs';
import { writeAgentStatuses } from '../lib/workerwrite.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2), opt = {};
const usage = msg => {
  if (msg) console.error('agent-status: ' + msg);
  console.error(`usage: agent-status.mjs --card <card id or short code> --agent <name> --state ${WORKER_STATES.join('|')} [--note "one line"]`);
  process.exit(2);
};
for (let i = 0; i < args.length; i += 1) {
  const m = /^--(card|agent|state|note)$/.exec(args[i]);
  if (!m) usage(`unknown argument ${args[i]}`);
  if (args[i + 1] === undefined) usage(`${args[i]} needs a value`);
  opt[m[1]] = args[++i];
}
for (const k of ['card', 'agent', 'state']) if (!opt[k]) usage(`--${k} is required`);
if (!WORKER_STATES.includes(opt.state)) usage(`--state must be one of ${WORKER_STATES.join(', ')}`);
const dbFile = resolve(process.env.BOARD_DB || join(resolve(process.env.BOARD_DIR || HERE), 'board.db'));
const [r] = writeAgentStatuses(dbFile, [{ card: opt.card, agent: opt.agent, state: opt.state, note: opt.note ?? null }]);
if (!r.ok) { console.error('agent-status not written: ' + r.error); process.exit(1); }
console.log(`agent-status: ${r.agent} is ${r.state} on ${r.card}${r.changed ? '' : ' (state unchanged)'}`);
