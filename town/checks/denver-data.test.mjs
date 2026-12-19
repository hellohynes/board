// The Denver town's data: the building rule's steps and the efforts adapter (town/efforts.js). No browser, no board.
// run: node --test town/checks/denver-data.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { townFromEfforts, keptEfforts, loadTown, sampleToList, EFFORTS_URL, REACHED_KEY } from '../efforts.js';

const eff = (id, o = {}) => ({ id, title: id, code: null, area: 'a', areaName: 'Area A', state: 'active', mergedPrs: 0, tasks: 0, parentId: null, createdAt: `2026-12-01T00:00:0${id.length % 10}Z`, ...o });
const stepAt = n => townFromEfforts([eff('x', { mergedPrs: n })]).buildings[0].step;

test('the rule gives the right step at 4, 5, 19, 20, 39, 40, 79 and 80 merged PRs', () => {
  const want = { 4: 'house', 5: 'shop', 19: 'shop', 20: 'brick block', 39: 'brick block', 40: 'tower', 79: 'tower', 80: 'skyscraper' };
  for (const [n, step] of Object.entries(want)) assert.equal(stepAt(Number(n)), step, `${n} merged PRs`);
});

test('a building never shrinks: more PRs only raise the step, and a block keeps the step it reached', () => {
  let rank = -1, prior = {};
  const order = ['house', 'shop', 'brick block', 'tower', 'skyscraper'];
  for (let n = 0; n <= 100; n++) {
    const t = townFromEfforts([eff('x', { mergedPrs: n })], { prior }); prior = t.reached;
    const r = order.indexOf(t.buildings[0].step); assert.ok(r >= rank, `${n} PRs fell from ${order[rank]} to ${order[r]}`); rank = r;
  }
  assert.equal(order[rank], 'skyscraper');
  // fewer PRs than before (a card moved away) keep the block at the step it reached
  assert.equal(townFromEfforts([eff('x', { mergedPrs: 4 })], { prior: { a: 4 } }).buildings[0].step, 'skyscraper');
  assert.equal(townFromEfforts([eff('x', { mergedPrs: 45 })], { prior: { a: 4 } }).buildings[0].step, 'skyscraper');
});

test('the adapter on shared buildings, a closed effort that shipped and one that did not', () => {
  const list = [
    eff('parent', { mergedPrs: 3, createdAt: '2026-11-01T00:00:00Z' }),
    eff('kid-1', { parentId: 'parent', mergedPrs: 1, state: 'closed' }),
    eff('kid-2', { parentId: 'parent', mergedPrs: 1, state: 'paused' }),
    eff('solo', { mergedPrs: 0, createdAt: '2026-11-02T00:00:00Z' }),
    eff('shipped', { state: 'closed', mergedPrs: 6, createdAt: '2026-11-03T00:00:00Z' }),
    eff('empty', { state: 'closed', mergedPrs: 0 }),
    eff('archived-empty', { state: 'closed', mergedPrs: 0, parentId: 'parent' }),
  ];
  const t = townFromEfforts(list), by = Object.fromEntries(t.buildings.map(b => [b.id, b]));
  assert.deepEqual(t.dropped.sort(), ['archived-empty', 'empty'], 'closed efforts with no merged PRs get no building');
  assert.deepEqual(Object.keys(by).sort(), ['parent', 'shipped', 'solo']);
  assert.equal(by.parent.prs, 5, 'sub-efforts count toward the parent building');
  assert.equal(by.parent.step, 'shop');
  assert.deepEqual(by.parent.members.map(m => m.id), ['parent', 'kid-1', 'kid-2']);
  assert.equal(by.parent.shared, true); assert.equal(by.solo.shared, false);
  assert.equal(by.shipped.step, 'shop', 'a closed effort that shipped keeps a building sized by its PRs');
  assert.equal(t.byEffort.get('kid-2'), 'parent'); assert.equal(t.byEffort.get('shipped'), 'shipped'); assert.equal(t.byEffort.has('empty'), false);
  assert.equal(by.parent.name, 'parent');
});

test('a closed parent with no PRs stays while a sub-effort that shipped stands under it; a child of an unlisted parent stands alone', () => {
  const kept = keptEfforts([eff('old', { state: 'closed' }), eff('kid', { state: 'closed', mergedPrs: 2, parentId: 'old' }), eff('lost', { mergedPrs: 1, parentId: 'not-listed' })]);
  assert.deepEqual([...kept].sort(), ['kid', 'lost', 'old']);
  const t = townFromEfforts([eff('lost', { mergedPrs: 1, parentId: 'not-listed' })]);
  assert.equal(t.buildings.length, 1); assert.equal(t.buildings[0].shared, false);
});

test('a block that merges into a tower lists every effort in it, with its sub-efforts', () => {
  const list = [eff('big', { mergedPrs: 38 }), eff('sub', { parentId: 'big', mergedPrs: 2 }), eff('other', { mergedPrs: 1 }), eff('away', { area: 'b', areaName: 'Area B', mergedPrs: 1 })];
  const t = townFromEfforts(list), tower = t.buildings.find(b => b.step === 'tower');
  assert.equal(tower.prs, 41); assert.equal(tower.name, 'Area A tower');
  assert.deepEqual(tower.members.map(m => m.id).sort(), ['big', 'other', 'sub']);
  assert.equal(t.byEffort.get('sub'), tower.id);
  assert.equal(t.buildings.find(b => b.area === 'b').step, 'house');
});

test('loadTown reads the endpoint, remembers the steps reached, and falls back to the sample with a plain note when the endpoint fails', async () => {
  const mem = new Map(), store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const sample = JSON.parse(readFileSync(new URL('../data/sample.json', import.meta.url), 'utf8')), areas = JSON.parse(readFileSync(new URL('../data/areas-standin.json', import.meta.url), 'utf8')).areas;
  const live = await loadTown({ fetchJson: async u => { assert.equal(u, EFFORTS_URL); return { ok: true, efforts: [eff('x', { mergedPrs: 85 })] }; }, sample, areas, store });
  assert.equal(live.source, 'live'); assert.equal(live.note, null); assert.equal(live.buildings[0].step, 'skyscraper');
  assert.deepEqual(JSON.parse(mem.get(REACHED_KEY)), { a: 4 });
  // the endpoint later reports fewer PRs: the block keeps the step
  const later = await loadTown({ fetchJson: async () => ({ ok: true, efforts: [eff('x', { mergedPrs: 10 })] }), sample, areas, store });
  assert.equal(later.buildings[0].step, 'skyscraper');
  for (const bad of [async () => { throw new Error('GET /api/town/efforts 502'); }, async () => ({ ok: false }), async () => ({ ok: true, efforts: [{ id: 1 }] })]) {
    const down = await loadTown({ fetchJson: bad, sample, areas, store });
    assert.equal(down.source, 'sample'); assert.match(down.note, /^Could not read the board's efforts \(.+\)\. Showing sample data instead\.$/);
    assert.ok(down.buildings.length > 10, 'the sample still draws buildings');
  }
  assert.deepEqual(JSON.parse(mem.get(REACHED_KEY)), { a: 4 }, 'the sample never writes the remembered steps');
  assert.equal(sampleToList(sample, areas).length, sample.efforts.length);
});
