import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupItems, itemGroup, isParked, nowCount, parkedCount, queuedCount, queuedItems } from '../src/lib/items.js';

const it = (id, extra = {}) => ({ id, source: 'event', title: 't' + id, needsYou: false, state: 'new', priority: 'brief', ...extra });

test('items group by priority into Do now, Keep an eye on and Briefing; parked is separate and resolved leaves', () => {
  const items = [
    it(1, { priority: 'now' }), it(2, { priority: 'watch' }), it(3), it(4, { priority: 'watch', state: 'seen' }),
    it(5, { state: 'parked' }), it(6, { state: 'paused' }), it(7, { state: 'dismissed' }), it(8, { state: 'done', priority: 'now' }),
  ];
  const g = groupItems(items);
  assert.deepEqual(g.now.map(x => x.id), [1]);
  assert.deepEqual(g.watch.map(x => x.id), [2, 4]);
  assert.deepEqual(g.brief.map(x => x.id), [3]);
  assert.deepEqual(g.parked.map(x => x.id), [5, 6]);
  assert.equal(itemGroup(items[6]), 'resolved');
  assert.equal(isParked(items[5]), true);
});

test('the queue is new items that are not parked; parked has its own count', () => {
  const items = [it(1), it(2, { state: 'seen' }), it(3, { state: 'parked' }), it(4, { state: 'dismissed' }), it(5, { state: 'new', priority: 'now' })];
  assert.deepEqual(queuedItems(items).map(x => x.id), [1, 5]);
  assert.equal(queuedCount(items), 2);
  assert.equal(parkedCount(items), 1);
});

test('the header count is the items that need you and are not resolved or parked', () => {
  assert.equal(nowCount([it(1, { needsYou: true }), it(2, { needsYou: true, state: 'seen' }), it(3, { needsYou: true, state: 'parked' }), it(4, { needsYou: true, state: 'dismissed' }), it(5)]), 2);
  assert.equal(nowCount([]), 0);
});
