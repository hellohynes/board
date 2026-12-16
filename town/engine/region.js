// Region layout: a pure function from one region's efforts to sites, town plats, lots, stages and the
// network of trails, roads and rail. Same data gives the same region on any machine; nothing is stored.
// Units: tiles (1 tile = 2 m, round 6; was 3 m). Region tile (u, v) is world meters (2u, 0, 2v): +u along every
// street, +v toward the camera. Site (i, j) covers u 28i..28i+28 and v 31j..31j+31; the seat is site (0, 0).
// The asset agent's models are measured in its own 3 m tiles (contract footprintTiles) and never scaled, so lots
// are sized from them in meters (M below); everything else (streets, margins, the river gap) shrank with the tile.
// Changing a number here moves towns, so the plat is versioned.
export const PLAT_VERSION = '3.0.0';
export const TILE_M = 2;
export const SITE_U = 28, SITE_V = 31;
export const M = meters => meters / TILE_M;          // meters to tiles
export const MODEL_TILE_M = 3;                        // the asset agent's tile (contract tileMeters)
export const modelTiles = n => n * MODEL_TILE_M / TILE_M; // a contract's footprintTiles in plat tiles
// A site's middle (local tiles), which the default view centers on.
export const SITE_MID = [SITE_U / 2, SITE_V / 2];

// ---- ordering key (same as the lot rule): createdAt as text, then id as text
export function byKey(a, b) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// ---- a small integer hash, so offsets and art picks are the same everywhere
export function hash32(str, seed = 0) {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}
export const unit = (str, seed) => hash32(str, seed) / 4294967296;

// ---- site rule: ring k has 8k sites, starting at (k, 0) and going the same way round
export function siteAt(n) {
  if (n === 0) return [0, 0];
  let k = 1, first = 1;
  while (n >= first + 8 * k) { first += 8 * k; k++; }
  let t = n - first; // 0 .. 8k-1, counterclockwise on screen from (k, 0): up the +v side first
  // Walk: (k,0) -> (k,k) -> (-k,k) -> (-k,-k) -> (k,-k) -> (k,-1)
  const legs = [[0, 1, k], [-1, 0, 2 * k], [0, -1, 2 * k], [1, 0, 2 * k], [0, 1, k - 1]];
  let i = k, j = 0;
  for (const [di, dj, len] of legs) { const step = Math.min(t, len); i += di * step; j += dj * step; t -= step; if (!t) break; }
  return [i, j];
}
export const ringOf = ([i, j]) => Math.max(Math.abs(i), Math.abs(j));

// A small deterministic offset inside each plot (decision 7), in half tiles from -1 to +1 tile, so towns
// do not read as a checkerboard. It depends on the region seed and site number only.
export function plotOffset(seed, n) {
  if (n === 0) return [0, 0];
  const q = (s, r) => Math.round((unit(`${n}:${s}`, seed) * 2 - 1) * r * 2) / 2; // half-tile steps
  return [q('u', 1), q('v', 0.5)]; // u -1..1, v -0.5..0.5: towns stay at least 4 tiles (8 m) apart
}

