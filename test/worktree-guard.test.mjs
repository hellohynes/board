import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeWorktree, run as realRun } from '../lib/worktree-guard.mjs';
import { openDb } from '../lib/db.mjs';

const CLI = fileURLToPath(new URL('../bin/remove-worktree.mjs', import.meta.url));
// Real git, independent of the machine's config (the helper and the CLI inherit this env).
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' });
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let base, primary, boardDir, boardDb, n = 0;
before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'board-wtg-')));
  git(base, 'init', '--bare', '-b', 'main', 'origin.git');
  primary = join(base, 'primary');
  git(base, 'init', '-b', 'main', primary);
  writeFileSync(join(primary, '.gitignore'), 'ignored.txt\n'); writeFileSync(join(primary, 'a.txt'), 'a\n');
  git(primary, 'add', '.'); git(primary, 'commit', '-m', 'first');
  git(primary, 'remote', 'add', 'origin', join(base, 'origin.git')); git(primary, 'push', '-u', 'origin', 'main');
  boardDir = join(base, 'board'); mkdirSync(boardDir); boardDb = join(boardDir, 'board.db'); openDb(boardDb).close(); // the CLI writes its removal event here, never into the real board
});
after(() => rmSync(base, { recursive: true, force: true }));

// A linked worktree on a fresh branch; pushed with an upstream unless `push` is false.
const worktree = ({ push = true } = {}) => {
  const b = `b${++n}`, dir = join(base, b);
  git(primary, 'worktree', 'add', '-b', b, dir, 'main');
  if (push) git(dir, 'push', '-u', 'origin', b);
  return dir;
};
const b = dir => dir.split('/').pop(); // the helper names the folder after its branch
const commit = dir => { writeFileSync(join(dir, `c${++n}.txt`), 'x\n'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'more'); };
const cli = (...a) => spawnSync('node', [CLI, ...a], { encoding: 'utf8', env: { ...process.env, BOARD_DIR: boardDir, BOARD_DB: boardDb } });

test('a clean, pushed worktree is removed and its directory is gone', async () => {
  const dir = worktree();
  const r = await removeWorktree(dir);
  assert.equal(r.ok, true); assert.equal(r.removed, dir);
  assert.deepEqual([r.what.path, r.what.branch], [dir, b(dir)]); assert.match(r.what.head, /^[0-9a-f]{9}$/);
  assert.ok(!existsSync(dir));
  assert.doesNotMatch(git(primary, 'worktree', 'list'), new RegExp(dir));
});

test('a modified tracked file refuses and leaves the directory', async () => {
  const dir = worktree(); writeFileSync(join(dir, 'a.txt'), 'changed\n');
  const r = await removeWorktree(dir);
  assert.equal(r.refused, true); assert.match(r.reasons.join('\n'), /uncommitted.*a\.txt/); assert.ok(existsSync(dir));
});

test('an untracked file refuses', async () => {
  const dir = worktree(); writeFileSync(join(dir, 'new.txt'), 'n\n');
  const r = await removeWorktree(dir);
  assert.equal(r.refused, true); assert.match(r.reasons[0], /new\.txt/); assert.ok(existsSync(dir));
});

test('an ignored file alone does not block removal', async () => {
  const dir = worktree(); writeFileSync(join(dir, 'ignored.txt'), 'build output\n');
  assert.equal((await removeWorktree(dir)).ok, true); assert.ok(!existsSync(dir));
});

