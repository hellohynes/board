#!/usr/bin/env node
// Step 2 of the board rebuild: promote each stream to an effort, attach cards to it, and list the cards no fact can place.
//   node bin/efforts-backfill.mjs [--dry] [--db board.db] [--out <report.md>]   (default: reads only; prints the report and writes it to --out)
//   node bin/efforts-backfill.mjs --apply [--db board.db]                       (writes; safe to run twice)
// The store is BOARD_DB, else board.db in BOARD_DIR (or here). Dry mode opens it read-only.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { openDb, openReadOnly } from '../lib/db.mjs';
import { applyBackfill, planBackfill, renderReport } from '../lib/effortbackfill.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };
const dbFile = resolve(flag('db', process.env.BOARD_DB || join(process.env.BOARD_DIR || resolve('.'), 'board.db')));
const out = resolve(flag('out', join(homedir(), 'notes', 'sessions', '2026-12-11', 'briefs', 'step2-dry-run.md')));
if (args.includes('--apply') && args.includes('--dry')) { console.error('choose --dry or --apply, not both'); process.exit(2); }
if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }

if (args.includes('--apply')) {
  const db = openDb(dbFile); // opens writable and brings an older store up to date
  try {
    const done = applyBackfill(db, planBackfill(db));
    console.log(JSON.stringify({ db: dbFile, applied: done }, null, 2));
  } finally { db.close(); }
} else {
  const db = openReadOnly(dbFile);
  try {
    const report = renderReport(planBackfill(db), { dbFile });
    console.log(report);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, report);
    console.error('wrote ' + out);
  } finally { db.close(); }
}
