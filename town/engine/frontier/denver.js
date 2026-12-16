// The Denver street pattern (one-town plan, section 3): two grids 45 degrees apart that meet along a seam, the civic
// square on the seam. Pure geometry, no I/O, no clock, no randomness: the drawing tool (themes/town/tools/town-denver.mjs)
// feeds it the site's tracks, reserved ground and water; the planner will do the same from the plan's own lines.
//
// Downtown ("G1") is D3's own lattice: square to the station and the river, Main Street at z `main`, 46 x 36 m blocks on a
// 56 x 46 m pitch. The outer grid ("G2") fills the north-west corner of the site, turned 45 degrees, and meets downtown
// along the seam boulevard (an east-west street on a downtown cross street) and the downtown side street beside the
// station. Where a turned block meets the seam it is cut into a wedge; wedges are parks for now.
//
// A block ("slot") is an oriented rectangle: origin `o`, unit vector `u` along its long side, size [L, D]; its local
// frame is u and v = (-u.z, u.x). With u = (1, 0) that is x and z, so an axis-aligned block is the angle-0 case.
// Lots: two rows of six along u, a 4 m rear lane between them (the same cut as claims.js lotRect).

export const RULE = { block: [46, 36], street: 10, mainHalf: 6, streetHalf: 5, laneHalf: 2, boulevardHalf: 7, lineClear: 12, waterClear: 8, edgeClear: 6,
  streetTrackClear: 4, streetWaterClear: 3, turnaroundR: 9, parkTrackClear: 6, parkWaterClear: 3, minWedgeM2: 250, roadBridge: { maxDeg: 10, maxGapM: 40 }, lanes: 4 };

const D2R = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], len = a => Math.hypot(a[0], a[1]), dot = (a, b) => a[0] * b[0] + a[1] * b[1], cross = (a, b) => a[0] * b[1] - a[1] * b[0];

// ---- oriented blocks and lots
export const vOf = u => [-u[1], u[0]];
export function slotPoly(s) { const v = vOf(s.u), c = (a, b) => [s.o[0] + s.u[0] * a + v[0] * b, s.o[1] + s.u[1] * a + v[1] * b]; return [c(0, 0), c(s.size[0], 0), c(s.size[0], s.size[1]), c(0, s.size[1])]; }
// lot i of a slot: local u range [col, col+1] of six, v range of its row (row 1 beyond the rear lane); poly and front point (the middle of its street edge)
export function lotOf(s, i) {
  const perRow = 6, row = i >= perRow ? 1 : 0, col = i - row * perRow, [L, D] = s.size, rowD = (D - RULE.lanes) / 2, v = vOf(s.u);
  const a0 = L * col / perRow, a1 = L * (col + 1) / perRow, b0 = row * (rowD + RULE.lanes), b1 = b0 + rowD, c = (a, b) => [s.o[0] + s.u[0] * a + v[0] * b, s.o[1] + s.u[1] * a + v[1] * b];
  const poly = [c(a0, b0), c(a1, b0), c(a1, b1), c(a0, b1)], front = c((a0 + a1) / 2, row ? D : 0), center = c((a0 + a1) / 2, (b0 + b1) / 2);
  return { i, poly, front, center, rot: Math.atan2(s.u[1], s.u[0]) };
}
export const lotsOf = s => Array.from({ length: 12 }, (_, i) => lotOf(s, i));

