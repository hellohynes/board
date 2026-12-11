import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openThreads, reviewWord, threadsNote } from '../src/lib/prreview.js';

test('an open PR shows its unresolved review threads; a merged or clean one shows none', () => {
  assert.equal(threadsNote({ state: 'open', unresolvedThreads: 7 }), '7 unresolved review threads');
  assert.equal(threadsNote({ state: 'changes', unresolvedThreads: 1 }), '1 unresolved review thread');
  assert.equal(openThreads({ state: 'merged', unresolvedThreads: 3 }), 0);
  assert.equal(openThreads({ state: 'open', unresolvedThreads: 0 }), 0);
  assert.equal(openThreads({ state: 'open' }), 0, 'no count known yet');
});
test('the review decision is said only when GitHub has one', () => {
  assert.equal(reviewWord('approved'), 'approved');
  assert.equal(reviewWord('changes'), 'changes requested');
  assert.equal(reviewWord('open'), '');
});
