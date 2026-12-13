import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeWorktree, run as realRun } from '../lib/worktree-guard.mjs';
import { makeMergedCheck, clearMergedCache, ownerRepoOfUrl } from '../lib/mergedcommits.mjs';
import { scanWorktrees } from '../lib/sweeper.mjs';
import { recordRemoval } from '../lib/removalevent.mjs';
import { openDb } from '../lib/db.mjs';

// The rule: a commit on no remote still counts as safe when GitHub says it belongs to a MERGED PR of the origin repo. gh is always a fake here (no network), git is real
// and runs in temporary repos whose origin URL only looks like GitHub; no remote is ever contacted.
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' });
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let base, primary, db, n = 0;
const NO_TERMINALS = async () => ({ ok: true, terminals: [] });
const NO_PROCS = async () => ({ ok: true, list: [] });
const FREE = async () => ({ reasons: [] }); // nothing is using the folder
// A primary repo whose origin only looks like GitHub; its remote-tracking ref is made by hand, so no remote is ever contacted.
const newPrimary = name => {
  const dir = join(base, name);
  git(base, 'init', '-b', 'main', dir);
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '.'); git(dir, 'commit', '-m', 'first');
  git(dir, 'remote', 'add', 'origin', 'https://github.com/Acme/Widgets.git');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  return dir;
};
before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'board-merged-')));
  primary = newPrimary('primary');
  db = openDb(join(base, 'board.db'));
});
after(() => { db.close(); rmSync(base, { recursive: true, force: true }); });
beforeEach(() => clearMergedCache());

// A worktree with `commits` commits that no remote has. Returns { dir, branch, shas (oldest first) }.
const worktree = (commits = 1) => {
  const branch = `w${++n}`, dir = join(base, branch);
  git(primary, 'worktree', 'add', '-b', branch, dir, 'main');
  const shas = [];
  for (let i = 0; i < commits; i++) { writeFileSync(join(dir, `f${++n}.txt`), `${n}\n`); git(dir, 'add', '.'); git(dir, 'commit', '-m', `work ${n}`); shas.push(git(dir, 'rev-parse', 'HEAD')); }
  return { dir, branch, shas };
};

// ---- the fake gh ----
const pr = (number, { merged = true, repo = 'Acme/Widgets' } = {}) => ({ number, state: merged ? 'closed' : 'open', merged_at: merged ? '2026-12-01T00:00:00Z' : null, base: { repo: { full_name: repo } } });
const ok = list => ({ ok: true, stdout: JSON.stringify(list), stderr: '', error: null });
const fail = (stderr, extra = {}) => ({ ok: false, stdout: '', stderr, error: stderr, ...extra });
// answers: sha -> a gh result; a function of (sha). Records every call with its options.
const fakeGh = (answers, calls = []) => async (args, opts) => {
  calls.push({ args, opts });
  const m = /\/commits\/([0-9a-f]+)\/pulls/.exec(args[1] || '');
  return typeof answers === 'function' ? answers(m && m[1]) : answers;
};
const checker = (answers, calls, o = {}) => makeMergedCheck({ gh: fakeGh(answers, calls), cache: new Map(), ...o });
const guard = (dir, mergedCheck) => removeWorktree(dir, { inUse: FREE, mergedCheck, run: dry });
// The guard's own dry run: everything but the final removal, which is held back (finish does the same), so one worktree can be asked about more than once.
const dry = (cmd, args, opts) => (cmd === 'git' && args[0] === 'worktree' && args[1] === 'remove' ? Promise.resolve({ ok: true, stdout: '', stderr: '', error: null }) : realRun(cmd, args, opts));

test('origin URLs: https and ssh forms give owner/repo', () => {
  for (const u of ['https://github.com/Acme/Widgets.git', 'https://github.com/Acme/Widgets', 'git@github.com:Acme/Widgets.git', 'ssh://git@github.com/Acme/Widgets.git', 'https://github.com/Acme/Widgets/'])
    assert.equal(ownerRepoOfUrl(u), 'Acme/Widgets', u);
  assert.equal(ownerRepoOfUrl('/tmp/origin.git'), null);
  assert.equal(ownerRepoOfUrl('https://gitlab.com/a/b.git'), null);
});

// ---- the guard ----
test('guard: every unpushed commit is in a merged PR of the same repo, so the worktree is removable', async () => {
  const w = worktree(3);
  const r = await removeWorktree(w.dir, { inUse: FREE, mergedCheck: checker(() => ok([pr(12)])), run: dry });
  assert.equal(r.ok, true, JSON.stringify(r.reasons));
  assert.deepEqual([r.what.mergedPrs, r.what.mergedCommits], [[12], 3]);
});

