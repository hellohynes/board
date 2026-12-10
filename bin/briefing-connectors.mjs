#!/usr/bin/env node
// node bin/briefing-connectors.mjs [--only calendar,slack] [--no-direct] [--dry-run [--out <dir>]] [--db <board.db>] [--dir <board dir>]
// Refreshes the briefing sources only a connector can read (calendar, slack, drive, confluence, transcripts) by running a headless,
// read-only `claude -p` per source and login (lib/briefing/connectors). The answer is validated; only then is it stored.
// Calendar and confluence are read from their APIs first (no model run, no tokens); --no-direct forces the headless run for them.
// A failed, timed-out, malformed or empty run keeps the last good snapshot and records the error and stale-since time.
// --dry-run runs and validates but writes the envelopes to --out (default: a new temp folder), never to the store or briefing-inputs.
// Default store: $BOARD_DB or <board dir>/board.db; board dir: --dir, $BOARD_DIR, else this repo's folder. Exit 1 when any source failed.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { runConnectors, CONNECTOR_NAMES } from '../lib/briefing/connectors/index.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
if (args.includes('--help')) { console.log(`usage: node bin/briefing-connectors.mjs [--only ${CONNECTOR_NAMES.join(',')}] [--no-direct] [--dry-run [--out <dir>]] [--db <board.db>] [--dir <board dir>]`); process.exit(0); }
const dryRun = args.includes('--dry-run');
const dir = resolve(opt('--dir') || process.env.BOARD_DIR || join(dirname(fileURLToPath(import.meta.url)), '..'));
const dbFile = resolve(opt('--db') || process.env.BOARD_DB || join(dir, 'board.db'));
const out = dryRun ? resolve(opt('--out') || mkdtempSync(join(tmpdir(), 'briefing-connectors-'))) : undefined;
const db = dryRun ? null : openDb(dbFile);

const r = await runConnectors({ db, dir, only: opt('--only') || undefined, dryRun, out, direct: !args.includes('--no-direct') });
if (db) db.close();
if (r.skipped) { console.log(`skipped: ${r.skipped} (another refresh is running)`); process.exit(0); }
let failed = 0;
for (const x of r.results) {
  if (x.ok) {
    console.log(`${x.source}: ok, ${x.records} records, ${(x.durationMs / 1000).toFixed(1)} s, ${x.path === 'direct' ? 'direct (no model)' : `model ${x.model}, ${x.turns} turns, ${x.tokens} tokens`}${x.envelope.status === 'not_connected' ? ', NOT CONNECTED' : ''}`);
    for (const e of x.envelope.errors) console.log(`  note: ${e}`);
  } else if (x.skipped) { console.log(`${x.source}: ${x.skipped} (${x.error})`); }
  else { failed += 1; console.log(`${x.source}: FAILED after ${((x.durationMs || 0) / 1000).toFixed(1)} s, ${x.error}`); }
}
if (dryRun) console.log(`envelopes written to ${out}`);
process.exit(failed ? 1 : 0);
