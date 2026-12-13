import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { scanWorktrees, createSweeper, classify } from '../lib/sweeper.mjs';

// Temporary repos only: nothing here touches a real checkout. Real git, independent of the machine's config.
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' });
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let base, primary, dbFile, db, n = 0;
const NO_TERMINALS = async () => ({ ok: true, terminals: [] });
const NO_PROCS = async () => ({ ok: true, list: [] }); // the real lsof is covered in inuse.test.mjs; the rest skip its 1 to 2 s
const scan = (o = {}) => scanWorktrees({ db, repos: [primary], only: true, gh: false, hc: NO_TERMINALS, procs: NO_PROCS, ...o });
const find = (r, branch) => r.items.find(i => i.branch === branch);

before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'board-sweep-')));
  git(base, 'init', '--bare', '-b', 'main', 'origin.git');
  primary = join(base, 'primary');
  git(base, 'init', '-b', 'main', primary);
  writeFileSync(join(primary, 'a.txt'), 'a\n');
  git(primary, 'add', '.'); git(primary, 'commit', '-m', 'first');
  git(primary, 'remote', 'add', 'origin', join(base, 'origin.git')); git(primary, 'push', '-u', 'origin', 'main');
  git(primary, 'remote', 'set-head', 'origin', 'main');
  dbFile = join(base, 'board.db');
  db = openDb(dbFile);
  for (const id of ['alpha', 'beta']) db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES (?, NULL, ?, '2026-12-12', 'test')").run(id, `Effort ${id}`);
});
after(() => { db.close(); rmSync(base, { recursive: true, force: true }); });

