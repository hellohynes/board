import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { readInputs, readConnectorRuns } from '../lib/briefing/store.mjs';
import { sourceTable } from '../lib/briefing/inputs.mjs';
import { runConnectors, dueSources, takeLock, CONNECTORS } from '../lib/briefing/connectors/index.mjs';
import { runClaude, mcpStatus } from '../lib/briefing/connectors/claude.mjs';
import { nyMidnight } from '../lib/briefing/connectors/common.mjs';
import { writeWords } from '../lib/briefing/connectors/tools.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'connectors-'));
const T0 = Date.parse('2026-12-10T15:00:00Z');
const connectedAll = async () => Object.fromEntries(['claude.ai Google Calendar', 'claude.ai Slack', 'claude.ai Google Drive', 'claude.ai Atlassian MCP', 'claude.ai Gmail'].map(n => [n, true]));
const adaOff = async ({ configDir }) => (configDir ? { 'claude.ai Google Calendar': false, 'claude.ai Slack': false } : connectedAll());

const event = (over = {}) => ({ id: 'e1', calendar: 'me@dialpad.com', title: 'Config Agent sync', start: '2026-12-10T15:30:00Z', end: '2026-12-10T16:00:00Z', allDay: false,
  attendees: [{ name: 'Ana', email: 'ana@dialpad.com', responded: 'accepted' }, { name: 'Me', email: 'me@dialpad.com', responded: 'accepted' }], organizer: { name: 'Ana', email: 'ana@dialpad.com' }, description: '', docs: [], meetingUrl: null, url: null, ...over });
const answer = (data, extra = {}) => ({ text: '```json\n' + JSON.stringify({ status: 'connected', errors: [], checked: 3, data, ...extra }) + '\n```', turns: 2, tokens: 1000 });
const calendarAnswer = (events = [event()]) => answer({ events, ooo: [] }, { checked: events.length + 2 });

// A refresh against a temp store with injected claude and mcp checks; `clock` moves between calls.
function rig({ runClaude: rc, mcpStatus: mc = adaOff } = {}) {
  const d = dir(), db = openDb(':memory:');
  let t = T0;
  const calls = [];
  const deps = { now: () => t, mcpStatus: mc, runClaude: async o => { calls.push(o); return rc(o); } };
  return { d, db, calls, advance: ms => { t += ms; }, run: (only = ['calendar']) => runConnectors({ db, dir: d, only, deps }) };
}

test('a good answer is validated, stamped by code, ingested and written next to the other envelopes; the Ada login that is not connected is said so', async () => {
  const r = rig({ runClaude: async () => calendarAnswer([event({ org: 'ada' })]) });
  const out = await r.run();
  assert.equal(out.results[0].ok, true);
  assert.equal(r.calls.length, 1, 'the login that is not connected is never run');
  const env = readInputs(r.db).calendar;
  assert.equal(env.status, 'connected'); assert.deepEqual(env.orgs, ['dialpad']);
  assert.equal(env.fetchedAt, new Date(T0).toISOString(), 'the time comes from the clock, not the model');
  assert.equal(env.data.events[0].org, 'dialpad', 'a wrong org from the model is overwritten');
  assert.ok(env.errors.some(e => /calendar ada: not connected/.test(e)));
  assert.equal(JSON.parse(readFileSync(join(r.d, 'briefing-inputs', 'ingested', 'calendar.json'), 'utf8')).source, 'calendar');
  const row = sourceTable(readInputs(r.db), readConnectorRuns(r.db)).find(x => x.source === 'calendar' && x.org === 'dialpad');
  assert.equal(row.staleSince, null); assert.ok(row.lastAttemptAt);
});

test('both logins connected: records of each org are merged into one snapshot', async () => {
  const r = rig({ mcpStatus: connectedAll, runClaude: async o => calendarAnswer([event({ id: o.configDir ? 'ada-ev' : 'dp-ev' })]) });
  await r.run();
  const env = readInputs(r.db).calendar;
  assert.deepEqual(env.orgs.sort(), ['ada', 'dialpad']);
  assert.deepEqual(env.data.events.map(e => [e.id, e.org]).sort(), [['ada-ev', 'ada'], ['dp-ev', 'dialpad']]);
});

