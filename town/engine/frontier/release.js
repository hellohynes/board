// Engine release at the terminal (review L1, Addendum 12), as geometry: the real move sequence for a second engine (E2)
// from the loco shed to take the stock out of each platform track and the goods road, and for the trapped arriving
// engine (E1) to go to the loco shed, with every other track occupied by a standing train. Each move is swept with the trunk work's train placement; standing
// vehicles are solids; the shed walls are measured against every car corner. Proposal only; nothing is animated.
import { placeTrain, sweep } from './trunk-geom.js';
import { reversed, slice, joined } from './terminal.js';

const segD = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz); };
const sAt = (pts, x, z) => { let bi = 0, bd = 1e9; pts.forEach((p, i) => { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; bi = i; } }); return pts[bi].s; };
const aabb = c => [Math.min(...c.corners.map(p => p[0])), Math.min(...c.corners.map(p => p[1])), Math.max(...c.corners.map(p => p[0])), Math.max(...c.corners.map(p => p[1]))];
const len = cs => cs.reduce((t, c) => t + c.len, 0);

// The fouling point of a turnout: the arc length past the points along the diverging route where the two track
// centers are `foul` m apart (two half widths of the widest car plus a margin).
export function foulingPoint(main, div, points, foul) {
  const s0 = sAt(div, ...points);
  for (const p of div.filter(p => p.s >= s0)) { let m = 1e9; for (let i = 1; i < main.length; i++) m = Math.min(m, segD([p.x, p.z], [main[i - 1].x, main[i - 1].z], [main[i].x, main[i].z])); if (m >= foul) return { along: +(p.s - s0).toFixed(1), at: [+p.x.toFixed(1), +p.z.toFixed(1)] }; }
  return null;
}

// where the engine turntable sits: 6.5 m beyond the loco siding's end, on its line
export const turntableAt = loco => { const e = loco.pts.at(-1), b = loco.pts.at(-3), L = Math.hypot(e.x - b.x, e.z - b.z); return [e.x + (e.x - b.x) / L * 6.5, e.z + (e.z - b.z) / L * 6.5]; };

// shed walls: two side walls `half` m either side of the spur's last straight and a back wall, from the spur's end
// back `depth` m; returns wall segments and the shed's outline
export function shedWalls(spur, half, depth) {
  const e = spur.pts.at(-1), b = spur.pts.find(p => p.s >= e.s - depth) || spur.pts[0], ux = (e.x - b.x) / Math.hypot(e.x - b.x, e.z - b.z), uz = (e.z - b.z) / Math.hypot(e.x - b.x, e.z - b.z), nx = -uz, nz = ux;
  const c = (p, s) => [p.x + nx * s * half, p.z + nz * s * half];
  const outline = [c(b, 1), c(e, 1), c(e, -1), c(b, -1)];
  return { outline, walls: [[c(b, 1), c(e, 1)], [c(b, -1), c(e, -1)], [c(e, 1), c(e, -1)]], door: [c(b, 1), c(b, -1)] };
}
const wallGap = (cars, walls) => { let m = 1e9; for (const c of cars) for (const p of c.corners) for (const [a, b] of walls) m = Math.min(m, segD(p, a, b)); return m; };

// Sweep `consist` along `track` from head s0 to s1 and measure the nearest standing solid and shed wall.
function move(name, track, consist, s0, s1, solids, walls = []) {
  const r = sweep(track, consist, s0, s1, solids, 0.5);
  let wall = 1e9; if (walls.length) for (let h = s0; s0 <= s1 ? h <= s1 : h >= s1; h += s0 <= s1 ? 0.5 : -0.5) { const cars = placeTrain(track, consist, h); if (cars) wall = Math.min(wall, wallGap(cars, walls)); }
  return { move: name, meters: +Math.abs(s1 - s0).toFixed(1), offTrack: r.offTrack, bodyGap: Number.isFinite(r.minBodyGap) ? r.minBodyGap : null, nearestStandingM: r.nearest === Infinity ? null : r.nearest, nearestStanding: r.nearestAt, shedWallM: walls.length ? +wall.toFixed(2) : null };
}

