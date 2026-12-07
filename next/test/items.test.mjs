import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupItems, isParked, isWeak, itemGroup, nowCount, parkedCount, queuedCount, queuedItems, sectionRows, splitWeak, WEAK_SCORE } from '../src/lib/items.js';

const it = (id, extra = {}) => ({ id, source: 'event', title: 't' + id, needsYou: false, state: 'new', priority: 'brief', ...extra });
const topicIt = (id, topicId, extra = {}) => it(id, { topicId, topic: { id: topicId, name: topicId.split(':')[1], kind: 'stream' }, why: topicId + ': a stream you work in', score: 2, ...extra });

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

test('items group by task, or by a specific topic; a stream topic is too broad to group; a needs-you group opens by default', () => {
  const stream = id => ({ id: 'stream:' + id, name: id, kind: 'stream' });
  const rows = sectionRows([
    it(1, { taskId: 'card-a', topicId: 'stream:a', topic: stream('a'), at: '2026-12-01T10:00:00.000Z', brief: 'older brief' }),
    it(2, { taskId: 'card-b', topicId: 'stream:a', topic: stream('a') }),
    it(3, { taskId: 'card-a', topicId: 'repo:r', topic: { id: 'repo:r', name: 'r', kind: 'repo' }, at: '2026-12-02T10:00:00.000Z', brief: 'newer brief', needsYou: true }),
    it(4, { topicId: 'stream:c', topic: stream('c') }),
  ]);
  assert.deepEqual(rows.map(r => r.kind), ['group', 'item', 'item'], 'the same card groups even with different topics; a stream topic alone does not');
  const g = rows[0];
  assert.equal(g.taskId, 'card-a');
  assert.deepEqual(g.items.map(i => i.id), [1, 3], 'both items of the task are in the group, in section order');
  assert.equal(g.newest.id, 3, 'the newest item speaks for the group');
  assert.equal(g.newest.brief, 'newer brief');
  assert.equal(g.needsYou, true);
  assert.equal(g.openByDefault, true, 'one item that needs you opens the whole group');
  assert.equal(rows[1].item.id, 2, 'a card with one item is a plain row');
  assert.equal(rows[2].item.id, 4, 'an item in a stream topic is a plain row');
  const byTopic = sectionRows([
    it(5, { topicId: 'repo:r', topic: { id: 'repo:r', name: 'r', kind: 'repo' } }),
    it(6, { topicId: 'repo:r', topic: { id: 'repo:r', name: 'r', kind: 'repo' } }),
  ])[0];
  assert.equal(byTopic.kind, 'group'); assert.equal(byTopic.topicId, 'repo:r');
  const calm = sectionRows([it(7, { taskId: 'c' }), it(8, { taskId: 'c' })])[0];
  assert.equal(calm.openByDefault, false, 'a group with nothing that needs you starts closed');
});

test('the weak-match cutoff hides low topic scores from watch and brief, never from now or parked, and the toggle brings them back', () => {
  assert.equal(WEAK_SCORE, 2);
  const strong = topicIt(1, 'stream:a', { score: 2 });
  const weak = topicIt(2, 'stream:a', { score: 1 });
  const needNow = topicIt(3, 'stream:a', { score: 1, priority: 'now', needsYou: true });
  const noTopic = it(4, { topicId: null, score: 0 });
  const parked = it(5, { state: 'parked', score: 0 });
  assert.equal(isWeak(weak), true, 'one shared word is below the cutoff');
  assert.equal(isWeak(strong), false);
  assert.equal(isWeak(needNow), false, 'a now item is never weak');
  assert.equal(isWeak(parked), false, 'a parked item keeps its own section');
  assert.equal(isWeak(noTopic), true, 'no topic match is the weakest match');
  const { shown, weak: hidden } = splitWeak([strong, weak, needNow, noTopic, parked]);
  assert.deepEqual(shown.map(i => i.id), [1, 3, 5]);
  assert.deepEqual(hidden.map(i => i.id), [2, 4]);
  // ui.nowWeak off draws `shown`; on draws both lists. The toggle state itself is saved in board.layout.
  const visible = on => (on ? [...shown, ...hidden] : shown);
  assert.deepEqual(visible(false).map(i => i.id), [1, 3, 5]);
  assert.deepEqual(visible(true).map(i => i.id), [1, 3, 5, 2, 4]);
});
