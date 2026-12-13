import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { startBoard } from '../server.mjs';

Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' });
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let root, primary, dbFile, board, base, n = 0;
const ok = () => ({ origin: base, 'x-board-request': '1' });
const post = (path, body, headers = ok()) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });
const events = () => { const d = openDb(dbFile); try { return d.prepare("SELECT actor, facts, refs FROM events WHERE source = 'removal' ORDER BY seq").all(); } finally { d.close(); } };
const worktree = ({ merge = false } = {}) => {
  const branch = `w${++n}`, dir = join(root, branch);
  git(primary, 'worktree', 'add', '-b', branch, dir, 'main');
  writeFileSync(join(dir, `f${n}.txt`), 'x\n'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'work'); git(dir, 'push', '-u', 'origin', branch);
  if (merge) { git(primary, 'merge', '--ff-only', branch); git(primary, 'push', 'origin', 'main'); }
  return { dir, branch };
};

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'board-sweep-srv-')));
  git(root, 'init', '--bare', '-b', 'main', 'origin.git');
  primary = join(root, 'primary');
  git(root, 'init', '-b', 'main', primary);
  writeFileSync(join(primary, 'a.txt'), 'a\n'); git(primary, 'add', '.'); git(primary, 'commit', '-m', 'first');
  git(primary, 'remote', 'add', 'origin', join(root, 'origin.git')); git(primary, 'push', '-u', 'origin', 'main'); git(primary, 'remote', 'set-head', 'origin', 'main');
  const dir = join(root, 'board'), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-12T08:00:00.000Z', streams: [], cards: [] }));
  dbFile = join(dir, 'board.db');
  openDb(dbFile).close();
  board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile,
    sweeper: { scanOpts: { repos: [primary], only: true, gh: false, hc: async () => ({ ok: true, terminals: [] }), procs: async () => ({ ok: true, list: [] }) } } });
  base = `http://127.0.0.1:${board.port}`;
});
after(async () => { await board.close(); rmSync(root, { recursive: true, force: true }); });

test('the sweeper endpoints refuse a request without the page headers', async () => {
  const w = worktree();
  for (const [path, body] of [['/api/worktrees/scan', {}], ['/api/worktrees/remove', { id: 'x' }]]) {
    assert.equal((await post(path, body, {})).status, 403, `${path} with no Origin`);
    assert.equal((await post(path, body, { origin: base })).status, 403, `${path} with Origin but no X-Board-Request`);
    assert.equal((await post(path, body, { origin: 'http://evil.example', 'x-board-request': '1' })).status, 403, `${path} from another origin`);
  }
  assert.ok(existsSync(w.dir));
});

test('scan lists the worktree; Remove on a dirty one is a 409 with the guard\'s reasons, the folder stays and one refusal event is written', async () => {
  const w = worktree(); writeFileSync(join(w.dir, 'a.txt'), 'dirty');
  const scan = (await (await post('/api/worktrees/scan')).json()).scan;
  const it = scan.items.find(i => i.branch === w.branch);
  assert.equal(it.class, 'needs a look'); assert.equal(scan.counts.orphaned >= 1, true);
  const r = await post('/api/worktrees/remove', { id: it.id });
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.equal(j.refused, true); assert.match(j.reasons.join(' '), /uncommitted or untracked/);
  assert.ok(existsSync(w.dir));
  const ev = events().filter(e => e.facts.includes(w.branch));
  assert.equal(ev.length, 1); assert.equal(JSON.parse(ev[0].refs).outcome, 'refused');
});

test('Remove on a clean merged worktree is a 200, the folder is gone and one page event is written per removal (worktree, merged branch)', async () => {
  const w = worktree({ merge: true });
  const scan = (await (await post('/api/worktrees/scan')).json()).scan;
  const it = scan.items.find(i => i.branch === w.branch);
  assert.equal(it.class, 'safe');
  const r = await post('/api/worktrees/remove', { id: it.id });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.ok(!existsSync(w.dir));
  const ev = events().filter(e => e.facts.includes(w.branch));
  assert.equal(ev.length, 2); assert.ok(ev.every(e => e.actor === 'user' && JSON.parse(e.refs).approvedBy === 'Joshua (page click)'));
  const after = (await (await fetch(base + '/api/worktrees')).json()).scan;
  assert.ok(!after.items.some(i => i.branch === w.branch));
});
