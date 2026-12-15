import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, rmSync, truncateSync, readdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupAndRemove } from '../lib/worktree-backup.mjs';
import { run } from '../lib/worktree-guard.mjs';
import { openDb } from '../lib/db.mjs';

const CLI = fileURLToPath(new URL('../bin/remove-worktree-backup.mjs', import.meta.url));
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' });
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let base, primary, sessions, boardDir, boardDb, n = 0;
before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'board-wtb-')));
  git(base, 'init', '--bare', '-b', 'main', 'origin.git');
  primary = join(base, 'primary');
  git(base, 'init', '-b', 'main', primary);
  writeFileSync(join(primary, 'a.txt'), 'a\n');
  git(primary, 'add', '.'); git(primary, 'commit', '-m', 'first');
  git(primary, 'remote', 'add', 'origin', join(base, 'origin.git')); git(primary, 'push', '-u', 'origin', 'main');
  sessions = join(base, 'sessions');
  boardDir = join(base, 'board'); mkdirSync(boardDir); boardDb = join(boardDir, 'board.db'); openDb(boardDb).close();
});
after(() => rmSync(base, { recursive: true, force: true }));

// A pushed worktree, then one unpushed commit, an edit to a tracked file, a small untracked file and a 6 MB one.
const dirtyWorktree = () => {
  const b = `b${++n}`, dir = join(base, b);
  git(primary, 'worktree', 'add', '-b', b, dir, 'main'); git(dir, 'push', '-u', 'origin', b);
  writeFileSync(join(dir, 'kept.txt'), 'unpushed\n'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'unpushed work');
  writeFileSync(join(dir, 'a.txt'), 'edited\n');
  writeFileSync(join(dir, 'new.txt'), 'untracked\n');
  writeFileSync(join(dir, 'big.bin'), Buffer.alloc(6 * 1024 * 1024));
  return dir;
};
const noneInUse = async () => ({ reasons: [] });
const typing = (...answers) => { const q = [...answers]; return async () => q.shift() ?? ''; };
const opts = extra => ({ say: () => {}, inUse: noneInUse, sessionsDir: sessions, ...extra });

test('a call with no terminal is refused and removes nothing', () => {
  const dir = dirtyWorktree();
  // spawnSync gives the child pipes, the same as an agent's tool call.
  const r = spawnSync('node', [CLI, dir], { encoding: 'utf8', env: { ...process.env, BOARD_DIR: boardDir, BOARD_DB: boardDb } });
  assert.equal(r.status, 2); assert.match(r.stderr, /terminal/);
  assert.ok(existsSync(join(dir, 'kept.txt'))); assert.match(git(primary, 'worktree', 'list'), new RegExp(dir));
});

test('a dirty worktree with an unpushed commit is backed up, the backup verifies, and the folder is removed', async () => {
  const dir = dirtyWorktree(), db = openDb(boardDb);
  const r = await backupAndRemove(dir, opts({ prompt: typing(dir.split('/').pop()), db }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!existsSync(dir)); assert.doesNotMatch(git(primary, 'worktree', 'list'), new RegExp(dir));
  assert.match(r.backup, /sessions\/\d{4}-\d\d-\d\d\/backups\/worktree-commits\/primary_b\d+$/);
  const files = readdirSync(r.backup).sort();
  assert.deepEqual(files, ['SKIPPED.txt', 'changes.patch', 'commits.bundle', 'untracked.tar']);
  git(primary, 'bundle', 'verify', join(r.backup, 'commits.bundle'));
  assert.match(readFileSync(join(r.backup, 'changes.patch'), 'utf8'), /\+edited/);
  assert.match(execFileSync('tar', ['-tf', join(r.backup, 'untracked.tar')], { encoding: 'utf8' }), /new\.txt/);
  assert.doesNotMatch(execFileSync('tar', ['-tf', join(r.backup, 'untracked.tar')], { encoding: 'utf8' }), /big\.bin/);
  assert.match(readFileSync(join(r.backup, 'SKIPPED.txt'), 'utf8'), /big\.bin/);
  const ev = db.prepare("SELECT facts, refs FROM events WHERE source = 'removal' ORDER BY seq DESC LIMIT 1").get(); db.close();
  assert.match(ev.facts, /approved by Joshua \(hand-run backup mode\)/); assert.ok(r.backup.endsWith(JSON.parse(ev.refs).backup)); // the full path, or the folder name when the path looks like a credential
});

test('a bundle that does not verify removes nothing', async () => {
  const dir = dirtyWorktree();
  // Real git, except the bundle is cut short after it is written, so the real verify fails.
  const runner = async (cmd, args, o) => { const out = await run(cmd, args, o); if (args[0] === 'bundle' && args[1] === 'create') truncateSync(args[2], 20); return out; };
  const r = await backupAndRemove(dir, opts({ prompt: typing(dir.split('/').pop()), run: runner }));
  assert.equal(r.ok, false); assert.match(r.error, /bundle did not verify/);
  assert.ok(existsSync(join(dir, 'kept.txt'))); assert.match(git(primary, 'worktree', 'list'), new RegExp(dir));
});
