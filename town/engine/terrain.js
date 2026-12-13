// Terrain shapes: water, rivers and tailings are drawn by the engine from freeform outlines, not from tiles.
// An outline is a polygon in tiles. Its edge is roughened by noise at pixel resolution, and each pixel takes
// its color from a ramp by its distance to the shore (inside ramp for the material, outside ramp for the rim).
// Every ramp color is snapped to the palette, so no off-palette pixel can be painted.
// Corner tiles still draw small ground edges (lot to street); this module covers only shapes.
// Pure: works on a plain { data, width, height } RGBA buffer, so checks run it in Node.
import { toGround } from './iso.js';

// ---- palette snap
const hexRgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export function makeSnapper(paletteHexes) {
  const pal = paletteHexes.map(h => ({ h: h.toLowerCase(), c: hexRgb(h) }));
  return hex => {
    const [r, g, b] = hexRgb(hex);
    let best = null, bd = Infinity;
    for (const p of pal) { // "redmean" weighted distance: cheap and close to perceived difference
      const rm = (r + p.c[0]) / 2, dr = r - p.c[0], dg = g - p.c[1], db = b - p.c[2];
      const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
      if (d < bd) { bd = d; best = p.h; }
    }
    return best;
  };
}

// ---- ramps (file format: docs town-terrain-ramps 1.1.0, proposed). A ramp is a list of stops: up to toPx pixels
// from the shore, use color; an inside ramp's last stop may be null (everything deeper). 'inside' counts into the
// shape, 'outside' counts away from it. These gray placeholders match assets/terrain/ramps.json and are the fallback.
export const GRAY_RAMPS = {
  water: { side: 'inside', stops: [{ toPx: 2, color: '#9293a0' }, { toPx: 7, color: '#706e83' }, { toPx: 16, color: '#545168' }, { toPx: null, color: '#3b384b' }] },
  shore: { side: 'outside', stops: [{ toPx: 2, color: '#c2c3bc' }, { toPx: 5, color: '#bfbac0' }] },
  tailings: { side: 'inside', stops: [{ toPx: 2, color: '#776b88' }, { toPx: 6, color: '#9890a5' }, { toPx: null, color: '#bfbac0' }] },
  'tailings-rim': { side: 'outside', stops: [{ toPx: 2, color: '#5b5072' }] },
};
export function snapRamps(ramps, snap) {
  const out = {};
  for (const [k, r] of Object.entries(ramps)) out[k] = { side: r.side, stops: r.stops.map(s => ({ toPx: s.toPx ?? Infinity, color: snap(s.color), rgb: hexRgb(snap(s.color)) })) };
  return out;
}

// ---- noise (value noise, hashed lattice, 2 octaves): deterministic per seed
function hash2(x, y, seed) { let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const s = t => t * t * (3 - 2 * t), a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  const u = s(xf), v = s(yf);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v; // 0..1
}
export const fbm = (x, y, seed) => (vnoise(x, y, seed) - 0.5) * 1.0 + (vnoise(x * 2.1, y * 2.1, seed + 7) - 0.5) * 0.5;
export function seedOf(text) { let h = 2166136261; for (const ch of text) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

// ---- the shapes of one town. They stay inside zones the plat leaves free (river band, forest, mine edge),
// so the plat and every lot are unchanged.
export function townShapes(layout, townId) {
  const seed = seedOf(townId);
  const shapes = [];
  const uA = -8, uB = layout.uEnd + 8;
  // River: top shore keeps clear of the track (v 24), bottom shore wanders into the near forest.
  const top = [], bot = [];
  for (let u = uA; u <= uB; u += 1) {
    top.push([u, 24.45 + 0.22 * (fbm(u * 0.35, 1.5, seed) + 0.75)]);
    bot.push([u, 26.9 + 0.9 * (fbm(u * 0.22, 4.5, seed + 3) + 0.75)]);
  }
  shapes.push({ id: 'river', material: 'water', rim: 'shore', poly: [...top, ...bot.reverse()], rough: { amp: 0.09, freq: 2.6 }, seed });
  // Tailings: a fan spilling from the mine head toward the mine road, inside the mine edge (u < 8, v 6..10).
  const fan = [];
  for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2, r = 1 + 0.25 * fbm(Math.cos(a) * 2, Math.sin(a) * 2, seed + 11); fan.push([3.2 + Math.cos(a) * 2.4 * r, 8 + Math.sin(a) * 1.4 * r]); }
  shapes.push({ id: 'tailings', material: 'tailings', rim: 'tailings-rim', poly: fan, rough: { amp: 0.07, freq: 4 }, seed: seed + 5, clip: { u: [0, 7.8], v: [6.1, 9.9] } });
  // A pond in the far forest, placed by the town's seed.
  const pu = 10 + (seed % 7) * 3, pond = [];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; pond.push([pu + Math.cos(a) * 2.2, -1.6 + Math.sin(a) * 1.2]); }
  shapes.push({ id: 'pond', material: 'water', rim: 'shore', poly: pond, rough: { amp: 0.1, freq: 3 }, seed: seed + 9, clip: { u: [-6, uB], v: [-4, 1.9] } });
  return shapes;
}

