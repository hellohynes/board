// "Is this commit part of a merged pull request?" A commit on no remote branch is still safe to lose when GitHub keeps it as part of a MERGED PR of the
// repo the worktree's origin points to: after a squash merge and a branch delete, the worktree's own commits look unpushed although the PR holds them.
//   GET repos/<owner>/<repo>/commits/<sha>/pulls   -> the PRs that contain the commit
// Safe only when at least one returned PR has merged_at set AND its base repo is the origin repo (a fork's PR does not count). An open or closed-unmerged PR does not.
// Fails closed: gh missing, not logged in, an error, a timeout, a rate limit, more than MAX_COMMITS commits, or a used-up budget all leave the commits counted as
// unpushed, with a reason that says why they could not be checked. There is no switch that skips the check or accepts a commit without proof.
// gh runs from the system temp folder, never the board folder: the ~/.local/bin/gh shim swaps in the personal login for any cwd whose origin is a hellohynes repo.
// Never run with --debug (it prints the auth header).
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';

export const MAX_COMMITS = 300;
export const TOTAL_MS = 60000; // per worktree
export const CALL_MS = 30000; // per gh call, never more than what is left of the total
export const CONCURRENCY = 4;
export const NO_TTL_MS = 5 * 60e3; // a "no" can turn into a "yes" when the PR merges, so it is only trusted for a few minutes; a "yes" is permanent

// owner/repo of a GitHub remote URL (https and ssh forms), or null.
export function ownerRepoOfUrl(url) {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

// The real gh call: (args, { cwd, timeout }) -> { ok, stdout, stderr, error, missing, timedOut }. Never rejects.
export function runGh(args, { cwd = tmpdir(), timeout = CALL_MS } = {}) {
  return new Promise(resolve => execFile('gh', args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => resolve({
    ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err ? (String(stderr || err.message).trim() || 'failed') : null,
    missing: !!(err && err.code === 'ENOENT'), timedOut: !!(err && err.killed),
  })));
}

// Answers kept across calls: `${repo}\0${sha}` -> { merged, prs, at }. Only definite answers go in (yes, no); an error never does.
const SHARED = new Map(), CACHE_MAX = 5000;
export const clearMergedCache = () => SHARED.clear();

const one = s => String(s || '').split('\n')[0].trim().slice(0, 140);

// What gh said about one commit. -> { merged, prs: [numbers] } (definite) or { error }.
function judge(r, ownerRepo) {
  if (r.missing) return { error: 'gh is not installed' };
  if (r.timedOut) return { error: 'gh timed out' };
  if (!r.ok) {
    const text = `${r.stderr}\n${r.stdout}\n${r.error || ''}`;
    // GitHub does not know the commit (it was never pushed anywhere): a definite "not in a merged PR", not a failure.
    if (/No commit found for SHA/i.test(text)) return { merged: false, prs: [] };
    if (/rate limit/i.test(text)) return { error: 'GitHub rate limit reached' };
    if (/gh auth login|not logged in|authentication|HTTP 401|Bad credentials/i.test(text)) return { error: 'gh is not logged in' };
    return { error: `gh failed: ${one(r.stderr || r.error)}` };
  }
  let list; try { list = JSON.parse(r.stdout); } catch { return { error: 'gh gave unreadable output' }; }
  if (!Array.isArray(list)) return { error: 'gh gave an unexpected answer' };
  const want = ownerRepo.toLowerCase();
  const prs = list.filter(p => p && p.merged_at && String(((p.base || {}).repo || {}).full_name || '').toLowerCase() === want && Number.isInteger(p.number)).map(p => p.number);
  return { merged: prs.length > 0, prs: [...new Set(prs)].sort((a, b) => a - b) };
}

// gh: the runner (default the real one). cache: a Map (default shared by the whole process). now: clock, for tests.
// -> async ({ ownerRepo, shas, deadline? }) -> { proven: [sha], prs: [numbers, sorted], reason: string | null }
// `deadline` (ms since the epoch) is an outer limit, e.g. what is left of a scan's budget; the per-worktree 60 s applies on top.
export function makeMergedCheck({ gh = runGh, cache = SHARED, now = Date.now, concurrency = CONCURRENCY, maxCommits = MAX_COMMITS, totalMs = TOTAL_MS, callMs = CALL_MS, noTtlMs = NO_TTL_MS } = {}) {
  return async function checkMerged({ ownerRepo, shas, deadline = Infinity } = {}) {
    const all = [...new Set((shas || []).filter(s => /^[0-9a-f]{7,64}$/i.test(String(s))))];
    const none = reason => ({ proven: [], prs: [], reason });
    if (!all.length) return none(null);
    if (!ownerRepo) return none('origin is not a GitHub repository, so merged PRs were not checked');
    if (all.length > maxCommits) return none(`${all.length} commits is more than the ${maxCommits} the check will ask GitHub about`);
    const limit = Math.min(now() + totalMs, deadline), key = sha => `${ownerRepo.toLowerCase()}\0${sha}`;
    const proven = new Map(); // sha -> [pr numbers]
    let reason = null, next = 0;
    const fresh = e => e && (e.merged || now() - e.at < noTtlMs);
    const todo = [];
    for (const sha of all) { const e = cache.get(key(sha)); if (fresh(e)) { if (e.merged) proven.set(sha, e.prs); } else todo.push(sha); }
    const worker = async () => {
      while (!reason && next < todo.length) {
        const sha = todo[next++], left = limit - now();
        if (left <= 0) { reason = now() >= deadline ? "the scan's time budget for merged-PR checks was used up" : `the ${Math.round(totalMs / 1000)} s limit for merged-PR checks was reached`; return; }
        let r;
        try { r = await gh(['api', `repos/${ownerRepo}/commits/${sha}/pulls?per_page=100`], { cwd: tmpdir(), timeout: Math.min(callMs, left) }); }
        catch (e) { r = { ok: false, stderr: String((e && e.message) || e), error: String((e && e.message) || e) }; }
        const j = judge(r || {}, ownerRepo);
        if (j.error) { reason = reason || j.error; return; } // fail closed; never cached; the rest are not asked
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
        cache.set(key(sha), { merged: j.merged, prs: j.prs, at: now() });
        if (j.merged) proven.set(sha, j.prs);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, todo.length)) }, worker));
    if (!reason && next < todo.length) reason = 'not every commit was checked';
    const prs = [...new Set([...proven.values()].flat())].sort((a, b) => a - b);
    const unproven = all.length - proven.size;
    return { proven: [...proven.keys()], prs, reason: unproven > 0 ? reason : null };
  };
}

// The words for a refusal or a page row. n: commits proven merged.
export const prList = prs => prs.slice(0, 5).map(n => `#${n}`).join(', ') + (prs.length > 5 ? `, and ${prs.length - 5} more` : '');
