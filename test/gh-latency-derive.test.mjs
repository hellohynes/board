import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeriver } from '../lib/derive.mjs';

let clock = Date.parse('2026-12-09T12:00:00Z');
const NOW = () => clock;
const response = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: n => headers[String(n).toLowerCase()] ?? null }, json: async () => body });

// A fake gh whose PR state tests change between calls: `view` is the `gh pr view` JSON, `x` the GraphQL extras, `list` the `gh pr list` rows.
function gh(view = {}, x = {}) {
  const g = {
    view: { state: 'OPEN', reviewDecision: '', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [], latestReviews: [], headRefName: 'feat', headRefOid: 'aaa', updatedAt: '2026-12-09T11:00:00Z', mergedAt: '0001-01-01T00:00:00Z', closedAt: '0001-01-01T00:00:00Z', ...view },
    x: { isInMergeQueue: false, mergeQueueEntry: null, comments: { totalCount: 1, nodes: [{ createdAt: '2026-12-09T10:00:00Z' }] }, reviews: { totalCount: 0, nodes: [] }, commits: { nodes: [{ commit: { committedDate: '2026-12-09T09:00:00Z' } }] }, reviewThreads: { nodes: [] }, ...x },
    list: null, tokens: {}, calls: [],
  };
  g.fn = async (cmd, args, o) => {
    g.calls.push([cmd, ...args]);
    if (cmd !== 'gh') return { ok: false, error: 'no ' + cmd };
    if (args[0] === 'auth' && args[1] === 'token') { const t = g.tokens[args[3]]; return t ? { ok: true, stdout: t + '\n' } : { ok: false, error: 'no login' }; }
    if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(g.view) };
    if (args[0] === 'pr' && args[1] === 'list') return g.list ? { ok: true, stdout: JSON.stringify(g.list) } : { ok: false, error: 'no list' };
    if (args[0] === 'api') return { ok: true, stdout: JSON.stringify({ data: { repository: { pullRequest: g.x } } }) };
    return { ok: false, error: 'unexpected ' + args.join(' ') };
  };
  return g;
}
const make = (g, { cards = [], ...o } = {}) => {
  const lines = [];
  const d = createDeriver({ getBoard: () => ({ cards }), runner: g.fn, now: NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent', onLatency: e => lines.push(e), notificationsToken: 'tok', ...o });
  return { d, lines };
};

test('a refetch that finds a new comment logs it once, with the comment time as eventAt and the path as source', async () => {
  const g = gh(); const { d, lines } = make(g);
  await d.refetchPr('o/r', 5, { source: 'repo-event' });
  assert.deepEqual(lines, [], 'the first look at a PR is a baseline');
  g.x.comments = { totalCount: 2, nodes: [{ createdAt: '2026-12-09T11:59:30Z' }] };
  clock += 45e3;
  await d.refetchPr('o/r', 5, { source: 'refs' });
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], { repo: 'o/r', number: 5, kind: 'comment', eventAt: '2026-12-09T11:59:30.000Z', seenAt: new Date(clock).toISOString(), latencyMs: 75000, source: 'refs', watch: false });
  await d.refetchPr('o/r', 5, { source: 'repo-event' });
  assert.equal(lines.length, 1, 'the same change is not logged again by the next refetch');
});

test('a push seen through a user event keeps the event time; the live payload does not carry the latency facts', async () => {
  const g = gh(); const { d, lines } = make(g);
  await d.refetchPr('o/r', 5);
  g.view.headRefOid = 'bbb';
  await d.refetchPr('o/r', 5, { source: 'events', hints: [{ kind: 'push', eventAt: '2026-12-09T11:58:00Z' }] });
  assert.equal(lines[0].kind, 'push'); assert.equal(lines[0].source, 'events'); assert.equal(lines[0].eventAt, '2026-12-09T11:58:00.000Z');
  const pr = d.snapshot().prs['o/r#5'];
  assert.equal(pr.track, undefined); assert.equal(pr.commentCount, undefined);
});

test('a notification poll that learns a review decision logs a review with source notifications', async () => {
  const g = gh();
  const thread = { id: '1', updated_at: 'T1', reason: 'x', subject: { type: 'PullRequest', url: 'https://api.github.com/repos/o/r/pulls/5' } };
  const sent = [[], [thread]];
  const { d, lines } = make(g, { fetchImpl: async () => response(200, sent.shift() || []) });
  await d.refetchPr('o/r', 5);
  await d.pollNotifications(); // baseline poll
  g.view.reviewDecision = 'APPROVED';
  g.x.reviews = { totalCount: 1, nodes: [{ submittedAt: '2026-12-09T11:59:00Z' }] };
  await d.pollNotifications();
  assert.deepEqual(lines.map(l => [l.kind, l.source, l.eventAt]), [['review', 'notifications', '2026-12-09T11:59:00.000Z']]);
});

