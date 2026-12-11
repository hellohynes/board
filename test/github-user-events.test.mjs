import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUserEvents, mapEvent } from '../lib/github-user-events.mjs';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const response = (status, body, headers = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: name => headers[String(name).toLowerCase()] ?? null },
  json: async () => body,
});
function fakeFetch(list) {
  const calls = [];
  const fn = async (url, opts) => { calls.push({ url, headers: opts.headers }); return list.length ? list.shift() : response(304); };
  return { fn, calls };
}
const at = '2026-12-09T11:59:00Z';
const ev = (id, type, repo, payload) => ({ id: String(id), type, repo: { name: repo }, payload, created_at: at });
const prEv = (id, action, n, extra = {}) => ev(id, 'PullRequestEvent', 'o/r', { action, number: n, pull_request: { number: n, ...extra } });
const poller = list => { const ff = fakeFetch(list); return { ff, p: createUserEvents({ login: 'me', fetchImpl: ff.fn, now: () => NOW }) }; };

test('events map to a PR or a branch to refetch, with the event time as a hint for its kind', () => {
  assert.deepEqual(mapEvent(prEv(1, 'closed', 5, { merged: true })), { repo: 'o/r', number: 5, hints: [{ kind: 'merged', eventAt: at }] });
  assert.deepEqual(mapEvent(prEv(1, 'closed', 5, { merged: false })).hints, [{ kind: 'closed', eventAt: at }]);
  assert.deepEqual(mapEvent(prEv(1, 'synchronize', 5)).hints, [{ kind: 'push', eventAt: at }]);
  assert.deepEqual(mapEvent(prEv(1, 'opened', 5)), { repo: 'o/r', number: 5, hints: [] });
  assert.equal(mapEvent(prEv(1, 'labeled', 5)), null);
  assert.deepEqual(mapEvent(ev(1, 'PullRequestReviewEvent', 'o/r', { action: 'created', pull_request: { number: 7 } })).hints, [{ kind: 'review', eventAt: at }]);
  assert.deepEqual(mapEvent(ev(1, 'PullRequestReviewCommentEvent', 'o/r', { action: 'created', pull_request: { number: 7 } })).hints, [{ kind: 'review_comment', eventAt: at }]);
  assert.deepEqual(mapEvent(ev(1, 'IssueCommentEvent', 'o/r', { action: 'created', issue: { number: 9, pull_request: {} } })), { repo: 'o/r', number: 9, hints: [{ kind: 'comment', eventAt: at }] });
  assert.equal(mapEvent(ev(1, 'IssueCommentEvent', 'o/r', { action: 'created', issue: { number: 9 } })), null, 'a comment on a plain issue is not a PR change');
  assert.equal(mapEvent(ev(1, 'IssueCommentEvent', 'o/r', { action: 'edited', issue: { number: 9, pull_request: {} } })).hints.length, 0, 'an edit refetches but is not a new comment time');
  assert.deepEqual(mapEvent(ev(1, 'PushEvent', 'o/r', { ref: 'refs/heads/feat/x' })), { repo: 'o/r', branch: 'feat/x', hints: [{ kind: 'push', eventAt: at }] });
  assert.equal(mapEvent(ev(1, 'PushEvent', 'o/r', { ref: 'refs/heads/main' })), null, 'a push to the default branch is ignored');
  assert.equal(mapEvent(ev(1, 'PushEvent', 'o/r', { ref: 'refs/tags/v1' })), null);
  assert.equal(mapEvent(ev(1, 'WatchEvent', 'o/r', {})), null);
  assert.equal(mapEvent({ id: '1', type: 'PushEvent' }), null, 'a malformed event is skipped');
});

