// The one way to remove a git worktree. It refuses a dirty one or one with commits no remote has, and there is
// deliberately no force option (no parameter, flag or env variable): an agent that wants to override must ask the user.
import { execFile } from 'node:child_process';
import { realpathSync, existsSync } from 'node:fs';
import { makeInUse } from './inuse.mjs';
import { makeMergedCheck, ownerRepoOfUrl, prList } from './mergedcommits.mjs';

// execFile with no shell, so a path is never interpreted. Never rejects.
export function run(cmd, args, { cwd, timeout = 60000 } = {}) {
  return new Promise(resolve => execFile(cmd, args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err ? (String(stderr || err.message).trim() || 'failed') : null })));
}

const real = p => { try { return realpathSync(p); } catch { return null; } };

// Which of the unpushed commits (the same range the count used) are in a merged PR of the origin repo. -> { proven: [sha], prs, reason }. Never throws; any trouble means nothing proven.
async function mergedProof(dir, range, mergedCheck, git) {
  const none = reason => ({ proven: [], prs: [], reason });
  try {
    const list = await git(dir, 'rev-list', ...range), url = await git(dir, 'remote', 'get-url', 'origin');
    if (!list.ok) return none(`could not list the commits: ${list.error}`);
    const shas = list.stdout.split('\n').map(l => l.trim()).filter(Boolean);
    const r = await mergedCheck({ ownerRepo: url.ok ? ownerRepoOfUrl(url.stdout) : null, shas });
    const proven = Array.isArray(r && r.proven) ? r.proven.filter(s => shas.includes(s)) : [];
    return { proven, prs: proven.length && Array.isArray(r.prs) ? r.prs : [], reason: (r && r.reason) || null };
  } catch (e) { return none(`the check failed: ${String((e && e.message) || e).slice(0, 120)}`); }
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Every result carries `what` ({ path, branch, head }) so the caller can write the removal event; branch and head are read before anything is removed.
// `inUse` (dir -> { reasons }) is the tool-agnostic check for anything still using the folder (processes, board runs); it fails closed and does not depend on Herdr.
// `mergedCheck` ({ ownerRepo, shas } -> { proven, prs, reason }) says which commits on no remote belong to a MERGED pull request of the origin repo (GitHub keeps them);
// those count as safe. Anything it cannot prove stays counted as unpushed. There is no way to switch it into accepting a commit without proof.
export async function removeWorktree(path, { run: runner = run, inUse = makeInUse(), mergedCheck = makeMergedCheck() } = {}) {
  const what = { path: String(path), branch: null, head: null };
  const git = (cwd, ...args) => runner('git', args, { cwd });
  // Deleting a worktree with a multi-GB node_modules takes minutes; the 60 s default killed it half way and left a dirty tree.
  const gitSlow = (cwd, ...args) => runner('git', args, { cwd, timeout: 600000 });
  const dir = real(path);
  if (!dir) return { ok: false, error: `not a worktree: ${path} does not exist`, what };
  const common = await git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  what.path = dir;
  if (!common.ok) return { ok: false, error: `not a worktree: ${dir} is not inside a git repository`, what };
  const listed = await git(common.stdout.trim(), 'worktree', 'list', '--porcelain');
  if (!listed.ok) return { ok: false, error: `could not list worktrees: ${listed.error}`, what };
  const trees = listed.stdout.split('\n').filter(l => l.startsWith('worktree ')).map(l => real(l.slice(9)) || l.slice(9));
  if (!trees.length || !trees.includes(dir)) return { ok: false, error: `not a worktree: ${dir} is not a registered worktree of its repository`, what };
  const headRef = await git(dir, 'rev-parse', '--short=9', 'HEAD'), branchRef = await git(dir, 'symbolic-ref', '--short', '-q', 'HEAD');
  if (headRef.ok) what.head = headRef.stdout.trim() || null;
  if (branchRef.ok) what.branch = branchRef.stdout.trim() || null;
  if (dir === trees[0]) return { ok: false, refused: true, reasons: [`${dir} is the primary checkout, not a linked worktree`], what };

  const reasons = [];
  const status = await git(dir, 'status', '--porcelain=v1', '--untracked-files=all');
  if (!status.ok) reasons.push(`could not read the status: ${status.error}`);
  else {
    const lines = status.stdout.split('\n').filter(Boolean);
    if (lines.length) reasons.push(`has uncommitted or untracked changes (${plural(lines.length, 'path')}): ${lines.slice(0, 10).map(l => l.slice(3)).join(', ')}${lines.length > 10 ? `, and ${lines.length - 10} more` : ''}`);
  }
  // A rebase, merge, cherry-pick or revert in progress can leave a clean-looking tree.
  const marks = await git(dir, 'rev-parse', '--path-format=absolute', '--git-path', 'rebase-merge', '--git-path', 'rebase-apply', '--git-path', 'MERGE_HEAD', '--git-path', 'CHERRY_PICK_HEAD', '--git-path', 'REVERT_HEAD');
  if (marks.ok && marks.stdout.split('\n').filter(Boolean).some(existsSync)) reasons.push('has a rebase, merge, cherry-pick or revert in progress');

  const upstream = await git(dir, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
  const hasUpstream = upstream.ok;
  const range = hasUpstream ? ['@{u}..HEAD'] : ['HEAD', '--not', '--remotes']; // the commits the plain check counts as unpushed
  const ahead = await git(dir, 'rev-list', '--count', ...range);
  const n = parseInt(ahead.stdout, 10);
  if (!ahead.ok || Number.isNaN(n)) reasons.push(`could not count unpushed commits: ${ahead.error || 'unreadable output'}`);
  else if (n > 0) {
    // Only those commits are asked about. A commit GitHub holds in a merged PR of this repo is safe; the rest stay counted.
    const proof = await mergedProof(dir, range, mergedCheck, git);
    const left = n - proof.proven.length;
    if (proof.proven.length) { what.mergedPrs = proof.prs; what.mergedCommits = proof.proven.length; }
    if (left > 0) {
      const merged = proof.proven.length ? `; ${plural(proof.proven.length, 'other commit')} proven merged in PR ${prList(proof.prs)}, so not counted` : '';
      const why = proof.reason ? `; could not check whether ${proof.proven.length ? 'the rest are' : 'they are'} in a merged PR: ${proof.reason}` : '';
      reasons.push(`${hasUpstream ? `has ${plural(left, 'commit')} not pushed to ${upstream.stdout.trim()}` : `has no upstream branch and ${plural(left, 'commit')} that no remote branch has`}${merged}${why}`);
    }
  }

  // Anything still using the folder (a process whose working folder is inside it, a board run) holds it back, whatever tool started it.
  reasons.push(...(await inUse(dir)).reasons);

  if (reasons.length) return { ok: false, refused: true, reasons, what };
  // Run from the primary checkout (not the worktree being removed). Never --force, never rm -rf: if git refuses (locked, etc.), that is the answer.
  const removed = await gitSlow(trees[0], 'worktree', 'remove', dir);
  return removed.ok ? { ok: true, removed: dir, what } : { ok: false, refused: true, reasons: [`git refused to remove it: ${removed.error}`], what };
}
