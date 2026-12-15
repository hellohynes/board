// Trunk route geometry and the full-train sweep for themes/town/trunk-line-proposal.md (proposal only; builds nothing).
// World meters: x west to east, z toward the camera. Pure functions, no terrain: trunk-plan.mjs adds the ground.

// A polyline sampled every `step` meters, with arc length s and signed curvature k (1/R, 0 on straights).
export function pathBuilder(x, z, heading, step = 0.5) {
  const pts = [{ x, z, s: 0, k: 0 }];
  let h = heading;
  const push = k => { const p = pts.at(-1); pts.push({ x: p.x + Math.cos(h) * step, z: p.z + Math.sin(h) * step, s: p.s + step, k }); };
  return {
    pts,
    straight(len) { const n = Math.round(len / step); for (let i = 0; i < n; i++) push(0); return this; },
    // turn by `ang` radians (positive turns toward +z) on radius R; the heading changes evenly along the arc
    arc(R, ang) { const n = Math.max(1, Math.round(Math.abs(ang) * R / step)), da = ang / n, k = Math.sign(ang) / R; for (let i = 0; i < n; i++) { h += da / 2; push(k); h += da / 2; } return this; },
    get heading() { return h; },
  };
}

// The turnout: the diverging route leaves the straight on radius Rt through the frog angle, then runs a car length
// straight past the frog (as the frontier's turnouts do) before the branch's own curve starts.
export const TURNOUT = { frogAngle: Math.atan(1 / 8), frogTangent: 8, spacing: 4.5 };

// Option A's trunk: straight along row 0's track line from `off` meters past the west edge to xEnd (past the east
// edge and the off-map junction).
export function buildTrunk({ X0, zA, xEnd, off }) {
  const b = pathBuilder(X0 - off, zA, 0); b.straight(xEnd - (X0 - off));
  return { pts: b.pts };
}

// A branch from beyond the east edge: it leaves the trunk at a turnout on the trunk's straight (points facing east,
// so a westbound train diverges), curves on R through a turnout arc, the frog's straight, the rest of theta, a
// straight of `between` meters, and theta back, then runs west along its row's track line (zB) to its buffer stop.
// The polyline starts `lead` meters east of the points on the trunk, so a train can stand wholly on the trunk first.
export function buildBranch({ zA, zB, X1, R, between, straightPastEdge, bufferX, lead, t = TURNOUT }) {
  const lat = th => 2 * R * (1 - Math.cos(th)) + t.frogTangent * Math.sin(t.frogAngle) + between * Math.sin(th);
  let lo = t.frogAngle, hi = Math.PI / 2; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; (lat(m) < zB - zA ? lo = m : hi = m); }
  const th = (lo + hi) / 2, run = 2 * R * Math.sin(th) + between * Math.cos(th) + t.frogTangent * Math.cos(t.frogAngle);
  const pointsX = X1 + straightPastEdge + run, b = pathBuilder(pointsX + lead, zA, Math.PI), marks = {};
  const mark = k => { marks[k] = { ...b.pts.at(-1) }; };
  b.straight(lead); mark('points');
  b.arc(R, -t.frogAngle); mark('frog');
  b.straight(t.frogTangent); mark('heel');
  b.arc(R, -(th - t.frogAngle)); mark('curve1End');
  b.straight(between); mark('curve2Start');
  b.arc(R, th); mark('onRow');
  b.straight(b.pts.at(-1).x - bufferX); mark('buffer');
  return { pts: b.pts, marks, theta: th, run, pointsX };
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const rectDist = (r, p) => Math.hypot(p[0] - Math.max(r[0], Math.min(r[2], p[0])), p[1] - Math.max(r[1], Math.min(r[3], p[1])));
function segDist(p, a, b) { const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz, t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz); }

// The consist from the capability file: body length, half width, truck pivots (the engine's single truck mirrored).
export function consistFrom(capFile) {
  return capFile.consist.map(id => { const c = capFile.assets[id], pv = (c.pivots || []).map(p => p.offset); return { id, len: c.lengthMeters, half: c.sizeMeters[1] / 2, pivots: pv.length >= 2 ? [Math.max(...pv), Math.min(...pv)] : [pv[0], -pv[0]] }; });
}

// Place the whole train with its head at arc length `head` (s increasing is the direction of travel). Each body sits
// on its two trucks; returns the bodies' corners and coupler faces, or null where a truck is off the track.
export function placeTrain(track, consist, head) {
  const P = track.pts, S = P.at(-1).s, step = P[1].s - P[0].s;
  const pos = s => { if (s < -1e-6 || s > S + 1e-6) return null; const i = Math.min(P.length - 2, Math.max(0, Math.floor(s / step))), a = P[i], b = P[i + 1], t = (s - a.s) / (b.s - a.s); return [a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t]; };
  const cars = []; let s = head;
  for (const c of consist) {
    const mid = s - c.len / 2, f = pos(mid + c.pivots[0]), r = pos(mid + c.pivots[1]);
    if (!f || !r || !pos(s) || !pos(s - c.len)) return null;
    const L = dist(f, r) || 1, u = [(f[0] - r[0]) / L, (f[1] - r[1]) / L], n = [-u[1], u[0]], ctr = [(f[0] + r[0]) / 2, (f[1] + r[1]) / 2];
    const front = [ctr[0] + u[0] * c.len / 2, ctr[1] + u[1] * c.len / 2], rear = [ctr[0] - u[0] * c.len / 2, ctr[1] - u[1] * c.len / 2];
    const corners = [front, ctr, rear].flatMap(e => [1, -1].map(sg => [e[0] + n[0] * sg * c.half, e[1] + n[1] * sg * c.half]));
    cars.push({ id: c.id, half: c.half, front, rear, corners, s, u, ctr, body: BODIES[c.id] }); s -= c.len;
  }
  return cars;
}

