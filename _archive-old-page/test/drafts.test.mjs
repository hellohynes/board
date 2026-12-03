import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const D = createRequire(import.meta.url)('../app/src/drafts.cjs');

// A Storage stand-in that keeps its keys in order, like localStorage.
function fakeStorage() {
  const m = new Map();
  return { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), keys: () => [...m.keys()] };
}
const DAY = 864e5;

test('a saved draft comes back on load; saving an empty value removes it', () => {
  const s = fakeStorage(), d = D.create(() => s);
  assert.equal(d.save('c1', 'comment', 'hello'), true);
  d.save(D.CHAT, 'ada-chief', 'to ada');
  d.save('c1', 'dec', { pick: { pick: 'go', note: '  ' }, why: { text: 'because' } });
  assert.deepEqual(d.load(), { c1: { comment: 'hello', dec: { pick: { pick: 'go' }, why: { text: 'because' } } }, [D.CHAT]: { 'ada-chief': 'to ada' } });
  d.save('c1', 'comment', '   ');
  assert.equal(s.getItem(D.key('c1', 'comment')), null);
});

test('a draft untouched for 14 days is dropped on load, and so is a record that does not parse', () => {
  const s = fakeStorage(); let now = Date.UTC(2026, 11, 2);
  const d = D.create(() => s, () => now);
  d.save('c1', 'comment', 'old'); d.save('c2', 'comment', 'newer');
  now += 13 * DAY; d.save('c2', 'comment', 'newer'); // edited again on day 13
  s.setItem(D.key('c3', 'comment'), '{nope');
  now += 2 * DAY; // c1 is 15 days old, c2 is 2
  assert.deepEqual(d.load(), { c2: { comment: 'newer' } });
  assert.deepEqual(s.keys(), [D.key('c2', 'comment')]);
});

test('prune removes the drafts of cards that no longer exist and keeps chat drafts', () => {
  const s = fakeStorage(), d = D.create(() => s);
  d.save('gone', 'comment', 'x'); d.save('kept', 'comment', 'y'); d.save(D.CHAT, 'chief', 'z');
  d.save('a.b', 'note', 'dotted id');
  assert.deepEqual(d.prune(id => id === 'kept' || id === 'a.b').sort(), ['gone']);
  assert.deepEqual(Object.keys(d.load()).sort(), ['@chat', 'a.b', 'kept']);
});

test('blocked storage: save reports false, load is empty, nothing throws', () => {
  const blocked = D.create(() => { throw new Error('SecurityError'); });
  assert.equal(blocked.save('c1', 'comment', 'x'), false);
  assert.deepEqual(blocked.load(), {});
  assert.deepEqual(blocked.prune(() => false), []);
  const full = D.create(() => ({ ...fakeStorage(), setItem() { throw new Error('QuotaExceededError'); } }));
  assert.equal(full.save('c1', 'comment', 'x'), false);
});

test('saved decision answers restore only options the card still has', () => {
  const items = [
    { id: 'pick', type: 'choice', options: [{ id: 'go' }, { id: 'stop' }] },
    { id: 'sides', type: 'multi', options: [{ id: 'a' }, { id: 'b' }] },
    { id: 'ship', type: 'toggle' }, { id: 'why', type: 'text' }];
  const saved = { pick: { pick: 'removed', note: 'keep this' }, sides: { picks: ['a', 'c'] }, ship: { pick: 'true' }, why: { text: 'words' }, deleted: { pick: 'go' } };
  assert.deepEqual(D.fitDec(saved, items), { pick: { note: 'keep this' }, sides: { picks: ['a'] }, ship: { pick: 'true' }, why: { text: 'words' } });
});

test('a sent draft waits for the server: confirm frees it, new typing or a later send takes it over', () => {
  const h = D.holds();
  h.hold('s1', [['c1', 'comment'], ['c1', 'note']]);
  assert.equal(h.isHeld('c1', 'comment'), true);
  assert.deepEqual(h.confirm('s1'), [['c1', 'comment'], ['c1', 'note']]);
  assert.equal(h.isHeld('c1', 'comment'), false);
  h.hold('s2', [['c1', 'comment'], ['@chat', 'chief']]);
  h.release('c1', 'comment'); // typed again
  assert.deepEqual(h.confirm('s2'), [['@chat', 'chief']]);
  h.hold('s3', [['c1', 'comment']]); h.hold('s4', [['c1', 'comment']]); // a second send of the same field
  assert.deepEqual(h.confirm('s3'), []);
  assert.deepEqual(h.confirm('s4'), [['c1', 'comment']]);
  h.hold('s5', [['c9', 'dec']]); h.forgetCard('c9');
  assert.deepEqual(h.confirm('s5'), []);
});
