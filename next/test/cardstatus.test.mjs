import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS } from '../src/lib/columns.js';
import { MENU_IDS, cardSub, dateToHold, holdTimes, statusMenu } from '../src/lib/cardstatus.js';

const NOW = new Date(2026, 11, 10, 21, 15); // Thu Dec 10, 9:15 PM local

test('the Status menu never offers a derived column or status as a choice, whatever state the card is in', () => {
  const derived = new Set(COLS.flatMap(c => [c.id, c.title.toLowerCase()]));
  const statuses = ['Working', 'Awaiting review', 'Changes requested', 'Mergeable', 'Done', 'Blocked', 'Idle', 'With chief'];
  const states = [{}, { paused: { at: 'x' } }, { hold: { until: NOW.toISOString() } }];
  for (const col of COLS) for (const status of statuses) for (const state of states) {
    const m = statusMenu({ id: 'c', col, status, ...state }, NOW);
    for (const it of m.items) {
      assert.ok(MENU_IDS.includes(it.id), `${it.id} is a decision a person can make`);
      assert.ok(!derived.has(it.label.toLowerCase()) && !statuses.some(s => it.label.toLowerCase().includes(s.toLowerCase())), `"${it.label}" must not name a derived status`);
    }
    assert.equal(m.derived, status, 'the derived status is read-only text beside the choices');
  }
});

test('the menu offers hold and pause on a live card, resume on a paused one and bring back on a held one', () => {
  const ids = c => statusMenu(c, NOW).items.map(i => i.id);
  assert.deepEqual(ids({ status: 'In review' }), ['hold-tomorrow', 'hold-next-week', 'hold-date', 'pause', 'archive']);
  assert.deepEqual(ids({ status: 'In review', paused: { at: 'x' } }), ['resume', 'archive']);
  assert.deepEqual(ids({ status: 'In review', hold: { until: '2026-12-14T13:00:00.000Z' } }), ['bring-back', 'hold-tomorrow', 'hold-next-week', 'hold-date', 'pause', 'archive']);
  assert.match(statusMenu({ hold: { until: '2026-12-14T13:00:00.000Z' } }, NOW).note, /^On hold until Dec 14, \d+:00 [AP]M$/);
});

test('tomorrow morning and next week are 8 AM local, and a Monday asks for the Monday after it', () => {
  const t = holdTimes(NOW);
  assert.equal(new Date(t.tomorrow).toString(), new Date(2026, 11, 11, 8, 0).toString());
  assert.equal(new Date(t.nextWeek).toString(), new Date(2026, 11, 14, 8, 0).toString(), 'Thursday to the coming Monday');
  assert.equal(new Date(holdTimes(new Date(2026, 11, 14, 9, 0)).nextWeek).toString(), new Date(2026, 11, 21, 8, 0).toString());
  assert.equal(new Date(dateToHold('2026-12-20', NOW)).toString(), new Date(2026, 11, 20, 8, 0).toString());
  assert.equal(dateToHold('2026-12-10', NOW), null, 'today is not a hold');
  assert.equal(dateToHold('', NOW), null);
});

test('the line under the title shows stream, kind, created date and last-updated time', () => {
  const c = { decision: { date: '2026-12-10' }, createdAt: new Date(2026, 11, 10, 9, 0).toISOString(), touchedAt: new Date(2026, 11, 10, 21, 15).toISOString() };
  assert.equal(cardSub(c, 'Ada config agent'), 'Ada config agent · Decision · created Dec 10 · updated Dec 10, 9:15 PM');
  assert.equal(cardSub({ ref: 'DP-1', branch: 'fix/x' }, 'Other'), 'Other · DP-1 · fix/x', 'no dates known: none shown');
});
