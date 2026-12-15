// Layout D3 on the frontier page (town build plan 1, commit 3a): the terminal station 80 m south of today's, its lines
// and sidings, on today's land and river, with plain graybox stand-ins for the buildings the asset agent has not
// delivered. Pure and seeded like planFrontier, and the same shape, so frontierLayout and the page take it unchanged.
// Main Street, blocks, the effort buildings, the region switch and the moved water are not in this part.
import { SITE, RAIL, STREET, RIVER_X, landOf, riverOf } from './plan.js';
import { TILE_M } from '../region.js';
import { buildTerminal } from './terminal.js';
import { turntableAt } from './release.js';
import { D3 } from './layout-d3.js';
import { bridgeCheck, crossingPoint } from './water-check.js';

export const D3_VERSION = 'frontier-d3-2';   // 2: the station and the turntable stand on graded pads (the terrain key does not see pads)
// Joshua's answer tb-pin-river: the river's square stretch stays where it is today (the rail at z -64, Main Street at
// z -20), whatever D3 does with its own rail and street
export const RIVER_SQUARE = [-64, -20];
export const OFF_MAP = 48;                      // a line leaving the map runs a train length past the edge, as today's planner does
const PLATFORM_H = 0.365;                       // the delivered depot-platform model's height

const mix = (a, b, t) => a + (b - a) * t;
const r3 = v => Math.round(v * 1000) / 1000;
const ptsOf = tr => tr.map(p => [r3(p.x), r3(p.z)]);

// the part of a route between arc lengths a and b
const part = (pts, a, b = Infinity) => pts.filter(p => p.s >= a - 1e-6 && p.s <= b + 1e-6);
// cut a line where it has run OFF_MAP past the map edge (the lines leave along an axis)
function trimToMap(pts) {
  const out = [];
  for (const p of pts) { out.push(p); if (p.x < SITE.x0 - OFF_MAP || p.x > SITE.x1 + OFF_MAP || p.z < SITE.z0 - OFF_MAP || p.z > SITE.z1 + OFF_MAP) break; }
  return out;
}
// arc length at the end of the second curve run on a route at or after s0 (the end of a reverse pair or a crossover)
function pairEnd(pts, s0) {
  let runs = 0, inRun = false, end = null;
  for (const p of pts) {
    if (p.s < s0 - 1e-6) continue;
    const curved = Math.abs(p.k) > 1e-9;
    if (curved && !inRun) runs++;
    if (!curved && inRun && runs === 2) { end = p.s; break; }
    inRun = curved;
  }
  return end;
}
const at = (pts, s) => pts.reduce((b, p) => (Math.abs(p.s - s) < Math.abs(b.s - s) ? p : b));
// A switch stand's offset from the points: 2 m to the side of the track away from the line that leaves.
function standOff(pts, s, ahead = 8, off = 2) {
  const a = at(pts, s - 1), b = at(pts, s), q = at(pts, s + ahead), L = Math.hypot(b.x - a.x, b.z - a.z), t = [(b.x - a.x) / L, (b.z - a.z) / L];
  const lat = [q.x - b.x - t[0] * ((q.x - b.x) * t[0] + (q.z - b.z) * t[1]), q.z - b.z - t[1] * ((q.x - b.x) * t[0] + (q.z - b.z) * t[1])], m = Math.hypot(...lat) || 1;
  // snap to the axis the track runs along, so the stand sits square beside it
  const ax = Math.abs(lat[0]) > Math.abs(lat[1]);
  return ax ? [-Math.sign(lat[0]) * off, 0] : [0, -Math.sign(lat[1]) * off];
}

// A river as a wet test: inside the polyline's width at each point (halves per point, or one half)
export function wetOf(lines) {
  const segs = lines.flatMap(R => R.pts.slice(1).map((b, k) => ({ a: R.pts[k], b, ha: R.halves ? R.halves[k] : R.half, hb: R.halves ? R.halves[k + 1] : R.half })));
  return (x, z) => {
    for (const s of segs) {
      const a = s.a, dx = s.b[0] - a[0], dz = s.b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2));
      if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) <= mix(s.ha, s.hb, t)) return true;
    }
    return false;
  };
}