test('the first poll is a baseline: it remembers the newest id and refetches nothing; later polls return only newer events', async () => {
  const { ff, p } = poller([
    response(200, [prEv(30, 'closed', 5, { merged: true }), prEv(20, 'synchronize', 6)], { etag: 'E1', 'x-poll-interval': '60' }),
    response(200, [prEv(40, 'synchronize', 7), prEv(30, 'closed', 5, { merged: true })], { etag: 'E2' }),
    response(304),
  ]);
  const first = await p.poll('tok');
  assert.equal(first.ok, true); assert.deepEqual(first.prs, []); assert.deepEqual(first.branches, []);
  const second = await p.poll('tok');
  assert.deepEqual(second.prs.map(x => x.number), [7], 'only the event newer than the baseline');
  const third = await p.poll('tok');
  assert.equal(third.notModified, true); assert.deepEqual(third.prs, []);
  assert.equal(ff.calls[0].headers['if-none-match'], undefined);
  assert.equal(ff.calls[1].headers['if-none-match'], 'E1', 'the poll is conditional');
  assert.equal(ff.calls[2].headers['if-none-match'], 'E2');
  assert.match(ff.calls[0].url, /\/users\/me\/events/);
});

test('several events for one PR are one refetch with every hint; pushes dedupe per branch', async () => {
  const { p } = poller([
    response(200, []),
    response(200, [
      ev(55, 'PushEvent', 'o/r', { ref: 'refs/heads/feat' }),
      ev(54, 'PushEvent', 'o/r', { ref: 'refs/heads/feat' }),
      ev(53, 'IssueCommentEvent', 'o/r', { action: 'created', issue: { number: 5, pull_request: {} } }),
      ev(52, 'PullRequestReviewEvent', 'o/r', { action: 'created', pull_request: { number: 5 } }),
      ev(51, 'PushEvent', 'o/r', { ref: 'refs/heads/main' }),
    ]),
  ]);
  await p.poll('tok');
  const r = await p.poll('tok');
  assert.equal(r.prs.length, 1); assert.deepEqual(r.prs[0].hints.map(h => h.kind), ['review', 'comment']);
  assert.equal(r.branches.length, 1); assert.equal(r.branches[0].branch, 'feat'); assert.equal(r.branches[0].hints.length, 2);
});

test('X-Poll-Interval paces the next poll', async () => {
  const { p } = poller([response(200, [], { 'x-poll-interval': '90' })]);
  await p.poll('tok');
  assert.equal(p.nextPollMs(), 90000);
});

test('one event of each synced type is one refetch per target, carrying every hint', async () => {
  const { p } = poller([
    response(200, []),
    response(200, [
      ev(13, 'PushEvent', 'o/r', { ref: 'refs/heads/feat' }),
      ev(12, 'PullRequestReviewCommentEvent', 'o/r', { action: 'created', pull_request: { number: 5 } }),
      ev(11, 'PullRequestReviewEvent', 'o/r', { action: 'created', pull_request: { number: 5 } }),
      ev(10, 'PullRequestEvent', 'o/r', { action: 'closed', number: 5, pull_request: { number: 5, merged: true } }),
    ]),
  ]);
  await p.poll('tok'); // baseline
  const r = await p.poll('tok');
  assert.equal(r.prs.length, 1, 'the merge, the review and the review comment are one PR refetch');
  assert.deepEqual(r.prs[0].hints.map(h => h.kind).sort(), ['merged', 'review', 'review_comment']);
  assert.equal(r.branches.length, 1, 'the push is one branch refetch');
  assert.deepEqual(r.branches[0].hints.map(h => h.kind), ['push']);
});

test('no token, 401 and 403 are unavailable, not a crash; other failures back off', async () => {
  const none = await createUserEvents({ login: 'me', fetchImpl: async () => { throw new Error('no network'); } }).poll(null);
  assert.equal(none.unavailable, true); assert.equal(none.ok, false); assert.match(none.error, /no GitHub token for me/);
  const { p } = poller([response(401), response(403)]);
  const a = await p.poll('tok'); assert.equal(a.unavailable, true); assert.equal(a.status, 401);
  const b = await p.poll('tok'); assert.equal(b.unavailable, true); assert.ok(b.retryInMs > a.retryInMs, 'it backs off');
  assert.ok(!JSON.stringify([a, b]).includes('tok"'), 'no token in the result');
  const down = createUserEvents({ login: 'me', fetchImpl: async () => { throw new Error('boom'); } });
  const f = await down.poll('tok');
  assert.equal(f.ok, false); assert.equal(f.unavailable, undefined); assert.match(f.error, /boom/);
  const srv = await poller([response(500)]).p.poll('tok');
  assert.equal(srv.ok, false); assert.match(srv.error, /HTTP 500/);
});