// ---- small geometry
const area = p => Math.abs(p.reduce((t, q, k) => t + cross(q, p[(k + 1) % p.length]), 0)) / 2;
const centroid = p => [p.reduce((t, q) => t + q[0], 0) / p.length, p.reduce((t, q) => t + q[1], 0) / p.length];
export function inPoly(p, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
export function distSeg(p, a, b) { const d = sub(b, a), L2 = dot(d, d) || 1, t = Math.max(0, Math.min(1, dot(sub(p, a), d) / L2)); return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]); }
const edges = poly => poly.map((p, k) => [p, poly[(k + 1) % poly.length]]);
export const distPointPoly = (p, poly) => (inPoly(p, poly) ? 0 : Math.min(...edges(poly).map(([a, b]) => distSeg(p, a, b))));
function segsCross(a, b, c, d) { const r = sub(b, a), s = sub(d, c), den = cross(r, s); if (Math.abs(den) < 1e-12) return false; const t = cross(sub(c, a), s) / den, u = cross(sub(c, a), r) / den; return t >= 0 && t <= 1 && u >= 0 && u <= 1; }
// distance between a segment and a polygon (0 when they touch or the segment is inside)
export function distSegPoly(a, b, poly) {
  if (inPoly(a, poly) || inPoly(b, poly) || edges(poly).some(([c, d]) => segsCross(a, b, c, d))) return 0;
  return Math.min(...edges(poly).map(([c, d]) => Math.min(distSeg(a, c, d), distSeg(b, c, d))), ...poly.map(p => distSeg(p, a, b)));
}
// distance between two convex polygons (0 when they overlap)
export function distPolyPoly(p, q) {
  if (p.some(x => inPoly(x, q)) || q.some(x => inPoly(x, p))) return 0;
  return Math.min(...edges(p).map(([a, b]) => distSegPoly(a, b, q)));
}
export const rectPoly = r => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
// the polygon clipped to the convex polygon `clip` (Sutherland-Hodgman, clip counter-clockwise in x right, z down)
export function clipPoly(poly, clip) {
  const sign = area2(clip) >= 0 ? 1 : -1; let out = poly;
  for (const [a, b] of edges(clip)) {
    if (!out.length) break;
    const inside = p => sign * cross(sub(b, a), sub(p, a)) >= -1e-9, next = [];
    out.forEach((p, k) => {
      const q = out[(k + 1) % out.length], pi = inside(p), qi = inside(q);
      if (pi) next.push(p);
      if (pi !== qi) { const r = sub(q, p), s = sub(b, a), t = cross(sub(a, p), s) / cross(r, s); next.push([p[0] + r[0] * t, p[1] + r[1] * t]); }
    });
    out = next;
  }
  return out;
}
const area2 = p => p.reduce((t, q, k) => t + cross(q, p[(k + 1) % p.length]), 0);

// ---- the street graph's junction angles: the smallest angle between two streets leaving a node of three or more, and every
// node where a street meets another at less than `acute` degrees (the seam's 45 degree corners are new to the town)
export function junctionAngles(g, { acute = 60, kinds = ['street'] } = {}) {
  const out = []; const dirs = g.nodes.map(() => []);
  for (const e of g.edges) if (kinds.includes(e.kind) && e.way !== 'spur') { const A = g.nodes[e.a], B = g.nodes[e.b], d = [B.x - A.x, B.z - A.z], L = len(d); if (L < 1e-6) continue; dirs[e.a].push({ way: e.way, ang: Math.atan2(d[1], d[0]) }); dirs[e.b].push({ way: e.way, ang: Math.atan2(-d[1], -d[0]) }); }
  dirs.forEach((ds, n) => {
    if (ds.length < 3) return;                                              // a bend or a dead end is not a junction
    const as = ds.map(d => d.ang).sort((p, q) => p - q), gaps = as.map((a, k) => ((as[(k + 1) % as.length] - a) + 2 * Math.PI) % (2 * Math.PI));
    const min = Math.min(...gaps) / D2R;
    out.push({ at: [+g.nodes[n].x.toFixed(1), +g.nodes[n].z.toFixed(1)], streets: ds.length, minDeg: +min.toFixed(1), ways: [...new Set(ds.map(d => d.way))] });
  });
  return { junctions: out.length, acute: out.filter(j => j.minDeg < acute), minDeg: out.length ? Math.min(...out.map(j => j.minDeg)) : null, all: out };
}

