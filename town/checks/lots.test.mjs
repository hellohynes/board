// Property test for the lot rule. Run: node --test town/checks/lots.test.mjs
// Random towns come from a seeded generator, so a failure prints a seed that reproduces it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeTown } from '../engine/lots.js';
import { blockLots, MAX_BLOCKS } from '../engine/plat.js';

const RUNS = 400;
const STATES = ['proposed', 'active', 'needs-you', 'with-agents', 'shipped', 'stale', 'closed', 'paused'];

function rng(seed) { // mulberry32
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
const iso = ms => new Date(Date.UTC(2026, 11, 1) + ms).toISOString();

// A town like the real board: a founding batch that shares one createdAt (the backfill), then
// efforts created one at a time later. About a fifth are sub-efforts of an earlier top-level effort.
function town(r, n = Math.floor(r() * 60)) {
  const efforts = [], tops = [];
  const word = () => Array.from({ length: 2 + Math.floor(r() * 3) }, () => pick(r, ['ada', 'rail', 'kit', 'byron', 'lint', 'tone', 'msg', 'data', 'skin', 'board'])).join('-');
  for (let i = 0; i < n; i++) {
    const founding = i < n / 2;
    const createdAt = founding ? iso(0) : iso(1000 * (i + Math.floor(r() * 3)));
    const id = `${word()}-${i}`;
    const parentId = tops.length && r() < 0.2 ? pick(r, tops) : null;
    efforts.push({ id, createdAt, parentId, state: pick(r, STATES) });
    if (!parentId) tops.push(id);
  }
  return efforts;
}
const lotIds = placed => Object.fromEntries([...placed].map(([id, lot]) => [id, lot.id]).sort());
const shuffle = (r, xs) => { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

test('same data gives the same town, whatever order the board lists efforts in', () => {
  for (let s = 1; s <= RUNS; s++) {
    const r = rng(s), e = town(r);
    assert.deepEqual(lotIds(placeTown(shuffle(r, e))), lotIds(placeTown(e)), `seed ${s}`);
  }
});

test('a new effort, top-level or sub-effort, never moves an existing one', () => {
  for (let s = 1; s <= RUNS; s++) {
    const r = rng(s), e = town(r);
    const before = lotIds(placeTown(e));
    const last = e.reduce((m, x) => (x.createdAt > m ? x.createdAt : m), iso(0));
    const tops = e.filter(x => !x.parentId).map(x => x.id);
    const added = { id: `new-${s}`, createdAt: new Date(Date.parse(last) + 1 + Math.floor(r() * 5000)).toISOString(), parentId: tops.length && r() < 0.5 ? pick(r, tops) : null };
    const after = lotIds(placeTown([...e, added]));
    for (const id of Object.keys(before)) assert.equal(after[id], before[id], `seed ${s}: ${id} moved when ${added.id} (parent ${added.parentId}) arrived`);
  }
});

test('lifecycle state and town stage changes never move a building', () => {
  for (let s = 1; s <= RUNS; s++) {
    const r = rng(s), e = town(r);
    const before = lotIds(placeTown(e));
    const changed = e.map(x => ({ ...x, state: pick(r, STATES), townStage: pick(r, ['camp', 'railroad-town', 'city']), mergedPrs: Math.floor(r() * 12) }));
    assert.deepEqual(lotIds(placeTown(changed)), before, `seed ${s}`);
  }
});

test('every effort gets its own lot; top-level on Main Street, sub-efforts in residential', () => {
  for (let s = 1; s <= RUNS; s++) {
    const r = rng(s), e = town(r);
    const placed = placeTown(e);
    assert.equal(placed.size, e.length, `seed ${s}: placed ${placed.size} of ${e.length}`);
    assert.equal(new Set([...placed.values()].map(l => l.id)).size, e.length, `seed ${s}: two efforts share a lot`);
    for (const x of e) assert.equal(placed.get(x.id).district, x.parentId ? 'residential' : 'main-street', `seed ${s}: ${x.id}`);
  }
});

test('plat: each block side is 8 tiles of 1-3 tile lots, 2 deep, with no overlap', () => {
  for (const d of ['main-street', 'residential']) for (let b = 0; b < MAX_BLOCKS; b++) {
    const lots = blockLots(d, b);
    for (const side of ['far', 'near']) {
      const row = lots.filter(l => l.side === side);
      assert.equal(row.reduce((n, l) => n + l.frontage, 0), 8, `${d} block ${b} ${side}`);
      row.forEach((l, i) => {
        assert.ok(l.frontage >= 1 && l.frontage <= 3 && l.depth === 2, l.id);
        if (i) assert.equal(l.u[0], row[i - 1].u[1], `${l.id} starts where the previous lot ends`);
      });
    }
  }
});
