// The answered-count rule of the decision drawer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as port from '../src/lib/progress.js';

const items = [
  { id: 'pick', type: 'choice', supported: true },
  { id: 'many', type: 'multi', supported: true, min: 1, max: 2 },
  { id: 'ship', type: 'toggle', supported: true },
  { id: 'why', type: 'text', supported: true },
  { id: 'rate', type: 'scale', supported: false },
  { id: 'notes', type: 'text', supported: true },
];

{
  const name = 'drawer', P = port;
  test(`${name}: a question counts when the form would send an answer for it`, () => {
    const c = P.count(items, { pick: { pick: 'a' }, many: { picks: ['x', 'y', 'z'] }, ship: { pick: 'false' }, why: { text: '   ' }, notes: { text: 'end' } }, ['notes']);
    assert.deepEqual(c.done, { pick: true, many: false, ship: true, why: false, rate: false, notes: true }); // too many picks, blank text and a question the board cannot answer are not answers
    assert.deepEqual([c.n, c.m], [2, 5]); // the optional notes question is neither counted nor in m; the unsupported one stays in m
  });

  test(`${name}: an answer already sent for this version of the card counts`, () => {
    const c = P.count(items, { pick: { pick: 'a' } }, ['notes'], { many: true, why: true });
    assert.deepEqual([c.n, c.m], [3, 5]);
  });
}
