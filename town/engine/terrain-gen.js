// Region terrain, generated from the region layout and its seed (decision 4). Deterministic: the same
// layout and seed give the same bytes on every visit, so the page caches the result in IndexedDB.
// Output follows the baseline's ground.bin channels so its dressing code reads it unchanged:
//   0 height (m), 1 signed water distance (m, + inside water), 2 road distance (m, 0 on a road),
//   3 lot distance (m, 0 on a building lot), 4 bar (gentle bank), 5 cut (steep bank), 6 shelf, 7 ford (bed mask),
//   8 flow angle (radians, world xz).
// Plus RGBA textures over the same rectangle (see the texture pass below): water fields, flow, and three
// inputs for the ground shader, which runs the baseline baker's color recipe.
import { PLAT, TILE_M, LOTS, SITE_U, SITE_V, SITE_MID, M, modelTiles, streetEnds } from './region.js';
// A change to the station pin, `joins`, `level` or `endLevel` changes terrain for layouts that use them: bump GEN_VERSION, or the layout's own
// version (D3_VERSION) when no saved terrain of another layout can be hit. The `joins` pin of terrain-56's day was the second case.
export const GEN_VERSION = 'terrain-56'; // 56: a station may give `tracks` (any direction); the pin followed only an east-west track
export const WATER_LEVEL = -0.34;
export const CHANNELS = 9;
// Wheel lanes from a road's centerline (m): a street carries two lanes of ruts, as the baseline's main street
// (2.48 m each side); a road, trail or track one pair; rail none (its lane sits outside the bed).
const LANE = { street: 2.48, road: 0.06, trail: 0.06, track: 0.06, rail: 9 };

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
const soft = t => (t = clamp(t), t * t * (3 - 2 * t));
function lattice(i, j, seed) { let a = Math.imul(i + 97, 1597334677) ^ Math.imul(j + 31, 3812015801) ^ Math.imul(seed, 2798796415); a = Math.imul(a ^ (a >>> 15), 2246822507); return ((a ^ (a >>> 13)) >>> 0) / 4294967296; }
function noise(x, y, seed) { const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy); return mix(mix(lattice(i, j, seed), lattice(i + 1, j, seed), sx), mix(lattice(i, j + 1, seed), lattice(i + 1, j + 1, seed), sx), sy); }
const fbm = (x, y, seed, o = 4) => { let s = 0, a = 0.5, f = 1; for (let k = 0; k < o; k++) { s += a * noise(x * f, y * f, seed + k * 101); a *= 0.5; f *= 2.03; } return s / (1 - 0.5 ** o); };

// Catmull-Rom through the control points, spaced about `step` meters (the baseline's curve(), simplified).
export function smoothLine(points, step = 1) {
  if (points.length < 3) return points.slice();
  const out = [], P = [points[0], ...points, points.at(-1)];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]], n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  out.push(points.at(-1)); return out;
}
// Rounded corners only: keep straight runs straight (streets and corridors), round each bend by r meters.
export function roundCorners(points, r = 6, step = 1) {
  if (points.length < 3) return densify(points, step);
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const la = Math.hypot(b[0] - a[0], b[1] - a[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), rr = Math.min(r, la / 2, lc / 2);
    const p = [b[0] + (a[0] - b[0]) * rr / la, b[1] + (a[1] - b[1]) * rr / la], q = [b[0] + (c[0] - b[0]) * rr / lc, b[1] + (c[1] - b[1]) * rr / lc];
    out.push(p); for (let k = 1; k < 8; k++) { const t = k / 8; out.push([mix(mix(p[0], b[0], t), mix(b[0], q[0], t), t), mix(mix(p[1], b[1], t), mix(b[1], q[1], t), t)]); } out.push(q);
  }
  out.push(points.at(-1)); return densify(out, step);
}
function densify(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let k = 1; k <= n; k++) out.push([mix(a[0], b[0], k / n), mix(a[1], b[1], k / n)]); }
  return out;
}
const toM = pts => pts.map(([u, v]) => [u * TILE_M, v * TILE_M]);

