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
