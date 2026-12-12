import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STUCK_START_MS, sweepStuckStarts, stuckStarts, cleanScreen } from '../lib/stuckstart.mjs';
import { world, cleanup, restoreEnv } from './spawn-helpers.mjs';

after(() => { cleanup(); restoreEnv(); });

const T0 = new Date('2026-12-12T10:00:00.000Z');
const at = ms => new Date(T0.getTime() + ms);
const MIN = 60000;
const SYSTEM = '{"type":"system","subtype":"hook_started","hook_name":"SessionStart:startup"}\n{"type":"system","subtype":"init","mcp_servers":[]}\n';

function setup() {
  const w = world();
  w.effort('eff1');
  w.hcTerms = [];
  w.hc = { ls: async () => ({ ok: true, terminals: w.hcTerms }), read: async a => ({ ok: true, text: `screen of ${a}\nChoose the text style\n> Dark mode\n` }) };
  w.sweep = (now, o = {}) => sweepStuckStarts(w.db, { now, hc: w.hc, sessions: w.sessions, dir: w.dir, ...o });
  w.cards = () => w.db.prepare("SELECT d.task_id FROM decision_docs d JOIN tasks t ON t.id = d.task_id WHERE d.task_id LIKE '%/stuckstart-%'").all().map(r => r.task_id);
  w.run = (id, { out = SYSTEM, status = 'running', started = T0 } = {}) => {
    const runDir = join(w.root, 'runs', id); mkdirSync(runDir, { recursive: true }); writeFileSync(join(runDir, 'out.jsonl'), out); writeFileSync(join(runDir, 'err.log'), '');
    w.db.prepare("INSERT INTO agent_runs (id, effort_id, profile, cwd, session_id, status, started_at, run_dir) VALUES (?, 'eff1', 'worker', '/x', ?, ?, ?, ?)").run(id, 's-' + id, status, started.toISOString(), runDir);
    return runDir;
  };
  w.agent = (role, address, registered = T0) => Number(w.db.prepare("INSERT INTO agents (role, address, name, registered_at, last_seen_at, status, effort) VALUES (?, ?, 'test', ?, ?, 'active', 'eff1')").run(role, address, registered.toISOString(), registered.toISOString()).lastInsertRowid);
  return w;
}

test('a run that started and works never raises a card, however long it runs', async () => {
  const w = setup();
  w.run('r-0000aaaa', { out: SYSTEM + '{"type":"assistant","message":{"role":"assistant","content":[]}}\n' });
  assert.deepEqual((await w.sweep(at(STUCK_START_MS + MIN))).raised, []);
  assert.deepEqual((await w.sweep(at(5 * 60 * MIN))).raised, []);
  assert.equal(w.cards().length, 0);
});

