// Which Claude login a board-started agent uses, from the repo it runs in (the same idea as the gh shim that picks an account by folder):
// the git remote's org. AdaSupport -> the Ada login (~/.claude-ada), any other org -> the Dialpad login (~/.claude). A ticket key is only a cross-check.
// With no remote, an org the board cannot read, or a repo and ticket that point to different logins, nothing is guessed: the caller raises a decision.
import { join } from 'node:path';
import { git } from './gitq.mjs';

export const LOGINS = ['dialpad', 'ada'];
export const loginDir = (login, home) => join(home, login === 'ada' ? '.claude-ada' : '.claude');

// https://github.com/Org/repo(.git), git@github.com:Org/repo.git, ssh://git@github.com/Org/repo -> 'Org'. Anything else -> null.
export function orgOfRemote(url) {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?[^/:]+(?::\d+)?\/|[^@/\s]+@[^:/\s]+:)([^/\s]+)\/[^/\s]+?(?:\.git)?\/?$/i.exec(String(url || '').trim());
  return m ? m[1] : null;
}
export const loginOfOrg = org => (String(org).toLowerCase() === 'adasupport' ? 'ada' : 'dialpad');

// Linear keys (AGI-, LOOP-) are Ada's; Jira keys the board knows (DP, DLT, DDT, UC) are Dialpad's. Any other prefix says nothing.
export function ticketLogin(ticket) {
  const t = String(ticket || '').trim().toUpperCase();
  if (/^(AGI|LOOP)-\d+$/.test(t)) return 'ada';
  if (/^(DP|DLT|DDT|UC)-\d+$/.test(t)) return 'dialpad';
  return null;
}

// The org of a repo or worktree: origin, else the first remote. -> { org, remote } or { error }.
export async function repoOrg(dir) {
  let remote = await git(dir, ['remote', 'get-url', 'origin']);
  if (!remote.ok || !remote.out) {
    const names = await git(dir, ['remote']);
    const first = names.ok ? names.out.split('\n').map(s => s.trim()).filter(Boolean)[0] : null;
    if (!first) return { error: 'the repo has no git remote' };
    remote = await git(dir, ['remote', 'get-url', first]);
    if (!remote.ok || !remote.out) return { error: 'the repo has no readable git remote' };
  }
  const org = orgOfRemote(remote.out);
  return org ? { org, remote: remote.out } : { error: `the board cannot read an org from the remote ${remote.out.slice(0, 120)}` };
}

// -> { ok: true, login, org } or { ok: false, why: 'no-remote' | 'mismatch', message, repo?: login, ticket?: login }.
export async function resolveLogin(dir, ticket) {
  const r = await repoOrg(dir);
  if (r.error) return { ok: false, why: 'no-remote', message: r.error };
  const repo = loginOfOrg(r.org), tk = ticketLogin(ticket);
  if (tk && tk !== repo) return { ok: false, why: 'mismatch', repo, ticket: tk, org: r.org, message: `the repo's remote org (${r.org}) points to the ${repo} login, but ticket ${String(ticket).trim().toUpperCase()} points to the ${tk} login` };
  return { ok: true, login: repo, org: r.org };
}
