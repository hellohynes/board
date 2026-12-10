#!/usr/bin/env node
// node bin/briefing-ingest.mjs [--db <board.db>] [envelope.json ...]
// Puts briefing input envelopes (briefing/CONTRACT.md section 1) into the board's SQLite store, where they are searchable.
// Connector agents keep writing envelope files; this is how they enter the store. Default store: $BOARD_DB or <board dir>/board.db;
// default files: every <board dir>/briefing-inputs/*.json (board dir: $BOARD_DIR, else this repo's folder).
// A malformed envelope is refused with the reason and nothing of it is written; the file stays where it is. An ingested file moves
// to an `ingested/` folder beside it. Exit 1 when any file was refused. It reads files and writes the store, nothing else.
import { readFileSync, readdirSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { ingestEnvelope, EnvelopeError } from '../lib/briefing/store.mjs';

const args = process.argv.slice(2);
const files = [];
let dbFile = null;
for (let i = 0; i < args.length; i += 1) { if (args[i] === '--db') dbFile = args[++i]; else files.push(args[i]); }
const boardDir = resolve(process.env.BOARD_DIR || join(dirname(fileURLToPath(import.meta.url)), '..'));
dbFile = resolve(dbFile || process.env.BOARD_DB || join(boardDir, 'board.db'));
const inputsDir = join(boardDir, 'briefing-inputs');
const list = (files.length ? files : existsSync(inputsDir) ? readdirSync(inputsDir).filter(f => f.endsWith('.json')).sort().map(f => join(inputsDir, f)) : []).map(f => resolve(f));
if (!list.length) { console.log('no envelope files to ingest'); process.exit(0); }

const db = openDb(dbFile); // sets a 5 s busy timeout: the running board writes to the same file
let refused = 0;
for (const file of list) {
  try {
    const r = ingestEnvelope(db, JSON.parse(readFileSync(file, 'utf8')));
    if (r.skipped) { console.log(`${basename(file)}: skipped, ${r.skipped}`); }
    else console.log(`${basename(file)}: ${r.source} ${r.status}, ${r.rows} signals (${r.added} new)`);
    const dest = join(dirname(file), 'ingested');
    mkdirSync(dest, { recursive: true });
    renameSync(file, join(dest, basename(file)));
  } catch (e) {
    refused += 1;
    console.error(`${basename(file)}: refused, ${e instanceof EnvelopeError ? e.problems.join('; ') : e instanceof SyntaxError ? 'not valid JSON: ' + e.message : e.message}`);
  }
}
db.close();
process.exit(refused ? 1 : 0);