// ---- the town plat (local tiles inside a site). One-sided streets (decision 2): buildings on the far
// side of each street, facing the camera; the near side holds only low pieces.
// Street 1 is the front street; street 2 opens behind it once street 1 is full.
export const LOT_W = 3; // tiles: 6 m, the storefront models' 2-tile frontage
export const PLAT = {
  u0: 4, u1: 24,                        // two 9-tile blocks of three lots and a 2-tile (4 m) cross street
  blocks: [[4, 13], [15, 24]], cross: [13, 15],
  // Street 1 lots are 6 deep (12 m: the bank is 2 x 4 model tiles), street 2 lots 4.5 (9 m: every other storefront
  // is 2 x 3), on a 3.8 m back street. Main Street is 10.2 m from lot front to the near edge: porches, two boardwalks
  // and the dirt between. street: its center line.
  rows: [                               // far to near
    { id: 's2', lots: [2.7, 7.2], road: [7.2, 9.1], street: 8.35 },
    { id: 's1', lots: [9.1, 15.1], road: [15.1, 20.2], street: 17.7 },
  ],
  dress: [20.2, 22.4],                    // near-side dressing of street 1: rails, troughs, corral, wagons, crates
  platform: [23.0, 23.8], track: 24.6,      // railroad stage siding: depot back at the road's near edge, track 8.8 m out
  bedEnd: 25.4,                             // the siding's bed edge, the plat's near limit
  overflow: { v: [1.0, 2.6], u0: 4, step: 2.25, count: 8 }, // tents on the far margin when no merge frees a lot
  // A cabin or homestead site, in local tiles: the cabin on lot 0's frontage, the barn beside it, the field behind.
  barn: [8.5, 12.25, 12.4, 14.95], field: [4, 3.85, 13, 9.85],
};
const PATTERN = [LOT_W, LOT_W, LOT_W];
// Lots in allocation order: street 1 block 0, block 1, then street 2 block 0, block 1. 12 lots (was 16 at 3 m).
export function platLots() {
  const out = [];
  for (const [r, row] of [[0, PLAT.rows[1]], [1, PLAT.rows[0]]]) {
    PLAT.blocks.forEach(([b0], bi) => {
      let u = b0;
      PATTERN.forEach((w, k) => {
        out.push({ id: `${row.id}:${bi}:${k}`, row: row.id, block: bi, u: [u, u + w], v: row.lots });
        u += w;
      });
    });
  }
  return out;
}
export const LOTS = platLots();
// The seat's institutions on Main Street: the town hall and courthouse take 4.5 tiles (the asset agent's 3 x 3
// city models, 9 m), the three offices 3 like a storefront.
const S1 = PLAT.rows[1];
export const SEAT_LOTS = [['town-hall', 4, 8.5, 0], ['courthouse', 8.5, 13, 0], ['land-office', 15, 18, 1], ['telegraph-office', 18, 21, 1], ['post-office', 21, 24, 1]]
  .map(([id, u0, u1, block]) => ({ id, row: S1.id, block, u: [u0, u1], v: S1.lots }));
export const SLOTS = LOTS.length - 1; // 11 sub-effort slots; lot 0 is the founding building
// A merged block's frontage: one storefront per two efforts.
export const blockWidth = k => LOT_W * Math.ceil(k / 2);

// ---- facts
export const isClosed = e => e.state === 'closed';
export const isFinished = e => e.state === 'closed' && !!e.everShipped; // a dropped effort is a garden, not a building
const finishedBy = (e, t) => isFinished(e) && !!e.closedAt && e.closedAt <= t;

// ---- lots inside one town, with the merge rule (decision 5, lot-allocation.md "When a town is full").
// Input: the founding (top-level) effort and its sub-efforts. Reads id, createdAt, state (closed only),
// everShipped and closedAt. Returns { units, overflow, merges }.
// A unit is one building: { id, row, block, u: [u0, u1], v, efforts: [ids], kind: 'building' | 'block' }.
export function placeTown(founding, subs) {
  const order = [founding, ...subs.slice().sort(byKey)];
  const lots = LOTS.map(l => ({ ...l }));
  const units = []; const byLot = new Map(); const overflow = []; const merges = [];
  const facts = new Map(order.map(e => [e.id, e]));
  let freedCount = 0;
  for (const e of order) {
    const free = lots.find(l => !byLot.has(l.id));
    if (free) { const unitRow = { id: free.id, row: free.row, block: free.block, u: free.u.slice(), v: free.v, efforts: [e.id], kind: 'building' }; units.push(unitRow); byLot.set(free.id, unitRow); continue; }
    // Full: merge the oldest pair of neighboring finished buildings into one block, one storefront (LOT_W) per two
    // efforts, standing at the pair's left edge, and give the freed frontage at the pair's right end to e. The freed
    // frontage must hold a storefront (LOT_W), so every lot can take a model.
    const t = e.createdAt;
    const ready = u => u.efforts.every(id => finishedBy(facts.get(id), t));
    const live = units.filter(u => u.kind !== 'gone');
    let best = null;
    for (const a of live) for (const b of live) {
      if (a === b || a.row !== b.row || a.block !== b.block || a.u[1] !== b.u[0] || !ready(a) || !ready(b)) continue;
      const k = a.efforts.length + b.efforts.length, freed = b.u[1] - a.u[0] - blockWidth(k);
      if (freed < LOT_W) continue;
      const oldest = [...a.efforts, ...b.efforts].map(id => facts.get(id)).sort(byKey)[0];
      const key = [oldest.createdAt, oldest.id, a.u[0]];
      if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] || (key[1] === best.key[1] && key[2] < best.key[2])))) best = { a, b, k, key };
    }
    if (best) {
      const { a, b, k } = best;
      const bw = blockWidth(k), block = { id: `${a.row}:${a.block}:m${merges.length}`, row: a.row, block: a.block, u: [a.u[0], a.u[0] + bw], v: a.v, efforts: [...a.efforts, ...b.efforts], kind: 'block' };
      const freedLot = { id: `${a.row}:${a.block}:f${freedCount++}`, row: a.row, block: a.block, u: [a.u[0] + bw, b.u[1]], v: a.v };
      a.kind = b.kind = 'gone';
      units.push(block);
      const nu = { id: freedLot.id, row: freedLot.row, block: freedLot.block, u: freedLot.u.slice(), v: freedLot.v, efforts: [e.id], kind: 'building' };
      units.push(nu); lots.push(freedLot); byLot.set(freedLot.id, nu);
      merges.push({ at: t, from: [a.id, b.id], block: block.id, freed: freedLot.id, by: e.id });
      continue;
    }
    // No pair can merge yet: a tent on the site's far margin. Its spot follows its order among tents,
    // so it never moves; it is drawn in camp style and still opens its card.
    const n = overflow.length, O = PLAT.overflow;
    overflow.push({ id: `tent:${n}`, u: [O.u0 + (n % O.count) * O.step, O.u0 + (n % O.count) * O.step + 1.2], v: O.v, efforts: [e.id], kind: 'tent', stack: Math.floor(n / O.count) });
  }
  return { units: units.filter(u => u.kind !== 'gone'), overflow, merges };
}

