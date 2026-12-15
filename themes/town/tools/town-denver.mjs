// Town one-town plan, section 3 (the Denver drawing round): two street grids 45 degrees apart that meet along a seam, the
// civic square on the seam, on D3's station, rail and pinned river. Tools only: nothing here changes the planner, the
// terrain generator or a version. The geometry is town/engine/frontier/denver.js (pure); this file feeds it the site,
// scans the free choices (seam row, turned grid's angle and offset, the square's place), runs the rules, and draws.
// Writes town-structure-denver.png and town-plan-5-results.json into <out dir>.
// Usage: node town-denver.mjs <out dir> [--baseline] [--no-draw] [--scan]   (--baseline: D3's own lattice only, to prove the port against proposal 4; --no-draw: results only, no browser)
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
import { planD3 } from '../../../town/engine/frontier/plan-d3.js';
import { frontierLayout } from '../../../town/engine/frontier/plan.js';
import { generateTerrain, CHANNELS } from '../../../town/engine/terrain-gen.js';
import { buildTerminal } from '../../../town/engine/frontier/terminal.js';
import { shedWalls, releasePlan } from '../../../town/engine/frontier/release.js';
import { consistFrom } from '../../../town/engine/frontier/trunk-geom.js';
import { crossingPoint, rectToWater, bridgeCheck } from '../../../town/engine/frontier/water-check.js';
import { accessCheck, buildGraph } from '../../../town/engine/frontier/streets.js';
import { D3, civicFor, creekFor, goodsLane } from '../../../town/engine/frontier/layout-d3.js';
import { DENVER } from '../../../town/engine/frontier/themes/denver.js';
import { buildDenver, adjacency, RULE, lotOf, lotsOf, slotPoly, junctionAngles, vOf, footbridgeCandidates, footbridgeWay, FOOT } from '../../../town/engine/frontier/denver.js';

const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const args = process.argv.slice(2), BASELINE = args.includes('--baseline'), outDir = args.find(a => !a.startsWith('--')) || '.';
const TOWN = new URL('../../../town/', import.meta.url);
const snap = JSON.parse(readFileSync(new URL('data/sample.json', TOWN)));
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', TOWN)));
const capFile = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, TOWN)));
const SITE = { x0: -168, x1: 168, z0: -186, z1: 186 }, P = D3, X = P.X, ZB = P.zb, MAIN = ZB + 28, COL = X + 2.25;

// ---- the site: D3's plan, its rails, the generator's water
const plan = planD3({ snap, caps: capFile.assets }), layout = frontierLayout(plan);
const terrain = generateTerrain(layout);
const hAt = (x, z, c) => { const a = Math.min(Math.max((x - terrain.x0) / terrain.cell, 0), terrain.W - 1.001), b = Math.min(Math.max((z - terrain.z0) / terrain.cell, 0), terrain.H - 1.001), i = Math.floor(a), j = Math.floor(b), q = (jj, ii) => terrain.data[(jj * terrain.W + ii) * CHANNELS + c]; return (1 - (b - j)) * ((1 - (a - i)) * q(j, i) + (a - i) * q(j, i + 1)) + (b - j) * ((1 - (a - i)) * q(j + 1, i) + (a - i) * q(j + 1, i + 1)); };
const riverLines = plan.lines.filter(l => l.kind === 'river'), river = riverLines.find(l => l.id === 'river:main').pts;
const nearestRiver = (x, z) => { let best = null, bd = 1e9; for (const r of riverLines) for (const p of r.pts) { const d = (p[0] - x) ** 2 + (p[1] - z) ** 2; if (d < bd) { bd = d; best = r.id; } } return best; };
const nx = SITE.x1 - SITE.x0 + 1, nz = SITE.z1 - SITE.z0 + 1, label = new Uint8Array(nx * nz);
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const x = SITE.x0 + i, z = SITE.z0 + j; if (hAt(x, z, 1) > 0) label[j * nx + i] = nearestRiver(x, z) === 'river:main' ? 1 : 2; }
const grid = { x0: SITE.x0, z0: SITE.z0, res: 1, nx, nz, label };
const riverX = z => { let b = null, dd = 1e9; for (const p of river) { const d = Math.abs(p[1] - z); if (d < dd) { dd = d; b = p[0]; } } return b; };
const inMap = (x, z) => x >= SITE.x0 && x <= SITE.x1 && z >= SITE.z0 && z <= SITE.z1;

// the plan's own water (frontier-d3-4): the crossing window at the east bridge and the moved creek are in the planner, so the
// generator's raster is the water the blocks are fitted on
const eastLine = plan.lines.find(l => l.id === 'rail:east').pts, cross0 = crossingPoint(eastLine, river), cross = cross0 && inMap(...cross0.at) ? cross0 : null;
const creek = creekFor(P, riverX), W = { water: (x, z) => label[Math.round(z - SITE.z0) * nx + Math.round(x - SITE.x0)] }; W.wet = (x, z) => W.water(x, z) > 0;
const wet = new Uint8Array(nx * nz); for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) wet[j * nx + i] = W.water(SITE.x0 + i, SITE.z0 + j);
const isWet = q => wet[q] > 0, wetCells = []; for (let q = 0; q < wet.length; q++) if (wet[q]) wetCells.push([SITE.x0 + (q % nx), SITE.z0 + Math.floor(q / nx)]);
let eastBank = -Infinity; for (let j = 0; j < nz; j++) { const z = SITE.z0 + j; if (z < -110 || z > 30) continue; for (let i = nx - 1; i >= 0; i--) if (wet[j * nx + i] === 1 && SITE.x0 + i > 40) { eastBank = Math.max(eastBank, SITE.x0 + i + 0.5); break; } }