test('guard: some commits proven and some not refuses, and names both numbers', async () => {
  const w = worktree(3);
  const r = await guard(w.dir, checker(sha => (w.shas.slice(0, 2).includes(sha) ? ok([pr(7), pr(9)]) : ok([]))));
  assert.equal(r.refused, true);
  assert.match(r.reasons[0], /has no upstream branch and 1 commit that no remote branch has/);
  assert.match(r.reasons[0], /2 other commits proven merged in PR #7, #9/);
});

test('guard: a commit only in an open PR, or in a closed PR that never merged, is not safe', async () => {
  for (const list of [[pr(5, { merged: false })], [{ ...pr(6, { merged: false }), state: 'closed' }]]) {
    const w = worktree(1);
    const r = await guard(w.dir, checker(() => ok(list)));
    assert.equal(r.refused, true); assert.match(r.reasons[0], /1 commit that no remote branch has/);
  }
});

test('guard: a merged PR whose base repo is another repo (a fork) is not safe; the repo name is compared without case', async () => {
  const fork = worktree(1);
  assert.equal((await guard(fork.dir, checker(() => ok([pr(3, { repo: 'someone/widgets' })])))).refused, true);
  const same = worktree(1);
  assert.equal((await guard(same.dir, checker(() => ok([pr(3, { repo: 'ACME/WIDGETS' })])))).ok, true);
});

test('guard: gh failing in any way fails closed, with the reason', async () => {
  const cases = [
    ['an error', fail('gh: Server Error (HTTP 500)'), /gh failed: gh: Server Error/],
    ['a timeout', fail('', { timedOut: true }), /gh timed out/],
    ['not logged in', fail('To get started with GitHub CLI, please run:  gh auth login'), /gh is not logged in/],
    ['a rate limit', fail('gh: API rate limit exceeded (HTTP 403)'), /GitHub rate limit reached/],
    ['gh missing', fail('spawn gh ENOENT', { missing: true }), /gh is not installed/],
    ['unreadable output', { ok: true, stdout: 'not json', stderr: '' }, /gh gave unreadable/],
  ];
  for (const [name, answer, why] of cases) {
    const w = worktree(2);
    const r = await guard(w.dir, checker(() => answer));
    assert.equal(r.refused, true, name); assert.match(r.reasons[0], /2 commits that no remote branch has/, name); assert.match(r.reasons[0], new RegExp(`could not check whether they are in a merged PR: ${why.source}`), name);
    assert.ok(existsSync(w.dir), name);
  }
});

test('guard: more commits than the limit are not asked about at all', async () => {
  const w = worktree(3), calls = [];
  const r = await guard(w.dir, checker(() => ok([pr(1)]), calls, { maxCommits: 2 }));
  assert.equal(r.refused, true); assert.match(r.reasons[0], /3 commits that no remote branch has/); assert.match(r.reasons[0], /3 commits is more than the 2/);
  assert.equal(calls.length, 0);
  const many = await makeMergedCheck({ gh: fakeGh(() => ok([pr(1)]), calls), cache: new Map() })({ ownerRepo: 'Acme/Widgets', shas: Array.from({ length: 301 }, (_, i) => i.toString(16).padStart(40, '0')) });
  assert.deepEqual(many.proven, []); assert.match(many.reason, /301 commits is more than the 300/); assert.equal(calls.length, 0);
});

test('guard: gh is run from the system temp folder, never the repo or the board folder, and never with --debug', async () => {
  const w = worktree(2), calls = [];
  await guard(w.dir, checker(() => ok([pr(2)]), calls));
  assert.equal(calls.length, 2);
  for (const c of calls) { assert.equal(c.opts.cwd, tmpdir()); assert.ok(!c.args.some(a => /debug/.test(a))); assert.match(c.args[1], /^repos\/Acme\/Widgets\/commits\/[0-9a-f]{40}\/pulls/); }
});

test('guard: only the commits the plain check counts as unpushed are asked about', async () => {
  const w = worktree(3), calls = [];
  git(w.dir, 'update-ref', 'refs/remotes/origin/pushed-part', w.shas[0]); // the first commit is on a remote branch
  await guard(w.dir, checker(() => ok([pr(4)]), calls));
  assert.deepEqual(calls.map(c => c.args[1].split('/')[4]).sort(), w.shas.slice(1).sort());
});

test('guard: a branch whose upstream ref is gone is checked like one with none', async () => {
  const w = worktree(2);
  git(w.dir, 'config', `branch.${w.branch}.remote`, 'origin'); git(w.dir, 'config', `branch.${w.branch}.merge`, `refs/heads/${w.branch}`);
  const r = await guard(w.dir, checker(() => ok([pr(8)])));
  assert.equal(r.ok, true, JSON.stringify(r.reasons));
});

test('guard: an origin that is not on GitHub is not asked, and the refusal says so', async () => {
  const w = worktree(1), calls = [];
  git(primary, 'remote', 'set-url', 'origin', join(base, 'elsewhere.git'));
  try {
    const r = await guard(w.dir, checker(() => ok([pr(1)]), calls));
    assert.equal(r.refused, true); assert.match(r.reasons[0], /origin is not a GitHub repository/); assert.equal(calls.length, 0);
  } finally { git(primary, 'remote', 'set-url', 'origin', 'https://github.com/Acme/Widgets.git'); }
});

test('guard: a commit GitHub does not know is simply not in a merged PR (no failure reason)', async () => {
  const w = worktree(1);
  const r = await guard(w.dir, checker(() => fail('gh: No commit found for SHA: abc (HTTP 422)', {})));
  assert.equal(r.refused, true); assert.doesNotMatch(r.reasons[0], /could not check/);
});

test('guard: there is still no way to switch the check off, and a throwing check proves nothing', async () => {
  const w = worktree(1);
  const r = await removeWorktree(w.dir, { inUse: FREE, run: dry, mergedCheck: async () => { throw new Error('boom'); } });
  assert.equal(r.refused, true); assert.match(r.reasons[0], /the check failed: boom/);
  const lies = await removeWorktree(w.dir, { inUse: FREE, run: dry, mergedCheck: async () => ({ proven: ['f'.repeat(40)], prs: [1], reason: null }) }); // a sha that is not on the branch proves nothing
  assert.equal(lies.refused, true);
});

// ---- the cache ----
test('cache: the same sha is asked once per process; an error is not cached', async () => {
  const calls = [], cache = new Map(), sha = 'a'.repeat(40);
  const check = makeMergedCheck({ gh: fakeGh(() => ok([pr(4)]), calls), cache });
  assert.deepEqual((await check({ ownerRepo: 'Acme/Widgets', shas: [sha] })).proven, [sha]);
  assert.deepEqual((await check({ ownerRepo: 'Acme/Widgets', shas: [sha] })).proven, [sha]);
  assert.equal(calls.length, 1);
  const bad = 'b'.repeat(40); let fails = true, asked = 0;
  const flaky = makeMergedCheck({ gh: async () => { asked++; return fails ? fail('gh: Server Error (HTTP 502)') : ok([pr(5)]); }, cache: new Map() });
  assert.match((await flaky({ ownerRepo: 'Acme/Widgets', shas: [bad] })).reason, /gh failed/);
  fails = false;
  assert.deepEqual((await flaky({ ownerRepo: 'Acme/Widgets', shas: [bad] })).proven, [bad]);
  assert.equal(asked, 2);
});

test('cache: a "not merged" answer is trusted for a while, then asked again; a "merged" answer never expires', async () => {
  let t = 1e9, merged = false, asked = 0;
  const check = makeMergedCheck({ gh: async () => { asked++; return ok(merged ? [pr(6)] : []); }, cache: new Map(), now: () => t, noTtlMs: 1000 });
  const sha = 'c'.repeat(40), ask = () => check({ ownerRepo: 'Acme/Widgets', shas: [sha] });
  assert.deepEqual((await ask()).proven, []); await ask(); assert.equal(asked, 1);
  merged = true; t += 2000;
  assert.deepEqual((await ask()).proven, [sha]); t += 1e9; await ask(); assert.equal(asked, 2);
});

test('a slow gh is stopped by the per-worktree limit and the rest stay unproven', async () => {
  let t = 1e9;
  const check = makeMergedCheck({ gh: async () => { t += 40000; return ok([pr(1)]); }, cache: new Map(), now: () => t, concurrency: 1, totalMs: 60000 });
  const shas = ['1', '2', '3', '4'].map(c => c.repeat(40));
  const r = await check({ ownerRepo: 'Acme/Widgets', shas });
  assert.equal(r.proven.length, 2); assert.match(r.reason, /60 s limit/);
});

// ---- the sweeper: the same rule, the same answer ----
const fresh = () => { primary = newPrimary(`p${++n}`); }; // a scan lists every worktree of its repo, so each sweeper scenario gets its own
const scan = o => scanWorktrees({ db, repos: [primary], only: true, gh: false, hc: NO_TERMINALS, procs: NO_PROCS, ...o });
const item = (r, w) => r.items.find(i => i.branch === w.branch);

test('sweeper: the class is safe exactly when the guard would accept, and the unpushed number agrees', async () => {
  const scenarios = [
    ['all merged', 3, () => ok([pr(12)])],
    ['partly merged', 3, (sha, w) => (w.shas.slice(0, 2).includes(sha) ? ok([pr(12)]) : ok([]))],
    ['open PR only', 2, () => ok([pr(13, { merged: false })])],
    ['fork PR only', 2, () => ok([pr(14, { repo: 'x/widgets' })])],
    ['gh error', 2, () => fail('gh: Server Error (HTTP 500)')],
    ['nothing proven', 1, () => ok([])],
  ];
  for (const [name, commits, answers] of scenarios) {
    clearMergedCache(); fresh();
    const w = worktree(commits), ans = sha => answers(sha, w);
    const r = await scan({ merged: fakeGh(ans) }), it = item(r, w);
    const g = await guard(w.dir, checker(ans));
    assert.equal(it.class === 'safe', g.ok === true, `${name}: class ${it.class} vs guard ok ${g.ok}`);
    const remaining = g.ok ? 0 : Number(/(\d+) commits? (?:that no remote|not pushed)/.exec(g.reasons[0])[1]);
    assert.equal(it.unpushed, remaining, `${name}: the scan's unpushed number is the guard's`);
  }
});

test('sweeper: proven commits are reported with their PRs; a lookup that failed says why on the row', async () => {
  fresh();
  const w = worktree(3);
  const r = await scan({ merged: fakeGh(sha => (sha === w.shas[0] ? ok([pr(21), pr(22)]) : fail('gh: Server Error (HTTP 500)'))) }), it = item(r, w);
  assert.deepEqual(it.mergedCommits, { count: 1, prs: [21, 22] });
  assert.equal(it.unpushed, 2); assert.equal(it.class, 'needs a look');
  assert.match(it.reasons.join(' '), /2 commits on no remote \(1 other commit in merged PR #21, #22, not counted\) \(could not check merged PRs: gh failed/);
});

test('sweeper: items with nothing unpushed are not asked about, and gh is run from the temp folder', async () => {
  fresh();
  const w = worktree(1), calls = [];
  git(w.dir, 'update-ref', `refs/remotes/origin/${w.branch}`, 'HEAD'); // pushed
  git(w.dir, 'config', `branch.${w.branch}.remote`, 'origin'); git(w.dir, 'config', `branch.${w.branch}.merge`, `refs/heads/${w.branch}`);
  const r = await scan({ merged: fakeGh(() => ok([pr(1)]), calls) });
  assert.equal(item(r, w).unpushed, 0); assert.equal(item(r, w).mergedCommits, null);
  assert.ok(!calls.some(c => c.args[1].includes(w.shas[0])));
  for (const c of calls) assert.equal(c.opts.cwd, tmpdir());
});

test('sweeper: a branch with no worktree is asked about too; the scan budget stops further lookups', async () => {
  fresh();
  const branch = `br${++n}`; git(primary, 'branch', branch, 'main');
  const scratch = worktree(1); // the branch gets its commit from a scratch worktree git(primary, 'branch', '-f', branch, scratch.branch);
  const r = await scan({ merged: fakeGh(() => ok([pr(30)])) });
  assert.equal(r.items.find(i => i.kind === 'branch' && i.branch === branch).unpushed, 0);
  clearMergedCache();
  const w = worktree(1), calls = [];
  const none = await scan({ merged: fakeGh(() => ok([pr(31)]), calls), mergedMs: 0 });
  assert.equal(item(none, w).unpushed, 1); assert.match(item(none, w).mergedUnchecked, /budget/); assert.equal(calls.length, 0);
});

// ---- the removal event ----
test('the removal event names the PRs when the rule was used', () => {
  const ev = recordRemoval(db, { kind: 'worktree', what: { path: '/x/w1', branch: 'w1', head: 'abc123def', mergedPrs: [12, 14] }, via: 'cli', approvedBy: 'Joshua (chat)', outcome: 'removed' });
  assert.equal(ev.ok, true);
  const row = db.prepare("SELECT facts, refs FROM events WHERE seq = ?").get(ev.seq);
  assert.match(row.facts, /commits in merged PR #12, #14 counted as pushed/); assert.equal(JSON.parse(row.refs).mergedPrs, '12,14');
  const plain = recordRemoval(db, { kind: 'worktree', what: { path: '/x/w2', branch: 'w2', head: 'abc123def' }, via: 'cli', approvedBy: 'Joshua (chat)', outcome: 'removed' });
  assert.doesNotMatch(db.prepare('SELECT facts FROM events WHERE seq = ?').get(plain.seq).facts, /merged PR/);
});
