import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laneShowsType, resolveCard, waitType } from '../src/lib/effortcards.js';

test('an older round opens its head, with the round that was asked for', () => {
  const byId = { old: { id: 'old', collapsedInto: 'head' }, head: { id: 'head' }, lost: { id: 'lost', collapsedInto: 'gone' } };
  assert.deepEqual(resolveCard(byId, 'old'), { id: 'head', round: 'old' });
  assert.deepEqual(resolveCard(byId, 'head'), { id: 'head', round: null });
  assert.deepEqual(resolveCard(byId, 'lost'), { id: 'lost', round: null }, 'a head that is not in the payload falls back to the card');
  assert.deepEqual(resolveCard(byId, 'nope'), { id: 'nope', round: null });
});

test('a card waiting on you is Decide only when a decision has open questions, else Do', () => {
  const w = extra => ({ col: 'blocked', status: 'Needs decision', ...extra });
  assert.equal(waitType(w({ decision: { open: ['q1'] } })), 'decide');
  assert.equal(waitType(w({ drawer: { options: [{ id: 'a' }] } })), 'do', 'a hand card with options is still yours to do');
  assert.equal(waitType(w({ drawer: { summary: 'Run the GitHub test from local Beacon' } })), 'do');
  assert.equal(waitType(w({ decision: { open: [] } })), 'do');
  assert.equal(waitType({ col: 'building', decision: { open: ['q1'] } }), null);
});

test('the lane shows the chip only when it holds both types', () => {
  const decide = { col: 'blocked', status: 'Needs decision', decision: { open: ['q'] } }, doIt = { col: 'blocked', status: 'Needs decision', drawer: {} };
  assert.equal(laneShowsType([decide, decide]), false);
  assert.equal(laneShowsType([doIt]), false);
  assert.equal(laneShowsType([decide, doIt]), true);
  assert.equal(laneShowsType([]), false);
});

// PR chips on effort cards: the input is a real roll-up (lib/rollup.mjs), as the server sends it.
import { rollupCards } from '../../lib/rollup.mjs';
import { MAX_EFFORT_PRS, effortPrs, itemPrs, rowPrLabel } from '../src/lib/effortcards.js';

const item = (id, col, prs = [], extra = {}) => ({ id, effortId: 'e1', col, title: id, status: '', updatedAt: `2026-12-1${id.length}T00:00:00Z`, prs, ...extra });
const pr = (n, state = 'open', repo = 'a/b') => ({ n, repo, state });
const prsOf = c => c.prs || [];
const cardFor = items => {
  const [ec] = rollupCards([{ id: 'e1', title: 'Skills and plugins', state: 'open' }], items);
  return { ec, byId: Object.fromEntries(items.map(i => [i.id, i])) };
};

test('an effort with no PR shows none; one open PR shows one', () => {
  const none = cardFor([item('a', 'progress')]);
  assert.deepEqual(effortPrs(none.ec, none.byId, prsOf), []);
  const one = cardFor([item('a', 'review', [pr(1881)], { status: 'Ready to merge' })]);
  assert.deepEqual(effortPrs(one.ec, one.byId, prsOf).map(p => p.n), [1881]);
});

test('five open PRs come back in full (the card cuts to three and says +N), the driving item first', () => {
  const items = [item('a', 'review', [pr(1), pr(2)]), item('bb', 'progress', [pr(3)]), item('ccc', 'review', [pr(4)], { status: 'Ready to merge' }), item('dddd', 'review', [pr(5)])];
  const { ec, byId } = cardFor(items);
  assert.equal(ec.col, 'review');
  assert.equal(ec.driverItemId, 'ccc');
  const all = effortPrs(ec, byId, prsOf).map(p => p.n);
  assert.deepEqual(all, [4, 1, 2, 3, 5], 'the PR of the item that sets the column leads, the rest follow in item order');
  assert.equal(all.length - MAX_EFFORT_PRS, 2, 'two sit behind +2');
});

test('a merged or closed PR is not shown, and the same PR on two items shows once', () => {
  const items = [item('a', 'review', [pr(7, 'merged'), pr(8, 'closed'), pr(9)]), item('bb', 'review', [pr(9), pr(9, 'open', 'c/d')])];
  const { ec, byId } = cardFor(items);
  assert.deepEqual(effortPrs(ec, byId, prsOf).map(p => `${p.repo}#${p.n}`), ['a/b#9', 'c/d#9']);
});

test('PRs of an item in a section count; an item the card does not hold does not', () => {
  const efforts = [{ id: 'e1', title: 'Parent', state: 'open' }, { id: 'e2', title: 'Kid', state: 'open', parent_id: 'e1' }];
  const items = [item('a', 'building', [pr(1)]), item('bb', 'ready', [pr(2)], { effortId: 'e2' }), item('ccc', 'building', [pr(3)], { archived: true })];
  const [ec] = rollupCards(efforts, items);
  const byId = Object.fromEntries(items.map(i => [i.id, i]));
  assert.deepEqual(effortPrs(ec, byId, prsOf).map(p => p.n), [2, 1]);
});

test('an item row lists open PRs first; a Now row names its PR only when the sentence does not', () => {
  assert.deepEqual(itemPrs({ prs: [pr(1, 'merged'), pr(2)] }, prsOf).map(p => p.n), [2, 1]);
  assert.equal(rowPrLabel({ title: 'Merge approved work', card: { title: 'Skills', prs: [pr(1881), pr(1882)] } }, prsOf), '#1881 +1');
  assert.equal(rowPrLabel({ title: 'PR #1881 has 2 review threads', card: { prs: [pr(1881)] } }, prsOf), '', 'already in the sentence');
  assert.equal(rowPrLabel({ title: 'PR #18810 is stuck', card: { prs: [pr(1881)] } }, prsOf), '#1881', '#18810 is a different PR');
  assert.equal(rowPrLabel({ title: 'x', card: { prs: [pr(5, 'merged')] } }, prsOf), '');
  assert.equal(rowPrLabel({ title: 'x' }, prsOf), '');
});
