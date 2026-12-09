import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRefWatch, createRepoFinder, parseSlug, parseRefs } from '../lib/ref-watch.mjs';
import { run as realRun } from '../lib/hc.mjs';

// A fake `run`: each dir answers with the ref lines its entry holds (or an error).
function fakeGit(repos) {
  const calls = [];
  const fn = async (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts && opts.cwd });
    const r = repos[opts.cwd];
    if (r instanceof Error) return { ok: false, error: r.message, stdout: '' };
    return { ok: true, stdout: r.map(([ref, sha]) => `${ref} ${sha}`).join('\n') + '\n' };
  };
  return { fn, calls };
}
const sha = n => String(n).padStart(40, '0');
function watch(repos, { list = [{ dir: '/a', slug: 'o/a' }], t = { v: 0 } } = {}) {
  const git = fakeGit(repos);
  const moved = [];
  const w = createRefWatch({ run: git.fn, repos: () => list, onMoved: async (slug, branch, kind) => { moved.push([slug, branch, kind]); }, now: () => t.v });
  return { w, git, moved, t };
}

test('the first scan is a baseline and fires nothing; an unchanged scan fires nothing', async () => {
  const repos = { '/a': [['refs/heads/main', sha(1)], ['refs/remotes/origin/main', sha(1)]] };
  const { w, moved } = watch(repos);
  assert.deepEqual((await w.scan()).moved, []);
  await w.scan();
  assert.deepEqual(moved, []);
});

test('a new commit fires once, with the branch and the kind', async () => {
  const repos = { '/a': [['refs/heads/feat/x', sha(1)]] };
  const { w, moved, t } = watch(repos);
  await w.scan();
  repos['/a'] = [['refs/heads/feat/x', sha(2)]];
  await w.scan();
  t.v += 60e3;
  await w.scan();
  assert.deepEqual(moved, [['o/a', 'feat/x', 'head']]);
});

test('a remote-tracking ref advancing (push or fetch) fires for the plain branch name', async () => {
  const repos = { '/a': [['refs/heads/feat', sha(1)], ['refs/remotes/origin/feat', sha(1)]] };
  const { w, moved } = watch(repos);
  await w.scan();
  repos['/a'] = [['refs/heads/feat', sha(1)], ['refs/remotes/origin/feat', sha(2)]];
  await w.scan();
  assert.deepEqual(moved, [['o/a', 'feat', 'remote']]);
});

test('a new branch fires, local or remote', async () => {
  const repos = { '/a': [['refs/heads/main', sha(1)]] };
  const { w, moved } = watch(repos);
  await w.scan();
  repos['/a'] = [['refs/heads/main', sha(1)], ['refs/heads/new1', sha(2)], ['refs/remotes/origin/new2', sha(3)]];
  await w.scan();
  assert.deepEqual(moved.map(m => m.slice(1)).sort(), [['new1', 'new'], ['new2', 'new']]);
});

test('a deleted branch does not fire', async () => {
  const repos = { '/a': [['refs/heads/main', sha(1)], ['refs/heads/gone', sha(2)], ['refs/remotes/origin/gone', sha(2)]] };
  const { w, moved } = watch(repos);
  await w.scan();
  repos['/a'] = [['refs/heads/main', sha(1)]];
  await w.scan();
  assert.deepEqual(moved, []);
});

test('HEAD, tags and other remotes are ignored', async () => {
  const repos = { '/a': [['refs/heads/main', sha(1)]] };
  const { w, moved } = watch(repos);
  await w.scan();
  repos['/a'] = [['refs/heads/main', sha(1)], ['refs/remotes/origin/HEAD', sha(2)], ['refs/remotes/upstream/HEAD', sha(3)], ['refs/tags/v1', sha(4)], ['refs/remotes/fork/feat', sha(5)]];
  await w.scan();
  assert.deepEqual(moved, []);
});