// Car bodies from the 2.0.1 models (couplers and hitches left out), meters from the car's center along its forward
// axis, and half widths. The engine's rear and the tender's front overlap 0.06 m on the straight: the fallplate.
export const BODIES = { 'road-engine': { front: 3.08, rear: -3.11, halfW: 1.18 }, 'coal-tender': { front: 1.45, rear: -1.20, halfW: 0.98 }, 'freight-car': { front: 3.57, rear: -3.57, halfW: 1.23 }, 'passenger-coach': { front: 3.67, rear: -3.67, halfW: 1.17 } };
// The gap between two neighbors' bodies: each body's end corners measured against the other body's end face, along
// that body's own axis. Negative where the inside corners of a curve would cut into the next car.
function bodyGap(a, b) {
  if (!a.body || !b.body) return Infinity;
  const loc = (c, p) => { const d = [p[0] - c.ctr[0], p[1] - c.ctr[1]]; return [d[0] * c.u[0] + d[1] * c.u[1], -d[0] * c.u[1] + d[1] * c.u[0]]; };
  const corners = (c, end) => { const n = [-c.u[1], c.u[0]]; return [1, -1].map(sg => [c.ctr[0] + c.u[0] * end + n[0] * sg * c.body.halfW, c.ctr[1] + c.u[1] * end + n[1] * sg * c.body.halfW]); };
  let g = Infinity;
  for (const p of corners(b, b.body.front)) { const [x] = loc(a, p); g = Math.min(g, x - a.body.rear < 0 ? a.body.rear - x : -(x - a.body.rear)); }
  for (const p of corners(a, a.body.rear)) { const [x] = loc(b, p); g = Math.min(g, x - b.body.front); }
  return g;
}

// Sweep the train along `track` from head position s0 to s1 (either direction; moving backward is a reversing move)
// and measure: overhang past the body's half width, coupler faces out of line, nearest solid, and whether every truck
// stayed on track. Solids: [{ id, r: [x0, z0, x1, z1] }].
export function sweep(track, consist, s0, s1, solids = [], every = 1) {
  const out = { samples: 0, offTrack: 0, worstOverhang: 0, worstCoupler: 0, minBodyGap: Infinity, minBodyGapAt: null, nearest: Infinity, nearestAt: null };
  const line = track.pts.map(p => [p.x, p.z]);
  const near = (p, from) => { let m = Infinity; for (let i = Math.max(1, from - 40); i < Math.min(line.length, from + 40); i++) m = Math.min(m, segDist(p, line[i - 1], line[i])); return m; };
  const idx = p => { let bi = 0, bd = Infinity; for (let i = 0; i < line.length; i += 4) { const d = Math.abs(line[i][0] - p[0]) + Math.abs(line[i][1] - p[1]); if (d < bd) { bd = d; bi = i; } } return bi; };
  const dir = Math.sign(s1 - s0) || 1;
  for (let h = s0; dir > 0 ? h <= s1 : h >= s1; h += dir * every) {
    const cars = placeTrain(track, consist, h); out.samples++;
    if (!cars) { out.offTrack++; continue; }
    let prev = null;
    for (const c of cars) {
      const i0 = idx(c.front);
      for (const p of c.corners) out.worstOverhang = Math.max(out.worstOverhang, near(p, i0) - c.half);
      if (prev) { out.worstCoupler = Math.max(out.worstCoupler, dist(prev.rear, c.front)); if (prev.id !== 'road-engine') { const g = bodyGap(prev, c); if (g < out.minBodyGap) { out.minBodyGap = g; out.minBodyGapAt = `${prev.id} and ${c.id}`; } } }
      prev = c;
      for (const o of solids) for (const p of c.corners) { const d = rectDist(o.r, p); if (d < out.nearest) { out.nearest = d; out.nearestAt = `${c.id} by ${o.id}`; } }
    }
  }
  for (const k of ['worstOverhang', 'worstCoupler', 'minBodyGap', 'nearest']) out[k] = +out[k].toFixed(2);
  return out;
}

// The spur-minimum test track: a straight, a curve of R through `deg`, a straight; and a reverse pair with a car
// length between (a spur turning into a corridor and back to its town's track line).
export function testCurve(R, deg = 90) { const b = pathBuilder(0, 0, 0); b.straight(50).arc(R, deg * Math.PI / 180).straight(50); return { pts: b.pts }; }
export function testReverse(R, deg = 45, tangent = TURNOUT.frogTangent) { const b = pathBuilder(0, 0, 0); b.straight(50).arc(R, deg * Math.PI / 180).straight(tangent).arc(R, -deg * Math.PI / 180).straight(50); return { pts: b.pts }; }
