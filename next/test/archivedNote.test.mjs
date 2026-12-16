import { test } from 'node:test';
import assert from 'node:assert/strict';
import { archivedNote } from '../src/lib/archivedNote.js';

test('an agent archive shows who and why under the title; the user\'s own archive and older entries show nothing', () => {
  assert.equal(archivedNote({ at: 'x', by: 'lead:board', reason: 'The worker finished and its PR merged.' }), 'Archived by lead:board: The worker finished and its PR merged.');
  assert.equal(archivedNote({ at: 'x', by: 'agent', reason: null }), 'Archived by agent');
  assert.equal(archivedNote({ at: 'x', by: 'chief', reason: 'The PR merged. (approved by Joshua, in chat)' }), 'Archived by chief: The PR merged. (approved by Joshua, in chat)');
  assert.equal(archivedNote({ at: 'x', by: 'user', reason: null }), '');
  assert.equal(archivedNote({ at: 'x' }), '');
});
