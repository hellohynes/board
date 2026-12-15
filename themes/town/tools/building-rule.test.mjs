// The one-town building rule (round 8, answer 1). Run: node --test --test-concurrency=1 themes/town/tools/building-rule.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildingRule, stepIndex, STEPS, areaOf } from '../../../town/engine/frontier/building-rule.js';

const TOWN = new URL('../../../town/', import.meta.url);
const sample = JSON.parse(readFileSync(new URL('data/sample.json', TOWN))), standin = JSON.parse(readFileSync(new URL('data/areas-standin.json', TOWN))).areas;
let n = 0;
const eff = (area, prs, o = {}) => ({ id: o.id || `e${++n}`, area, mergedPrs: prs, createdAt: `2026-09-${String(10 + (n % 18)).padStart(2, '0')}T09:00:00Z`, parentId: null, ...o });
const one = (efforts, o) => buildingRule(efforts, o).blocks[0];

test('an effort is a house under 5 merged PRs, a shop from 5, a brick block from 20 (while its block stays under 40)', () => {
  const step = prs => one([eff('a', prs)]).buildings[0].step;
  assert.deepEqual([0, 4, 5, 19, 20, 39].map(step), ['house', 'house', 'shop', 'shop', 'brick block', 'brick block']);
});

test('at 40 merged PRs in a block its houses merge into one tower, at 80 one skyscraper, and the height stops there', () => {
  const block = prs => one([eff('a', prs / 2), eff('a', prs / 2), eff('a', 0)]);
  assert.equal(block(38).buildings.length, 3);
  const t = block(40); assert.deepEqual([t.buildings.length, t.buildings[0].step, t.buildings[0].effortIds.length], [1, 'tower', 3]);
  const s = block(80); assert.deepEqual([s.buildings.length, s.buildings[0].step], [1, 'skyscraper']);
  const huge = block(500).buildings[0]; assert.deepEqual([huge.step, huge.h, huge.size], ['skyscraper', STEPS[4].h, STEPS[4].size]);
});

test('growth never reverses: a block that reached a step keeps it when its PRs fall or an effort leaves', () => {
  const efforts = [eff('a', 30), eff('a', 20)];
  const first = buildingRule(efforts);
  assert.equal(first.blocks[0].buildings[0].step, 'tower');
  const later = buildingRule([efforts[0]], { prior: first.reached });          // the other effort left, 30 PRs remain
  assert.equal(later.blocks[0].buildings[0].step, 'tower');
  assert.equal(buildingRule([efforts[0]]).blocks[0].buildings[0].step, 'brick block', 'without the history it would shrink');
});

test('sub-efforts are floors of their parent: their PRs count toward its building, and they stand in no building of their own', () => {
  const parent = eff('a', 3, { id: 'p' }), child = eff(null, 4, { id: 'c', parentId: 'p' }), grand = eff(null, 14, { id: 'g', parentId: 'c' });
  const b = one([parent, child, grand]);
  assert.deepEqual([b.buildings.length, b.buildings[0].prs, b.buildings[0].step], [1, 21, 'brick block']);
});

test('an effort\'s own area beats the stand-in table; one with neither stands in the shared unassigned block', () => {
  assert.equal(areaOf({ id: 'ada-byron', area: 'x' }, standin), 'x');
  assert.equal(areaOf({ id: 'ada-byron' }, standin), 'design-systems');
  assert.equal(areaOf({ id: 'nobody' }, standin), 'unassigned');
});

test('on the sample: every top-level effort stands in exactly one building, nothing overflows a block\'s 12 lots', () => {
  const r = buildingRule(sample.efforts, { areas: standin }), top = sample.efforts.filter(e => !e.parentId).map(e => e.id).sort();
  assert.deepEqual(r.blocks.flatMap(b => b.buildings.flatMap(x => x.effortIds)).sort(), top);
  for (const b of r.blocks) { assert.deepEqual(b.overflow, [], b.area); const lots = b.buildings.flatMap(x => x.lots); assert.equal(new Set(lots).size, lots.length, `${b.area} puts two buildings on one lot`); assert.ok(lots.every(l => l >= 0 && l < 12)); }
  assert.equal(r.blocks.some(b => b.area === 'unassigned'), false, 'the stand-in table covers every sample effort');
});
