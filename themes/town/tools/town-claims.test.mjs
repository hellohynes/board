// Tests for block claims. Run: node --test themes/town/tools/town-claims.test.mjs
// The property test uses a seeded generator, so a failure prints a seed that reproduces it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimBlocks, lotRect } from './town-claims.mjs';

const R = 'R';
const iso = m => new Date(Date.UTC(2026, 11, 1) + m * 60000).toISOString();
const top = (id, t, extra = {}) => ({ id, region: R, parentId: null, createdAt: iso(t), state: 'active', ...extra });
const kid = (id, parentId, t) => ({ id, parentId, createdAt: iso(t), state: 'active' });
const kids = (parentId, count, t0, from = 0) => Array.from({ length: count }, (_, i) => kid(`k${String(from + i).padStart(2, '0')}`, parentId, t0 + i));
const run = (efforts, slots, prior = [], opts = {}) => claimBlocks({ efforts, region: R, slots, prior, opts });
const find = (res, id) => res.buildings.find(b => b.id === id);
const slotOf = (slots, key) => slots.find(s => s.key === key);

function rng(seed) { // mulberry32
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const shuffle = (r, xs) => { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const deepFreeze = x => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(deepFreeze); } return x; };

// A grid of 80 x 50 blocks, town center at the corner (0, 0), so distM grows with row and column.
// Columns from farFrom on sit across the river.
const W = 80, D = 50;
function grid(cols, rows, { farFrom = Infinity } = {}) {
  const out = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const r = [col * W, row * D, (col + 1) * W, (row + 1) * D];
    const adj = [];
    if (col > 0) adj.push(`r${row}c${col - 1}`);
    if (col < cols - 1) adj.push(`r${row}c${col + 1}`);
    if (row > 0) adj.push(`r${row - 1}c${col}`);
    if (row < rows - 1) adj.push(`r${row + 1}c${col}`);
    out.push({ key: `r${row}c${col}`, r, distM: Math.hypot((r[0] + r[2]) / 2, (r[1] + r[3]) / 2), bank: col >= farFrom ? 'far' : 'near', adj });
  }
  return out;
}

test('building 13: the first 12 keep slot and lot, the 13th goes to part 2 on an adjacent block', () => {
  const slots = grid(3, 3);
  const efforts = [top('e1', 0), ...kids('e1', 11, 1)];
  const run1 = run(efforts, slots);
  assert.equal(run1.buildings.length, 12);
  assert.deepEqual(run1.shortages, []);
  const part1 = run1.claims[0].slot;

  const run2 = run([...efforts, kid('k99', 'e1', 500)], slots, run1.claims);
  for (const b of run1.buildings) assert.deepEqual(find(run2, b.id), b, `${b.id} moved`);
  const b13 = find(run2, 'k99');
  assert.equal(b13.part, 2);
  assert.ok(slotOf(slots, part1).adj.includes(b13.slot), 'part 2 touches part 1');
  assert.equal(b13.slot, 'r1c0', 'nearest adjacent block by center distance');
  assert.equal(b13.lot, 0);
});

test('growth takes an adjacent block even when a non-adjacent one is nearer, and the nearest free one when none is adjacent', () => {
  const blk = (key, r, distM, adj) => ({ key, r, distM, bank: 'near', adj });
  const A = blk('A', [0, 0, 80, 50], 10, ['C']);
  const B = blk('B', [90, 0, 170, 50], 20, []); // 90 m from A, not adjacent
  const C = blk('C', [0, 200, 80, 250], 300, ['A']); // 200 m from A, adjacent
  const efforts = [top('e1', 0), ...kids('e1', 12, 1)];
  const grown = run(efforts, [A, B, C]);
  assert.equal(grown.claims.length, 2);
  assert.deepEqual(grown.claims.map(c => c.slot), ['A', 'C']);

  const none = run(efforts, [{ ...A, adj: [] }, B, { ...C, adj: [] }]);
  assert.deepEqual(none.claims.map(c => c.slot), ['A', 'B']);
});

