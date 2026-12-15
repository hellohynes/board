// The D3 planner (town build plan 1, commit 3a): the terminal, its lines and the graybox stand-ins on today's land and
// river. Run: node --test --test-concurrency=1 themes/town/tools/plan-d3.test.mjs
// The release and sweep cases run on routes assembled from the plan's own track segments, not on the tool's geometry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planD3, D3_VERSION, wetOf } from '../../../town/engine/frontier/plan-d3.js';
import { planFrontier, frontierLayout } from '../../../town/engine/frontier/plan.js';
import { generateTerrain, CHANNELS } from '../../../town/engine/terrain-gen.js';
import { releasePlan } from '../../../town/engine/frontier/release.js';
import { reversed } from '../../../town/engine/frontier/terminal.js';
import { consistFrom, sweep } from '../../../town/engine/frontier/trunk-geom.js';
import { bridgeCheck, crossingPoint } from '../../../town/engine/frontier/water-check.js';
import { D3 } from '../../../town/engine/frontier/layout-d3.js';

const TOWN = new URL('../../../town/', import.meta.url), THEME = new URL('../', import.meta.url);
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', TOWN)));
const capFile = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, TOWN)));
const snap = JSON.parse(readFileSync(new URL('data/sample.json', TOWN)));
const caps = capFile.assets, consist = consistFrom(capFile), cons = { train: consist, engine: consist.slice(0, 2), stock: consist.slice(2) };
const TRAIN = consist.reduce((t, c) => t + c.len, 0);
const plan = planD3({ snap, caps });
const proposal4 = JSON.parse(readFileSync(new URL('town-plan-4-results.json', THEME)));

const len = pts => pts.slice(1).reduce((t, p, k) => t + Math.hypot(p[0] - pts[k][0], p[1] - pts[k][1]), 0);

// ---- routes from the plan's own track segments: a train's path from a buffer stop outward is the platform track, then
// the lines it runs on. A line that starts on the route so far (a turnout) cuts the route there; a route that ends on
// the next line (a reverse pair or crossover landing) goes on along it. The result is put on a uniform 0.5 m step.
const T = plan.rail.tracks;
const nearest = (pts, p) => pts.reduce((b, q, i) => { const d = Math.hypot(q.x - p.x, q.z - p.z); return d < b.d ? { i, d } : b; }, { i: 0, d: Infinity });
function chain(ids, cutAt = {}) {
  let out = [];
  for (const id of ids) {
    const seg = T[id];
    if (!out.length) { out = seg.slice(); continue; }
    const on = nearest(out, seg[0]);
    if (on.d < 0.3) { out = out.slice(0, on.i + 1).concat(seg.slice(1)); continue; }        // diverges from the route so far
    const land = nearest(seg, out.at(-1)); assert.ok(land.d < 0.3, `${id} does not meet the route (${land.d.toFixed(2)} m)`);
    out = out.concat(seg.slice(land.i + 1));                                                 // the route lands on this line
  }
  return out;
}
function uniform(pts, step = 0.5) {
  const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
  const out = []; let j = 0;
  for (let s = 0; s <= cum.at(-1) + 1e-9; s += step) { while (j < pts.length - 2 && cum[j + 1] < s) j++; const t = (s - cum[j]) / ((cum[j + 1] - cum[j]) || 1); out.push({ x: pts[j].x + (pts[j + 1].x - pts[j].x) * t, z: pts[j].z + (pts[j + 1].z - pts[j].z) * t, s, k: pts[j].k }); }
  return out;
}
const R = pts => uniform(pts);
const NORTH = ['rail:north'], WEST = ['rail:north', 'rail:west'], SOUTH = ['rail:north', 'rail:west', 'rail:south'];
const routes = [
  ['P1', 'north', ['station:p1', ...NORTH]], ['P1', 'west', ['station:p1', ...WEST]], ['P1', 'south', ['station:p1', ...SOUTH]],
  ['P2', 'north', ['station:frontier', ...NORTH]], ['P2', 'west', ['station:frontier', ...WEST]], ['P2', 'south', ['station:frontier', ...SOUTH]],
  ['P3', 'north', ['station:p3', 'rail:crossover', ...NORTH]], ['P3', 'west', ['station:p3', 'rail:crossover', ...WEST]], ['P3', 'south', ['station:p3', 'rail:crossover', ...SOUTH]],
  ['P3', 'east', ['station:p3', 'rail:east']], ['G', 'east', ['station:g', 'rail:east']],
].map(([from, leg, ids]) => ({ id: `${from}:${leg}`, from, leg, pts: R(chain(ids)) }));
const sidingOf = (id, parent, rail) => { const pts = R(chain([parent, rail])), start = T[rail][0]; return { id, pts, pointsS: pts[nearest(pts, start).i].s, points: [start.x, start.z], end: [pts.at(-1).x, pts.at(-1).z] }; };
const sheds = [sidingOf('loco shed', 'station:p1', 'rail:loco'), sidingOf('carriage shed', 'station:g', 'rail:carriage')];
const geo = { routes, sheds, marks: plan.rail.marks };

