// Traffic: one-way lanes cut into half-tile cells (1.5 m). A mover holds the cells under its footprint
// and steps into the next cell only after reserving it, so followers queue instead of overlapping
// (movement.md, "Keeping movers apart"). Pure: no scene, no clock. Units: meters and seconds.
export const CELL_M = 1.5;
// Speeds for 3 m tiles (3d-merge-plan.md step 3).
export const SPEED = { walker: 1.3, townsfolk: 1.1, runner: 2.6, wagon: 2.0, coach: 2.6, train: 12 };
export const LENGTH = { walker: 0.5, townsfolk: 0.5, runner: 0.5, wagon: 5.4, coach: 5.8, train: 22 };

export function makeLane(id, pts) {
  const chain = [0];
  for (let i = 1; i < pts.length; i++) chain.push(chain[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { id, pts, chain, length: chain.at(-1), cells: new Map() };
}
// Point and tangent at arc length s.
export function lanePoint(lane, s) {
  const { pts, chain } = lane; s = Math.max(0, Math.min(lane.length, s));
  let lo = 0, hi = chain.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (chain[m] > s) hi = m; else lo = m; }
  const [a, b] = [pts[lo], pts[hi]], len = chain[hi] - chain[lo] || 1, t = (s - chain[lo]) / len;
  return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx: (b[0] - a[0]) / len, tz: (b[1] - a[1]) / len };
}
// Offset a polyline to the right of travel by `off` meters (lanes keep right; walkers use boardwalk lines).
export function offsetLine(pts, off) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return [p[0] - dz / L * off, p[1] + dx / L * off];
  });
}

export function createTraffic() {
  const movers = new Map(); let nextId = 1;
  const stats = { sharedCells: 0, minGap: Infinity, waits: 0, maxBlockedS: 0, admitted: 0 };
  const cellsOf = (m, s) => { const lo = Math.floor((s - m.len) / CELL_M), hi = Math.floor(s / CELL_M), out = []; for (let c = Math.max(0, lo); c <= hi; c++) out.push(c); return out; };
  const free = (lane, cells, m) => cells.every(c => { const by = lane.cells.get(c); return by === undefined || by === m.id; });
  function release(m) { const leg = m.legs[m.leg]; if (!leg) return; for (const c of m.held) if (leg.lane.cells.get(c) === m.id) leg.lane.cells.delete(c); m.held = []; }
  // Only ever called with cells that are free or already this mover's: a mover never takes a held cell.
  function hold(m, cells) { const lane = m.legs[m.leg].lane; for (const c of cells) lane.cells.set(c, m.id); m.held = cells; }
  // legs: [{ lane, from, to }] arc lengths along each lane (from < to). kind picks speed and footprint.
  // A new mover waits off stage (pending, not drawn) until the cells at its start are free.
  function add(kind, legs, info = {}) {
    const m = { id: nextId++, kind, legs, leg: 0, s: legs[0].from, speed: SPEED[kind], len: LENGTH[kind], held: [], blocked: 0, done: false, pending: true, info, x: 0, z: 0, tx: 1, tz: 0 };
    movers.set(m.id, m); place(m); return m;
  }
  function place(m) { const p = lanePoint(m.legs[m.leg].lane, m.s); m.x = p.x; m.z = p.z; m.tx = p.tx; m.tz = p.tz; }
  function wait(m, dt) { m.blocked += dt; stats.waits++; stats.maxBlockedS = Math.max(stats.maxBlockedS, m.blocked); }
  function step(dt) {
    for (const m of [...movers.values()].sort((a, b) => a.id - b.id)) {
      if (m.done) continue;
      const leg = m.legs[m.leg], lane = leg.lane;
      if (m.pending) { const c = cellsOf(m, m.s); if (free(lane, c, m)) { hold(m, c); m.pending = false; m.blocked = 0; stats.admitted++; } else { wait(m, dt); continue; } }
      const want = Math.min(leg.to, m.s + m.speed * dt);
      // Move up to the edge of the first cell ahead that another mover holds.
      let ok = want;
      for (const c of cellsOf(m, want)) { const by = lane.cells.get(c); if (by !== undefined && by !== m.id) { ok = Math.min(ok, c * CELL_M - 0.001); break; } }
      if (ok < m.s) ok = m.s;
      if (ok < want - 1e-6) wait(m, dt); else m.blocked = 0;
      release(m); m.s = ok; hold(m, cellsOf(m, m.s)); place(m);
      if (m.s >= leg.to - 1e-6) {
        const next = m.legs[m.leg + 1];
        if (next) {
          // Change lanes only when the start of the next one is clear; otherwise wait at the end of this one.
          const probe = { ...m, s: next.from }, c = cellsOf(probe, next.from);
          if (!free(next.lane, c, m)) { wait(m, dt); continue; }
          release(m); m.leg++; m.s = next.from; hold(m, c); place(m);
        } else { release(m); m.done = true; if (m.info.onDone) m.info.onDone(m); }
      }
    }
    // Measure: no cell held by two movers; closest gap between same-lane movers.
    const byLane = new Map();
    for (const m of movers.values()) if (!m.done && !m.pending) { const l = m.legs[m.leg].lane; if (!byLane.has(l)) byLane.set(l, []); byLane.get(l).push(m); }
    for (const list of byLane.values()) { list.sort((a, b) => a.s - b.s); for (let i = 1; i < list.length; i++) { const gap = list[i].s - list[i].len - list[i - 1].s; stats.minGap = Math.min(stats.minGap, gap); if (gap < -1e-6) stats.sharedCells++; } }
  }
  function remove(m) { if (!m.pending) release(m); movers.delete(m.id); }
  return { add, step, remove, movers, stats };
}