// ---- the layout
// ctx: { site, main, col, anchor?, trackSegs [[a, b]], reserve [rect], civic?, wet(x, z), wetCells [[x, z]] (1 m), clip... }
// opts: { denver: bool, seamZ, angle (deg), origin: [x, z], swap: bool (the turned blocks' long side across u), square: rect }
export function probes(ctx) {
  const { site, trackSegs, wetCells } = ctx, R = RULE;
  const reserveRects = () => [...ctx.reserve, ...(ctx.civic ? [ctx.civic] : [])];
  const trackD = (x, z) => { let m = Infinity; for (const [a, b] of trackSegs) { if (Math.min(a[0], b[0]) - x > 20 || x - Math.max(a[0], b[0]) > 20 || Math.min(a[1], b[1]) - z > 20 || z - Math.max(a[1], b[1]) > 20) continue; m = Math.min(m, distSeg([x, z], a, b)); } return m; };
  // distance from the polygon to the nearest wet cell (up to `cap`), to the nearest track, and whether it touches reserved ground
  const toWater = (poly, cap) => { const xs = poly.map(p => p[0]), zs = poly.map(p => p[1]), x0 = Math.min(...xs) - cap, x1 = Math.max(...xs) + cap, z0 = Math.min(...zs) - cap, z1 = Math.max(...zs) + cap; let m = Infinity; for (const c of wetCells) if (c[0] >= x0 && c[0] <= x1 && c[1] >= z0 && c[1] <= z1) { const d = distPointPoly(c, poly); if (d < m) m = d; if (m === 0) break; } return m; };
  const toTrack = poly => { const xs = poly.map(p => p[0]), zs = poly.map(p => p[1]); let m = Infinity; for (const [a, b] of trackSegs) { if (Math.min(a[0], b[0]) > Math.max(...xs) + 40 || Math.max(a[0], b[0]) < Math.min(...xs) - 40 || Math.min(a[1], b[1]) > Math.max(...zs) + 40 || Math.max(a[1], b[1]) < Math.min(...zs) - 40) continue; m = Math.min(m, distSegPoly(a, b, poly)); } return m; };
  const touchesReserve = poly => reserveRects().some(r => distPolyPoly(poly, rectPoly(r)) < 1e-9);
  const onMap = (poly, m) => poly.every(p => p[0] >= site.x0 + m && p[0] <= site.x1 - m && p[1] >= site.z0 + m && p[1] <= site.z1 - m);
  const waterAt = (x, z, h) => ctx.waterNear(x, z, h + R.streetWaterClear);
  const pointWhy = (x, z, h, outer) => !(x >= site.x0 + R.edgeClear && x <= site.x1 - R.edgeClear && z >= site.z0 + R.edgeClear && z <= site.z1 - R.edgeClear) ? 'edge'
    : trackD(x, z) < h + R.streetTrackClear ? 'track' : reserveRects().some(r => x > r[0] - h && x < r[2] + h && z > r[1] - h && z < r[3] + h) ? 'reserved' : waterAt(x, z, h) ? 'water' : outer && outer(x, z) ? 'outer' : null;
  return { trackD, toWater, toTrack, touchesReserve, onMap, pointWhy };
}

