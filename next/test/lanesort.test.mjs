import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SORT, enteredAt, isNewInLane, sortLane, sortOrDefault, waitingText } from '../src/lib/lanesort.js';

const H = 36e5, NOW = Date.parse('2026-12-10T12:00:00.000Z');
const ago = h => new Date(NOW - h * H).toISOString();
const card = (id, o = {}) => ({ id, stream: 'alpha', ...o });
const ids = groups => groups.flatMap(g => g.cards.map(c => c.id));
const at = c => enteredAt(c);
const names = { alpha: 'Alpha stream', beta: 'Beta stream' };
const opts = (extra = {}) => ({ at, streamName: id => names[id], ...extra });

const lane = [
  card('old', { colSince: ago(72), stream: 'beta' }),
  card('new', { colSince: ago(1) }),
  card('mid', { colSince: ago(10), stream: 'beta' }),
  card('none', { stream: '' }),
];

test('newest first by the time the card entered the lane, a card with no time last', () => {
  assert.deepEqual(ids(sortLane(lane, 'newest', opts())), ['new', 'mid', 'old', 'none']);
  assert.equal(DEFAULT_SORT, 'newest');
  assert.equal(sortOrDefault('nonsense'), 'newest');
});

test('lane entry beats first seen, and first seen beats last touched', () => {
  const t = ago(5);
  assert.equal(enteredAt({ colSince: t, createdAt: ago(50), touchedAt: ago(1) }), Date.parse(t));
  assert.equal(enteredAt({ createdAt: t, touchedAt: ago(1) }), Date.parse(t));
  assert.equal(enteredAt({ touchedAt: t }), Date.parse(t));
  assert.equal(enteredAt({ colSince: 'soon' }, 123), 123, 'an unreadable time falls back to the caller age');
  assert.equal(enteredAt({}), null);
});

test('oldest first puts the longest wait on top and still leaves unknown times last', () => {
  assert.deepEqual(ids(sortLane(lane, 'oldest', opts())), ['old', 'mid', 'new', 'none']);
});

test('equal times keep a stable order by id, in both directions', () => {
  const same = [card('b', { colSince: ago(2) }), card('c', { colSince: ago(2) }), card('a', { colSince: ago(2) })];
  assert.deepEqual(ids(sortLane(same, 'newest', opts())), ['a', 'b', 'c']);
  assert.deepEqual(ids(sortLane(same, 'oldest', opts())), ['a', 'b', 'c']);
});

test('by stream: groups A to Z by stream name, newest first inside, cards without a stream in a last group', () => {
  const out = sortLane(lane, 'stream', opts());
  assert.deepEqual(out.map(g => g.title), ['Alpha stream', 'Beta stream', 'No stream']);
  assert.deepEqual(out.map(g => g.cards.map(c => c.id)), [['new'], ['mid', 'old'], ['none']]);
});

test('by stream falls back to the stream id when the name is unknown', () => {
  const out = sortLane([card('x', { stream: 'zeta', colSince: ago(1) })], 'stream', opts());
  assert.equal(out[0].title, 'zeta');
});

test('needs me first: cards waiting on you, then the rest, newest first in each part', () => {
  const needsMe = c => c.id === 'old' || c.id === 'none';
  assert.deepEqual(ids(sortLane(lane, 'mine', opts({ needsMe }))), ['old', 'none', 'new', 'mid']);
});

test('an empty lane gives no cards in every mode', () => {
  for (const m of ['newest', 'oldest', 'stream', 'mine']) assert.deepEqual(ids(sortLane([], m, opts())), []);
});

test('the waiting line names days after two days, hours after one, and nothing when unknown', () => {
  assert.equal(waitingText(NOW - 72 * H, NOW), 'waiting 3d');
  assert.equal(waitingText(NOW - 5.5 * H, NOW), 'waiting 5h');
  assert.equal(waitingText(NOW - 0.2 * H, NOW), 'waiting under 1h');
  assert.equal(waitingText(null, NOW), '');
});

test('New: arrived after the baseline and never opened; opening clears it until the card moves again', () => {
  const baseline = NOW - 24 * H, c = card('c');
  assert.equal(isNewInLane(c, NOW - 2 * H, {}, baseline), true);
  assert.equal(isNewInLane(c, NOW - 30 * H, {}, baseline), false, 'already there when the board was first opened');
  assert.equal(isNewInLane(c, NOW - 2 * H, { c: NOW - 2 * H }, baseline), false, 'opened since it arrived');
  assert.equal(isNewInLane(c, NOW - 1 * H, { c: NOW - 2 * H }, baseline), true, 'it moved lanes after it was opened');
  assert.equal(isNewInLane(c, null, {}, baseline), false, 'no time, no marker');
});
