#!/usr/bin/env node
// node bin/briefing-fetch.mjs [--db <board.db>] [--out <dir>] [--only github,linear,jira]
// Read-only fetch of the developer-system inputs for the briefing. --db stores each envelope in the board's SQLite store
// (lib/briefing/store.mjs); --out writes it as a <source>.json file (tests, hand-offs). At least one is needed.
// Exits 0 even when a source fails: the status and errors are inside each envelope, and the summary on stdout carries no credentials.
import { runAll, SOURCES } from '../lib/briefing/fetch/index.mjs';
import { openDb } from '../lib/db.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const out = opt('--out'), only = opt('--only'), dbFile = opt('--db');
if (!out && !dbFile) { console.error('usage: node bin/briefing-fetch.mjs [--db <board.db>] [--out <dir>] [--only ' + SOURCES.join(',') + ']'); process.exit(2); }

const db = dbFile ? openDb(dbFile) : null;
const results = await runAll({ out: out || undefined, db: db || undefined, only: only || undefined });
for (const [source, r] of Object.entries(results)) {
  console.log(`${source}: ${r.status}${r.summary ? ' - ' + r.summary : ''}${r.ingested && r.ingested.skipped ? ' (not stored: ' + r.ingested.skipped + ')' : ''}`);
  for (const e of r.errors || []) console.log(`  error: ${e}`);
}
if (db) db.close();
process.exit(0);
