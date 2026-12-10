import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb, openReadOnly } from '../lib/db.mjs';
import { ingestEnvelope, readInputs, searchSignals, ftsQuery, EnvelopeError } from '../lib/briefing/store.mjs';
import { loadInputsFrom } from '../lib/briefing/inputs.mjs';
import { callTool } from '../lib/mcp.mjs';
import { FIX, clone, fixtureBuild } from './briefing-helpers.mjs';

const INPUTS = join(FIX, 'inputs');
const tmp = () => mkdtempSync(join(tmpdir(), 'brief-store-'));
const envelope = source => JSON.parse(readFileSync(join(INPUTS, source + '.json'), 'utf8'));
const memDb = () => { const db = openDb(':memory:'); for (const f of readdirSync(INPUTS)) ingestEnvelope(db, JSON.parse(readFileSync(join(INPUTS, f), 'utf8'))); return db; };
const count = (db, t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

test('every fixture envelope survives ingest and read exactly, and the builder gives the same briefing from the store as from the files', () => {
  const files = loadInputsFrom(INPUTS), db = memDb();
  assert.deepEqual(readInputs(db), files);
  assert.deepEqual(fixtureBuild({ inputs: readInputs(db) }), fixtureBuild({ inputs: clone(files) }));
  assert.deepEqual(readInputs(openDb(':memory:')), loadInputsFrom(tmp()), 'a store with nothing in it reads as not connected, like a folder with no files');
});

test('a snapshot replaces what the builder sees but keeps older elements as searchable history; an older snapshot is skipped', () => {
  const db = memDb();
  const next = clone(envelope('github'));
  next.fetchedAt = '2026-12-09T15:13:00.000Z';
  const gone = next.data.reviewThreads.shift();
  next.data.activity = [];
  const r = ingestEnvelope(db, next);
  assert.equal(r.added, 0);
  const now = readInputs(db).github;
  assert.equal(now.fetchedAt, next.fetchedAt);
  assert.deepEqual(now.data.reviewThreads, next.data.reviewThreads, 'the element the new snapshot lacks is not in the builder input');
  assert.deepEqual(now.data.activity, [], 'an array that came back empty is empty, not missing');
  const hit = searchSignals(db, gone.text.split(/\s+/).slice(0, 3).join(' '));
  assert.ok(hit.length, 'still found');
  assert.equal(hit.find(h => h.url === (gone.threadUrl || gone.url)).current, false);
  assert.equal(searchSignals(db, next.data.reviewThreads[0].text.split(/\s+/).slice(0, 3).join(' '))[0].current, true);
  const first = db.prepare('SELECT first_seen_at, seen_at FROM signals WHERE url = ?').get(next.data.reviewThreads[0].threadUrl);
  assert.equal(first.first_seen_at, '2026-12-09T14:58:00.000Z', 'first_seen_at is kept across snapshots'); assert.equal(first.seen_at, next.fetchedAt);
  const stale = ingestEnvelope(db, envelope('github'));
  assert.match(stale.skipped, /older/);
  assert.equal(readInputs(db).github.fetchedAt, next.fetchedAt);
  // The same timestamp again (a connector re-ran in the same second) with fewer elements still replaces the snapshot.
  const again = clone(next); again.data.mergedPrs = again.data.mergedPrs.slice(0, 1); ingestEnvelope(db, again);
  assert.deepEqual(readInputs(db).github.data.mergedPrs, again.data.mergedPrs);
});

test('search finds a phrase and a person across sources, ranks title matches, filters, and cannot be broken by the query text', () => {
  const db = memDb();
  const phrase = searchSignals(db, '"config agent"');
  assert.ok(new Set(phrase.map(r => r.source)).size >= 2, 'more than one source mentions it');
  assert.ok(phrase.every(r => /config.agent/i.test(r.title + ' ' + r.snippet + ' ' + db.prepare('SELECT text FROM signals WHERE id = ?').get(r.id).text)));
  const people = searchSignals(db, 'francis');
  assert.ok(people.length && people.every(r => /francis/i.test(db.prepare('SELECT person, text, title FROM signals WHERE id = ?').get(r.id).person)), 'a login prefix finds the person');
  assert.deepEqual([...new Set(searchSignals(db, 'config', { source: 'calendar' }).map(r => r.source))], ['calendar']);
  assert.ok(searchSignals(db, 'config', { kind: 'events' }).every(r => r.kind === 'events'));
  assert.deepEqual(searchSignals(db, 'config', { since: '2999-01-01' }), []);
  assert.equal(searchSignals(db, 'config', { limit: 1 }).length, 1);
  for (const hostile of ['"', '*', '""', 'AND', 'config AND', 'OR OR', 'NOT', 'a NEAR(b c)', 'title:config', 'config"agent', '(((', "it's", '-config', '^config', '', null, undefined]) {
    assert.ok(Array.isArray(searchSignals(db, hostile)), `no error for ${JSON.stringify(hostile)}`);
  }
  assert.deepEqual(searchSignals(db, '*'), []);
  assert.equal(ftsQuery('tooltip AND review'), '"tooltip"* "review"*');
  assert.equal(ftsQuery('"config agent" x'), '"config agent" "x"*');
});

test('a malformed envelope is refused with the reasons and leaves no rows behind', () => {
  const db = openDb(':memory:');
  const bad = clone(envelope('github')); bad.status = 'great'; bad.data = [1];
  assert.throws(() => ingestEnvelope(db, bad), e => e instanceof EnvelopeError && e.problems.length === 2 && /status must be/.test(e.message) && /data must be an object/.test(e.message));
  for (const x of [null, 'github', [], { ...envelope('jira'), source: 'nope' }, { ...envelope('jira'), fetchedAt: 'yesterday' }, { ...envelope('jira'), errors: 'x' }]) assert.throws(() => ingestEnvelope(db, x), EnvelopeError);
  assert.deepEqual([count(db, 'signals'), count(db, 'sources')], [0, 0]);
  ingestEnvelope(db, envelope('github'));
  const before = count(db, 'signals');
  assert.throws(() => ingestEnvelope(db, { ...envelope('github'), orgs: 'ada' }), EnvelopeError);
  assert.equal(count(db, 'signals'), before);
});

test('migrate is idempotent and gives an existing board store the briefing tables on open, keeping what it has', () => {
  const file = join(tmp(), 'board.db');
  let db = openDb(file); ingestEnvelope(db, envelope('slack')); db.prepare("INSERT INTO memory (kind, text, created_at) VALUES ('fact', 'kept', 'x')").run();
  db.exec('DROP TABLE signal_topics; DROP TABLE signals_fts; DROP TABLE signals; DROP TABLE sources;'); // a store made before this change
  db.close();
  db = openDb(file);
  assert.deepEqual([count(db, 'signals'), count(db, 'sources'), count(db, 'memory')], [0, 0, 1]);
  ingestEnvelope(db, envelope('slack')); const n = count(db, 'signals');
  db.close(); db = openDb(file); db = openDb(file);
  assert.equal(count(db, 'signals'), n); assert.equal(readInputs(db).slack.data.items.length, 6);
});

test('signals are filed under the board topics, and a failure there never fails an ingest', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO topics (id, name, kind, weight, source, active) VALUES ('stream:ada-config-agent', 'Ada config agent', 'stream', 1, 'derived', 1)").run();
  ingestEnvelope(db, envelope('calendar'));
  const filed = db.prepare("SELECT g.title FROM signal_topics t JOIN signals g ON g.id = t.signal_id WHERE t.topic_id = 'stream:ada-config-agent'").all().map(r => r.title);
  assert.ok(filed.includes('Config Agent Sync'));
  db.exec('DROP TABLE signal_topics');
  assert.equal(ingestEnvelope(db, envelope('calendar')).rows, 7);
});

