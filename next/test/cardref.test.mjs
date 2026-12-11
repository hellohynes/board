import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findCard, parse, format } from '../src/lib/hash.js';
import { askChiefLine, cardLink } from '../src/lib/askchief.js';

const cards = [{ id: 'decision:2026-12-10/chat-record-plan', code: 'C-4F2A' }, { id: 'agent:t1jm', code: 'C-9KRT' }];

test('a #card= link finds its card by long id or by short code in any case', () => {
  assert.equal(findCard(cards, parse(format('agent:t1jm'))).code, 'C-9KRT');
  assert.equal(findCard(cards, parse('#card=C-4F2A')).id, 'decision:2026-12-10/chat-record-plan');
  assert.equal(findCard(cards, parse('#card=c-4f2a')).id, 'decision:2026-12-10/chat-record-plan');
  assert.equal(findCard(cards, parse('#card=C-ZZZZ')), null);
  assert.equal(findCard(cards, ''), null);
});

test('the copied link and the ask confirmation read plainly', () => {
  assert.equal(cardLink('http://127.0.0.1:4177/', 'decision:2026-12-10/x'), 'http://127.0.0.1:4177/#card=decision%3A2026-12-10%2Fx');
  assert.equal(askChiefLine({ ok: true, status: 'sent', role: 'chief:dialpad', target: 't1' }), 'Sent to the chief (t1).');
  assert.equal(askChiefLine({ ok: true, status: 'sent', role: 'chief:ada', target: 't19b' }), 'Sent to the Ada chief (t19b).');
  assert.match(askChiefLine({ ok: true, status: 'held', role: 'chief:dialpad' }), /^Nobody is live as the chief right now\. Saved/);
  assert.match(askChiefLine({ ok: false, status: 'failed', error: 'terminal t1 is not running' }), /^Not sent: terminal t1 is not running/);
  assert.equal(askChiefLine({ ok: false, error: 'no card has the code C-ZZZZ' }), 'no card has the code C-ZZZZ');
});
