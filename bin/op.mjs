#!/usr/bin/env node
// Run one board-model operation from the command line, through the same layer the page uses (lib/ops.mjs).
//   node bin/op.mjs <operation> '<json args>' [--actor <name>]        e.g. node bin/op.mjs add_item '{"effort":"town","kind":"todo","title":"Send the note"}'
//   node bin/op.mjs list                                              the operations and who may run each
//   node bin/op.mjs find '{"pr":"dialpad/design#17299","title":"Town lighting"}'   search before creating (reads only)
//   node bin/op.mjs archive_effort '{"effort":"ada-react19","reason":"Every PR merged."}' --role chief:dialpad --address t1 [--approved-by "Joshua, in chat"]
//   node bin/op.mjs archive_item '{"item":"C-4F2A","reason":"PR merged."}' --role chief:ada --address t5
// A registered chief of staff may archive done work (archive_effort, archive_item) and nothing else of the person-only set. --role and --address are checked
// against the active registration in the agents table (register first: node bin/board-register.mjs --role chief:dialpad --address t1); with them the caller
// is always an agent, even when BOARD_ACTOR=human is set. --approved-by records who said to archive something that is not done yet.
// The caller is an agent unless BOARD_ACTOR=human is set (a person at a terminal); an agent may add and attach, nothing that reorganizes work.
// BOARD_DIR / BOARD_DB select the board (a copy for tests). Prints the result as JSON; exits 1 when the operation is refused or needs a choice.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { flushMirrors } from '../lib/mirrors.mjs';
import { CHIEF_MAY, runOp, WHO } from '../lib/ops.mjs';
import { findMatches } from '../lib/matches.mjs';
import { logScriptCall } from '../lib/calllog.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
const rest = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const [op, raw] = rest;
if (!op) { console.error('usage: op.mjs <operation> \'<json args>\' [--actor name] [--role chief:dialpad|chief:ada --address <terminal> [--approved-by "who"]]   (op.mjs list shows the operations)'); process.exit(2); }
if (op === 'list') { for (const [name, who] of Object.entries(WHO)) console.log(name.padEnd(16), [...who, ...(CHIEF_MAY.includes(name) ? ['chief (done work)'] : [])].join(', ')); process.exit(0); }
let input = {};
if (raw) { try { input = JSON.parse(raw); } catch (e) { console.error('the arguments are not valid JSON: ' + e.message); process.exit(2); } }
const dir = resolve(process.env.BOARD_DIR || HERE), dbFile = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }
const chief = flag('role') !== undefined || flag('address') !== undefined ? { role: flag('role'), address: flag('address') } : null;
const human = process.env.BOARD_ACTOR === 'human' && !chief;
if (flag('approved-by') !== undefined) input.approved_by = flag('approved-by');
const db = openDb(dbFile);
try {
  if (op === 'find') { console.log(JSON.stringify(findMatches(db, input), null, 2)); }
  else {
    const r = runOp(db, { op, args: input, actorKind: human ? 'human' : 'agent', actor: flag('actor') || (human ? 'user' : (chief && chief.address) || process.env.BOARD_AGENT || 'script'), ...(chief ? { chief } : {}) });
    if (r.ok) flushMirrors(db, { dir });
    logScriptCall(dbFile, { tool: 'op:' + op, args: input, ok: r.ok, error: r.ok ? null : r.error });
    console.log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exitCode = 1;
  }
} finally { db.close(); }
