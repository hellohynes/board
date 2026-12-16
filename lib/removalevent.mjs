// One event for every worktree or branch removal, whichever path did it, so "who removed that and who said yes" always has an answer:
//   via cli          bin/remove-worktree.mjs (a chief or lead); approver comes from env BOARD_APPROVED_BY
//   via page         the Remove button on the Worktrees and branches list
//   via cleanup-job  the cleanup-after-archive rule
//   via finish       the finish tool of the agent contract
// The event says what (path, branch, head), by which path and approved by whom. A refused or failed removal writes one too, with the reason.
// Writing never blocks or hides a removal: recordRemoval never throws, and when no version of the event passes the credential check it returns
// { ok: false, error } for the caller to show next to the removal result.
import { basename } from 'node:path';
import { addEvent } from './db.mjs';
import { secretIn } from './guard.mjs';

export const VIAS = ['cli', 'page', 'cleanup-job', 'finish'];
export const MAINTENANCE_CARD = 'board-maintenance';
export const APPROVER = { page: 'Joshua (page click)', cleanup: 'rule: cleanup_after_archive', unrecorded: 'unrecorded' };
const ACTOR = { cli: 'cli', page: 'user', 'cleanup-job': 'rule', finish: 'agent' };
const MAX_FACTS = 600;

const one = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const clean = o => { const r = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') r[k] = String(v); return r; };

// The approver a CLI call states through BOARD_APPROVED_BY (one short line); a missing or empty value is "unrecorded".
export const approverFromEnv = (env = process.env) => one(env.BOARD_APPROVED_BY).slice(0, 120) || APPROVER.unrecorded;

// effort id linked to a worktree folder by start_effort (stored links only), or null.
export function effortForPath(db, path) {
  try { const r = db && path ? db.prepare('SELECT effort_id FROM effort_worktrees WHERE path = ? ORDER BY created_at DESC LIMIT 1').get(path) : null; return r ? r.effort_id : null; } catch { return null; }
}

// The versions of one event, most detailed first. A version that trips the credential check (a long mixed-case path or folder name looks like a token) is
// dropped for the next: the folder name instead of the full path, then no path and no reasons, then no names at all.
function versions({ kind, what, via, approvedBy, outcome, reasons, repo, extra }) {
  const folder = what.path ? basename(what.path) : null;
  const detail = f => [f.branch ? `branch ${f.branch}` : null, f.head ? `head ${f.head}` : null].filter(Boolean).join(', ');
  const verb = { removed: kind === 'worktree' ? 'Removed worktree' : 'Deleted branch', refused: `Refused to remove ${kind}`, error: `Could not remove ${kind}` }[outcome];
  const build = ({ pathRef, withBranch, withReasons, withRepo, withName = true }) => {
    const subject = !withName ? `a ${kind}` : kind === 'worktree' ? (folder || '(unknown folder)') : (what.branch || '(unknown branch)');
    const f = { branch: kind === 'worktree' && withBranch ? what.branch : null, head: what.head };
    const inRepo = kind === 'branch' && repo && withRepo ? ` in ${repo}` : '';
    const why = outcome === 'removed' ? '' : withReasons ? `: ${cut(reasons.map(one).filter(Boolean).join('; ') || 'no reason given', 320)}` : ': (reason withheld: it looked like a credential)';
    // The guard counted commits that belong to merged PRs as pushed: say which PRs, so "who said it was safe" has an answer.
    const merged = outcome === 'removed' && what.mergedPrs && what.mergedPrs.length ? `; commits in merged PR ${what.mergedPrs.slice(0, 8).map(n => `#${n}`).join(', ')} counted as pushed` : '';
    const facts = cut(`${verb} ${subject}${f.branch || f.head ? ` (${detail(f)})` : ''}${inRepo} via ${via}, approved by ${approvedBy}${why}${merged}`, MAX_FACTS);
    return { facts, refs: clean({ ...extra, removal: kind, via, approvedBy, outcome, path: pathRef, folder: withName ? folder : null, branch: withBranch ? what.branch : null, head: what.head, repo: withRepo ? repo : null, mergedPrs: outcome === 'removed' && what.mergedPrs && what.mergedPrs.length ? what.mergedPrs.slice(0, 8).join(',') : null }) };
  };
  return [
    build({ pathRef: what.path, withBranch: true, withReasons: true, withRepo: true }),
    build({ pathRef: folder, withBranch: true, withReasons: true, withRepo: true }),
    build({ pathRef: null, withBranch: true, withReasons: false, withRepo: true }),
    build({ pathRef: null, withBranch: false, withReasons: false, withRepo: false, withName: false }),
  ];
}

// db, and: kind ('worktree' | 'branch'), what ({ path, branch, head }), via, approvedBy, outcome ('removed' | 'refused' | 'error'), reasons ([text]), repo,
// placement: card (an existing card id, e.g. the cleanup job's card) with stream, or effort, else the board-maintenance card. extra: more refs (the rule and job).
// -> { ok: true, seq, shortened } or { ok: false, error }. Never throws.
export function recordRemoval(db, { kind = 'worktree', what = {}, via, approvedBy = APPROVER.unrecorded, outcome = 'removed', reasons = [], repo = null, card = null, stream = null, effort = null, extra = {}, now = new Date() } = {}) {
  try {
    if (!db) return { ok: false, error: 'no store to write the removal event to' };
    if (!VIAS.includes(via)) return { ok: false, error: `unknown removal path ${String(via).slice(0, 20)}` };
    const list = versions({ kind, what: { path: what.path || null, branch: what.branch || null, head: what.head || null, mergedPrs: Array.isArray(what.mergedPrs) ? what.mergedPrs.filter(Number.isInteger) : null }, via, approvedBy: one(approvedBy) || APPROVER.unrecorded, outcome, reasons: [].concat(reasons || []), repo, extra });
    for (const [i, v] of list.entries()) {
      const place = card ? { card, stream } : effort ? { card: null, stream: effort } : { card: MAINTENANCE_CARD, stream: null };
      const refs = effort && !card ? { scope: 'effort', effort, ...v.refs } : v.refs;
      const ev = { at: now.toISOString(), actor: ACTOR[via], kind: 'note', card: place.card, stream: place.stream, refs, facts: v.facts };
      if (secretIn(JSON.stringify(ev))) continue; // the same check the event writer applies
      const seq = addEvent(db, ev, 'removal');
      return seq ? { ok: true, seq, shortened: i > 0 } : { ok: false, error: 'the event store did not take the event' };
    }
    return { ok: false, error: 'the event looked like it held a credential in every form, so it was not written' };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 200) }; }
}
