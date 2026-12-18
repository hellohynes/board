import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBoard, validateBoard } from '../lib/validate.mjs';

const seed = () => JSON.parse(readFileSync(new URL('../board.json', import.meta.url), 'utf8'));

test('the real board.json is valid', () => { assert.deepEqual(validateBoard(seed()), []); });
test('a bad column is named with its path', () => {
  const b = seed(); b.cards[2].col = 'doing';
  assert.match(validateBoard(b)[0], /^\$\.cards\[2\]\.col: must be one of todo, progress, blocked/);
});
test('a card pointing at a missing stream is rejected', () => {
  const b = seed(); b.cards[0].stream = 'nope';
  assert.ok(validateBoard(b).some(e => /no stream "nope"/.test(e)));
});
test('duplicate card ids and a card with no age are rejected', () => {
  const b = seed(); b.cards[1].id = b.cards[0].id; delete b.cards[4].updatedAt;
  const e = validateBoard(b).join('\n');
  assert.match(e, /duplicate/); assert.match(e, /needs updatedAt or age/);
});
test('an unknown field is rejected', () => {
  const b = seed(); b.cards[3].surprise = 1;
  assert.match(validateBoard(b)[0], /unknown field "surprise"/);
});
test('parseBoard gives a readable error for broken JSON and for schema problems', () => {
  assert.match(parseBoard('{ nope').error, /not valid JSON/);
  const b = seed(); b.cards.find(c => c.prs.length).prs[0].state = 'weird';
  assert.match(parseBoard(JSON.stringify(b)).error, /does not match board\.schema\.json.*prs\[0\]\.state/);
  assert.ok(parseBoard(JSON.stringify(seed())).board);
});