test('a login whose preflight passes but whose tools the model could not load is recorded as not connected, never guessed', async () => {
  const r = rig({ mcpStatus: connectedAll, runClaude: async o => (o.configDir ? { text: JSON.stringify({ status: 'not_connected', errors: ['needs authorization'], checked: 0, data: {} }) } : calendarAnswer()) });
  await r.run();
  const env = readInputs(r.db).calendar;
  assert.deepEqual(env.orgs, ['dialpad']); assert.ok(env.errors.some(e => /calendar ada: not connected: needs authorization/.test(e)));
});

test('when no login is connected the stored snapshot says not_connected with no data', async () => {
  const r = rig({ mcpStatus: async () => ({ 'claude.ai Google Calendar': false }), runClaude: async () => assert.fail('nothing to run') });
  const out = await r.run();
  assert.equal(out.results[0].ok, true);
  const env = readInputs(r.db).calendar;
  assert.equal(env.status, 'not_connected'); assert.deepEqual(env.data, {});
});

test('a failed, timed-out, malformed or empty run keeps the last good snapshot and records the error; stale-since holds until a good run', async () => {
  let mode = 'good';
  const bad = {
    crash: () => { throw new Error('claude exited 1 without a JSON result'); },
    timeout: () => { throw new Error('timed out after 240 s'); },
    notjson: () => ({ text: 'Sorry, I could not do that.' }),
    malformed: () => calendarAnswer([event({ start: 'not a date' })]),
    declinedUnknown: () => calendarAnswer([event({ attendees: [{ name: 'Me', email: 'me@dialpad.com', responded: 'maybe' }] })]),
    empty: () => answer({ events: [], ooo: [] }, { checked: 0 }),
    modelError: () => ({ text: JSON.stringify({ status: 'error', errors: ['quota'], checked: 0, data: {} }) }),
  };
  const r = rig({ runClaude: async () => (mode === 'good' ? calendarAnswer() : bad[mode]()) });
  await r.run();
  const good = JSON.stringify(readInputs(r.db).calendar);
  let firstFail = null;
  for (const m of Object.keys(bad)) {
    r.advance(60e3); mode = m;
    const out = await r.run();
    assert.equal(out.results[0].ok, false, m);
    assert.equal(JSON.stringify(readInputs(r.db).calendar), good, `${m}: the last good snapshot is untouched`);
    const run = readConnectorRuns(r.db).calendar;
    assert.ok(run.error, m);
    firstFail ||= run.staleSince;
    assert.equal(run.staleSince, firstFail, `${m}: stale since stays at the first failed attempt`);
  }
  assert.equal(firstFail, new Date(T0 + 60e3).toISOString());
  assert.match(readConnectorRuns(r.db).calendar.error, /quota/);
  r.advance(60e3); mode = 'good'; await r.run();
  assert.equal(readConnectorRuns(r.db).calendar.staleSince, null); assert.equal(readConnectorRuns(r.db).calendar.error, null);
});

test('a source with nothing to report is stored when the run did look (checked > 0), and refused when it looked at nothing', async () => {
  const r = rig({ runClaude: async () => answer({ mentions: [] }, { checked: 4 }) });
  assert.equal((await r.run(['drive'])).results[0].ok, true);
  const r2 = rig({ runClaude: async () => answer({ mentions: [] }, { checked: 0 }) });
  assert.equal((await r2.run(['drive'])).results[0].ok, false);
  assert.equal(readInputs(r2.db).drive.status, 'not_connected', 'nothing was ever stored');
});