test('a read-only connection and the MCP tool read the briefing tables', () => {
  const file = join(tmp(), 'board.db'), db = openDb(file);
  for (const s of ['github', 'calendar']) ingestEnvelope(db, envelope(s));
  const ro = openReadOnly(file);
  try {
    assert.ok(ro.prepare('SELECT COUNT(*) AS n FROM signals').get().n > 0);
    const out = callTool({ db: ro, rw: db }, 'board_signals', { query: 'config agent', source: 'calendar' }).content[0].text;
    assert.match(out, /Config Agent Sync/); assert.doesNotMatch(out, /github/);
    assert.match(callTool({ db: ro, rw: db }, 'board_query', { sql: "SELECT source, COUNT(*) AS n FROM signals GROUP BY source ORDER BY source" }).content[0].text, /calendar/);
  } finally { ro.close(); db.close(); }
});

const INGEST = fileURLToPath(new URL('../bin/briefing-ingest.mjs', import.meta.url));
const run = (args, env = {}) => spawnSync(process.execPath, [INGEST, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

test('the ingest script stores valid envelopes and moves them to ingested/, refuses a bad one with the reason and leaves it, and defaults to the board folder', () => {
  const dir = tmp(), inputs = join(dir, 'briefing-inputs'), dbFile = join(dir, 'board.db');
  mkdirSync(inputs);
  for (const s of ['github', 'calendar']) writeFileSync(join(inputs, s + '.json'), readFileSync(join(INPUTS, s + '.json')));
  writeFileSync(join(inputs, 'jira.json'), JSON.stringify({ ...envelope('jira'), status: 'fine' }));
  writeFileSync(join(inputs, 'slack.json'), '{ not json');
  const r = run([], { BOARD_DIR: dir });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /jira\.json: refused, status must be/); assert.match(r.stderr, /slack\.json: refused, not valid JSON/);
  assert.match(r.stdout, /github\.json: github connected, 15 signals \(15 new\)/);
  assert.deepEqual(readdirSync(inputs).sort(), ['ingested', 'jira.json', 'slack.json']);
  assert.deepEqual(readdirSync(join(inputs, 'ingested')).sort(), ['calendar.json', 'github.json']);
  const db = openDb(dbFile);
  try {
    assert.deepEqual(readInputs(db).github, loadInputsFrom(INPUTS).github);
    assert.equal(readInputs(db).jira.status, 'not_connected', 'nothing of the refused file was stored');
    assert.equal(count(db, 'signals'), 22);
  } finally { db.close(); }
  // Files named on the command line, into a store named with --db, wherever they are.
  const other = join(tmp(), 'other.db'), one = join(tmp(), 'linear.json'); writeFileSync(one, readFileSync(join(INPUTS, 'linear.json')));
  const r2 = run(['--db', other, one]);
  assert.equal(r2.status, 0, r2.stderr); assert.equal(existsSync(one), false); assert.ok(existsSync(join(one, '..', 'ingested', 'linear.json')));
  const o = openDb(other); try { assert.equal(readInputs(o).linear.data.milestones.length, 3); } finally { o.close(); }
  assert.equal(run(['--db', other], { BOARD_DIR: tmp() }).status, 0, 'nothing to ingest is not an error');
});