// Every drawn line in meters: rivers, streets, trails, roads, rails, cabin tracks, and the crossings where a
// road or rail meets a river. Shared with the scene (memoized per layout).
// The grid sets town positions only: each route keeps its corridor (which towns it joins and between which
// sites it runs) but is drawn as a wandering track. The wander is a function of position, not of the route,
// so routes sharing a corridor share one track. It fades out on and near streets (a road through town runs
// as its street and leaves town as the street's continuation) and partly near rivers (a road meets the water
// squarely). A road keeps 4.5 m clear of a town's built core and of rail; rail keeps 3 m. Rail does not wander: it takes long curves at its corners.
export function regionLines(layout) { return regionNetwork(layout).lines; }
const NETS = new WeakMap();
// The built core of a town (lots, streets, siding; tiles), which routes keep clear of. Its side margins
// (u 2.5 to 4 and 24 to 25.5) hold nothing but the street ends and the siding, so a route may pass there.
// A cabin's core: the cabin, its barn and the track to the street.
export const CABIN_CORE = [2.5, 11.5, 13, 18.5], CABIN_YARD = [2.5, 3, 14, 16.5], CABIN_PAD = [2.5, 9, 13, 18.5];
export function platRect(t) {
  const O = t.origin;
  return t.kind === 'town' || t.kind === 'seat' ? [O[0] + PLAT.u0, O[1] + 0.8, O[0] + PLAT.u1, O[1] + PLAT.bedEnd] : CABIN_CORE.map((v, k) => v + O[k % 2]);
}
// A river as the baseline draws one: it meanders where the land has room and runs straight where it has none
// (beside a plat or a rail bed, and where a route crosses it, so bridges and fords meet it squarely), and it
// opens into a pond where it passes through open country. Room is measured from the river's grid line to
// every plat, rail and route (tile lines, before their own wander, with margin for it).
function shapeRiver(r, layout, n, seed, railSegs = []) {
  const half = r.halfWidth * TILE_M, base = smoothLine(toM(r.line), 2);
  const rects = layout.all.map(t => platRect(t).map(v => v * TILE_M));
  const segs = [...n.roads, ...n.trails].flatMap(l => { const m = toM(l.line); return m.slice(1).map((q, i) => [m[i], q]); }).concat(railSegs);
  const segDist = (x, z, [a, b]) => { const L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, t = L2 ? clamp(((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / L2) : 0; return Math.hypot(x - a[0] - t * (b[0] - a[0]), z - a[1] - t * (b[1] - a[1])); };
  const rectDist = (x, z, q) => Math.hypot(x - clamp(x, q[0], q[2]), z - clamp(z, q[1], q[3]));
  const room = base.map(([x, z]) => Math.min(...rects.map(q => rectDist(x, z, q)), ...segs.map(g => segDist(x, z, g) + (g[0][1] === g[1][1] ? 0 : -3))));
  const route = base.map(([x, z]) => Math.min(...segs.map(g => segDist(x, z, g))));
  // Arc length along the river, and a gentle moving average so widths and swings change over tens of meters.
  const s = [0]; for (let i = 1; i < base.length; i++) s.push(s[i - 1] + Math.hypot(base[i][0] - base[i - 1][0], base[i][1] - base[i - 1][1]));
  const smooth = (arr, k) => arr.map((_, i) => { let a = 0, c = 0; for (let j = Math.max(0, i - k); j <= Math.min(arr.length - 1, i + k); j++) { a += arr[j]; c++; } return a / c; });
  const minRoom = (arr, k) => arr.map((_, i) => { let m = Infinity; for (let j = Math.max(0, i - k); j <= Math.min(arr.length - 1, i + k); j++) m = Math.min(m, arr[j]); return m; });
  const roomNear = minRoom(room, 10);
  // Ponds: at most two per river, where the room is widest, 120 m apart and 40 m or more from any route.
  const ponds = [];
  const order = base.map((_, i) => i).filter(i => route[i] > 40 && roomNear[i] > half + 18).sort((a, b) => roomNear[b] - roomNear[a]);
  for (const i of order) { if (ponds.length >= 2) break; if (ponds.every(p => Math.abs(s[p.i] - s[i]) > 120)) ponds.push({ i, r: Math.min(13, roomNear[i] - half - 7) }); }
  const pond = s.map(sv => ponds.reduce((m, p) => Math.max(m, p.r * Math.exp(-(((sv - s[p.i]) / 16) ** 2))), 0));
  // Room on each side separately: step out along the normal until a plat or route comes within the bank margin, so
  // a river hemmed by the rail on one side still bends into open land on the other.
  // What hems a bend: built lots (4 m clear), a town's streets and siding row, a cabin's yard and field, and every
  // route. A plat's empty margin does not (two towns' plats leave the river a 14 m gap; their lots stand 25 m off).
  const lotR = regionLots(layout).map(l => [l.rect[0] - 4, l.rect[1] - 4, l.rect[2] + 4, l.rect[3] + 4]);
  const yardR = layout.all.filter(t => t.kind !== 'town' && t.kind !== 'seat').map(t => CABIN_YARD.map((v, k) => (v + t.origin[k % 2]) * TILE_M));
  const rowS = layout.all.filter(t => t.kind === 'town' || t.kind === 'seat').flatMap(t => [PLAT.rows[0].street, PLAT.rows[1].street].map(v => [[(t.origin[0] - 2) * TILE_M, (t.origin[1] + v) * TILE_M], [(t.origin[0] + SITE_U + 2) * TILE_M, (t.origin[1] + v) * TILE_M]]));
  // A track keeps 3 m more: its level bed and side slopes stand clear of the bank.
  const trackS = layout.all.filter(t => t.kind === 'town' || t.kind === 'seat').map(t => [[(t.origin[0] - 2) * TILE_M, (t.origin[1] + PLAT.track) * TILE_M], [(t.origin[0] + SITE_U + 2) * TILE_M, (t.origin[1] + PLAT.track) * TILE_M]]);
  const hemR = [...lotR, ...yardR], hemS = [...segs, ...rowS];
  const free = (x, z) => Math.min(...hemR.map(q => rectDist(x, z, q)), ...hemS.map(g => segDist(x, z, g)), ...trackS.map(g => segDist(x, z, g) - 3));
  const normal = i => { const a = base[Math.max(0, i - 2)], b = base[Math.min(base.length - 1, i + 2)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; };
  const side = sg => base.map(([x, z], i) => { const [nx, nz] = normal(i); let t = 0; while (t < 14 && free(x + nx * sg * (t + 1), z + nz * sg * (t + 1)) > half + 4.5 + pond[i]) t++; return t; });
  const lim = [side(1), side(-1)].map(L => smooth(minRoom(L, 4), 6));
  // Bends every 45 to 65 m with a shorter wobble on top, as the baseline creek's (windowed sinuosity about 1.12).
  const phase = lattice(5, 9, seed + r.id.length) * 6.283, wave = 45 + 20 * lattice(6, 9, seed);
  const pts = base.map(([x, z], i) => {
    const [nx, nz] = normal(i), w = Math.sin(s[i] / wave * 6.283 + phase) * 0.75 + 0.25 * Math.sin(s[i] / (wave * 0.41) * 6.283 + 2 * phase);
    const off = w * (w >= 0 ? lim[0][i] : lim[1][i]);
    return [x + nx * off, z + nz * off];
  });
  return { id: r.id, kind: 'river', half, halves: pond.map(p => half + p), pts, ponds: ponds.map(p => ({ at: pts[p.i], r: p.r })) };
}
// ---- rail (round 5): stations and the lines between them, in meters. Every rail line runs depot to depot.
// A station is a straight track on a railroad town's track line with an 18 m platform and its depot. A line between
// two towns in one row is an S-curve between their track lines; between rows it leaves one station's track on a
// RAIL_R curve, runs down the corridor between site columns and curves into the other station's track. Curves are
// circle arcs, so no bend is tighter than RAIL_R (the S-curve's own radius is larger). A line leaves a station's
// track tangentially: where the track goes on past that point, that point is a switch. A station track end where
// no line goes on is a true end and gets a buffer stop. Each line also carries its run from depot to depot (run),
// which trains follow; pts is the part drawn between stations.
export const RAIL_R = 22; // 24 before round 6: a 40 m plat leaves a corridor line's switch inside the platform at 24
// Steepest rail grade (rise per meter), and the formation: flat RAIL_FLAT m each side of the center, then 1 in 2 side slopes.
export const RAIL_GRADE = 0.02, RAIL_FLAT = 2.3;
// Rail head height over the rail's formation (the graded ground under its bed): bed 0.28, tie 0.13, rail 0.12.
export const RAIL_TOP = 0.53;
// Level crossings: every point where a road, trail or track crosses a rail line, with both directions there (chords
// over 3 points either side) and the route's half width. The terrain grades the road up to the rail heads there and
// the scene lays the plank crossing (buildings.js), from this one list.
export function levelCrossings(lines) {
  const out = [], dir = (P, i) => { const a = P[Math.max(0, i - 3)], b = P[Math.min(P.length - 1, i + 3)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  for (const L of lines.filter(l => l.kind === 'road' || l.kind === 'trail' || l.kind === 'track')) for (const R of lines.filter(l => l.kind === 'rail')) {
    const A = L.pts, B = R.pts;
    for (let i = 1; i < A.length; i++) for (let j = 1; j < B.length; j++) {
      const [p, p2] = [A[i - 1], A[i]], [q, q2] = [B[j - 1], B[j]], r = [p2[0] - p[0], p2[1] - p[1]], t2 = [q2[0] - q[0], q2[1] - q[1]], den = r[0] * t2[1] - r[1] * t2[0];
      if (Math.abs(den) < 1e-9) continue;
      const t = ((q[0] - p[0]) * t2[1] - (q[1] - p[1]) * t2[0]) / den, w = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
      if (t < 0 || t >= 1 || w < 0 || w >= 1) continue;
      const at = [p[0] + t * r[0], p[1] + t * r[1]];
      // lines sharing a corridor share one crossing, as wide as the widest of them
      const half = L.halves?.[i] ?? L.half ?? 1.75, same = out.find(o => o.rail === R.id && Math.hypot(o.at[0] - at[0], o.at[1] - at[1]) < 4);
      if (same) { if (half > same.half) Object.assign(same, { line: L.id, half, roadDir: dir(A, i) }); continue; }
      out.push({ id: `level:${L.id}:${R.id}:${out.length}`, line: L.id, rail: R.id, at, roadDir: dir(A, i), railDir: dir(B, j), half });
    }
  }
  // the plank panel: along the rail over the route's width and 0.5 m more each side (on a skewed crossing, as far as
  // the route reaches 1.6 m out from the rail's center), 2.6 m either side of the rail's center
  for (const C of out) { const sin = Math.abs(C.roadDir[0] * -C.railDir[1] + C.roadDir[1] * C.railDir[0]); C.len = Math.min(14, (2 * C.half + 1 + 3.2 * Math.sqrt(1 - sin * sin)) / Math.max(0.4, sin)); C.wide = 2.6; }
  return out;
}
function arcPts(c, R, a0, a1) { const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) * R)), out = []; for (let k = 0; k <= n; k++) { const a = mix(a0, a1, k / n); out.push([c[0] + R * Math.cos(a), c[1] + R * Math.sin(a)]); } return out; }
function joinPts(...parts) { const out = []; for (const p of parts) for (const q of p) { const l = out.at(-1); if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.05) out.push(q); } return densify(out, 1); }
export function railPlan(layout) {
  const n = layout.network;
  const stationOf = new Map(layout.all.filter(t => (t.kind === 'town' || t.kind === 'seat') && t.stage !== 'camp').map(t => [t.id, { t, attach: [] }]));
  const zOf = t => (t.origin[1] + PLAT.track) * TILE_M, U = (t, u) => (t.origin[0] + u) * TILE_M;
  const links = [], pairs = new Set(), legs = [];
  for (const r of n.rails) {
    const A = stationOf.get(r.a), B = stationOf.get(r.b), pair = [r.a, r.b].sort().join('|');
    if (!A || !B || pairs.has(pair)) continue; pairs.add(pair);
    let pts, ends; // ends: [{ s, x, dir }] in pts order; dir: the way the line leaves its station along the track
    if (A.t.j === B.t.j) {
      const [L, Rt] = A.t.i < B.t.i ? [A, B] : [B, A], xa = U(L.t, PLAT.u1 - M(3)), xb = U(Rt.t, PLAT.u0 + M(3)), za = zOf(L.t), zb = zOf(Rt.t), dz = zb - za;
      if (Math.abs(dz) < 0.05) pts = [[xa, za], [xb, za]];
      else {
        // two equal arcs (an S), as wide as the gap allows: radius from 60 m down to RAIL_R
        const sg = Math.sign(dz), xm = (xa + xb) / 2; let Rs = 60, th = Math.acos(1 - Math.abs(dz) / (2 * Rs));
        while (2 * Rs * Math.sin(th) > xb - xa - 2 && Rs > RAIL_R) { Rs -= 2; th = Math.acos(1 - Math.abs(dz) / (2 * Rs)); }
        const x1 = xm - Rs * Math.sin(th), x2 = xm + Rs * Math.sin(th);
        pts = joinPts([[xa, za], [x1, za]], arcPts([x1, za + sg * Rs], Rs, -sg * Math.PI / 2, -sg * Math.PI / 2 + sg * th), arcPts([x2, zb - sg * Rs], Rs, sg * Math.PI / 2 + sg * th, sg * Math.PI / 2), [[x2, zb], [xb, zb]]);
      }
      ends = [{ st: L, x: xa, dir: 1 }, { st: Rt, x: xb, dir: -1 }];
    } else {
      const [P, Q] = A.t.j < B.t.j ? [A, B] : [B, A], cxT = A.t.i === B.t.i ? SITE_U * A.t.i : SITE_U * Math.max(A.t.i, B.t.i), cx = cxT * TILE_M;
      // The corridor leg runs on the far side of the corridor from Q, so the curve into Q's track (which comes from
      // above, past Q's west or east edge) stays in the corridor and off Q's plat.
      const qRight = Q.t.i * SITE_U >= cxT, zP = zOf(P.t), zQ = zOf(Q.t), R = RAIL_R;
      let legX = cx + (qRight ? -4.5 : 4.5);
      for (const l of legs) if (Math.abs(l.x - legX) < 3 && l.z0 < zQ && l.z1 > zP) legX += qRight ? -3.5 : 3.5; // a second line down one corridor runs beside the first
      legs.push({ x: legX, z0: zP, z1: zQ });
      const pDir = legX > U(P.t, SITE_MID[0]) ? 1 : -1, qDir = qRight ? 1 : -1, xs = legX - pDir * R, xe = legX + qDir * R;
      const pA = clamp(xs, U(P.t, M(3)), U(P.t, SITE_U - M(3))), qA = clamp(xe, U(Q.t, M(3)), U(Q.t, SITE_U - M(3)));
      const arcP = pDir > 0 ? arcPts([xs, zP + R], R, -Math.PI / 2, 0) : arcPts([xs, zP + R], R, -Math.PI / 2, -Math.PI);
      const arcQ = qDir > 0 ? arcPts([xe, zQ - R], R, Math.PI, Math.PI / 2) : arcPts([xe, zQ - R], R, 0, Math.PI / 2);
      const down = joinPts([[pA, zP], [xs, zP]], arcP, [[legX, zP + R], [legX, zQ - R]], arcQ, [[xe, zQ], [qA, zQ]]);
      pts = down; ends = [{ st: P, x: pA, dir: pDir }, { st: Q, x: qA, dir: -qDir }];
      if (A !== P) { pts = pts.slice().reverse(); ends.reverse(); }
    }
    if (A.t.j === B.t.j && A !== (A.t.i < B.t.i ? A : B)) { pts = pts.slice().reverse(); ends.reverse(); }
    pts = densify(pts, 1);
    ends.forEach(e => e.st.attach.push({ x: e.x, dir: e.dir, line: r.id }));
    links.push({ id: r.id, a: r.a, b: r.b, pts, ends });
  }
  // Stations: the platform window (the 18 m platform model) nearest the plat's middle that no line leaves from, the depot on it,
  // and the track over the platform and every point a line leaves from.
  const stations = [];
  for (const { t, attach } of stationOf.values()) {
    if (!attach.length) continue; // a railroad town no line reaches yet: no track (nothing runs depot to depot)
    const z = zOf(t), xs = attach.map(a => a.x);
    let best = null;
    // The platform sits behind every switch as seen from its line (a line leaving east has the platform west of
    // its switch), so a run from the depot never doubles back over a switch.
    const PW = modelTiles(6), mid = SITE_MID[0], behind = p => attach.every(a => a.dir > 0 ? p[1] <= a.x - 2 : p[0] >= a.x + 2);
    for (let u0 = PLAT.u0; u0 <= PLAT.u1 - PW; u0 += 0.5) { const p = [U(t, u0), U(t, u0 + PW)]; if (!behind(p)) continue; const d = Math.abs(u0 + PW / 2 - mid); if (!best || d < best.d) best = { p, d }; }
    const platform = best ? best.p : [U(t, mid - PW / 2), U(t, mid + PW / 2)];
    const x0 = Math.min(platform[0], ...xs), x1 = Math.max(platform[1], ...xs);
    const goesOn = (x, dir) => attach.some(a => Math.abs(a.x - x) < 0.01 && a.dir === dir);
    const buffers = [], switches = [];
    if (!goesOn(x0, -1)) buffers.push({ x: x0, z, side: -1 });
    if (!goesOn(x1, 1)) buffers.push({ x: x1, z, side: 1 });
    for (const a of attach) if ((a.dir < 0 && a.x > x0 + 0.01) || (a.dir > 0 && a.x < x1 - 0.01)) switches.push({ x: a.x, z, dir: a.dir, line: a.line });
    stations.push({ town: t.id, z, span: [x0, x1], platform, depotX: (platform[0] + platform[1]) / 2, buffers, switches, lines: attach.map(a => a.line) });
  }
  const st = new Map(stations.map(s => [s.town, s]));
  const lines = stations.map(s => ({ id: `station:${s.town}`, kind: 'rail', half: 1.5, station: s.town, pts: densify([[s.span[0], s.z], [s.span[1], s.z]], 1) }));
  for (const L of links) {
    const [ea, eb] = L.ends, sa = st.get(ea.st.t.id), sb = st.get(eb.st.t.id);
    const run = joinPts([[sa.depotX, sa.z], [ea.x, sa.z]], L.pts, [[eb.x, sb.z], [sb.depotX, sb.z]]);
    lines.push({ id: L.id, kind: 'rail', half: 1.5, pts: L.pts, run, ends: [ea.st.t.id, eb.st.t.id] });
  }
  return { lines, stations };
}
// A level profile for each rail line and road from the ground under it (hAt(x, z) height, hAt(x, z, 1) signed water
// distance). Rail stations first: each station's track is flat at the mean ground over it. Then each line: ground over
// water (and 3 m of bank) is bridged by a straight run between the dry points either side, and the line smoothed (rail
// over 15 m, a road over 8 m). Pinned: a rail line's ends and every point beside a station's track (that station's
// level); each crossing, level from 4 m before the water to 4 m past it, at the higher bank's height (for rail, as near
// it as the grade allows from the nearest station). Within 24 m of a crossing a hollow is filled up to the ground on
// either side, so the approach never dips toward the water. Then the grade is held (rail RAIL_GRADE, road ROAD_GRADE)
// by a forward and a backward pass. A road on a town's or cabin's pad keeps the pad's level there.
// flat: the half width graded level (then 1 in 2 side slopes).
export const ROAD_GRADE = 0.08;
function polyDist(p, pts) { let d = Infinity; for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1); d = Math.min(d, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz)); } return d; }
export function routeFormation(lines, stations, hAt, onPad = () => false) {
  const level = new Map(), out = [];
  for (const L of lines.filter(l => l.kind === 'rail' && l.station)) { const v = L.level ?? L.pts.reduce((a, p) => a + hAt(p[0], p[1]), 0) / L.pts.length; level.set(L.station, v); out.push({ id: L.id, kind: 'rail', pts: L.pts, flat: RAIL_FLAT, f: L.pts.map(() => v) }); }
  // what a road meets is a line's surface: the rail heads over a rail's formation, a road's own
  // graded lines so far, as polylines with their surface heights (a rail's at its heads); a road meeting one takes
  // its surface there, interpolated along the segment it meets (as the scene lays the rails and planks)
  const done = out.map(r => ({ pts: r.pts, h: r.f.map(v => v + RAIL_TOP), rail: true }));
  const surfaceNear = (x, z, reach) => { let best = reach, v; for (const { pts, h, rail } of done) for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz); if (d < best) { best = d; v = mix(h[k - 1], h[k], t); railHit = rail; } } return v; };
  let railHit = false;
  // Rail first, then roads that cross water, by id as findCrossings names a bridge's lead road (a bridge's level is set
  // by its lead road, so a road sharing it or joining near its end takes that level), then the rest.
  const wetRoad = L => L.kind === 'road' && L.pts.some(p => hAt(p[0], p[1], 1) > -3), rank = L => (L.kind === 'rail' ? 0 : wetRoad(L) ? 1 : 2);
  for (const L of lines.filter(l => (l.kind === 'rail' && !l.station) || l.kind === 'road').sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? (a.id < b.id ? -1 : 1) : 0))) {
    const rail = L.kind === 'rail', G = L.maxGrade ?? (rail ? RAIL_GRADE : ROAD_GRADE), win = rail ? 15 : 8; // a planned line may hold a lower grade
    const P = L.pts, n = P.length, raw = P.map(p => hAt(p[0], p[1])), wet = P.map(p => hAt(p[0], p[1], 1) > -3);
    const s = [0]; for (let k = 1; k < n; k++) s.push(s[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
    const runs = [];
    for (let k = 0; k < n; k++) if (wet[k]) {
      let a = k; while (a > 0 && wet[a - 1]) a--; let b = k; while (b < n - 1 && wet[b + 1]) b++; runs.push([a, b]);
      const ha = a > 0 ? raw[a - 1] : raw[b + 1 < n ? b + 1 : a], hb = b < n - 1 ? raw[b + 1] : ha;
      for (let q = a; q <= b; q++) raw[q] = Math.max(mix(ha, hb, (q - a + 1) / (b - a + 2)), WATER_LEVEL + 1.1);
      k = b;
    }
    const sm = raw.map((_, k) => { let t = 0, c = 0; for (let q = Math.max(0, k - win); q <= Math.min(n - 1, k + win); q++) { t += raw[q]; c++; } return t / c; });
    const pin = new Map(), railPin = new Set(), padPin = new Set();
    // A road meeting a line already graded (a road it runs beside, the rail it crosses) takes that line's level there.
    if (!rail) P.forEach((p, k) => { if (onPad(p[0], p[1], s[k] > 12 && s[n - 1] - s[k] > 12)) { pin.set(k, raw[k]); padPin.add(k); return; } const v = surfaceNear(p[0], p[1], 2.5); if (v !== undefined) { pin.set(k, v); if (railHit) railPin.add(k); } });
    // a road running beside another (sharing its corridor) that cannot reach a pad it also meets within the grade
    // leaves the other's surface there, and climbs from the pad at the grade instead
    for (const [k, v] of [...pin]) if (!padPin.has(k) && !railPin.has(k) && [...padPin].some(j => Math.abs(v - pin.get(j)) > G * Math.abs(s[k] - s[j]) + 0.02)) pin.delete(k);
    if (rail) {
      for (const [k, v] of [[0, level.get(L.ends?.[0])], [n - 1, level.get(L.ends?.[1])]]) if (v !== undefined) pin.set(k, v);
      // a station with `tracks` (polylines, any direction) pins every point within 2.5 m of one of them; without, the old
      // east-west rule: beside the track at z, inside the span
      for (const st of stations) if (level.has(st.town)) P.forEach((p, k) => { if (st.tracks ? st.tracks.some(T => polyDist(p, T) < 2.5) : (Math.abs(p[1] - st.z) < 2.5 && p[0] > st.span[0] - 2.5 && p[0] < st.span[1] + 2.5)) pin.set(k, level.get(st.town)); });
      // a line flagged `joins` starts or ends on a line already graded (a turnout's start, a reverse pair's landing): that
      // end takes the formation height there, so the two rails meet level. The line it joins comes earlier in `lines`.
      if (L.joins) for (const k of [0, n - 1]) if (!pin.has(k)) { const v = surfaceNear(P[k][0], P[k][1], 1.5); if (v !== undefined) pin.set(k, v - RAIL_TOP); }
      // a siding that ends on a graded pad (the turntable) pins its last point to the pad's level
      if (L.endLevel !== undefined) pin.set(n - 1, L.endLevel);
    }
    const fixed = [...pin];
    for (const [a, b] of runs) {
      let lo = Math.max(0, a - 4), hi = Math.min(n - 1, b + 4);
      let lev = Math.max(sm[lo], sm[hi], WATER_LEVEL + 1.1);
      // a road stays level out to its bridge's abutments and 4 m past them (spillRun back from the water); the level
      // is then held to what the grade allows from every pinned point beyond
      if (!rail) { const ext = spillRun(lev) - 3 + 4; while (lo > 0 && s[a] - s[lo - 1] <= ext && !pin.has(lo - 1)) lo--; while (hi < n - 1 && s[hi + 1] - s[b] <= ext && !pin.has(hi + 1)) hi++; }
      const gap = k => k < lo ? s[lo] - s[k] : k > hi ? s[k] - s[hi] : 0;
      // a deck that ends at a level crossing is level with the rail heads, so the road runs on flat from deck to planks
      const atRail = fixed.filter(([k]) => railPin.has(k) && gap(k) <= 4);
      if (atRail.length) lev = Math.max(...atRail.map(([, v]) => v));
      for (const [k, v] of fixed) { const d = gap(k); lev = clamp(lev, v - G * d, v + G * d); }
      for (let k = lo; k <= hi; k++) if (!pin.has(k)) pin.set(k, lev);
      // fill hollows on the approaches: up to the lower of the deck and the highest ground farther out
      for (const [from, dir] of [[hi, 1], [lo, -1]]) {
        const ks = []; for (let k = from + dir; k >= 0 && k < n && Math.abs(s[k] - s[from]) <= 24; k += dir) ks.push(k);
        for (let q = 0; q < ks.length; q++) { const k = ks[q]; if (pin.has(k)) break; let farMax = -Infinity; for (let r = q; r < Math.min(ks.length, q + 30); r++) farMax = Math.max(farMax, sm[ks[r]]); sm[k] = Math.max(sm[k], Math.min(lev, farMax)); }
      }
    }
    for (const [k, v] of pin) sm[k] = v;
    const ds = k => s[k] - s[k - 1];
    for (let k = 1; k < n; k++) if (!pin.has(k)) sm[k] = clamp(sm[k], sm[k - 1] - G * ds(k), sm[k - 1] + G * ds(k));
    for (let k = n - 2; k >= 0; k--) if (!pin.has(k)) sm[k] = clamp(sm[k], sm[k + 1] - G * ds(k + 1), sm[k + 1] + G * ds(k + 1));
    out.push({ id: L.id, kind: L.kind, pts: P, flat: rail ? RAIL_FLAT : (L.half ?? 1.75) + 0.6, f: sm }); done.push({ pts: P, h: sm.map(v => v + (rail ? RAIL_TOP : 0)) });
  }
  return out;
}
export function regionNetwork(layout) {
  if (layout.net) return layout.net; // a planned network (the frontier sample, engine/frontier/plan.js)
  let net = NETS.get(layout); if (net) return net;
  const n = layout.network, seed = layout.seed | 0, lines = [];
  const plan = railPlan(layout);
  const railSegs = plan.lines.flatMap(l => l.pts.filter((_, i) => i % 6 === 0 || i === l.pts.length - 1)).reduce((o, p, i, a) => (i && o.push([a[i - 1], p]), o), []).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) < 8);
  const rivers = n.rivers.map(r => shapeRiver(r, layout, n, seed, railSegs));
  lines.push(...rivers);
  // Where the wander fades: a town's streets (a road through town runs as its street), a cabin's track ends.
  const segs = layout.all.flatMap(t => {
    const [w, e] = streetEnds(t).map(([u, v]) => [u * TILE_M, v * TILE_M]);
    if (t.kind !== 'town' && t.kind !== 'seat') return [[w, w], [e, e]];
    return [[w, e], [[w[0], (t.origin[1] + PLAT.rows[0].street) * TILE_M], [e[0], (t.origin[1] + PLAT.rows[0].street) * TILE_M]]];
  });
  const segD = (x, z) => { let d = 1e9; for (const [a, b] of segs) { const L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, t = L2 ? clamp(((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / L2) : 0; d = Math.min(d, Math.hypot(x - a[0] - t * (b[0] - a[0]), z - a[1] - t * (b[1] - a[1]))); } return d; };
  const rects = layout.all.map(t => platRect(t).map(v => v * TILE_M));
  const riverD = (x, z) => { let d = 1e9; for (const r of rivers) r.pts.forEach((p, i) => { const q = Math.hypot(x - p[0], z - p[1]) - r.halves[i]; if (q < d) d = q; }); return d; };
  const ph = [11, 12, 13, 14].map(k => lattice(k, 7, seed) * 6.283);
  const Mh = (x, z) => 2.1 * Math.sin(x * 0.17 + z * 0.071 + ph[0]) + 1.0 * Math.sin(x * 0.37 + z * 0.13 + ph[1]);
  const Mv = (x, z) => 2.1 * Math.sin(z * 0.17 + x * 0.067 + ph[2]) + 1.0 * Math.sin(z * 0.37 + x * 0.11 + ph[3]);
  // The hills' broad shape (as the terrain's relief below, its 95 m term): roads lean off the slopes toward
  // lower ground, so tracks bend around hills as wagon roads do instead of running the tile grid.
  const platD = (x, z) => { let d = 1e9; for (const r of rects) d = Math.min(d, Math.hypot(x - clamp(x, r[0], r[2]), z - clamp(z, r[1], r[3]))); return d; };
  const hillAt = (x, z) => soft((platD(x, z) - 4) / 30) * 9 * fbm(x / 95, z / 95, seed + 41, 3);
  const railPts = [];
  function clearOf(x, z, taper, others, room) {
    let px = 0, pz = 0;
    for (const r of rects) {
      const cx = clamp(x, r[0], r[2]), cz = clamp(z, r[1], r[3]), dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
      if (d < room && d > 1e-6) { px += dx / d * (room - d); pz += dz / d * (room - d); }
      else if (d <= 1e-6) { // inside: out through the nearest edge
        const e = [[x - r[0], -1, 0], [r[2] - x, 1, 0], [z - r[1], 0, -1], [r[3] - z, 0, 1]].sort((a, b) => a[0] - b[0])[0];
        px += e[1] * (room + e[0]); pz += e[2] * (room + e[0]);
      }
    }
    for (const q of others) { const dx = x - q[0], dz = z - q[1], d = Math.hypot(dx, dz); if (d < 4.2 && d > 1e-6) { px += dx / d * (4.2 - d); pz += dz / d * (4.2 - d); } }
    return [px * taper, pz * taper];
  }
  function draw(tilePts, { amp, corner, avoid = [], room = 4.5 }) {
    const pts = roundCorners(toM(tilePts), corner, 1), out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)], [x, z] = pts[i];
      let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      // Beside a rail the road steps 1.6 m away and wanders less, so it never runs pinned against the rail bed.
      let near = null, dR = 1e9; for (const q of avoid) { const d = Math.hypot(x - q[0], z - q[1]); if (d < dR) { dR = d; near = q; } }
      const k = near ? 1 - soft((dR - 4.5) / 4.5) : 0, sx = k && dR > 1e-6 ? (x - near[0]) / dR * 1.6 * k : 0, sz = k && dR > 1e-6 ? (z - near[1]) / dR * 1.6 * k : 0;
      const taper = soft(segD(x, z) / 16), wander = taper * (0.35 + 0.65 * soft((riverD(x, z) - 4) / 14)) * amp * (1 - 0.45 * k);
      // Long bends (about 110 m) and the lean off the hill, across the line; both fade into town as the wander does.
      const along = tz * tz * z + tx * tx * x, gx = (hillAt(x + 3, z) - hillAt(x - 3, z)) / 6, gz = (hillAt(x, z + 3) - hillAt(x, z - 3)) / 6;
      const lean = clamp(-(gx * -tz + gz * tx) * 34, -7, 7), bendOff = (4.5 * Math.sin(along / 110 * 6.283 + ph[0] * 3) + lean) * wander * (1 - 0.6 * k);
      const wx = x + sx * taper + tz * tz * Mv(x, z) * wander - tz * bendOff, wz = z + sz * taper + tx * tx * Mh(x, z) * wander + tx * bendOff, [px, pz] = clearOf(wx, wz, taper, avoid, room);
      out.push([wx + px, wz + pz]);
    }
    // A short moving average takes the kinks out of the pushes.
    return out.map((p, i) => i < 2 || i > out.length - 3 ? p : [0, 1].map(c => (out[i - 2][c] + out[i - 1][c] + p[c] + out[i + 1][c] + out[i + 2][c]) / 5));
  }
  for (const L of plan.lines) { railPts.push(...L.pts.filter((_, i) => i % 2 === 0)); lines.push(L); }
  for (const t of n.trails) lines.push({ id: t.id, kind: 'trail', half: 1.15, pts: draw(t.line, { amp: 1, corner: 16, avoid: railPts }) });
  for (const t of n.roads) if (t.kind === 'road') lines.push({ id: t.id, kind: 'road', half: 1.75, pts: draw(t.line, { amp: 1, corner: 18, avoid: railPts }) });
  for (const t of layout.all) {
    const [w, e] = streetEnds(t), O = t.origin;
    if (t.kind === 'town' || t.kind === 'seat') {
      // The baseline's main street: a center that wanders gently over tens of meters (no short wobble), narrowing at both ends into the
      // tracks that leave town (half width 4.6 m to 1.75 m, two wheel lanes to one).
      const S2 = PLAT.rows[0].lots[1], usesTwo = [...(t.kind === 'seat' ? t.institutions : t.units)].some(u => u.v[1] <= S2); // a back street only with a lot on it
      // Street 2 is worn to full width only along its built lots; past them it is a track (one wheel pair), so an
      // empty row does not draw a broad straight band across the plat.
      const s2lots = (t.kind === 'seat' ? t.institutions : t.units).filter(l => l.v[1] <= S2).map(l => [(O[0] + l.u[0]) * TILE_M, (O[0] + l.u[1]) * TILE_M]);
      const built = x => s2lots.length ? 1 - soft((Math.min(...s2lots.map(([a, b]) => Math.max(0, a - x, x - b))) - 3) / 9) : 0;
      // A street end that no road, trail or track meets is cut back to its last lot (it ends at a building).
      const s1lots = (t.kind === 'seat' ? t.institutions : t.units).filter(l => l.v[1] > S2).map(l => [(O[0] + l.u[0]) * TILE_M, (O[0] + l.u[1]) * TILE_M]);
      const met = p => lines.some(l => (l.kind === 'road' || l.kind === 'trail' || l.kind === 'track') && l.pts.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 4));
      const street = (id, v, two = false) => {
        let pts = densify(toM([[w[0], v], [e[0], v]]), 1);
        const lots = two ? s2lots : s1lots;
        if (lots.length) { const a = Math.min(...lots.map(l => l[0])), b = Math.max(...lots.map(l => l[1])); pts = pts.filter((p, k) => (p[0] >= a - 0.5 || met(pts[0])) && (p[0] <= b + 0.5 || met(pts.at(-1)))); }
        const L = pts.length - 1;
        const fall = pts.map(([x], k) => Math.max(soft(1 - Math.min(k, L - k) / 9), two ? 1 - built(x) : 0));
        const H = two ? 1.8 : 4.6, lane = two ? 1.1 : 2.48; // street 2 is a 3.6 m back street, so 12 m Main Street lots fit behind it
        return { id, kind: 'street', half: H, halves: fall.map(f => mix(H, Math.min(H, 1.75), f)), lanes: fall.map(f => mix(lane, 0.06, f)),
          pts: pts.map(([x, z], k) => [x, z + (0.55 * Math.sin(x * 0.1 + v) + 0.3 * Math.sin(x * 0.043 + 2 * v)) * (1 - fall[k])]) };
      };
      lines.push(street(`street1:${t.id}`, O[1] + PLAT.rows[1].street));
      if (usesTwo) lines.push(street(`street2:${t.id}`, O[1] + PLAT.rows[0].street, true));
    } else {
      // A cabin or homestead: a worn track from both trail ends to its door.
      const du = O[0] + PLAT.u0 + 1.5, sv = O[1] + PLAT.rows[1].street; // past the cabin's door, on lot 0's frontage
      lines.push({ id: `track:${t.id}`, kind: 'track', half: 0.95, pts: draw([w, [du, sv], [du, O[1] + PLAT.rows[1].lots[1]]], { amp: 0.5, corner: 3 }) });
      lines.push({ id: `track2:${t.id}`, kind: 'track', half: 0.95, pts: draw([[du, sv], e], { amp: 1, corner: 3, avoid: railPts }) });
    }
  }
  // A road bridge is a straight deck: each road runs straight over the water, its banks and its approaches.
  straightenCrossings(lines.filter(l => l.kind === 'road'), rivers);
  // Bridges cross square: each river turns to meet a road or a rail line at right angles at its bridge.
  for (const R of rivers) squareRiver(R, lines.filter(l => l.kind === 'road' || (l.kind === 'rail' && !l.station)));
  net = { lines, crossings: findCrossings(lines), stations: plan.stations };
  NETS.set(layout, net); return net;
}

