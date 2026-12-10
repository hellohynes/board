import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { ingestEnvelope, readInputs, readConnectorRuns, recordConnectorRun } from '../lib/briefing/store.mjs';
import { sourceTable } from '../lib/briefing/inputs.mjs';
import { runConnectors, pollDirect, selectOnOpen } from '../lib/briefing/connectors/index.mjs';
import { startBoard } from '../server.mjs';

const T0 = Date.parse('2026-12-10T15:00:00Z');
const dir = () => mkdtempSync(join(tmpdir(), 'direct-'));
const ev = (id, over = {}) => ({ id, org: 'dialpad', calendar: 'me@dialpad.com', title: 'Sync ' + id, start: '2026-12-10T15:30:00Z', end: '2026-12-10T16:00:00Z', allDay: false,
  attendees: [{ name: 'Me', email: 'me@dialpad.com', responded: 'accepted' }], organizer: { name: 'Ana', email: 'ana@dialpad.com' }, description: '', docs: [], meetingUrl: null, url: null, ...over });
const calEnv = (events, { status = 'connected', listed = events.length, errors = [], orgs = ['dialpad'], at = T0 } = {}) =>
  ({ source: 'calendar', orgs, status, fetchedAt: new Date(at).toISOString(), fetched: { summary: `${events.length} events`, counts: { events: events.length, listed } }, errors, data: status === 'connected' ? { events, ooo: [] } : {} });
const confEnv = mentions => ({ source: 'confluence', orgs: ['dialpad'], status: 'connected', fetchedAt: new Date(T0).toISOString(), fetched: { summary: `${mentions.length} mentions`, counts: { mentions: mentions.length } }, errors: [], data: { mentions } });
const answer = events => ({ text: JSON.stringify({ status: 'connected', errors: [], checked: 3, data: { events, ooo: [] } }), turns: 2, tokens: 1000 });
// The Dialpad login is connected, the Ada one is not: one model run per source.
const loginsOn = async ({ configDir }) => (configDir ? { 'claude.ai Google Calendar': false } : { 'claude.ai Google Calendar': true, 'claude.ai Atlassian MCP': true });
const newDb = () => { const f = join(dir(), 'board.db'); openDb(f).close(); return f; };

// A store, a clock, a counted headless runner and an injected direct fetcher per source.
function rig({ fetchDirect, runClaude = async () => answer([ev('model')]) } = {}) {
  const d = dir(), db = openDb(':memory:');
  let t = T0, model = 0;
  const deps = { now: () => t, mcpStatus: loginsOn, fetchDirect, runClaude: async o => { model += 1; return runClaude(o); } };
  return { d, db, advance: ms => { t += ms; }, model: () => model, run: (only = ['calendar'], extra = {}) => runConnectors({ db, dir: d, only, direct: true, deps, ...extra }), poll: only => pollDirect({ db, dir: d, only, deps }) };
}
const calendarIds = db => (readInputs(db).calendar.data.events || []).map(e => e.id);

test('a direct read stores the snapshot without running a model, writes the ingested copy, and records the path', async () => {
  const r = rig({ fetchDirect: { calendar: async () => calEnv([ev('a'), ev('b')]) } });
  const out = await r.run();
  assert.deepEqual([out.results[0].ok, out.results[0].path], [true, 'direct']);
  assert.equal(r.model(), 0, 'no model run');
  assert.deepEqual(calendarIds(r.db), ['a', 'b']);
  assert.equal(JSON.parse(readFileSync(join(r.d, 'briefing-inputs', 'ingested', 'calendar.json'), 'utf8')).data.events.length, 2);
  const run = readConnectorRuns(r.db).calendar;
  assert.deepEqual([run.path, run.staleSince, run.model], ['direct', null, null]);
  const row = sourceTable(readInputs(r.db), readConnectorRuns(r.db)).find(x => x.source === 'calendar' && x.org === 'dialpad');
  assert.equal(row.path, 'direct');
});

