// "Content already in main": a label for a branch whose commits are not reachable from origin/<base> but whose net change is already there, which is what a
// squash merge leaves behind. It is evidence for the person reading the row and never changes `safe`: only the guard decides that.
// Read only: nothing is fetched, and the real index and work tree are never touched. The merge test writes its objects into a throwaway object folder
// (GIT_OBJECT_DIRECTORY) that reads the repo's own objects through an alternate, so the repo gains no loose objects either.
//   1. cheap test: every file the branch changed is byte-identical on origin/<base> (or absent from both)  -> yes
//   2. else merge the branch into origin/<base> with `git merge-tree --write-tree`: a clean merge whose tree equals origin/<base>'s -> yes (patch already applied)
//   3. a clean merge that changes the tree -> no; a conflict, a timeout or any git failure -> unknown (never yes)
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const ITEM_MS = 5000; // per item
export const TOTAL_MS = 60000; // per scan
export const MAX_FILES = 3000;
const ZERO = s => String(s || '').split('\0').filter(Boolean);
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

class Stop extends Error {}

// A budget for the whole scan, shared by every repo's checker: { until } in ms since the epoch.
export const newBudget = (totalMs = TOTAL_MS, now = Date.now) => ({ until: now() + totalMs, totalMs });

// run(cwd, args, { timeout, env }) -> { ok, out, err, timedOut } (the scan's counted git runner). -> a checker: (item) -> { state, evidence } | null.
// A finished answer depends only on the branch head and the tip of the base branch, so it is kept across scans: a slow repo finishes over a few scans instead of
// never. Only definite answers are kept (yes, no, and a merge conflict); a timeout, a used-up budget or a git failure is asked again next time.
const DONE = new Map(), DONE_MAX = 1000;
export const clearContentCache = () => DONE.clear();
const definite = r => r && (r.state === 'yes' || r.state === 'no' || /would conflict\)$/.test(r.evidence || ''));

export function createContentChecker({ run, base, budget = newBudget(), now = Date.now, itemMs = ITEM_MS }) {
  let tip; // the base branch's commit, read once per checker
  return async function check({ cwd, rev }) {
    if (!base) return null;
    const until = budget.until;
    if (tip === undefined && now() < until) { const t = await run(cwd, ['rev-parse', '--verify', '-q', `${base}^{commit}`], { timeout: 5000 }); tip = t.ok && /^[0-9a-f]{40,64}$/.test(t.out || '') ? t.out : null; }
    // `rev` is HEAD for a worktree and a branch name for a branch, so the key needs the commit it points at.
    let sha = null;
    if (tip && now() < until) { const h = await run(cwd, ['rev-parse', '--verify', '-q', `${rev}^{commit}`], { timeout: 5000 }); sha = h.ok && /^[0-9a-f]{40,64}$/.test(h.out || '') ? h.out : null; }
    const key = tip && sha ? `${tip}\0${sha}` : null;
    if (key && DONE.has(key)) return DONE.get(key);
    const r = await compute({ cwd, rev, until });
    if (key && definite(r)) { if (DONE.size >= DONE_MAX) DONE.delete(DONE.keys().next().value); DONE.set(key, r); }
    return r;
  };
  async function compute({ cwd, rev, until }) {
    if (now() >= until) return { state: 'unknown', evidence: `not checked: the scan's ${Math.round(budget.totalMs / 1000)} s budget for this check was used up` };
    const stop = now() + itemMs;
    const step = async (args, env) => {
      const left = Math.min(stop, until) - now();
      if (left <= 0) throw new Stop('timed out');
      const r = await run(cwd, args, { timeout: left, ...(env ? { env } : {}) });
      if (r.timedOut) throw new Stop('timed out');
      return r;
    };
    let tmp = null;
    try {
      const mb = await step(['merge-base', base, rev]);
      if (!mb.ok || !mb.out) return { state: 'unknown', evidence: `no common ancestor with ${base} found` };
      const names = await step(['diff', '--name-only', '-z', '--no-renames', mb.out, rev]);
      if (!names.ok) return { state: 'unknown', evidence: 'could not list the files the branch changed' };
      const files = ZERO(names.out);
      if (!files.length) return { state: 'yes', evidence: `its commits change nothing net (no file differs from the merge base ${mb.out.slice(0, 9)})` };
      if (files.length > MAX_FILES) return { state: 'unknown', evidence: `not compared: ${files.length} changed files` };
      const differs = await step(['diff', '--name-only', '-z', '--no-renames', rev, base]);
      if (!differs.ok) return { state: 'unknown', evidence: `could not compare the branch with ${base}` };
      const apart = new Set(ZERO(differs.out));
      let how;
      if (files.every(f => !apart.has(f))) how = `all ${files.length} changed file${files.length === 1 ? '' : 's'} identical to ${base}`;
      else {
        const odir = await step(['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
        if (!odir.ok || !odir.out) return { state: 'unknown', evidence: 'could not find the repository objects folder' };
        tmp = mkdtempSync(join(tmpdir(), 'board-cim-')); mkdirSync(join(tmp, 'objects'));
        const env = { GIT_OBJECT_DIRECTORY: join(tmp, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: odir.out };
        const merged = await step(['merge-tree', '--write-tree', '--no-messages', base, rev], env);
        const tree = (merged.out.split('\n')[0] || '').trim();
        if (!/^[0-9a-f]{40,64}$/.test(tree)) return { state: 'unknown', evidence: `could not merge the branch into ${base}: ${cut((merged.err || 'no result').split('\n')[0], 100)}` };
        if (!merged.ok) return { state: 'unknown', evidence: `${base} changed the same lines since, so the patch cannot be compared (a merge would conflict)` };
        const baseTree = await step(['rev-parse', `${base}^{tree}`]);
        if (!baseTree.ok) return { state: 'unknown', evidence: `could not read ${base}` };
        if (tree !== baseTree.out) {
          const left = await step(['diff', '--name-only', '-z', '--no-renames', baseTree.out, tree], env);
          const n = left.ok ? ZERO(left.out).length : null;
          return { state: 'no', evidence: n == null ? `merging it would still change ${base}` : `merging it would still change ${n} file${n === 1 ? '' : 's'} on ${base}` };
        }
        how = `patch already applied (merging it into ${base} changes nothing)`;
      }
      // Up to three commits on the base branch after the merge base that touched the first changed file.
      let seen = '';
      const when = await step(['log', '-1', '--format=%cI', mb.out]);
      if (when.ok && when.out) {
        const log = await step(['log', base, '-n', '3', '--format=%h %s', `--after=${when.out}`, '--', files[0]]);
        const lines = log.ok ? log.out.split('\n').filter(Boolean).map(l => cut(l, 100)) : [];
        if (lines.length) seen = `; on ${base} after the merge base: ${lines.join(' | ')}`;
      }
      return { state: 'yes', evidence: how + seen };
    } catch (e) {
      return { state: 'unknown', evidence: e instanceof Stop ? `not finished: the ${Math.round(itemMs / 1000)} s limit for this check was reached` : `check failed: ${cut(String((e && e.message) || e), 100)}` };
    } finally { if (tmp) { try { rmSync(tmp, { recursive: true, force: true }); } catch { /* a temp folder the OS clears later */ } } }
  }
}