test('the buffer stops stand at z 140 (the goods road at 130) and each platform track runs straight from its stop', () => {
  const stops = Object.fromEntries(plan.station.buffers.map(b => [b.id, b]));
  assert.deepEqual(['p1', 'p2', 'p3'].map(k => stops[k].z), [140, 140, 140]);
  assert.equal(stops.g.z, 130, 'the goods road stop is 10 m further north');
  assert.ok(plan.station.buffers.every(b => b.dir[0] === 0 && b.dir[1] === 1), 'every stop faces south, away from its track');
  const straight = Object.fromEntries(['p1', 'p2', 'p3', 'g'].map((k, i) => [k, plan.station.tracks[i]]));
  for (const k of ['p1', 'p2', 'p3']) assert.ok(len(straight[k]) >= D3.plat + D3.after - 1e-6 && straight[k].every(p => p[0] === straight[k][0][0]), `${k} is straight for ${D3.plat + D3.after} m`);
  assert.ok(len(straight.g) >= D3.plat + D3.after - 10 - 1e-6 && straight.g.every(p => p[0] === straight.g[0][0]), 'g is straight to the same line as the others (143 m from its stop)');
  assert.ok(Math.abs(straight.p2[0][1] - 140) < 1e-9 && Math.abs(straight.g[0][1] - 130) < 1e-9, 'each polyline starts at its stop');
});

test('engine release on the plan\'s own tracks: every move stays on track, with proposal 4\'s numbers', () => {
  const release = releasePlan(geo, D3, cons);
  assert.equal(release.ok, true);
  const moves = release.cases.flatMap(c => c.steps);
  assert.ok(moves.every(m => m.offTrack === 0), 'no move runs a truck off the track');
  // the plan's lines end 48 m past the map edge (the tool's ran 400 m), so the leaving moves are shorter; the crossover lands
  // 2.8 cm off the trunk in the tool's geometry and on it in the plan, which moves a body gap by up to 0.02 m
  const near = (a, b, path) => {
    if (typeof a === 'number' && typeof b === 'number') return path.endsWith('.meters') ? true : Math.abs(a - b) <= 0.03 || assert.fail(`${path}: ${a} against proposal 4's ${b}`);
    if (a && typeof a === 'object') for (const k of Object.keys(b)) near(a[k], b[k], `${path}.${k}`);
    else assert.deepEqual(a, b, path);
  };
  near(JSON.parse(JSON.stringify(release)), proposal4.release, 'release');
  const other = release.cases.flatMap(c => c.steps).filter(m => !m.move.startsWith('E2 and the stock leave')), was = proposal4.release.cases.flatMap(c => c.steps).filter(m => !m.move.startsWith('E2 and the stock leave'));
  assert.deepEqual(other.map(m => m.meters), was.map(m => m.meters), 'every move that does not run out along a line is the same length');
});

const sw = (track, s0, s1, solids = []) => sweep(track, consist, s0, s1, solids, 0.5);
// runOut: how far short of the buffer stop a siding sweep starts and ends (the tool's run to the stop itself, for the off-track check)
const sweepsOf = (solidsFor = () => [], runOut = 0) => {
  const out = [];
  for (const r of routes) { const arr = reversed(r.pts), S = arr.pts.at(-1).s; out.push({ id: r.id, in: sw(arr, TRAIN, S - 3, solidsFor(r.id)), out: sw({ pts: r.pts }, 3 + TRAIN, r.pts.at(-1).s, solidsFor(r.id)) }); }
  const eng = consist.slice(0, 2), L = eng.reduce((t, c) => t + c.len, 0);
  for (const s of sheds) { const S = s.pts.at(-1).s, f = (tr, a, b) => sweep(tr, eng, a, b, solidsFor(`siding: ${s.id}`), 0.5); out.push({ id: `siding: ${s.id}`, in: f({ pts: s.pts }, L + runOut, S - 1), out: f(reversed(s.pts), L + 1, S - runOut) }); }
  return out;
};
test('the sweeps on the plan\'s own tracks: 0 off track, worst body gap 0.11 m and overhang 0.06 m', () => {
  const all = sweepsOf(), parts = all.flatMap(s => [s.in, s.out]);
  assert.equal(parts.reduce((t, p) => t + p.offTrack, 0), 0);
  assert.equal(Math.min(...parts.map(p => p.minBodyGap).filter(Number.isFinite)), 0.11);
  // 0.07 where the tool's geometry says 0.06: the crossover lands 2.8 cm off the trunk there, and on it in the plan
  assert.ok(Math.abs(Math.max(...parts.map(p => p.worstOverhang)) - 0.06) <= 0.011);
});

