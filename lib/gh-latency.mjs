// Latency log: how long after something happened on GitHub the board showed it.
//
// One JSON line per PR change the board learns about, appended to gh-latency.jsonl. The deriver
// compares the stored live record of a PR with the freshly fetched one (detectChanges) and the
// server appends one line per change (makeEntry, appendEntry). A change shows up in exactly one
// refetch, so it is logged once, whichever path (notifications, events, refs, repo-event,
// reconcile) got there first: that source is what the log is for.
//
// Everything here is pure except the two tiny file helpers at the bottom.
import { appendFileSync, readFileSync } from 'node:fs';

export const LATENCY_FILE = 'gh-latency.jsonl';
// PRs to flag with `watch: true` in the log, as owner/repo#number. A merge-queue PR is slow to land, so
// the line for its merge says which path caught it.
export const DEFAULT_WATCH = ['dialpad/firespotter#88156'];
export const KINDS = ['comment', 'review', 'review_comment', 'merged', 'closed', 'push', 'other'];

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const terminal = s => s === 'merged' || s === 'closed';
const ms = iso => { const t = Date.parse(iso || ''); return Number.isNaN(t) ? null : t; };

export const isWatched = (repo, number, list = DEFAULT_WATCH) => list.includes(`${repo}#${number}`);

// The hint for a kind: a real event time the caller already knows (a user event's created_at, a local
// push time). Merged and closed are one family: a "closed" event does not say whether it merged.
const sameKind = (a, b) => a === b || (terminal(a) && terminal(b));
function hintFor(kind, hints) {
  const times = (hints || []).filter(h => h && sameKind(h.kind, kind) && ms(h.eventAt) !== null).map(h => h.eventAt).sort();
  return times[0] || null;
}

// Pure: what changed between the stored record of a PR and the fetched one. Both are flat objects:
//   { state, updatedAt, head, mergedAt, closedAt, headCommittedAt,
//     commentCount, lastCommentAt, reviewCount, lastReviewAt, reviewCommentCount, lastReviewCommentAt }
// A field missing on either side (a light fetch, a failed GraphQL call) is never read as a change.
// No stored record means the board is just meeting the PR: that is a baseline, not a change.
export function detectChanges(prev, next, hints = []) {
  if (!prev || !next) return [];
  const out = [];
  const add = (kind, derived) => out.push({ kind, eventAt: hintFor(kind, hints) || derived || next.updatedAt || null });
  let reviewState = false;
  if (prev.state !== next.state) {
    if (next.state === 'merged') add('merged', next.mergedAt);
    else if (next.state === 'closed') add('closed', next.closedAt);
    else if (terminal(prev.state)) add('other', next.updatedAt); // reopened
    else reviewState = true; // open / changes / approved moved
  }
  const reviewUp = isNum(prev.reviewCount) && isNum(next.reviewCount) && next.reviewCount > prev.reviewCount;
  if (reviewUp) add('review', next.lastReviewAt);
  else if (reviewState) {
    // A review decision moved with no new review (a dismissal): only a known count says it was not a review.
    const counted = isNum(prev.reviewCount) && isNum(next.reviewCount);
    add(counted ? 'other' : 'review', next.lastReviewAt && !counted ? next.lastReviewAt : next.updatedAt);
  }
  if (isNum(prev.commentCount) && isNum(next.commentCount) && next.commentCount > prev.commentCount) add('comment', next.lastCommentAt);
  if (isNum(prev.reviewCommentCount) && isNum(next.reviewCommentCount) && next.reviewCommentCount > prev.reviewCommentCount) add('review_comment', next.lastReviewCommentAt);
  if (prev.head && next.head && prev.head !== next.head) add('push', next.headCommittedAt);
  return out;
}

export function makeEntry({ repo, number, kind, eventAt = null, seenAt, source, watch = false }) {
  const e = ms(eventAt), s = ms(seenAt);
  // A negative gap is clock skew between GitHub and this machine, not a board that saw it early.
  const latencyMs = e !== null && s !== null ? Math.max(0, s - e) : null;
  return { repo, number, kind, eventAt: e !== null ? new Date(e).toISOString() : null, seenAt: s !== null ? new Date(s).toISOString() : null, latencyMs, source, watch: !!watch };
}

const median = nums => {
  if (!nums.length) return null;
  const a = nums.slice().sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
};
const stats = list => {
  const nums = list.map(e => e.latencyMs).filter(isNum);
  return { count: list.length, medianMs: median(nums), maxMs: nums.length ? Math.max(...nums) : null };
};

// GET /api/gh-latency: numbers over every logged entry, plus the last few lines as written.
export function summarize(entries, { recent = 20 } = {}) {
  const list = (entries || []).filter(e => e && typeof e === 'object');
  const by = {};
  for (const e of list) (by[e.source || 'unknown'] ||= []).push(e);
  const seen = list.map(e => ms(e.seenAt)).filter(t => t !== null);
  return {
    since: seen.length ? new Date(Math.min(...seen)).toISOString() : null,
    ...stats(list),
    bySource: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, stats(v)])),
    recent: list.slice(-recent),
  };
}

// File helpers. Reading skips a damaged line (a torn write at a crash) instead of losing the log.
export function appendEntry(file, entry) { appendFileSync(file, JSON.stringify(entry) + '\n'); }
export function readEntries(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip */ }
  }
  return out;
}
