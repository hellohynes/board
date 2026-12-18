import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepDirection, stepIndex } from '../src/lib/step.js';

test('J, K and the up and down arrows step one card; any modifier does not', () => {
  assert.equal(stepDirection({ key: 'j' }), 1);
  assert.equal(stepDirection({ key: 'ArrowDown' }), 1);
  assert.equal(stepDirection({ key: 'k' }), -1);
  assert.equal(stepDirection({ key: 'ArrowUp' }), -1);
  assert.equal(stepDirection({ key: 'x' }), 0);
  assert.equal(stepDirection({ key: 'j', metaKey: true }), 0);
  assert.equal(stepDirection({ key: 'ArrowDown', shiftKey: true }), 0);
});

test('stepping stays inside the drawn cards, and a card that is not drawn starts at an end', () => {
  assert.equal(stepIndex(5, 2, 1), 3);
  assert.equal(stepIndex(5, 2, -1), 1);
  assert.equal(stepIndex(5, 4, 1), -1, 'no wrap past the last card');
  assert.equal(stepIndex(5, 0, -1), -1, 'no wrap before the first card');
  assert.equal(stepIndex(5, -1, 1), 0);
  assert.equal(stepIndex(5, -1, -1), 4);
  assert.equal(stepIndex(0, -1, 1), -1);
});
