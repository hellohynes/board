import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const clock = createRequire(import.meta.url)('../app/src/clock.cjs');

const at = (h, m, d = new Date(2026, 10, 25)) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).toISOString();
const NOW = new Date(2026, 10, 25, 15, 0);
test('times are 12-hour with AM/PM, including midnight and noon, and never 24-hour', () => {
  assert.equal(clock.stamp(at(14, 28), NOW), 'Today 2:28 PM');
  assert.equal(clock.stamp(at(0, 5), NOW), 'Today 12:05 AM');
  assert.equal(clock.stamp(at(12, 0), NOW), 'Today 12:00 PM');
  assert.equal(clock.stamp(at(23, 59), NOW), 'Today 11:59 PM');
  assert.equal(clock.stamp(at(9, 3, new Date(2026, 10, 16)), NOW), 'Nov 16 9:03 AM');
  for (const h of [0, 7, 13, 18, 23]) assert.doesNotMatch(clock.stamp(at(h, 30), NOW), /\b(1[3-9]|2[0-3]):\d\d\b|\b0\d:\d\d\b/);
});
test('clock drops "Today" for the Refreshed and Stale since texts; free text is returned as written', () => {
  assert.equal(clock.clock(at(14, 31), NOW), '2:31 PM');
  assert.equal(clock.stamp('Today 16:50', NOW), 'Today 16:50');
  assert.equal(clock.day('2026-11-05'), 'Nov 5');
});
test('span says how long a reply has been awaited', () => {
  assert.deepEqual([45e3, 4 * 6e4, 125 * 6e4, 3 * 864e5].map(clock.span), ['45s', '4m', '2h 5m', '3d']);
});