// the part of the infinite line through p with direction d that lies inside rect [x0, z0, x1, z1], as [a, b] or null (Liang-Barsky)
function lineInRect(p, d, r) {
  let t0 = -Infinity, t1 = Infinity;
  for (const [pk, dk, lo, hi] of [[p[0], d[0], r[0], r[2]], [p[1], d[1], r[1], r[3]]]) {
    if (Math.abs(dk) < 1e-12) { if (pk < lo || pk > hi) return null; continue; }
    const a = (lo - pk) / dk, b = (hi - pk) / dk; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 < t1 ? [[p[0] + d[0] * t0, p[1] + d[1] * t0], [p[0] + d[0] * t1, p[1] + d[1] * t1]] : null;
}

// growth neighbors: same bank, centers within one pitch and a half (recomputed when a block is dropped after the build)
export function adjacency(slots) {
  const reach = 1.15 * Math.max(RULE.block[0], RULE.block[1] + 10, RULE.block[0] + RULE.street) + 1e-6;
  for (const s of slots) s.adj = slots.filter(t => t !== s && t.bank === s.bank && Math.hypot(t.center[0] - s.center[0], t.center[1] - s.center[1]) < reach).map(t => t.key);
  return slots;
}

export function buildDenver(ctx, opts = {}) {
  const R = RULE, { site, main, col } = ctx, P = probes(ctx), [bw, bd] = R.block, pitchA = bw + R.street, pitch = bd + R.street, anchor = col - bw / 2;
  const denver = opts.denver !== false, seamZ = opts.seamZ ?? 28, bz = seamZ - (R.boulevardHalf - R.streetHalf), bx = anchor - R.street / 2, theta = (opts.angle ?? 45) * D2R, square = opts.square ?? null;
  const sqc = square ? [(square[0] + square[2]) / 2, (square[1] + square[3]) / 2] : ctx.center;
  const ways = [], bridges = [], rejected = [], slots = [], wedges = [];
  const ctx2 = square ? { ...ctx, civic: square } : ctx, Q = probes(ctx2);

  // a road bridge (Addendum 12 answer 4): an east-west street cut by water only, for no more than maxGapM, where the river runs
  // within maxDeg of square to it, crosses on a bridge whose span is the cut
  const roadBridge = (street, a, b, h) => {
    const wetPts = []; for (let x = a[0]; x <= b[0]; x += 0.25) if (ctx.wet(x, a[1])) wetPts.push(x);
    if (!wetPts.length) return null;
    const mid = off => { const xs = []; for (let x = a[0]; x <= b[0]; x += 0.25) if (ctx.wet(x, a[1] + off)) xs.push(x); return xs.length ? xs.reduce((t, v) => t + v, 0) / xs.length : null; };
    const m1 = mid(-h), m2 = mid(h), off = m1 === null || m2 === null ? 90 : Math.abs(Math.atan2(m2 - m1, 2 * h) * 180 / Math.PI);
    const r = { street, at: [+((wetPts[0] + wetPts.at(-1)) / 2).toFixed(1), +a[1].toFixed(1)], spanM: +(b[0] - a[0]).toFixed(1), wetM: +(wetPts.at(-1) - wetPts[0] + 0.25).toFixed(1), offSquareDeg: +off.toFixed(1) };
    r.ok = r.spanM <= R.roadBridge.maxGapM && r.offSquareDeg <= R.roadBridge.maxDeg; bridges.push(r); return r;
  };
  // the pieces of segment a-b a street of half width h can use (10 m or longer), joining pieces cut by water alone with a road bridge when the rule allows
  const clip = (a, b, h, keep, street) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / 0.5), pieces = []; let cur = null, gap = [];
    for (let q = 0; q <= n; q++) {
      const p = [a[0] + (b[0] - a[0]) * q / n, a[1] + (b[1] - a[1]) * q / n], w = Q.pointWhy(p[0], p[1], h);
      if (w) { if (cur) { pieces.push(cur); cur = null; } gap.push(w); continue; }
      if (!cur) {
        const last = pieces.at(-1);
        if (street && last && gap.length && gap.every(g => g === 'water') && Math.abs(a[1] - b[1]) < 1e-9) { const rb = roadBridge(street, last.b, p, h); if (rb?.ok) { pieces.pop(); cur = { a: last.a, b: p, bridges: [...last.bridges, rb] }; } }
        if (!cur) cur = { a: p, b: p, bridges: [] };
      } else cur.b = p;
      gap = [];
    }
    if (cur) pieces.push(cur);
    return pieces.filter(pc => Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]) >= 10 && (!keep || keep([pc.a, pc.b]))).map(pc => Object.assign([pc.a, pc.b], { bridges: pc.bridges }));
  };
  const addPieces = (id, kind, half, pieces, extra = {}) => pieces.forEach((pc, i) => ways.push({ id: `${id}${i ? `.${i}` : ''}`, kind, half, pts: pc, ...extra }));

  // ---- downtown (G1): Main Street, its cross streets and side streets, as D3 laid them
  const mainPieces = clip([site.x0, main], [site.x1, main], R.mainHalf, pc => pc[0][0] <= col && pc[1][0] >= col, 'Main Street');
  if (mainPieces.length) {
    const [a, b] = mainPieces[0], f = ctx.forecourt;
    ways.push({ id: 'Main Street', kind: 'street', half: R.mainHalf, pts: [a, [f[0], main]], grid: 'G1' }, { id: 'Main Street (forecourt)', kind: 'street', half: R.mainHalf, forecourt: true, pts: [[f[0], main], [f[2], main]], grid: 'G1' }, { id: 'Main Street', kind: 'street', half: R.mainHalf, pts: [[f[2], main], b], grid: 'G1' });
  }
  const crossZ = j => main - R.mainHalf - 1 - bd - R.street / 2 - j * pitch, sideX = k => anchor + k * pitchA - R.street / 2;
  for (let j = 0; j < 8; j++) {
    const z = crossZ(j), north = denver && z < seamZ + 0.25;                 // on or north of the seam, the west of the side street is the boulevard's or the outer grid's
    addPieces(`N cross street ${j + 1}`, 'street', R.streetHalf, clip([north ? bx : site.x0, z], [site.x1, z], R.streetHalf, null, `N cross street ${j + 1}`), { grid: 'G1' });
  }
  // the far bank: a service lane along the east bank and one column of blocks, held until the near bank is full (D3's rule)
  const eastBank = ctx.eastBank, farX = Math.ceil(eastBank + R.streetWaterClear + R.laneHalf), farBlockX = Math.max(farX + R.laneHalf, Math.ceil(eastBank + R.waterClear));
  addPieces('far bank lane', 'lane', R.laneHalf, clip([farX, site.z0], [farX, site.z1], R.laneHalf), { grid: 'G1' });
  for (let k = -4; k <= 5; k++) {
    const x = sideX(k); if (x > eastBank) continue;
    const west = denver && x < bx - 0.25;                                      // a west column's street stops at the seam boulevard
    addPieces(`side street ${k}`, 'street', R.streetHalf, clip([x, west ? seamZ : site.z0], [x, site.z1], R.streetHalf), { grid: 'G1' });
  }
  // the boulevard is 14 m: its south edge lines up with the downtown cross street's, so it takes nothing from the row of blocks below it
  if (denver) addPieces('Broadway (the seam)', 'street', R.boulevardHalf, clip([site.x0, bz], [bx, bz], R.boulevardHalf, null, 'Broadway'), { grid: 'seam', seam: true });

  // ---- downtown blocks: the lattice slots that keep the same clearances as D3 (12 m from track, 8 m from water, 6 m from the edge)
  const centerBank = ctx.riverX(ctx.center[1]);
  const candG1 = [];
  for (let kb = 0; kb < 8; kb++) for (let ka = -4; ka <= 4; ka++) {
    const b0 = main - R.mainHalf - 1 - bd - kb * pitch, a0 = anchor + ka * pitchA, s = { key: `N${kb + 1}:${ka}`, grid: 'G1', kind: 'block', o: [a0, b0], u: [1, 0], size: [bw, bd] };
    candG1.push(s);
  }
  for (let kb = 0; kb < 8; kb++) candG1.push({ key: `FN${kb + 1}`, grid: 'G1', kind: 'block', far: true, o: [farBlockX, main - R.mainHalf - 1 - bd - kb * pitch], u: [1, 0], size: [bw, bd] });
  const judge = (s, { clearTrack = R.lineClear, clearWater = R.waterClear, park = false } = {}) => {
    const poly = s.poly ?? slotPoly(s), c = centroid(poly), rx = ctx.riverX(c[1]);
    s.poly = poly; s.center = c; s.distM = +Math.hypot(c[0] - sqc[0], c[1] - sqc[1]).toFixed(1);
    s.bank = s.far || (rx !== null && centerBank !== null && Math.sign(c[0] - rx) !== Math.sign(sqc[0] - centerBank)) ? 'far' : 'near';
    if (!Q.onMap(poly, R.edgeClear)) return 'map edge';
    if (s.grid === 'G1' && denver && s.o[0] < bx - 0.25 && s.o[1] < seamZ - 0.25) return 'outer grid';
    if (Q.touchesReserve(poly)) return 'reserved';
    if (Q.toTrack(poly) < clearTrack) return 'track';
    // an axis-aligned block is measured on the wet raster exactly as D3 did (cells as squares); a turned one on the cells' centers less half a cell
    const axis = s.u && s.u[0] === 1 && s.u[1] === 0 && !park, wd = axis ? ctx.rectToWater([s.o[0], s.o[1], s.o[0] + s.size[0], s.o[1] + s.size[1]], clearWater + 1) : Q.toWater(poly, clearWater + 1) - 0.5;
    if (wd < clearWater) return 'water';
    return null;
  };
  for (const s of candG1) { s.why = judge(s); (s.why ? rejected : slots).push(s); }

  // ---- the outer grid (G2): blocks inside the north-west corner, the pieces the seam cuts off as wedges
  if (denver) {
    const u = [Math.cos(theta), Math.sin(theta)], v = vOf(u), org = opts.origin ?? [0, 0], pu = bw + R.street, pv = bd + R.street;
    const zone = [site.x0 + R.edgeClear, site.z0 + R.edgeClear, bx - R.streetHalf, bz - R.boulevardHalf], zonePoly = rectPoly(zone);
    const at = (i, j) => [org[0] + u[0] * i * pu + v[0] * j * pv, org[1] + u[1] * i * pu + v[1] * j * pv];
    const span = 14, g2 = [];
    for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++) {
      const s = { key: `T${i}:${j}`, grid: 'G2', kind: 'block', ij: [i, j], o: at(i, j), u, size: [bw, bd] }, poly = slotPoly(s);
      if (!poly.some(p => p[0] > zone[0] - 60 && p[0] < zone[2] + 60 && p[1] > zone[1] - 60 && p[1] < zone[3] + 60)) continue;
      const inside = poly.every(p => p[0] >= zone[0] - 1e-9 && p[0] <= zone[2] + 1e-9 && p[1] >= zone[1] - 1e-9 && p[1] <= zone[3] + 1e-9);
      if (inside) { s.why = judge(s); (s.why ? rejected : slots).push(s); g2.push(s); continue; }
      const piece = clipPoly(poly, zonePoly), a = piece.length >= 3 ? area(piece) : 0;
      if (a < R.minWedgeM2) continue;
      const w = { key: `W${i}:${j}`, grid: 'G2', kind: 'wedge', ij: [i, j], poly: piece, areaM2: +a.toFixed(0), o: s.o, u, size: s.size };
      w.why = judge(w, { clearTrack: R.parkTrackClear, clearWater: R.parkWaterClear }); (w.why ? rejected : wedges).push(w);
    }
    // the turned streets: every lattice line through the corner that borders a block or wedge, from the seam end out to the
    // last block it serves (a street does not run on to nothing). A line's end on the seam or the side street stays.
    const served = new Map(); for (const sl of [...slots.filter(q => q.grid === 'G2'), ...wedges]) for (const k of [`v${sl.ij[1]}`, `v${sl.ij[1] + 1}`, `u${sl.ij[0]}`, `u${sl.ij[0] + 1}`]) (served.get(k) ?? served.set(k, []).get(k)).push(sl.poly);
    const cz = [site.x0, site.z0, bx, bz], onSeam = p => Math.abs(p[0] - bx) < 0.6 || Math.abs(p[1] - bz) < 0.6;
    const lineOf = (key, p0, d) => {
      const polys = served.get(key); if (!polys) return;
      const q = lineInRect(p0, d, cz); if (!q) return;
      for (const pc of clip(q[0], q[1], R.streetHalf)) {
        const L = Math.hypot(pc[1][0] - pc[0][0], pc[1][1] - pc[0][1]), dir = [(pc[1][0] - pc[0][0]) / L, (pc[1][1] - pc[0][1]) / L];
        const ts = polys.flatMap(poly => poly.map(c => (c[0] - pc[0][0]) * dir[0] + (c[1] - pc[0][1]) * dir[1])), lo = Math.min(...ts), hi = Math.max(...ts);
        if (hi < 0 || lo > L) continue;                                           // serves nothing on this piece
        const t0 = onSeam(pc[0]) ? 0 : Math.max(0, lo - R.streetHalf), t1 = onSeam(pc[1]) ? L : Math.min(L, hi + R.streetHalf);
        if (t1 - t0 < 10) continue;
        const a = [pc[0][0] + dir[0] * t0, pc[0][1] + dir[1] * t0], b = [pc[0][0] + dir[0] * t1, pc[0][1] + dir[1] * t1];
        ways.push({ id: `turned street ${key}`, kind: 'street', half: R.streetHalf, pts: Object.assign([a, b], { bridges: [] }), grid: 'G2' });
      }
    };
    for (let j = -span; j <= span + 1; j++) { const p = at(0, j); lineOf(`v${j}`, [p[0] - v[0] * R.street / 2, p[1] - v[1] * R.street / 2], u); }
    for (let i = -span; i <= span + 1; i++) { const p = at(i, 0); lineOf(`u${i}`, [p[0] - u[0] * R.street / 2, p[1] - u[1] * R.street / 2], v); }
  }

  // ---- no block may overlap a street, and every block gets a rear lane (its own comes after)
  const band = w => w.pts;
  const overlapsStreet = s => ways.some(w => w.kind !== 'walk' && w.pts.length >= 2 && distSegPoly(w.pts[0], w.pts.at(-1), s.poly) < (w.half ?? 1) - 1e-6);
  for (const s of [...slots]) if (overlapsStreet(s)) { s.why = 'street'; slots.splice(slots.indexOf(s), 1); rejected.push(s); }
  for (const w of [...wedges]) if (overlapsStreet(w)) { w.why = 'street'; wedges.splice(wedges.indexOf(w), 1); rejected.push(w); }
  const lane = s => { const v = vOf(s.u), c = (a, b) => [s.o[0] + s.u[0] * a + v[0] * b, s.o[1] + s.u[1] * a + v[1] * b], m = s.size[1] / 2; return { id: `rear lane ${s.key}`, kind: 'lane', half: R.laneHalf, pts: [c(s.far ? -(farBlockX - farX) : -R.street / 2, m), c(s.size[0] + R.street / 2, m)], grid: s.grid }; };
  const lanes = slots.map(lane);
  // adjacency for growth: same bank, centers within one pitch and a half
  adjacency(slots);
  return { ways: [...ways, ...lanes], slots, wedges, rejected, roadBridges: bridges, farLaneX: farX, farBlockX, eastBank, seam: denver ? { z: bz, crossStreetZ: seamZ, x1: bx, halfWidth: R.boulevardHalf } : null, grid2: denver ? { angleDeg: +(theta / D2R).toFixed(1), origin: opts.origin ?? [0, 0] } : null, square: square ?? ctx.civic ?? null };
}

