#!/usr/bin/env node
// Adds the board's Stop hook to a Claude settings.json, so an agent is handed its board messages when a turn ends (POST /api/hooks/stop).
//   node bin/hook-install.mjs --settings <path> [--dry] [--remove]
// --dry prints the unified diff and writes nothing; without --settings only --dry is allowed (it reads ~/.claude/settings.json). A real run needs an explicit path.
// Install appends one entry to hooks.Stop and touches nothing else (a minimal splice); the original is first copied to <file>.bak-board-<UTC timestamp>.
// It is idempotent: the entry is found by its URL path. --remove deletes only that entry. The port is BOARD_PORT, else 4177, the way the server reads it.
import { readFileSync, writeFileSync, copyFileSync, renameSync, statSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { edit, unifiedDiff } from '../lib/hookinstall.mjs';

const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined; };
const dry = args.includes('--dry'), remove = args.includes('--remove');
const known = new Set(['--settings', '--dry', '--remove']);
const stray = args.filter((a, i) => a.startsWith('--') ? !known.has(a) : args[i - 1] !== '--settings');
if (stray.length) { console.error(`usage: hook-install.mjs --settings <path> [--dry] [--remove]   (unknown: ${stray.join(' ')})`); process.exit(2); }
const given = flag('settings');
if (!given && !dry) { console.error('a real run needs --settings <path>; only --dry may use the default ~/.claude/settings.json'); process.exit(2); }
const file = resolve(given || join(homedir(), '.claude', 'settings.json'));
const port = Number(process.env.BOARD_PORT || 4177);

let before;
try { before = readFileSync(file, 'utf8'); } catch (e) { console.error(`cannot read ${file}: ${e.message}`); process.exit(1); }
let r;
try { r = edit(before, { port, remove }); } catch (e) { console.error(`${file}: ${e.message}`); process.exit(1); }

if (r.change === 'present' || r.change === 'absent') { console.log(`${file}: ${r.change === 'present' ? 'the board hook is already installed; nothing to do' : 'the board hook is not installed; nothing to remove'}`); process.exit(0); }
if (dry) { process.stdout.write(unifiedDiff(before, r.text, { from: file, to: file + ' (with the change)' })); process.exit(0); }

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const backup = `${file}.bak-board-${stamp}`;
try {
  copyFileSync(file, backup); // the original, first
  const tmp = `${file}.tmp-board-${process.pid}`;
  writeFileSync(tmp, r.text); chmodSync(tmp, statSync(file).mode & 0o777); renameSync(tmp, file);
} catch (e) { console.error(`${file}: not written: ${e.message}`); process.exit(1); }
console.log(`${file}: hook ${r.change}. Backup: ${backup}`);
