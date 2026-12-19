#!/usr/bin/env node
// Remove one git worktree, only if it is clean, everything on it is pushed and nothing is using it:
//   BOARD_APPROVED_BY="Joshua (said so in chat)" node ~/notes/board/bin/remove-worktree.mjs <path>
// Exit 0 = removed, 2 = refused (reasons printed, nothing removed), 1 = usage or not a worktree.
// There is no force option; any flag is rejected.
// Every call writes one board event (what, via cli, approved by BOARD_APPROVED_BY); without it the event says "unrecorded" and a warning is printed.
// A missing board database or a rejected event never blocks the removal or hides its result.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeWorktree } from '../lib/worktree-guard.mjs';
import { makeInUse } from '../lib/inuse.mjs';
import { APPROVER, approverFromEnv, effortForPath, recordRemoval } from '../lib/removalevent.mjs';
import { openDb } from '../lib/db.mjs';
import { flushMirrors } from '../lib/mirrors.mjs';

const args = process.argv.slice(2);
if (args.some(a => a.startsWith('-'))) { console.error('refused: there is no force option and no flags. Commit and push the work, or ask the user. Nothing was removed.'); process.exit(2); }
if (args.length !== 1) { console.error('usage: remove-worktree.mjs <path>'); process.exit(1); }

const HERE = fileURLToPath(new URL('..', import.meta.url));
const dir = resolve(process.env.BOARD_DIR || HERE), dbFile = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
let db = null, dbError = null;
if (existsSync(dbFile)) { try { db = openDb(dbFile); } catch (e) { dbError = `could not open ${dbFile}: ${String(e.message).slice(0, 120)}`; } } else dbError = `no board database at ${dbFile}`;

const r = await removeWorktree(args[0], { inUse: makeInUse({ db }) });

// The removal result is printed first, whatever happens to the event.
let code, lines = [];
if (r.ok) { console.log(`removed: ${r.removed}`); code = 0; }
else if (r.refused) {
  for (const reason of r.reasons) lines.push(`refused: ${reason}`);
  lines.push('Nothing was removed. Commit and push the work, or ask the user; do not work around this.');
  code = 2;
} else { lines.push(`error: ${r.error}`); code = 1; }
for (const l of lines) console.error(l);

const approvedBy = approverFromEnv();
if (approvedBy === APPROVER.unrecorded) console.error('warning: BOARD_APPROVED_BY is not set, so the removal event says "approved by unrecorded". Set it to who said yes.');
const what = r.what || { path: args[0] };
let note;
if (!db) note = `the removal event was not written: ${dbError}`;
else {
  const ev = recordRemoval(db, { kind: 'worktree', what, via: 'cli', approvedBy, outcome: r.ok ? 'removed' : r.refused ? 'refused' : 'error', reasons: r.ok ? [] : r.refused ? r.reasons : [r.error], effort: effortForPath(db, what.path) });
  // After the event, which reads the link to place itself on the effort. A refused or failed removal leaves the row. The stored path may be the
  // path as reported (not its realpath), so match both spellings in one statement.
  if (r.ok) { try { db.prepare('DELETE FROM effort_worktrees WHERE path IN (?, ?)').run(r.removed, resolve(args[0])); } catch (e) { note = `the worktree link was not deleted: ${String(e.message).slice(0, 120)}`; } }
  if (ev.ok) { try { flushMirrors(db, { dir }); } catch { /* the copy catches up on the next write */ } } else note = `the removal event was not written: ${ev.error}`;
}
if (db) { try { db.close(); } catch { /* already closed */ } }
if (note) console.error(`warning: ${note}`);
process.exit(code);
