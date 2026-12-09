import { test } from 'node:test';
import assert from 'node:assert/strict';
import { healthItems } from '../src/lib/health.js';

const W = id => `The card writer could not update "${id}": the model timed out`;

test('card-writer and board-file failures become board-health lines, one per kind, not toasts', () => {
  assert.deepEqual(healthItems([]), []);
  const one = healthItems([W('a')]);
  assert.equal(one.length, 1); assert.equal(one[0].key, 'scribe'); assert.match(one[0].text, /could not update a \(the old text stays\)/);
  const many = healthItems([W('a'), W('b'), 'cards/x.json is not valid JSON']);
  assert.deepEqual(many.map(h => h.key), ['scribe', 'files']);
  assert.match(many[0].text, /2 cards.*: a, b/);
  assert.equal(many[1].text, 'cards/x.json is not valid JSON');
  assert.deepEqual(many[0].details, [W('a'), W('b')], 'the raw messages stay available as details');
});

test('board health shows the last notification poll and the last full reconcile, and warns only when a clock is overdue', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const fresh = healthItems([], { notificationsAt: '2026-12-09T11:59:00Z', reconcileAt: '2026-12-09T11:30:00Z' }, now);
  const line = fresh.find(h => h.key === 'sync');
  assert.ok(line); assert.match(line.text, /events polled \d\d:\d\d/); assert.match(line.text, /reconcile \d\d:\d\d/);
  assert.equal(line.warn, false, 'a healthy sync line does not turn the footer into a warning');
  const late = healthItems([], { notificationsAt: '2026-12-09T11:00:00Z', reconcileAt: '2026-12-09T09:00:00Z' }, now).find(h => h.key === 'sync');
  assert.match(late.text, /events overdue/); assert.match(late.text, /reconcile overdue/); assert.equal(late.warn, true);
  const unavailable = healthItems([], { notificationsError: 'notifications unavailable: GitHub answered 403', notificationsUnavailable: true, reconcileAt: '2026-12-09T11:30:00Z' }, now).find(h => h.key === 'sync');
  assert.match(unavailable.text, /notifications unavailable/); assert.equal(unavailable.warn, true);
  assert.deepEqual(healthItems([], {}, now), [], 'no sync sent, no line');
});
