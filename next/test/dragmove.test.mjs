// The drop rule for dragging a card onto an effort: the same efforts the Move to effort menu offers.
// Run with: npm test (from next/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canMoveOnto } from '../src/lib/dragmove.js';

test('a card can be dropped on an open or parked effort it is not on, never an archived or done one', () => {
  assert.equal(canMoveOnto(null, { id: 'board', state: 'open' }), true, 'a card with no effort can be placed');
  assert.equal(canMoveOnto('town', { id: 'board', state: 'parked' }), true);
  assert.equal(canMoveOnto('town', { id: 'town', state: 'open' }), false, 'its own effort is not a target');
  assert.equal(canMoveOnto('town', { id: 'old', state: 'archived' }), false);
  assert.equal(canMoveOnto('town', { id: 'shipped', state: 'done' }), false);
  assert.equal(canMoveOnto('town', undefined), false);
});