// A linked worktree on a fresh branch, one commit ahead of main; pushed with an upstream unless `push` is false.
const worktree = ({ push = true, branch = `b${++n}`, commit = true } = {}) => {
  const dir = join(base, branch.replace(/\//g, '-'));
  git(primary, 'worktree', 'add', '-b', branch, dir, 'main');
  if (commit) { writeFileSync(join(dir, `f${++n}.txt`), 'x\n'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'work'); }
  if (push) git(dir, 'push', '-u', 'origin', branch);
  return { dir, branch };
};
const linkTo = (effort, dir, branch) => db.prepare("INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES (?, ?, ?, 't1', '2026-12-12')").run(effort, realpathSync(dir), branch);

test('a worktree an effort stored a link for is linked; one nothing names is orphaned', async () => {
  const a = worktree(), b = worktree();
  linkTo('alpha', a.dir, a.branch);
  const r = await scan();
  assert.equal(find(r, a.branch).link.state, 'linked');
  assert.deepEqual(find(r, a.branch).link.efforts.map(e => e.id), ['alpha']);
  assert.equal(find(r, b.branch).link.state, 'orphaned');
});

test('a ticket key in the branch name links to the one effort whose cards carry it', async () => {
  const t = worktree({ branch: 'feat/ZZQ-77-thing' });
  db.prepare("INSERT INTO tasks (id, effort_id, title, updated_at, data) VALUES ('c-zzq', 'alpha', 'Fix ZZQ-77', '2026-12-12', '{}')").run();
  const r = await scan();
  assert.deepEqual(find(r, t.branch).link.efforts.map(e => e.id), ['alpha']);
  assert.match(find(r, t.branch).link.efforts[0].via, /ZZQ-77/);
});

test('two candidate efforts are a conflict, both are shown, and nothing is stored', async () => {
  const w = worktree({ branch: 'feat/ZZQ-88-both' });
  linkTo('beta', w.dir, w.branch); // a stored link says beta
  db.prepare("INSERT INTO tasks (id, effort_id, title, updated_at, data) VALUES ('c-zzq88', 'alpha', 'Work on ZZQ-88', '2026-12-12', '{}')").run(); // a card says alpha
  const tables = () => JSON.stringify(['effort_worktrees', 'tasks', 'branches', 'events', 'effort_aliases'].map(t => db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()));
  const before = tables();
  const it = find(await scan(), w.branch);
  assert.equal(it.link.state, 'conflict');
  assert.deepEqual(it.link.efforts.map(e => e.id).sort(), ['alpha', 'beta']);
  assert.equal(tables(), before, 'a scan writes nothing to the store');
});

test('a clean, pushed worktree with no terminal is safe', async () => {
  const w = worktree();
  const it = find(await scan(), w.branch);
  assert.equal(it.class, 'safe');
  assert.equal(it.dirty, 0); assert.equal(it.unpushed, 0); assert.equal(it.terminal, 'none');
});

test('a dirty worktree is never safe, and its card shows a count, not file names', async () => {
  const w = worktree();
  writeFileSync(join(w.dir, 'secret-name.txt'), 'x'); writeFileSync(join(w.dir, 'a.txt'), 'changed');
  const it = find(await scan(), w.branch);
  assert.equal(it.class, 'needs a look');
  assert.equal(it.dirty, 2);
  assert.ok(!JSON.stringify(it).includes('secret-name'));
});

test('a worktree with unpushed commits is never safe', async () => {
  const w = worktree();
  writeFileSync(join(w.dir, 'later.txt'), 'x'); git(w.dir, 'add', '.'); git(w.dir, 'commit', '-m', 'not pushed');
  const noUpstream = worktree({ push: false });
  const r = await scan();
  assert.equal(find(r, w.branch).class, 'needs a look'); assert.equal(find(r, w.branch).unpushed, 1);
  assert.equal(find(r, noUpstream.branch).class, 'needs a look'); assert.ok(find(r, noUpstream.branch).unpushed >= 1);
});

test('a worktree with a live terminal is needs a look; with Herdr off the other checks still decide and the scan says Herdr was unavailable', async () => {
  const w = worktree();
  const live = await scan({ hc: async () => ({ ok: true, terminals: [{ address: 't9', state: 'live', cwd: join(w.dir, 'sub') }, { address: 't8', state: 'finished', cwd: w.dir }] }) });
  const it = find(live, w.branch);
  assert.equal(it.class, 'needs a look'); assert.equal(it.terminal, 'live'); assert.deepEqual(it.terminals, ['t9']);
  const offScan = await scan({ hc: async () => ({ ok: false, error: 'herdr is not running' }) });
  const off = find(offScan, w.branch);
  assert.equal(off.terminal, 'unknown'); assert.equal(off.class, 'safe', 'Herdr is an extra signal: processes and board runs were checked without it');
  assert.deepEqual(offScan.terminals, { ok: false, error: 'herdr is not running' });
});

test('an open PR holds a worktree back; the PR state comes from gh run per repo', async () => {
  git(primary, 'remote', 'set-url', 'origin', 'https://github.com/acme/widgets.git');
  git(primary, 'config', `url.${join(base, 'origin.git')}.insteadOf`, 'https://github.com/acme/widgets.git');
  try {
    const w = worktree();
    const gh = async args => { assert.deepEqual(args.slice(0, 4), ['pr', 'list', '--repo', 'acme/widgets']); return { ok: true, stdout: JSON.stringify([{ number: 41, state: 'OPEN', headRefName: w.branch }]) }; };
    const it = find(await scan({ gh }), w.branch);
    assert.deepEqual(it.pr, { n: 41, state: 'open', source: 'gh' });
    assert.equal(it.class, 'needs a look');
  } finally { git(primary, 'remote', 'set-url', 'origin', join(base, 'origin.git')); git(primary, 'config', '--unset-all', `url.${join(base, 'origin.git')}.insteadOf`); }
});

test('a scan with a broken repo path reports it and still lists the others', async () => {
  const w = worktree();
  const r = await scan({ repos: [join(base, 'no-such-repo'), primary] });
  const bad = r.repos.find(x => x.path === join(base, 'no-such-repo'));
  assert.equal(bad.ok, false); assert.ok(bad.error);
  assert.ok(find(r, w.branch), 'the good repo is still listed');
});

test('a repo that git cannot read is reported with its error and the other repos are still listed', async () => {
  const w = worktree();
  const fake = join(base, 'fake-repo'); mkdirSync(join(fake, '.git'), { recursive: true }); // looks like a repo, is not one
  const r = await scan({ repos: [fake, primary] });
  const bad = r.repos.find(x => x.path === realpathSync(fake));
  assert.equal(bad.ok, false); assert.ok(bad.error);
  assert.ok(find(r, w.branch));
});

test('classify: dirty or unpushed is never safe whatever else is true', () => {
  const clean = { kind: 'worktree', dirty: 0, unpushed: 0, operation: false, terminal: 'none', pr: { state: 'merged', n: 1 } };
  assert.equal(classify(clean).class, 'safe');
  assert.equal(classify({ ...clean, dirty: 1 }).class, 'needs a look');
  assert.equal(classify({ ...clean, unpushed: 3 }).class, 'needs a look');
  assert.equal(classify({ ...clean, dirty: null }).class, 'unknown');
});

// ---- Remove goes through the guard, per item ----
const sweeperFor = () => createSweeper({ db, scanOpts: { repos: [primary], only: true, gh: false, hc: NO_TERMINALS, procs: NO_PROCS } });
const events = () => db.prepare("SELECT actor, kind, facts, refs, task_id, stream_id FROM events WHERE source = 'removal' ORDER BY seq").all();

test('Remove on a dirty worktree is refused with the guard\'s reason, the folder stays and one refusal event is written', async () => {
  const w = worktree(); writeFileSync(join(w.dir, 'a.txt'), 'dirty');
  const sw = sweeperFor(); await sw.scan();
  const id = find(sw.get(), w.branch).id, before = events().length;
  const r = await sw.remove(id);
  assert.equal(r.ok, false); assert.equal(r.refused, true);
  assert.match(r.reasons.join(' '), /uncommitted or untracked/);
  assert.ok(existsSync(w.dir));
  const ev = events().slice(before);
  assert.equal(ev.length, 1); assert.equal(JSON.parse(ev[0].refs).outcome, 'refused'); assert.match(ev[0].facts, /uncommitted or untracked/);
});

test('Remove on a clean merged worktree removes it through the guard, deletes the merged branch and writes one event for each', async () => {
  const w = worktree();
  git(primary, 'merge', '--ff-only', w.branch); git(primary, 'push', 'origin', 'main'); // merged into origin/main
  const sw = sweeperFor(); await sw.scan();
  const it = find(sw.get(), w.branch);
  assert.equal(it.class, 'safe'); assert.equal(it.merged, true);
  const before = events().length;
  const r = await sw.remove(it.id);
  assert.equal(r.ok, true); assert.equal(r.removed, w.dir); assert.equal(r.deletedBranch, w.branch);
  assert.ok(!existsSync(w.dir));
  assert.ok(!git(primary, 'branch', '--list', w.branch).trim(), 'the merged branch is gone');
  const ev = events().slice(before);
  assert.equal(ev.length, 2, 'the worktree and its branch are one event each');
  assert.deepEqual(ev.map(e => JSON.parse(e.refs).removal), ['worktree', 'branch']);
  assert.ok(ev.every(e => e.actor === 'user' && JSON.parse(e.refs).via === 'page'));
  assert.ok(!find(sw.get(), w.branch), 'the row is gone after the refresh');
});

test('Remove only acts on an item from the last scan: an unknown id or a path is refused', async () => {
  const sw = sweeperFor(); await sw.scan();
  const r1 = await sw.remove('worktree:/etc:/etc'), r2 = await sw.remove(primary);
  assert.equal(r1.ok, false); assert.equal(r2.ok, false); assert.equal(r1.status, 404);
  assert.ok(existsSync(primary));
});
