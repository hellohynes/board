// Terminal station geometry for themes/town/town-structure-proposal-2.md (proposal only; builds nothing).
// A head station like Joshua's reference plan: platform tracks dead-end at buffer stops in front of the concourse and
// the depot, one throat of 1:8 turnouts on the approach side, and every line (west, north, east, south) curving in
// from outside through switches. No diamonds: tracks only meet at turnouts. World meters, +x east, +z south.
import { pathBuilder, TURNOUT } from './trunk-geom.mjs';

const th = TURNOUT.frogAngle, FT = TURNOUT.frogTangent;
// a reverse pair at the frog angle (turnout closure, straight, closure back): the straight that gives `lat` meters
export const pairStraight = (R, lat) => (lat - 2 * R * (1 - Math.cos(th))) / Math.sin(th);
export const pairRun = (R, lat) => 2 * R * Math.sin(th) + pairStraight(R, lat) * Math.cos(th);

// P: { X, zb, R, legR, plat, after, trunk, east, gapL, dS, tracks: [{ id, dx, us }], spurs: [{ id, from, at, side, lat, len }] }
// Buffer stops at zb (a track's own buffer stop `us` meters further north, for the goods road); platforms run north. Ops are [straight len] or [R, ang] (positive turns right).
export function buildTerminal(P) {
  const N = -Math.PI / 2, R = P.R, LR = P.legR, run = (x, z, h, ops) => { const b = pathBuilder(x, z, h); for (const o of ops) o.length === 1 ? b.straight(o[0]) : b.arc(o[0], o[1]); return b; };
  const T = Object.fromEntries(P.tracks.map(t => [t.id, t.dx])), A = P.trunk, B = P.east;
  const u0 = P.plat + P.after;                                       // the first turnout's points: platform end + straight
  // each outer platform track joins the trunk (A) or the east track (B) by a reverse pair, its turnout points on A or B
  const US = Object.fromEntries(P.tracks.map(t => [t.id, t.us || 0]));
  const joins = P.tracks.filter(t => t.id !== A && t.id !== B).map(t => { const to = t.dx < T[A] ? A : B, lat = T[to] - t.dx, L = pairStraight(R, Math.abs(lat)); return { id: t.id, to, ops: [[u0 - US[t.id]], [R, Math.sign(lat) * th], [L], [R, -Math.sign(lat) * th]], run: u0 + pairRun(R, Math.abs(lat)), L }; });
  const xLat = T[B] - T[A], xL = pairStraight(R, xLat), xRun = pairRun(R, xLat);  // crossover A to B, east of A
  const uA = Math.max(u0 + 2 * (R * Math.sin(th) + FT), ...joins.filter(j => j.to === A).map(j => j.run)) + P.gapL; // L turnout points on A
  const uB = Math.max(u0 + xRun + R * Math.sin(th) + FT, ...joins.filter(j => j.to === B).map(j => j.run)) + P.gapL;
  // legs: L leaves A to the west (turnout, frog straight, the rest of 90 degrees on the leg radius), N carries on along A,
  // the east track B curves to the east. S leaves L by a turnout dS past L's curve and curves south.
  const legL = [[R, -th], [FT], [LR, -(Math.PI / 2 - th)]], legE = [[LR, Math.PI / 2]], legS = [[P.dS], [R, -th], [FT], [LR, -(Math.PI / 2 - th)]];
  const far = 400;
  const ops = {
    toA: id => (id === A ? [[uA]] : [...joins.find(j => j.id === id).ops, [uA - joins.find(j => j.id === id).run]]),
    toB: id => (id === B ? [[uB]] : id === A ? [[u0], [R, th], [xL], [R, -th], [uB - u0 - xRun]] : [...joins.find(j => j.id === id).ops, [uB - joins.find(j => j.id === id).run]]),
  };
  const start = id => [P.X + T[id], P.zb - US[id]];
  const routes = [];
  const add = (id, name, legOps) => { const [x, z] = start(id), b = run(x, z, N, legOps); routes.push({ id: `${id}:${name}`, from: id, leg: name, pts: b.pts }); };
  for (const t of P.tracks) {
    const viaA = t.id === A || joins.find(j => j.id === t.id)?.to === A, viaB = t.id === B || joins.find(j => j.id === t.id)?.to === B;
    if (viaA) { add(t.id, 'north', [...ops.toA(t.id), [far]]); add(t.id, 'west', [...ops.toA(t.id), ...legL, [far]]); add(t.id, 'south', [...ops.toA(t.id), ...legL, ...legS, [far]]); }
    if (viaB || t.id === A) add(t.id, 'east', [...ops.toB(t.id), ...legE, [far]]);
  }
  // the crossover, alone, for drawing
  { const [x, z] = start(A), b = run(x, z, N, [[u0], [R, th], [xL], [R, -th]]); routes.push({ id: 'crossover', from: A, leg: 'crossover', pts: b.pts, drawOnly: true }); }
  // sidings to the support lots: from a platform track (or another siding) by a turnout on straight track, a reverse
  // pair at the frog angle to `lat` meters off, then straight to the shed. `from` may name an earlier siding.
  const spurs = [], pre = {};
  for (const s of P.spurs) {
    const L = pairStraight(R, s.lat), base = pre[s.from] ? [...pre[s.from], [s.at]] : [[s.at - US[s.from]]];
    const prefix = [...base, [R, s.side * th], [L], [R, -s.side * th]]; pre[s.id] = prefix;
    const root = pre[s.from] ? spurs.find(q => q.id === s.from).root : s.from, [x, z] = start(root), b = run(x, z, N, [...prefix, [s.len]]);
    spurs.push({ id: s.id, root, pts: b.pts, end: [+b.pts.at(-1).x.toFixed(1), +b.pts.at(-1).z.toFixed(1)] });
  }
  const marks = { u0, uA, uB, xRun, xL, joins: joins.map(j => ({ id: j.id, to: j.to, run: +j.run.toFixed(1), straight: +j.L.toFixed(1) })) };
  return { routes, spurs, marks };
}

// arc length s rebuilt for a reversed polyline (an arriving train runs from the far end to the buffer stop)
export const reversed = pts => { const r = pts.slice().reverse(), S = pts.at(-1).s; return { pts: r.map(p => ({ ...p, s: S - p.s })) }; };
