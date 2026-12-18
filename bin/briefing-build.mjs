#!/usr/bin/env node
// Builds one briefing from the running board and the fetched inputs, and writes the review files:
//   node bin/briefing-build.mjs --state http://127.0.0.1:4177 (--db <board.db> | --inputs <briefing-inputs dir>) --out <dir>
//     [--holding <holding.json>] [--overrides <topic map overrides file>] [--now <ISO time>]
// It does one HTTP GET (/api/state) and never POSTs. It writes briefing.json, topic-map.json and sources.md into --out, and nothing else.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { buildBriefing } from '../lib/briefing/build.mjs';
import { buildTopicMap, mergeOverrides } from '../lib/briefing/topicmap.mjs';
import { loadInputsFrom, sourceTable } from '../lib/briefing/inputs.mjs';
import { readInputs } from '../lib/briefing/store.mjs';
import { openReadOnly } from '../lib/db.mjs';
import { parseSlackTeams } from '../lib/briefing/deeplink.mjs';
import { readHolding, defaultHoldingPath } from '../lib/briefing/holding.mjs';
import { validateBriefing } from '../lib/briefing/shape.mjs';
import { sourcesMarkdown } from '../lib/briefing/sources-md.mjs';
import { writeFileAtomic } from '../lib/atomic.mjs';

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf('--' + n); return i < 0 ? null : args[i + 1]; };
const stateUrl = String(flag('state') || process.env.BOARD_URL || 'http://127.0.0.1:4177').replace(/\/$/, '');
const inputsDir = flag('inputs'), dbFile = flag('db'), outDir = flag('out');
if ((!inputsDir && !dbFile) || !outDir) { console.error('usage: node bin/briefing-build.mjs --state <board url> (--db <board.db> | --inputs <briefing-inputs dir>) --out <dir>'); process.exit(2); }

let state;
try {
  const r = await fetch(stateUrl + '/api/state'); // the only request: a read
  if (!r.ok) throw new Error('HTTP ' + r.status);
  state = await r.json();
} catch (e) { console.error(`cannot read ${stateUrl}/api/state: ${e.message}`); process.exit(2); }

const overridesFile = resolve(flag('overrides') || join(inputsDir ? join(inputsDir, '..') : dirname(resolve(dbFile)), 'briefing-topic-map.overrides.json'));
let overrides = null; try { overrides = JSON.parse(readFileSync(overridesFile, 'utf8')); } catch { /* none */ }
const now = flag('now') ? new Date(flag('now')) : new Date();
let inputs;
let slackTeams = parseSlackTeams(process.env.BOARD_SLACK_TEAMS);
if (dbFile) { const db = openReadOnly(resolve(dbFile)); try { inputs = readInputs(db); if (!process.env.BOARD_SLACK_TEAMS) { const r = db.prepare("SELECT value FROM meta WHERE key = 'slack_teams'").get(); slackTeams = parseSlackTeams(r && r.value); } } finally { db.close(); } } // the newest snapshot of each source
else inputs = loadInputsFrom(resolve(inputsDir));
const holding = readHolding(resolve(flag('holding') || defaultHoldingPath()));
const generated = buildTopicMap(state, { now });
const topicMap = mergeOverrides(generated, overrides);
const briefing = buildBriefing({ state, inputs, holding: holding.items, topicMap, now, slackTeams });
const problems = validateBriefing(briefing);
if (problems.length) { console.error('the briefing does not match the contract:\n  ' + problems.join('\n  ')); process.exit(1); }

const write = (name, text) => { const f = join(resolve(outDir), name); mkdirSync(dirname(f), { recursive: true }); writeFileAtomic(f, text); return f; };
const files = [
  write('briefing.json', JSON.stringify(briefing, null, 2) + '\n'),
  write('topic-map.json', JSON.stringify(topicMap, null, 2) + '\n'),
  write('sources.md', sourcesMarkdown(sourceTable(inputs), { generatedAt: briefing.generatedAt })),
];
if (holding.error) console.error('holding: ' + holding.error);
console.log(files.join('\n'));