// Signed distance in tiles from (u, v) to a polygon: negative inside. Edges are bucketed by tile column,
// so a query reads only the edges near it: the inside test casts a ray along +v, which meets only edges whose
// u span holds u, and the distance needs only edges within reach.
function prepare(poly) {
  const edges = poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
  const us = poly.map(p => p[0]), vs = poly.map(p => p[1]);
  const cols = new Map();
  for (const e of edges) {
    const a = Math.floor(Math.min(e[0][0], e[1][0])), b = Math.floor(Math.max(e[0][0], e[1][0]));
    for (let c = a; c <= b; c++) { if (!cols.has(c)) cols.set(c, []); cols.get(c).push(e); }
  }
  return { cols, box: { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) } };
}
function signedDist(P, u, v, reach) {
  let inside = false, best = Infinity;
  for (const [[ax, ay], [bx, by]] of P.cols.get(Math.floor(u)) || []) {
    if ((ax > u) !== (bx > u) && v < ay + ((u - ax) * (by - ay)) / (bx - ax)) inside = !inside;
  }
  for (let c = Math.floor(u - reach); c <= Math.floor(u + reach); c++) for (const [[ax, ay], [bx, by]] of P.cols.get(c) || []) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / L)) : 0;
    const ex = ax + t * dx - u, ey = ay + t * dy - v, d = ex * ex + ey * ey;
    if (d < best) best = d;
  }
  return inside ? -Math.sqrt(best) : Math.sqrt(best);
}

// Paint the shapes into an RGBA buffer whose pixel (0, 0) is world pixel (originX, originY).
// Distance is measured on the ground (1 tile = 32 px), so a band has the same ground width on every shore.
export function paintTerrain(img, originX, originY, shapes, ramps) {
  const stats = { painted: 0, byRamp: {} };
  const PX = 32;
  for (const sh of shapes) {
    const P = prepare(sh.poly);
    const inR = ramps[sh.material], outR = ramps[sh.rim];
    const reachPx = outR ? outR.stops[outR.stops.length - 1].toPx : 0;
    const m = reachPx / PX + sh.rough.amp + 0.2;
    const box = { u0: P.box.u0 - m, u1: P.box.u1 + m, v0: P.box.v0 - m, v1: P.box.v1 + m };
    // screen box of the ground box
    const xs = [32 * (box.u0 - box.v1), 32 * (box.u1 - box.v0)], ys = [16 * (box.u0 + box.v0), 16 * (box.u1 + box.v1)];
    const x0 = Math.max(0, Math.floor(xs[0] - originX)), x1 = Math.min(img.width, Math.ceil(xs[1] - originX));
    const y0 = Math.max(0, Math.floor(ys[0] - originY)), y1 = Math.min(img.height, Math.ceil(ys[1] - originY));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const [u, v] = toGround(x + originX + 0.5, y + originY + 0.5);
      if (u < box.u0 || u > box.u1 || v < box.v0 || v > box.v1) continue;
      if (sh.clip && (u < sh.clip.u[0] || u > sh.clip.u[1] || v < sh.clip.v[0] || v > sh.clip.v[1])) continue;
      const sd = signedDist(P, u, v, m) + sh.rough.amp * fbm(u * sh.rough.freq, v * sh.rough.freq, sh.seed) * 2;
      const dpx = sd * PX;
      let stop = null, key = null;
      if (dpx < 0 && inR) { stop = inR.stops.find(s => -dpx <= s.toPx); key = sh.material; }
      else if (dpx >= 0 && outR) { stop = outR.stops.find(s => dpx <= s.toPx); key = sh.rim; }
      if (!stop) continue;
      const i = (y * img.width + x) * 4;
      img.data[i] = stop.rgb[0]; img.data[i + 1] = stop.rgb[1]; img.data[i + 2] = stop.rgb[2]; img.data[i + 3] = 255;
      stats.painted++; stats.byRamp[key] = (stats.byRamp[key] || 0) + 1;
    }
  }
  return stats;
}
