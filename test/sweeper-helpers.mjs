// Shared setup for the sweeper tests that need a temporary repo with a bare origin. Nothing here touches a real checkout or the real board store.
import { mkdtempSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Real git, independent of the machine's config.
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' });
export const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
export const NO_TERMINALS = async () => ({ ok: true, terminals: [] });
export const NO_PROCS = async () => ({ ok: true, list: [] });

// -> { base, primary, worktree(name, { push, commit }), done() }. The worktree folder is <base>/<name>, on a branch of the same name (slashes become hyphens in the folder).
export function makeRepo(prefix = 'board-sw-') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  git(base, 'init', '--bare', '-b', 'main', 'origin.git');
  const primary = join(base, 'primary');
  git(base, 'init', '-b', 'main', primary);
  writeFileSync(join(primary, 'a.txt'), 'a\n');
  git(primary, 'add', '.'); git(primary, 'commit', '-m', 'first');
  git(primary, 'remote', 'add', 'origin', join(base, 'origin.git')); git(primary, 'push', '-u', 'origin', 'main');
  git(primary, 'remote', 'set-head', 'origin', 'main');
  let n = 0;
  const worktree = (name, { push = true, commit = true } = {}) => {
    const dir = join(base, name.replace(/\//g, '-'));
    git(primary, 'worktree', 'add', '-b', name, dir, 'main');
    if (commit) { writeFileSync(join(dir, `f${++n}.txt`), 'x\n'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'work'); }
    if (push) git(dir, 'push', '-u', 'origin', name);
    return { dir, branch: name };
  };
  return { base, primary, worktree, done: () => rmSync(base, { recursive: true, force: true }) };
}