// Every route runs from a buffer stop outward, so "up" is away from the buffer stops on all of them. An engine keeps
// the way it faces through any number of reversals (there is no loop or wye), so E1, which arrived facing the buffer
// stops, still faces them in the shed; the turntable behind the shed turns it to face out, ready to be the next E2.
// Positions are of the leading end, in the route's own s; a down move runs on the reversed route.
// geo: buildTerminal output; cons: { train, engine, stock } consists (engine = road-engine + tender)
export function releasePlan(geo, P, cons, opt = {}) {
  const { train, engine, stock } = cons, Lt = len(train), Le = len(engine), runOut = opt.runOut ?? 3, clear = opt.clear ?? 0.5, foul = opt.foul ?? 3.5;
  const R = id => geo.routes.find(r => r.id === id).pts, loco = geo.sheds.find(s => s.id === 'loco shed');
  const walls = shedWalls(loco, opt.shedHalf ?? 4, opt.shedDepth ?? 27);
  const tableAt = turntableAt(loco);
  const routes = { Sd: loco.pts, P1: R('P1:north'), P2: R('P2:north'), P3: R('P3:north'), B: R('P3:east'), G: R('G:east') };
  const at = (k, xz) => sAt(routes[k], ...xz), M = geo.marks, X = P.X, zb = P.zb;
  const J1 = [X, zb - M.joins.find(j => j.id === 'P1').run], JG = [X + 4.5, zb - M.joins.find(j => j.id === 'G').run], XB = [X + 4.5, zb - M.u0];
  const sideFoul = foulingPoint(routes.P1.filter(p => p.s < loco.pointsS + 80), loco.pts, loco.points, foul);
  const uL = loco.pointsS;                                                            // siding points, in P1's s
  const standing = id => { const r = reversed(R(id === 'G' ? 'G:east' : `${id}:north`)), S0 = r.pts.at(-1).s; return placeTrain(r, train, S0 - runOut).map((c, i) => ({ id: `${id} standing ${c.id} ${i}`, r: aabb(c) })); };
  // one move: dir 'up' or 'down' along route k, the leading end from a to b; cars leading-first
  const go = (name, k, dir, a, b, cars, solids, w = []) => {
    const pts = routes[k], S = pts.at(-1).s, track = dir === 'up' ? { pts } : reversed(pts);
    return move(name, track, cars, dir === 'up' ? a : S - a, dir === 'up' ? b : S - b, solids, w);
  };
  const tail = runOut + Lt, e1Lead = runOut + Le, stabled = loco.pts.at(-1).s - 1;   // E1's high end; E2's high end in the shed
  const southOfPoints = uL - clear, beyondJ1 = k => at(k, J1) + clear, beyondJG = k => at(k, JG) + clear, southOfXB = at('B', XB) - clear;
  // E2 faces up (the turntable set it so): it leaves the shed tender first and couples its tender to the stock, then
  // leaves with the stock engine first. E1 faces down throughout.
  const tenderFirstDown = [...engine].reverse(), engineFirstUp = [...engine], tenderFirstUp = [...engine].reverse(), engineFirstDown = [...engine];
  const depart = [...engine, ...[...stock].reverse()];
  const cases = [];
  for (const k of ['P1', 'P2', 'P3', 'G']) {
    const others = ['P1', 'P2', 'P3', 'G'].filter(q => q !== k).flatMap(standing), steps = [];
    const own = k === 'G' ? 'G' : k;
    // E2 out of the shed, tender first, down the siding
    if (k === 'P1') steps.push(go('E2 out of the shed, tender first, down the siding and south on P1 to the stock; couples', 'Sd', 'down', stabled - Le, tail, tenderFirstDown, others, walls.walls));
    else {
      steps.push(go('E2 out of the shed, tender first, down the siding onto P1, stops wholly south of the siding points', 'Sd', 'down', stabled - Le, southOfPoints - Le, tenderFirstDown, others, walls.walls));
      steps.push(go('E2 north on P1, engine first, through the throat onto P2\'s line past the P1 points', 'P1', 'up', southOfPoints, beyondJ1('P1') + Le, engineFirstUp, others));
      if (k === 'G') {
        steps.push(go('E2 south, tender first, through the crossover onto P3, stops wholly south of its points', 'P3', 'down', beyondJ1('P3'), southOfXB - Le, tenderFirstDown, others));
        steps.push(go('E2 north on P3\'s line, engine first, past the goods road points', 'B', 'up', southOfXB, beyondJG('B') + Le, engineFirstUp, others));
        steps.push(go('E2 south into G, tender first; couples', 'G', 'down', beyondJG('G'), tail, tenderFirstDown, others));
      } else steps.push(go(`E2 south, tender first, onto ${k}; couples`, k, 'down', beyondJ1(k), tail, tenderFirstDown, others));
    }
    steps.push(go(`E2 and the stock leave ${k}, engine first`, k === 'P1' ? 'P1' : own === 'G' ? 'G' : k, 'up', tail + Le, routes[own === 'G' ? 'G' : k].at(-1).s - 1, depart, others));
    // E1, facing the buffer stops, to the shed
    if (k === 'P1') steps.push(go('E1 north, tender first, from P1 into the siding and the shed', 'Sd', 'up', e1Lead, stabled, tenderFirstUp, others, walls.walls));
    else {
      if (k === 'G') {
        steps.push(go('E1 north out of G, tender first, past the goods road points', 'G', 'up', e1Lead, beyondJG('G') + Le, tenderFirstUp, others));
        steps.push(go('E1 south on P3\'s line, engine first, wholly south of the crossover points', 'B', 'down', beyondJG('B'), southOfXB - Le, engineFirstDown, others));
        steps.push(go('E1 north through the crossover, tender first, past the P1 points', 'P3', 'up', southOfXB, beyondJ1('P3') + Le, tenderFirstUp, others));
      } else steps.push(go(`E1 north out of ${k}, tender first, past the P1 points`, k, 'up', e1Lead, beyondJ1(k) + Le, tenderFirstUp, others));
      steps.push(go('E1 south onto P1, engine first, wholly south of the siding points', 'P1', 'down', beyondJ1('P1'), southOfPoints - Le, engineFirstDown, others));
      steps.push(go('E1 north, tender first, into the siding and the shed', 'Sd', 'up', southOfPoints, stabled, tenderFirstUp, others, walls.walls));
    }
    cases.push({ track: k, reversals: { E2: k === 'P1' ? 0 : k === 'G' ? 3 : 1, E1: k === 'P1' ? 0 : k === 'G' ? 4 : 2 }, stockTailM: tail, steps });
  }
  const ok = cases.every(c => c.steps.every(s => s.offTrack === 0 && (s.nearestStandingM === null || s.nearestStandingM >= 1.4) && (s.shedWallM === null || s.shedWallM >= 0.9)));
  return { ok, sidingPointsM: +uL.toFixed(1), sidingFouling: sideFoul, spaceSouthOfPointsM: +(uL - tail).toFixed(1), turntable: { at: tableAt.map(v => +v.toFixed(1)), diameterM: 12 }, loco: { points: loco.points.map(v => +v.toFixed(1)), end: loco.end.map(v => +v.toFixed(1)), outline: walls.outline.map(p => p.map(v => +v.toFixed(1))) }, cases };
}
