import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFor, atPrompt, underChief } from '../lib/route.mjs';

const streams = [{ id: 'ada-config-agent' }, { id: 'ada-byron-review' }, { id: 'callout' }, { id: 'other' }];
const ctx = { streams, parents: { t5: 't4', t4: 't19b', t7: 't1', t8: 't9', t9: 't8' }, chief: 't1', adaChief: 't19b' };

test('an ada-* stream goes to the Ada chief, any other known stream to the chief', () => {
  assert.equal(routeFor({ id: 'decision:2026-11-25/ada-config-agent-decisions', stream: 'ada-config-agent' }, ctx).target, 't19b');
  assert.equal(routeFor({ id: 'x', stream: 'ada-byron-review' }, ctx).owner, 'ada');
  const r = routeFor({ id: 'y', stream: 'callout' }, ctx);
  assert.deepEqual([r.owner, r.target, r.label], ['dialpad', 't1', 'the chief of staff']);
});

test('a terminal under the Ada chief routes to it even in a non-Ada stream; a terminal under the chief does not', () => {
  assert.equal(routeFor({ id: 'agent:t5', stream: 'other', terminal: 't5' }, ctx).target, 't19b');
  assert.equal(routeFor({ id: 'agent:t5', stream: 'callout', terminal: 't5' }, ctx).owner, 'ada');
  assert.equal(routeFor({ id: 'agent:t7', stream: 'callout', terminal: 't7' }, ctx).target, 't1');
  assert.equal(underChief('t8', ctx.parents, 't19b'), false, 'a parent loop ends');
});

test('a card with no stream and no terminal evidence goes to the chief and says the owner is unknown', () => {
  const r = routeFor({ id: 'z', stream: 'other' }, ctx);
  assert.deepEqual([r.owner, r.target], ['unknown', 't1']); assert.match(r.note, /Owner unknown/);
  assert.equal(routeFor({ id: 'agent:t7', stream: 'other', terminal: 't7' }, ctx).owner, 'unknown');
});

test('a card in no stream is placed by its name, repo or ticket; with none of those it is unknown', () => {
  assert.equal(routeFor({ id: 'ada-next-decisions', stream: 'other' }, ctx).owner, 'ada');
  assert.equal(routeFor({ id: 'decision:2026-11-25/ada-thing', stream: 'other' }, ctx).owner, 'ada');
  assert.equal(routeFor({ id: 'p', stream: 'other', prs: [{ repo: 'AdaSupport/monorepo', n: 1 }] }, ctx).owner, 'ada');
  assert.equal(routeFor({ id: 'q', stream: 'other', ref: 'LOOP-3594' }, ctx).owner, 'ada');
  assert.equal(routeFor({ id: 'r', stream: 'other', prs: [{ repo: 'dialpad/design', n: 1 }] }, ctx).owner, 'dialpad');
  assert.equal(routeFor({ id: 's', stream: 'other', ref: 'DDT-2616' }, ctx).owner, 'dialpad');
});

test('a terminal is at its prompt unless gone, working or blocked', () => {
  assert.equal(atPrompt({ state: 'live', status: { state: 'done' } }), true);
  assert.equal(atPrompt({ state: 'live', status: { state: 'idle' } }), true);
  assert.equal(atPrompt({ state: 'live', status: null }), true);
  assert.equal(atPrompt({ state: 'live', status: { state: 'working' } }), false);
  assert.equal(atPrompt({ state: 'live', status: { state: 'blocked' } }), false);
  assert.equal(atPrompt({ state: 'finished', status: { state: 'done' } }), false);
});