test('a dry run writes the envelope to the output folder and touches neither the store nor briefing-inputs', async () => {
  const d = dir(), out = dir(), db = openDb(':memory:');
  const r = await runConnectors({ db, dir: d, only: ['calendar'], dryRun: true, out, deps: { now: () => T0, mcpStatus: adaOff, runClaude: async () => calendarAnswer() } });
  assert.equal(r.results[0].ok, true);
  assert.equal(JSON.parse(readFileSync(join(out, 'calendar.json'), 'utf8')).data.events.length, 1);
  assert.equal(readInputs(db).calendar.status, 'not_connected'); assert.deepEqual(readConnectorRuns(db), {});
  assert.equal(existsSync(join(d, 'briefing-inputs')), false);
});

test('one refresh at a time: a second run while the first is in progress is skipped; a dead owner’s lock is taken over', async () => {
  let release; const gate = new Promise(ok => { release = ok; });
  const r = rig({ runClaude: async () => { await gate; return calendarAnswer(); } });
  const first = r.run();
  await new Promise(ok => setTimeout(ok, 20));
  assert.deepEqual(await r.run(), { skipped: 'locked' });
  release(); assert.equal((await first).results[0].ok, true);
  assert.equal((await r.run()).results[0].ok, true, 'the lock is released afterwards');
  const lock = join(dir(), '.lock');
  writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() }));
  const got = takeLock(lock); assert.ok(got, 'a lock held by a process that is gone is taken over'); got();
});

test('dueSources: never tried is due; each source waits its own interval', async () => {
  const r = rig({ runClaude: async () => calendarAnswer() });
  assert.deepEqual(dueSources(r.db, T0, ['calendar', 'drive']), ['calendar', 'drive']);
  await r.run();
  assert.deepEqual(dueSources(r.db, T0 + 10 * 60e3, ['calendar', 'drive']), ['drive']);
  assert.deepEqual(dueSources(r.db, T0 + 31 * 60e3, ['calendar']), ['calendar']);
});

test('read-only: no allowed tool changes anything, and every connector names its write tools in the deny list', () => {
  for (const [name, def] of Object.entries(CONNECTORS)) {
    assert.ok(def.tools.allow.length, name);
    for (const t of def.tools.allow) assert.deepEqual(writeWords(t), [], `${name} allows ${t}`);
    assert.ok(def.tools.deny.length >= 5, name);
    for (const t of def.tools.deny) assert.ok(!def.tools.allow.includes(t), `${name} both allows and denies ${t}`);
  }
  const deny = n => CONNECTORS[n].tools.deny.join(' ');
  assert.match(deny('slack'), /slack_send_message\b/); assert.match(deny('calendar'), /respond_to_event/); assert.match(deny('calendar'), /create_event/);
  assert.match(deny('transcripts'), /send_message/); assert.match(deny('confluence'), /executeWrite/); assert.match(deny('drive'), /share_file/);
});

// A fake child process for the runner: records args, env and stdin; answers with stdout or never closes.
function fakeSpawn({ stdout = '', code = 0, hang = false } = {}) {
  const seen = {};
  const spawnImpl = (bin, args, o) => {
    const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    c.stdin = { on() {}, end(s) { seen.input = s; } };
    seen.kills = [];
    c.kill = sig => { seen.kills.push(sig); if (hang && sig === 'SIGKILL') c.emit('close', null); };
    Object.assign(seen, { bin, args, env: o.env, cwd: o.cwd });
    if (!hang) setImmediate(() => { c.stdout.emit('data', stdout); c.emit('close', code); });
    return c;
  };
  return { spawnImpl, seen };
}
const result = { result: '{"status":"connected"}', num_turns: 3, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 } };

