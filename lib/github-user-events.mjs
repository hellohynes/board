// GitHub's own user events, polled for one account: GET /users/<login>/events.
//
// With the account's own token the list includes the user's activity in private repos: pushes,
// PR opens/merges/closes, reviews, review comments and comments on PRs. It catches what the
// notifications poll misses (your own pushes from another machine, your own reviews) within a minute.
// ETag / If-None-Match keep a quiet minute free (304, no body); X-Poll-Interval paces the next poll.
// The caller refetches only what this returns, one refetch per PR.
//
// Mirrors createNotifications: pure logic, the platform fetch injected, a token passed per poll
// (null means the source is unavailable, never a crash). A token is never stored or logged here.

export const USER_EVENTS_DEFAULT_MS = 60e3;
export const USER_EVENTS_MAX_BACKOFF_MS = 10 * 60e3;
const api = login => `https://api.github.com/users/${encodeURIComponent(login)}/events?per_page=100`;

// A push to the default branch changes no PR the board tracks. The event does not say which branch is the
// default, so the usual names are skipped; a push to any other branch with no known PR is dropped by the caller.
const DEFAULT_BRANCH = /^(main|master)$/;

const when = ev => ev && ev.created_at ? ev.created_at : null;
const hint = (kind, ev) => (when(ev) ? { kind, eventAt: when(ev) } : null);

// Pure: one event -> what to refetch, or null. { repo, number, hints } for a PR, { repo, branch, hints } for a push.
// A hint carries the event's own time for the kind of change it is, so the latency log has a real eventAt.
export function mapEvent(ev, { isDefaultBranch = b => DEFAULT_BRANCH.test(b) } = {}) {
  if (!ev || !ev.repo || !ev.repo.name || !ev.payload) return null;
  const repo = String(ev.repo.name), p = ev.payload, action = p.action;
  const pr = (number, h) => (Number.isInteger(number) && number > 0 ? { repo, number, hints: h ? [h] : [] } : null);
  switch (ev.type) {
    case 'PullRequestEvent': {
      const number = p.number ?? (p.pull_request && p.pull_request.number);
      if (action === 'closed') return pr(number, hint(p.pull_request && p.pull_request.merged ? 'merged' : 'closed', ev));
      if (action === 'synchronize') return pr(number, hint('push', ev));
      if (action === 'opened' || action === 'reopened') return pr(number, null);
      return null;
    }
    case 'PullRequestReviewEvent': return pr(p.pull_request && p.pull_request.number, action === 'created' || action === 'submitted' ? hint('review', ev) : null);
    case 'PullRequestReviewCommentEvent': return pr(p.pull_request && p.pull_request.number, action === 'created' ? hint('review_comment', ev) : null);
    // A comment on a plain issue is not a PR change.
    case 'IssueCommentEvent': return p.issue && p.issue.pull_request ? pr(p.issue.number, action === 'created' ? hint('comment', ev) : null) : null;
    case 'PushEvent': {
      const m = /^refs\/heads\/(.+)$/.exec(String(p.ref || ''));
      if (!m || isDefaultBranch(m[1])) return null;
      const h = hint('push', ev);
      return { repo, branch: m[1], hints: h ? [h] : [] };
    }
    default: return null;
  }
}

const bigId = id => { try { return BigInt(String(id)); } catch { return null; } };

export function createUserEvents({ login, fetchImpl = globalThis.fetch, now = Date.now, isDefaultBranch } = {}) {
  let etag = null, pollMs = USER_EVENTS_DEFAULT_MS, fails = 0, primed = false, newest = 0n;
  const at = () => new Date(now()).toISOString();
  const backoffMs = () => Math.min(pollMs * 2 ** Math.min(fails, 5), USER_EVENTS_MAX_BACKOFF_MS);
  const none = { prs: [], branches: [] };

  function failed(error, extra = {}) {
    fails += 1;
    return { ok: false, error, ...none, pollMs, retryInMs: backoffMs(), at: at(), ...extra };
  }

  async function poll(token) {
    if (!token) return { ok: false, unavailable: true, error: `no GitHub token for ${login}`, ...none, pollMs, retryInMs: pollMs, at: at() };
    const headers = { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'board-server' };
    if (etag) headers['if-none-match'] = etag;
    let res;
    try { res = await fetchImpl(api(login), { headers }); } catch (e) { return failed(`user events request failed: ${e && e.message ? e.message : e}`); }
    // 304: nothing new, no body to read, and it costs no rate limit.
    if (res.status === 304) { fails = 0; return { ok: true, notModified: true, ...none, pollMs, retryInMs: pollMs, at: at() }; }
    // A missing scope or a revoked token is a fact about the token: the source is unavailable, not a board failure.
    if (res.status === 401 || res.status === 403) return failed(`user events unavailable for ${login}: GitHub answered ${res.status}`, { unavailable: true, status: res.status });
    if (!res.ok) return failed(`user events HTTP ${res.status}`);
    const et = res.headers.get('etag'); if (et) etag = et;
    const xi = Number(res.headers.get('x-poll-interval')); if (xi > 0) pollMs = xi * 1000;
    let list;
    try { list = await res.json(); } catch { return failed('user events gave unreadable JSON'); }
    fails = 0;
    const events = (Array.isArray(list) ? list : []).filter(e => e && bigId(e.id) !== null);
    const fresh = events.filter(e => bigId(e.id) > newest);
    for (const e of events) if (bigId(e.id) > newest) newest = bigId(e.id);
    // The first successful poll is a baseline: it only remembers the newest id. The startup reconcile covers current state.
    if (!primed) { primed = true; return { ok: true, notModified: false, ...none, pollMs, retryInMs: pollMs, at: at() }; }
    // One refetch per PR and per branch however many events name it; hints are kept so each change gets its real time.
    const prs = new Map(), branches = new Map();
    for (const ev of fresh.reverse()) {
      const m = mapEvent(ev, { isDefaultBranch });
      if (!m) continue;
      const map = m.branch ? branches : prs, key = m.branch ? `${m.repo}@${m.branch}` : `${m.repo}#${m.number}`;
      const have = map.get(key);
      if (have) have.hints.push(...m.hints); else map.set(key, m);
    }
    return { ok: true, notModified: false, prs: [...prs.values()], branches: [...branches.values()], pollMs, retryInMs: pollMs, at: at() };
  }

  return {
    poll,
    nextPollMs: () => pollMs,
    backoffMs,
    reset: () => { etag = null; fails = 0; primed = false; newest = 0n; pollMs = USER_EVENTS_DEFAULT_MS; },
  };
}