// The first point where polyline A crosses polyline B: { i, j, t, w, at } (segments A[i-1..i] and B[j-1..j]).
function firstCross(A, B) {
  for (let i = 1; i < A.length; i++) for (let j = 1; j < B.length; j++) {
    const [p, p2] = [A[i - 1], A[i]], [q, q2] = [B[j - 1], B[j]];
    const r = [p2[0] - p[0], p2[1] - p[1]], s = [q2[0] - q[0], q2[1] - q[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) continue;
    const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den, w = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
    if (t >= 0 && t < 1 && w >= 0 && w < 1) return { i, j, t, w, at: [p[0] + t * r[0], p[1] + t * r[1]] };
  }
  return null;
}
// Near each river crossing a road runs on one straight line, in its own direction there (its chord over 12 m either
// side), over the water, 3 m of bank and BRIDGE_APPROACH meters of approach each way, easing back into its course over
// the next 14 m. Roads crossing within 9 m of each other (one corridor, one bridge in findCrossings) merge onto the
// first one's line, so they share one deck of one road's width instead of a deck stretched across all of them.
export const BRIDGE_APPROACH = 10;
// How far back from the water a road bridge's abutment stands (meters of the water distance d): far enough that the
// spill slope under the deck end falls from deck level to the waterline at 1 in 2, and never less than the 3 m bank.
export const spillRun = lev => Math.max(3, 2 * (lev - WATER_LEVEL));
// A road bridge's span on its straight line (straightenCrossings), in meters along u from the crossing point: the
// water's edges on the line (e) and the abutments spillRun back from them (ab). lev is the road's formation there.
// The terrain grades to it (roadApproaches) and the scene builds the deck on it (buildings.js), so the two agree.
// Where a town's or cabin's pad (padRects, meters) or a rail bed (railPts, its flat RAIL_FLAT each side) comes closer
// to the water than that, the abutment is a timber wall at its edge (wall[side] true) with the 1 in 2 bank in front of
// it, since a pad and a rail bed keep their level.
export function roadBridgeSpan(c, P, f, dAt, padsM = [], railPts = []) {
  const a = P[Math.max(0, c.index - 6)], b = P[Math.min(P.length - 1, c.index + 6)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  const lev = f[c.index], S = spillRun(lev), pt = t => [c.at[0] + u[0] * t, c.at[1] + u[1] * t];
  const onPad = t => { const [x, z] = pt(t); return padsM.some(r => x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]) || railPts.some(q => Math.hypot(q[0] - x, q[1] - z) < RAIL_FLAT + 0.5); };
  const edge = sg => { let t = 0; while (t < 40 && dAt(...pt(sg * t)) > 0) t += 0.05; return sg * t; };
  const e = [edge(-1), edge(1)], ab = [e[0] - S, e[1] + S], wall = [false, false];
  for (const [i, sg] of [[0, -1], [1, 1]]) for (let t = Math.abs(e[i]); t < Math.abs(ab[i]); t += 0.05) if (onPad(sg * t)) { ab[i] = sg * t; wall[i] = true; break; }
  return { u, lev, S, e, ab, wall, pt };
}
function straightenCrossings(roads, rivers) {
  const arcs = P => { const s = [0]; for (let k = 1; k < P.length; k++) s.push(s[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1])); return s; };
  const at = (P, s, v) => { let k = 1; while (k < P.length - 1 && s[k] < v) k++; const f = clamp((v - s[k - 1]) / ((s[k] - s[k - 1]) || 1)); return [mix(P[k - 1][0], P[k][0], f), mix(P[k - 1][1], P[k][1], f)]; };
  for (const R of rivers) {
    const groups = [];
    for (const L of roads.slice().sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const h = firstCross(L.pts, R.pts); if (!h) continue;
      const s = arcs(L.pts), sc = s[h.i - 1] + h.t * (s[h.i] - s[h.i - 1]), a = at(L.pts, s, sc - 12), b = at(L.pts, s, sc + 12), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const m = { L, s, sc, dir: [(b[0] - a[0]) / l, (b[1] - a[1]) / l], half: R.halves?.[h.j] ?? R.half };
      const g = groups.find(g => Math.hypot(g.at[0] - h.at[0], g.at[1] - h.at[1]) < 9);
      if (g) g.members.push(m); else groups.push({ at: h.at, members: [m] });
    }
    for (const { at: c, members } of groups) {
      const lead = members[0], core = lead.half + 3 + BRIDGE_APPROACH;
      for (const { L, s, sc, dir } of members) {
        const sg = dir[0] * lead.dir[0] + dir[1] * lead.dir[1] < 0 ? -1 : 1, d = [lead.dir[0] * sg, lead.dir[1] * sg];
        L.pts = L.pts.map((p, k) => { const ds = s[k] - sc, a = Math.abs(ds), w = a < core ? 1 : 1 - soft((a - core) / 14); return w <= 0 ? p : [mix(p[0], c[0] + d[0] * ds, w), mix(p[1], c[1] + d[1] * ds, w)]; });
      }
    }
  }
}
// Turn a river square to every road and rail line it crosses: near each crossing the river runs straight through the
// crossing point at right angles to the line (over the water and its banks, the river's half width + 4 m each way),
// easing back into its own course over the next 14 m. Two crossings close together share the turn (a weighted mean).
function squareRiver(R, routes) {
  const P = R.pts, n = P.length, s = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const tan = (Q, i, k) => { const a = Q[Math.max(0, i - k)], b = Q[Math.min(Q.length - 1, i + k)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const pulls = [];
  for (const L of routes) {
    const h = firstCross(L.pts, P); if (!h) continue;
    const t = tan(L.pts, h.i, 3), d0 = tan(P, h.j, 2); let nn = [-t[1], t[0]]; if (nn[0] * d0[0] + nn[1] * d0[1] < 0) nn = [-nn[0], -nn[1]];
    pulls.push({ c: h.at, n: nn, sc: s[h.j - 1] + h.w * (s[h.j] - s[h.j - 1]), core: (R.halves?.[h.j] ?? R.half) + 4 });
  }
  if (!pulls.length) return;
  R.pts = P.map((p, k) => {
    let W = 0, x = 0, z = 0;
    for (const q of pulls) { const ds = s[k] - q.sc, a = Math.abs(ds), w = a < q.core ? 1 : 1 - soft((a - q.core) / 14); if (w <= 0) continue; x += w * (q.c[0] + q.n[0] * ds); z += w * (q.c[1] + q.n[1] * ds); W += w; }
    if (!W) return p; const rest = Math.max(0, 1 - W); return [(x + rest * p[0]) / (W + rest), (z + rest * p[1]) / (W + rest)];
  });
}
// Where a road, trail or rail meets a river: one crossing per line and river (the first). Roads and rails
// cross on a bridge; a trail fords, unless a bridge already stands within 14 m on the same river, where the
// trail uses that bridge (one crossing, the bridge kept). Lines sharing a corridor share one crossing.
// The crossing direction is the line's own, so a bridge lines up with its road.
export function findCrossings(lines) {
  const rank = { road: 3, rail: 2, trail: 1, track: 0 }, out = [];
  const routes = lines.filter(l => l.kind in rank).sort((a, b) => rank[b.kind] - rank[a.kind] || (a.id < b.id ? -1 : 1));
  for (const L of routes) for (const R of lines.filter(r => r.kind === 'river')) {
    let hit = null;
    for (let i = 1; i < L.pts.length && !hit; i++) for (let j = 1; j < R.pts.length && !hit; j++) {
      const [p, p2] = [L.pts[i - 1], L.pts[i]], [q, q2] = [R.pts[j - 1], R.pts[j]];
      const r = [p2[0] - p[0], p2[1] - p[1]], s = [q2[0] - q[0], q2[1] - q[1]], den = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(den) < 1e-9) continue;
      const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den, w = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
      if (t >= 0 && t < 1 && w >= 0 && w < 1) {
        const a = L.pts[Math.max(0, i - 4)], b = L.pts[Math.min(L.pts.length - 1, i + 3)], dl = Math.hypot(b[0] - a[0], b[1] - a[1]);
        hit = { at: [p[0] + t * r[0], p[1] + t * r[1]], dir: [(b[0] - a[0]) / dl, (b[1] - a[1]) / dl], index: i, half: R.halves?.[j] ?? R.half };
      }
    }
    if (!hit) continue;
    const rail = L.kind === 'rail';
    const same = out.find(c => c.river === R.id && (c.kind === 'rail') === rail && Math.hypot(c.at[0] - hit.at[0], c.at[1] - hit.at[1]) < (L.kind === 'trail' ? 14 : rail ? 3 : 9));
    if (same) { same.on.push(L.id); (same.shared ||= []).push({ line: L.id, at: hit.at }); continue; }
    out.push({ id: `crossing:${L.id}:${R.id}`, on: [L.id], line: L.id, river: R.id, kind: rail ? 'rail' : L.kind === 'trail' || L.kind === 'track' ? 'ford' : 'road', at: hit.at, dir: hit.dir, span: 2 * hit.half + 2.4, index: hit.index });
  }
  return out;
}
// Building ground per town: units, tents, seat institutions (meters, [x0, z0, x1, z1]).
// Each town's and cabin's flat pad (tiles, [u0, v0, u1, v1]), in layout.all's order: a town's covers its plat from
// 1.5 tiles before its first lot to the rail bed's end.
export function padRects(layout, lots = regionLots(layout)) {
  const firstLotV = new Map(); for (const l of lots) firstLotV.set(l.town, Math.min(firstLotV.get(l.town) ?? 1e9, l.rect[1] / TILE_M));
  return layout.all.map(t => t.kind === 'town' || t.kind === 'seat' ? [t.origin[0] + PLAT.u0 - 1.5, Math.max(t.origin[1] + 0.8, Math.min(t.origin[1] + PLAT.rows[1].lots[0] - 1.5, (firstLotV.get(t.id) ?? 1e9) - 1.5)), t.origin[0] + PLAT.u1 + 1.5, t.origin[1] + PLAT.bedEnd] : CABIN_PAD.map((v, q) => v + t.origin[q % 2]));
}
export function regionLots(layout) {
  if (layout.lotRects) return layout.lotRects; // planned lots, in meters (the frontier sample)
  const out = [];
  for (const t of layout.all) {
    const O = t.origin, list = t.kind === 'seat' ? t.institutions : [...t.units, ...t.overflow];
    for (const l of list) out.push({ town: t.id, id: l.id, rect: [(O[0] + l.u[0]) * TILE_M, (O[1] + l.v[0]) * TILE_M, (O[0] + l.u[1]) * TILE_M, (O[1] + l.v[1]) * TILE_M] });
  }
  return out;
}

// ---- exact Euclidean distance transform (Felzenszwalb) with nearest-feature index
function edt(grid, W, H) {
  const INF = 1e20, D = new Float64Array(W * H), I = new Int32Array(W * H).fill(-1);
  for (let k = 0; k < W * H; k++) if (grid[k] >= 0) { D[k] = 0; I[k] = grid[k]; } else D[k] = INF;
  const n = Math.max(W, H), f = new Float64Array(n), fi = new Int32Array(n), v = new Int32Array(n), z = new Float64Array(n + 1), d = new Float64Array(n), di = new Int32Array(n);
  function pass(len, get, set) {
    for (let q = 0; q < len; q++) { const [a, b] = get(q); f[q] = a; fi[q] = b; }
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      if (f[q] >= INF) continue;
      if (f[v[0]] >= INF) { v[0] = q; z[0] = -INF; z[1] = INF; k = 0; continue; }
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    if (f[v[0]] >= INF) { for (let q = 0; q < len; q++) set(q, INF, -1); return; }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; di[q] = fi[v[k]]; }
    for (let q = 0; q < len; q++) set(q, d[q], di[q]);
  }
  for (let x = 0; x < W; x++) pass(H, y => [D[y * W + x], I[y * W + x]], (y, a, b) => { D[y * W + x] = a; I[y * W + x] = b; });
  for (let y = 0; y < H; y++) pass(W, x => [D[y * W + x], I[y * W + x]], (x, a, b) => { D[y * W + x] = a; I[y * W + x] = b; });
  return { D, I };
}

