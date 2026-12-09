import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeriver } from '../lib/derive.mjs';
import { openDb } from '../lib/db.mjs';
import { importBranches, updateBranchFromPr, stageForPr } from '../lib/branches.mjs';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const iso = t => new Date(t).toISOString();

// A fetch response with the header object the poller reads.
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
const thread = (id, n, updatedAt, repo = 'o/r') => ({ id, updated_at: updatedAt, reason: 'review_requested', subject: { type: 'PullRequest', url: `https://api.github.com/repos/${repo}/pulls/${n}` } });
const prJson = (over = {}) => ({ state: 'OPEN', reviewDecision: 'APPROVED', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [{ conclusion: 'SUCCESS', status: 'COMPLETED' }], latestReviews: [], headRefName: 'feat', updatedAt: 'T', ...over });

// A runner that answers the PR view and the GraphQL extras, counting the views.
function runner(pr = prJson(), extras = { isInMergeQueue: true, mergeQueueEntry: { state: 'QUEUED' }, reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }] } }) {
  const r = { views: 0, graphql: 0 };
  r.fn = async (cmd, args) => {
    if (cmd !== 'gh') return { ok: false, error: 'unexpected ' + cmd };
    if (args[0] === 'pr' && args[1] === 'view') { r.views += 1; return { ok: true, stdout: JSON.stringify(pr) }; }
    if (args[0] === 'api') { r.graphql += 1; return { ok: true, stdout: JSON.stringify({ data: { repository: { pullRequest: extras } } }) }; }
    return { ok: false, error: 'unexpected gh ' + args.join(' ') };
  };
  return r;
}
const derive = (fetchFn, run) => createDeriver({ getBoard: () => ({ cards: [] }), runner: run.fn, fetchImpl: fetchFn, notificationsToken: 'tok', now: () => NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent' });

test('a 304 notifications poll changes nothing: no PR refetch, and the next poll sends If-Modified-Since', async () => {
  const ff = fakeFetch([
    response(200, [], { 'last-modified': 'LM1', 'x-poll-interval': '30' }), // baseline
    response(200, [thread('1', 5, 'T1')]), // a change
    response(304),
  ]);
  const run = runner();
  const d = derive(ff.fn, run);
  await d.pollNotifications();
  assert.equal(run.views, 0, 'the first poll is a baseline, not a change');
  await d.pollNotifications();
  assert.equal(run.views, 1, 'the changed PR is refetched once');
  const afterChange = JSON.stringify(d.snapshot().prs);
  const third = await d.pollNotifications();
  assert.equal(third.notModified, true);
  assert.equal(run.views, 1, '304 refetches nothing');
  assert.equal(JSON.stringify(d.snapshot().prs), afterChange, '304 leaves the live PR state unchanged');
  assert.equal(ff.calls[2].headers['if-modified-since'], 'LM1', 'the poll is conditional');
  assert.equal(d.nextPollMs(), 30000, 'X-Poll-Interval paces the next poll');
});

test('a changed PullRequest triggers exactly one targeted refetch, even from several notification threads', async () => {
  const ff = fakeFetch([
    response(200, []), // baseline
    response(200, [thread('a', 5, 'T1'), thread('b', 5, 'T1')]), // two threads, one PR
    response(304),
    response(200, [thread('a', 5, 'T1'), thread('b', 5, 'T1')]), // same updated_at: unchanged
    response(200, [thread('a', 5, 'T2'), thread('b', 5, 'T1')]), // one changed
  ]);
  const run = runner();
  const d = derive(ff.fn, run);
  await d.pollNotifications();
  await d.pollNotifications();
  assert.equal(run.views, 1, 'two threads for the same PR are one refetch');
  await d.pollNotifications(); // 304
  await d.pollNotifications(); // same updated_at
  assert.equal(run.views, 1, 'an unchanged thread refetches nothing');
  await d.pollNotifications(); // changed
  assert.equal(run.views, 2, 'a changed thread refetches its PR once');
  const v = d.snapshot().prs['o/r#5'];
  assert.equal(v.state, 'approved'); assert.equal(v.unresolvedThreads, 1); assert.equal(v.mergeQueue, 'QUEUED');
});

test('a notifications token without the scope is unavailable, not a crash, and the source says so', async () => {
  const ff = fakeFetch([response(403, { message: 'Forbidden' })]);
  const run = runner();
  const d = derive(ff.fn, run);
  const r = await d.pollNotifications();
  assert.equal(r.unavailable, true);
  assert.equal(run.views, 0);
  const s = d.snapshot().sources.notifications;
  assert.equal(s.ok, false); assert.equal(s.unavailable, true); assert.match(s.error, /notifications scope|403/);
  // no token at all is the same kind of answer
  const none = createDeriver({ getBoard: () => ({ cards: [] }), runner: async () => ({ ok: false, error: 'no gh' }), fetchImpl: ff.fn, now: () => NOW, jiraTokenFile: '/nonexistent' });
  assert.equal((await none.pollNotifications()).unavailable, true);
});

test('a failed poll backs off and marks the source degraded; the last good poll time stays', async () => {
  const ff = fakeFetch([response(200, [], { 'last-modified': 'LM' }), response(500, {})]);
  const run = runner();
  const d = derive(ff.fn, run);
  await d.pollNotifications();
  const good = d.snapshot().sources.notifications.at;
  const r = await d.pollNotifications();
  const s = d.snapshot().sources.notifications;
  assert.equal(s.ok, false); assert.match(s.error, /HTTP 500/); assert.equal(s.at, good, 'the last good poll time is kept');
  assert.ok(r.retryInMs > 60e3, 'a failure waits longer than the normal interval');
});

test('a live PR record updates the branch ledger, and a stage change writes exactly one branch_stage event', () => {
  const db = openDb(':memory:');
  const row = { repo: 'ada', org: 'ada', effort: 'dialtone-resizable', branch: 'feat', worktree: '/w', pr: { number: 5, state: 'OPEN', unresolved_threads: 3, threads: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] }, stage: 'review', next: { action: 'queue it', who: 'me', batch: 'queue-approved' }, ownership: {}, close_out_candidate: false };
  importBranches(db, [row]);
  assert.equal(stageForPr({ state: 'approved', mergeState: 'CLEAN' }), 'approved');
  const value = { state: 'approved', mergeState: 'CLEAN', mergeable: true, checks: { pass: 2, fail: 0, pending: 0 }, unresolvedThreads: 1, mergeQueue: 'QUEUED', updatedAt: '2026-12-09T11:00:00Z' };
  const first = updateBranchFromPr(db, { repo: 'ada', number: 5, value });
  assert.equal(first.events, 1, 'review -> approved is one event');
  const ev = db.prepare("SELECT kind, stream_id, facts FROM events WHERE kind = 'branch_stage'").all();
  assert.equal(ev.length, 1); assert.equal(ev[0].stream_id, 'dialtone-resizable'); assert.match(ev[0].facts, /review -> approved/);
  const saved = db.prepare('SELECT stage, data FROM branches WHERE repo = ? AND branch = ?').get('ada', 'feat');
  assert.equal(saved.stage, 'approved');
  const data = JSON.parse(saved.data);
  assert.equal(data.pr.unresolved_threads, 1); assert.equal(data.pr.merge_queue, 'QUEUED'); assert.equal(data.pr.threads.length, 1);
  const again = updateBranchFromPr(db, { repo: 'ada', number: 5, value });
  assert.equal(again.events, 0, 'the same stage again writes no event');
  db.close();
});
