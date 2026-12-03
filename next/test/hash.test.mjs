import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as link from '../src/lib/hash.js';

test('a card link round-trips every kind of id and ignores other hashes', () => {
  for (const id of ['s8', 'agent:t1jm', 'decision:2026-11-19/lint-chips', 'odd id/with#chars&more']) assert.equal(link.parse(link.format(id)), id);
  assert.equal(link.parse('#card=decision:2026-11-19/lint-chips'), 'decision:2026-11-19/lint-chips', 'a plain id works too');
  for (const h of ['', '#', '#other=1', '#card=', null]) assert.equal(link.parse(h), '');
});