test('12 + 6: 18 buildings fill lots 0..11 then 6 lots of an adjacent block, and the rest of that block stays reserved', () => {
  const slots = grid(3, 3);
  const efforts = [top('e1', 0), ...kids('e1', 17, 1), top('e2', 100)];
  const res = run(efforts, slots);
  const e1 = res.claims.filter(c => c.effortId === 'e1');
  assert.equal(e1.length, 2);
  const [p1, p2] = e1;
  assert.equal(p1.part, 1);
  assert.equal(p2.part, 2);
  assert.deepEqual(Object.values(p1.lots).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(Object.values(p2.lots).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);
  assert.equal(p1.lots.e1, 0, 'oldest building takes lot 0');
  assert.equal(res.claims.find(c => c.effortId === 'e2').slot !== p2.slot, true, 'a newer effort does not take the reserved block');

  // Six more fill the reserved lots of part 2; no part 3.
  const more = [...efforts, ...kids('e1', 6, 200, 17)];
  const next = run(more, slots, res.claims);
  const grownE1 = next.claims.filter(c => c.effortId === 'e1');
  assert.equal(grownE1.length, 2);
  assert.deepEqual(Object.values(grownE1[1].lots).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  for (const b of res.buildings) assert.deepEqual(find(next, b.id), b);

  // A lot freed in part 1 is reused before part 2.
  const freed = find(next, 'k03');
  const dropped = more.filter(e => e.id !== 'k03');
  const reuse = run([...dropped, kid('late', 'e1', 900)], slots, next.claims);
  assert.deepEqual(find(reuse, 'late'), { id: 'late', effortId: 'e1', slot: freed.slot, part: 1, lot: freed.lot });
});

test('an effort that already holds blocks grows before new efforts pick, even when the new one is older', () => {
  const slots = grid(3, 3);
  const efforts = [top('e1', 5), ...kids('e1', 11, 6)];
  const run1 = run(efforts, slots);
  assert.equal(run1.claims[0].slot, 'r0c0');
  const res = run([...efforts, kid('k99', 'e1', 500), top('N', 1)], slots, run1.claims);
  assert.equal(find(res, 'k99').slot, 'r1c0');
  assert.equal(find(res, 'N').slot, 'r0c1');
});

test('effort 15: with 14 blocks the newest effort (createdAt, then id) is the shortage, whatever the input order', () => {
  const slots = grid(7, 2);
  // Ids run opposite to age, and the two newest tie on createdAt, so only (createdAt, id) picks e01.
  const efforts = Array.from({ length: 15 }, (_, i) => top(`e${String(14 - i).padStart(2, '0')}`, Math.min(i, 13)));
  const res = run(shuffle(rng(7), efforts), slots);
  assert.deepEqual(res.shortages, [{ effortId: 'e01', buildingIds: ['e01'], lotsShort: 1 }]);
  assert.equal(res.buildings.length, 14);
  assert.equal(new Set(res.buildings.map(b => b.slot)).size, 14);
  assert.equal(find(res, 'e01'), undefined);
});

test('grandchild: a descendant with no region lands in its root effort\'s block, at any depth', () => {
  const efforts = [
    top('p', 0), kid('c', 'p', 1), kid('g', 'c', 2), kid('gg', 'g', 3),
    top('q', 4, { region: 'S' }), kid('qc', 'q', 5),
  ];
  const res = run(efforts, grid(3, 2));
  const slot = find(res, 'p').slot;
  for (const id of ['c', 'g', 'gg']) {
    const b = find(res, id);
    assert.equal(b.effortId, 'p');
    assert.equal(b.slot, slot);
  }
  assert.equal(find(res, 'q'), undefined, 'other region is not placed');
  assert.equal(find(res, 'qc'), undefined);
  assert.deepEqual(res.orphans, []);
});

test('older backfill: an effort created earlier than claimed ones does not displace them', () => {
  const slots = grid(3, 2);
  const B = top('B', 10), C = top('C', 20);
  const run1 = run([B, C], slots);
  const A = top('Z', 1); // oldest, but its id sorts last
  const control = run([A, B, C], slots); // no prior: A is oldest and takes the best block
  assert.equal(find(control, 'Z').slot, find(run1, 'B').slot);

  const run2 = run([A, B, C], slots, run1.claims);
  assert.equal(find(run2, 'B').slot, find(run1, 'B').slot);
  assert.equal(find(run2, 'C').slot, find(run1, 'C').slot);
  const taken = new Set(run1.claims.map(c => c.slot));
  const expected = slots.filter(s => !taken.has(s.key)).sort((a, b) => a.distM - b.distM)[0].key;
  assert.equal(find(run2, 'Z').slot, expected, 'next free block');
});

test('reopening: an effort keeps its block and lots while open, closed and open again; stage carries over', () => {
  const slots = grid(3, 2);
  const open = [top('X', 0), ...kids('X', 3, 1), top('Y', 5)];
  const run1 = run(open, slots);
  const staged = run1.claims.map(c => ({ ...c, stage: c.effortId === 'X' ? 'town' : c.stage }));

  const closed = open.map(e => (e.id === 'X' ? { ...e, state: 'closed' } : e));
  const Z = top('Z', 50);
  const run2 = run([...closed, Z], slots, staged);
  const run3 = run([...open, Z], slots, run2.claims);

  const mine = res => res.buildings.filter(b => b.effortId === 'X');
  assert.deepEqual(mine(run2), mine(run1));
  assert.deepEqual(mine(run3), mine(run1));
  assert.equal(run3.claims.find(c => c.effortId === 'X').stage, 'town');
  assert.equal(run3.claims.find(c => c.effortId === 'Z').stage, 'claimed');
  assert.ok(!run1.claims.some(c => c.effortId === 'X' && c.slot === find(run2, 'Z').slot), 'Z did not take the closed effort\'s block');
});

test('far bank: a new effort is a shortage with only far blocks free, unless allowFarBank', () => {
  const slots = [
    { key: 'n1', r: [0, 0, 80, 50], distM: 10, bank: 'near', adj: [] },
    { key: 'f1', r: [200, 0, 280, 50], distM: 30, bank: 'far', adj: [] },
  ];
  const run1 = run([top('A', 0)], slots);
  const efforts = [top('A', 0), top('B', 1)];
  const blocked = run(efforts, slots, run1.claims);
  assert.deepEqual(blocked.shortages, [{ effortId: 'B', buildingIds: ['B'], lotsShort: 1 }]);
  assert.equal(find(blocked, 'B'), undefined);
  const allowed = run(efforts, slots, run1.claims, { allowFarBank: true });
  assert.deepEqual(allowed.shortages, []);
  assert.equal(find(allowed, 'B').slot, 'f1');
});

test('bank and distance are separate keys: a near-bank block 1500 m out beats a far-bank block 10 m out', () => {
  const slots = [
    { key: 'far-close', r: [0, 0, 80, 50], distM: 10, bank: 'far', adj: [] },
    { key: 'near-distant', r: [3000, 0, 3080, 50], distM: 1500, bank: 'near', adj: [] },
  ];
  const res = run([top('A', 0), top('B', 1)], slots, [], { allowFarBank: true });
  assert.equal(find(res, 'A').slot, 'near-distant');
  assert.equal(find(res, 'B').slot, 'far-close');
});

test('appended southern rows leave every earlier building, lot and lotRect unchanged', () => {
  const r = rng(11);
  const efforts = [];
  for (let i = 0; i < 18; i++) {
    efforts.push(top(`e${String(i).padStart(2, '0')}`, i));
    if (i % 3 === 0) efforts.push(...kids(`e${String(i).padStart(2, '0')}`, 3 + Math.floor(r() * 12), 100 + i * 20, i * 20));
  }
  const small = grid(4, 3);
  const run1 = run(efforts, small);
  assert.ok(run1.shortages.length > 0, 'the small town overflows');

  const big = grid(4, 6);
  const run2 = run(efforts, big, run1.claims);
  for (const b of run1.buildings) {
    const after = find(run2, b.id);
    assert.deepEqual(after, b, `${b.id} moved`);
    assert.deepEqual(lotRect(slotOf(big, after.slot), after.lot), lotRect(slotOf(small, b.slot), b.lot));
  }
  assert.deepEqual(run2.shortages, []);
  const newKeys = new Set(big.filter(s => !small.some(o => o.key === s.key)).map(s => s.key));
  const placedLater = run2.buildings.filter(b => !run1.buildings.some(o => o.id === b.id));
  assert.ok(placedLater.length > 0);
  for (const b of placedLater) assert.ok(newKeys.has(b.slot), `${b.id} went to an appended row`);
});

test('a deleted effort frees its block, a deleted building frees its lot, a vanished slot is a shortage, an orphan is reported', () => {
  const slots = grid(3, 2);
  const efforts = [top('A', 0), ...kids('A', 5, 1), top('B', 10)];
  const run1 = run(efforts, slots);
  const lotOfK02 = find(run1, 'k02').lot;

  // B is deleted, k02 is deleted: B's block is free and the next child takes k02's lot.
  const left = efforts.filter(e => e.id !== 'B' && e.id !== 'k02');
  const run2 = run([...left, kid('new', 'A', 99), top('C', 98)], slots, run1.claims);
  assert.equal(find(run2, 'new').lot, lotOfK02);
  assert.equal(find(run2, 'C').slot, find(run1, 'B').slot);
  assert.ok(!run2.claims.some(c => c.effortId === 'B'));

  // A's block disappears from the slot list: its buildings are reported, not moved or dropped.
  const aSlot = find(run1, 'A').slot;
  const run3 = run(efforts, slots.filter(s => s.key !== aSlot), run1.claims);
  const lost = run3.shortages.find(s => s.effortId === 'A');
  assert.deepEqual(lost.buildingIds, ['A', ...kids('A', 5, 1).map(k => k.id)]);
  assert.equal(lost.lotsShort, 6);
  assert.equal(run3.buildings.filter(b => b.effortId === 'A').length, 0);

  // An effort whose parent is missing is unplaceable and listed.
  const run4 = run([top('A', 0), kid('lost', 'nobody', 1), kid('lostkid', 'lost', 2)], slots);
  assert.deepEqual(run4.orphans, ['lost', 'lostkid']);
  assert.deepEqual(run4.buildings.map(b => b.id), ['A']);
});

// Property test: random towns, random trees to depth 3, random prior subsets, shuffled input.
const RUNS = 300;

function randomEfforts(r) {
  const n = 6 + Math.floor(r() * 45);
  const efforts = [], depth = new Map();
  for (let i = 0; i < n; i++) {
    const id = `e${String(i).padStart(3, '0')}`, createdAt = iso(Math.floor(r() * 25));
    const parents = efforts.filter(e => depth.get(e.id) < 3);
    if (parents.length && r() < 0.65) {
      const p = parents[Math.floor(r() * parents.length)];
      depth.set(id, depth.get(p.id) + 1);
      efforts.push({ id, parentId: p.id, createdAt, state: 'active' });
    } else {
      depth.set(id, 0);
      efforts.push({ id, parentId: null, region: r() < 0.88 ? R : 'S', createdAt, state: 'active' });
    }
  }
  return efforts;
}

test('property: shuffled input gives identical output, every id once, no lot twice, prior buildings never move', () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const cols = 3 + Math.floor(r() * 2), rows = 2 + Math.floor(r() * 4);
    const slots = grid(cols, rows, { farFrom: r() < 0.5 ? cols - 1 : Infinity });
    const all = randomEfforts(r);
    const first = all.slice(0, Math.floor(all.length * (0.3 + r() * 0.5))); // a prefix is closed under parents
    const run1 = run(first, slots, [], { allowFarBank: r() < 0.5 });
    const prior = run1.claims.filter(() => r() < 0.8);
    const parentIds = new Set(all.map(e => e.parentId));
    const gone = new Set(first.filter(e => !parentIds.has(e.id) && r() < 0.15).map(e => e.id));
    const efforts = all.filter(e => !gone.has(e.id));
    const opts = { allowFarBank: r() < 0.5 };

    const base = run(deepFreeze(structuredClone(efforts)), deepFreeze(structuredClone(slots)), deepFreeze(structuredClone(prior)), opts);
    const mixed = run(shuffle(r, structuredClone(efforts)), shuffle(r, structuredClone(slots)), shuffle(r, structuredClone(prior)), opts);
    assert.deepEqual(mixed, base, `seed ${seed}: shuffled input changed the output`);

    // Complete ID coverage, once each.
    const byId = new Map(efforts.map(e => [e.id, e]));
    const rootRegion = e => (e.parentId == null ? e.region : rootRegion(byId.get(e.parentId)));
    const expected = efforts.filter(e => rootRegion(e) === R).map(e => e.id).sort();
    const got = [...base.buildings.map(b => b.id), ...base.shortages.flatMap(s => s.buildingIds)].sort();
    assert.deepEqual(got, expected, `seed ${seed}: coverage`);
    assert.deepEqual(base.orphans, [], `seed ${seed}`);
    for (const s of base.shortages) assert.equal(s.lotsShort, s.buildingIds.length);

    // No lot twice, no block shared, every building inside its claim.
    const lots = new Set(), owners = new Map();
    for (const b of base.buildings) {
      const k = `${b.slot}:${b.lot}`;
      assert.ok(!lots.has(k), `seed ${seed}: ${k} used twice`);
      lots.add(k);
      assert.ok(b.lot >= 0 && b.lot < 12);
    }
    for (const c of base.claims) {
      assert.ok(!owners.has(c.slot) || owners.get(c.slot) === c.effortId, `seed ${seed}: ${c.slot} shared`);
      owners.set(c.slot, c.effortId);
    }

    // Prior buildings keep slot, part and lot.
    for (const rec of prior) for (const [id, lot] of Object.entries(rec.lots)) {
      if (!byId.has(id)) continue;
      const b = base.buildings.find(x => x.id === id);
      assert.deepEqual([b.slot, b.part, b.lot], [rec.slot, rec.part, lot], `seed ${seed}: prior ${id} moved`);
    }

    // A shortage means no usable block was left; new blocks respect the far-bank gate.
    const usable = slots.filter(s => opts.allowFarBank || s.bank !== 'far');
    if (base.shortages.length) for (const s of usable) assert.ok(owners.has(s.key), `seed ${seed}: shortage with ${s.key} free`);
    const priorSlots = new Set(prior.map(p => p.slot));
    if (!opts.allowFarBank) for (const c of base.claims) if (!priorSlots.has(c.slot)) assert.equal(slotOf(slots, c.slot).bank, 'near', `seed ${seed}`);
  }
});

