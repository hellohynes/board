#!/usr/bin/env node
// Step 2 of the board rebuild: promote each stream to an effort, store the cards whose own stream names one, and show the rest for a person to settle.
//   node bin/efforts-backfill.mjs [--dry] [--db board.db] [--out <report.md>] [--alias <alias>=<canonical>]...
//       default: reads only; prints the report and writes it to --out
//   node bin/efforts-backfill.mjs --apply [--db board.db] [--backup-dir <dir>] [--alias <alias>=<canonical>]...
//       first takes an online backup of the store (board-<UTC timestamp>.db) and stops if it fails or is empty, then writes; safe to run twice
// --alias is repeatable: the alias id resolves to the canonical effort id everywhere (stored in effort_aliases).
// The store is BOARD_DB, else board.db in BOARD_DIR (or here). The backup goes to <BOARD_DIR or the store's folder>/backups. Dry mode opens the store read-only.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { backupDb } from '../lib/backup.mjs';
import { openDb, openReadOnly } from '../lib/db.mjs';
import { applyBackfill, planBackfill, renderApplied, renderReport } from '../lib/effortbackfill.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };
const dbFile = resolve(flag('db', process.env.BOARD_DB || join(process.env.BOARD_DIR || resolve('.'), 'board.db')));
const out = resolve(flag('out', join(homedir(), 'notes', 'sessions', '2026-12-11', 'briefs', 'step2-dry-run-r2.md')));
const backupDir = resolve(flag('backup-dir', join(process.env.BOARD_DIR || dirname(dbFile), 'backups')));
const aliasArgs = args.flatMap((a, i) => (a === '--alias' ? [args[i + 1] || ''] : [])).map(v => { const k = v.indexOf('='); return k > 0 ? [v.slice(0, k), v.slice(k + 1)] : [v, '']; });
if (args.includes('--apply') && args.includes('--dry')) { console.error('choose --dry or --apply, not both'); process.exit(2); }
if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }

if (args.includes('--apply')) {
  let backup;
  try { backup = backupDb(dbFile, backupDir); } catch (e) { console.error('backup failed, nothing was written: ' + e.message); process.exit(1); }
  console.log('backup: ' + backup);
  const db = openDb(dbFile); // opens writable and brings an older store up to date
  try {
    const done = applyBackfill(db, planBackfill(db, { aliases: aliasArgs }));
    console.log(renderApplied(done, planBackfill(db)));
  } catch (e) { console.error('apply failed: ' + e.message + `\nrestore from ${backup} if the store looks wrong`); process.exitCode = 1; } finally { db.close(); }
} else {
  const db = openReadOnly(dbFile);
  try {
    const report = renderReport(planBackfill(db, { aliases: aliasArgs }), { dbFile, aliasArgs });
    console.log(report);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, report);
    console.error('wrote ' + out);
  } catch (e) { console.error(e.message); process.exitCode = 2; } finally { db.close(); }
}
