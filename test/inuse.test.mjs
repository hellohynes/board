import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { scanWorktrees } from '../lib/sweeper.mjs';
import { removeWorktree } from '../lib/worktree-guard.mjs';
import { makeInUse, parseLsof, processesIn, runLsof } from '../lib/inuse.mjs';
import { makeRepo, NO_TERMINALS, NO_PROCS } from './sweeper-helpers.mjs';

// The rule: whether a worktree is in use never depends on Herdr. Processes are found with real child processes and the real lsof.
let r, db;
const kids = [];
before(() => { r = makeRepo('board-inuse-'); db = openDb(join(r.base, 'board.db')); });
after(() => { for (const k of kids) { try { k.kill('SIGKILL'); } catch { /* gone */ } } db.close(); r.done(); });

// A process whose working folder is cwd. Resolves once lsof can see it, so a scan started right after is not racing the child's start.
const sit = async cwd => {
  const k = spawn('sleep', ['60'], { cwd, stdio: 'ignore' }); kids.push(k);
  for (let i = 0; i < 50; i += 1) { const l = await runLsof(); if (l.ok && l.list.some(p => p.pid === k.pid)) return k; await new Promise(d => setTimeout(d, 100)); }
  throw new Error('the child process never showed up in lsof');
};
const gone = k => new Promise(done => { if (k.exitCode !== null || k.signalCode) return done(); k.once('exit', done); k.kill('SIGKILL'); });
const scan = (o = {}) => scanWorktrees({ db, repos: [r.primary], only: true, gh: false, hc: NO_TERMINALS, ...o }); // real lsof unless procs is given
const find = (s, branch) => s.items.find(i => i.branch === branch);

test('a process whose working folder is inside the worktree is found, with its pid and command name, and holds the row back', async () => {
  const w = r.worktree('busy-a'); mkdirSync(join(w.dir, 'sub'));
  const k = await sit(join(w.dir, 'sub'));
  try {
    const it = find(await scan(), w.branch);
    assert.equal(it.class, 'needs a look');
    assert.deepEqual(it.inUse.processes, [{ pid: k.pid, command: 'sleep' }]);
    assert.match(it.reasons.join(' '), /sleep \(pid \d+\)/);
    assert.ok(!JSON.stringify(it.inUse).includes('60'), 'no command line is kept, only the command name');
  } finally { await gone(k); }
});

test('a sibling folder that shares a name prefix is not matched: foo does not match foo-2', async () => {
  const a = r.worktree('pre'), b = r.worktree('pre-2');
  const k = await sit(b.dir);
  try {
    const s = await scan();
    assert.equal(find(s, 'pre').inUse.processes.length, 0); assert.equal(find(s, 'pre').class, 'safe');
    assert.equal(find(s, 'pre-2').inUse.processes.length, 1);
    assert.equal(processesIn(a.dir, { ok: true, list: [{ pid: 1, ppid: 0, command: 'x', cwd: b.dir }] }).users.length, 0);
  } finally { await gone(k); }
});

test('once the process exits, the worktree is no longer held', async () => {
  const w = r.worktree('busy-b');
  const k = await sit(w.dir);
  assert.equal(find(await scan(), w.branch).class, 'needs a look');
  await gone(k);
  assert.equal(find(await scan(), w.branch).class, 'safe');
});

test('the scanner itself, and the git or lsof processes it started, never count', async () => {
  const w = r.worktree('busy-c');
  const here = process.cwd();
  process.chdir(w.dir); // this process, and every child it starts (git, lsof), now has its working folder in the worktree
  try { assert.equal(find(await scan(), w.branch).class, 'safe'); } finally { process.chdir(here); }
});

test('when lsof cannot answer every worktree is unknown, never safe, and the scan says so', async () => {
  const w = r.worktree('busy-d');
  for (const error of ['lsof timed out after 10 s', 'lsof is not installed']) {
    const s = await scan({ procs: async () => ({ ok: false, error }) });
    assert.equal(find(s, w.branch).class, 'unknown');
    assert.match(find(s, w.branch).reasons.join(' '), /process check unavailable/);
    assert.deepEqual(s.processes, { ok: false, error });
    assert.ok(s.items.filter(i => i.kind === 'worktree').every(i => i.class !== 'safe'));
  }
});

