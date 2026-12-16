import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeriver } from '../lib/derive.mjs';

// A fake gh with no list call (so every PR gets its own `gh pr view`), recording the order of the views.
function fake(states = {}) {
  const order = [];
  const view = n => ({ state: states[n] || 'OPEN', reviewDecision: '', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [], latestReviews: [], headRefName: 'b' + n, headRefOid: 'a', updatedAt: '2026-12-09T10:00:00Z' });
  const fn = async (cmd, args) => {
    if (cmd !== 'gh') return { ok: false, error: 'no ' + cmd };
    if (args[0] === 'pr' && args[1] === 'view') { order.push(Number(args[2])); return { ok: true, stdout: JSON.stringify(view(Number(args[2]))) }; }
    if (args[0] === 'pr' && args[1] === 'list') return { ok: false, error: 'no list' };
    if (args[0] === 'api') return { ok: true, stdout: JSON.stringify({ data: { repository: { pullRequest: { isInMergeQueue: false, mergeQueueEntry: null, reviewThreads: { nodes: [] }, comments: { totalCount: 0, nodes: [] }, reviews: { totalCount: 0, nodes: [] }, commits: { nodes: [] } } } } }) };
    return { ok: false, error: 'unexpected ' + args.join(' ') };
  };
  return { fn, order };
}
const cards = [{ id: 'c', prs: [1, 2, 3, 4].map(n => ({ repo: 'o/r', n })) }];
const make = (g, over = {}) => createDeriver({ getBoard: () => ({ cards }), runner: g.fn, sleep: async () => {}, jiraTokenFile: '/nonexistent', notificationsToken: 'tok', ...over });

test('PRs the queue names are fetched first, then open ones, then merged or closed ones', async () => {
  const g = fake({ 1: 'MERGED' });
  const d = make(g, { getPriorityPrs: () => ['o/r#3'] });
  await d.refresh(true);
  assert.deepEqual(g.order, [3, 1, 2, 4], 'first pass: the queue PR first, the rest in card order (none known yet)');
  g.order.length = 0;
  await d.refresh(true);
  assert.deepEqual(g.order.slice(0, 1), [3], 'the queue PR stays first');
  assert.equal(g.order.at(-1), 1, 'a PR already known to be merged goes last');
  assert.deepEqual([...g.order].sort(), [1, 2, 3, 4]);
});

test('with no queue PRs the order is open first, known-merged last', async () => {
  const g = fake({ 2: 'CLOSED' });
  const d = make(g);
  await d.refresh(true);
  g.order.length = 0;
  await d.refresh(true);
  assert.deepEqual(g.order, [1, 3, 4, 2]);
});

test('every PR of a card in In review or Needs changes is fetched before the others, so a merged one leaves the column', async () => {
  const board = [{ id: 'a', col: 'building', prs: [{ repo: 'o/r', n: 1 }, { repo: 'o/r', n: 2 }] }, { id: 'b', col: 'review', prs: [{ repo: 'o/r', n: 3 }] }, { id: 'c', col: 'needs', prs: [{ repo: 'o/r', n: 4 }] }];
  const g = fake({ 3: 'MERGED' });
  const d = createDeriver({ getBoard: () => ({ cards: board }), runner: g.fn, sleep: async () => {}, jiraTokenFile: '/nonexistent', notificationsToken: 'tok' });
  await d.refresh(true);
  assert.deepEqual(g.order.slice(0, 2).sort(), [3, 4], 'the review and needs-changes PRs come first');
  assert.equal(d.snapshot().prs['o/r#3'].state, 'merged');
});