test('a commit ahead of the upstream refuses and reports the count', async () => {
  const dir = worktree(); commit(dir);
  const r = await removeWorktree(dir);
  assert.equal(r.refused, true); assert.match(r.reasons[0], /1 commit not pushed to origin\//); assert.ok(existsSync(dir));
});

test('a branch with no upstream and a commit no remote has refuses', async () => {
  const dir = worktree({ push: false }); commit(dir);
  const r = await removeWorktree(dir);
  assert.equal(r.refused, true); assert.match(r.reasons[0], /no upstream.*1 commit/); assert.ok(existsSync(dir));
});

test('every failing reason is reported, not only the first', async () => {
  const dir = worktree(); commit(dir); writeFileSync(join(dir, 'new.txt'), 'n\n');
  const r = await removeWorktree(dir);
  assert.equal(r.reasons.length, 2); assert.match(r.reasons.join('\n'), /untracked[\s\S]*not pushed/);
});

test('the primary checkout is refused', async () => {
  const r = await removeWorktree(primary);
  assert.equal(r.refused, true); assert.match(r.reasons[0], /primary checkout/); assert.ok(existsSync(primary));
});

test('a plain directory, and a folder inside a worktree, are not removed', async () => {
  const plain = mkdtempSync(join(base, 'plain-'));
  assert.equal((await removeWorktree(plain)).ok, false); assert.ok(existsSync(plain));
  const dir = worktree(), sub = join(dir, 'sub'); mkdirSync(sub);
  const r = await removeWorktree(sub);
  assert.equal(r.ok, false); assert.match(r.error, /not a worktree/); assert.ok(existsSync(sub));
});

test('the CLI rejects --force and -f with exit 2 and removes nothing', () => {
  const dir = worktree();
  for (const flag of ['--force', '-f']) {
    const r = cli(flag, dir); assert.equal(r.status, 2); assert.match(r.stderr, /no force option/);
    assert.equal(cli(dir, flag).status, 2);
  }
  assert.ok(existsSync(dir));
});

test('the CLI exits 2 with every reason for a dirty worktree and 0 for a clean one', () => {
  const dirty = worktree(); commit(dirty); writeFileSync(join(dirty, 'new.txt'), 'n\n');
  const r = cli(dirty); assert.equal(r.status, 2);
  assert.equal(r.stderr.split('\n').filter(l => l.startsWith('refused:')).length, 2); assert.ok(existsSync(dirty));
  const clean = worktree(); const ok = cli(clean);
  assert.equal(ok.status, 0); assert.match(ok.stdout, /^removed: /); assert.ok(!existsSync(clean));
});

// ---- a removal that fails halfway ----
// Ignored paths (never shown by status) that the tests plant in worktrees; the shared exclude file covers every worktree of the primary.
before(() => { const ex = join(primary, '.git', 'info', 'exclude'); writeFileSync(ex, 'cache/\nnode_modules/\n', { flag: 'a' }); });
const isRemove = args => args[0] === 'worktree' && args[1] === 'remove';
const lockedDir = dir => { const d = join(dir, 'cache', 'locked'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'f'), 'x'); return d; }; // git cannot delete a file in a read-only folder
const trackedStatus = dir => git(dir, 'status', '--porcelain=v1', '--untracked-files=no');

test('a removal that git fails halfway restores the deleted tracked files and reports git\'s message', async () => {
  const dir = worktree(), locked = lockedDir(dir);
  // Stand in for the part of git's deletion that happened before it hit the error: the tracked file and the .git pointer are gone when git fails.
  const runner = (cmd, args, o) => { if (isRemove(args)) { rmSync(join(dir, 'a.txt')); rmSync(join(dir, '.git')); } return realRun(cmd, args, o); };
  chmodSync(locked, 0o555);
  try {
    const r = await removeWorktree(dir, { run: runner });
    assert.equal(r.ok, false); assert.equal(r.refused, true);
    assert.match(r.reasons[0], /^git refused to remove it: .+/); assert.doesNotMatch(r.reasons[0], /Command failed/);
    assert.ok(r.reasons[0].length <= 'git refused to remove it: '.length + 300);
    assert.equal(r.reasons[1], 'removal failed, folder restored (ignored files such as node_modules may be partly gone)');
    assert.ok(existsSync(join(dir, 'a.txt')) && existsSync(join(dir, '.git')));
    assert.equal(trackedStatus(dir), ''); // no deleted tracked files, so a retry is not blocked by a dirty tree
    assert.ok(existsSync(join(locked, 'f'))); // the ignored file was never touched by the restore
  } finally { chmodSync(locked, 0o755); }
  assert.equal((await removeWorktree(dir)).ok, true); // the retry goes through
  assert.ok(!existsSync(dir));
});

test('git stopped by the time limit prints nothing: the result says how it ended and the folder is intact', async () => {
  const dir = worktree();
  const runner = (cmd, args, o) => realRun(cmd, args, isRemove(args) ? { ...o, timeout: 1 } : o); // the real kill path of execFile
  const r = await removeWorktree(dir, { run: runner });
  assert.equal(r.refused, true); assert.match(r.reasons[0], /^git refused to remove it: no message from git; it was stopped after the time limit \(SIGTERM\)$/);
  assert.match(r.reasons[1], /^removal failed, folder (restored|left intact)/);
  assert.equal(trackedStatus(dir), ''); assert.ok(existsSync(join(dir, 'a.txt')));
  assert.equal((await removeWorktree(dir)).ok, true);
});

test('the nx daemon of a clean, pushed worktree is stopped before the in-use check; a refused worktree is left alone', async () => {
  const marker = join(base, `nx-marker-${++n}`);
  const plant = dir => { const bin = join(dir, 'node_modules', '.bin'); mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, 'nx'), `require('node:fs').appendFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' ') + '\\n');\n`); };
  const dirty = worktree(); plant(dirty); writeFileSync(join(dirty, 'new.txt'), 'n\n');
  assert.equal((await removeWorktree(dirty)).refused, true);
  assert.ok(!existsSync(marker)); // refused for its changes: nx was not touched
  const clean = worktree(); plant(clean);
  const seen = []; // the in-use check runs after the daemon stop
  const r = await removeWorktree(clean, { inUse: async () => { seen.push(existsSync(marker)); return { reasons: [] }; } });
  assert.equal(r.ok, true); assert.deepEqual(seen, [true]);
  assert.equal(readFileSync(marker, 'utf8'), 'daemon --stop\n');
});
