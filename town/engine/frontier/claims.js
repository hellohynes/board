// Town claims: which city block each effort owns and which lot each building sits on.
// Pure: no I/O, no clock, no randomness, inputs are never mutated. The same inputs give the same
// output whatever order efforts, slots or prior claims are listed in.
//
// A neighborhood is a top-level effort; every descendant is a building in it (id = effort id).
// A claim record is one block part of one neighborhood: { region, effortId, part, slot, lots, stage }
// with lots = { buildingId: lotIndex }. A neighborhood grows by gaining another part on an adjacent
// block, or by filling the free lots of a block it already reserved. Neither moves a placed building.
// Keep lotsPerBlock constant for a town: lotRect slices a block by it, so changing it moves lots.

const LANE_M = 4;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byAge = (a, b) => cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id); // createdAt is ISO UTC, so it sorts as text
const center = s => [(s.r[0] + s.r[2]) / 2, (s.r[1] + s.r[3]) / 2];
const bankRank = s => (s.bank === 'far' ? 1 : 0);

export function claimBlocks({ efforts, region, slots, prior = [], opts = {} }) {
  const { allowFarBank = false, lotsPerBlock = 12 } = opts;
  const byId = new Map(efforts.map(e => [e.id, e]));
  const slotByKey = new Map(slots.map(s => [s.key, s]));

  // Walk parentId to the root. Null when the chain hits a missing effort or loops.
  const rootOf = e => {
    const seen = new Set();
    while (e.parentId != null) {
      if (seen.has(e.id)) return null;
      seen.add(e.id);
      e = byId.get(e.parentId);
      if (!e) return null;
    }
    return e;
  };

  // Neighborhoods in (createdAt, id) order, each with its buildings in the same order.
  const sorted = [...efforts].sort(byAge);
  const hoods = new Map();
  for (const e of sorted) {
    if (e.parentId == null && e.region === region) hoods.set(e.id, { id: e.id, members: [], memberSet: new Set(), parts: [], lost: [], unplaced: [], nextPart: 1 });
  }
  const orphans = [];
  for (const e of sorted) {
    const root = rootOf(e);
    if (!root) {
      if (e.region == null || e.region === region) orphans.push(e.id);
    } else if (hoods.has(root.id)) {
      const h = hoods.get(root.id);
      h.members.push(e.id);
      h.memberSet.add(e.id);
    }
  }
  const hoodList = [...hoods.values()];
  const order = new Map(hoodList.map((h, i) => [h.id, i]));

  // Rule 2: reserve prior claims first. Records of efforts no longer present are dropped.
  const claimed = new Map(); // slot key -> effortId
  const placed = new Set(); // building ids already placed or reported lost
  const records = prior
    .filter(p => p.region === region && hoods.has(p.effortId))
    .sort((a, b) => order.get(a.effortId) - order.get(b.effortId) || a.part - b.part || cmp(a.slot, b.slot));
  for (const p of records) {
    const h = hoods.get(p.effortId);
    h.nextPart = Math.max(h.nextPart, p.part + 1);
    const entries = Object.entries(p.lots || {}).sort(([ia, la], [ib, lb]) => la - lb || cmp(ia, ib));
    if (!slotByKey.has(p.slot)) { // the block is gone: report its buildings, do not move them
      for (const [id] of entries) if (h.memberSet.has(id) && !placed.has(id)) { placed.add(id); h.lost.push(id); }
      continue;
    }
    if (claimed.has(p.slot)) continue; // two records on one block: the first (by effort age) wins
    const rec = { part: p.part, slot: p.slot, lots: new Map(), stage: p.stage ?? 'claimed' };
    const taken = new Set();
    for (const [id, lot] of entries) { // skip buildings that left the effort and bad or repeated lots
      if (!h.memberSet.has(id) || placed.has(id) || !Number.isInteger(lot) || lot < 0 || lot >= lotsPerBlock || taken.has(lot)) continue;
      placed.add(id);
      taken.add(lot);
      rec.lots.set(id, lot);
    }
    claimed.set(p.slot, h.id);
    h.parts.push(rec);
  }
  for (const h of hoodList) h.unplaced = h.members.filter(id => !placed.has(id));

  const usable = s => allowFarBank || s.bank !== 'far';

  // Rule 3 and 4: the next free block for a neighborhood.
  const pickBlock = h => {
    const free = slots.filter(s => !claimed.has(s.key) && usable(s));
    if (!h.parts.length) { // new effort: bank first, then distance, then key, as separate keys
      return free.sort((a, b) => bankRank(a) - bankRank(b) || a.distM - b.distM || cmp(a.key, b.key))[0] ?? null;
    }
    const own = new Set(h.parts.map(p => p.slot));
    const touches = s => (s.adj || []).some(k => own.has(k)) || [...own].some(k => (slotByKey.get(k).adj || []).includes(s.key));
    const near = free.filter(touches);
    const [ax, az] = center(slotByKey.get(h.parts[0].slot));
    const d2 = s => { const [x, z] = center(s); return (x - ax) ** 2 + (z - az) ** 2; };
    return (near.length ? near : free).sort((a, b) => d2(a) - d2(b) || cmp(a.key, b.key))[0] ?? null;
  };

  const fill = h => {
    while (h.unplaced.length) {
      let rec = h.parts.find(p => p.lots.size < lotsPerBlock); // lowest part with a free lot
      if (!rec) {
        const s = pickBlock(h);
        if (!s) return; // shortage: what is left stays unplaced
        rec = { part: h.nextPart++, slot: s.key, lots: new Map(), stage: 'claimed' };
        claimed.set(s.key, h.id);
        h.parts.push(rec);
      }
      const used = new Set(rec.lots.values());
      let lot = 0;
      while (used.has(lot)) lot++;
      rec.lots.set(h.unplaced.shift(), lot);
    }
  };

  // Growth of efforts that already hold blocks goes before new efforts claim any.
  for (const h of hoodList.filter(x => x.parts.length)) fill(h);
  for (const h of hoodList.filter(x => !x.parts.length)) fill(h);

  const claims = [], buildings = [], shortages = [];
  for (const h of hoodList) {
    for (const rec of h.parts) {
      const lots = [...rec.lots].sort(([ia, la], [ib, lb]) => la - lb || cmp(ia, ib));
      claims.push({ region, effortId: h.id, part: rec.part, slot: rec.slot, lots: Object.fromEntries(lots), stage: rec.stage });
      for (const [id, lot] of lots) buildings.push({ id, effortId: h.id, slot: rec.slot, part: rec.part, lot });
    }
    const short = new Set([...h.lost, ...h.unplaced]);
    const ids = h.members.filter(id => short.has(id));
    if (ids.length) shortages.push({ effortId: h.id, buildingIds: ids, lotsShort: ids.length });
  }
  return { claims, buildings, shortages, orphans };
}

// Lot rectangle inside slot.r. Two rows of lotsPerBlock/2 along the long side, a 4 m rear lane between.
// Wider than deep: rows run along x, front row (lots 0..) has the smaller z. Deeper than wide:
// rows run along z, front row has the smaller x.
export function lotRect(slot, lot, lotsPerBlock = 12) {
  if (!Number.isInteger(lot) || lot < 0 || lot >= lotsPerBlock) throw new RangeError(`lot ${lot} outside 0..${lotsPerBlock - 1}`);
  const [x0, z0, x1, z1] = slot.r;
  const perRow = Math.ceil(lotsPerBlock / 2);
  const row = lot >= perRow ? 1 : 0;
  const col = lot - row * perRow;
  const alongX = x1 - x0 >= z1 - z0;
  const [a0, a1, b0, b1] = alongX ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
  const rowDepth = (b1 - b0 - LANE_M) / 2;
  const p0 = a0 + ((a1 - a0) * col) / perRow;
  const p1 = a0 + ((a1 - a0) * (col + 1)) / perRow;
  const q0 = b0 + row * (rowDepth + LANE_M);
  const q1 = q0 + rowDepth;
  return alongX ? [p0, q0, p1, q1] : [q0, p0, q1, p1];
}