// ---- stages (decision 10): railroad at 3 closed sub-efforts or 20 merged PRs, city at 10 or 80.
// Merged PRs count the effort's own and its sub-efforts'. A dropped sub-effort does not count.
export function stageOf(founding, subs) {
  const closed = subs.filter(isFinished).length;
  const prs = (founding.mergedPrs || 0) + subs.reduce((n, s) => n + (s.mergedPrs || 0), 0);
  const stage = closed >= 10 || prs >= 80 ? 'city' : closed >= 3 || prs >= 20 ? 'railroad-town' : 'camp';
  return { stage, closed, prs };
}
const STAGE_RANK = { camp: 0, 'railroad-town': 1, city: 2 };

// ---- a whole region
// efforts: every effort whose region is this one (sub-efforts take their parent's region).
// Returns sites, towns, the seat, network and bounds. Throws only on malformed input.
export function layoutRegion(region, efforts) {
  const seed = region.seed >>> 0;
  const byId = new Map(efforts.map(e => [e.id, e]));
  const rootOf = e => { let r = e; const seen = new Set(); while (r.parentId && byId.has(r.parentId) && !seen.has(r.id)) { seen.add(r.id); r = byId.get(r.parentId); } return r; };
  const tops = efforts.filter(e => rootOf(e) === e).sort(byKey);
  const subsOf = new Map(tops.map(t => [t.id, []]));
  for (const e of efforts) { const r = rootOf(e); if (r !== e) subsOf.get(r.id).push(e); }

  const towns = tops.map((e, k) => {
    const n = k + 1, [i, j] = siteAt(n), [du, dv] = plotOffset(seed, n);
    const subs = subsOf.get(e.id);
    const { stage, closed, prs } = stageOf(e, subs);
    const placed = placeTown(e, subs);
    // Cabin or homestead (R7) until the effort has a sub-effort or reaches railroad stage (decision 10).
    const kind = subs.length || stage !== 'camp' ? 'town' : prs >= 5 ? 'homestead' : 'cabin';
    const look = e.state === 'stale' ? 'ghost' : isClosed(e) ? 'closed' : 'live';
    return { id: e.id, site: n, i, j, origin: [SITE_U * i + du, SITE_V * j + dv], offset: [du, dv], effort: e, subs, stage, closedSubs: closed, mergedPrs: prs, kind, look, ...placed };
  });
  const seatStage = towns.reduce((s, t) => STAGE_RANK[t.stage] > STAGE_RANK[s] ? t.stage : s, 'camp');
  const seat = { id: 'seat', site: 0, i: 0, j: 0, origin: [0, 0], offset: [0, 0], stage: seatStage, kind: 'seat', look: 'live',
    institutions: SEAT_LOTS.map(l => ({ ...l, lot: l.id })) };
  const all = [seat, ...towns];

  // Bounds: occupied sites plus one ring of open country.
  let i0 = 0, i1 = 0, j0 = 0, j1 = 0;
  for (const t of all) { i0 = Math.min(i0, t.i); i1 = Math.max(i1, t.i); j0 = Math.min(j0, t.j); j1 = Math.max(j1, t.j); }
  i0--; j0--; i1++; j1++;
  const bounds = { u: [SITE_U * i0, SITE_U * (i1 + 1)], v: [SITE_V * j0, SITE_V * (j1 + 1)], i: [i0, i1], j: [j0, j1] };

  const network = buildNetwork(region, all, byId, seed, bounds);
  return { region: region.id, seed, platVersion: PLAT_VERSION, towns, seat, all, bounds, network };
}