test('when the direct read says the login expired, the headless run takes over for that cycle and the path says so', async () => {
  const r = rig({ fetchDirect: { calendar: async () => calEnv([], { status: 'not_connected', errors: ['calendar dialpad: Google login expired; run: gws auth login'] }) } });
  const out = await r.run();
  assert.deepEqual([out.results.length, out.results[0].ok, out.results[0].path], [1, true, 'connector']);
  assert.equal(r.model(), 1);
  assert.deepEqual(calendarIds(r.db), ['model']);
  assert.equal(readConnectorRuns(r.db).calendar.path, 'connector');
});

test('an expired login does not start a model run while a good snapshot younger than the model window stands; force does', async () => {
  let direct = async () => calEnv([ev('good')]);
  const r = rig({ fetchDirect: { calendar: () => direct() } });
  await r.run();
  direct = async () => calEnv([], { status: 'not_connected', errors: ['expired'] });
  r.advance(10 * 60e3);
  const out = await r.run();
  assert.equal(out.results[0].ok, false); assert.match(out.results[0].skipped, /no model run/);
  assert.equal(r.model(), 0); assert.deepEqual(calendarIds(r.db), ['good'], 'the good snapshot stays');
  assert.equal(readConnectorRuns(r.db).calendar.staleSince, null, 'nothing is recorded as failing');
  r.advance(25 * 60e3); // now older than the 30-minute model window
  assert.equal((await r.run()).results[0].path, 'connector'); assert.equal(r.model(), 1);
  r.advance(60e3); direct = async () => calEnv([], { status: 'not_connected', errors: ['expired'] });
  await r.run(['calendar'], { force: true }); assert.equal(r.model(), 2, 'force runs the model');
});

test('a failed or empty direct read never replaces a good snapshot and never falls back to a model run; the failure is recorded from the first attempt', async () => {
  let reply = async () => calEnv([ev('good')]);
  const r = rig({ fetchDirect: { calendar: () => reply() } });
  await r.run();
  for (const [bad, why] of [[async () => calEnv([], { status: 'error', errors: ['calendar dialpad: gws timed out'] }), /timed out/], [async () => calEnv([], { listed: 0 }), /empty/], [async () => { throw new Error('crashed'); }, /crashed/]]) {
    reply = bad; r.advance(60e3);
    const out = await r.run();
    assert.equal(out.results[0].ok, false); assert.match(out.results[0].error, why);
  }
  assert.equal(r.model(), 0);
  assert.deepEqual(calendarIds(r.db), ['good']);
  const run = readConnectorRuns(r.db).calendar;
  assert.equal(run.staleSince, new Date(T0 + 60e3).toISOString()); assert.equal(run.path, 'direct');
  reply = async () => calEnv([ev('fresh')]); r.advance(60e3);
  await r.run(); assert.deepEqual(calendarIds(r.db), ['fresh']); assert.equal(readConnectorRuns(r.db).calendar.staleSince, null);
});

test('a direct read of one org keeps the other org\'s events in the snapshot', async () => {
  const r = rig({ fetchDirect: { calendar: async () => calEnv([ev('dp')]) } });
  ingestEnvelope(r.db, calEnv([ev('dp-old'), ev('ada-1', { org: 'ada' })], { orgs: ['dialpad', 'ada'], at: T0 - 3600e3 }));
  await r.run();
  const env = readInputs(r.db).calendar;
  assert.deepEqual(env.data.events.map(e => [e.id, e.org]), [['dp', 'dialpad'], ['ada-1', 'ada']]);
  assert.deepEqual(env.orgs.sort(), ['ada', 'dialpad']);
});

test('direct sources run before the lock: a held lock does not stop them, only the model run', async () => {
  const r = rig({ fetchDirect: { calendar: async () => calEnv([ev('a')]) } });
  const lockFile = join(r.d, 'briefing-inputs', '.connectors.lock');
  const { takeLock } = await import('../lib/briefing/connectors/index.mjs');
  const release = takeLock(lockFile);
  const out = await r.run(['calendar', 'slack']);
  assert.equal(out.skipped, 'locked'); assert.equal(out.results[0].source, 'calendar'); assert.equal(out.results[0].ok, true);
  assert.deepEqual(calendarIds(r.db), ['a']); assert.equal(r.model(), 0);
  release();
});