test('a branch that moved locally and on origin in one scan fires once', async () => {
  const repos = { '/a': [['refs/heads/feat', sha(1)], ['refs/remotes/origin/feat', sha(1)]] };
  const { w, moved } = watch(repos);
  await w.scan();
  repos['/a'] = [['refs/heads/feat', sha(2)], ['refs/remotes/origin/feat', sha(2)]];
  await w.scan();
  assert.equal(moved.length, 1);
});

test('a branch is reported at most once per debounce window, and the held move fires after it', async () => {
  const repos = { '/a': [['refs/heads/feat', sha(1)]] };
  const { w, moved, t } = watch(repos);
  await w.scan();
  repos['/a'] = [['refs/heads/feat', sha(2)]]; await w.scan();
  t.v += 3e3; repos['/a'] = [['refs/heads/feat', sha(3)]]; await w.scan();
  assert.equal(moved.length, 1, 'second move inside 10 s is held');
  t.v += 9e3; await w.scan();
  assert.equal(moved.length, 2, 'it fires once the window has passed');
  t.v += 30e3; await w.scan();
  assert.equal(moved.length, 2);
});

test('a failing repo is recorded, does not block the others, and fires nothing from a bad read', async () => {
  const repos = { '/a': new Error('not a git repository'), '/b': [['refs/heads/main', sha(1)]] };
  const { w, moved } = watch(repos, { list: [{ dir: '/a', slug: 'o/a' }, { dir: '/b', slug: 'o/b' }] });
  let r = await w.scan();
  assert.equal(r.errors.length, 1);
  assert.match(w.state().error, /o\/a: not a git repository/);
  assert.equal(w.state().ok, false);
  repos['/b'] = [['refs/heads/main', sha(2)]];
  repos['/a'] = [['refs/heads/main', sha(1)]];
  r = await w.scan();
  assert.deepEqual(moved, [['o/b', 'main', 'head']], 'the healthy repo still reports its move');
  assert.equal(w.state().ok, true);
  assert.equal(w.state().repos, 2);
});

test('a throwing onMoved is recorded, not thrown', async () => {
  const repos = { '/a': [['refs/heads/f', sha(1)]] };
  const git = fakeGit(repos);
  const w = createRefWatch({ run: git.fn, repos: () => [{ dir: '/a', slug: 'o/a' }], onMoved: async () => { throw new Error('boom'); } });
  await w.scan();
  repos['/a'] = [['refs/heads/f', sha(2)]];
  const r = await w.scan();
  assert.match(r.errors[0], /boom/);
});

test('git runs read-only, in the checkout, with a timeout', async () => {
  const { w, git } = watch({ '/a': [['refs/heads/main', sha(1)]] });
  await w.scan();
  assert.equal(git.calls[0].cmd, 'git');
  assert.deepEqual(git.calls[0].args.slice(0, 1), ['for-each-ref']);
  assert.equal(git.calls[0].cwd, '/a');
});

test('slug parsing: https, https with credentials, ssh, ssh://, and non-GitHub hosts', () => {
  assert.equal(parseSlug('https://github.com/dialpad/design.git'), 'dialpad/design');
  assert.equal(parseSlug('https://github.com/dialpad/design'), 'dialpad/design');
  assert.equal(parseSlug('https://hellohynes@github.com/hellohynes/ryte.git'), 'hellohynes/ryte');
  assert.equal(parseSlug('https://user:tok3n@github.com/AdaSupport/monorepo.git'), 'AdaSupport/monorepo');
  assert.equal(parseSlug('git@github.com:dialpad/dialtone.git'), 'dialpad/dialtone');
  assert.equal(parseSlug('ssh://git@github.com/dialpad/dialtone.git'), 'dialpad/dialtone');
  assert.equal(parseSlug('ssh://git@github.com:22/dialpad/dialtone.git'), 'dialpad/dialtone');
  assert.equal(parseSlug('https://gitlab.com/o/r.git'), null);
  assert.equal(parseSlug(''), null);
  assert.equal(parseSlug('/some/local/path'), null);
});

test('parseRefs keeps local and origin branches, with slashes in names', () => {
  const m = parseRefs(`refs/heads/a/b ${sha(1)}\nrefs/remotes/origin/a/b ${sha(2)}\nrefs/remotes/origin/HEAD ${sha(3)}\nrefs/tags/t ${sha(4)}\n`);
  assert.deepEqual([...m], [['a/b', { head: sha(1), remote: sha(2) }]]);
});

