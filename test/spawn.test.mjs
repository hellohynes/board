import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { callTool } from '../lib/mcp.mjs';
import { messageRows, keysForSession } from '../lib/contract.mjs';
import { stopHookReply } from '../lib/inboxhook.mjs';
import { readSpawnSettings, saveSpawnSettings } from '../lib/spawnsettings.mjs';
import { until, wait, world, settle, cleanup, restoreEnv } from './spawn-helpers.mjs';

after(() => { cleanup(); restoreEnv(); });

const MCP_URL = 'http://127.0.0.1:4999/mcp';
const MCP_FLAGS = dir => ['--mcp-config', join(dir, 'mcp.json'), '--allowedTools', 'mcp__agent-board__check_inbox,mcp__agent-board__send_message'];
// A lead for eff1 holding terminal t100, a repo with a dialpad remote and a worktree of it under the worktree root.
function setup(o = {}) {
  const w = world(o);
  w.effort('eff1'); w.hold('lead:eff1', 't100');
  w.repoDir = w.repo('proj', 'https://github.com/dialpad/proj.git');
  w.cwd = w.worktree(w.repoDir, 'feat-a');
  w.sp = w.spawner({ mcpUrl: () => MCP_URL });
  w.call = (a = {}) => w.sp.spawn({ effort: 'eff1', profile: 'worker', task: 'do the thing', worktree: w.cwd, role: 'lead:eff1', address: 't100', ...a });
  w.rows = () => w.db.prepare('SELECT * FROM agent_runs ORDER BY started_at, rowid').all();
  return w;
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// ---- who may start an agent ----
test('only an active registration of a chief, or of the lead of that effort, may spawn; a refusal starts nothing', async () => {
  const w = setup(); w.hold('lead:other', 't200'); w.effort('other');
  const refused = async (a, re) => { const r = await w.call(a); assert.equal(r.ok, false); assert.match(r.error, re); };
  await refused({ address: 't999' }, /not held by t999/);                       // right role, someone else's terminal
  await refused({ role: 'lead:other', address: 't200' }, /only start agents for its own effort/); // a lead of another effort
  await refused({ role: 'lead:ghost', address: 't1' }, /not held/);              // a role nobody holds
  await refused({ role: 'worker', address: 't100' }, /role must be/);            // a worker is not a spawner
  w.db.prepare("UPDATE agents SET status = 'gone' WHERE role = 'lead:eff1'").run();
  await refused({}, /not held by t100/);                                         // a released registration no longer counts
  assert.equal(w.rows().length, 0); assert.equal(w.fake.calls().length, 0);
  const chief = await w.call({ role: 'chief:dialpad', address: 't1' });          // the seeded chief holds t1
  assert.equal(chief.ok, true, chief.error);
  await settle(w.sp, w.db, chief.id);
});

// ---- the command is built from the profile; the task goes on stdin; the environment is explicit ----
test('each profile makes exactly its argv; the task is on stdin and in no argument; no free command is accepted', async () => {
  const w = setup();
  const want = {
    worker: ['--model', 'claude-sonnet-5-5'],
    'worker-light': ['--model', 'claude-haiku-5-5', '--effort', 'low'],
    'worker-review': ['--model', 'claude-opus-5-5', '--effort', 'high'],
  };
  const task = 'refactor $(touch pwned) "quoted" `tick` ; rm -rf x';
  for (const profile of Object.keys(want)) {
    const r = await w.call({ profile, task, command: 'rm -rf /', args: ['--dangerously-skip-permissions'] });
    assert.equal(r.ok, true, r.error);
    await settle(w.sp, w.db, r.id);
    const c = w.fake.calls().find(x => x.argv.includes(r.session));
    assert.deepEqual(c.argv, [...want[profile], '-p', '--output-format', 'stream-json', '--verbose', '--session-id', r.session, ...MCP_FLAGS(r.runDir)]);
    assert.ok(c.stdin.trimEnd().endsWith('\n' + task), 'the task text comes through unchanged, after the board preamble');
    assert.ok(!c.argv.some(a => a.includes('pwned') || a.includes('quoted')), 'the task is never an argument');
    assert.equal(c.pwd, w.cwd);
  }
  assert.equal(existsSync(join(w.cwd, 'pwned')), false, 'the task text was never run by a shell');
  assert.match((await w.call({ profile: 'stream-lead' })).error, /stream-lead is not spawnable/);
  assert.match((await w.call({ profile: 'bash -c evil' })).error, /profile must be/);
  assert.match((await w.call({ task: 'token ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6' })).error, /credential/);
  assert.equal(w.rows().length, 3);
});

test('the process gets only PATH, HOME, USER, TMPDIR, LANG and the login folder; nothing from the board or Herdr is inherited', async () => {
  const w = setup();
  Object.assign(process.env, { HC_TERMINAL_ID: 'tleak', HC_TERMINAL: 'tleak', HC_BIN: '/x/hc', CLAUDE_CODE_SESSION: 'leak', GH_TOKEN: 'leaktoken', ANTHROPIC_API_KEY: 'leakkey', CLAUDE_CONFIG_DIR: '/wrong' });
  try {
    const r = await w.call(); assert.equal(r.ok, true, r.error);
    await settle(w.sp, w.db, r.id);
    const env = w.fake.calls()[0].env;
    for (const k of ['HC_TERMINAL_ID', 'HC_TERMINAL', 'HC_BIN', 'CLAUDE_CODE_SESSION', 'GH_TOKEN', 'ANTHROPIC_API_KEY', 'BOARD_DIR', 'CLAUDE_BIN', 'GIT_AUTHOR_NAME']) assert.equal(k in env, false, `${k} must not be inherited`);
    assert.deepEqual(Object.keys(env).filter(k => !['PWD', 'SHLVL', '_', 'OLDPWD'].includes(k)).sort(), ['HOME', 'LANG', 'PATH', 'TMPDIR', 'USER']);
    assert.equal(env.CLAUDE_CONFIG_DIR, undefined, 'the default login sets no config dir: an explicit ~/.claude reads a different Keychain entry');
    assert.equal(env.HOME, w.home);
    assert.equal(env.PATH, [`${w.home}/.local/bin`, `${w.home}/.local/share/fnm/aliases/default/bin`, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'));
    // PATH is a setting
    assert.equal(saveSpawnSettings(w.db, { path: '/opt/x/bin:/usr/bin:/bin' }, { env: process.env, home: w.home }).settings.path, '/opt/x/bin:/usr/bin:/bin');
    const r2 = await w.call(); await settle(w.sp, w.db, r2.id);
    assert.equal(w.fake.calls().find(c => c.argv.includes(r2.session)).env.PATH, '/opt/x/bin:/usr/bin:/bin');
  } finally { for (const k of ['HC_TERMINAL_ID', 'HC_TERMINAL', 'HC_BIN', 'CLAUDE_CODE_SESSION', 'GH_TOKEN', 'ANTHROPIC_API_KEY']) delete process.env[k]; delete process.env.CLAUDE_CONFIG_DIR; }
});

// ---- detached, and a board restart loses nothing ----
test('a run is its own process group, and a new spawner (a board restart) records an exit that happened while nobody watched', async () => {
  const w = setup();
  const r = await w.call({ task: 'FAKE:sleep=1' }); assert.equal(r.ok, true, r.error);
  const pgid = Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(r.pid)], { encoding: 'utf8' }).trim());
  assert.equal(pgid, r.pid, 'detached: the run leads its own process group');
  assert.equal(w.db.prepare('SELECT status FROM agent_runs WHERE id = ?').get(r.id).status, 'running');
  await until(() => existsSync(join(r.runDir, 'exit')));  // finished with nobody watching
  assert.equal(w.db.prepare('SELECT status FROM agent_runs WHERE id = ?').get(r.id).status, 'running', 'the first spawner never looked');
  const restarted = w.spawner();                           // the board came back
  const done = await settle(restarted, w.db, r.id);
  assert.deepEqual([done.status, done.exit_code], ['finished', 0]);
  assert.match(done.result, /FAKE DONE/);
});

