// Terminal station geometry for the town structure proposal (round 3; proposal only, builds nothing).
// A head station like Joshua's reference plan: platform tracks dead-end at buffer stops in front of the concourse and
// the depot, one throat of 1:8 turnouts on the approach side, and every line (west, north, east, south) curving in
// from outside through switches. No diamonds: tracks only meet at turnouts. World meters, +x east, +z south.
// Round 3 (review L1): the crossover runs from P3 (south end) to P2 (north end), so an engine coming south down the
// trunk reaches every platform track. Addendum 12: every platform track runs straight 153 m from its buffer stop
// (`after` sets it); the sheds stand on sidings that leave P1 and G inside that straight, beside the station.
import { pathBuilder, TURNOUT } from './trunk-geom.mjs';

const th = TURNOUT.frogAngle, FT = TURNOUT.frogTangent;
// a reverse pair at the frog angle (turnout closure, straight, closure back): the straight that gives `lat` meters
export const pairStraight = (R, lat) => (lat - 2 * R * (1 - Math.cos(th))) / Math.sin(th);
export const pairRun = (R, lat) => 2 * R * Math.sin(th) + pairStraight(R, lat) * Math.cos(th);
export const run = (x, z, h, ops) => { const b = pathBuilder(x, z, h); for (const o of ops) o.length === 1 ? b.straight(o[0]) : b.arc(o[0], o[1]); return b; };

