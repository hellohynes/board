// The frontier sample town (Joshua's frontier brief, approved 2026-12-14): one town laid out in the brief's order,
// land and drainage first, then the rail corridor, then roads and reserved corridors, then lots and districts.
// Pure and seeded: the same seed, snapshot and model capabilities give the same plan, in node or the browser.
// World meters throughout (f2): the 2 m grid stays the terrain's; model footprints are read from the asset package's
// capability file (3 m model tiles, sizeMeters), kept fractional, and rounded outward only for occupancy.
// The plan feeds the shared terrain generator and network drawing through a planned layout (frontierLayout).
import { TILE_M, hash32, stageOf } from '../region.js';
import { WATER_LEVEL, findCrossings } from '../terrain-gen.js';
import { planWalkRun } from './boardwalk.js';
import { brickFrontage, brickEnd } from './paving.js';

export const FRONTIER_VERSION = 'frontier-7';
export const SITE = { x0: -168, x1: 168, z0: -186, z1: 186 }; // one region's size (336 x 372 m), so costs compare
// Rail numbers (f3): a 39 m train, a 75 m station corridor with 39 m of straight approach at each end (153 m),
// switches and curves outside it, curves 150 m or more preferred and 90 m enforced, grade under 2%.
export const RAIL = { train: 39, corridor: 75, approach: 39, straight: 153, rMin: 90, rPref: 150, grade: 0.02, held: 0.019, gauge: 1.44, sidingR: 90, reverseTangent: 8, spacing: 4.5, easement: 25 };
// Main Street (f5): 12 m clear between the finished boardwalk edges. Lots start at that edge (walk 0): each building's own
// 0.30 m porch deck is the walk, set so its front edge is the edge (the pack's boardwalk planner, below), and cut-to-length fills join only the gaps between decks.
export const STREET = { z: -20, clear: 12, walk: 0, lotDepth: 15 };
export const RAIL_Z = -64, RIVER_X = 95;
const YARD_Z = -84, YARD_FRONT = -78; // the yard track, and the yard's fronts facing it
const DEPOT_FRONT = 10.2; // the depot's front, from the main track: 1.6 m to the platform edge, 2.6 m of platform, 6 m of depot
export const STATION = { x0: -151, x1: 2, corridor: [-112, -37] };

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t, soft = t => { t = clamp(t); return t * t * (3 - 2 * t); };
const unit = (s, seed) => hash32(s, seed) / 4294967296;
function lattice(i, j, seed) { let a = Math.imul(i + 97, 1597334677) ^ Math.imul(j + 31, 3812015801) ^ Math.imul(seed, 2798796415); a = Math.imul(a ^ (a >>> 15), 2246822507); return ((a ^ (a >>> 13)) >>> 0) / 4294967296; }
function noise(x, y, seed) { const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy); return mix(mix(lattice(i, j, seed), lattice(i + 1, j, seed), sx), mix(lattice(i, j + 1, seed), lattice(i + 1, j + 1, seed), sx), sy); }
const fbm = (x, y, seed, o = 3) => { let v = 0, a = 0.5, f = 1, n = 0; for (let k = 0; k < o; k++) { v += a * noise(x * f, y * f, seed + k * 17); n += a; a *= 0.5; f *= 2; } return v / n; };
const r3 = v => Math.round(v * 1000) / 1000;
const densify = (pts, step = 1) => { const out = [pts[0]]; for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let q = 1; q <= n; q++) out.push([mix(a[0], b[0], q / n), mix(a[1], b[1], q / n)]); } return out; };

// ---- 1. land and drainage ------------------------------------------------------------------------------------
// A seeded valley runs north to south through the east third: its floor line (troughX) swings with seeded bends
// north and south of the crossings window, where it runs straight so the rail and Main Street can cross it square.
// The land drains south (0.6 m per 100 m), walls rise either side, and seeded relief rolls over it all.
// A creek valley comes in from the north-west. The river is then found, not drawn: the lowest ground across each
// row of the valley (drainage), smoothed, then squared to its two crossings as the regions square theirs.
export function landOf(seed) {
  const sgn = unit('bend-n', seed) < 0.5 ? -1 : 1, aN = 14 + 10 * unit('amp-n', seed), aS = 34 + 8 * unit('amp-s', seed), ph = 6.283 * unit('phase', seed);
  const troughX = z => {
    const north = soft((-105 - z) / 45) * sgn * aN * Math.sin((-105 - z) / 70 * Math.PI);
    const south = -aS * Math.exp(-(((z - 92) / 46) ** 2)) * soft((z - 8) / 30) + 9 * Math.sin((z - 120) / 40 + ph) * soft((z - 125) / 30);
    return RIVER_X + north + south;
  };
  // the creek's side valley: a seeded polyline from the north edge into the main valley above the crossings
  const cx = -50 + 30 * unit('creek', seed), creek = densify([[cx, SITE.z0 - 6], [cx + 25, -162], [40, -146], [troughX(-132) - 4, -132]], 2);
  const creekD = (x, z) => { let d = 1e9; for (let k = 1; k < creek.length; k++) { const a = creek[k - 1], b = creek[k], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)); d = Math.min(d, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)); } return d; };
  const base = (x, z) => {
    const dv = x - troughX(z), edgeNS = Math.min(z - SITE.z0, SITE.z1 - z), edgeEW = Math.min(x - SITE.x0, SITE.x1 - x);
    // hills toward the north and south edges and (less, and not across the rail and road corridor) the east and west
    const rise = soft(1 - edgeNS / 70) * (1 - Math.exp(-((dv / 32) ** 2))) + 0.6 * soft(1 - edgeEW / 55) * (1 - Math.exp(-(((z - (RAIL_Z + STREET.z) / 2) / 40) ** 2)));
    return -0.4 + 0.006 * -z + 1.6 * (1 - Math.exp(-((dv / 45) ** 2))) + 0.012 * Math.min(80, Math.abs(dv)) - 1.3 * Math.exp(-((creekD(x, z) / 18) ** 2))
      + 0.9 * fbm(x / 70, z / 70, seed + 3) + 0.35 * fbm(x / 23, z / 23, seed + 7) + rise * (3 + 6 * fbm(x / 40, z / 40, seed + 13));
  };
  return { troughX, creek, base };
}
// The river: per 2 m row of the valley, the x where the land is lowest within 30 m of the valley's line (drainage),
// smoothed over 15 rows; then squared, run straight for 40 m either side of each crossing (rail, Main Street).
export function riverOf(land, crossZ) {
  const raw = [];
  for (let z = SITE.z0 - 6; z <= SITE.z1 + 6; z += 2) { const c = land.troughX(z); let bx = c, bh = Infinity; for (let x = c - 30; x <= c + 30; x += 0.5) { const h = land.base(x, z); if (h < bh) { bh = h; bx = x; } } raw.push([bx, z]); }
  const sm = raw.map((p, k) => { let s = 0, n = 0; for (let q = Math.max(0, k - 7); q <= Math.min(raw.length - 1, k + 7); q++) { s += raw[q][0]; n++; } return [s / n, p[1]]; });
  // square to the crossings: inside [lo, hi] the river runs on the vertical line through the crossings' mean x
  const lo = Math.min(...crossZ) - 40, hi = Math.max(...crossZ) + 40, xs = sm.filter(p => p[1] >= lo && p[1] <= hi).map(p => p[0]), xc = xs.reduce((a, b) => a + b, 0) / xs.length;
  const pts = sm.map(([x, z]) => { const w = 1 - soft(Math.max(lo - z, z - hi, 0) / 30); return [x + (xc - x) * w, z]; });
  return { pts, raw, xc, squared: [lo, hi] };
}