// ---- trails, roads, rail and rivers. Geometry in tiles; polylines are smoothed in the scene.
// Street 1 runs along v = origin.v + 17.7 from u = origin.u + 4 to + 24.
const STREET_V = PLAT.rows[1].street;
export const streetEnds = t => [[t.origin[0] + PLAT.u0, t.origin[1] + STREET_V], [t.origin[0] + PLAT.u1, t.origin[1] + STREET_V]];

function route(a, b) {
  // From a's street end facing b to b's street end facing a, along streets and site-boundary corridors,
  // so a route never crosses another town's plat.
  const [aW, aE] = streetEnds(a), [bW, bE] = streetEnds(b);
  if (a.j === b.j) {
    const [p, q] = a.i < b.i ? [aE, bW] : [aW, bE];
    return [p, [p[0] + Math.sign(q[0] - p[0]) * 2, p[1]], [q[0] - Math.sign(q[0] - p[0]) * 2, q[1]], q];
  }
  // Vertical leg on the column boundary between them, or on the left boundary of a shared column.
  const cx = a.i === b.i ? SITE_U * a.i : SITE_U * Math.max(a.i, b.i);
  const p = Math.abs(aW[0] - cx) <= Math.abs(aE[0] - cx) ? aW : aE, q = Math.abs(bW[0] - cx) <= Math.abs(bE[0] - cx) ? bW : bE;
  return [p, [cx, p[1]], [cx, q[1]], q];
}

function buildNetwork(region, all, byId, seed, bounds) {
  const bySite = new Map(all.map(t => [t.site, t]));
  const center = t => [SITE_U * t.i + SITE_MID[0], SITE_V * t.j + SITE_MID[1]];
  const trails = [];
  // Every town gets a trail to the nearest occupied site one ring further in (ties: lower site number).
  for (const t of all) {
    if (t.site === 0) continue;
    const k = ringOf([t.i, t.j]);
    let best = null;
    for (const o of all) {
      if (ringOf([o.i, o.j]) !== k - 1) continue;
      const d = Math.hypot(center(o)[0] - center(t)[0], center(o)[1] - center(t)[1]);
      if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) < 1e-9 && o.site < best.o.site)) best = { o, d };
    }
    if (best) trails.push({ id: `trail:${t.site}`, kind: 'trail', a: best.o.id, b: t.id, line: route(best.o, t) });
  }
  // Roads for supporting links (sample data until the board stores supports); rail where both ends are
  // railroad towns or cities. A road replaces the trail drawn between the same pair.
  const townById = new Map(all.map(t => [t.id, t]));
  const roads = [];
  for (const t of all) {
    for (const s of (t.effort && t.effort.supports) || []) {
      const o = townById.get(s); if (!o || o === t) continue;
      const pair = [o.id, t.id].sort().join('|');
      if (roads.some(r => r.pair === pair)) continue;
      const rail = t.stage !== 'camp' && o.stage !== 'camp';
      const [a, b] = o.site < t.site ? [o, t] : [t, o];
      roads.push({ id: `road:${pair}`, kind: rail ? 'rail' : 'road', pair, a: a.id, b: b.id, line: route(a, b) });
    }
  }
  // Rail also follows trails whose two ends are railroad towns or better (the seat's stage is the highest).
  const rails = [];
  for (const tr of trails) {
    const a = townById.get(tr.a), b = townById.get(tr.b);
    if (a.stage !== 'camp' && b.stage !== 'camp') rails.push({ id: `rail:${tr.id}`, kind: 'rail', a: a.id, b: b.id, line: railLine(tr.line) });
  }
  for (const r of roads) if (r.kind === 'rail') rails.push({ id: `rail:${r.id}`, kind: 'rail', a: r.a, b: r.b, line: railLine(r.line) });
  const keptTrails = trails.filter(tr => !roads.some(r => r.pair === [tr.a, tr.b].sort().join('|')));

  // Rivers run in the gaps between rows of sites, meandering, so they never cross a plat; roads cross them
  // at bridges (decision 7: towns sit at crossroads and crossings; the order stays fixed, the land adapts).
  const rivers = [];
  const riverRow = (jGap, width, key) => {
    // Row gap: from a row's track bed (local v 25.4, plus 0.5 of offset) to the next row's tents (local
    // v 1.0, minus 0.5): v 25.9 to 31.5. Center 29.1, swinging 0.6 either way.
    const v0 = SITE_V * jGap - 1.9, pts = [];
    for (let u = bounds.u[0] - 45; u <= bounds.u[1] + 45; u += 6) {
      const w = (unit(`${key}:${Math.round(u)}`, seed) - 0.5) * 0.2;
      pts.push([u, v0 + 0.3 * Math.sin(u * 0.073 + seed % 7) + 0.2 * Math.sin(u * 0.18 + 1.3) + w]);
    }
    rivers.push({ id: key, halfWidth: width, line: pts });
  };
  riverRow(1, 1.4, 'river');                 // between rows 0 and 1, past the seat's siding (5.6 m wide)
  riverRow(bounds.j[0] + 1, 0.9, 'creek');    // the far gap of the occupied rows (3.6 m)
  const lines = [...keptTrails, ...roads.filter(r => r.kind === 'road'), ...rails];
  const bridges = [];
  // Routes share corridors, so several can cross a river at one spot: they share one bridge (the widest kind).
  // Rail keeps its own bridge beside the road one.
  const rank = { road: 2, trail: 1, rail: 0 };
  for (const l of [...roads.filter(r => r.kind === 'road'), ...keptTrails, ...rails]) for (const r of rivers) for (const x of crossings(l.line, r.line)) {
    const same = bridges.find(b => b.river === r.id && (b.kind === 'rail') === (l.kind === 'rail') && Math.hypot(b.at[0] - x.p[0], b.at[1] - x.p[1]) < 1);
    if (same) { same.on.push(l.id); if (rank[l.kind] > rank[same.kind]) same.kind = l.kind; continue; }
    bridges.push({ id: `bridge:${l.id}:${r.id}`, on: [l.id], kind: l.kind, river: r.id, at: x.p, dir: x.dir, span: 2 * r.halfWidth + 2 });
  }

  // Diggings: one per orphaned branch, on the outer ring of open country, by name order (decision 8).
  return { trails: keptTrails, roads, rails, rivers, bridges, lines };
}

