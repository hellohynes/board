#!/usr/bin/env node
// node bin/briefing-ingest.mjs [--db <board.db>] [envelope.json ...]
// node bin/briefing-ingest.mjs [--db <board.db>] --refile | --seed-topics | --export-topics
// Puts briefing input envelopes (briefing/CONTRACT.md section 1) into the board's SQLite store, where they are searchable.
// Connector agents keep writing envelope files; this is how they enter the store. Default store: $BOARD_DB or <board dir>/board.db;
// default files: every <board dir>/briefing-inputs/*.json (board dir: $BOARD_DIR, else this repo's folder).
// A malformed envelope is refused with the reason and nothing of it is written; the file stays where it is. An ingested file moves
// to an `ingested/` folder beside it. Exit 1 when any file was refused. It reads files and writes the store, nothing else.
// --refile throws away every signal filing (table signal_topics) and every ref (signal_refs) and rebuilds both for every stored signal,
// current and history, in one transaction, then prints the counts. It does not read envelope files.
// --seed-topics [--seed <file>] puts briefing/topics.rules.json (the seed) into topics and topic_rules: idempotent, adds only, never
// touches weights or a rule already set. Run --refile afterwards. --export-topics [--out <file>] [--markdown <file>] writes the database
// state back as the seed's JSON (stdout when no --out and no --markdown) and, with --markdown, a review copy of where every stream sits.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { ingestEnvelope, EnvelopeError } from '../lib/briefing/store.mjs';
import { refileAll } from '../lib/briefing/filing.mjs';
import { seedTopics, readSeed, exportTopics, exportMarkdown, RulesError, SEED_FILE } from '../lib/briefing/rules.mjs';

const args = process.argv.slice(2);
const files = [];
let dbFile = null, refile = false, seed = false, exportT = false, seedFile = SEED_FILE, outFile = null, mdFile = null;
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--db') dbFile = args[++i]; else if (a === '--refile') refile = true; else if (a === '--seed-topics') seed = true; else if (a === '--export-topics') exportT = true;
  else if (a === '--seed') seedFile = resolve(args[++i]); else if (a === '--out') outFile = resolve(args[++i]); else if (a === '--markdown') mdFile = resolve(args[++i]); else files.push(a);
}
const boardDir = resolve(process.env.BOARD_DIR || join(dirname(fileURLToPath(import.meta.url)), '..'));
dbFile = resolve(dbFile || process.env.BOARD_DB || join(boardDir, 'board.db'));
if (seed || exportT || refile) {
  const db = openDb(dbFile);
  try {
    if (seed) {
      const r = seedTopics(db, readSeed(seedFile));
      console.log(`seeded topics: ${r.topics} added, ${r.rules} rules added${r.skipped.length ? `, ${r.skipped.length} streams left where the database already maps them (${r.skipped.join(', ')})` : ''}`);
    }
    if (exportT) {
      if (outFile || !mdFile) { const json = JSON.stringify(exportTopics(db), null, 2) + '\n'; if (outFile) { mkdirSync(dirname(outFile), { recursive: true }); writeFileSync(outFile, json); console.log(`wrote ${outFile}`); } else process.stdout.write(json); }
      if (mdFile) { mkdirSync(dirname(mdFile), { recursive: true }); writeFileSync(mdFile, exportMarkdown(db)); console.log(`wrote ${mdFile}`); }
    }
    if (refile) {
      const r = refileAll(db);
      console.log(`signals ${r.signals}, filed ${r.filed}, unfiled ${r.unfiled}, rows ${r.rows}`);
      console.log('rows per area:'); for (const t of r.areas) console.log(`${String(t.n).padStart(6)}  ${t.name}`);
      console.log('rows per project (top 15):'); for (const t of r.projects) console.log(`${String(t.n).padStart(6)}  ${t.name}`);
      console.log(`refs: ${Object.entries(r.refs).map(([k, n]) => `${k} ${n}`).join(', ')}`);
      console.log(`old-model rows removed: ${r.removed.old} (repo: ${r.removed.repo}, jira: ${r.removed.jira})`);
    }
  } catch (e) { console.error((e instanceof RulesError ? 'topic rules refused: ' : 'failed: ') + e.message); db.close(); process.exit(1); }
  db.close();
  process.exit(0);
}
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
