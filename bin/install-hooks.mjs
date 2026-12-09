#!/usr/bin/env node
// Install the board's push hook in the repos the board knows.
//
//   node bin/install-hooks.mjs <repo-dir> [more repos...] [--board http://127.0.0.1:4177]
//
// Git has no post-push hook, so this installs the push-time hook it does have, pre-push.
// It runs once per pushed branch and POSTs /api/repo-event { repo, branch }: the board refetches
// just that PR and folds it into the branch ledger, so a push moves the board without waiting
// for the next notification poll. The call is best effort (a short curl, failures ignored):
// a push is never held up by the board being down, and the notification poll still catches it.
//
// The repo name comes from the repo's origin remote; the hook is refused (never overwritten)
// when a different pre-push hook is already there.
import { execFileSync } from 'node:child_process';
import { writeFileSync, chmodSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARK = '# installed by board bin/install-hooks.mjs';
export const DEFAULT_BOARD = 'http://127.0.0.1:4177';

// owner/name from a git remote (git@github.com:o/r.git, https://github.com/o/r, or o/r).
export function repoNameFromRemote(url) {
  const s = String(url || '').trim().replace(/\.git$/, '');
  const m = /github\.com[:/]([^/]+)\/([^/]+)$/.exec(s) || /^([^/:]+)\/([^/]+)$/.exec(s);
  return m ? `${m[1]}/${m[2]}` : null;
}

export function hookScript({ repo, board = DEFAULT_BOARD }) {
  const lines = [
    '#!/bin/sh',
    MARK,
    '# A push refetches just this branch\'s PR on the board instead of waiting for a poll.',
    '# git has no post-push hook, so this is pre-push: it runs once per pushed branch.',
    `repo='${repo}'`,
    `board='${board}'`,
    'while read local_ref local_sha remote_ref remote_sha; do',
    '  case "$local_ref" in',
    '    refs/heads/*) branch="${local_ref#refs/heads/}" ;;',
    '    *) continue ;;',
    '  esac',
    '  curl -sS -m 3 -X POST "$board/api/repo-event" \\',
    '    -H \'content-type: application/json\' \\',
    '    -H "origin: $board" \\',
    '    -H \'x-board-request: 1\' \\',
    '    --data "{\\"repo\\":\\"$repo\\",\\"branch\\":\\"$branch\\"}" >/dev/null 2>&1 || true',
    'done',
    'exit 0',
    '',
  ];
  return lines.join('\n');
}

// Install into one working tree. Returns { repo, board, file } or { error }.
export function installHook(dir, { board = DEFAULT_BOARD } = {}) {
  let hooks, remote;
  try {
    // --git-path hooks is the common hooks dir even from a linked worktree.
    hooks = resolve(dir, execFileSync('git', ['-C', dir, 'rev-parse', '--git-path', 'hooks'], { encoding: 'utf8' }).trim());
    remote = execFileSync('git', ['-C', dir, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8' }).trim();
  } catch (e) {
    return { error: `${dir} is not a git repo with an origin remote (${String(e.message || e).split('\n')[0]})` };
  }
  const repo = repoNameFromRemote(remote);
  if (!repo) return { error: `cannot read a GitHub repo from origin ${remote}` };
  mkdirSync(hooks, { recursive: true });
  const file = resolve(hooks, 'pre-push');
  if (existsSync(file) && !readFileSync(file, 'utf8').includes(MARK)) return { error: `${file} already exists and is not the board's; not overwriting it` };
  writeFileSync(file, hookScript({ repo, board }));
  chmodSync(file, 0o755);
  return { repo, board, file };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
  const board = flag('board', process.env.BOARD_URL || DEFAULT_BOARD);
  const dirs = args.filter((a, i, all) => !a.startsWith('--') && !(i > 0 && all[i - 1].startsWith('--')));
  if (!dirs.length) {
    console.error('usage: node bin/install-hooks.mjs <repo-dir> [more repos...] [--board http://127.0.0.1:4177]');
    process.exit(1);
  }
  let failed = false;
  for (const dir of dirs) {
    const r = installHook(resolve(dir), { board });
    if (r.error) { failed = true; console.error(r.error); }
    else console.log(`installed pre-push hook for ${r.repo} in ${r.file}`);
  }
  process.exitCode = failed ? 1 : 0;
}