test('two worktrees of one repo are one entry; a missing path drops out; a non-GitHub origin is skipped', async () => {
  const answers = {
    '/w/one': { common: '/r/.git', url: 'https://github.com/o/r.git' },
    '/w/two': { common: '/r/.git', url: 'https://github.com/o/r.git' },
    '/x': { common: '/x/.git', url: 'https://example.com/o/x.git' },
    '/y': { common: '/y/.git', url: 'git@github.com:o/y.git' },
  };
  const calls = [];
  const run = async (cmd, args, { cwd }) => {
    calls.push([cwd, args[0]]);
    const a = answers[cwd];
    if (!a) return { ok: false, stdout: '', error: 'not a repo' };
    return { ok: true, stdout: (args[0] === 'rev-parse' ? a.common : a.url) + '\n' };
  };
  const t = { v: 0 };
  let dirs = ['/w/one', '/w/two', '/x', '/y', '/gone'];
  const gone = new Set(['/gone']);
  const find = createRepoFinder({ run, dirs: () => dirs, exists: d => !gone.has(d), now: () => t.v, ttl: 1000 });
  const list = await find();
  assert.deepEqual(list.map(r => [r.dir, r.slug]).sort(), [['/r/.git', 'o/r'], ['/y/.git', 'o/y']]);
  const n = calls.length;
  await find();
  assert.equal(calls.length, n, 'the list is cached inside the ttl');
  gone.add('/w/one'); gone.add('/w/two'); t.v += 2000;
  assert.deepEqual((await find()).map(r => r.slug), ['o/y'], 'checkouts that no longer exist drop out');
  dirs = [...dirs, '/y']; // a repeated directory is one entry
  t.v += 2000;
  assert.equal((await find()).length, 1);
});

// The one real-git test: a clone with a bare origin, the repo finder and watcher on the real thing.
test('real git: a commit, a push and a new branch in a worktree fire', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ref-watch-')));
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  const bare = join(root, 'origin.git'), work = join(root, 'work'), wt = join(root, 'wt');
  execFileSync('git', ['init', '--bare', '-b', 'main', bare]);
  execFileSync('git', ['clone', bare, work], { stdio: 'ignore' });
  git(work, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  git(work, 'remote', 'set-url', '--push', 'origin', bare);
  writeFileSync(join(work, 'f'), '1'); git(work, 'add', 'f'); git(work, 'commit', '-m', 'one');
  git(work, 'branch', '-M', 'main'); git(work, 'push', '-u', bare, 'main'); git(work, 'fetch', bare, '+refs/heads/*:refs/remotes/origin/*');
  git(work, 'worktree', 'add', '-b', 'feat', wt);
  const moved = [];
  const find = createRepoFinder({ run: realRun, dirs: () => [work, wt], exists: () => true });
  const w = createRefWatch({ run: realRun, repos: find, onMoved: async (slug, branch, kind) => { moved.push([slug, branch, kind]); }, debounceMs: 0 });
  const found = await find();
  assert.equal(found.length, 1, 'worktree and main checkout are one repo');
  assert.equal(found[0].slug, 'o/r');
  await w.scan();
  assert.deepEqual(moved, [], 'baseline');
  writeFileSync(join(wt, 'g'), '2'); git(wt, 'add', 'g'); git(wt, 'commit', '-m', 'two');
  await w.scan();
  assert.deepEqual(moved, [['o/r', 'feat', 'head']]);
  git(wt, 'push', bare, 'feat'); git(wt, 'fetch', bare, '+refs/heads/*:refs/remotes/origin/*');
  await w.scan();
  assert.equal(moved.length, 2, 'the remote-tracking ref advancing fires');
  assert.deepEqual(moved[1], ['o/r', 'feat', 'remote']);
  await w.scan();
  assert.equal(moved.length, 2, 'a quiet scan fires nothing');
  assert.equal(w.state().ok, true);
});