test('the east rail bridge passes the bridge rule on the plan\'s river, at the same crossing', () => {
  const river = plan.lines.find(l => l.id === 'river:main'), east = plan.lines.find(l => l.id === 'rail:east');
  const cross = crossingPoint(east.pts, river.pts);
  assert.ok(Math.hypot(cross.at[0] - 111.1, cross.at[1] + 146.3) < 0.5, `crossing at ${cross.at.map(v => v.toFixed(1))}`);
  const check = bridgeCheck(east.pts, wetOf([river]), cross.at, { maxWet: 5, maxErr: 0.25, maxDeg: 2, bank: 3 });
  assert.ok(check.ok, `wet ${check.wetM} m, ${check.offSquareDeg} degrees`);
  assert.deepEqual(plan.openFailures, [], 'no bridge failure is left for the overlay to list');
});

test('the river is today\'s outside the crossing window, and the creek joins from the east bank south of the east line without crossing a rail', () => {
  const today = planFrontier({ snap, caps }), a = today.lines.find(l => l.id === 'river:main'), b = plan.lines.find(l => l.id === 'river:main');
  const dry = (l, k) => l.pts.map((p, i) => [p, l.halves[i]]).filter(([p]) => p[1] >= -99).map(([p, h]) => [p, h][k]);   // the window's reach ends at z -101
  assert.deepEqual(dry(b, 0), dry(a, 0));
  assert.deepEqual(dry(b, 1), dry(a, 1));
  assert.deepEqual(plan.islands, today.islands);
  const creek = plan.lines.find(l => l.id === 'river:creek'), end = creek.pts.at(-1), near = b.pts.reduce((q, p) => (Math.abs(p[1] - end[1]) < Math.abs(q[1] - end[1]) ? p : q));
  assert.ok(creek.pts[0][0] >= 168 && Math.abs(end[0] - near[0]) < b.halves[b.pts.indexOf(near)], `the creek ends at ${end}, the river's center there is ${near}`);
  for (const r of plan.lines.filter(l => l.kind === 'rail')) assert.equal(crossingPoint(r.pts, creek.pts), null, `${r.id} crosses the creek`);
});

// The generated ground, not the plan's polylines: the page draws the water from this raster.
const wetAt = (() => { const t = generateTerrain(frontierLayout(plan)), at = (x, z, c) => { const A = Math.min(Math.max((x - t.x0) / t.cell, 0), t.W - 1.001), B = Math.min(Math.max((z - t.z0) / t.cell, 0), t.H - 1.001), i = Math.floor(A), j = Math.floor(B), q = (jj, ii) => t.data[(jj * t.W + ii) * CHANNELS + c]; return (1 - (B - j)) * ((1 - (A - i)) * q(j, i) + (A - i) * q(j, i + 1)) + (B - j) * ((1 - (A - i)) * q(j + 1, i) + (A - i) * q(j + 1, i + 1)); }; return (x, z) => at(x, z, 1) > 0; })();
const wetRuns = (pts, step = 0.25) => { const runs = []; let cur = null; for (let k = 1; k < pts.length; k++) { const [a, b] = [pts[k - 1], pts[k]], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let d = 0; d < L; d += step) { const x = a[0] + (b[0] - a[0]) * d / L, z = a[1] + (b[1] - a[1]) * d / L, w = wetAt(x, z); if (w && !cur) cur = { from: [x, z], len: 0 }; if (w && cur) cur.len += step; if (!w && cur) { runs.push(cur); cur = null; } } } if (cur) runs.push(cur); return runs; };

test('on the generated ground the east line crosses water once, 5 m or less, and the rails cross nothing else', () => {
  const east = plan.lines.find(l => l.id === 'rail:east');
  const runs = wetRuns(east.pts);
  assert.equal(runs.length, 1, JSON.stringify(runs));
  assert.ok(runs[0].len <= 5, `${runs[0].len} m wet at ${runs[0].from.map(v => v.toFixed(1))}`);
  for (const r of plan.lines.filter(l => l.kind === 'rail' && l.id !== 'rail:east')) assert.equal(wetRuns(r.pts, 0.5).length, 0, `${r.id} runs through water`);
});

test('the road bridges at z -18, -64 and -156 span 40 m or less of water, with the river within 10 degrees of square', () => {
  const river = plan.lines.find(l => l.id === 'river:main');
  for (const z of [-18, -64, -156]) {
    const xs = []; for (let x = 20; x <= 168; x += 0.25) if (wetAt(x, z)) xs.push(x);
    const span = xs.at(-1) - xs[0], k = river.pts.findIndex(p => p[1] >= z), tan = [river.pts[k + 1][0] - river.pts[k - 1][0], river.pts[k + 1][1] - river.pts[k - 1][1]], off = Math.atan2(Math.abs(tan[0]), Math.abs(tan[1])) * 180 / Math.PI;
    assert.ok(span <= 40 && off <= 10, `z ${z}: ${span} m of water, ${off.toFixed(1)} degrees off square`);
  }
});