test('the poll reads without a lock or a model, records only successes, and a failing poll leaves the retry timing of the on-open refresh alone', async () => {
  let n = 0;
  const r = rig({ fetchDirect: { calendar: async () => (++n === 2 ? calEnv([], { status: 'error', errors: ['calendar dialpad: down'] }) : calEnv([ev('p' + n)])), confluence: async () => confEnv([]) } });
  const first = await r.poll(['calendar']);
  assert.deepEqual([first[0].ok, first[0].path], [true, 'direct']); assert.deepEqual(calendarIds(r.db), ['p1']);
  const lastOk = readConnectorRuns(r.db).calendar.lastOkAt;
  r.advance(120e3);
  const second = await r.poll(['calendar']);
  assert.equal(second[0].ok, false);
  assert.deepEqual(calendarIds(r.db), ['p1'], 'the failed poll kept the snapshot');
  const run = readConnectorRuns(r.db).calendar;
  assert.deepEqual([run.lastOkAt, run.staleSince, run.lastAttemptAt], [lastOk, null, lastOk], 'the failure was not recorded');
  assert.equal(r.model(), 0);
  await r.poll(['confluence']); assert.equal(readConnectorRuns(r.db).confluence.path, 'direct');
});

test('on open, a direct source is wanted after a couple of minutes, not after the model window', async () => {
  const db = openDb(':memory:');
  recordConnectorRun(db, 'calendar', { at: T0 - 3 * 60e3, ok: true, path: 'direct' });
  recordConnectorRun(db, 'confluence', { at: T0 - 3 * 60e3, ok: true, path: 'direct' });
  assert.deepEqual(selectOnOpen(db, T0, { only: ['calendar', 'confluence'] }), [], 'the model windows (30 min, 6 h) have not passed');
  assert.deepEqual(selectOnOpen(db, T0, { only: ['calendar', 'confluence'], direct: true }), ['calendar'], 'calendar is older than its 60 s direct window; confluence has 5 min');
});

test('an older connector_runs table gets the path column when the store opens', () => {
  const file = join(dir(), 'old.db');
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE connector_runs (source TEXT PRIMARY KEY, last_attempt_at TEXT NOT NULL, last_ok_at TEXT, stale_since TEXT, error TEXT, duration_ms INTEGER, records INTEGER, model TEXT, turns INTEGER, tokens INTEGER)');
  old.prepare("INSERT INTO connector_runs (source, last_attempt_at, last_ok_at) VALUES ('slack', '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z')").run();
  old.close();
  const db = openDb(file);
  assert.equal(readConnectorRuns(db).slack.path, null, 'the old row survives');
  recordConnectorRun(db, 'calendar', { at: T0, ok: true, path: 'direct' });
  assert.equal(readConnectorRuns(db).calendar.path, 'direct');
  db.close();
});

test('the server poll gets the store, runs each source on its own timer without overlapping itself, never delays the other paths, and stops on close', async () => {
  let running = 0, overlaps = 0, calls = 0, other = 0;
  const board = dir();
  const srv = await startBoard({ port: 0, dir: board, sessions: dir(), streamsDir: dir(), noDerive: true, noBuild: true, noScribe: true, db: newDb(),
    briefingRefresh: async () => { other += 1; }, briefingRefreshMs: 15,
    directPollSources: [{ source: 'calendar', everyMs: 10, firstMs: 5 }],
    directPoll: async ({ db, dir: d, only }) => { assert.ok(db && d); assert.deepEqual(only, ['calendar']); running += 1; calls += 1; if (running > 1) overlaps += 1; await new Promise(ok => setTimeout(ok, 50)); running -= 1; } });
  for (let i = 0; i < 80 && calls < 2; i += 1) await new Promise(ok => setTimeout(ok, 25));
  await srv.close();
  assert.ok(calls >= 2, `ran ${calls} times`); assert.equal(overlaps, 0); assert.ok(other >= 3, `the 15 ms path still ran ${other} times meanwhile`);
  const stopped = calls; await new Promise(ok => setTimeout(ok, 120)); assert.equal(calls, stopped, 'closing the server stops it');
  const quiet = await startBoard({ port: 0, dir: dir(), sessions: dir(), streamsDir: dir(), noDerive: true, noBuild: true, noScribe: true, db: newDb() });
  await new Promise(ok => setTimeout(ok, 60)); await quiet.close();
  assert.equal(calls, stopped, 'off when not given');
});