test('the guard refuses a worktree a process is using, names it, and removes it once the process is gone', async () => {
  const w = r.worktree('busy-e');
  const k = await sit(w.dir);
  try {
    const res = await removeWorktree(w.dir);
    assert.equal(res.refused, true); assert.match(res.reasons.join(' '), /sleep \(pid \d+\)/); assert.ok(existsSync(w.dir));
  } finally { await gone(k); }
  assert.equal((await removeWorktree(w.dir)).ok, true); assert.ok(!existsSync(w.dir));
});

test('the guard fails closed when lsof cannot answer', async () => {
  const w = r.worktree('busy-f');
  const res = await removeWorktree(w.dir, { inUse: makeInUse({ lsof: async () => ({ ok: false, error: 'lsof timed out after 10 s' }) }) });
  assert.equal(res.refused, true); assert.match(res.reasons.join(' '), /could not check whether a process is using it/); assert.ok(existsSync(w.dir));
});

test('a running board run in the folder holds it back, in the scan and in the guard; a finished one does not', async () => {
  const w = r.worktree('busy-g');
  const row = status => db.prepare("INSERT INTO agent_runs (id, profile, cwd, session_id, status, started_at, run_dir) VALUES (?, 'worker', ?, 's', ?, '2026-12-13', '/x')").run(`run-${status}`, w.dir, status);
  row('finished');
  assert.equal(find(await scan({ procs: NO_PROCS }), w.branch).class, 'safe');
  row('running');
  const it = find(await scan({ procs: NO_PROCS }), w.branch);
  assert.equal(it.class, 'needs a look'); assert.deepEqual(it.inUse.runs, [{ id: 'run-running', profile: 'worker' }]);
  const res = await removeWorktree(w.dir, { inUse: makeInUse({ db, lsof: async () => ({ ok: true, list: [] }) }) });
  assert.equal(res.refused, true); assert.match(res.reasons.join(' '), /a board run is working in it: run-running/); assert.ok(existsSync(w.dir));
});

test('Herdr off does not hide a process or a run: the scan still holds the row and says Herdr was unavailable', async () => {
  const w = r.worktree('busy-h');
  const k = await sit(w.dir);
  try {
    const s = await scan({ hc: async () => { throw new Error('hc: command not found'); } });
    assert.equal(find(s, w.branch).class, 'needs a look'); assert.equal(find(s, w.branch).terminal, 'unknown');
    assert.equal(s.terminals.ok, false); assert.match(s.terminals.error, /hc: command not found/);
  } finally { await gone(k); }
});

test('a registered agent whose live terminal is tied to the worktree holds it back; with that terminal gone it does not', async () => {
  const w = r.worktree('busy-i');
  db.prepare("INSERT OR IGNORE INTO efforts (id, stream_id, title, created_at, source) VALUES ('ix', NULL, 'Ix', '2026-12-13', 'test')").run();
  db.prepare("INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES ('ix', ?, ?, 'tx1', '2026-12-13')").run(w.dir, w.branch);
  db.prepare("INSERT INTO agents (role, address, registered_at, last_seen_at, status) VALUES ('lead:ix', 'tx1', '2026-12-13', '2026-12-13', 'active')").run();
  const live = async () => ({ ok: true, terminals: [{ address: 'tx1', state: 'live', cwd: '/somewhere/else' }] });
  const held = find(await scan({ procs: NO_PROCS, hc: live }), w.branch);
  assert.equal(held.class, 'needs a look'); assert.match(held.reasons.join(' '), /lead:ix \(tx1\)/);
  assert.equal(find(await scan({ procs: NO_PROCS, hc: NO_TERMINALS }), w.branch).class, 'safe');
});

test('parseLsof reads pid, parent, command name and folder, and skips entries with no folder', () => {
  const text = 'p10\nR1\ncnode\nfcwd\nn/a/b\np11\nR10\ncgit\nfcwd\np12\nR1\ncsleep\nfcwd\nn/c\n';
  assert.deepEqual(parseLsof(text), [{ pid: 10, ppid: 1, command: 'node', cwd: '/a/b' }, { pid: 12, ppid: 1, command: 'sleep', cwd: '/c' }]);
});
