// Property tests for the region layout: site rule, lot rule inside a town, and the merge rule.
// node --test town/checks/region.test.mjs   (each property runs 400 seeded random cases; a failure names its seed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutRegion, placeTown, siteAt, ringOf, LOTS, SLOTS, PLAT, LOT_W, blockWidth, byKey } from '../engine/region.js';

const N = 400;
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s, 1664525) + 1013904223 | 0) >>> 0) / 4294967296; }
const WORDS = ['lint', 'badge', 'chip', 'combo', 'tool', 'town', 'call', 'bar', 'kit', 'react', 'ada', 'byron'];
const iso = ms => new Date(Date.UTC(2026, 9, 1) + ms * 1000).toISOString();

// A town like the board's: a founding batch with one shared createdAt, then efforts one at a time;
// some closed and shipped (with closedAt after createdAt), some dropped, some open.
function randomTown(seed, size) {
  const r = rng(seed), subs = [];
  const n = size ?? Math.floor(r() * 44);
  const founding = { id: 'root-' + seed, createdAt: iso(0), mergedPrs: Math.floor(r() * 30), state: 'active' };
  for (let k = 0; k < n; k++) {
    const created = r() < 0.4 ? 0 : 100 + k * 1000 + Math.floor(r() * 500);
    const roll = r(), closed = roll < 0.55, shipped = closed && r() < 0.85;
    subs.push({ id: `${WORDS[Math.floor(r() * WORDS.length)]}-${k}`, createdAt: iso(created), parentId: founding.id, mergedPrs: Math.floor(r() * 9),
      state: closed ? 'closed' : roll < 0.8 ? 'active' : 'stale', everShipped: shipped, closedAt: closed ? iso(created + 50 + Math.floor(r() * 4000)) : null });
  }
  return { founding, subs };
}
const shuffle = (a, r) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const where = res => { const m = new Map(); for (const u of [...res.units, ...res.overflow]) for (const id of u.efforts) m.set(id, { id: u.id, u: u.u.join(','), v: u.v.join(','), kind: u.kind }); return m; };
const contains = (outer, inner) => inner.u[0] >= outer.u[0] - 1e-9 && inner.u[1] <= outer.u[1] + 1e-9;

let merges = 0, overflowTents = 0;
test('same data gives the same town (shuffled input)', () => {
  for (let s = 1; s <= N; s++) {
    const { founding, subs } = randomTown(s), r = rng(s * 7);
    const a = placeTown(founding, subs), b = placeTown(founding, shuffle(subs, r));
    assert.deepEqual([...where(b)], [...where(a)], `seed ${s}`);
    merges += a.merges.length; overflowTents += a.overflow.length;
  }
});

test('a new effort never moves a building; a merge never moves a neighbor', () => {
  let checkedMerges = 0;
  for (let s = 1; s <= N; s++) {
    const { founding, subs } = randomTown(s), r = rng(s * 13);
    const last = subs.reduce((m, e) => (e.createdAt > m ? e.createdAt : m), founding.createdAt);
    const fresh = { id: 'new-' + s, createdAt: new Date(Date.parse(last) + 1000).toISOString(), parentId: founding.id, state: 'active' };
    const before = placeTown(founding, subs), after = placeTown(founding, [...subs, fresh]);
    const merged = after.merges.filter(m => m.by === fresh.id);
    const pair = new Set(merged.flatMap(m => m.from));
    const beforeUnits = new Map(before.units.map(u => [u.id, u]));
    for (const u of before.units) {
      if (pair.has(u.id)) continue;
      const same = after.units.find(x => x.id === u.id);
      assert.ok(same && same.u.join() === u.u.join() && same.efforts.join() === u.efforts.join(), `seed ${s}: neighbor ${u.id} moved or changed`);
    }
    for (const m of merged) {
      checkedMerges++;
      const block = after.units.find(x => x.id === m.block), [a, b] = m.from.map(id => beforeUnits.get(id));
      assert.ok(contains({ u: [a.u[0], b.u[1]] }, block), `seed ${s}: block leaves its pair's ground`);
      assert.deepEqual(block.efforts.slice().sort(), [...a.efforts, ...b.efforts].sort(), `seed ${s}: block holds the pair`);
    }
    for (const t of before.overflow) assert.deepEqual(after.overflow.find(x => x.id === t.id)?.u, t.u, `seed ${s}: tent moved`);
  }
  assert.ok(checkedMerges > 0, 'no case exercised a merge');
  console.log(`  new-effort merges checked: ${checkedMerges}`);
});