// ---- 2. rail -----------------------------------------------------------------------------------------------------
// Track by curvature: straights, clothoid easements (curvature changing linearly) and circular arcs, integrated in
// 0.5 m steps. Returns points with arc length and curvature, so the checks read the geometry the planner made.
function trackOf(start, heading, parts, step = 0.5) {
  let [x, z] = start, th = heading, s = 0; const out = [{ x, z, s, k: 0, th }];
  for (const p of parts) {
    const n = Math.max(1, Math.round(p.len / step)), ds = p.len / n;
    for (let q = 1; q <= n; q++) { const k0 = mix(p.k0, p.k1, (q - 1) / n), k1 = mix(p.k0, p.k1, q / n), km = (k0 + k1) / 2; th += km * ds; x += Math.cos(th - km * ds / 2) * ds; z += Math.sin(th - km * ds / 2) * ds; s += ds; out.push({ x, z, s, k: k1, th }); }
  }
  return out;
}
const ptsOf = tr => tr.map(p => [r3(p.x), r3(p.z)]);
function railOf() {
  // main line along RAIL_Z, heading +x: west of the station straight, the straight itself, then east over the river
  // and an easement curve of 300 m radius (turning north) that carries the line off the map
  const R = 300, Ls = RAIL.easement, west = trackOf([SITE.x0 - 48, RAIL_Z], 0, [{ len: STATION.x0 - (SITE.x0 - 48), k0: 0, k1: 0 }]); // 48 m past the edge: a whole train stays on track out of view (f4)
  const station = trackOf([STATION.x0, RAIL_Z], 0, [{ len: STATION.x1 - STATION.x0, k0: 0, k1: 0 }]);
  const curveAt = 125;
  const east = trackOf([STATION.x1, RAIL_Z], 0, [{ len: curveAt - STATION.x1, k0: 0, k1: 0 }, { len: Ls, k0: 0, k1: -1 / R }, { len: 30, k0: -1 / R, k1: -1 / R }, { len: Ls, k0: -1 / R, k1: 0 }, { len: 60, k0: 0, k1: 0 }]);
  // passing siding on the freight (north) side, 4.5 m from the main: switches beyond both ends of the 153 m straight,
  // each turnout an S of two 90 m arcs: f3 enforces 90 m for every curve, over the brief's 45 to 75 m siding radius
  // with a straight of a car length and more (RAIL.reverseTangent) between the two arcs, so no reverse curve is tight
  const d = RAIL.spacing, Rs = RAIL.sidingR, tg = RAIL.reverseTangent, sw = [STATION.x0 - 5, STATION.x1 + 5];
  let lo = 0, hi = 0.5; for (let q = 0; q < 60; q++) { const m = (lo + hi) / 2; if (2 * Rs * (1 - Math.cos(m)) + tg * Math.sin(m) < d) lo = m; else hi = m; }
  const th = (lo + hi) / 2, run = 2 * Rs * Math.sin(th) + tg * Math.cos(th);
  const arc = sg => ({ len: Rs * th, k0: sg / Rs, k1: sg / Rs }), tan = { len: tg, k0: 0, k1: 0 };
  const siding = trackOf([sw[0], RAIL_Z], 0, [arc(-1), tan, arc(1), { len: sw[1] - sw[0] - 2 * run, k0: 0, k1: 0 }, arc(1), tan, arc(-1)]);
  const platform = [-97, -52], depotX = -74.5;
  return {
    main: { west, station, east }, siding, switches: [{ x: sw[0], z: RAIL_Z, dir: -1, line: 'rail:siding' }, { x: sw[1], z: RAIL_Z, dir: 1, line: 'rail:siding' }],
    platform, depotX, curve: { R, easement: Ls, at: curveAt }, turnout: { R: Rs, run },
  };
}