// reserved ground, as proposal 4 kept it: the station straight, the head, the goods shed, the sheds with their walls, the turntable
const geo = buildTerminal(P), consist = consistFrom(capFile), cons = { train: consist, engine: consist.slice(0, 2), stock: consist.slice(2) }, release = releasePlan(geo, P, cons);
const bbox = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
const goods = [X + 16, ZB - 44, X + 24, ZB - 12], tt = release.turntable, ttR = tt.diameterM / 2;
const shedBoxes = geo.sheds.map(s => bbox(shedWalls(s, 4, Math.min(26, s.len + 8)).outline));
const reserve = [[X - 12, ZB - 50, X + 16, ZB], [X - 16, ZB, X + 20, ZB + 21], goods, ...shedBoxes, [tt.at[0] - ttR, tt.at[1] - ttR, tt.at[0] + ttR, tt.at[1] + ttR]];
const forecourt = [X - 16, MAIN - RULE.mainHalf, X + 20, MAIN + RULE.mainHalf];
const lines = plan.lines.filter(l => l.kind === 'rail').map(l => ({ id: l.id, pts: l.pts.filter((_, i) => i % 4 === 0 || i === l.pts.length - 1) }));
const trackSegs = lines.flatMap(l => l.pts.slice(1).map((b, i) => [l.pts[i], b])).filter(([a, b]) => inMap(...a) || inMap(...b));

const CIVIC = civicFor(P);                                               // D3's square beside the depot (the baseline's)
const ctx = { site: SITE, main: MAIN, col: COL, forecourt, trackSegs, reserve, wet: W.wet, wetCells, eastBank, riverX, center: CIVIC.center, civic: CIVIC.rect,
  waterNear: (x, z, h) => rectToWater([x, z, x, z], grid, isWet, h + 1) < h, rectToWater: (r, within) => rectToWater(r, grid, isWet, within) };
const sq = (cx, cz, along = 'center') => [cx - 23, cz - 18, cx + 23, cz + 18];

export { plan, ctx, grid, SITE, P, X, ZB, MAIN, COL, reserve, forecourt, lines, release, geo, wet, W, cross, creek, eastBank, riverX, inMap, sq, goodsLane, civicFor, CIVIC };


// ---- one candidate layout, with the freight road, goods lane and square walks, and the access rule applied to every block
const pitchA = RULE.block[0] + RULE.street, anchor = COL - RULE.block[0] / 2, goodsDoor = [goods[2], (goods[1] + goods[3]) / 2];
const faceMid = (s, row) => { const v = vOf(s.u), a = s.size[0] / 2, b = row ? s.size[1] : 0; return [s.o[0] + s.u[0] * a + v[0] * b, s.o[1] + s.u[1] * a + v[1] * b]; };
export function layoutFor(opts, civic = CIVIC.rect, walks = 'depot') {
  const b = buildDenver(ctx, { ...opts, square: opts.denver === false ? null : civic });
  const c = [(civic[0] + civic[2]) / 2, (civic[1] + civic[3]) / 2], extra = [];
  const gl = goodsLane(P, forecourt, RULE.mainHalf); if (gl) extra.push(gl);
  extra.push({ id: 'freight road', kind: 'freight', half: 3, pts: [goodsDoor, [anchor + pitchA - RULE.street / 2, goodsDoor[1]]] });
  if (walks === 'depot') { const behind = civic[1] - RULE.street / 2; extra.push({ id: 'square walks', kind: 'walk', pts: [[c[0], MAIN], c, [c[0], behind]] }, { id: 'square walks', kind: 'walk', pts: [[civic[0] - RULE.street / 2, c[1]], c, [civic[2] + RULE.street / 2, c[1]]] }); }
  else if (b.seam && civic[1] < b.seam.z && civic[3] > b.seam.z) extra.push({ id: 'square walks', kind: 'walk', pts: [[civic[0] - RULE.boulevardHalf - 1, c[1]], c, [civic[2] + RULE.boulevardHalf + 1, c[1]]] });   // through the square, from one end of the boulevard to the other
  else extra.push({ id: 'square walks', kind: 'walk', pts: [c, [c[0], b.seam.z]] });
  // a footbridge, when asked for (opts.footbridgeZ): the cross street at that row crosses the railway on foot
  const foot = footbridgeCandidates(ctx, b.ways), bridge = opts.footbridgeZ === undefined ? null : foot.find(f => f.z === opts.footbridgeZ && f.ok) || null;
  if (opts.footbridgeZ !== undefined && !bridge) throw new Error(`no footbridge fits on z ${opts.footbridgeZ}`);
  if (bridge) extra.push(footbridgeWay(bridge));
  const ways = [...b.ways.filter(w => w.kind !== 'lane'), ...extra, ...b.ways.filter(w => w.kind === 'lane')];
  // a block stands only when every one of its twelve lots has a street in front that walks to the square and takes a delivery (a street cut short by the square or a track leaves the lots beyond its end with nothing)
  const pre = accessCheck(ways, { entrances: b.slots.flatMap(s => lotsOf(s).map(l => ({ id: `${s.key}#${l.i}`, at: l.front }))), square: c, freight: goodsDoor });
  for (const s of [...b.slots]) { const bad = pre.rows.filter(r => r.id.startsWith(`${s.key}#`) && !r.ok); if (bad.length) { s.why = `access: ${bad[0].why}`; b.slots.splice(b.slots.indexOf(s), 1); b.rejected.push(s); } }
  adjacency(b.slots);
  return { ...b, ways, civic, center: c, access: pre, foot, bridge };
}