// Rail runs beside its road: on legs along a street (horizontal) it sits on the town's track line, toward the camera
// from the street; on legs between sites (vertical) it sits 2.25 tiles (4.5 m) east of the road.
function railLine(line) {
  return line.map((p, i) => {
    const near = [line[i - 1], line[i + 1]].filter(Boolean);
    const horiz = near.some(q => Math.abs(q[1] - p[1]) < 1e-9 && Math.abs(q[0] - p[0]) > 1e-9);
    const vert = near.some(q => Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) > 1e-9);
    return [p[0] + (vert ? 2.25 : 0), p[1] + (horiz ? PLAT.track - PLAT.rows[1].street : 0)];
  });
}

function crossings(a, b) {
  const out = [];
  for (let i = 0; i + 1 < a.length; i++) for (let j = 0; j + 1 < b.length; j++) {
    const [p, p2] = [a[i], a[i + 1]], [q, q2] = [b[j], b[j + 1]];
    const r = [p2[0] - p[0], p2[1] - p[1]], s = [q2[0] - q[0], q2[1] - q[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) continue;
    const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den, w = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
    if (t >= 0 && t < 1 && w >= 0 && w < 1) { const L = Math.hypot(...r); out.push({ p: [p[0] + t * r[0], p[1] + t * r[1]], dir: [r[0] / L, r[1] / L] }); }
  }
  return out;
}

// Diggings for orphaned branches: stakes and spoil on the region edge, sorted by name, one per 10.5 m
// along the far edge of the open-country ring. They sit outside every site's plat.
export function diggings(layout, branches) {
  const names = branches.map(b => b.name).sort();
  const v = layout.bounds.v[0] + M(12), u0 = layout.bounds.u[0] + M(18);
  return names.map((name, k) => ({ name, at: [u0 + M(10.5) * k, v + (hash32(name) % 3) * M(1.5)] }));
}

// ---- the whole board: group efforts by region (an effort's own area, else its parent's).
export function regionOf(e, byId) {
  if (e.region) return e.region;
  const p = e.parentId && byId.get(e.parentId);
  return p ? regionOf(p, byId) : null;
}
export function layoutBoard(snapshot) {
  const byId = new Map(snapshot.efforts.map(e => [e.id, e]));
  const out = new Map(), unplaced = [];
  for (const r of snapshot.regions) out.set(r.id, []);
  for (const e of snapshot.efforts) { const r = regionOf(e, byId); if (r && out.has(r)) out.get(r).push(e); else unplaced.push(e.id); }
  return { regions: snapshot.regions.map(r => layoutRegion(r, out.get(r.id))), unplaced: unplaced.sort() };
}