test('lotRect: 12 lots tile the block minus a 4 m rear lane, front row first, either orientation', () => {
  for (const r of [[0, 0, 80, 50], [10, 20, 60, 100]]) for (const n of [12, 8]) {
    const w = r[2] - r[0], d = r[3] - r[1], alongX = w >= d;
    const rects = Array.from({ length: n }, (_, i) => lotRect({ r }, i, n));
    for (const q of rects) assert.ok(q[0] >= r[0] - 1e-9 && q[1] >= r[1] - 1e-9 && q[2] <= r[2] + 1e-9 && q[3] <= r[3] + 1e-9, 'inside the block');
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const ox = Math.min(rects[i][2], rects[j][2]) - Math.max(rects[i][0], rects[j][0]);
      const oz = Math.min(rects[i][3], rects[j][3]) - Math.max(rects[i][1], rects[j][1]);
      assert.ok(!(ox > 1e-9 && oz > 1e-9), `lots ${i} and ${j} overlap`);
    }
    const area = rects.reduce((s, q) => s + (q[2] - q[0]) * (q[3] - q[1]), 0);
    assert.ok(Math.abs(area - (w * d - 4 * Math.max(w, d))) < 1e-6, 'covers the block except the lane');
    const ax = alongX ? 1 : 0; // the axis the two rows are stacked on
    const gap = Math.min(...rects.slice(n / 2).map(q => q[ax])) - Math.max(...rects.slice(0, n / 2).map(q => q[ax + 2]));
    assert.ok(Math.abs(gap - 4) < 1e-9, 'rear lane is 4 m');
  }
  assert.throws(() => lotRect({ r: [0, 0, 80, 50] }, 12), RangeError);
});