test('state, PR counts and staleness never move a building (closedAt is set once)', () => {
  for (let s = 1; s <= N; s++) {
    const { founding, subs } = randomTown(s), r = rng(s * 17);
    const changed = subs.map(e => ({ ...e, mergedPrs: Math.floor(r() * 99), state: e.state === 'closed' ? 'closed' : ['active', 'stale', 'paused', 'needs-you'][Math.floor(r() * 4)] }));
    assert.deepEqual([...where(placeTown({ ...founding, mergedPrs: 77, state: 'stale' }, changed))], [...where(placeTown(founding, subs))], `seed ${s}`);
  }
});

test('every effort is placed, no two buildings overlap, all inside the plat (no full marker)', () => {
  for (let s = 1; s <= N; s++) {
    const { founding, subs } = randomTown(s, 10 + (s % 40));
    const res = placeTown(founding, subs), seen = new Set();
    for (const u of [...res.units, ...res.overflow]) for (const id of u.efforts) { assert.ok(!seen.has(id), `seed ${s}: ${id} twice`); seen.add(id); }
    assert.equal(seen.size, subs.length + 1, `seed ${s}: someone unplaced`);
    for (const a of res.units) {
      assert.ok(a.u[0] >= PLAT.u0 && a.u[1] <= PLAT.u1 && a.u[1] > a.u[0], `seed ${s}: ${a.id} outside`);
      if (a.kind === 'block') assert.equal(a.u[1] - a.u[0], blockWidth(a.efforts.length), `seed ${s}: block is one storefront per two efforts`);
      else assert.ok(a.u[1] - a.u[0] >= LOT_W, `seed ${s}: ${a.id} narrower than a storefront`);
      for (const b of res.units) if (a !== b && a.v === b.v) assert.ok(a.u[1] <= b.u[0] || b.u[1] <= a.u[0], `seed ${s}: ${a.id} overlaps ${b.id}`);
    }
  }
  assert.equal(LOTS.length, 12); assert.equal(SLOTS, 11);
});

test('site rule: ring order, same data same sites, a new effort never moves a town, towns 4+ tiles apart', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(siteAt), [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]);
  for (let n = 1; n < 200; n++) assert.equal(new Set(Array.from({ length: n + 1 }, (_, k) => siteAt(k).join())).size, n + 1);
  let minGap = Infinity;
  for (let s = 1; s <= N; s++) {
    const r = rng(s * 31), n = 1 + Math.floor(r() * 30);
    const efforts = Array.from({ length: n }, (_, k) => ({ id: `${WORDS[k % WORDS.length]}-${k}-${s}`, createdAt: iso(r() < 0.5 ? 0 : 10 + k), state: 'active', mergedPrs: Math.floor(r() * 90), supports: [] }));
    const region = { id: 'r', seed: s };
    const a = layoutRegion(region, efforts), b = layoutRegion(region, shuffle(efforts, r));
    const sites = L => L.towns.map(t => [t.id, t.site, t.origin.join()].join(':')).sort();
    assert.deepEqual(sites(b), sites(a), `seed ${s}`);
    // Sites follow creation time, then id: an id that sorts first must not jump the queue.
    const order = a.towns.slice().sort((x, y) => x.site - y.site).map(t => efforts.find(e => e.id === t.id));
    for (let k = 1; k < order.length; k++) assert.ok(order[k - 1].createdAt < order[k].createdAt || (order[k - 1].createdAt === order[k].createdAt && order[k - 1].id < order[k].id), `seed ${s}: site order`);
    const later = { id: 'aa-new', createdAt: iso(99999), state: 'active', supports: [] };
    const c = layoutRegion(region, [...efforts, later]);
    for (const t of a.towns) assert.equal(c.towns.find(x => x.id === t.id).origin.join(), t.origin.join(), `seed ${s}: ${t.id} moved`);
    // Drawn area of a town: plat u 4..24, v 1..25.6 (tents to track); gap to any other town's drawn area.
    const box = t => [t.origin[0] + PLAT.u0, t.origin[1] + PLAT.overflow.v[0], t.origin[0] + PLAT.u1, t.origin[1] + PLAT.track + 1];
    const all = a.all;
    for (let x = 0; x < all.length; x++) for (let y = x + 1; y < all.length; y++) {
      const [p, q] = [box(all[x]), box(all[y])];
      const gap = Math.max(q[0] - p[2], p[0] - q[2], q[1] - p[3], p[1] - q[3]);
      minGap = Math.min(minGap, gap);
    }
  }
  console.log(`  closest towns: ${minGap} tiles apart`);
  assert.ok(minGap >= 4, `towns ${minGap} tiles apart`);
});

test.after(() => console.log(`  merges in the shuffle cases: ${merges}; tents (no pair could merge yet): ${overflowTents}`));
