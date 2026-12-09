// GitHub events without an agent in the loop: one conditional poll of /notifications.
//
// The poll is cheap while nothing happens: the Last-Modified (and ETag) of the last
// response go back as If-Modified-Since / If-None-Match, so GitHub answers 304 and
// sends no body. The caller refetches only the PullRequest subjects whose thread
// actually changed, and the X-Poll-Interval header (60 s by default) paces the next
// poll. A failed poll backs off (doubling, capped) instead of hammering the API.
//
// No dependency: the caller passes the platform fetch (Node's global fetch by default).

export const NOTIFY_DEFAULT_MS = 60e3;
export const NOTIFY_MAX_BACKOFF_MS = 10 * 60e3;
const API = 'https://api.github.com/notifications?all=true&per_page=100';

// A PR notification names its PR in subject.url: .../repos/<owner>/<repo>/pulls/<n>.
const PR_URL = /repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/;

export function createNotifications({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  let lastModified = null, etag = null, pollMs = NOTIFY_DEFAULT_MS, fails = 0, primed = false;
  const seen = new Map(); // thread id -> the updated_at (or latest comment) already handled
  const at = () => new Date(now()).toISOString();

  function failed(error) {
    fails += 1;
    const retryInMs = Math.min(pollMs * 2 ** Math.min(fails, 5), NOTIFY_MAX_BACKOFF_MS);
    return { ok: false, error, changed: [], pollMs, retryInMs, at: at() };
  }

  // One poll. `token` may be null: then the source is unavailable, never a crash.
  async function poll(token) {
    if (!token) return { ok: false, unavailable: true, error: 'no GitHub token for notifications', changed: [], pollMs, retryInMs: pollMs, at: at() };
    const headers = { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'board-server' };
    if (lastModified) headers['if-modified-since'] = lastModified;
    if (etag) headers['if-none-match'] = etag;
    let res;
    try { res = await fetchImpl(API, { headers }); } catch (e) { return failed('notifications request failed: ' + (e && e.message ? e.message : e)); }
    // 304: nothing changed since the last poll. No body, nothing to do.
    if (res.status === 304) { fails = 0; return { ok: true, notModified: true, changed: [], pollMs, retryInMs: pollMs, at: at() }; }
    // A token without the notifications scope is a fact about the token, not a board failure:
    // report it as unavailable so the caller degrades the source instead of crashing or retrying hard.
    if (res.status === 401 || res.status === 403) {
      // Back off like a failure (a missing scope rarely fixes itself in a minute), but say
      // unavailable rather than degraded: the rest of the board keeps working.
      fails += 1;
      const retryInMs = Math.min(pollMs * 2 ** Math.min(fails, 5), NOTIFY_MAX_BACKOFF_MS);
      return { ok: false, unavailable: true, status: res.status, error: `notifications unavailable: GitHub answered ${res.status} (the token needs the notifications scope)`, changed: [], pollMs, retryInMs, at: at() };
    }
    if (!res.ok) return failed(`notifications HTTP ${res.status}`);
    const lm = res.headers.get('last-modified'); if (lm) lastModified = lm;
    const et = res.headers.get('etag'); if (et) etag = et;
    const xi = Number(res.headers.get('x-poll-interval')); if (xi > 0) pollMs = xi * 1000;
    let list;
    try { list = await res.json(); } catch { return failed('notifications gave unreadable JSON'); }
    fails = 0;
    const changed = [];
    for (const th of Array.isArray(list) ? list : []) {
      const subj = th && th.subject;
      if (!subj || subj.type !== 'PullRequest') continue;
      const m = PR_URL.exec(String(subj.url || ''));
      if (!m) continue;
      const id = String(th.id || subj.url);
      const stamp = String(th.updated_at || subj.latest_comment_url || '');
      if (seen.get(id) === stamp) continue;
      seen.set(id, stamp);
      changed.push({ repo: m[1], number: Number(m[2]), reason: th.reason || null, updatedAt: th.updated_at || null, threadId: id });
    }
    // The first successful poll is a baseline, not a change: all=true lists old read notifications too,
    // and the startup reconcile already covers their PRs. Only later polls refetch what moved.
    if (!primed) { primed = true; changed.length = 0; }
    return { ok: true, notModified: false, changed, pollMs, retryInMs: pollMs, at: at() };
  }

  return {
    poll,
    nextPollMs: () => pollMs,
    backoffMs: () => Math.min(pollMs * 2 ** Math.min(fails, 5), NOTIFY_MAX_BACKOFF_MS),
    reset: () => { lastModified = null; etag = null; seen.clear(); fails = 0; primed = false; pollMs = NOTIFY_DEFAULT_MS; },
  };
}