test('a process that vanishes without an exit file is a failed run, not a running one', async () => {
  const w = setup();
  const r = await w.call({ task: 'FAKE:sleep=20' });
  process.kill(-r.pid, 'SIGKILL');                         // the wrapper dies too, so no exit file is written
  const done = await settle(w.sp, w.db, r.id);
  assert.equal(done.status, 'failed'); assert.match(done.note, /without writing an exit code/);
});

// A process that is not the run's, living in its own group, standing where a reused pid would be.
const stranger = () => { const c = nodeSpawn('sleep', ['60'], { detached: true, stdio: 'ignore' }); c.unref(); return c.pid; };

test('a pid that now belongs to another process is never signalled: the time cap and stop_agent leave it alone and the run is recorded as ended', async () => {
  const w = setup();
  saveSpawnSettings(w.db, { run_minutes: 5 }, { env: process.env, home: w.home });
  const r = await w.call({ task: 'FAKE:sleep=20' });
  const row = w.db.prepare('SELECT pid_start, pid_command FROM agent_runs WHERE id = ?').get(r.id);
  assert.ok(row.pid_start && /\S/.test(row.pid_start), 'the start time is recorded with the pid');
  assert.ok(row.pid_command.includes(r.runDir), 'so is the command line (the wrapper of this run folder)');
  process.kill(-r.pid, 'SIGKILL');                                     // the run dies without an exit file, as after a reboot
  const other = stranger();
  try {
    w.db.prepare('UPDATE agent_runs SET pid = ?, started_at = ? WHERE id = ?').run(other, new Date(Date.now() - 6 * 60000).toISOString(), r.id);
    await w.sp.tick();
    assert.equal(alive(other), true, 'the unrelated process was not killed at the cap');
    const done = w.db.prepare('SELECT * FROM agent_runs WHERE id = ?').get(r.id);
    assert.equal(done.status, 'failed'); assert.match(done.note, /without writing an exit code/);
    assert.equal(alive(other), true);
    // the same for stop_agent on a run whose pid was reused
    const r2 = await w.call({ task: 'FAKE:sleep=20' });
    process.kill(-r2.pid, 'SIGKILL');
    w.db.prepare('UPDATE agent_runs SET pid = ? WHERE id = ?').run(other, r2.id);
    const s = await w.sp.stop({ id: r2.id, role: 'lead:eff1', address: 't100' });
    assert.equal(s.ok, false); assert.match(s.error, /already failed/);
    await wait(500);
    assert.equal(alive(other), true, 'stop_agent did not kill it either');
  } finally { try { process.kill(-other, 'SIGKILL'); } catch { /* gone */ } }
});

