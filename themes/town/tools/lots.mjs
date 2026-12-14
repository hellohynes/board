// Lot allocation: a pure function from a town's efforts to lots.
// Input per effort: { id, createdAt, parentId }. Nothing else is read, so lifecycle state,
// town stage, PR counts and names can change without moving a building.
import { lotSequence, blockLots, blockStartU, MAX_BLOCKS } from './plat.mjs';

// Ordering key: createdAt (ISO 8601 UTC string, compared as text), then id (compared as text).
export function byKey(a, b) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const centerU = lot => (lot.u[0] + lot.u[1]) / 2;

// Returns Map effortId -> lot. Throws only when a district runs past MAX_BLOCKS.
export function placeTown(efforts) {
  const byId = new Map(efforts.map(e => [e.id, e]));
  // A sub-effort is one whose parent is in this town. Nesting is one level; a deeper chain resolves to its root.
  const rootOf = e => { let r = e; const seen = new Set(); while (r.parentId && byId.has(r.parentId) && !seen.has(r.id)) { seen.add(r.id); r = byId.get(r.parentId); } return r; };
  const top = efforts.filter(e => rootOf(e) === e).sort(byKey);
  const subs = efforts.filter(e => rootOf(e) !== e).sort(byKey);
  const placed = new Map();

  // Pass 1: top-level efforts take Main Street lots in plat order. The n-th effort by key gets the n-th lot.
  const main = lotSequence('main-street');
  for (const e of top) {
    const next = main.next();
    if (next.done) throw new Error(`main-street full at ${MAX_BLOCKS} blocks`);
    placed.set(e.id, next.value);
  }

  // Pass 2: sub-efforts, by key, take the free residential lot nearest their root's lot along the street:
  // smallest |center u - root center u|, then smaller center u, then far side before near side.
  const taken = new Set();
  for (const e of subs) {
    const root = placed.get(rootOf(e).id);
    const target = centerU(root);
    let best = null, bestKey = null;
    for (let b = 0; b < MAX_BLOCKS; b++) {
      for (const lot of blockLots('residential', b)) {
        if (taken.has(lot.id)) continue;
        const k = [Math.abs(centerU(lot) - target), centerU(lot), lot.side === 'far' ? 0 : 1];
        if (!best || k[0] < bestKey[0] || (k[0] === bestKey[0] && (k[1] < bestKey[1] || (k[1] === bestKey[1] && k[2] < bestKey[2])))) { best = lot; bestKey = k; }
      }
      // Every lot in a later block is at least this far right of the target, and a tie further right loses: stop.
      if (best && blockStartU(b + 1) - target >= bestKey[0]) break;
    }
    if (!best) throw new Error(`residential full at ${MAX_BLOCKS} blocks`);
    taken.add(best.id);
    placed.set(e.id, best);
  }
  return placed;
}

// Town of an effort: its own area, else its parent's area, else null (held off the map until known).
export function townOf(e, byId) {
  if (e.area) return e.area;
  const p = e.parentId && byId.get(e.parentId);
  return p?.area || null;
}

// Whole board: group by town, then place each town independently.
export function placeBoard(efforts) {
  const byId = new Map(efforts.map(e => [e.id, e]));
  const towns = new Map();
  const unplaced = [];
  for (const e of efforts) {
    const t = townOf(e, byId);
    if (!t) { unplaced.push(e.id); continue; }
    if (!towns.has(t)) towns.set(t, []);
    towns.get(t).push(e);
  }
  const out = new Map();
  for (const [t, list] of towns) out.set(t, placeTown(list));
  return { towns: out, unplaced: unplaced.sort() };
}
