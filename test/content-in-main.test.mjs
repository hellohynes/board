import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { scanWorktrees, classify } from '../lib/sweeper.mjs';
import { createContentChecker, newBudget } from '../lib/contentinmain.mjs';
import { git, makeRepo, NO_PROCS, NO_TERMINALS } from './sweeper-helpers.mjs';

// The label "content already in main": a branch whose commits origin/<base> lacks but whose net change it already has (a squash merge). It is evidence only.
let r, db;
before(() => { r = makeRepo('board-cim-'); db = openDb(join(r.base, 'board.db')); });
after(() => { db.close(); r.done(); });

const scan = (o = {}) => scanWorktrees({ db, repos: [r.primary], only: true, gh: false, hc: NO_TERMINALS, procs: NO_PROCS, ...o });
const item = (s, branch) => s.items.find(i => i.branch === branch);
const commitIn = (dir, files, msg) => { for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text); git(dir, 'add', '-A'); git(dir, 'commit', '-m', msg); };
// A branch (as a worktree, pushed) with the given commits, each { file: text } (null deletes the file).
const branch = (name, commits) => {
  const w = r.worktree(name, { commit: false, push: false });
  for (const [i, c] of commits.entries()) {
    for (const [f, text] of Object.entries(c)) { if (text === null) git(w.dir, 'rm', '-q', f); else writeFileSync(join(w.dir, f), text); }
    git(w.dir, 'add', '-A'); git(w.dir, 'commit', '-m', `${name} step ${i + 1}`);
  }
  git(w.dir, 'push', '-u', 'origin', name);
  return w;
};
// What a squash merge does to main: one new commit with the branch's net change, pushed. The branch's own commits stay unreachable from main.
const squash = (name, files = null) => { git(r.primary, 'merge', '--squash', name); if (files) for (const [f, t] of Object.entries(files)) writeFileSync(join(r.primary, f), t); git(r.primary, 'add', '-A'); git(r.primary, 'commit', '-m', `squash ${name} (#1)`); git(r.primary, 'push', 'origin', 'main'); };
const mainCommit = (files, msg) => { commitIn(r.primary, files, msg); git(r.primary, 'push', 'origin', 'main'); };