if (BASELINE) {
  const b = layoutFor({ denver: false }), near = b.slots.filter(s => s.bank === 'near'), far = b.slots.filter(s => s.bank === 'far');
  console.log('baseline D3 lattice:', near.length, 'near,', far.length, 'far;', near.map(s => s.key).join(' '), '|', far.map(s => s.key).join(' '));
  const prior = JSON.parse(readFileSync(new URL('../town-plan-4-results.json', import.meta.url)));
  const a = new Set(prior.slots.map(s => s.key)), c = new Set(b.slots.map(s => s.key));
  console.log('proposal 4 keys not in port:', [...a].filter(k => !c.has(k)), 'port keys not in proposal 4:', [...c].filter(k => !a.has(k)));
  const adjSame = prior.slots.every(ps => { const q = b.slots.find(s => s.key === ps.key); return q && Math.abs(q.distM - ps.distM) < 0.2 && q.bank === ps.bank; });
  console.log('same bank and distance to the square for every slot:', adjSame);
  process.exit(0);
}


const OUT = outDir, scratch = process.env.DENVER_SCRATCH || outDir;

const pu = RULE.block[0] + RULE.street, pv = RULE.block[1] + RULE.street, N = 6;    // the turned grid's offset is a/N of a pitch along u and b/N along v
const originFor = (angle, a, b) => { const t = angle * Math.PI / 180, u = [Math.cos(t), Math.sin(t)], v = vOf(u); return [u[0] * a * pu / N + v[0] * b * pv / N, u[1] * a * pu / N + v[1] * b * pv / N]; };
// the seam rows scanned. The fourth cross street (z -18) cannot carry it: the side street beside the station is cut at the turntable from z -39 to -17, so the outer grid is cut off. The fifth (z -64) works but leaves room for one outer block (14 near-bank blocks, 1 outer), so it is not a Denver
const crossZs = [120, 74, 28];
// ---- the scan (node town-denver.mjs <dir> --scan): where the seam runs, the turned grid's angle and offset, then the square. The choices below came from it.
export function runScan() {
// ---- the scan: where the seam runs (a downtown cross street), the turned grid's angle and offset, then the square
const stage1 = [];
for (const seamZ of crossZs) for (const angle of [45, -45]) for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
  const o = buildDenver(ctx, { seamZ, angle, origin: originFor(angle, a, b), square: null }), near = o.slots.filter(s => s.bank === 'near');
  stage1.push({ seamZ, angle, a, b, nearBlocks: near.length, g2: near.filter(s => s.grid === 'G2').length, g1: near.filter(s => s.grid === 'G1').length, wedges: o.wedges.length, wedgeM2: o.wedges.reduce((t, w) => t + w.areaM2, 0) });
}
stage1.sort((p, q) => q.nearBlocks - p.nearBlocks || q.wedgeM2 - p.wedgeM2 || p.seamZ - q.seamZ);
console.log('stage 1: best of', stage1.length); for (const r of stage1.slice(0, 8)) console.log(JSON.stringify(r));
const bySeam = Object.fromEntries(crossZs.map(z => [z, stage1.filter(r => r.seamZ === z)[0]]));
console.log('best per seam row:', JSON.stringify(bySeam));
writeFileSync(`${outDir}/denver-scan1.json`, JSON.stringify(stage1));

// stage 2: the square on the seam. It straddles the boulevard or stands against its north or south side, 46 x 36 m, anywhere west of the side street beside the station
const depotAt = [X - 5, ZB + 6], stage2 = [];
for (const seamZ of crossZs) for (const base of stage1.filter(r => r.seamZ === seamZ).slice(0, 4)) for (let cx = -146; cx <= -52; cx += 4) for (const where of ['on', 'north', 'south']) {
  const civic = squareAt(seamZ, cx, where); if (civic[0] < SITE.x0 + RULE.edgeClear || civic[2] > anchor - RULE.street / 2 - RULE.streetHalf) continue;
  const o = layoutFor({ seamZ, angle: base.angle, origin: originFor(base.angle, base.a, base.b) }, civic, 'seam'), near = o.slots.filter(s => s.bank === 'near'), c = o.center;
  stage2.push({ seamZ, angle: base.angle, a: base.a, b: base.b, cx, where, nearBlocks: near.length, g2: near.filter(s => s.grid === 'G2').length, wedges: o.wedges.length, wedgeM2: o.wedges.reduce((t, w) => t + w.areaM2, 0), toDepotM: +Math.hypot(c[0] - depotAt[0], c[1] - depotAt[1]).toFixed(0), farBlocks: o.slots.filter(s => s.bank === 'far').length, accessFails: o.rejected.filter(r => /^access/.test(r.why || '')).length });
}
stage2.sort((p, q) => q.nearBlocks - p.nearBlocks || q.wedgeM2 - p.wedgeM2 || p.toDepotM - q.toDepotM);
console.log('stage 2:', stage2.length); for (const r of stage2.slice(0, 6)) console.log(JSON.stringify(r));
for (const z of crossZs) console.log('seam', z, 'best:', JSON.stringify(stage2.find(r => r.seamZ === z)));
writeFileSync(`${outDir}/denver-scan2.json`, JSON.stringify(stage2));
}

