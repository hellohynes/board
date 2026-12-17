import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unansweredMessages } from '../lib/unanswered.mjs';

const T = h => `2026-12-17T${h}:00:00.000Z`;
const msg = (id, card, at, extra = {}) => ({ id, kind: 'comment', task_id: card, text: 'hello', status: 'sent', at: T(at), data: null, ...extra });
const reply = (card, at) => ({ task_id: card, at: T(at) });
const ids = rows => rows.map(m => m.id);

test('a comment with no later reply is listed; one with a reply at or after it is not', () => {
  const inbox = [msg('a', 'c1', '09'), msg('b', 'c1', '11'), msg('c', 'c2', '10')];
  const out = unansweredMessages(inbox, [reply('c1', '10'), reply('c2', '10')]);
  assert.deepEqual(ids(out), ['b'], 'a reply older than the message does not answer it; at the same moment it does');
});

test('a reply on a different card does not count', () => {
  assert.deepEqual(ids(unansweredMessages([msg('a', 'c1', '09')], [reply('c2', '10')])), ['a']);
});

test('answers count, a refused send does not, and the list is oldest first with --since applied', () => {
  const inbox = [msg('late', 'c1', '12'), msg('ans', 'c1', '08', { kind: 'answer', text: '' }), msg('bad', 'c1', '09', { status: 'failed' }), msg('chat', 'c1', '10', { kind: 'chat' })];
  const all = unansweredMessages(inbox, []);
  assert.deepEqual(ids(all), ['ans', 'late']);
  assert.equal(all[0].text, 'Answers sent');
  assert.deepEqual(ids(unansweredMessages(inbox, [], { since: T('10') })), ['late']);
});

test('an older row without task_id takes its card from the saved record', () => {
  const old = msg('o', null, '09', { data: JSON.stringify({ card: { id: 'decision:2026-12-04/x' } }) });
  assert.equal(unansweredMessages([old], [])[0].card, 'decision:2026-12-04/x');
  assert.deepEqual(unansweredMessages([old], [reply('decision:2026-12-04/x', '10')]), []);
});