test('a run that sits at a prompt raises exactly one card at ten minutes, with its screen, and not before', async () => {
  const w = setup();
  const dir = w.run('r-0000bbbb');
  writeFileSync(join(dir, 'err.log'), 'Please log in: https://claude.ai/oauth/authorize?code_challenge=abcDEF123456abcDEF123456abcDEF123456&state=zzz\n');
  assert.deepEqual((await w.sweep(at(STUCK_START_MS - MIN))).raised, [], 'too young');
  const r = await w.sweep(at(STUCK_START_MS + MIN));
  assert.equal(r.raised.length, 1);
  const card = w.db.prepare('SELECT effort_id, title, data FROM tasks WHERE id = ?').get(r.raised[0]);
  assert.equal(card.effort_id, 'eff1'); assert.match(card.title, /run r-0000bbbb/);
  const text = JSON.stringify(JSON.parse(card.data));
  assert.match(text, /system\/init/, 'the stream tail is on the card');
  assert.match(text, /Please log in: https:\/\/claude\.ai\//); assert.doesNotMatch(text, /code_challenge/, 'a login link is cut to its host');
  assert.match(text, /11 minutes/);
  assert.match(text, /last lines of the run's output/i, 'the card says it shows the run output, not a terminal');
  assert.deepEqual((await w.sweep(at(STUCK_START_MS + 5 * MIN))).raised, [], 'not raised again on the next pass');
  assert.equal(w.cards().length, 1);
});

test('the card closes itself when the run moves, and does not come back', async () => {
  const w = setup();
  const dir = w.run('r-0000cccc');
  await w.sweep(at(STUCK_START_MS + MIN));
  assert.equal(w.cards().length, 1);
  appendFileSync(join(dir, 'out.jsonl'), '{"type":"assistant","message":{"role":"assistant","content":[]}}\n');
  const r = await w.sweep(at(STUCK_START_MS + 2 * MIN));
  assert.equal(r.cleared.length, 1); assert.deepEqual(r.raised, []);
  assert.equal(w.cards().length, 0);
  assert.deepEqual((await w.sweep(at(STUCK_START_MS + 3 * MIN))).raised, []);
  assert.equal(w.cards().length, 0);
});

test('a run that ends or is stopped raises nothing, and an open card for it closes', async () => {
  const w = setup();
  w.run('r-0000dddd', { status: 'finished' }); w.run('r-0000eeee', { status: 'stopped' }); w.run('r-0000ffff', { status: 'failed' });
  assert.deepEqual((await w.sweep(at(STUCK_START_MS + MIN))).raised, []);
  w.run('r-00001111');
  await w.sweep(at(STUCK_START_MS + MIN));
  assert.equal(w.cards().length, 1);
  w.db.prepare("UPDATE agent_runs SET status = 'failed' WHERE id = 'r-00001111'").run();
  assert.equal((await w.sweep(at(STUCK_START_MS + 2 * MIN))).cleared.length, 1);
  assert.equal(w.cards().length, 0);
});

test('with Herdr off a spawned run is still checked from its own stream', async () => {
  const w = setup();
  w.run('r-00002222');
  const r = await w.sweep(at(STUCK_START_MS + MIN), { hc: { ls: async () => ({ ok: false, error: 'not running' }), read: async () => { throw new Error('hc must not be called'); } } });
  assert.equal(r.raised.length, 1);
});

test('a terminal registered for a worker that has no turn raises one card with its screen; a working one and a young one do not', async () => {
  const w = setup();
  w.agent('lead:eff1', 't9x'); w.agent('worker', 't9y'); w.agent('lead:other', 't9z', at(8 * MIN));
  w.hcTerms = [{ address: 't9x', state: 'live', turn: 0, status: 'idle' }, { address: 't9y', state: 'live', turn: 4, status: 'working' }, { address: 't9z', state: 'live', turn: 0 }];
  const found = stuckStarts(w.db, { now: at(STUCK_START_MS + MIN), terminals: w.hcTerms });
  assert.deepEqual(found.map(f => f.address), ['t9x']);
  const r = await w.sweep(at(STUCK_START_MS + MIN));
  assert.equal(r.raised.length, 1);
  const text = JSON.stringify(JSON.parse(w.db.prepare('SELECT data FROM tasks WHERE id = ?').get(r.raised[0]).data));
  assert.match(text, /Choose the text style/); assert.match(text, /terminal t9x/); assert.match(text, /hc read, last 40 lines/);
  assert.deepEqual((await w.sweep(at(STUCK_START_MS + 2 * MIN))).raised, []);
  // it starts working: the card closes
  w.hcTerms[0] = { address: 't9x', state: 'live', turn: 1, status: 'working' };
  assert.equal((await w.sweep(at(STUCK_START_MS + 3 * MIN))).cleared.length, 1);
  assert.equal(w.cards().length, 0);
});

test('with Herdr off a terminal card is left alone, not guessed at', async () => {
  const w = setup();
  w.agent('lead:eff1', 't9x'); w.hcTerms = [{ address: 't9x', state: 'live', turn: 0, status: 'idle' }];
  await w.sweep(at(STUCK_START_MS + MIN));
  assert.equal(w.cards().length, 1);
  const off = { ls: async () => ({ ok: false }), read: async () => ({ ok: false }) };
  const r = await w.sweep(at(STUCK_START_MS + 2 * MIN), { hc: off });
  assert.deepEqual(r.cleared, []); assert.equal(w.cards().length, 1);
});

test('the screen is plain: color codes and login links cut, a credential-like string withheld', () => {
  assert.equal(cleanScreen('\u001b[1mHello\u001b[0m https://example.com/a?b=c\n\n'), 'Hello https://example.com/…');
  assert.match(cleanScreen('key sk-abcdefghijklmnopqrstuvwx'), /withheld/);
  assert.equal(cleanScreen('a\nb\nc\nd', 2), 'c\nd');
});

test('board_runs shows whether a run has reached its task, so a batch can launch one and check before the rest', () => {
  const w = setup(), sp = w.spawner();
  w.run('r-00003333'); const done = w.run('r-00004444');
  assert.equal(sp.list({ id: 'r-00003333' }).detail.reachedTask, false);
  appendFileSync(join(done, 'out.jsonl'), '{"type":"assistant","message":{"role":"assistant","content":[]}}\n');
  assert.equal(sp.list({ id: 'r-00004444' }).detail.reachedTask, true);
});