// ---- 3. roads and reserved corridors --------------------------------------------------------------------------------
function roadsOf(rail, creek, setback = 0) {
  const z = STREET.z, hs = STREET.clear / 2, lines = [];
  const L = (id, kind, half, pts, extra = {}) => lines.push({ id, kind, half, pts: densify(pts, 1).map(p => [r3(p[0]), r3(p[1])]), ...extra });
  // Main Street: a 12 m street through town, a road beyond both ends, leaving both map edges (the east one over the river)
  L('road:main-west', 'road', 1.75, [[SITE.x0 - 12, z], [-150, z]]);
  L('street:main', 'street', hs, [[-150, z], [15, z]], { lanes: 2.48 });
  L('road:main-east', 'road', 1.75, [[15, z], [SITE.x1 + 12, z]]);
  // the depot street, from Main Street to the depot's front; the second street; cross streets at both ends
  L('street:depot', 'street', 3, [[rail.depotX, z - hs], [rail.depotX, RAIL_Z + DEPOT_FRONT + 0.5]], { lanes: 1.1 }); // to the depot's front
  L('street:second', 'street', 3, [[-145, 40], [-6, 40]], { lanes: 1.1 });
  L('street:west', 'street', 3, [[-145, z + hs], [-145, 40]], { lanes: 1.1 });
  L('street:east', 'street', 3, [[-6, z + hs], [-6, 40]], { lanes: 1.1 });
  // rear alleys behind the Main Street lots
  const an = z - hs - STREET.walk - STREET.lotDepth - 2.5 - setback; // behind the north lots (and the brick blocks' deeper setback), with a leg down to Main Street at each end
  L('track:alley-north', 'track', 1.5, [[-148.5, z - hs], [-148.5, an], [14.5, an], [14.5, z - hs]]);
  L('track:alley-south', 'track', 1.5, [[-96, z + hs + STREET.walk + STREET.lotDepth + 2.5 + setback], [-6, z + hs + STREET.walk + STREET.lotDepth + 2.5 + setback]]);
  // the north trail: from Main Street over the rail (a plank crossing) and through the creek (a ford) to the north edge
  const tx = 30, cz = creek.reduce((b, p) => (Math.abs(p[0] - tx) < Math.abs(b[0] - tx) ? p : b))[1];
  L('trail:north', 'trail', 1.15, [[tx, z - 1.75], [tx, RAIL_Z], [tx, cz + 10], [tx - 2, cz], [tx - 4, cz - 10], [tx - 8, SITE.z0 - 12]]);
  // a lane past the cabins on the residential edge, from the second street's west end round to its east end
  L('trail:cabins', 'trail', 1.15, [[-145, 40], [-149, 70], [-112, 77], [-60, 74], [-20, 81], [-7, 62], [-6, 40]]);
  // the freight yard road: from the north trail west behind the yard, so wagons reach the freight shed
  L('track:yard', 'track', 1.5, [[tx, YARD_Z], [-110, YARD_Z]]); // ends as the freight shed's team track
  // reserved utility corridors (for the telegraph in slice 2): along the rail north of the yard, and along Main Street
  // behind its south lots (the south alley's verge), carried on past the town along the road's south side
  const corridors = [
    { id: 'utility:rail', rect: [SITE.x0, -101, SITE.x1, -98] },
    { id: 'utility:road-west', rect: [SITE.x0, z + 3, -150, z + 5.5] },
    { id: 'utility:road-east', rect: [15, z + 3, SITE.x1, z + 5.5] },
  ];
  return { lines, corridors };
}

