import { test } from 'node:test';
import assert from 'node:assert/strict';

await import('vue'); // load Vue before the fake document exists, or it starts its DOM renderer
// The real draftsSync module, with a memory localStorage standing in for the browser's.
const mem = new Map();
globalThis.window = { localStorage: { get length() { return mem.size; }, key: i => [...mem.keys()][i] ?? null, getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }, addEventListener() {} };
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };
const { draftOf, flushDrafts, pruneDrafts, draftIsLive } = await import('../src/lib/draftsSync.js');

// A board push, as applyState sees it: the lane cards and the effort cards.
const push = { cards: [{ id: 'item-1' }], effortCards: [{ id: 'board' }] };
const prune = p => pruneDrafts(draftIsLive(p.cards, p.effortCards));

test('typed text in an effort drawer comment box survives a board push', () => {
  draftOf('effort:board').comment = 'a sentence for the chief';
  flushDrafts();
  assert.ok([...mem.keys()].some(k => k.includes('effort:board.comment')), 'saved to storage');
  prune(push);
  assert.equal(draftOf('effort:board').comment, 'a sentence for the chief');
  assert.ok([...mem.keys()].some(k => k.includes('effort:board.comment')), 'still in storage');
});

test('drafts of a card or effort that is gone are still pruned', () => {
  draftOf('item-gone').comment = 'x';
  draftOf('effort:gone').comment = 'y';
  flushDrafts();
  prune(push);
  assert.equal(draftOf('item-gone').comment, '');
  assert.equal(draftOf('effort:gone').comment, '');
  assert.ok(![...mem.keys()].some(k => k.includes('item-gone') || k.includes('effort:gone')));
});