test('the reconcile logs what it finds with source reconcile, and flags the watched PR', async () => {
  const g = gh(); const cards = [{ id: 'a', prs: [{ n: 88156, repo: 'dialpad/firespotter' }, { n: 6, repo: 'o/r' }] }];
  const { d, lines } = make(g, { cards });
  g.list = [{ number: 88156, state: 'OPEN', title: 't', url: 'u', reviewDecision: '', isDraft: false, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', updatedAt: 'U' }, { number: 6, state: 'OPEN', title: 't', url: 'u', reviewDecision: '', isDraft: false, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', updatedAt: 'U' }];
  await d.refresh(true);
  assert.deepEqual(lines, [], 'the first reconcile only seeds the live state');
  // it merged in the queue; a comment landed on the other PR
  g.list = g.list.map(j => (j.number === 88156 ? { ...j, state: 'MERGED', mergedAt: '2026-12-09T11:50:00Z', closedAt: '2026-12-09T11:50:00Z' } : j));
  g.x.comments = { totalCount: 4, nodes: [{ createdAt: '2026-12-09T11:55:00Z' }] };
  await d.refresh(true);
  const byKind = Object.fromEntries(lines.map(l => [`${l.repo}#${l.number}`, l]));
  assert.equal(byKind['dialpad/firespotter#88156'].kind, 'merged'); assert.equal(byKind['dialpad/firespotter#88156'].source, 'reconcile');
  assert.equal(byKind['dialpad/firespotter#88156'].watch, true); assert.equal(byKind['dialpad/firespotter#88156'].eventAt, '2026-12-09T11:50:00.000Z');
  assert.equal(byKind['o/r#6'].kind, 'comment'); assert.equal(byKind['o/r#6'].watch, false);
  await d.refresh(true);
  assert.equal(lines.length, 2, 'a later reconcile with nothing new logs nothing');
});

test('a latency log that throws never stops a refetch', async () => {
  const g = gh(); const { d } = make(g, { onLatency: () => { throw new Error('disk full'); } });
  await d.refetchPr('o/r', 5);
  g.x.comments = { totalCount: 9, nodes: [{ createdAt: 'X' }] };
  const r = await d.refetchPr('o/r', 5);
  assert.ok(r.value);
});

test('the log is told which path noticed: a notification carries its thread reason, the reconcile says reconcile', async () => {
  const g = gh();
  const metas = [];
  const thread = { id: '1', updated_at: 'T1', reason: 'review_requested', subject: { type: 'PullRequest', url: 'https://api.github.com/repos/o/r/pulls/5' } };
  const sent = [[], [thread]];
  const d = createDeriver({
    getBoard: () => ({ cards: [{ id: 'a', prs: [{ n: 5, repo: 'o/r' }] }] }), runner: g.fn, now: NOW, sleep: async () => {},
    jiraTokenFile: '/nonexistent', notificationsToken: 'tok', onLatency: (e, m) => metas.push([e.source, e.kind, m && m.reason]),
    fetchImpl: async () => response(200, sent.shift() || []),
  });
  await d.refetchPr('o/r', 5); // baseline for the PR
  await d.pollNotifications(); // baseline poll: nothing refetched
  g.view.reviewDecision = 'APPROVED';
  g.x.reviews = { totalCount: 1, nodes: [{ submittedAt: '2026-12-09T11:59:00Z' }] };
  await d.pollNotifications();
  assert.deepEqual(metas, [['notifications', 'review', 'review_requested']]);
  // the next reconcile finds a comment the notification poll did not: recorded with its own path.
  g.x.comments = { totalCount: 2, nodes: [{ createdAt: '2026-12-09T11:59:30Z' }] };
  g.list = [{ number: 5, state: 'OPEN', title: 't', url: 'u', reviewDecision: '', isDraft: false, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', updatedAt: 'U' }];
  await d.refresh(true);
  const rec = metas.filter(m => m[0] === 'reconcile');
  assert.ok(rec.some(m => m[1] === 'comment'), 'the reconcile-caught comment is logged');
  assert.ok(rec.every(m => m[2] === 'reconcile'));
});

test('user events: each login gets its own token from gh, a missing one is unavailable, and no token reaches the snapshot', async () => {
  const g = gh(); g.tokens['hynes-dialpad'] = 'work-secret';
  const seen = [];
  const evs = [{ id: '5', type: 'PushEvent', repo: { name: 'o/r' }, payload: { ref: 'refs/heads/feat' }, created_at: 'T' }];
  const { d } = make(g, { fetchImpl: async (url, o) => { seen.push([url, o.headers.authorization]); return response(200, evs); } });
  assert.deepEqual(d.userEventLogins(), ['hynes-dialpad', 'hellohynes']);
  const work = await d.pollUserEvents('hynes-dialpad');
  const personal = await d.pollUserEvents('hellohynes');
  assert.equal(work.ok, true); assert.equal(personal.unavailable, true);
  assert.deepEqual(seen, [['https://api.github.com/users/hynes-dialpad/events?per_page=100', 'Bearer work-secret']], 'no request without a token');
  assert.ok(g.calls.some(c => c.join(' ') === 'gh auth token -u hellohynes'));
  assert.ok(!g.calls.some(c => /auth (switch|login)/.test(c.join(' '))));
  const u = d.snapshot().sources.userEvents;
  assert.equal(u.ok, false); assert.equal(u.unavailable, true); assert.match(u.error, /hellohynes: no GitHub token/);
  assert.equal(u.accounts['hynes-dialpad'].ok, true); assert.equal(u.accounts.hellohynes.unavailable, true);
  assert.ok(!JSON.stringify(d.snapshot()).includes('work-secret'));
});

test('user events: a 401 drops the cached token so the next poll reads it again, and the source stays quiet instead of crashing', async () => {
  const g = gh(); g.tokens['hynes-dialpad'] = 'old';
  const answers = [response(401), response(200, [])];
  const { d } = make(g, { userEventLogins: ['hynes-dialpad'], fetchImpl: async () => answers.shift() });
  const a = await d.pollUserEvents('hynes-dialpad');
  assert.equal(a.unavailable, true); assert.equal(d.snapshot().sources.userEvents.ok, false);
  g.tokens['hynes-dialpad'] = 'new';
  const b = await d.pollUserEvents('hynes-dialpad');
  assert.equal(b.ok, true); assert.equal(d.snapshot().sources.userEvents.ok, true);
  assert.equal(g.calls.filter(c => c[1] === 'auth').length, 2, 'the token was read again after the 401');
});