// ---- 4. lots and districts ------------------------------------------------------------------------------------
const FAMILIES = ['assay-office', 'bank', 'land-office', 'post-office', 'telegraph-office'];
const stageModel = (family, stage, alt) => {
  if (family === 'bank') return stage === 'camp' ? 'bank-camp' : stage === 'city' ? (alt ? 'bank-annex-row' : 'bank') : alt ? 'bank-railroad-town-annex-row' : 'bank-railroad-town';
  const base = stage === 'camp' ? `${family}-camp` : stage === 'city' ? `${family}-city` : family;
  return alt && stage !== 'camp' ? `${base}-annex-row` : base;
};
const BRICK_MID = 'brick-block-3-mid-nodeck', BRICK_END = 'brick-block-3-end-nodeck', BRICK = [BRICK_MID, BRICK_END], BRICK_MAX = 4;   // blocks in one row (deck-free: the walk is the pack's brick panels); the 2 m walk is the same ids + '-2m' (BRICK_DEPTHS)
export const BRICK_DEPTHS = [1.8, 2];   // the pack's two brick walk depths (2.0.7); 1.8 is the default
const lipOf = (caps, id = BRICK_END) => caps?.[id]?.boardwalk?.pavingLipZ ?? 7.5;   // a deck-free block's finished walk edge, from its center toward the street (7.5 m at both walk depths, pack 2.0.7)
// One era along Main Street (Joshua, 2026-12-15: a town grows up together, wood and brick must not alternate). At the city
// stage the middle of the street, within ERA_RADIUS of the depot street, is held for brick block rows and the wooden lots
// build outward of it; brick appears nowhere else. A held stretch is used only where a row's blank wall can meet a building
// (its blank-wall end is inside a stretch of frontage, so a wooden lot will stand there, or against the telegraph office).
export const ERA_RADIUS = 45;
// The built-up ground (ground.js): inside these rects, [x0, z0, x1, z1] in meters, the grass gives way to packed dirt, and at
// the city stage the streets are brick paved; grass stays at the edge of town and behind the lots. Main Street's band (north
// lots to south lots with the alleys), the depot street, the two cross streets, the second street's band.
export const CORE = [[-150, -46, 16, 6], [-84, -56, -65, -26], [-154, -14, -136, 46], [-15, -14, 3, 46], [-150, 28, 0, 52]];
const sizeOf = (caps, id) => caps?.[id]?.sizeMeters || [6, 9];
// The town's stage on a date (f9): the stage rule (region.js stageOf) over the efforts that existed then, each effort's
// merged PRs counted as accrued evenly from its start to the snapshot, a sub-effort closed if closed by then.
export function stageOnDate(efforts, date, asOf) {
  const t = Date.parse(date), now = Date.parse(asOf), live = efforts.filter(e => Date.parse(e.createdAt) <= t);
  const at = live.map(e => ({ ...e, mergedPrs: Math.floor((e.mergedPrs || 0) * clamp((t - Date.parse(e.createdAt)) / Math.max(1, now - Date.parse(e.createdAt)))), state: e.closedAt && Date.parse(e.closedAt) <= t ? 'closed' : e.state === 'closed' ? 'active' : e.state }));
  return stageOf({ mergedPrs: 0 }, at).stage;
}
function lotsOf(efforts, caps, seed, rail, asOf, recorded) {
  const z = STREET.z, hs = STREET.clear / 2, frontN = z - hs - STREET.walk, frontS = z + hs + STREET.walk;
  const buildings = [], empty = [];
  // f9: each building's stage is the town's stage on the day the building first appears (its effort's start)
  // recorded: stages the page saw when each building first appeared (f9: kept across reloads and reopenings).
  const stageAt = date => stageOnDate(efforts, date, asOf);
  // Main Street frontage, both sides, west to east, less the civic square, the depot street and alley openings
  const TELEGRAPH_X = -101, sides = { N: [[-146, rail.depotX - 4.5], [rail.depotX + 4.5, 12]], S: [[-98, 12]] };   // the south frontage starts at the telegraph office's east wall
  const cursor = { N: [...sides.N.map(r => r.slice())], S: [...sides.S.map(r => r.slice())] };
  // Fill from the depot street outward: each lot takes the free frontage nearest the town's center on its side.
  const center = rail.depotX;
  const take = (side, w, gap = 0) => {
    let best = null;
    for (const r of cursor[side]) for (const end of [0, 1]) {
      const x0 = end === 0 ? r[1] - w : r[0], x1 = x0 + w; if (r[1] - r[0] < w) continue;
      const d = Math.abs((x0 + x1) / 2 - center); if (!best || d < best.d) best = { r, end, x0, x1, d };
    }
    if (!best) return null;
    if (best.end === 0) best.r[1] = best.x0 - gap; else best.r[0] = best.x1 + gap;
    return [best.x0, best.x1];
  };
  // a side with no room left gives the lot to the other side, so no effort or business is dropped
  const place = (o, side) => placeOn(o, side) || placeOn(o, side === 'N' ? 'S' : 'N');
  const placeOn = (o, side) => {
    const [w, d] = sizeOf(caps, o.model), span = take(side, w, o.gap || 0); if (!span) return false;
    const x = (span[0] + span[1]) / 2, cz = side === 'N' ? frontN - d / 2 : frontS + d / 2;
    buildings.push({ ...o, x: r3(x), z: r3(cz), rot: side === 'N' ? 0 : Math.PI, size: [w, d], side, front: side === 'N' ? frontN : frontS, district: 'main' });
    return true;
  };
  // Effort lots, oldest first, alternating sides; families from each effort's hash, never the left neighbor's family
  // nor the same model variant side by side (alternate elevations take turns).
  const sorted = efforts.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const lastFam = { N: null, S: null }; let alt = 0;
  // The day the town first reached each stage (scanning day by day from the first effort to the snapshot).
  const reached = { camp: sorted[0].createdAt };
  for (let t = Date.parse(sorted[0].createdAt); t <= Date.parse(asOf); t += 864e5) { const st = stageAt(new Date(t).toISOString()); if (!reached[st]) reached[st] = new Date(t).toISOString(); }
  // the city-stage era rule: hold the middle of the street for brick rows (see ERA_RADIUS)
  const held = { N: [], S: [] }, bricks = !!reached.city && BRICK.every(m => caps?.[m]), [bw] = sizeOf(caps, BRICK_END);
  if (bricks) for (const side of ['N', 'S']) {
    const rest = [];
    for (const r of cursor[side]) {
      const a = Math.max(r[0], center - ERA_RADIUS), b = Math.min(r[1], center + ERA_RADIUS);
      const anchored = side === 'N' ? b < r[1] - 0.01 : a > r[0] + 0.01 || r[0] === sides.S[0][0];
      if (b - a >= bw - 1e-6 && anchored) { held[side].push([a, b]); if (a > r[0]) rest.push([r[0], a]); if (b < r[1]) rest.push([b, r[1]]); } else rest.push(r);
    }
    cursor[side] = rest;
  }
  sorted.forEach((e, n) => {
    const side = n % 2 ? 'S' : 'N';
    let k = hash32(`${e.id}:storefront`) % FAMILIES.length; while (FAMILIES[k] === lastFam[side]) k = (k + 1) % FAMILIES.length;
    const family = FAMILIES[k], stage = recorded?.[e.id] || stageAt(e.createdAt), model = stageModel(family, stage, (alt++ % 3) === 2);
    lastFam[side] = family;
    // a proposed effort has its lot surveyed and staked, no building yet
    if (e.state === 'proposed') { const [w, d] = sizeOf(caps, model), side2 = side, span = take(side, w); if (span) empty.push({ id: `lot:${e.id}`, effort: e.id, x: r3((span[0] + span[1]) / 2), z: r3(side === 'N' ? frontN - d / 2 : frontS + d / 2), size: [w, d], rot: side === 'N' ? 0 : Math.PI, side, model, stageAtBuild: null }); return; }
    place({ id: `effort:${e.id}`, effort: e.id, kind: 'effort', family, model, stageAtBuild: stage, firstSeen: e.createdAt, gap: 0 }, side);
  });
  // Ambient Main Street businesses (never effort markers, never cue colors). They appear at the approved thresholds;
  // their stage is the town's on the day they appear (the date the town reached that many efforts).
  for (const [type, stage, side] of [['general-store', 'camp', 'N'], ['saloon', 'camp', 'S'], ['hotel', 'railroad-town', 'S'], ['livery-stable', 'railroad-town', 'S'], ['theater', 'city', 'N'], ['boarding-house', 'city', 'N']]) {
    if (!reached[stage]) continue; // the town never got there
    const model = caps?.[`${type}-${stage}`] ? `${type}-${stage}` : `${type}-railroad-town`;
    place({ id: `ambient:${type}`, kind: 'ambient', model, stageAtBuild: stage, firstSeen: reached[stage], gap: 1.5 }, side);
  }
  // Brick block rows (pack 2.0.3, city era): the held middle of the street. The block's +X wall is blank (a party wall), so
  // it has to meet a building, never the street or an open gap: +X points east on the north side (rot 0) and west on the
  // south side (rot pi), so a row starts at the end of a held stretch that touches a building and grows away from it.
  // Blocks that have a block after them are mid (blank both sides); the last is the end block.
  if (bricks) {
    const [w] = sizeOf(caps, BRICK_END), lip = lipOf(caps), [tw] = sizeOf(caps, stageModel('telegraph-office', 'camp')), telegraph = { side: 'S', x: TELEGRAPH_X, size: [tw] };
    for (const side of ['N', 'S']) for (const r of held[side]) {
      const touch = side === 'N' ? r[1] : r[0], mainSide = [...buildings.filter(b => b.side === side && b.district === 'main'), ...(side === 'S' ? [telegraph] : [])];
      if (!mainSide.some(b => Math.abs((side === 'N' ? b.x - b.size[0] / 2 : b.x + b.size[0] / 2) - touch) < 1.6)) continue;
      const n = Math.min(BRICK_MAX, Math.floor((r[1] - r[0] + 1e-6) / w));
      for (let k = 0; k < n; k++) {
        const x0 = side === 'N' ? touch - (k + 1) * w : touch + k * w;
        buildings.push({ id: `ambient:brick-block:${side}${k}:${Math.round(x0)}`, kind: 'ambient', model: k < n - 1 ? BRICK_MID : BRICK_END, stageAtBuild: 'city', firstSeen: reached.city,
          x: r3(x0 + w / 2), z: r3(side === 'N' ? frontN - lip : frontS + lip), rot: side === 'N' ? 0 : Math.PI, size: [w, sizeOf(caps, BRICK_END)[1]], side, front: side === 'N' ? frontN : frontS, district: 'main' });   // set back so its brick walk ends on the street edge (pack paving.mjs)
      }
    }
  }
  // Civic square (south side, west end): open ground; town hall on its far side, courthouse on its west side,
  // the telegraph office on its Main Street corner.
  const square = [-128, frontS, -98, frontS + 25];
  const civic = [
    { id: 'civic:town-hall', model: 'town-hall', x: -113, rot: Math.PI, front: square[3] },
    { id: 'civic:telegraph-office', model: stageModel('telegraph-office', 'camp'), x: TELEGRAPH_X, rot: Math.PI, front: frontS, stage: 'camp', side: 'S' },
  ];
  // town hall and courthouse come in one version; the telegraph office opened with the town, so it is camp era
  for (const c of civic) { const [w, d] = sizeOf(caps, c.model); buildings.push({ ...c, kind: 'civic', z: r3(c.front + d / 2), size: [w, d], stageAtBuild: c.stage || null, firstSeen: sorted[0].createdAt, district: 'civic' }); }
  { const [w, d] = sizeOf(caps, 'courthouse'); buildings.push({ id: 'civic:courthouse', model: 'courthouse', kind: 'civic', x: r3(square[0] - d / 2), z: r3((square[1] + square[3]) / 2 + 3), rot: Math.PI / 2, size: [w, d], stageAtBuild: null, firstSeen: sorted[0].createdAt, district: 'civic' }); }
  // Residential edge along the second street, thinning away from the town's middle; cabins farther out.
  const rand = (() => { let s = hash32('frontier-houses', seed) || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x6d2b79f5 | 0) >>> 0) / 4294967296; })();
  // church and school first, on the second street's south frontage; houses then skip their footprints (2 m apart)
  for (const [id, x, zz, stage] of [['church', -128, 46, 'railroad-town'], ['school', -30, 46, 'city']]) { if (!reached[stage]) continue; const model = `${id}-${stage}`, [w, d] = sizeOf(caps, model); buildings.push({ id: `civic:${id}`, model, kind: 'civic', x, z: r3(zz + d / 2), rot: Math.PI, size: [w, d], stageAtBuild: stage, firstSeen: reached[stage], district: 'residential' }); }
  const taken = (x, z, w, d) => buildings.some(b => b.district === 'residential' && Math.abs(b.x - x) < (b.size[0] + w) / 2 + 2 && Math.abs(b.z - z) < (b.size[1] + d) / 2);
  for (const side of ['N', 'S']) for (let x = -138; x <= -16; x += 10.5) {
    const keep = 1 - Math.abs(x - center) / 90, model = keep > 0.45 ? 'frame-house-city' : keep > 0.2 ? 'frame-house-railroad-town' : 'cabin-railroad-town';
    if (rand() > keep + 0.25) continue;
    const [w, d] = sizeOf(caps, model), front = side === 'N' ? 40 - 3 - 3 : 40 + 3 + 3;
    const hx = r3(x + (rand() - 0.5) * 2), hz = r3(side === 'N' ? front - d / 2 : front + d / 2); if (taken(hx, hz, w, d)) continue;
    buildings.push({ id: `home:${side}:${Math.round(x)}`, model, kind: 'home', x: hx, z: hz, rot: side === 'N' ? 0 : Math.PI, size: [w, d], stageAtBuild: null, district: 'residential' });
  }
  for (const [x, zz] of [[-150, 78], [-112, 86], [-60, 82], [-20, 90]]) { if (rand() < 0.35) continue; const [w, d] = sizeOf(caps, 'cabin-camp'); buildings.push({ id: `home:cabin:${x}`, model: 'cabin-camp', kind: 'home', x, z: r3(zz + d / 2), rot: Math.PI, size: [w, d], stageAtBuild: 'camp', district: 'residential' }); }
  // Station: the depot on the platform's south side, facing Main Street down the depot street.
  { const [w, d] = sizeOf(caps, 'depot'); buildings.push({ id: 'station:depot', model: 'depot', kind: 'station', x: rail.depotX, z: r3(RAIL_Z + DEPOT_FRONT - d / 2), rot: 0, size: [w, d], stageAtBuild: 'railroad-town', district: 'station' }); }
  // Industrial yard on the freight side: freight shed at the siding, foundry, ore bins and woodpile; servicing (water
  // tank, coal stage, water column) at the east end of the station, where an engine stands.
  const sidingZ = RAIL_Z - RAIL.spacing;
  const yard = [
    { id: 'yard:freight-shed', model: 'freight-shed', x: -96, front: YARD_FRONT, district: 'freight' },
    { id: 'yard:foundry', model: 'foundry-railroad-town', x: -58, front: YARD_FRONT, district: 'industrial' },
    { id: 'yard:ore-bin-0', model: 'ore-bin', x: -48, front: YARD_FRONT, district: 'industrial' },
    { id: 'yard:ore-bin-1', model: 'ore-bin', x: -46.8, front: YARD_FRONT, district: 'industrial' },
    { id: 'yard:woodpile', model: 'woodpile', x: -70, front: YARD_FRONT, district: 'industrial' },
  ];
  // the yard faces the yard track (rot pi: fronts north), backs to the siding
  for (const y of yard) { const [w, d] = sizeOf(caps, y.model); buildings.push({ ...y, kind: 'yard', z: r3(y.front + d / 2), rot: Math.PI, size: [w, d], stageAtBuild: null }); }
  // engine servicing stands by the track it serves: coal stage and water tank by the siding, the water column by the main
  const service = [
    { id: 'service:coal-stage', model: 'coal-stage', x: -44, front: sidingZ - 3.2 },
    { id: 'service:station-tank', model: 'station-tank', x: -14, front: sidingZ - 5 },
  ];
  for (const y of service) { const [w, d] = sizeOf(caps, y.model); buildings.push({ ...y, kind: 'service', z: r3(y.front - d / 2), rot: 0, size: [w, d], stageAtBuild: null, district: 'servicing' }); }
  { const [w, d] = sizeOf(caps, 'water-column'); buildings.push({ id: 'service:water-column', model: 'water-column', kind: 'service', x: -40, z: r3(RAIL_Z + 2.4 + d / 2), rot: 0, size: [w, d], stageAtBuild: null, district: 'servicing' }); }
  const areas = [
    { id: 'area:passenger', rect: [rail.platform[0], RAIL_Z + 1.4, rail.platform[1], RAIL_Z + 12] },
    { id: 'area:freight', rect: [-112, YARD_Z - 1.5, -82, sidingZ - 2.3] }, // the shed and the team track's end, where wagons stand
    { id: 'area:servicing', rect: [-50, YARD_Z + 2.5, -8, RAIL_Z + 4] }, // to the yard track, where coal wagons unload
    { id: 'area:passing-siding', rect: [-156, sidingZ - 2.3, 7, RAIL_Z + 2.3] },
    { id: 'area:civic-square', rect: square },
    { id: 'area:industrial', rect: [-75, YARD_Z + 1.5, -40, YARD_FRONT + 7] },
  ];
  const stage = reached.city ? 'city' : reached['railroad-town'] ? 'railroad-town' : 'camp';
  return { buildings, empty, areas, square, reached, stage };
}
// Boardwalks along Main Street (pack 2.0.4, brick 2.0.7): the pack's own planner (boardwalk.js, planWalkRun) places each
// building so its walk's street edge sits on the street edge (12 m clear between the finished edges), pads a deck shallower
// than the minimum walking depth with an apron (an inherited 1.78 m porch stays as it is, 2.0.6), and returns the uncovered
// intervals between neighboring walks as fills, cut to length at draw time. A wooden building's porch deck is its walk. A
// deck-free brick block has none: its walk is ten of the pack's walk-brick-1-5 panels edge to edge, 1.8 m deep from the
// block's front wall to the street edge (paving.js brickFrontage; 2 m with the -2m block and panels), the block's center 7.5 m
// behind the street edge at either depth. The planner reads the block's `external` boardwalk as it is, so wood and brick join
// with the same fills. Each run of joined walks ends in a pack step turned to descend along the street away from the walk
// (one walk-brick-step across a brick end, paving.js brickEnd), unless a surveyed lot, the depot street or an alley opening
// lies beyond it. Frontage with no neighbor within MAX_GAP stays open. A fill beside a brick walk is brick (the pack's
// makeBrickFill). The metadata comes from the capability file (each asset's boardwalk field).
export const MODULE = 1.5;   // a wooden step is one module long and wide; a brick step is one module long and as wide as its walk is deep
export const MAX_GAP = 3, MIN_DEPTH = 1.8;   // lots farther apart than MAX_GAP stay unjoined; the walking depth is at least MIN_DEPTH (1.78 for an inherited porch)
const BRICK_RE = /^(brick-block|office-block|skyscraper|tower-clock)/;
export const isBrick = model => BRICK_RE.test(model || '');
export const STEPS = { wood: 'walk-steps' };
// A building has a walk when its boardwalk is a porch deck, or a deck-free block's brick walk (`external`, with its panel and run).
const hasWalk = (caps, model) => { const b = caps?.[model]?.boardwalk; return b?.type === 'porch' || (b?.type === 'external' && !!b.module && !!b.runX); };
const walkDepth = (caps, model) => { const b = caps[model].boardwalk; return b.type === 'porch' ? b.sections[0].depth : b.depth ?? b.pavingLipZ - b.pavingBackZ; };
function walksOf(buildings, opens, caps) {
  const z = STREET.z, hs = STREET.clear / 2, edge = { N: z - hs, S: z + hs }, runs = [], modules = [], fills = [], decks = [], joints = [], spots = [], panels = [];
    const touches = (rect, o) => o[0] < rect[2] - 0.01 && o[2] > rect[0] + 0.01 && o[1] < rect[3] - 0.01 && o[3] > rect[1] + 0.01;
  for (const side of ['N', 'S']) {
    const E = edge[side], sign = side === 'N' ? 1 : -1, row = buildings.filter(b => b.district === 'main' && b.side === side).sort((a, b) => a.x - b.x);
    // groups of lots no farther apart than MAX_GAP; a building with no porch metadata ends a group and has no walk
    const groups = []; let cur = null, prev = null;
    for (const b of row) {
      b.mx = b.x; b.mz = b.z;
      if (!hasWalk(caps, b.model)) { cur = prev = null; continue; }
      if (!prev || (b.x - b.size[0] / 2) - (prev.x + prev.size[0] / 2) > MAX_GAP + 1e-4) { cur = []; groups.push(cur); }
      cur.push(b); prev = b;
    }
    for (const group of groups) {
      const plan = planWalkRun({ assets: caps }, group.map(b => ({ id: b.id, model: b.model, x: b.x, size: b.size })), { side, streetZ: z, clear: STREET.clear, grade: 0, minDepth: MIN_DEPTH, maxGap: MAX_GAP });
      const byId = new Map(group.map(b => [b.id, b])), cover = [];
      for (const p of plan.placements) {
        const b = byId.get(p.id), gap = p.depth - walkDepth(caps, b.model), near = r3(E - sign * gap), far = r3(E - sign * p.depth), brick = isBrick(b.model);
        b.mx = b.x; b.mz = r3(p.z);
        decks.push({ id: b.id, side, x: [r3(p.left), r3(p.right)], z: [Math.min(near, far), Math.max(near, far)], door: [r3(p.threshold[0]), r3(p.threshold[2])], brick, depth: r3(p.depth), top: r3(p.deckTop) });
        if (brick) {   // the block and its ten panels from the pack's own helper; the planner's placement is the same z
          const f = brickFrontage(b.model, b.x, E, side, 0);
          if (Math.abs(f.building.z - p.z) > 1e-6) throw Error(`${b.id}: planner z ${p.z} differs from brickFrontage z ${f.building.z}`);
          if (Math.abs(f.depth - p.depth) > 1e-6) throw Error(`${b.id}: planner depth ${p.depth} differs from brickFrontage depth ${f.depth}`);
          for (const m of f.modules) panels.push({ model: m.model, x: r3(m.x), z: r3(m.z), rot: m.rot, side, id: b.id });
        }
        spots.push({ side, x: r3((p.left + p.right) / 2), z: r3(E - sign * 0.7) });
        cover.push({ b, left: p.left, right: p.right, depth: p.depth });
      }
      cover.sort((a, c) => a.left - c.left);
      for (const f of plan.fills) {
        const x0 = f.x - f.width / 2, x1 = f.x + f.width / 2, brick = cover.some(c => (c.right > x0 - 1e-3 && c.left < x1 + 1e-3) && isBrick(c.b.model));   // beside a brick walk: brick
        fills.push({ kind: f.kind, side, x: r3(f.x), z: r3(f.z), width: r3(f.width), depth: r3(f.depth), rot: f.rot, brick });
      }
      for (const j of plan.joints) joints.push({ side, from: r3(j.from), to: r3(j.to), depth: r3(j.depth) });
      const run = { side, x0: r3(cover[0].left), x1: r3(cover[cover.length - 1].right), edge: E, depth: r3(Math.max(...cover.map(c => c.depth))), ids: cover.map(c => c.b.id) };
      // steps at both ends, descending along the street away from the walk; a wooden end gets one centered on its deck's depth, a brick
      // end the pack's one step across its whole walk (brickEnd, 1.8 or 2 m wide)
      for (const [x, yaw, at, end] of [[run.x0 - MODULE / 2, -Math.PI / 2, cover[0], 'left'], [run.x1 + MODULE / 2, Math.PI / 2, cover[cover.length - 1], 'right']]) {
        const brick = isBrick(at.b.model), depth = brick ? at.depth : MODULE;
        const step = brick ? brickEnd(end === 'left' ? at.left : at.right, E, side, end, at.depth, 0) : { model: STEPS.wood, x, z: E - sign * at.depth / 2, rot: yaw };
        const rect = [x - MODULE / 2, step.z - depth / 2, x + MODULE / 2, step.z + depth / 2];
        if (!opens.some(o => touches(rect, o))) modules.push({ model: step.model, x: r3(step.x), z: r3(step.z), rot: step.rot, side, end: true, depth: r3(depth) });
        else (run.openEnds ||= []).push(r3(x));
      }
      runs.push(run);
    }
  }
  return { runs, modules, fills, decks, joints, spots, panels, edge };
}

