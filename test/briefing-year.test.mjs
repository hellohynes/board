import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yearGrid } from '../lib/briefing/year.mjs';
import { fixtureBuild, fixtureInputs } from './briefing-helpers.mjs';

// 2026-12-16 is a Wednesday, so its week starts on Sunday 2026-12-13 and 52 weeks earlier is Sunday 2025-12-14.
test('year grid: 53 columns, Sunday on top, the last column ends at today, days GitHub did not give before its first day stay empty', () => {
  const g = yearGrid([['2025-12-17', 2], ['2026-12-13', 7], ['2026-12-16', 1], ['2026-12-17', 9]], '2026-12-16');
  assert.equal(g.from, '2025-12-14');
  assert.equal(g.weeks.length, 53);
  assert.ok(g.weeks.every(w => w.length === 7));
  assert.deepEqual(g.weeks[0], [null, null, null, 2, 0, 0, 0], 'the first week is partial: Sunday to Tuesday come before the first day given');
  assert.deepEqual(g.weeks[52], [7, 0, 0, 1, null, null, null], 'the last week ends today (Wednesday); a later day is dropped, a missing day inside the range is 0');
});

test('year payload: a failed read keeps the 14-day grids and says why; a good read carries the grid and its total', () => {
  const failed = fixtureInputs();
  failed.github.data.yearError = 'github work year: HTTP 502';
  const b = fixtureBuild({ inputs: failed });
  assert.deepEqual(b.year, { from: null, to: '2026-12-09', total: 0, asOf: null, weeks: [], error: 'github work year: HTTP 502' });
  assert.ok(b.lastTwoWeeks.orgs.every(o => o.days.length === 14));
  const ok = fixtureInputs();
  ok.github.data.year = { fetchedAt: '2026-12-09T14:00:00.000Z', total: 12, days: [['2026-12-08', 5], ['2026-12-09', 7]] };
  const y = fixtureBuild({ inputs: ok }).year;
  assert.equal(y.error, null); assert.equal(y.total, 12); assert.equal(y.asOf, '2026-12-09T14:00:00.000Z'); assert.equal(y.weeks.length, 53);
  assert.deepEqual(y.weeks[52], [null, null, 5, 7, null, null, null]);
});