// ---- generate. opts.cell = grid spacing (m); opts.tex = texture size (px).
export function generateTerrain(layout, { cell = 1.5, tex = 1024 } = {}) {
  const t0 = Date.now(), seed = layout.seed | 0;
  const x0 = layout.bounds.u[0] * TILE_M, x1 = layout.bounds.u[1] * TILE_M, z0 = layout.bounds.v[0] * TILE_M, z1 = layout.bounds.v[1] * TILE_M;
  const W = Math.round((x1 - x0) / cell) + 1, H = Math.round((z1 - z0) / cell) + 1;
  const X = i => x0 + i * cell, Z = j => z0 + j * cell, N = W * H;
  const net = regionNetwork(layout), lines = net.lines, lots = regionLots(layout);
  // Fords: the trail's own points near each ford crossing, for the bed and the graded banks.
  const fords = net.crossings.filter(c => c.kind === 'ford').map(c => { const L = lines.find(l => l.id === c.line), R = lines.find(l => l.id === c.river); return { c, half: c.span / 2 - 1.2, pts: L.pts.filter(p => Math.hypot(p[0] - c.at[0], p[1] - c.at[1]) < R.half + 16) }; });

  // Feature rasters. Each feature point keeps its own record (line, tangent, curvature) by index.
  const feats = [];
  // A route through a town runs as the town's street: its points inside a street are left to the street,
  // so one surface (and one set of wheel ruts) is drawn there.
  const streetPts = lines.filter(l => l.kind === 'street').flatMap(l => l.pts.map(p => [p[0], p[1], l.half]));
  const inStreet = p => streetPts.some(q => Math.abs(p[0] - q[0]) < q[2] && Math.hypot(p[0] - q[0], p[1] - q[1]) < q[2] - 0.5);
  // Routes that run side by side (tracks fanning out of one street end) share one surface: a route point
  // within reach of a route already drawn is left to it, so parallel ruts do not cross into a web.
  const drawnRoute = new Map(), cellKey = (x, z) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`;
  const nearDrawn = (p, id, reach) => { const cx = Math.floor(p[0] / 4), cz = Math.floor(p[1] / 4); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of drawnRoute.get(`${cx + a},${cz + b}`) || []) if (q[2] !== id && Math.hypot(p[0] - q[0], p[1] - q[1]) < reach + q[3]) return true; return false; };
  function rasterLine(grid, L) {
    const route = L.kind === 'trail' || L.kind === 'road' || L.kind === 'track';
    for (let k = 0; k < L.pts.length; k++) {
      const p = L.pts[k], q = L.pts[Math.min(k + 1, L.pts.length - 1)], o = L.pts[Math.max(k - 1, 0)];
      if (route && inStreet(p)) continue;
      if (route) { const h = L.halves?.[k] ?? L.half; if (nearDrawn(p, L.id, h + 0.6)) continue; const key = cellKey(...p); if (!drawnRoute.has(key)) drawnRoute.set(key, []); drawnRoute.get(key).push([p[0], p[1], L.id, h]); }
      const i = Math.round((p[0] - x0) / cell), j = Math.round((p[1] - z0) / cell);
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      const tx = q[0] - o[0], tz = q[1] - o[1], tl = Math.hypot(tx, tz) || 1;
      const a2 = Math.atan2(q[1] - p[1], q[0] - p[0]), a1 = Math.atan2(p[1] - o[1], p[0] - o[0]);
      let curv = a2 - a1; if (curv > Math.PI) curv -= 2 * Math.PI; if (curv < -Math.PI) curv += 2 * Math.PI;
      feats.push({ id: L.id, x: p[0], z: p[1], tx: tx / tl, tz: tz / tl, curv, half: L.halves?.[k] ?? L.half, kind: L.kind, lane: L.lanes?.[k] ?? LANE[L.kind] ?? 0.06, end: k === 0 ? -1 : k === L.pts.length - 1 ? 1 : 0 });
      grid[j * W + i] = feats.length - 1;
    }
  }
  const water = new Int32Array(N).fill(-1), road = new Int32Array(N).fill(-1), lotG = new Int32Array(N).fill(-1), plat = new Int32Array(N).fill(-1), railG = new Int32Array(N).fill(-1);
  const routeRank = { road: 3, trail: 2, track: 1 };
  for (const L of lines.slice().sort((a, b) => (routeRank[b.kind] || 9) - (routeRank[a.kind] || 9))) rasterLine(L.kind === 'river' ? water : road, L);
  // Rail on its own grid too: rail keeps a gentle grade, so hills stay clear of it; roads ride over them.
  for (const L of lines) if (L.kind === 'rail') for (const p of L.pts) { const i = Math.round((p[0] - x0) / cell), j = Math.round((p[1] - z0) / cell); if (i >= 0 && j >= 0 && i < W && j < H) railG[j * W + i] = 1; }
  for (const l of lots) { const [a, b, c, d] = l.rect; for (let j = Math.max(0, Math.ceil((b - z0) / cell)); j <= Math.min(H - 1, Math.floor((d - z0) / cell)); j++) for (let i = Math.max(0, Math.ceil((a - x0) / cell)); i <= Math.min(W - 1, Math.floor((c - x0) / cell)); i++) lotG[j * W + i] = 1; }
  // Town grade: each town's flat ground covers its plat; height eases out over 12 m.
  // The flat town grade covers the rows a town uses (from its first lot, less a margin, to its track bed), so
  // the unused ground behind a one-row town is country, and climbs into a hill as the baseline's does.
  // A planned layout (the frontier sample) gives its graded pads directly, in tiles; a region's come from its towns.
  const pads = layout.padRects ?? padRects(layout, lots);
  const towns = layout.padRects ? pads.map((r, k) => ({ k, cx: (r[0] + r[2]) / 2 * TILE_M, cz: (r[1] + r[3]) / 2 * TILE_M, rect: r })) : layout.all.map((t, k) => ({ k, t, cx: (t.origin[0] + SITE_MID[0]) * TILE_M, cz: (t.origin[1] + SITE_MID[1]) * TILE_M, rect: pads[k] }));
  for (const T of towns) { const [a, b, c, d] = T.rect.map(v => v * TILE_M); for (let j = Math.max(0, Math.ceil((b - z0) / cell)); j <= Math.min(H - 1, Math.floor((d - z0) / cell)); j++) for (let i = Math.max(0, Math.ceil((a - x0) / cell)); i <= Math.min(W - 1, Math.floor((c - x0) / cell)); i++) plat[j * W + i] = T.k; }
  const ew = edt(water, W, H), er = edt(road, W, H), el = edt(lotG, W, H), ep = edt(plat, W, H), eR = edt(railG, W, H);

  // Base land: low rolling meadow, hills toward the edges of the region (forest country), ridges beyond.
  const bx = [x0, x1], bz = [z0, z1], edgeRun = 3 * SITE_U * TILE_M * 0.55;
  // A planned layout (the frontier sample) brings its own seeded land, the one its drainage was planned on.
  const base = layout.baseLand || ((x, z) => {
    const edge = Math.min(x - bx[0], bx[1] - x, z - bz[0], bz[1] - z);
    const rise = soft(1 - edge / edgeRun);
    return 0.55 + 1.3 * fbm(x / 70, z / 70, seed) + 0.5 * fbm(x / 23, z / 23, seed + 7) + rise * (4 + 9 * fbm(x / 40, z / 40, seed + 13)) + rise * rise * 6;
  });
  const gradeOf = new Float64Array(towns.length);
  // Benches: each row of occupied sites sits 1.2 m above the row nearer the camera, so the land steps up away from the
  // viewer as the baseline's valley does, and each river between rows runs below a real bank on its far side.
  const rowsJ = layout.all.map(t => Math.round(t.origin[1] / SITE_V)), steps = [];
  for (let j = Math.min(...rowsJ) + 1; j <= Math.max(...rowsJ); j++) steps.push((SITE_V * j - 1.9) * TILE_M);
  const bench = z => steps.reduce((h, zb) => h + 1.2 * soft((zb - z) / 12 + 0.5), 0);
  for (const T of towns) gradeOf[T.k] = layout.padLevels?.[T.k] ?? Math.max(0.6, 0.55 + 0.6 * fbm(T.cx / 70, T.cz / 70, seed) + 0.25) + bench(T.cz);
  const data = new Float32Array(N * CHANNELS);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, x = X(i), z = Z(j);
    // Water: signed distance to the river's edge, banks by bend side.
    let d = -50, bar = 0, cut = 0, shelf = 0.6, flow = -0.3;
    if (ew.I[k] >= 0) {
      const f = feats[ew.I[k]], dc = Math.sqrt(ew.D[k]) * cell;
      const wob = (fbm(x / 9, z / 9, seed + 3) - 0.5) * 1.1;
      d = f.half + wob - dc;
      const side = Math.sign(f.tx * (z - f.z) - f.tz * (x - f.x)) || 1, bend = clamp(f.curv * 9 * side, -1, 1);
      cut = clamp(bend) * 0.9 + 0.25 * fbm(x / 14, z / 14, seed + 5); bar = clamp(-bend) * 0.9 + 0.2 * fbm(x / 17, z / 17, seed + 6);
      shelf = 0.45 + 0.9 * bar - 0.25 * cut + 0.3 * fbm(x / 11, z / 11, seed + 8);
      flow = Math.atan2(f.tz, f.tx);
      // islands (a planned layout's): land inside each ellipse, water distance measured to its shore
      for (const I of layout.islands || []) { const ex = (x - I.at[0]) / I.r[0], ez = (z - I.at[1]) / I.r[1], q = Math.hypot(ex, ez); d = Math.min(d, (q - 1) * Math.min(I.r[0], I.r[1]) + wob * 0.5); }
    }
    const rd = er.I[k] >= 0 ? Math.max(0, Math.sqrt(er.D[k]) * cell - feats[er.I[k]].half) : 99;
    const lotD = el.I[k] >= 0 ? Math.sqrt(el.D[k]) * cell : 99;
    const pd = ep.I[k] >= 0 ? Math.sqrt(ep.D[k]) * cell : 99;
    let h = base(x, z) + bench(z);
    if (ep.I[k] >= 0) h = mix(gradeOf[ep.I[k]], h, soft(pd / 14));
    // Relief, as the baseline's valley: hills rise away from every plat, river and rail bed, so towns and rail
    // sit on valley floors and the country between them climbs into hills that shade themselves. Roads and
    // trails ride over the hills as rutted tracks, following the ground. Hills start 4 m out and reach full
    // height about 34 m out (3 to 14 m).
    { const railD = eR.I[k] >= 0 ? Math.sqrt(eR.D[k]) * cell : 99, vd = Math.min(pd, railD - 1.5, d < 0 ? -d : 0), rise = soft((vd - 4) / 30);
      if (rise > 0) h += rise * (3 + 9 * fbm(x / 95, z / 95, seed + 41) + 2 * fbm(x / 31, z / 31, seed + 43)); }
    // River valleys: land eases down toward the water instead of standing as a cliff over it, so a river
    // through the edge hills runs in a valley (smooth min with a cap that rises away from the bank).
    // A town's plat keeps its grade (it is never cut down by a river's valley).
    if (ew.I[k] >= 0) { const away = Math.max(0, -d - 2), cap = WATER_LEVEL + 1.05 + 0.2 * away + 0.004 * away * away, kk = 1.5, hh = clamp(0.5 + 0.5 * (cap - h) / kk), keep = 1 - soft(pd / 8); h = mix(mix(cap, h, hh) - kk * hh * (1 - hh), h, keep); }
    // Banks with real height: dry land stands at least ~0.9 m over the water near a river, so the
    // camera's angle hides the near shallows behind the bank lip.
    const dryNear = Math.max(h, WATER_LEVEL + 0.95 + 0.25 * fbm(x / 6, z / 6, seed + 9));
    if (d > 0) h = WATER_LEVEL - 0.03 - (0.35 + 1.25 * soft(d / Math.max(0.6, shelf * 2.2)));
    else { const reach = 1.1 + 2.2 * bar - 0.75 * cut; h = mix(WATER_LEVEL - 0.03, mix(dryNear, h, soft((-d - 6) / 10)), soft(-d / Math.max(0.35, reach))); }
    // A ford (the baker's): a shallow gravel bed across the river along the trail, and banks graded down
    // to it at about 1 in 7 so wheel ruts run from one bank into the water and up the other.
    let ford = 0;
    for (const F of fords) {
      const dc = Math.hypot(x - F.c.at[0], z - F.c.at[1]); if (dc > F.half + 14) continue;
      let fl = 1e9; for (const q of F.pts) fl = Math.min(fl, Math.hypot(x - q[0], z - q[1]));
      const bed = (1 - soft((fl - 1.22) / 0.58)) * (1 - soft((dc - (F.half + 3)) / 2.5)), grade = (1 - soft((fl - 1.6) / 2.4)) * (1 - soft((dc - (F.half + 9)) / 4));
      if (d > 0) h = mix(h, WATER_LEVEL - 0.085 + 0.035 * (fbm(x / 3, z / 3, seed + 31) - 0.5), Math.max(bed, grade * 0.8));
      else h = mix(h, Math.min(h, WATER_LEVEL - 0.03 + -d * 0.14), grade);
      ford = Math.max(ford, bed);
    }
    const o = k * CHANNELS;
    data[o] = h; data[o + 1] = d; data[o + 2] = rd; data[o + 3] = lotD; data[o + 4] = clamp(bar); data[o + 5] = clamp(cut); data[o + 6] = shelf; data[o + 7] = ford; data[o + 8] = flow;
  }
  // Route formation (routeFormation): every rail line and road gets a level profile, and the ground is graded to it:
  // flat over its formation's half width, then 1 in 2 side slopes, so a line runs on an embankment over hollows and in
  // a cut through rises. Where two lines' grading meets, the nearer line's formation wins, and rail wins over a road. Water and its banks are
  // left to the bridges.
  const hAt = (x, z, c = 0) => { const a = clamp((x - x0) / cell, 0, W - 1.001), b = clamp((z - z0) / cell, 0, H - 1.001), i = Math.floor(a), j = Math.floor(b), fa = a - i, fb = b - j, q = (j * W + i) * CHANNELS + c; return mix(mix(data[q], data[q + CHANNELS], fa), mix(data[q + W * CHANNELS], data[q + (W + 1) * CHANNELS], fa), fb); };
  // How far (x, z) lies inside its pad (pad index q), in meters. A road that only clips a pad's outer meter is not
  // pinned to the pad there, and may grade that strip within its own flat band (round 7: tools' tl-cos|tl-memory
  // clipped the tl-cos homestead pad's corner by 0.7 m, was pinned to it and climbed 13.6% to the shared bridge).
  const PAD_RIM = 1;
  const padInset = (x, z, q) => { const [a, b, c, d] = pads[q].map(v => v * TILE_M); return Math.min(x - a, c - x, z - b, d - z); };
  // rim: false at a road's own ends (within 12 m), where it enters its town's pad and keeps the whole pad's level
  const onPad = (x, z, rim = true) => { const i = Math.round((x - x0) / cell), j = Math.round((z - z0) / cell); if (i < 0 || j < 0 || i >= W || j >= H) return false; const q = plat[j * W + i]; return q >= 0 && (!rim || padInset(x, z, q) >= PAD_RIM); };
  const routes = routeFormation(lines, net.stations, hAt, onPad);
  // Roads first, then rail: rail's bed wins where the two meet (a road crossing the rail meets it at the rail's level).
  // Between them, the road bridges' approaches (roadApproaches), so a rail bed beside a bridge still wins.
  const embG = new Float32Array(N), graded = [];
  for (const kind of ['road', 'approaches', 'rail', 'crossings']) {
    if (kind === 'approaches') { roadApproaches(); continue; }
    if (kind === 'crossings') { levelCrossingGrade(); continue; }
    const flatPts = [], fIdx = new Int32Array(N).fill(-1);
    for (const r of routes) if (r.kind === kind) { const s = [0]; for (let k = 1; k < r.pts.length; k++) s.push(s[k - 1] + Math.hypot(r.pts[k][0] - r.pts[k - 1][0], r.pts[k][1] - r.pts[k - 1][1])); r.pts.forEach((p, k) => { const i = Math.round((p[0] - x0) / cell), j = Math.round((p[1] - z0) / cell); flatPts.push([p[0], p[1], r.f[k], r.flat, s[k] > 12 && s.at(-1) - s[k] > 12]); if (i >= 0 && j >= 0 && i < W && j < H) fIdx[j * W + i] = flatPts.length - 1; }); }
    if (!flatPts.length) continue;
    const eF = edt(fIdx, W, H), reach = RAIL_FLAT + 14;
    for (let k = 0; k < N; k++) {
      if (eF.I[k] < 0 || Math.sqrt(eF.D[k]) * cell > reach + 2) continue;
      const i = k % W, j = (k - i) / W, x = X(i), z = Z(j), o = k * CHANNELS, d = data[o + 1];
      if (kind === 'road' && plat[k] >= 0 && padInset(x, z, plat[k]) >= PAD_RIM) continue; // a road never regrades a town's or cabin's pad, except its outer meter (below)
      // the nearest formation point among the route points near this cell (the grid seed is the nearest node, not point)
      let f = 0, flat = RAIL_FLAT, best = Infinity, mid = false;
      for (let q = Math.max(0, eF.I[k] - 3); q <= Math.min(flatPts.length - 1, eF.I[k] + 3); q++) { const r = flatPts[q], dd = Math.hypot(x - r[0], z - r[1]); if (dd < best) { best = dd; f = r[2]; flat = r[3]; mid = r[4]; } }
      if (kind === 'rail' && embG[k] > 0.5 && best > flat + 0.3) continue; // a rail bed's side slope leaves a road bridge's approach fill alone
      if (kind === 'road' && plat[k] >= 0 && (best > flat || !mid || Math.sqrt(el.D[k]) * cell < PAD_RIM)) continue; // a pad's outer meter: only under the road itself, away from its ends and a meter clear of any lot
      const slope = Math.max(0, best - flat) * 0.5, keep = soft((-d - 0.5) / 1.5);
      data[o] = mix(data[o], clamp(data[o], f - slope, f + slope), keep);
    }
  }
  // Level crossings (Joshua's round 6 item B4): the road's ground rises to the rail heads under the plank crossing
  // (drawn by the scene), so the road meets it level, then runs within the road grade of it beyond; ground beside the
  // road eases back over 1.5 m.
  function levelCrossingGrade() {
    const railF = routes.filter(r => r.kind === 'rail');
    const Cs = levelCrossings(lines).map(C => {
      // the crossed rail's formation at the crossing, interpolated on its nearest segment (as the scene sets the planks)
      let rf = 0, bd = Infinity;
      for (const r of railF.filter(r => r.id === C.rail)) for (let k = 1; k < r.pts.length; k++) {
        const a = r.pts[k - 1], b = r.pts[k], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((C.at[0] - a[0]) * dx + (C.at[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(C.at[0] - a[0] - t * dx, C.at[1] - a[1] - t * dz);
        if (d < bd) { bd = d; rf = mix(r.f[k - 1], r.f[k], t); }
      }
      // a road bridge just past the crossing: on its side the approach grading (deck level, spill slope) stands
      const [ux, uz] = C.roadDir, br = net.crossings.find(c => c.kind === 'road' && c.line === C.line && Math.hypot(c.at[0] - C.at[0], c.at[1] - C.at[1]) < 30);
      graded.push({ id: C.id, top: +(rf + RAIL_TOP).toFixed(3), d: +bd.toFixed(2) });
      return { ...C, top: rf + RAIL_TOP, R: C.wide + RAIL_TOP / 0.06 + 4, brSide: br ? Math.sign((br.at[0] - C.at[0]) * ux + (br.at[1] - C.at[1]) * uz) : 0 };
    });
    const lotsM = (lots || []).map(l => l.rect);
    const local = (C, x, z) => { const dx = x - C.at[0], dz = z - C.at[1], [ux, uz] = C.roadDir, [rx, rz] = C.railDir; return { dx, dz, along: dx * ux + dz * uz, across: Math.abs(-dx * uz + dz * ux), dRail: Math.abs(-dx * rz + dz * rx), alongRail: Math.abs(dx * rx + dz * rz) }; };
    const under = (C, q) => q.alongRail <= C.len / 2 && q.dRail <= C.wide;
    const cells = (C, fn) => {
      const i0 = Math.max(0, Math.floor((C.at[0] - C.R - x0) / cell)), i1 = Math.min(W - 1, Math.ceil((C.at[0] + C.R - x0) / cell)), j0 = Math.max(0, Math.floor((C.at[1] - C.R - z0) / cell)), j1 = Math.min(H - 1, Math.ceil((C.at[1] + C.R - z0) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * W + i, x = X(i), z = Z(j), q = local(C, x, z); if (data[k * CHANNELS + 1] > -0.5 || Math.hypot(q.dx, q.dz) > C.R) continue; fn(k, x, z, q); }
    };
    // first every panel's footprint
    for (const C of Cs) cells(C, (k, x, z, q) => {
      const o = k * CHANNELS;
      // under the planks the ground comes up to just below them, so the 1.5 m grid meets their edge at their height
      // (the rails, ties and bed stand on the rail's formation, not on this ground, and the planks hide it); over the
      // track itself only within the route's width and well inside the panel's ends, so no raised ground shows on the
      // bed past them
      if (q.dRail < 1.6) { if (q.alongRail <= Math.max(0.75, C.len / 2 - 0.75) && q.across <= C.half + 0.5) data[o] = Math.max(data[o], C.top - (q.dRail < 1.1 ? 0.04 : 0.02)); return; }
      if (under(C, q)) data[o] = Math.max(data[o], C.top - 0.02);
    });
    // then each route's corridor past its planks: graded to their height, then within 6% of it (up or down) beyond
    // their edge, gentler than the road grade so the 1.5 m grid's diagonals stay under 10%; never inside another
    // crossing's panel, nor on a bridge approach beside the crossing
    const CROSSING_GRADE = 0.06;
    for (const C of Cs) cells(C, (k, x, z, q) => {
      if (q.dRail < 1.6 || under(C, q) || q.across > C.half + 1.5) return;
      if (C.brSide && embG[k] > 0.5 && Math.sign(q.along) === C.brSide) return;
      if (Cs.some(D => D !== C && under(D, local(D, x, z)))) return;
      if (lotsM.some(r => x > r[0] - 0.75 && x < r[2] + 0.75 && z > r[1] - 0.75 && z < r[3] + 0.75)) return; // a building's lot keeps its pad
      const o = k * CHANNELS, run = Math.max(0, q.dRail - C.wide) * CROSSING_GRADE, w = 1 - soft((q.across - C.half) / 1.5);
      data[o] = mix(data[o], clamp(data[o], C.top - 0.02 - run, C.top - 0.02 + run), w);
    });
  }
  // Road bridge approaches (Joshua's round 6 item B3): an embankment, not a cut bank. The road runs level to the
  // abutment (spillRun back from the water) at the deck's height, then the fill slopes straight down under the deck end
  // to the waterline at 1 in 2 (a spill slope); its sides fall at 1 in 3 to the natural ground. Whatever is regraded is marked (embG) and drawn as grassy
  // fill, without the dark bank face. Water is left alone.
  function roadApproaches() {
    for (const c of net.crossings.filter(c => c.kind === 'road')) {
      const r = routes.find(r => r.id === c.line); if (!r) continue;
      const P = r.pts, sp = roadBridgeSpan(c, P, r.f, (x, z) => hAt(x, z, 1), pads.map(q => q.map(v => v * TILE_M)), lines.filter(l => l.kind === 'rail').flatMap(l => l.pts)), [ux, uz] = sp.u, { lev, S, e, ab } = sp, flat = r.flat, reachB = 14;
      // the formation at a distance along the bridge's axis: the road point that far from the crossing along the road
      // (by arc length; one segment's spacing near the crossing, 0.65 m in ada, read it up to 7 points too far out)
      const arc = [0]; for (let k = 1; k < P.length; k++) arc.push(arc[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
      const fAt = along => { const v = arc[c.index] + along; let k = 1; while (k < P.length - 1 && arc[k] < v) k++; const t = clamp((v - arc[k - 1]) / ((arc[k] - arc[k - 1]) || 1)); return mix(r.f[k - 1], r.f[k], t); };
      // along the line: the road's formation out past the abutments, the spill slope from each abutment to the
      // water's edge, the waterline between the edges (only bank cells beside the channel are there)
      // past each abutment: the formation, with any hollow filled up to the lower of the deck and the highest
      // formation farther out (within 12 m), so the approach never sags between the deck and what it meets
      const fill = t => { const sg = t < 0 ? -1 : 1; let far = -Infinity; for (let q = 0; q <= 12; q += 0.5) far = Math.max(far, fAt(t + sg * q)); return Math.max(fAt(t), Math.min(lev, far)); };
      const g0At = t => t <= ab[0] || t >= ab[1] ? fill(t) : t < e[0] ? WATER_LEVEL + (e[0] - t) * (lev - WATER_LEVEL) / S : t > e[1] ? WATER_LEVEL + (t - e[1]) * (lev - WATER_LEVEL) / S : WATER_LEVEL;
      const lo = ab[0] - BRIDGE_APPROACH, hi = ab[1] + BRIDGE_APPROACH, R = Math.max(-lo, hi) + 6;
      const i0 = Math.max(0, Math.floor((c.at[0] - R - x0) / cell)), i1 = Math.min(W - 1, Math.ceil((c.at[0] + R - x0) / cell)), j0 = Math.max(0, Math.floor((c.at[1] - R - z0) / cell)), j1 = Math.min(H - 1, Math.ceil((c.at[1] + R - z0) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * W + i, x = X(i), z = Z(j), along = (x - c.at[0]) * ux + (z - c.at[1]) * uz, across = -(x - c.at[0]) * uz + (z - c.at[1]) * ux;
        if (along < lo - 6 || along > hi + 6 || Math.abs(across) > reachB + 4 || plat[k] >= 0) continue;
        const o = k * CHANNELS, d = data[o + 1]; if (d > -0.05) continue;
        // ground nearer another route (a road joining near the bridge, a rail bed) keeps that route's grading
        const near = er.I[k] >= 0 ? feats[er.I[k]] : null; if (near && !c.on.includes(near.id) && Math.abs(across) > flat) continue;
        const g0 = g0At(along), s3 = Math.max(0, Math.abs(across) - flat) / 3;
        const w = (1 - soft((along < 0 ? lo - along : along - hi) / 6)) * (1 - soft((Math.abs(across) - reachB) / 4)), h0 = data[o], h1 = clamp(h0, g0 - s3, g0 + s3);
        data[o] = mix(h0, h1, w);
        if (Math.abs(h1 - h0) > 0.02 || Math.abs(across) < flat + 1) embG[k] = Math.max(embG[k], w);
      }
    }
  }
  // Horizon occlusion per grid cell (the baker's: eight directions, three reaches), sampled per pixel below.
  const occG = new Float32Array(N);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const h0 = data[(j * W + i) * CHANNELS]; let occ = 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) { let hz = 0; for (const r of [1, 2, 5]) { const ii = Math.min(W - 1, Math.max(0, i + di * r)), jj = Math.min(H - 1, Math.max(0, j + dj * r)); hz = Math.max(hz, (data[(jj * W + ii) * CHANNELS] - h0) / (r * cell * Math.hypot(di, dj))); } occ += Math.atan(hz) / 10; }
    occG[j * W + i] = occ;
  }
  const tGrid = Date.now();

  // Textures over the same rectangle, sampled from the grid bilinearly per pixel. The ground's color is the
  // baseline baker's recipe (work/modern/ground.mjs), run in the ground shader from these inputs, so close
  // ground keeps the baked valley's 4 cm detail over a whole region.
  //  fields (water, the baseline's own encoding): r = .5 + d/3.6, g = depth/1.3 m, b = ford.
  //  flow: rg = channel tangent (world xz), b = broad noise.
  //  landA: r = .5 + d/7.2 (water distance), g = .5 + s/16 (signed distance outside the nearest road's edge),
  //         b = lot distance/8, a = (height above the row's bench + 2)/32.
  //  landB: r = distance from the nearest road's centerline/6, g = its wheel lane/9, b = bar, a = cut.
  //  landC: r = horizon occlusion (1 - occ*.74, the baker's), g = shelf/2, b = ford, a = bridge approach fill (embG).
  const samp = (x, z, c) => {
    const a = clamp((x - x0) / cell, 0, W - 1.001), b = clamp((z - z0) / cell, 0, H - 1.001), i = Math.floor(a), j = Math.floor(b), fa = a - i, fb = b - j, p = (j * W + i) * CHANNELS + c;
    return mix(mix(data[p], data[p + CHANNELS], fa), mix(data[p + W * CHANNELS], data[p + (W + 1) * CHANNELS], fa), fb);
  };
  const sampG = (arr, x, z) => {
    const a = clamp((x - x0) / cell, 0, W - 1.001), b = clamp((z - z0) / cell, 0, H - 1.001), i = Math.floor(a), j = Math.floor(b), fa = a - i, fb = b - j, p = j * W + i;
    return mix(mix(arr[p], arr[p + 1], fa), mix(arr[p + W], arr[p + W + 1], fa), fb);
  };
  const fields = new Uint8Array(tex * tex * 4), flowTex = new Uint8Array(tex * tex * 4), landA = new Uint8Array(tex * tex * 4), landB = new Uint8Array(tex * tex * 4), landC = new Uint8Array(tex * tex * 4);
  const flip = t => Math.round(255 * clamp(t));
  for (let j = 0; j < tex; j++) for (let i = 0; i < tex; i++) {
    const x = x0 + (i + 0.5) / tex * (x1 - x0), z = z0 + (j + 0.5) / tex * (z1 - z0), p = (j * tex + i) * 4;
    const h = samp(x, z, 0), d = samp(x, z, 1), lotD = samp(x, z, 3), bar = samp(x, z, 4), cut = samp(x, z, 5), shelf = samp(x, z, 6), ford = samp(x, z, 7);
    // The nearest road feature, by the grid node nearest this pixel; exact distance from its centerline.
    // The nearest road feature among the 3 by 3 grid nodes around this pixel, by its distance from the
    // line through it (a line's first and last points also end it).
    const gi = Math.min(W - 1, Math.max(0, Math.round((x - x0) / cell))), gj = Math.min(H - 1, Math.max(0, Math.round((z - z0) / cell)));
    let lat = 6, signed = 7.9, lane = 0.06, best = Infinity;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = gi + di, jj = gj + dj; if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
      const fi = er.I[jj * W + ii]; if (fi < 0) continue;
      const f = feats[fi], ax = x - f.x, az = z - f.z, along = ax * f.tx + az * f.tz, perp = Math.abs(-ax * f.tz + az * f.tx);
      const dl = f.end && along * f.end > 0 ? Math.hypot(perp, along) : perp, sg = dl - f.half;
      if (sg < best) { best = sg; lat = dl; signed = sg; lane = f.lane; }
    }
    fields[p] = flip(0.5 + d / 3.6); fields[p + 1] = flip((WATER_LEVEL - h) / 1.3); fields[p + 2] = flip(ford); fields[p + 3] = 255;
    const th = samp(x, z, 8); flowTex[p] = flip(Math.cos(th) * 0.5 + 0.5); flowTex[p + 1] = flip(Math.sin(th) * 0.5 + 0.5); flowTex[p + 2] = flip(fbm(x / 26, z / 26, seed + 21)); flowTex[p + 3] = 255;
    landA[p] = flip(0.5 + d / 7.2); landA[p + 1] = flip(0.5 + signed / 16); landA[p + 2] = flip(lotD / 8); landA[p + 3] = flip(((h - bench(z)) * 0.55 + 2) / 32); // height above its row's bench: the baseline paints rock by relief, not by altitude; scaled by the relief ratio (region about 10 m, baseline 5.5 m) so rock covers as much
    landB[p] = flip(lat / 6); landB[p + 1] = flip(lane / 9); landB[p + 2] = flip(bar); landB[p + 3] = flip(cut);
    landC[p] = flip(1 - sampG(occG, x, z) * 0.74); landC[p + 1] = flip(shelf / 2); landC[p + 2] = flip(ford); landC[p + 3] = flip(sampG(embG, x, z));
  }
  const tTex = Date.now();
  return { version: GEN_VERSION, x0, z0, x1, z1, cell, W, H, data, routes: routes.map(r => ({ id: r.id, f: Array.from(r.f) })), levels: graded, tex, fields, flow: flowTex, landA, landB, landC, timings: { gridMs: tGrid - t0, textureMs: tTex - tGrid, totalMs: tTex - t0 } };
}

// Cache key: everything that shapes the land, and nothing else.
export function terrainKey(layout) {
  const shape = JSON.stringify({ v: GEN_VERSION, p: layout.platVersion, s: layout.seed, b: layout.bounds, l: regionLines(layout).map(l => [l.id, l.half, l.pts.length, l.pts[0], l.pts.at(-1)]), lots: regionLots(layout).map(l => l.rect) });
  let h = 2166136261; for (let i = 0; i < shape.length; i++) h = Math.imul(h ^ shape.charCodeAt(i), 16777619);
  return `${layout.region}:${(h >>> 0).toString(36)}:${shape.length}`;
}
