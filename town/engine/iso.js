// Projection and draw order for the 2:1 grid.
// Tile (u, v): u runs along the street axis (+32,+16) px, v along the depth axis (-32,+16) px.

export const TILE_W = 64, TILE_H = 32;

// Screen pixel of the ground point (u, v), world origin at tile corner (0, 0).
// Positions are quantized to 1/16 tile, so a step along u is exactly (2, 1) px.
export function toScreen(u, v) {
  const qu = Math.round(u * 16) / 16, qv = Math.round(v * 16) / 16;
  return [Math.round(32 * (qu - qv)), Math.round(16 * (qu + qv))];
}

// Inverse: screen pixel to ground (u, v), for picking.
export function toGround(x, y) {
  const a = x / 32, b = y / 16;
  return [(a + b) / 2, (b - a) / 2];
}

// A is behind B when A lies wholly to the upper left (A.u1 <= B.u0) or upper right (A.v1 <= B.v0) of B.
export const behind = (a, b) => a.u1 <= b.u0 || a.v1 <= b.v0;

const overlap = (a, b) => a.sx0 < b.sx1 && b.sx0 < a.sx1 && a.sy0 < b.sy1 && b.sy0 < a.sy1;

// Sort drawables for the painter's pass. Each item: { id, u0, u1, v0, v1, sx0, sy0, sx1, sy1 } (ground box and screen rect).
// For every pair whose screen rects overlap, the one behind draws first; the rest keep (u1 + v1, v1, id) order.
export function depthSort(items) {
  const base = items.slice().sort((a, b) => (a.u1 + a.v1) - (b.u1 + b.v1) || a.v1 - b.v1 || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const n = base.length;
  const after = Array.from({ length: n }, () => []);
  const indeg = new Array(n).fill(0);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = base[i], b = base[j];
    if (!overlap(a, b)) continue;
    if (behind(a, b) && !behind(b, a)) { after[i].push(j); indeg[j]++; }
    else if (behind(b, a) && !behind(a, b)) { after[j].push(i); indeg[i]++; }
  }
  // Kahn's algorithm, always taking the lowest base index that is free, so the result is stable.
  const out = [], ready = [];
  for (let i = 0; i < n; i++) if (!indeg[i]) ready.push(i);
  while (ready.length) {
    ready.sort((x, y) => x - y);
    const i = ready.shift();
    out.push(base[i]);
    for (const j of after[i]) if (--indeg[j] === 0) ready.push(j);
  }
  if (out.length < n) for (let i = 0; i < n; i++) if (!out.includes(base[i])) out.push(base[i]); // a cycle: fall back to base order
  return out;
}