// P: { X, zb, R, legR, plat, after, gapL, dS, tracks: [{ id, dx, us }], sheds: [{ id, from, at, side, lat, len, first }] }
// Tracks: P1 west of the trunk P2, P3 east of it, the goods road G east of P3 (its buffer stop `us` m further north).
export function buildTerminal(P) {
  const N = -Math.PI / 2, R = P.R, LR = P.legR, A = 'P2', B = 'P3';
  const T = Object.fromEntries(P.tracks.map(t => [t.id, t.dx])), US = Object.fromEntries(P.tracks.map(t => [t.id, t.us || 0]));
  const u0 = P.plat + P.after;                                       // the first turnouts: platform end + straight
  // P1 joins A and G joins B by a reverse pair; their turnout points sit on A and B
  const joins = P.tracks.filter(t => t.id !== A && t.id !== B).map(t => { const to = t.dx < T[A] ? A : B, lat = T[to] - t.dx, L = pairStraight(R, Math.abs(lat)); return { id: t.id, to, ops: [[u0 - US[t.id]], [R, Math.sign(lat) * th], [L], [R, -Math.sign(lat) * th]], run: u0 + pairRun(R, Math.abs(lat)), L }; });
  // the crossover: points on B at u0, closure west, straight, closure back, landing on A (points facing south there)
  const xLat = T[B] - T[A], xL = pairStraight(R, xLat), xRun = pairRun(R, xLat), uX = u0 + xRun;
  const uA = Math.max(uX + R * Math.sin(th) + FT, ...joins.filter(j => j.to === A).map(j => j.run)) + P.gapL; // L turnout points on A
  const uB = Math.max(u0 + R * Math.sin(th) + FT, ...joins.filter(j => j.to === B).map(j => j.run)) + P.gapL;
  const legL = [[R, -th], [FT], [LR, -(Math.PI / 2 - th)]], legE = [[LR, Math.PI / 2]], legS = [[P.dS], [R, -th], [FT], [LR, -(Math.PI / 2 - th)]];
  const far = 400, joinOf = id => joins.find(j => j.id === id);
  const toA = id => (id === A ? [[uA]] : id === B ? [[u0], [R, -th], [xL], [R, th], [uA - uX]] : [...joinOf(id).ops, [uA - joinOf(id).run]]);
  const toB = id => (id === B ? [[uB]] : [...joinOf(id).ops, [uB - joinOf(id).run]]);
  const start = id => [P.X + T[id], P.zb - US[id]];
  const routes = [];
  const add = (id, leg, ops) => { const [x, z] = start(id), b = run(x, z, N, ops); routes.push({ id: `${id}:${leg}`, from: id, leg, pts: b.pts }); };
  for (const t of P.tracks) {
    const viaA = t.id === A || joinOf(t.id)?.to === A || t.id === B, viaB = t.id === B || joinOf(t.id)?.to === B;
    if (viaA) { add(t.id, 'north', [...toA(t.id), [far]]); add(t.id, 'west', [...toA(t.id), ...legL, [far]]); add(t.id, 'south', [...toA(t.id), ...legL, ...legS, [far]]); }
    if (viaB) add(t.id, 'east', [...toB(t.id), ...legE, [far]]);
  }
  { const [x, z] = start(B), b = run(x, z, N, [[u0], [R, -th], [xL], [R, th]]); routes.push({ id: 'crossover', from: B, leg: 'crossover', pts: b.pts, drawOnly: true }); }
  // where each line's straight starts after its last curve (from P2's or P3's route)
  const legStart = {};
  for (const r of routes.filter(r => r.from === (r.leg === 'east' ? B : A) && !r.drawOnly)) { let last = -1; r.pts.forEach((p, i) => { if (p.k) last = i; }); const p = r.pts[last + 1]; legStart[r.leg] = { x: p.x, z: p.z, s: p.s }; }
  // shed sidings (round 3, Addendum 12): a siding leaves a track (or another siding) on straight track by a 1:8
  // turnout whose diverging leg heads away from the buffer stops, runs a reverse pair `lat` m to the side and straight
  // on `len` m to the shed's back wall. Its route runs from the track's buffer stop through the points to the end, so
  // "up" means away from the buffer stops on every route. side: -1 west, +1 east (heading north, + turns right).
  const sheds = [];
  for (const s of P.sheds) {
    const base = T[s.from] !== undefined ? run(...start(s.from), N, [[s.at]]).pts : (() => { const b = sheds.find(q => q.id === s.from); return b.pts.filter(p => p.s <= b.pairEnd + s.at + 1e-6); })();
    const p0 = base.at(-1), L = pairStraight(R, s.lat), b = run(p0.x, p0.z, N, [[R, s.side * th], [L], [R, -s.side * th], [s.len]]);
    const pts = [...base, ...b.pts.slice(1).map(q => ({ ...q, s: q.s + p0.s }))];
    sheds.push({ id: s.id, from: s.from, side: s.side, lat: s.lat, first: s.first, points: [p0.x, p0.z], pointsS: p0.s, pairEnd: p0.s + 2 * R * th + L, pts, end: [pts.at(-1).x, pts.at(-1).z], len: s.len });
  }
  const marks = { u0, uA, uB, uX, xRun, xL, legStart, joins: joins.map(j => ({ id: j.id, to: j.to, run: +j.run.toFixed(1), straight: +j.L.toFixed(1) })) };
  return { routes, sheds, marks, toA, toB, legL, legE, legS, start, N };
}

// arc length s rebuilt for a reversed polyline (an arriving train runs from the far end to the buffer stop)
export const reversed = pts => { const r = pts.slice().reverse(), S = pts.at(-1).s; return { pts: r.map(p => ({ ...p, s: S - p.s })) }; };
// join polylines end to start into one track with continuous s (the second's first point dropped)
export const joined = (...parts) => { const out = []; let s0 = 0; for (const [k, p] of parts.entries()) { const base = p[0].s; for (const [i, q] of p.entries()) { if (k && i === 0) continue; out.push({ ...q, s: s0 + q.s - base }); } s0 = out.at(-1).s; } return { pts: out }; };
// the part of a polyline between arc lengths a and b (a may be > b: then the part runs backward)
export const slice = (pts, a, b) => { const lo = Math.min(a, b), hi = Math.max(a, b), part = pts.filter(p => p.s >= lo - 1e-6 && p.s <= hi + 1e-6); return a <= b ? part : reversed(part).pts; };
