import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveColumn, applyColumns } from '../lib/placement.mjs';

const NOW = Date.parse('2026-12-17T12:00:00Z'), fresh = new Date(NOW - 864e5).toISOString();
const open = branch => ({ state: 'open', mergeable: null, checks: { pass: 5, fail: 0, pending: 0 }, updatedAt: fresh, branch });
const prCard = (id, n, branch) => ({ id, col: 'review', status: 'Awaiting review', prs: [{ n, repo: 'o/r', state: 'open' }], branch });
const term = (address, status, cwd) => ({ address, name: 'worker-' + address, state: 'live', status, cwd });
const live = (terminals, worktrees) => ({
  prs: { 'o/r#1': open('feat/x'), 'o/r#2': open('feat/y'), 'o/r#3': open('feat/z'), 'o/r#4': open('feat/w'), 'o/r#5': open('feat/v') },
  agents: {}, terminals, worktrees,
});
const trees = [{ path: '~/wt/x', branch: 'feat/x' }, { path: '~/wt/y', branch: 'feat/y' }, { path: '~/wt/w', branch: 'feat/other' }, { path: '~/wt/v', branch: 'feat/v' }];

test('an agent on a PR branch is activity, not a stage: the card stays where its PR says', () => {
  const l = live([
    term('a', 'working', '~/wt/x'),         // the worktree folder itself
    term('b', 'working', '~/wt/y/src/lib'), // a subfolder of it
    term('c', 'working', '~/wt/w'),         // a worktree on a different branch than PR 4's
    term('d', 'idle', '~/wt/v'),            // right branch, but the agent is idle
  ], trees);
  const out = Object.fromEntries(applyColumns([prCard('x', 1, 'feat/x'), prCard('y', 2, 'feat/y'), prCard('z', 3, 'feat/z'), prCard('w', 4, 'feat/w'), prCard('v', 5, 'feat/v')], l, NOW).map(c => [c.id, c]));
  for (const id of ['x', 'y']) { assert.equal(out[id].col, 'review', id); assert.equal(out[id].status, 'Awaiting review'); assert.equal(out[id].activity, 'working'); assert.match(out[id].colFrom, /awaiting review/); }
  for (const id of ['z', 'w', 'v']) { assert.equal(out[id].col, 'review', id + ' stays in review'); assert.equal(out[id].status, 'Awaiting review'); assert.equal(out[id].activity, undefined); }
});

test('the activity goes once the agent stops, and a sibling folder name does not match', () => {
  const card = prCard('x', 1, 'feat/x');
  assert.equal(deriveColumn(card, live([term('a', 'working', '~/wt/x')], trees), NOW).activity, 'working');
  assert.equal(deriveColumn(card, live([term('a', 'idle', '~/wt/x')], trees), NOW).activity, undefined);
  assert.equal(deriveColumn(card, live([term('a', 'working', '~/wt/x-other')], trees), NOW).activity, undefined, '~/wt/x-other is not inside ~/wt/x');
});

test('an approved clean PR with an agent on its branch is Review, Ready to merge, activity working; a draft with an agent is In Progress; a merged PR is not touched', () => {
  const l = live([term('a', 'working', '~/wt/x')], trees);
  l.prs['o/r#1'] = { ...open('feat/x'), state: 'approved', mergeState: 'CLEAN', mergeable: true };
  const ready = deriveColumn(prCard('x', 1, 'feat/x'), l, NOW);
  assert.equal(ready.col, 'review'); assert.equal(ready.status, 'Ready to merge'); assert.equal(ready.activity, 'working');
  l.prs['o/r#1'] = { ...open('feat/x'), draft: true };
  const draft = deriveColumn(prCard('x', 1, 'feat/x'), l, NOW);
  assert.equal(draft.col, 'progress'); assert.equal(draft.status, 'Working'); assert.equal(draft.activity, 'working');
  l.prs['o/r#1'] = { ...open('feat/x'), state: 'merged' };
  const done = deriveColumn(prCard('x', 1, 'feat/x'), l, NOW);
  assert.equal(done.col, 'done'); assert.equal(done.activity, undefined);
});