if (args.includes('--scan')) { runScan(); process.exit(0); }

// ---- the seed: what a Denver drawing is, in a few numbers (the rest is D3's own lattice and rules)
export const SEED = {
  id: 'denver', gridAngleDeg: 45, blockM: RULE.block, streetM: RULE.street, laneM: RULE.lanes, boulevardM: RULE.boulevardHalf * 2,
  options: {
    A: { name: 'the seam on the third cross street (the most blocks)', seamZ: 28, angle: -45, offset: [0, 5], squareX: -122, squareOn: 'north' },
    B: { name: 'the seam on the second cross street', seamZ: 74, angle: -45, offset: [1, 5], squareX: -138, squareOn: 'north' },
    'A+': { name: 'option A with a footbridge over the railway (z -64)', ...DENVER.layout },       // the Denver theme's seed: the one place these numbers live
    C: { name: 'the seam beside the depot (the most outer grid)', seamZ: 120, angle: -45, offset: [4, 3], squareX: -134, squareOn: 'north' },
  },
};

// ---- the three drawings: the layout, its rules measured, and the numbers
import { distSegPoly } from '../../../town/engine/frontier/denver.js';
const centerOf = r => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
function measure(key, o) {
  const choice = SEED.options[key], civic = squareAt(choice.seamZ, choice.squareX, choice.squareOn);
  const b = layoutFor({ seamZ: choice.seamZ, angle: choice.angle, origin: originFor(choice.angle, ...choice.offset), footbridgeZ: choice.footbridgeZ }, civic, 'seam');
  const sqC = b.center, all = b.slots, near = all.filter(s => s.bank === 'near'), far = all.filter(s => s.bank === 'far');
  // lot access: every lot's front point walks to the square and takes a delivery from the goods shed
  const lotAccess = accessCheck(b.ways, { entrances: all.flatMap(s => lotsOf(s).map(l => ({ id: `${s.key}:${l.i}`, at: l.front }))), square: sqC, freight: goodsDoor });
  const g = buildGraph(b.ways.filter(w => w.kind !== 'walk' && w.kind !== 'freight')), jn = junctionAngles(g, { acute: 60 });
  const seamJ = jn.acute.filter(j => j.ways.some(w => /Broadway|turned/.test(w)) && j.ways.some(w => /Broadway|side street 0|side street -|N cross street/.test(w)));
  const inside = p => p[0] > SITE.x0 + RULE.edgeClear + 1 && p[0] < SITE.x1 - RULE.edgeClear - 1 && p[1] > SITE.z0 + RULE.edgeClear + 1 && p[1] < SITE.z1 - RULE.edgeClear - 1;
  const turn = lotAccess.deadEnds.filter(p => inside(p) && b.ways.some(w => w.kind === 'street' && w.pts.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.2)));
  const clear = s => ({ trackM: +Math.min(...trackSegs.map(([a, c]) => distSegPoly(a, c, s.poly))).toFixed(1), waterM: +(s.u[0] === 1 && s.u[1] === 0 ? rectToWater([s.o[0], s.o[1], s.o[0] + s.size[0], s.o[1] + s.size[1]], grid, isWet, 40) : 99).toFixed(1) });
  const slots = all.map(s => ({ key: s.key, grid: s.grid, bank: s.bank, distM: s.distM, adj: s.adj, o: s.o.map(v => +v.toFixed(2)), u: s.u.map(v => +v.toFixed(4)), size: s.size, poly: s.poly.map(p => p.map(v => +v.toFixed(2))), clear: clear(s), lots: lotsOf(s).map(l => ({ i: l.i, center: l.center.map(v => +v.toFixed(2)), front: l.front.map(v => +v.toFixed(2)), rotDeg: +(l.rot * 180 / Math.PI).toFixed(1) })) }));
  const lots = all.length * 12, wedges = b.wedges.map(w => ({ key: w.key, areaM2: w.areaM2, poly: w.poly.map(p => p.map(v => +v.toFixed(2))), distM: w.distM }));
  return { key, choice, b, civic, sqC, near, far, lotAccess, jn, seamJ, turn, slots, wedges, lots, lotsNear: near.length * 12, farthestM: Math.max(...all.map(s => s.distM)) };
}
// the boulevard's center is 2 m north of the cross street's (its south edges line up)
function squareAt(seamZ, cx, where) { const bz = seamZ - (RULE.boulevardHalf - RULE.streetHalf), cz = where === 'on' ? bz : where === 'north' ? bz - RULE.boulevardHalf - 18 : bz + RULE.boulevardHalf + 18; return [cx - 23, cz - 18, cx + 23, cz + 18]; }
const base = layoutFor({ denver: false }), baseNear = base.slots.filter(s => s.bank === 'near');
const walkStats = (b, civic) => { const c = centerOf(civic), a = accessCheck(b.ways, { entrances: b.slots.filter(s => s.bank === 'near').flatMap(s => lotsOf(s).map(l => ({ id: `${s.key}:${l.i}`, at: l.front }))), square: c, freight: goodsDoor }), w = a.rows.map(x => x.walkM).sort((p, q) => p - q); return { lots: w.length, failing: a.failing.length, medianWalkM: w[Math.floor(w.length / 2)], meanWalkM: +(w.reduce((t, v) => t + v, 0) / w.length).toFixed(1), longestWalkM: w.at(-1) }; };
// ---- --bridge-scan: where option A's footbridge goes. Every cross street the railway cuts is tried; each is judged on the near bank's walk to the square.
if (args.includes('--bridge-scan')) {
  const ch = SEED.options.A, civic = squareAt(ch.seamZ, ch.squareX, ch.squareOn), mk = z => layoutFor({ seamZ: ch.seamZ, angle: ch.angle, origin: originFor(ch.angle, ...ch.offset), footbridgeZ: z }, civic, 'seam');
  const none = layoutFor({ seamZ: ch.seamZ, angle: ch.angle, origin: originFor(ch.angle, ...ch.offset) }, civic, 'seam'), w0 = walkStats(none, civic);
  console.log('no bridge:', JSON.stringify(w0), 'candidates:', JSON.stringify(none.foot));
  const rows = none.foot.filter(f => f.ok).map(f => { const b = mk(f.z), w = walkStats(b, civic); return { z: f.z, spanM: f.spanM, tracks: f.tracks, offSquareDeg: f.offSquareDeg, ...w, blocks: b.slots.filter(s => s.bank === 'near').length, cutLongest: +(w0.longestWalkM - w.longestWalkM).toFixed(1), cutMedian: +(w0.medianWalkM - w.medianWalkM).toFixed(1) }; });
  rows.sort((p, q) => (q.cutLongest + q.cutMedian) - (p.cutLongest + p.cutMedian));
  for (const r of rows) console.log(JSON.stringify(r));
  process.exit(0);
}
const results = { rule: RULE, seed: SEED, baseline: { d3NearBlocks: baseNear.length, d3FarBlocks: base.slots.length - baseNear.length, d3NearLots: baseNear.length * 12, keys: base.slots.map(s => s.key), roadBridges: base.roadBridges, nearBankWalk: walkStats(base, CIVIC.rect) }, options: {}, need: { today: 37, everyBuildingASkyscraper: 138 } };
const runs = Object.keys(SEED.options).map(k => measure(k));
for (const r of runs) {
  const failing = r.lotAccess.rows.filter(x => !x.ok), maxWalk = Math.max(...r.lotAccess.rows.map(x => x.walkM ?? 0)), maxDel = Math.max(...r.lotAccess.rows.map(x => x.deliveryM ?? 0));
  results.options[r.key] = {
    name: r.choice.name, seamZ: r.choice.seamZ, angleDeg: r.choice.angle, offsetSteps: r.choice.offset, square: { rect: r.civic.map(v => +v.toFixed(1)), center: r.sqC.map(v => +v.toFixed(1)), toDepotM: +Math.hypot(r.sqC[0] - (X - 5), r.sqC[1] - (ZB + 6)).toFixed(0) },
    blocks: { near: r.near.length, nearDowntown: r.near.filter(s => s.grid === 'G1').length, nearOuter: r.near.filter(s => s.grid === 'G2').length, far: r.far.length, lotsNear: r.lotsNear, lotsAll: r.lots },
    wedges: { count: r.wedges.length, areaM2: r.wedges.reduce((t, w) => t + w.areaM2, 0), list: r.wedges },
    capacity: { todayNeeds: results.need.today, nearEnough: r.lotsNear >= results.need.today, worstCaseNeeds: results.need.everyBuildingASkyscraper, nearEnoughForWorstCase: r.lotsNear >= results.need.everyBuildingASkyscraper, allEnoughForWorstCase: r.lots >= results.need.everyBuildingASkyscraper },
    nearBankWalk: walkStats(r.b, r.civic),
    access: { lotsChecked: r.lotAccess.rows.length, failing: failing.length, failingIds: failing.slice(0, 10).map(x => x.id), longestWalkM: maxWalk, longestDeliveryM: maxDel, deadEnds: r.lotAccess.deadEnds.length, turnarounds: r.turn.length },
    junctions: { total: r.jn.junctions, minDeg: r.jn.minDeg, acuteUnder60: r.jn.acute.length, at45: r.jn.acute.filter(j => Math.abs(j.minDeg - 45) < 1.5).length, acute: r.jn.acute.map(j => ({ at: j.at, deg: j.minDeg, streets: j.ways })) },
    roadBridges: { ok: r.b.roadBridges.filter(x => x.ok).map(x => ({ street: x.street, at: x.at, spanM: x.spanM, offSquareDeg: x.offSquareDeg })), notOk: r.b.roadBridges.filter(x => !x.ok).length },
    clearances: { minTrackM: Math.min(...r.slots.map(s => s.clear.trackM)), minWaterM: Math.min(...r.slots.filter(s => s.clear.waterM < 99).map(s => s.clear.waterM)) },
    farthestBlockFromSquareM: r.farthestM, rejectedReasons: Object.entries(r.b.rejected.reduce((m, s) => { const k = (s.why || '').replace(/^access:.*/, 'access'); m[k] = (m[k] || 0) + 1; return m; }, {})).sort((p, q) => q[1] - p[1]),
    footbridge: r.b.bridge ? { ...r.b.bridge, deckM: FOOT.deckM, clearanceM: FOOT.clearanceM } : null, footbridgeCandidates: r.b.foot,
    slots: r.slots, streets: r.b.ways.map(w => ({ id: w.id, kind: w.kind, grid: w.grid, half: w.half, forecourt: !!w.forecourt, pts: w.pts.map(p => p.map(v => +v.toFixed(1))) })),
  };
  console.log(r.key, JSON.stringify({ near: r.near.length, g1: r.near.filter(s => s.grid === 'G1').length, g2: r.near.filter(s => s.grid === 'G2').length, far: r.far.length, wedges: r.wedges.length, wedgeM2: r.wedges.reduce((t, w) => t + w.areaM2, 0), accessFail: failing.length, maxWalk, maxDel, junc: r.jn.junctions, minDeg: r.jn.minDeg, acute: r.jn.acute.length, toDepot: results.options[r.key].square.toDepotM, minTrack: results.options[r.key].clearances.minTrackM, minWater: results.options[r.key].clearances.minWaterM }));
}
results.baseline.turnarounds = (() => { const a = accessCheck(base.ways, { entrances: [], square: CIVIC.center, freight: goodsDoor }); const inside = p => p[0] > SITE.x0 + RULE.edgeClear + 1 && p[0] < SITE.x1 - RULE.edgeClear - 1 && p[1] > SITE.z0 + RULE.edgeClear + 1 && p[1] < SITE.z1 - RULE.edgeClear - 1; return a.deadEnds.filter(p => inside(p) && base.ways.some(w => w.kind === 'street' && w.pts.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.2))).length; })();
writeFileSync(`${OUT}/town-plan-5-results.json`, JSON.stringify(results, null, 1) + '\n');
export { runs, results };