// ---- the board's MCP for a worker ----
test('a worker is given the board MCP through its own config file in the run folder, and only the two messaging tools are pre-approved', async () => {
  const w = setup();
  const r = await w.call(); await settle(w.sp, w.db, r.id);
  assert.deepEqual(JSON.parse(readFileSync(join(r.runDir, 'mcp.json'), 'utf8')), { mcpServers: { 'agent-board': { type: 'http', url: MCP_URL } } });
  const argv = w.fake.calls().find(c => c.argv.includes(r.session)).argv;
  assert.deepEqual(argv.slice(argv.indexOf('--mcp-config')), MCP_FLAGS(r.runDir));
  assert.ok(!argv.includes('--strict-mcp-config'), 'the login\'s own MCP servers still load');
  assert.ok(!argv.some(a => /dangerously|permission-mode|settings/.test(a)), 'no settings or permission override');
  assert.match(readFileSync(join(r.runDir, 'task.txt'), 'utf8'), /MCP server \(agent-board\) is connected/);
});

test('with no board address known, the run gets no MCP flags and its preamble says plainly that the board tools are not there', async () => {
  const w = setup();
  const sp = w.spawner({ mcpUrl: () => null });
  const r = await sp.spawn({ effort: 'eff1', profile: 'worker', task: 'do the thing', worktree: w.cwd, role: 'lead:eff1', address: 't100' });
  assert.equal(r.ok, true, r.error); await settle(sp, w.db, r.id);
  const argv = w.fake.calls().find(c => c.argv.includes(r.session)).argv;
  assert.ok(!argv.includes('--mcp-config') && !argv.includes('--allowedTools'));
  assert.equal(existsSync(join(r.runDir, 'mcp.json')), false);
  const text = readFileSync(join(r.runDir, 'task.txt'), 'utf8');
  assert.doesNotMatch(text, /is connected/); assert.match(text, /not connected/);
  assert.doesNotMatch(text.split('\n---\n')[0], /call send_message|check_inbox/);
  assert.ok(text.includes('final reply is sent to lead:eff1'), 'it is still told how its result gets back');
});

