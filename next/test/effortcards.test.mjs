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
  const w = extra => ({ col: 'waiting', ...extra });
  assert.equal(waitType(w({ decision: { open: ['q1'] } })), 'decide');
  assert.equal(waitType(w({ drawer: { options: [{ id: 'a' }] } })), 'do', 'a hand card with options is still yours to do');
  assert.equal(waitType(w({ drawer: { summary: 'Run the GitHub test from local Beacon' } })), 'do');
  assert.equal(waitType(w({ decision: { open: [] } })), 'do');
  assert.equal(waitType({ col: 'building', decision: { open: ['q1'] } }), null);
});

test('the lane shows the chip only when it holds both types', () => {
  const decide = { col: 'waiting', decision: { open: ['q'] } }, doIt = { col: 'waiting', drawer: {} };
  assert.equal(laneShowsType([decide, decide]), false);
  assert.equal(laneShowsType([doIt]), false);
  assert.equal(laneShowsType([decide, doIt]), true);
  assert.equal(laneShowsType([]), false);
});
