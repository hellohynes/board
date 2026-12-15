#!/usr/bin/env node
// Hand-run only: save the work on a worktree, then remove it even though it has unpushed commits or uncommitted changes.
//   node ~/notes/board/bin/remove-worktree-backup.mjs <path>
// It refuses unless stdin and stdout are a terminal and /dev/tty opens, then asks you to type the folder name (read from /dev/tty).
// An agent's tool call has no terminal, so it is refused. The flag-less guard (remove-worktree.mjs) is unchanged.
// Exit 0 = removed, 2 = refused (nothing removed), 1 = usage or not a worktree.
import { closeSync, existsSync, openSync, realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { ReadStream } from 'node:tty';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupAndRemove } from '../lib/worktree-backup.mjs';
import { makeInUse } from '../lib/inuse.mjs';
import { effortForPath } from '../lib/removalevent.mjs';
import { openDb } from '../lib/db.mjs';
import { flushMirrors } from '../lib/mirrors.mjs';

const args = process.argv.slice(2);
if (args.some(a => a.startsWith('-'))) { console.error('refused: this takes one folder and no flags.'); process.exit(2); }
if (args.length !== 1) { console.error('usage: remove-worktree-backup.mjs <path>'); process.exit(1); }

let ttyFd = null;
if (process.stdin.isTTY && process.stdout.isTTY) { try { ttyFd = openSync('/dev/tty', 'r+'); } catch { ttyFd = null; } }
if (ttyFd === null) {
  console.error('refused: this mode only runs by hand in a terminal you are typing in. An agent cannot run it. Nothing was removed.');
  process.exit(2);
}

const HERE = fileURLToPath(new URL('..', import.meta.url));
const dir = resolve(process.env.BOARD_DIR || HERE), dbFile = resolve(process.env.BOARD_DB || join(dir, 'board.db'));
let db = null, dbError = null;
if (existsSync(dbFile)) { try { db = openDb(dbFile); } catch (e) { dbError = `could not open ${dbFile}: ${String(e.message).slice(0, 120)}`; } } else dbError = `no board database at ${dbFile}`;

const input = new ReadStream(ttyFd);
const rl = createInterface({ input, output: process.stdout });
let closed = false;
rl.on('close', () => { closed = true; });
const prompt = q => new Promise(res => { if (closed) return res(''); rl.question(q, res); rl.once('close', () => res('')); });

const r = await backupAndRemove(args[0], { prompt, inUse: makeInUse({ db }), db, effort: effortForPath(db, (() => { try { return realpathSync(args[0]); } catch { return args[0]; } })()) });
rl.close();
try { input.destroy(); } catch { /* already closed */ }
try { closeSync(ttyFd); } catch { /* closed with the stream */ }

let code;
if (r.ok) { console.log(`removed: ${r.removed}\nbackup:  ${r.backup}`); code = 0; }
else if (r.refused) { for (const reason of r.reasons) console.error(`refused: ${reason}`); console.error('Nothing was removed.'); code = 2; }
else { console.error(`error: ${r.error}`); code = 1; }

if (db) {
  if (r.ok) {
    if (!r.event || !r.event.ok) console.error(`warning: the removal event was not written: ${(r.event && r.event.error) || 'unknown'}`);
    else { try { flushMirrors(db, { dir }); } catch { /* the copy catches up on the next write */ } }
  }
  try { db.close(); } catch { /* already closed */ }
} else if (r.ok) console.error(`warning: the removal event was not written: ${dbError}`);
process.exit(code);