export function planD3({ seed = 20261214, snap = null, caps = null } = {}) {
  void snap;
  const land = landOf(seed), river = riverOf(land, RIVER_SQUARE);
  // the same cove and island as today's planner (the river line is the same point for point; the test holds it)
  const halves = river.pts.map(([, z]) => 7.5 + 6.5 * Math.exp(-(((z - 150) / 16) ** 2)));
  const coveZ = 92, cove = river.pts.map(([, z]) => 6 * Math.exp(-(((z - coveZ) / 9) ** 2))), side = Math.sign(land.troughX(coveZ) - RIVER_X) || -1;
  const riverPts = river.pts.map(([x, z], k) => [r3(x + side * cove[k] / 2), r3(z)]), riverHalves = halves.map((h, k) => r3(h + cove[k] / 2));
  const islandAt = riverPts.reduce((b, p) => (Math.abs(p[1] - 150) < Math.abs(b[1] - 150) ? p : b));
  const islands = [{ id: 'island', at: [islandAt[0], 150], r: [3.6, 12] }];

  // ---- the terminal: lines in and out from the terminal geometry's own routes
  const P = D3, X = P.X, ZB = P.zb, geo = buildTerminal(P), M = geo.marks, route = id => geo.routes.find(r => r.id === id).pts, u0 = M.u0, uA = M.uA;
  const P1 = route('P1:north'), P2n = route('P2:north'), P2w = route('P2:west'), P2s = route('P2:south'), P3n = route('P3:north'), P3e = route('P3:east'), Ge = route('G:east');
  const loco = geo.sheds.find(s => s.id === 'loco shed'), carriage = geo.sheds.find(s => s.id === 'carriage shed');
  const gU0 = u0 - (P.tracks.find(t => t.id === 'G').us || 0);                      // G's straight ends on the same line, 10 m shorter
  let split = 0; while (Math.hypot(P2w[split + 1].x - P2s[split + 1].x, P2w[split + 1].z - P2s[split + 1].z) < 1e-6) split++;
  const tracks = {
    'station:frontier': part(P2n, 0, u0),                                           // P2, the trunk platform track
    'station:p1': part(P1, 0, pairEnd(P1, u0)),                                      // each platform track runs on to where it joins the trunk
    'station:p3': part(P3n, 0, u0),
    'station:g': part(Ge, 0, pairEnd(Ge, gU0)),
    'rail:crossover': part(P3n, u0, pairEnd(P3n, u0)),
    'rail:north': trimToMap(part(P2n, u0)),
    'rail:west': trimToMap(part(P2w, uA)),
    'rail:south': trimToMap(part(P2s, P2s[split].s)),
    'rail:east': trimToMap(part(P3e, u0)),
    'rail:loco': part(loco.pts, loco.pointsS),
    'rail:carriage': part(carriage.pts, carriage.pointsS),
  };
  // grading order: a line that joins another comes after it (terrain-gen grades rails in this order)
  const ORDER = ['station:frontier', 'rail:north', 'rail:east', 'rail:crossover', 'rail:west', 'rail:south', 'station:p1', 'station:p3', 'station:g', 'rail:loco', 'rail:carriage'], JOINS = new Set(['rail:crossover', 'rail:west', 'rail:south', 'station:p1', 'station:g']);
  // ---- graded pads: the head, concourse and platforms on one pad at the platform tracks' level, the turntable on its own at
  // the level the loco siding ends on. The station level is the land's mean under the platform track, so the rails stay
  // where the land put them; the turntable's is the land under it, held to what the siding can climb at the held grade.
  const mean = (pts, f) => pts.reduce((t, p) => t + f(p), 0) / pts.length, sampleRect = ([a, b, c, d]) => { const out = []; for (let x = a; x <= c; x += 2) for (let z = b; z <= d; z += 2) out.push([x, z]); return out; };
  const stationLevel = r3(mean(tracks['station:frontier'], p => land.base(p.x, p.z)));
  const tt = turntableAt(loco), ttPad = [tt[0] - 9, tt[1] - 9, tt[0] + 9, tt[1] + 9].map(r3), sidingLen = loco.pts.filter(p => p.s >= loco.pointsS).reduce((t, p, k, a) => t + (k ? Math.hypot(p.x - a[k - 1].x, p.z - a[k - 1].z) : 0), 0);
  const ttLand = mean(sampleRect(ttPad), p => land.base(p[0], p[1])), ttReach = RAIL.held * sidingLen * 0.9;
  const turntableLevel = r3(Math.min(Math.max(ttLand, stationLevel - ttReach), stationLevel + ttReach));
  const pads = [[X - 16, ZB - 45, X + 20, ZB + 21], ttPad], padLevels = [stationLevel, turntableLevel];
  const lines = [
    { id: 'river:main', kind: 'river', half: 7.5, halves: riverHalves, pts: riverPts },
    { id: 'river:creek', kind: 'river', half: 3.4, halves: land.creek.map((_, k, a) => r3(2.4 + 1.4 * k / (a.length - 1))), pts: land.creek.map(p => [r3(p[0]), r3(p[1])]) },
    ...ORDER.map(id => ({ id, kind: 'rail', half: 1.5, pts: ptsOf(tracks[id]), ...(id === 'station:frontier' ? { station: 'frontier', level: stationLevel } : { maxGrade: RAIL.held }), ...(id === 'rail:loco' ? { endLevel: turntableLevel } : {}), ...(JOINS.has(id) ? { joins: true } : {}) })),
  ];
  // the platform tracks the generator levels: P1, P2 and P3 straight 153 m from their stops, the goods road 143 m from its (10 m further north)
  const platforms = { p1: part(P1, 0, u0), p2: tracks['station:frontier'], p3: tracks['station:p3'], g: part(Ge, 0, gU0) };
  const stops = { p1: P1[0], p2: P2n[0], p3: P3n[0], g: Ge[0] };
  const standAt = (pts, s, line) => { const p = at(pts, s), [ox, oz] = standOff(pts, s); return { x: r3(p.x), z: r3(p.z), dir: 1, line, off: [ox, oz] }; };
  const switches = [
    standAt(P3n, u0, 'crossover'), standAt(P1, u0, 'p1'), standAt(Ge, gU0, 'g'), standAt(P2w, uA, 'west'), standAt(P2s, P2s[split].s, 'south'),
    standAt(loco.pts, loco.pointsS, 'loco'), standAt(carriage.pts, carriage.pointsS, 'carriage'),
  ];
  const station = {
    town: 'frontier', z: ZB, span: [X + P.tracks[0].dx, X + P.tracks.at(-1).dx], platform: [X - 5.5, X + 10], depotX: X,        // harmless: older code reads these; `tracks` is what the generator uses
    tracks: Object.values(platforms).map(tr => ptsOf(tr)),
    buffers: Object.entries(stops).map(([id, p]) => ({ id, x: r3(p.x), z: r3(p.z), dir: [0, 1], side: 1 })),
    switches, lines: Object.keys(tracks).filter(id => id.startsWith('rail:')),
  };

  // ---- graybox stand-ins (asset items 7, 8, 9) and the delivered goods shed, on the plan's own geometry
  const rect = (id, standsFor, [x0, z0, x1, z1], h) => ({ id, kind: 'graybox', standsFor, x: r3((x0 + x1) / 2), z: r3((z0 + z1) / 2), size: [r3(x1 - x0), r3(z1 - z0)], rot: 0, shape: 'box', h, rect: [x0, z0, x1, z1].map(r3) });
  const shed = (s, id, standsFor) => {
    const e = s.pts.at(-1), b = at(s.pts, e.s - 27.6), cx = (e.x + b.x) / 2, cz = (e.z + b.z) / 2, dx = e.x - b.x, dz = e.z - b.z;
    let yaw = Math.atan2(dx, dz); if (yaw > Math.PI / 2) yaw -= Math.PI; if (yaw < -Math.PI / 2) yaw += Math.PI; if (Math.abs(yaw) < 1e-6) yaw = 0;
    const w = 8.6, d = 27.6, ex = (Math.abs(Math.cos(yaw)) * w + Math.abs(Math.sin(yaw)) * d) / 2, ez = (Math.abs(Math.sin(yaw)) * w + Math.abs(Math.cos(yaw)) * d) / 2;
    return { id, kind: 'graybox', standsFor, x: r3(cx), z: r3(cz), size: [w, d], rot: r3(yaw), shape: 'box', h: 6, rect: [cx - ex, cz - ez, cx + ex, cz + ez].map(r3) };
  };
  const gs = caps?.['freight-shed']?.sizeMeters || [6.75, 6], gx = X + 20, gz = ZB - 28;     // the goods shed, west door toward the goods road
  const goods = { id: 'station:goods-shed', model: 'freight-shed', kind: 'station', x: gx, z: gz, rot: -Math.PI / 2, size: gs, stageAtBuild: 'railroad-town', district: 'station', rect: [gx - gs[1] / 2, gz - gs[0] / 2, gx + gs[1] / 2, gz + gs[0] / 2].map(r3) };
  const buildings = [
    rect('graybox:head', 'terminal-station (asset item 7)', [X - 16, ZB + 6, X + 20, ZB + 21], 9),
    rect('graybox:concourse', 'the concourse floor', [X - 12, ZB, X + 16, ZB + 6], 0.3),
    rect('graybox:platform-island', 'platform P1 and P2', [X - 5.5, ZB - 45, X - 2.5, ZB], PLATFORM_H),
    rect('graybox:platform-side', 'platform P3', [X + 7, ZB - 45, X + 10, ZB], PLATFORM_H),
    shed(loco, 'graybox:loco-shed', 'loco-shed (asset item 8)'), shed(carriage, 'graybox:carriage-shed', 'carriage-shed (asset item 8)'),
    { id: 'graybox:turntable', kind: 'graybox', standsFor: 'turntable-12m (asset item 9)', x: r3(tt[0]), z: r3(tt[1]), size: [12, 12], rot: 0, shape: 'disc', h: 0.4, rect: [tt[0] - 6, tt[1] - 6, tt[0] + 6, tt[1] + 6].map(r3) },
    goods,
  ];
  for (const b of buildings) b.cells = b.rect.map((v, k) => (k < 2 ? Math.floor(v / 2) * 2 : Math.ceil(v / 2) * 2));

  // ---- what still fails the bridge rule on today's water (the crossing window comes in the water commit)
  const wet = wetOf(lines.filter(l => l.kind === 'river')), RULE = { maxWet: 5, maxErr: 0.25, maxDeg: 2, bank: 3 };
  const openFailures = [], NAMES = { 'rail:east': 'east', 'rail:north': 'north' };
  for (const lineId of Object.keys(tracks).filter(id => id.startsWith('rail:'))) for (const R of lines.filter(l => l.kind === 'river')) {
    const L = tracks[lineId].map(p => [p.x, p.z]), cross = crossingPoint(L, R.pts);
    if (!cross) continue;
    const check = bridgeCheck(L, wetOf([R]), cross.at, RULE), main = R.id === 'river:main';   // judged on the water it crosses
    if (check.ok) continue;
    const label = main && lineId === 'rail:east' ? 'east rail bridge' : `${NAMES[lineId] || lineId.replace('rail:', '')} line crossing of ${main ? 'the river' : 'today\'s creek'}`;
    openFailures.push({ id: `${lineId}:${R.id}`, at: cross.at.map(v => +v.toFixed(1)), wetM: check.wetM, offSquareDeg: check.offSquareDeg, text: `${label}: fails the bridge rule (wet ${check.wetM} m, ${check.offSquareDeg} degrees; rule ${RULE.maxWet} m, ${RULE.maxDeg} degrees) until ${main ? 'the crossing window' : 'the moved creek'}` });
  }

  return {
    version: D3_VERSION, seed, region: 'ada', asOf: null, site: SITE, numbers: { rail: RAIL, street: STREET, d3: D3 },
    land: { troughX: [SITE.z0, -105, -20, 5, 92, SITE.z1].map(z => [r3(land.troughX(z)), z]), riverRaw: river.raw.map(p => [r3(p[0]), p[1]]), squared: river.squared, creek: land.creek },
    lines, islands, station, rail: { switches, platform: station.platform, depotX: X, tracks: Object.fromEntries(Object.entries(tracks).map(([k, v]) => [k, v])), marks: M, turntable: tt },
    corridors: [], areas: [], buildings, empty: [], walks: { runs: [], modules: [] }, pads, padRects: pads.map(r => r.map(v => v / TILE_M)), padLevels,
    baseLand: land.base, openFailures, d3: true,
  };
}