// ---- the plan -------------------------------------------------------------------------------------------------
// snap: the sample snapshot; caps: the package's asset-capabilities.json `assets` (sizes); region: whose efforts.
// recorded: { effortId: stage } from the page's ledger; an effort found there keeps that stage (f9).
// brickDepth: the brick walk's depth, 1.8 m (default) or 2 m (the pack's -2m block, panel and step; same lot, same 7.5 m setback).
export function planFrontier({ seed = 20261214, snap, caps = null, region = 'ada', recorded = null, brickDepth = 1.8 }) {
  if (!BRICK_DEPTHS.includes(brickDepth)) throw Error(`brickDepth must be ${BRICK_DEPTHS.join(' or ')}, got ${brickDepth}`);
  const efforts = snap.efforts.filter(e => e.region === region);
  const asOf = new Date(Math.max(...efforts.flatMap(e => [e.createdAt, e.closedAt].filter(Boolean).map(Date.parse))) + 30 * 864e5).toISOString();
  const land = landOf(seed);
  const river = riverOf(land, [RAIL_Z, STREET.z]);
  // a cove on the outer bank of the south bend, and an island where the river runs wide below it
  const halves = river.pts.map(([, z]) => 7.5 + 6.5 * Math.exp(-(((z - 150) / 16) ** 2)));
  const coveZ = 92, cove = river.pts.map(([, z]) => 6 * Math.exp(-(((z - coveZ) / 9) ** 2))), side = Math.sign(land.troughX(coveZ) - RIVER_X) || -1; // the outer bank faces the bend's apex
  const riverPts = river.pts.map(([x, z], k) => [r3(x + side * cove[k] / 2), r3(z)]), riverHalves = halves.map((h, k) => r3(h + cove[k] / 2));
  const islandAt = riverPts.reduce((b, p) => (Math.abs(p[1] - 150) < Math.abs(b[1] - 150) ? p : b));
  const islands = [{ id: 'island', at: [islandAt[0], 150], r: [3.6, 12] }];
  const rail = railOf();
  const lots = lotsOf(efforts, caps, seed, rail, asOf, recorded);
  // a deck-free brick block's center stands lipOf() behind the street edge (7.5 m at either walk depth, pack 2.0.7), so its back wall is
  // that much past the lot's own 15 m depth less half of it: the rear alleys move back by the difference, only where blocks stand (0 m at 7.5 m)
  const roads = roadsOf(rail, land.creek, lots.buildings.some(b => BRICK.includes(b.model)) ? lipOf(caps) - lots.buildings.find(b => BRICK.includes(b.model)).size[1] / 2 : 0);
  const opens = [...lots.empty.map(e => [e.x - e.size[0] / 2, e.z - e.size[1] / 2, e.x + e.size[0] / 2, e.z + e.size[1] / 2]), [rail.depotX - 3, RAIL_Z, rail.depotX + 3, STREET.z - STREET.clear / 2],   // the depot street, from the rail to Main Street's north edge
    ...roads.lines.filter(l => l.id.startsWith('track:alley')).flatMap(l => l.pts.filter(p => Math.abs(Math.abs(p[1] - STREET.z) - STREET.clear / 2) < 1e-6).map(p => [p[0] - l.half, p[1] - 3, p[0] + l.half, p[1]]))];   // the rear alley's mouths on Main Street's edge
  if (brickDepth === 2) for (const b of lots.buildings) if (BRICK.includes(b.model)) b.model += '-2m';   // same footprint and setback (lipOf), a 2 m walk
  const walks = walksOf(lots.buildings, opens, caps);
  const lines = [
    { id: 'river:main', kind: 'river', half: 7.5, halves: riverHalves, pts: riverPts },
    { id: 'river:creek', kind: 'river', half: 3.4, halves: land.creek.map((_, k, a) => r3(2.4 + 1.4 * k / (a.length - 1))), pts: land.creek.map(p => [r3(p[0]), r3(p[1])]) },
    { id: 'station:frontier', kind: 'rail', half: 1.5, station: 'frontier', pts: ptsOf(rail.main.station) },
    { id: 'rail:west', kind: 'rail', half: 1.5, pts: ptsOf(rail.main.west), ends: [null, 'frontier'], maxGrade: RAIL.held },
    { id: 'rail:east', kind: 'rail', half: 1.5, pts: ptsOf(rail.main.east), ends: ['frontier', null], maxGrade: RAIL.held },
    { id: 'rail:siding', kind: 'rail', half: 1.5, pts: ptsOf(rail.siding), ends: ['frontier', 'frontier'], maxGrade: RAIL.held },
    ...roads.lines,
  ];
  const station = { town: 'frontier', z: RAIL_Z, span: [STATION.x0, STATION.x1], platform: rail.platform, depotX: rail.depotX, buffers: [], switches: rail.switches, lines: ['rail:west', 'rail:east', 'rail:siding'] };
  // occupancy: every footprint rounded outward to the 2 m grid (f2), for the terrain's lot field and the checks
  const out2 = v => [Math.floor(v[0] / TILE_M) * TILE_M, Math.floor(v[1] / TILE_M) * TILE_M, Math.ceil(v[2] / TILE_M) * TILE_M, Math.ceil(v[3] / TILE_M) * TILE_M];
  const rectOf = b => { const q = Math.abs(Math.sin(b.rot)) > 0.5, w = q ? b.size[1] : b.size[0], d = q ? b.size[0] : b.size[1]; return [r3(b.x - w / 2), r3(b.z - d / 2), r3(b.x + w / 2), r3(b.z + d / 2)]; };
  for (const b of [...lots.buildings, ...lots.empty]) { b.rect = rectOf(b); b.cells = out2(b.rect); }
  // the town's graded pads (tiles): the town and station ground, and the yard; each level at the mean land under it
  const padsM = [[-152, RAIL_Z - 38, 18, 62]], padRects = padsM.map(r => r.map(v => v / TILE_M));
  const padLevels = padsM.map(([a, b, c, d]) => { let s = 0, n = 0; for (let x = a; x <= c; x += 4) for (let z = b; z <= d; z += 4) { s += land.base(x, z); n++; } return r3(s / n); });
  return {
    version: FRONTIER_VERSION, seed, region, asOf, site: SITE, stage: lots.stage, core: CORE, numbers: { rail: RAIL, street: STREET },
    land: { troughX: [SITE.z0, -105, -20, 5, 92, SITE.z1].map(z => [r3(land.troughX(z)), z]), riverRaw: river.raw.map(p => [r3(p[0]), p[1]]), squared: river.squared, creek: land.creek },
    lines, islands, station, rail: { switches: rail.switches, platform: rail.platform, depotX: rail.depotX, curve: rail.curve, turnout: rail.turnout, tracks: { 'rail:west': rail.main.west, 'station:frontier': rail.main.station, 'rail:east': rail.main.east, 'rail:siding': rail.siding } },
    corridors: roads.corridors, areas: lots.areas, buildings: lots.buildings, empty: lots.empty, walks, pads: padsM, padRects, padLevels,
    baseLand: land.base,
  };
}