test('a run whose init says agent-board did not connect is noted, so the preamble\'s promise is checked after the fact', async () => {
  const w = setup();
  const bad = await w.call({ task: 'FAKE:mcpfail' }); const row = await settle(w.sp, w.db, bad.id);
  assert.match(row.note || '', /agent-board MCP was not connected \(failed\)/);
  const good = await w.call(); const ok = await settle(w.sp, w.db, good.id);
  assert.equal(ok.note, null);
});

// ---- a run is an agent on the board ----
test('a spawned run is an agent on the board with its role, effort and session; it is live while it runs and gone when it ends', async () => {
  const w = setup();
  const tool = async (name, args) => { const r = await callTool({ db: w.db, store: true, dir: w.dir, sessions: w.sessions, spawner: w.sp }, name, args); return r.content[0].text; };
  const r = await w.call({ task: 'FAKE:sleep=2' }); assert.equal(r.ok, true, r.error);
  const a = w.db.prepare('SELECT * FROM agents WHERE role = ?').get(`run:${r.id}`);
  assert.ok(a, 'an agents row for the run');
  assert.deepEqual([a.address, a.session, a.effort, a.status], [`run:${r.id}`, r.session, 'eff1', 'active']);
  assert.match(await tool('board_agents', {}), new RegExp(`run:${r.id} · run:${r.id} · active · live · worker eff1`));
  await settle(w.sp, w.db, r.id);
  assert.equal(w.db.prepare('SELECT status FROM agents WHERE role = ?').get(`run:${r.id}`).status, 'gone');
  assert.doesNotMatch(await tool('board_agents', {}), new RegExp(`run:${r.id}`));
  assert.match(await tool('board_agents', { all: true }), new RegExp(`run:${r.id} · run:${r.id} · gone`));
});

test('the worker is told its run id, its session, who started it and how to reply; the task follows unchanged', async () => {
  const w = setup();
  const r = await w.call({ task: 'summarize the repo' }); await settle(w.sp, w.db, r.id);
  const sent = readFileSync(join(r.runDir, 'task.txt'), 'utf8');
  const [preamble, ...rest] = sent.split('\n---\n');
  assert.equal(rest.join('\n---\n').trim(), 'summarize the repo');
  for (const want of [r.id, r.session, 'lead:eff1', 'eff1', 'send_message', 'check_inbox']) assert.ok(preamble.includes(want), `the preamble names ${want}`);
  assert.ok(preamble.includes(`from="run:${r.id}"`) || preamble.includes(`from run:${r.id}`), 'and how to sign a reply');
  assert.equal(w.db.prepare('SELECT summary FROM agent_runs WHERE id = ?').get(r.id).summary, 'summarize the repo', 'the summary is the task, not the preamble');
});

test('check_inbox reads run:<id> by the run id, the way a worker that does not know its address would', async () => {
  const w = setup();
  const r = await w.call({ task: 'FAKE:sleep=5' });
  await w.sp.sendToRun({ to: `run:${r.id}`, text: 'use the second file', from: 'lead:eff1' });
  const got = await callTool({ db: w.db, store: true, dir: w.dir, sessions: w.sessions, spawner: w.sp }, 'check_inbox', { run: r.id });
  assert.match(got.content[0].text, /^1 message/); assert.match(got.content[0].text, /use the second file/);
  assert.equal(messageRows(w.db, [`run:${r.id}`]).length, 0);
  const bad = await callTool({ db: w.db, store: true, dir: w.dir, sessions: w.sessions, spawner: w.sp }, 'check_inbox', { run: 'not-a-run' });
  assert.equal(bad.isError, true);
  await w.sp.stop({ id: r.id, role: 'lead:eff1', address: 't100' });
});