// ---- a footbridge over the railway (round 10): a walk-only crossing where an east-west street is cut by track and nothing else.
// The road bridge's rule scaled down: the deck is 3 m wide (a street is 10), it crosses every track within 10 degrees of
// square, its span is the street's own cut (4 m clear of the outer rails each side, 40 m at most, as for a road bridge), and
// it leaves 5.5 m of clearance over the rail. A cut that also meets water, a reserved building or the map edge is no place for one.
export const FOOT = { deckM: 3, clearanceM: 5.5, maxSpanM: 40, maxDeg: 10 };
export function footbridgeCandidates(ctx, ways) {
  const Q = probes(ctx), byZ = new Map();
  for (const w of ways) if (w.kind === 'street' && w.pts.length === 2 && Math.abs(w.pts[0][1] - w.pts[1][1]) < 1e-9 && /cross street/.test(w.id)) { const z = w.pts[0][1]; if (!byZ.has(z)) byZ.set(z, []); byZ.get(z).push(w); }
  const out = [];
  for (const [z, pieces] of [...byZ].sort((p, q) => q[0] - p[0])) {
    pieces.sort((p, q) => p.pts[0][0] - q.pts[0][0]);
    for (let k = 1; k < pieces.length; k++) {
      const x0 = pieces[k - 1].pts[1][0], x1 = pieces[k].pts[0][0]; if (x1 - x0 < 1e-6) continue;
      const hits = ctx.trackSegs.filter(([a, b]) => (a[1] - z) * (b[1] - z) <= 0 && a[1] !== b[1]).map(([a, b]) => { const t = (z - a[1]) / (b[1] - a[1]), x = a[0] + t * (b[0] - a[0]); return { x, deg: Math.atan2(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 180 / Math.PI }; }).filter(h => h.x >= x0 && h.x <= x1);
      if (!hits.length) continue;
      const why = new Set(); for (let x = x0; x <= x1 + 1e-9; x += 0.5) { const w = Q.pointWhy(x, z, RULE.streetHalf); if (w && w !== 'track') why.add(w); }
      const c = { id: `footbridge z ${z}`, z, from: [x0, z], to: [x1, z], spanM: +(x1 - x0).toFixed(1), tracks: hits.length, offSquareDeg: +Math.max(...hits.map(h => h.deg)).toFixed(1), also: [...why] };
      c.ok = !why.size && c.spanM <= FOOT.maxSpanM && c.offSquareDeg <= FOOT.maxDeg; out.push(c);
    }
  }
  return out;
}
export const footbridgeWay = c => ({ id: c.id, kind: 'walk', footbridge: true, half: FOOT.deckM / 2, pts: [c.from, c.to], grid: 'G1' });
