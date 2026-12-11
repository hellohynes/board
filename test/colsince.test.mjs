import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { trackColSince } from '../lib/colsince.mjs';

const T0 = new Date('2026-12-10T10:00:00.000Z'), T1 = new Date('2026-12-10T11:00:00.000Z'), T2 = new Date('2026-12-10T12:00:00.000Z');

test('a card seen for the first time keeps its first-seen time, else its last activity; a card with neither gets the read time', () => {
  const db = openDb(':memory:');
  const out = trackColSince(db, [{ id: 'a', col: 'review', createdAt: '2026-12-01T09:00:00.000Z' }, { id: 'b', col: 'review' }, { id: 'h', col: 'review', touchedAt: '2026-11-15T04:47:38.000Z' }], T0);
  assert.equal(out.get('a'), '2026-12-01T09:00:00.000Z');
  assert.equal(out.get('b'), T0.toISOString());
  assert.equal(out.get('h'), '2026-11-15T04:47:38.000Z'); // a hand card has no createdAt: it must not read as arrived now
});

test('the time stays while the column stays, and is re-stamped when the card moves', () => {
  const db = openDb(':memory:');
  trackColSince(db, [{ id: 'a', col: 'building', createdAt: '2026-12-01T09:00:00.000Z' }], T0);
  assert.equal(trackColSince(db, [{ id: 'a', col: 'building', createdAt: '2026-12-01T09:00:00.000Z' }], T1).get('a'), '2026-12-01T09:00:00.000Z');
  assert.equal(trackColSince(db, [{ id: 'a', col: 'waiting' }], T1).get('a'), T1.toISOString());
  assert.equal(trackColSince(db, [{ id: 'a', col: 'waiting' }], T2).get('a'), T1.toISOString(), 'a second read in the same column does not move it');
});

test('a card that drops out of the list and comes back in another column starts over; one that comes back in the same column does not', () => {
  const db = openDb(':memory:');
  trackColSince(db, [{ id: 'a', col: 'idle', createdAt: '2026-12-01T09:00:00.000Z' }, { id: 'b', col: 'idle', createdAt: '2026-12-01T09:00:00.000Z' }], T0);
  const out = trackColSince(db, [{ id: 'a', col: 'review' }, { id: 'b', col: 'idle' }], T2);
  assert.equal(out.get('a'), T2.toISOString());
  assert.equal(out.get('b'), '2026-12-01T09:00:00.000Z');
});
