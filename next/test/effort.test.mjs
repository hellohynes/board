// The two rules of New effort: you can only start one with a chief of staff, and the view never lists earlier chats.
// Run with: npm test (from next/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_EFFORT_TO, EFFORT_TARGETS, deliveredEffort, sentSinceOpen, undelivered } from '../src/lib/effort.js';

test('recipients are the two chiefs of staff only, Dialpad first and the default', () => {
  assert.deepEqual(EFFORT_TARGETS.map(t => t.id), ['chief', 'ada-chief']);
  assert.equal(DEFAULT_EFFORT_TO, 'chief');
});

test('the view lists only sends made since it opened, never earlier chats from the inbox', () => {
  const inbox = [{ clientId: 'old-1', to: { id: 'chief' } }, { clientId: 'old-2', to: { id: 'ada-chief' } }, { clientId: 'new-1', to: { id: 'chief' } }];
  assert.deepEqual(sentSinceOpen(inbox, []).map(m => m.clientId), []);
  assert.deepEqual(sentSinceOpen(inbox, ['new-1']).map(m => m.clientId), ['new-1']);
});

test('the panel closes only for a delivered send; a failed or sending one stays with its state', () => {
  const sends = [{ clientId: 'a', status: 'sending' }, { clientId: 'b', status: 'failed', cardId: 'effort-1' }];
  assert.equal(deliveredEffort(sends), null);
  assert.deepEqual(undelivered(sends).map(m => m.clientId), ['a', 'b']);
  const done = sends.map(m => (m.clientId === 'b' ? { ...m, status: 'sent' } : m));
  assert.equal(deliveredEffort(done).cardId, 'effort-1');
  assert.deepEqual(undelivered(done).map(m => m.clientId), ['a']);
});
