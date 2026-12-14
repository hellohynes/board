// Region terrain, generated from the region layout and its seed (decision 4). Deterministic: the same
// layout and seed give the same bytes on every visit, so the page caches the result in IndexedDB.
// Output follows the baseline's ground.bin channels so its dressing code reads it unchanged:
//   0 height (m), 1 signed water distance (m, + inside water), 2 road distance (m, 0 on a road),
//   3 lot distance (m, 0 on a building lot), 4 bar (gentle bank), 5 cut (steep bank), 6 shelf, 7 ford (unused: 0),
//   8 flow angle (radians, world xz).
// Plus three RGBA textures over the same rectangle: ground color (AO and contact shade baked in),
// water fields (r = .5 + d/3.6, g = depth fraction, b = submerged-rock mask), flow (rg = tangent, b = broad noise).
import { PLAT, TILE_M, LOTS, streetEnds } from './region.js';
export const GEN_VERSION = 'terrain-2';
export const WATER_LEVEL = -0.34;
export const CHANNELS = 9;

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

// Every drawn line in meters: rivers, streets, trails, roads, rails, cabin tracks. Shared with the scene.
export function regionLines(layout) {
  const n = layout.network, lines = [];
  for (const r of n.rivers) lines.push({ id: r.id, kind: 'river', half: r.halfWidth * TILE_M, pts: smoothLine(toM(r.line), 2) });
  for (const t of n.trails) lines.push({ id: t.id, kind: 'trail', half: 1.15, pts: roundCorners(toM(t.line), 7) });
  for (const t of n.roads) if (t.kind === 'road') lines.push({ id: t.id, kind: 'road', half: 1.75, pts: roundCorners(toM(t.line), 9) });
  for (const t of n.rails) lines.push({ id: t.id, kind: 'rail', half: 1.5, pts: roundCorners(toM(t.line), 14) });
  for (const t of layout.all) {
    const [w, e] = streetEnds(t), O = t.origin;
    if (t.kind === 'town' || t.kind === 'seat') {
      const usesTwo = t.kind === 'seat' || [...t.units].some(u => u.row === 's2');
      lines.push({ id: `street1:${t.id}`, kind: 'street', half: 0.5 * 4.5 * TILE_M - 0.6, pts: densify(toM([w, e]), 1) });
      if (usesTwo) lines.push({ id: `street2:${t.id}`, kind: 'street', half: 0.5 * 4.5 * TILE_M - 0.6, pts: densify(toM([[w[0], O[1] + 7.25], [e[0], O[1] + 7.25]]), 1) });
      if (t.stage !== 'camp') lines.push({ id: `siding:${t.id}`, kind: 'rail', half: 1.5, pts: densify(toM([[O[0] - 2, O[1] + PLAT.track], [O[0] + 26, O[1] + PLAT.track]]), 1) });
    } else {
      // A cabin or homestead: a worn track from both trail ends to its door.
      lines.push({ id: `track:${t.id}`, kind: 'track', half: 0.95, pts: roundCorners(toM([w, [O[0] + 4, O[1] + 13.75], [O[0] + 4, O[1] + 11.5]]), 3) });
      lines.push({ id: `track2:${t.id}`, kind: 'track', half: 0.95, pts: densify(toM([[O[0] + 4, O[1] + 13.75], e]), 1) });
    }
  }
  return lines;
}
// Building ground per town: units, tents, seat institutions (meters, [x0, z0, x1, z1]).
export function regionLots(layout) {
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
  const lines = regionLines(layout), lots = regionLots(layout);

  // Feature rasters. Each feature point keeps its own record (line, tangent, curvature) by index.
  const feats = [];
  function rasterLine(grid, L) {
    for (let k = 0; k < L.pts.length; k++) {
      const p = L.pts[k], q = L.pts[Math.min(k + 1, L.pts.length - 1)], o = L.pts[Math.max(k - 1, 0)];
      const i = Math.round((p[0] - x0) / cell), j = Math.round((p[1] - z0) / cell);
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      const tx = q[0] - o[0], tz = q[1] - o[1], tl = Math.hypot(tx, tz) || 1;
      const a2 = Math.atan2(q[1] - p[1], q[0] - p[0]), a1 = Math.atan2(p[1] - o[1], p[0] - o[0]);
      let curv = a2 - a1; if (curv > Math.PI) curv -= 2 * Math.PI; if (curv < -Math.PI) curv += 2 * Math.PI;
      feats.push({ x: p[0], z: p[1], tx: tx / tl, tz: tz / tl, curv, half: L.half, kind: L.kind });
      grid[j * W + i] = feats.length - 1;
    }
  }
  const water = new Int32Array(N).fill(-1), road = new Int32Array(N).fill(-1), lotG = new Int32Array(N).fill(-1), plat = new Int32Array(N).fill(-1);
  for (const L of lines) rasterLine(L.kind === 'river' ? water : road, L);
  for (const l of lots) { const [a, b, c, d] = l.rect; for (let j = Math.max(0, Math.ceil((b - z0) / cell)); j <= Math.min(H - 1, Math.floor((d - z0) / cell)); j++) for (let i = Math.max(0, Math.ceil((a - x0) / cell)); i <= Math.min(W - 1, Math.floor((c - x0) / cell)); i++) lotG[j * W + i] = 1; }
  // Town grade: each town's flat ground covers its plat; height eases out over 12 m.
  const towns = layout.all.map((t, k) => ({ k, t, cx: (t.origin[0] + 12) * TILE_M, cz: (t.origin[1] + 12) * TILE_M, rect: t.kind === 'town' || t.kind === 'seat' ? [t.origin[0] + 1.5, t.origin[1] + 1, t.origin[0] + 22.5, t.origin[1] + 20.4] : [t.origin[0] + 1.5, t.origin[1] + 8.5, t.origin[0] + 8, t.origin[1] + 15.5] }));
  for (const T of towns) { const [a, b, c, d] = T.rect.map(v => v * TILE_M); for (let j = Math.max(0, Math.ceil((b - z0) / cell)); j <= Math.min(H - 1, Math.floor((d - z0) / cell)); j++) for (let i = Math.max(0, Math.ceil((a - x0) / cell)); i <= Math.min(W - 1, Math.floor((c - x0) / cell)); i++) plat[j * W + i] = T.k; }
  const ew = edt(water, W, H), er = edt(road, W, H), el = edt(lotG, W, H), ep = edt(plat, W, H);

  // Base land: low rolling meadow, hills toward the edges of the region (forest country), ridges beyond.
  const bx = [x0, x1], bz = [z0, z1], edgeRun = 3 * 24 * TILE_M * 0.55;
  const base = (x, z) => {
    const edge = Math.min(x - bx[0], bx[1] - x, z - bz[0], bz[1] - z);
    const rise = soft(1 - edge / edgeRun);
    return 0.55 + 1.3 * fbm(x / 70, z / 70, seed) + 0.5 * fbm(x / 23, z / 23, seed + 7) + rise * (4 + 9 * fbm(x / 40, z / 40, seed + 13)) + rise * rise * 6;
  };
  const gradeOf = new Float64Array(towns.length);
  for (const T of towns) gradeOf[T.k] = Math.max(0.6, 0.55 + 1.3 * fbm(T.cx / 70, T.cz / 70, seed) + 0.25);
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
    }
    const rd = er.I[k] >= 0 ? Math.max(0, Math.sqrt(er.D[k]) * cell - feats[er.I[k]].half) : 99;
    const lotD = el.I[k] >= 0 ? Math.sqrt(el.D[k]) * cell : 99;
    const pd = ep.I[k] >= 0 ? Math.sqrt(ep.D[k]) * cell : 99;
    let h = base(x, z);
    if (ep.I[k] >= 0) h = mix(gradeOf[ep.I[k]], h, soft(pd / 14));
    // River valleys: land eases down toward the water instead of standing as a cliff over it, so a river
    // through the edge hills runs in a valley (smooth min with a cap that rises away from the bank).
    if (ew.I[k] >= 0) { const away = Math.max(0, -d - 2), cap = WATER_LEVEL + 1.05 + 0.2 * away + 0.004 * away * away, kk = 1.5, hh = clamp(0.5 + 0.5 * (cap - h) / kk); h = mix(cap, h, hh) - kk * hh * (1 - hh); }
    // Banks with real height: dry land stands at least ~0.9 m over the water near a river, so the
    // camera's angle hides the near shallows behind the bank lip.
    const dryNear = Math.max(h, WATER_LEVEL + 0.95 + 0.25 * fbm(x / 6, z / 6, seed + 9));
    if (d > 0) h = WATER_LEVEL - 0.03 - (0.35 + 1.25 * soft(d / Math.max(0.6, shelf * 2.2)));
    else { const reach = 1.1 + 2.2 * bar - 0.75 * cut; h = mix(WATER_LEVEL - 0.03, mix(dryNear, h, soft((-d - 6) / 10)), soft(-d / Math.max(0.35, reach))); }
    // Roads ease the ground a little toward its local grade (no carving through rivers: bridges span them).
    const o = k * CHANNELS;
    data[o] = h; data[o + 1] = d; data[o + 2] = rd; data[o + 3] = lotD; data[o + 4] = clamp(bar); data[o + 5] = clamp(cut); data[o + 6] = shelf; data[o + 7] = 0; data[o + 8] = flow;
  }
  // Horizon occlusion per grid cell (four directions, three reaches), sampled by the texture pass.
  const occG = new Float32Array(N);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const h0 = data[(j * W + i) * CHANNELS]; let occ = 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { let hz = 0; for (const r of [1, 3, 7]) { const ii = Math.min(W - 1, Math.max(0, i + di * r)), jj = Math.min(H - 1, Math.max(0, j + dj * r)); hz = Math.max(hz, (data[(jj * W + ii) * CHANNELS] - h0) / (r * cell)); } occ += Math.atan(hz) / 6; }
    occG[j * W + i] = occ;
  }
  const tGrid = Date.now();

  // Textures: sample the grid bilinearly per pixel.
  const samp = (x, z, c) => {
    const a = clamp((x - x0) / cell, 0, W - 1.001), b = clamp((z - z0) / cell, 0, H - 1.001), i = Math.floor(a), j = Math.floor(b), fa = a - i, fb = b - j, p = (j * W + i) * CHANNELS + c;
    return mix(mix(data[p], data[p + CHANNELS], fa), mix(data[p + W * CHANNELS], data[p + (W + 1) * CHANNELS], fa), fb);
  };
  const color = new Uint8Array(tex * tex * 4), fields = new Uint8Array(tex * tex * 4), flowTex = new Uint8Array(tex * tex * 4);
  const flip = t => Math.round(255 * clamp(t));
  const blend = (a, b, t) => [mix(a[0], b[0], clamp(t)), mix(a[1], b[1], clamp(t)), mix(a[2], b[2], clamp(t))];
  for (let j = 0; j < tex; j++) for (let i = 0; i < tex; i++) {
    const x = x0 + (i + 0.5) / tex * (x1 - x0), z = z0 + (j + 0.5) / tex * (z1 - z0), p = (j * tex + i) * 4;
    const h = samp(x, z, 0), d = samp(x, z, 1), rd = samp(x, z, 2), lotD = samp(x, z, 3), bar = samp(x, z, 4), cut = samp(x, z, 5), shelf = samp(x, z, 6);
    const broad = fbm(x / 26, z / 26, seed + 21), tuft = noise(x / 3.1, z / 3.1, seed + 22), rough = noise(x / 1.3, z / 1.3, seed + 23), meadow = fbm(x / 55, z / 55, seed + 24, 3), grain = lattice(i, j, seed + 25);
    let rgb = blend([51, 78, 38], [146, 144, 72], soft(0.41 * broad + 0.59 * meadow));
    rgb = blend(rgb, [69, 106, 50], tuft * 0.36);
    rgb = blend(rgb, [143, 128, 74], soft((tuft * 0.55 + meadow * 0.45 - 0.62) * 4) * 0.7);
    const ridgeBand = 0.5 + 0.5 * Math.sin(x * 0.47 + z * 0.19 + h * 3.7 + rough * 0.9);
    rgb = blend(rgb, blend([84, 92, 88], [139, 137, 117], 0.48 * rough + 0.34 * broad + 0.18 * ridgeBand), soft((h - 5.5) / 6) * (0.72 + 0.28 * ridgeBand));
    // Shore: sand on bars, eroded earth on cuts, gradual into grass.
    const sand = soft((d + bar * 1.6 + 0.4 * tuft) / 1.1);
    rgb = blend(rgb, blend([160, 137, 94], [206, 188, 133], rough), sand * (0.4 + 0.6 * bar));
    rgb = blend(rgb, [104, 85, 65], soft((d + 0.9) / 0.9) * cut * 0.9);
    // Dirt: roads, lot aprons, worn edges. Gradual grass edges: a wide, noisy falloff, never a hard line.
    const scatter = (tuft - 0.5) * 1.0 + (rough - 0.5) * 0.5;
    const trail = 1 - soft((rd + 0.15 + scatter * 0.9) / 1.6);
    const apron = (1 - soft((lotD + 0.2 - 0.9 * tuft) / 1.9)) * (0.6 + 0.4 * rough);
    const dirt = blend([107, 87, 64], [157, 131, 92], 0.38 * grain + 0.32 * rough + 0.30 * tuft);
    rgb = blend(rgb, dirt, Math.max(apron, trail));
    // Wheel ruts on roads, a darker pair of lines.
    if (rd < 0.4) rgb = blend(rgb, [85, 69, 51], (0.25 + 0.35 * tuft) * 0.4 * (1 - rd / 0.4));
    if (d > 0) rgb = blend(rgb, blend([102, 116, 100], [150, 151, 116], rough), soft(d / (shelf + 0.4)) * 0.7);
    // Ambient occlusion: horizon to the four sides plus contact shade at buildings.
    const occ = occG[Math.min(H - 1, Math.round((z - z0) / cell)) * W + Math.min(W - 1, Math.round((x - x0) / cell))];
    const contact = 0.5 * Math.exp(-lotD * 2.6) * (lotD > 0.02 ? 1 : 0.25);
    const fac = (0.84 + 0.15 * broad + 0.13 * rough + 0.10 * grain) * (1 - occ * 0.74) * (1 - contact * 0.6);
    color[p] = Math.min(255, rgb[0] * fac); color[p + 1] = Math.min(255, rgb[1] * fac); color[p + 2] = Math.min(255, rgb[2] * fac); color[p + 3] = 255;
    // Water fields; b marks submerged rocks (the scene places stones where b is high).
    fields[p] = flip(0.5 + d / 3.6); fields[p + 1] = flip(d / (shelf * 2.2 + 0.4)); fields[p + 2] = flip(d > 0.5 ? soft((noise(x / 1.7, z / 1.7, seed + 31) - 0.72) * 6) : 0); fields[p + 3] = 255;
    const th = samp(x, z, 8); flowTex[p] = flip(Math.cos(th) * 0.5 + 0.5); flowTex[p + 1] = flip(Math.sin(th) * 0.5 + 0.5); flowTex[p + 2] = flip(broad); flowTex[p + 3] = 255;
  }
  const tTex = Date.now();
  return { version: GEN_VERSION, x0, z0, x1, z1, cell, W, H, data, tex, color, fields, flow: flowTex, timings: { gridMs: tGrid - t0, textureMs: tTex - tGrid, totalMs: tTex - t0 } };
}

// Cache key: everything that shapes the land, and nothing else.
export function terrainKey(layout) {
  const shape = JSON.stringify({ v: GEN_VERSION, p: layout.platVersion, s: layout.seed, b: layout.bounds, l: regionLines(layout).map(l => [l.id, l.half, l.pts.length, l.pts[0], l.pts.at(-1)]), lots: regionLots(layout).map(l => l.rect) });
  let h = 2166136261; for (let i = 0; i < shape.length; i++) h = Math.imul(h ^ shape.charCodeAt(i), 16777619);
  return `${layout.region}:${(h >>> 0).toString(36)}:${shape.length}`;
}