test('a worker that just had a message from its Stop hook does not get the same one again from check_inbox run=<id>', async () => {
  const w = setup();
  const r = await w.call({ task: 'FAKE:sleep=5' });
  await w.sp.sendToRun({ to: `run:${r.id}`, text: 'only once please', from: 'lead:eff1' });
  assert.match(stopHookReply(w.db, { address: '', session: r.session }).reason, /only once please/);
  const call = args => callTool({ db: w.db, store: true, dir: w.dir, sessions: w.sessions, spawner: w.sp }, 'check_inbox', args);
  assert.match((await call({ run: r.id })).content[0].text, /^0 messages/);
  assert.equal(stopHookReply(w.db, { address: '', session: r.session, stopHookActive: true }), null);
  assert.equal(messageRows(w.db, [`run:${r.id}`]).length, 0);
  await w.sp.stop({ id: r.id, role: 'lead:eff1', address: 't100' });
});

// ---- limits ----
test('the concurrency limit refuses the next run with a plain error, and a free slot lets it through', async () => {
  const w = setup();
  assert.equal(saveSpawnSettings(w.db, { max_runs: 2 }, { env: process.env, home: w.home }).settings.maxRuns, 2);
  const a = await w.call({ task: 'FAKE:sleep=20' }), b = await w.call({ task: 'FAKE:sleep=20' });
  assert.equal(a.ok && b.ok, true);
  const c = await w.call();
  assert.equal(c.ok, false); assert.match(c.error, /2 runs are already running \(the limit is 2/);
  assert.equal(w.rows().length, 2);
  await w.sp.stop({ id: a.id, role: 'lead:eff1', address: 't100' });
  const d = await w.call(); assert.equal(d.ok, true, d.error);
  for (const x of [b, d]) await w.sp.stop({ id: x.id, role: 'lead:eff1', address: 't100' });
});

test('a run over the time cap is stopped (SIGTERM, then SIGKILL) and recorded as stopped', async () => {
  const w = setup();
  assert.equal(readSpawnSettings(w.db, { env: process.env, home: w.home }).runMinutes, 90, 'the default cap is 90 minutes');
  saveSpawnSettings(w.db, { run_minutes: 5 }, { env: process.env, home: w.home });
  const r = await w.call({ task: 'FAKE:sleep=30' });
  await w.sp.tick(); assert.equal(w.db.prepare('SELECT status FROM agent_runs WHERE id = ?').get(r.id).status, 'running', 'inside the cap it keeps running');
  w.db.prepare('UPDATE agent_runs SET started_at = ? WHERE id = ?').run(new Date(Date.now() - 6 * 60000).toISOString(), r.id);
  await w.sp.tick();
  const row = w.db.prepare('SELECT * FROM agent_runs WHERE id = ?').get(r.id);
  assert.equal(row.status, 'stopped'); assert.match(row.note, /time limit of 5 minutes/);
  await until(() => !alive(r.pid), 5000);
  const m = messageRows(w.db, ['lead:eff1']).map(x => JSON.parse(x.data));
  assert.ok(m.some(d => d.from === `run:${r.id}` && /stopped: time limit/.test(d.text)), 'the spawner is told');
});

// ---- the end of a run ----
test('a finished run records an effort event with its final result and sends it to the spawner inbox from run:<id>', async () => {
  const w = setup();
  const r = await w.call(); await settle(w.sp, w.db, r.id);
  const row = w.db.prepare('SELECT * FROM agent_runs WHERE id = ?').get(r.id);
  assert.deepEqual([row.status, row.exit_code], ['finished', 0]);
  const ev = w.db.prepare("SELECT facts, kind FROM events WHERE stream_id = 'eff1' AND facts LIKE ? ").get(`%Run ${r.id}%finished%`);
  assert.match(ev.facts, new RegExp(`FAKE DONE ${r.session}`));
  const msgs = messageRows(w.db, ['lead:eff1']).map(x => JSON.parse(x.data)).filter(d => d.from === `run:${r.id}`);
  assert.equal(msgs.length, 1); assert.match(msgs[0].text, new RegExp(`finished: FAKE DONE ${r.session}`));
  // the task text lives in the run folder, not in the table
  assert.ok(readFileSync(join(r.runDir, 'task.txt'), 'utf8').trimEnd().endsWith('\ndo the thing'));
  assert.equal(JSON.stringify(row).includes('do the thing'), true, 'only the short summary is a column');
  assert.ok(['task.txt', 'out.jsonl', 'err.log', 'exit', 'meta.json'].every(f => existsSync(join(r.runDir, f))));
});

test('a run that exits non-zero is failed, with its exit code in the message', async () => {
  const w = setup();
  const r = await w.call({ task: 'FAKE:exit=3' }); const row = await settle(w.sp, w.db, r.id);
  assert.deepEqual([row.status, row.exit_code], ['failed', 3]);
  assert.ok(messageRows(w.db, ['lead:eff1']).some(x => /failed \(exit 3\)/.test(JSON.parse(x.data).text)));
});

// ---- wake ----
test('a message to a finished run resumes the SAME session with the message on stdin, as a new run linked to the first', async () => {
  const w = setup();
  const r = await w.call({ profile: 'worker-light' }); await settle(w.sp, w.db, r.id);
  const sent = await w.sp.sendToRun({ to: `run:${r.id}`, text: 'now also update the docs', from: 'lead:eff1' });
  assert.equal(sent.ok, true, sent.error); assert.equal(sent.delivery, 'woken');
  const wake = w.rows().find(x => x.parent_run === r.id);
  assert.ok(wake, 'a new run row'); assert.equal(wake.session_id, r.session);
  await settle(w.sp, w.db, wake.id);
  const c = w.fake.calls().filter(x => x.argv.includes('--resume'));
  assert.equal(c.length, 1);
  assert.deepEqual(c[0].argv, ['--model', 'claude-haiku-5-5', '--effort', 'low', '-p', '--resume', r.session, '--output-format', 'stream-json', '--verbose', ...MCP_FLAGS(wake.run_dir)]);
  assert.match(c[0].stdin, /BOARD MESSAGE from=lead:eff1 effort=eff1: now also update the docs/);
  assert.equal(c[0].pwd, w.cwd); assert.equal(c[0].env.CLAUDE_CONFIG_DIR, undefined);
  assert.equal(messageRows(w.db, [`run:${r.id}`]).length, 0, 'the message was handed over');
  assert.ok(messageRows(w.db, ['lead:eff1']).some(x => JSON.parse(x.data).from === `run:${wake.id}`), 'the woken run reports to the same spawner');
});

test('the board never wakes a session it did not start', async () => {
  const w = setup();
  const r = await w.call(); await settle(w.sp, w.db, r.id);
  const before = w.fake.calls().length;
  for (const to of ['run:r-deadbeef', 'run:11111111-2222-4333-8444-555555555551', 'run:../../etc']) {
    const x = await w.sp.sendToRun({ to, text: 'hello', from: 'lead:eff1' });
    assert.equal(x.ok, false); assert.match(x.error, /only messages and wakes sessions it started/);
  }
  assert.equal(w.fake.calls().length, before); assert.equal(w.rows().length, 1);
});

test('a wake over the concurrency limit is a clear error and starts nothing', async () => {
  const w = setup();
  const r = await w.call(); await settle(w.sp, w.db, r.id);
  saveSpawnSettings(w.db, { max_runs: 1 }, { env: process.env, home: w.home });
  const busy = await w.call({ task: 'FAKE:sleep=20' });
  const x = await w.sp.sendToRun({ to: `run:${r.id}`, text: 'hello', from: 'lead:eff1' });
  assert.equal(x.ok, false); assert.match(x.error, /1 runs are already running \(the limit is 1/);
  assert.equal(w.rows().length, 2);
  await w.sp.stop({ id: busy.id, role: 'lead:eff1', address: 't100' });
});

test('a message to a running run is stored for run:<id> and the Stop hook hands it over by session id; if the run ends first it is woken with it', async () => {
  const w = setup();
  const r = await w.call({ task: 'FAKE:sleep=2' });
  assert.ok(keysForSession(w.db, r.session).has(`run:${r.id}`));
  const sent = await w.sp.sendToRun({ to: `run:${r.id}`, text: 'check the other file too', from: 'lead:eff1' });
  assert.deepEqual([sent.ok, sent.delivery], [true, 'queued']);
  assert.equal(w.rows().length, 1, 'no new process: the run is working');
  const hook = stopHookReply(w.db, { address: '', session: r.session });
  assert.equal(hook.decision, 'block'); assert.match(hook.reason, /BOARD MESSAGE from=lead:eff1 effort=eff1: check the other file too/);
  assert.equal(stopHookReply(w.db, { address: '', session: r.session, stopHookActive: true }), null, 'the continued turn ended: confirmed');
  assert.equal(stopHookReply(w.db, { address: '', session: r.session }), null, 'delivered once');
  // a second message the hook never gets to deliver: the run ends, so the board wakes the session with it
  await w.sp.sendToRun({ to: `run:${r.id}`, text: 'one more thing', from: 'lead:eff1' });
  await settle(w.sp, w.db, r.id);
  const wake = await until(() => w.rows().find(x => x.parent_run === r.id));
  await settle(w.sp, w.db, wake.id);
  assert.match(w.fake.calls().find(c => c.argv.includes('--resume')).stdin, /one more thing/);
  assert.equal(keysForSession(w.db, r.session).size, 0, 'a finished session is nobody\'s inbox');
});

// ---- stop_agent ----
test('stop_agent kills the process group; only the spawner or a chief may', async () => {
  const w = setup(); w.hold('lead:other', 't200'); w.effort('other');
  const r = await w.call({ task: 'FAKE:sleep=30' });
  assert.match((await w.sp.stop({ id: r.id, role: 'lead:other', address: 't200' })).error, /only the agent that started run/);
  assert.match((await w.sp.stop({ id: r.id, role: 'lead:eff1', address: 't999' })).error, /not held by t999/);
  assert.equal(alive(r.pid), true);
  const s = await w.sp.stop({ id: r.id, role: 'chief:dialpad', address: 't1' });
  assert.deepEqual([s.ok, s.status], [true, 'stopped']);
  await until(() => !alive(r.pid), 5000);
  assert.match((await w.sp.stop({ id: r.id, role: 'lead:eff1', address: 't100' })).error, /already stopped/);
  assert.equal(w.db.prepare('SELECT status FROM agent_runs WHERE id = ?').get(r.id).status, 'stopped');
});

// ---- the MCP tools ----
test('spawn_agent, board_runs and stop_agent are MCP tools, logged like every call; send_message reaches a run', async () => {
  const w = setup();
  const tool = async (name, args) => { const r = await callTool({ db: w.db, store: true, dir: w.dir, sessions: w.sessions, spawner: w.sp }, name, args); return { error: !!r.isError, text: r.content[0].text }; };
  const a = await tool('spawn_agent', { effort: 'eff1', profile: 'worker', task: 'do it', worktree: w.cwd, role: 'lead:eff1', address: 't100' });
  assert.equal(a.error, false, a.text); const id = /run (r-[0-9a-f]{8})/.exec(a.text)[1];
  await settle(w.sp, w.db, id);
  assert.match((await tool('board_runs', { effort: 'eff1' })).text, new RegExp(`${id} · eff1 · worker · finished · dialpad`));
  const detail = JSON.parse((await tool('board_runs', { id })).text);
  assert.equal(detail.status, 'finished'); assert.match(detail.result, /FAKE DONE/);
  const woke = await tool('send_message', { to: `run:${id}`, text: 'again', from: 'lead:eff1' });
  assert.equal(woke.error, false, woke.text); assert.match(woke.text, /woke its session/);
  assert.equal((await tool('send_message', { to: 'run:r-00000000', text: 'again' })).error, true);
  const log = w.db.prepare("SELECT tool, role, terminal, ok FROM mcp_calls WHERE tool IN ('spawn_agent', 'send_message') ORDER BY id").all().map(r => ({ ...r }));
  assert.deepEqual(log[0], { tool: 'spawn_agent', role: 'lead:eff1', terminal: 't100', ok: 1 });
  assert.equal(log.length, 3);
  assert.equal((await tool('spawn_agent', { effort: 'eff1', profile: 'worker', task: 'x', worktree: w.cwd, role: 'lead:eff1', address: 'nope' })).error, true);
  await wait(50); await w.sp.tick();
  for (const r of w.rows()) if (r.status === 'running') await w.sp.stop({ id: r.id, role: 'lead:eff1', address: 't100' });
});
