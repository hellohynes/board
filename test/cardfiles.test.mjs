import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCardFiles, mergeCardFiles, fileNameFor } from '../lib/cardfiles.mjs';

const card = (id, extra = {}) => ({ id, col: 'review', title: 'T ' + id, stream: 'other', status: 'Awaiting review', updatedAt: '2026-11-16T10:00:00.000Z', drawer: { changed: 'c' }, ...extra });
const put = (dir, name, c) => writeFileSync(join(dir, name), typeof c === 'string' ? c : JSON.stringify(c));

test('cards/ folder: valid files load; malformed and schema-invalid ones are reported and keep their last good card', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-cards-'));
  put(dir, 'a.json', card('a')); put(dir, 'b.json', card('b'));
  const first = loadCardFiles(dir); assert.deepEqual([...first.cards.keys()], ['a.json', 'b.json']); assert.deepEqual(first.errors, []);
  put(dir, 'a.json', '{ nope'); put(dir, 'b.json', card('b', { col: 'doing' })); put(dir, 'c.json', '{ nope');
  const second = loadCardFiles(dir, first.cards);
  assert.equal(second.cards.get('a.json').id, 'a'); assert.equal(second.cards.get('b.json').title, 'T b'); assert.ok(!second.cards.has('c.json'));
  assert.equal(second.errors.length, 3); assert.match(second.errors.join(' '), /cards\/a\.json is not valid JSON \(showing the last good version\)/); assert.match(second.errors.join(' '), /cards\/b\.json does not match the card schema/);
});
test('a deleted file removes its card; a second file with the same id is ignored with a message', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-cards-'));
  put(dir, 'a.json', card('a')); put(dir, 'z.json', card('a', { title: 'dupe' }));
  const r = loadCardFiles(dir); assert.equal(r.cards.size, 1); assert.equal(r.cards.get('a.json').title, 'T a'); assert.match(r.errors[0], /repeats the id "a"/);
  rmSync(join(dir, 'a.json')); rmSync(join(dir, 'z.json'));
  assert.equal(loadCardFiles(dir, r.cards).cards.size, 0);
  assert.deepEqual(loadCardFiles(join(dir, 'missing')), { cards: new Map(), errors: [] });
});
test('a card file wins over a board.json card with the same id; the hand card\'s own comments are kept; new ids are added', () => {
  const hand = [card('a', { title: 'hand', comments: [{ who: 'You', at: 'x', text: 'q' }, { who: 'Chief of staff', at: 'y', text: 'r' }] }), card('h', { title: 'hand only' })];
  const files = [card('a', { title: 'file', comments: [{ who: 'Chief of staff', at: 'y', text: 'r' }] }), card('n', { title: 'file only' })];
  const m = mergeCardFiles(hand, files);
  assert.deepEqual(m.map(c => [c.id, c.title]), [['a', 'file'], ['h', 'hand only'], ['n', 'file only']]);
  assert.deepEqual(m[0].comments.map(x => x.text), ['r', 'q'], 'no duplicate, hand-only comment kept');
});
test('card file names are safe for ids with colons and slashes', () => { assert.equal(fileNameFor('decision:2026-11-16/x y'), 'decision-2026-11-16-x-y.json'); });