// ---- the drawings (a headless page's canvas; no window)
const NAMES = { 'A+': 'town-structure-denver-a-bridge.png', A: 'town-structure-denver.png', B: 'town-structure-denver-b.png', C: 'town-structure-denver-c.png' };
async function drawAll() {
  const { chromium } = require('playwright-core'), exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
  const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000 }), kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, 240000);
  try {
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
    for (const r of runs) {
      const o = results.options[r.key];
      const data = { key: r.key, name: o.name, SITE, RULE, wetCells, lines, reserve: reserve.map((q, i) => ({ r: q, label: ['station', 'depot', 'goods shed', 'loco shed', 'carriage shed', 'turntable'][i] })), forecourt, civic: r.civic, seam: r.b.seam, ways: r.b.ways, slots: r.b.slots.map(s => ({ key: s.key, grid: s.grid, bank: s.bank, poly: s.poly, lots: lotsOf(s).map(l => l.poly) })), wedges: r.b.wedges.map(w => ({ key: w.key, poly: w.poly, areaM2: w.areaM2 })), acute: o.junctions.acute, turn: r.turn, bridges: r.b.roadBridges.filter(b => b.ok), stats: { blocks: o.blocks, wedges: o.wedges.count, wedgeM2: o.wedges.areaM2, walk: o.nearBankWalk, base: results.baseline.nearBankWalk, toDepotM: o.square.toDepotM, minDeg: o.junctions.minDeg, acute: o.junctions.acuteUnder60, junctions: o.junctions.total, baseBlocks: results.baseline.d3NearBlocks, foot: o.footbridge, noBridge: results.options.A ? results.options.A.nearBankWalk : null }, depot: [X - 5, ZB + 6] };
      const png = await page.evaluate(d => {
        const px = 3, M = 50, SITE = d.SITE, Wm = (SITE.x1 - SITE.x0) * px + 2 * M, Hm = (SITE.z1 - SITE.z0) * px + 2 * M, H = Hm + 280, cv = document.createElement('canvas'); cv.width = Wm; cv.height = H;
        const c = cv.getContext('2d'), T = (x, z) => [M + (x - SITE.x0) * px, M + (z - SITE.z0) * px];
        c.fillStyle = '#fff'; c.fillRect(0, 0, Wm, H); c.fillStyle = '#eef1e2'; { const [a, b] = T(SITE.x0, SITE.z0); c.fillRect(a, b, (SITE.x1 - SITE.x0) * px, (SITE.z1 - SITE.z0) * px); }
        c.fillStyle = 'rgb(130,172,212)'; for (const [x, z] of d.wetCells) { const [a, b] = T(x - 0.5, z - 0.5); c.fillRect(a, b, px + 0.5, px + 0.5); }
        const poly = (pts, style, w, dash = [], close = false) => { c.setLineDash(dash); c.strokeStyle = style; c.lineWidth = w; c.lineCap = 'butt'; c.beginPath(); pts.forEach((p, i) => { const [a, b] = T(p[0], p[1]); i ? c.lineTo(a, b) : c.moveTo(a, b); }); if (close) c.closePath(); c.stroke(); c.setLineDash([]); };
        const fill = (pts, f, s, w = 1, dash = []) => { c.beginPath(); pts.forEach((p, i) => { const [a, b] = T(p[0], p[1]); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.closePath(); if (f) { c.fillStyle = f; c.fill(); } if (s) { c.setLineDash(dash); c.strokeStyle = s; c.lineWidth = w; c.stroke(); c.setLineDash([]); } };
        const rectP = r => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], text = (x, z, t, size = 11, dx = 3, dy = 0, color = '#111') => { const [a, b] = T(x, z); c.font = `${size}px sans-serif`; const w = c.measureText(t).width; c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(a + dx - 1, b + dy - size + 1, w + 2, size + 2); c.fillStyle = color; c.fillText(t, a + dx, b + dy); };
        // streets, lanes, then the seam boulevard on top
        for (const w of d.ways.filter(w => w.kind === 'street' && !w.seam && !w.forecourt)) poly(w.pts, w.grid === 'G2' ? '#8f86a8' : '#a08a64', w.half * 2 * px);
        for (const w of d.ways.filter(w => w.forecourt)) poly(w.pts, 'rgba(230,200,120,0.95)', w.half * 2 * px);
        for (const w of d.ways.filter(w => w.seam)) poly(w.pts, '#c9752b', w.half * 2 * px);
        for (const w of d.ways.filter(w => w.kind === 'freight')) poly(w.pts, '#8e6b3a', w.half * 2 * px);
        for (const w of d.ways.filter(w => w.kind === 'lane')) poly(w.pts, '#c9b996', w.half * 2 * px);
        for (const w of d.ways.filter(w => w.bridges?.length)) for (const b of w.bridges) { const hs = b.spanM / 2; poly([[b.at[0] - hs, b.at[1]], [b.at[0] + hs, b.at[1]]], '#3a2a1a', (w.half * 2 + 2) * px); poly([[b.at[0] - hs, b.at[1]], [b.at[0] + hs, b.at[1]]], '#e3d3a8', w.half * 2 * px); }
        // blocks with their twelve lots; the far bank is held
        for (const s of d.slots) {
          const far = s.bank === 'far';
          fill(s.poly, far ? 'rgba(205,205,200,0.7)' : s.grid === 'G2' ? 'rgba(160,140,215,0.6)' : 'rgba(226,160,96,0.6)', '#5a3a20', 1.4, far ? [5, 3] : []);
          for (const l of s.lots) fill(l, null, 'rgba(90,60,30,0.55)', 0.6);
          const cx = s.poly.reduce((t, p) => t + p[0], 0) / 4, cz = s.poly.reduce((t, p) => t + p[1], 0) / 4; text(cx - 8, cz + 3, far ? `${s.key} held` : s.key, 10, 0, 0);
        }
        for (const w of d.wedges) { fill(w.poly, 'rgba(110,175,100,0.7)', '#2f6b2a', 1.2); const cx = w.poly.reduce((t, p) => t + p[0], 0) / w.poly.length, cz = w.poly.reduce((t, p) => t + p[1], 0) / w.poly.length; text(cx - 12, cz, `park ${w.areaM2} m2`, 10, 0, 0); }
        fill(rectP(d.civic), 'rgba(255,255,255,0.88)', '#444', 1.6); text(d.civic[0] + 5, (d.civic[1] + d.civic[3]) / 2 - 2, 'civic square', 12, 0, 0); text(d.civic[0] + 5, (d.civic[1] + d.civic[3]) / 2 + 12, '46 x 36 m, on the seam', 10, 0, 0);
        for (const w of d.ways.filter(w => w.kind === 'walk' && !w.footbridge)) poly(w.pts, '#fff', 1.4, [3, 3]);
        for (const w of d.ways.filter(w => w.footbridge)) { poly(w.pts, '#222', w.half * 2 * px + 4); poly(w.pts, '#f3e24a', w.half * 2 * px); text(w.pts[1][0] + 4, w.pts[0][1] - 3, 'footbridge', 11, 0, 0, '#111'); }
        // track, reserved ground, the depot
        for (const q of d.reserve) { fill(rectP(q.r), 'rgba(90,70,55,0.5)', '#3a2a1c', 1); if (q.label) text(q.r[0], q.r[1], q.label, 10, 2, 10); }
        c.save(); { const [a, b] = T(SITE.x0, SITE.z0); c.beginPath(); c.rect(a, b, (SITE.x1 - SITE.x0) * px, (SITE.z1 - SITE.z0) * px); c.clip(); } for (const l of d.lines) poly(l.pts, '#c0392b', 2.4); c.restore();
        // dead ends that got a turnaround
        c.fillStyle = '#a08a64'; c.strokeStyle = '#6b5a3c'; c.lineWidth = 1; for (const p of d.turn) { const [a, b] = T(p[0], p[1]); c.beginPath(); c.arc(a, b, d.RULE.turnaroundR * px, 0, 7); c.globalAlpha = 0.5; c.fill(); c.globalAlpha = 1; c.stroke(); }
        // the acute corners (the seam's 45 degree meetings)
        for (const j of d.acute) { const [a, b] = T(j.at[0], j.at[1]); c.fillStyle = '#111'; c.beginPath(); c.moveTo(a, b - 8); c.lineTo(a - 6, b + 4); c.lineTo(a + 6, b + 4); c.closePath(); c.fill(); }
        c.strokeStyle = '#000'; c.lineWidth = 1.2; { const [a, b] = T(SITE.x0, SITE.z0); c.strokeRect(a, b, (SITE.x1 - SITE.x0) * px, (SITE.z1 - SITE.z0) * px); }
        if (d.seam) text(SITE.x0 + 8, d.seam.z - 9, 'the seam: Broadway, 14 m', 12, 0, 0, '#7a3f06');
        // grid axes, in the legend strip
        const g2 = d.slots.find(q => q.grid === 'G2'), ang2 = g2 ? Math.atan2(g2.poly[1][1] - g2.poly[0][1], g2.poly[1][0] - g2.poly[0][0]) : -0.7854;
        const arrow = (x, y, ang, len, label, col) => { const e = [x + Math.cos(ang) * len, y + Math.sin(ang) * len]; c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 2.5; c.beginPath(); c.moveTo(x, y); c.lineTo(...e); c.stroke(); c.beginPath(); c.arc(...e, 3.5, 0, 7); c.fill(); c.font = '12px sans-serif'; c.fillText(label, x + 56, y + 4 + (ang ? -18 : 0)); };
        const ay = Hm + 30; arrow(M + 4, ay, 0, 48, 'downtown grid: square to the station and the river', '#b46a22'); arrow(M + 4, ay + 34, ang2, 48, 'outer grid: turned 45 degrees', '#6a52b0');
        const wrap = (t, x, y, maxW, lh) => { const words = t.split(' '); let line = ''; for (const w of words) { const test = line ? `${line} ${w}` : w; if (c.measureText(test).width > maxW && line) { c.fillText(line, x, y); y += lh; line = w; } else line = test; } c.fillText(line, x, y); return y + lh; };
        let ly = Hm + 100; c.font = '13px sans-serif'; c.fillStyle = '#111';
        const st = d.stats, b = st.blocks;
        for (const t of [`Option ${d.key}: ${d.name}.`,
          `Near bank: ${b.near} full blocks = ${b.lotsNear} lots (${b.nearDowntown} downtown, ${b.nearOuter} outer); far bank held: ${b.far} blocks. Parks on the seam's wedge blocks: ${st.wedges} (${st.wedgeM2} m2). D3's lattice had ${st.baseBlocks} near-bank blocks.`,
          `Walk to the square from a near-bank lot: median ${st.walk.medianWalkM} m, longest ${st.walk.longestWalkM} m (D3: ${st.base.medianWalkM} and ${st.base.longestWalkM}). The square is ${st.toDepotM} m from the depot. ${st.junctions} junctions; ${st.acute} meet at less than 60 degrees (smallest ${st.minDeg}), the black triangles.`,
          ...(st.foot ? [`Footbridge (yellow): walk-only, ${st.foot.deckM} m deck, ${st.foot.clearanceM} m over the rail, ${st.foot.spanM} m span over ${st.foot.tracks} tracks, ${st.foot.offSquareDeg} degrees off square, on the cross street at z ${st.foot.z}. Without it (option A): median ${st.noBridge.medianWalkM} m, longest ${st.noBridge.longestWalkM} m.`] : []),
          'Orange: downtown blocks (46 x 36 m, 12 lots, 4 m rear lane). Violet: outer-grid blocks. Green: park wedges. Grey dashed: far-bank blocks, held. Brown: streets (10 m); violet-brown: the outer grid\'s; orange bar: the seam boulevard (14 m). Round ends: turnarounds. White dashes: walks through the square.',
          'Red: track. Dark boxes: station, depot, goods shed, sheds, turntable (D3, unchanged). Blue: the water the planner draws (moved creek, crossing window). Dark-edged streets across the river: the three road bridges (z -18, -64, -156), unchanged.',
          'North is up. 1 px = 0.33 m, all to scale. Every block keeps 12 m from track, 8 m from water and 6 m from the map edge; every lot reaches the square on foot and the goods shed by road.',
        ]) ly = wrap(t, M, ly, Wm - 2 * M, 18);
        return cv.toDataURL('image/png');
      }, data);
      writeFileSync(`${OUT}/${NAMES[r.key]}`, Buffer.from(png.split(',')[1], 'base64'));
      console.log('drew', NAMES[r.key]);
    }
  } finally { clearTimeout(kill); await browser.close(); }
}
if (!args.includes('--no-draw')) await drawAll();