test('the runner starts claude read-only from a neutral folder, prompt on stdin, the right login, and returns text and usage', async () => {
  const f = fakeSpawn({ stdout: JSON.stringify(result) });
  const base = { CLAUDE_CONFIG_DIR: '/leak', PATH: '/bin' };
  const r = await runClaude({ prompt: 'PROMPT-TEXT', model: 'haiku', allow: ['mcp__a__read'], deny: ['mcp__a__send'], timeoutMs: 5000, configDir: null, spawnImpl: f.spawnImpl, bin: 'claude', env: base });
  assert.equal(r.text, '{"status":"connected"}'); assert.equal(r.turns, 3); assert.equal(r.tokens, 115);
  const a = f.seen.args;
  assert.equal(a[a.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(a[a.indexOf('--tools') + 1], '', 'no built-in tools');
  assert.equal(a[a.indexOf('--allowedTools') + 1], 'mcp__a__read'); assert.equal(a[a.indexOf('--disallowedTools') + 1], 'mcp__a__send');
  assert.ok(!a.includes('PROMPT-TEXT') && f.seen.input === 'PROMPT-TEXT', 'the prompt is not an argument');
  assert.equal(f.seen.cwd, tmpdir()); assert.equal(f.seen.env.CLAUDE_CONFIG_DIR, undefined, 'the default login drops a stray override');
  const f2 = fakeSpawn({ stdout: JSON.stringify(result) });
  await runClaude({ prompt: 'p', model: 'haiku', allow: ['x'], deny: ['y'], timeoutMs: 5000, configDir: '~/.claude-ada', spawnImpl: f2.spawnImpl, bin: 'claude', env: base });
  assert.match(f2.seen.env.CLAUDE_CONFIG_DIR, /\/\.claude-ada$/); assert.ok(!f2.seen.env.CLAUDE_CONFIG_DIR.startsWith('~'));
});

test('the runner kills a hung process at the timeout and reports an error answer or a non-JSON exit instead of text', async () => {
  const hung = fakeSpawn({ hang: true });
  await assert.rejects(runClaude({ prompt: 'p', model: 'haiku', allow: ['x'], deny: ['y'], timeoutMs: 30, killGraceMs: 10, spawnImpl: hung.spawnImpl, bin: 'claude' }), /timed out/);
  assert.deepEqual(hung.seen.kills, ['SIGTERM', 'SIGKILL']);
  const err = fakeSpawn({ stdout: JSON.stringify({ is_error: true, subtype: 'error_max_budget_usd', result: '' }) });
  await assert.rejects(runClaude({ prompt: 'p', model: 'haiku', allow: ['x'], deny: ['y'], timeoutMs: 1000, spawnImpl: err.spawnImpl, bin: 'claude' }), /error_max_budget_usd/);
  const junk = fakeSpawn({ stdout: 'oops', code: 1 });
  await assert.rejects(runClaude({ prompt: 'p', model: 'haiku', allow: ['x'], deny: ['y'], timeoutMs: 1000, spawnImpl: junk.spawnImpl, bin: 'claude' }), /without a JSON result/);
});

test('mcpStatus reads which claude.ai connectors are connected and refuses an empty listing', async () => {
  const listing = 'Checking MCP server health…\n\nclaude.ai Slack: https://mcp.slack.com/mcp - ✔ Connected\nclaude.ai Google Calendar: https://calendarmcp.googleapis.com/mcp/v1 - ! Needs authentication\nclaude.ai Gmail: https://x/mcp - ✗ Failed to connect\n';
  assert.deepEqual(await mcpStatus({ spawnImpl: fakeSpawn({ stdout: listing }).spawnImpl, bin: 'claude' }), { 'claude.ai Slack': true, 'claude.ai Google Calendar': false, 'claude.ai Gmail': false });
  await assert.rejects(mcpStatus({ spawnImpl: fakeSpawn({ stdout: '' }).spawnImpl, bin: 'claude' }), /no server list/);
});

test('the calendar window is New York midnight to midnight, also across a daylight-saving change', () => {
  assert.equal(nyMidnight(Date.parse('2026-12-10T15:00:00Z'), 0), '2026-12-10T05:00:00.000Z');
  assert.equal(nyMidnight(Date.parse('2026-03-07T15:00:00Z'), 3), '2026-03-10T04:00:00.000Z', 'EST to EDT on 2026-03-08');
  assert.equal(nyMidnight(Date.parse('2026-12-10T02:00:00Z'), 0), '2026-12-09T05:00:00.000Z', 'still the 9th in New York');
});