test('every graybox and the goods shed clears every train sweep by 1 m or more', () => {
  const solids = plan.buildings.map(b => ({ id: b.id, r: b.rect, own: b.id === 'graybox:loco-shed' ? 'siding: loco shed' : b.id === 'graybox:carriage-shed' ? 'siding: carriage shed' : null }));
  const all = sweepsOf(id => solids.filter(s => s.own !== id), 3).flatMap(s => [{ id: s.id, ...s.in }, { id: s.id, ...s.out }]).filter(p => Number.isFinite(p.nearest)), low = all.reduce((b, p) => (p.nearest < b.nearest ? p : b));
  assert.ok(low.nearest >= 1 - 1e-9, `${low.id}: ${low.nearestAt} is ${low.nearest} m away`);
});

test('the same inputs give the same plan', () => {
  const json = p => JSON.stringify(p, (k, v) => (typeof v === 'function' ? undefined : v));
  assert.equal(json(planD3({ snap, caps })), json(plan));
  assert.equal(plan.version, D3_VERSION);
});

test('where one rail meets another in the throat, the generated rails meet level', () => {
  const t = generateTerrain(frontierLayout(plan)), F = Object.fromEntries(t.routes.map(r => [r.id, r.f]));
  const at = (id, x, z) => { const pts = plan.lines.find(l => l.id === id).pts; let bi = 0, bd = Infinity; pts.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - z); if (d < bd) { bd = d; bi = i; } }); return F[id][bi]; };
  const joins = [['station:p1', 'rail:north', -11, -85], ['station:g', 'rail:east', -6.5, -85], ['rail:crossover', 'rail:north', -11, -57.2], ['rail:west', 'rail:north', -11, -86.5], ['rail:south', 'rail:west', -88.1, -154.6]];
  for (const [a, b, x, z] of joins) assert.ok(Math.abs(at(a, x, z) - at(b, x, z)) < 0.05, `${a} and ${b} differ by ${(at(a, x, z) - at(b, x, z)).toFixed(2)} m at ${x}, ${z}`);
});

test('the station and the turntable stand on graded ground, level with the rails they serve', () => {
  const t = generateTerrain(frontierLayout(plan)), F = Object.fromEntries(t.routes.map(r => [r.id, r.f]));
  const h = (x, z) => { const a = Math.min(Math.max((x - t.x0) / t.cell, 0), t.W - 1.001), b = Math.min(Math.max((z - t.z0) / t.cell, 0), t.H - 1.001), i = Math.floor(a), j = Math.floor(b), q = (jj, ii) => t.data[(jj * t.W + ii) * 9]; return (1 - (b - j)) * ((1 - (a - i)) * q(j, i) + (a - i) * q(j, i + 1)) + (b - j) * ((1 - (a - i)) * q(j + 1, i) + (a - i) * q(j + 1, i + 1)); };
  const span = ([x0, z0, x1, z1]) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const v = h(x0 + (x1 - x0) * i / 8, z0 + (z1 - z0) * j / 8); lo = Math.min(lo, v); hi = Math.max(hi, v); } return { lo, hi }; };
  const station = F['station:frontier'][0];
  for (const id of ['graybox:head', 'graybox:concourse', 'graybox:platform-island', 'graybox:platform-side']) {
    const { lo, hi } = span(plan.buildings.find(b => b.id === id).rect);
    assert.ok(hi - lo < 0.1, `${id}: the ground under it runs ${lo.toFixed(2)} to ${hi.toFixed(2)} m`);
    assert.ok(Math.abs(lo - station) < 0.1, `${id}: the ground is ${lo.toFixed(2)} m, the rails are at ${station.toFixed(2)} m`);
  }
  // the table is round: its footprint is the circle, not the square around it (the square's corner reaches into P1's formation)
  const tt = plan.buildings.find(b => b.id === 'graybox:turntable'), r = tt.size[0] / 2, end = F['rail:loco'].at(-1);
  let lo = Infinity, hi = -Infinity; for (let ring = 0; ring <= 4; ring++) for (let a = 0; a < 16; a++) { const v = h(tt.x + Math.cos(a * Math.PI / 8) * r * ring / 4, tt.z + Math.sin(a * Math.PI / 8) * r * ring / 4); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(hi - lo < 0.1, `turntable: the ground under it runs ${lo.toFixed(2)} to ${hi.toFixed(2)} m`);
  assert.ok(Math.abs(lo - end) < 0.1, `turntable: the ground is ${lo.toFixed(2)} m, the siding ends at ${end.toFixed(2)} m`);
});