test('a real squash merge of a two-commit branch is labeled yes, with the evidence and the main commit', async () => {
  branch('sq1', [{ 'one.txt': '1\n' }, { 'two.txt': '2\n' }]);
  squash('sq1');
  const it = item(await scan(), 'sq1');
  assert.ok(it.aheadOfBase >= 2, 'its own commits are not on main');
  assert.equal(it.contentInMain.state, 'yes');
  assert.match(it.contentInMain.evidence, /all 2 changed files identical to origin\/main/);
  assert.match(it.contentInMain.evidence, /squash sq1 \(#1\)/);
});

test('a branch with one change main does not have is labeled no', async () => {
  branch('sq2', [{ 'three.txt': '3\n' }, { 'extra.txt': 'only on the branch\n' }]);
  squash('sq2~1'); // main squashed only the first commit
  const it = item(await scan(), 'sq2');
  assert.equal(it.contentInMain.state, 'no');
  assert.match(it.contentInMain.evidence, /would still change 1 file on origin\/main/);
});

test('a patch main already has but whose file main edited since is still yes, through the merge test', async () => {
  branch('sq3', [{ 'a.txt': 'top\na\n' }]);
  squash('sq3');
  mainCommit({ 'a.txt': 'top\na\nbottom\n' }, 'later edit elsewhere in the file');
  const it = item(await scan(), 'sq3');
  assert.equal(it.contentInMain.state, 'yes');
  assert.match(it.contentInMain.evidence, /patch already applied/);
});

test('changes main later modified on the same lines are unknown or no, never yes', async () => {
  branch('sq4', [{ 'mod.txt': 'branch line\n' }]);
  squash('sq4');
  mainCommit({ 'mod.txt': 'main changed it again\n' }, 'main rewrites the same line');
  const it = item(await scan(), 'sq4');
  assert.notEqual(it.contentInMain.state, 'yes');
  assert.equal(it.contentInMain.state, 'unknown', 'a conflict cannot be compared, so it is unknown rather than no');
  assert.match(it.contentInMain.evidence, /same lines since/);
});

test('a binary file squash merged is yes; a deleted file is yes when main deleted it too, no when main still has it', async () => {
  mainCommit({ 'gone.txt': 'to be deleted\n', 'gone2.txt': 'to be deleted too\n' }, 'add two files');
  branch('sq5', [{ 'bin.dat': Buffer.from([0, 1, 2, 255, 0, 7]) }]);
  squash('sq5');
  branch('sq6', [{ 'gone.txt': null }]);
  squash('sq6');
  branch('sq7', [{ 'gone2.txt': null }]); // main keeps gone2.txt
  const s = await scan();
  assert.equal(item(s, 'sq5').contentInMain.state, 'yes');
  assert.equal(item(s, 'sq6').contentInMain.state, 'yes');
  assert.equal(item(s, 'sq7').contentInMain.state, 'no');
});

test('the label never changes the class, and nothing about the class reads it', async () => {
  const w = branch('sq8', [{ 'eight.txt': '8\n' }]);
  squash('sq8');
  const clean = item(await scan(), 'sq8');
  assert.equal(clean.contentInMain.state, 'yes'); assert.equal(clean.class, 'safe');
  writeFileSync(join(w.dir, 'eight.txt'), 'edited, not committed\n'); // yes (the commits' content is in main) but the worktree is dirty
  const dirty = item(await scan(), 'sq8');
  assert.equal(dirty.contentInMain.state, 'yes'); assert.equal(dirty.class, 'needs a look');
  for (const it of [clean, dirty]) for (const state of ['yes', 'no', 'unknown', null]) assert.equal(classify({ ...it, contentInMain: state && { state, evidence: 'x' } }).class, it.class);
  git(w.dir, 'checkout', '--', 'eight.txt');
});

test('a branch with no commits ahead of main has no label', async () => {
  const w = r.worktree('sq9', { commit: false });
  assert.equal(item(await scan(), w.branch).contentInMain, null);
});

test('the check writes nothing to the real repo: no new objects, no index change, a clean work tree', async () => {
  const objects = () => { let n = 0; for (const d of readdirSync(join(r.primary, '.git', 'objects'))) if (/^[0-9a-f]{2}$/.test(d)) n += readdirSync(join(r.primary, '.git', 'objects', d)).length; return n; };
  branch('sq10', [{ 'a.txt': 'top\na\nbottom\nten\n' }]); // main has top/a/bottom from sq3: this needs the merge test, which writes objects
  const before = { objects: objects(), index: readFileSync(join(r.primary, '.git', 'index')).toString('hex'), status: git(r.primary, 'status', '--porcelain') };
  const s = await scan();
  assert.ok(item(s, 'sq10').contentInMain);
  assert.deepEqual({ objects: objects(), index: readFileSync(join(r.primary, '.git', 'index')).toString('hex'), status: git(r.primary, 'status', '--porcelain') }, before);
});

test('limits: a git call that times out, or a used-up scan budget, is unknown with the reason', async () => {
  const slow = createContentChecker({ run: async () => ({ ok: false, timedOut: true, out: '', err: '' }), base: 'origin/main' });
  assert.deepEqual(await slow({ cwd: r.primary, rev: 'HEAD' }), { state: 'unknown', evidence: 'not finished: the 5 s limit for this check was reached' });
  const spent = createContentChecker({ run: async () => { throw new Error('must not run'); }, base: 'origin/main', budget: { until: Date.now() - 1, totalMs: 60000 } });
  const res = await spent({ cwd: r.primary, rev: 'HEAD' });
  assert.equal(res.state, 'unknown'); assert.match(res.evidence, /60 s budget/);
  assert.ok(newBudget(60000).until > Date.now());
});

test('budgets: a used-up branch budget does not stop the worktree check', async () => {
  const { contentRouter } = await import('../lib/sweeper.mjs');
  let ran = 0;
  const run = async () => { ran += 1; return { ok: true, out: '', err: '', timedOut: false }; };
  const budgets = { worktree: { until: Date.now() + 60000, totalMs: 60000 }, branch: { until: Date.now() - 1, totalMs: 60000 } };
  const check = contentRouter({ run, base: 'origin/main', budgets });
  const b = await check({ cwd: '/x', rev: 'abc', kind: 'branch' });
  assert.equal(b.state, 'unknown'); assert.match(b.evidence, /budget/); assert.equal(ran, 0);
  await check({ cwd: '/x', rev: 'abc', kind: 'worktree' });
  assert.ok(ran > 0, 'the worktree check ran');
});