// The planned layout the shared terrain generator and network drawing take (terrain-gen regionNetwork, regionLots;
// buildings.js buildRegionPieces): no towns, the plan's network, lots, pads, land and islands.
export function frontierLayout(plan) {
  const lotRects = [...plan.buildings, ...plan.empty].map(b => ({ town: 'frontier', id: b.id, rect: b.rect }))
    .concat(plan.walks.runs.map((r, k) => ({ town: 'frontier', id: `walk:${k}`, rect: r.side === 'N' ? [r.x0 - MODULE, r.edge - r.depth, r.x1 + MODULE, r.edge] : [r.x0 - MODULE, r.edge, r.x1 + MODULE, r.edge + r.depth] })));
  const keep = [...plan.buildings.map(b => b.rect), ...plan.areas.map(a => a.rect), ...plan.pads];
  return {
    region: 'frontier', seed: plan.seed, platVersion: plan.version,
    bounds: { u: [SITE.x0 / TILE_M, SITE.x1 / TILE_M], v: [SITE.z0 / TILE_M, SITE.z1 / TILE_M] },
    all: [], towns: [], seat: null, network: { rivers: [], trails: [], roads: [], rails: [] },
    net: { lines: plan.lines, crossings: findCrossings(plan.lines), stations: [plan.station] },
    lotRects, padRects: plan.padRects, padLevels: plan.padLevels, islands: plan.islands, baseLand: plan.baseLand,
    grayboxes: plan.buildings.filter(b => b.kind === 'graybox'), // plain stand-in boxes (layout D3), drawn by buildRegionPieces
    keepOff: (x, z, pad = 0) => keep.some(([a, b, c, d]) => x > a - pad && x < c + pad && z > b - pad && z < d + pad),
  };
}
export const waterLevel = WATER_LEVEL;
