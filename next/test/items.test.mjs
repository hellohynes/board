import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupItems, itemGroup, nowCount } from '../src/lib/items.js';

const it = (id, extra = {}) => ({ id, source: 'event', title: 't' + id, needsYou: false, state: 'new', ...extra });

test('items group into Needs you, Changed and Rest, and resolved ones leave the panel', () => {
  const items = [it(1, { needsYou: true }), it(2), it(3, { state: 'seen' }), it(4, { state: 'paused' }), it(5, { state: 'dismissed' }), it(6, { state: 'done', needsYou: true })];
  const g = groupItems(items);
  assert.deepEqual(g.needs.map(x => x.id), [1]);
  assert.deepEqual(g.changed.map(x => x.id), [2]);
  assert.deepEqual(g.rest.map(x => x.id), [3, 4]);
  assert.equal(itemGroup(items[4]), 'resolved');
});

test('the header count is the items that need you and are not resolved', () => {
  assert.equal(nowCount([it(1, { needsYou: true }), it(2, { needsYou: true, state: 'seen' }), it(3, { needsYou: true, state: 'dismissed' }), it(4)]), 2);
  assert.equal(nowCount([]), 0);
});
