// Town structure proposal, round 3 (Addendum 11, the Codex review): layout D2. The terminal of round 2 with the review's
// fixes: the sheds on their own spurs off the west and east lines with a real engine-release move sequence (L1); streets,
// rear lanes, walks and a freight entrance generated before any block is accepted, with walk and delivery access proved
// from every occupied lot (L2); permanent, expandable block claims (L3); the moved creek and the east crossing window
// modeled before the fit is measured, with exact rectangle distances (L4). Proposal only: nothing is built or animated,
// and the terrain generator is not changed (town-water.mjs models the two water edits).
// Track geometry, the sweeps, the release moves, water, streets, claims and access run in Node; the page samples the
// generator's ground and water, and draws. Writes town-structure-D2.png and town-plan-3-results.json.
// Round 4 (Addendum 13): layout D3, the station 80 m south (option B), the east line's crossing window in the map, the
// civic square beside the depot, far-bank blocks held. Writes town-structure-D3.png and town-plan-4-results.json.
// Usage: node town-plan-2.mjs <port> <out dir> [D2|D3] [region ...]   (default D3; the drawing uses the first region)
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
import { buildTerminal, reversed } from './terminal-geom.mjs';
import { releasePlan, shedWalls } from './terminal-release.mjs';
import { consistFrom, sweep, placeTrain } from './trunk-geom.mjs';
import { reviseWater, bridgeCheck, clearOfWater, crossingPoint, formation, rectToWater, rectToLines } from './town-water.mjs';
import { accessCheck } from './town-streets.mjs';
import { claimBlocks, lotRect } from './town-claims.mjs';
import { D2, D3, STRAIGHT, civicFor, creekFor, goodsLane } from './town-d2.mjs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const [port = '4192', outDir = '.', ...regionArgs] = process.argv.slice(2);
const LAYOUT = /^D[23]$/.test(regionArgs[0] || '') ? regionArgs.shift() : 'D3', HOLD_FAR = LAYOUT === 'D3';   // Addendum 13 answer 3: far-bank blocks held
const regions = regionArgs.length ? regionArgs : ['ada', 'dialpad', 'tools'];
const OUT = LAYOUT === 'D3' ? { png: 'town-structure-D3.png', json: 'town-plan-4-results.json' } : { png: 'town-structure-D2.png', json: 'town-plan-3-results.json' };
const TOWN = new URL('../../../town/', import.meta.url);
const snap = JSON.parse(readFileSync(new URL('data/sample.json', TOWN)));
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', TOWN)));
const capFile = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, TOWN)));
const consist = consistFrom(capFile), TRAIN = consist.reduce((t, c) => t + c.len, 0), engine = consist.slice(0, 2), stock = consist.slice(2);

const RULE = { train: TRAIN, platform: 45, runOut: 3, after: D2.after, straight: STRAIGHT, R: 60, curveFloor: 40, frog: Math.atan(1 / 8), frogTangent: 8, spacing: 4.5, offMap: 60,
  lineClear: 12, waterClear: 8, edgeClear: 6, block: [46, 36], street: 10, mainHalf: 6, streetHalf: 5, laneHalf: 2, streetTrackClear: 4, streetWaterClear: 3, turnaroundR: 9,
  bridge: { maxWet: 5, maxErr: 0.25, maxDeg: 2, bank: 3 }, roadBridge: { maxDeg: 10, maxGapM: 40 }, turntable: 12, window: { core: 10, ease: 35, half: 2.3 }, creekHalf: 2, formationGrade: 0.015 };
const SITE = { x0: -168, x1: 168, z0: -186, z1: 186 };

// ---- the terminal (terminal-geom.mjs): buffer stops at z ZB on x X, the throat north of the platforms
const P = LAYOUT === 'D3' ? D3 : D2, X = P.X, ZB = P.zb, MAIN = ZB + 28, COL = X + 2.25, CIVIC = civicFor(P);
const geo = buildTerminal(P), M = geo.marks;
const release = releasePlan(geo, P, { train: consist, engine, stock });
const shedBox = s => shedWalls(s, 4, Math.min(26, s.len + 8)).outline;
const D = {
  title: LAYOUT === 'D3' ? `D3. Terminal (head station), round 4: ${STRAIGHT} m straight, station 80 m south (option B), east line over the river in the crossing window, civic square beside the depot, turntable, road bridges, far-bank blocks held`
    : `D2. Terminal (head station), round 3: ${STRAIGHT} m straight, station 30 m south, sheds on sidings beside the straight, engine release by a second engine, streets and road bridges, expandable blocks`,
  platforms: [{ id: 'island (P1, P2)', rect: [X - 5.5, ZB - 45, X - 2.5, ZB] }, { id: 'side (P3)', rect: [X + 7, ZB - 45, X + 10, ZB] }],
  concourse: [X - 12, ZB, X + 16, ZB + 6], depot: [X - 16, ZB + 6, X + 20, ZB + 21],
  goods: [X + 16, ZB - 44, X + 24, ZB - 12],
  sheds: geo.sheds.map(s => ({ id: s.id, first: !!s.first, outline: shedBox(s) })),
  center: CIVIC.center, civic: CIVIC.rect,
};
const bbox = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
D.turntable = release.turntable;
D.reserve = [{ id: 'station', rect: [X - 12, ZB - 50, X + 16, ZB] }, { id: 'head', rect: [X - 16, ZB, X + 20, ZB + 21] }, { id: 'goods shed', rect: D.goods }, ...D.sheds.map(s => ({ id: s.id, rect: bbox(s.outline) })), { id: 'turntable', rect: [D.turntable.at[0] - 7, D.turntable.at[1] - 7, D.turntable.at[0] + 7, D.turntable.at[1] + 7] }];
D.forecourt = [X - 16, MAIN - RULE.mainHalf, X + 20, MAIN + RULE.mainHalf];   // the depot's frontage on Main Street

// ---- full-train sweeps: every route in and out, the shed spurs, a standing train beside a moving one
const sw = (track, s0, s1, solids = []) => { const r = sweep(track, consist, s0, s1, solids, 0.5); return { offTrack: r.offTrack, overhang: r.worstOverhang, coupler: r.worstCoupler, bodyGap: r.minBodyGap, nearest: r.nearest === Infinity ? null : r.nearest, nearestAt: r.nearestAt }; };
const sweeps = [];
for (const r of geo.routes.filter(r => !r.drawOnly)) {
  const arr = reversed(r.pts), S = arr.pts.at(-1).s;
  sweeps.push({ route: r.id, in: sw(arr, TRAIN, S - RULE.runOut), out: sw({ pts: r.pts }, RULE.runOut + TRAIN, r.pts.at(-1).s) });
}
const engSweep = (track, s0, s1) => { const r = sweep(track, engine, s0, s1, [], 0.5); return { offTrack: r.offTrack, overhang: r.worstOverhang, coupler: r.worstCoupler }; };
for (const s of geo.sheds) { const S = s.pts.at(-1).s, L = engine.reduce((t, c) => t + c.len, 0); sweeps.push({ route: `siding: ${s.id}`, in: engSweep({ pts: s.pts }, L, S - 1), out: engSweep(reversed(s.pts), L + 1, S) }); }
const standing = id => { const r = geo.routes.find(r => r.id.startsWith(`${id}:`)), cars = placeTrain({ pts: r.pts }, consist, RULE.runOut + TRAIN); return cars.map((c, i) => ({ id: `${id} standing ${c.id} ${i}`, r: bbox(c.corners) })); };
const beside = [['P2', 'P1:north'], ['P1', 'P2:west'], ['P3', 'P2:north'], ['P2', 'P3:north'], ['P3', 'G:east'], ['G', 'P3:east']].map(([stand, mover]) => {
  const r = geo.routes.find(r => r.id === mover), arr = reversed(r.pts), S = arr.pts.at(-1).s, run = sweep(arr, consist, TRAIN, S - RULE.runOut, standing(stand), 0.5);
  return { standing: stand, moving: mover, nearestM: +run.nearest.toFixed(2), at: run.nearestAt };
});
const platformSolids = D.platforms.map(p => ({ id: p.id, r: p.rect }));
const platformGap = ['P1', 'P2', 'P3'].map(id => { const r = geo.routes.find(r => r.id.startsWith(`${id}:`)), arr = reversed(r.pts), S = arr.pts.at(-1).s, run = sweep(arr, consist, S - 60, S - RULE.runOut, platformSolids, 0.5); return { track: id, nearestPlatformM: +run.nearest.toFixed(2) }; });

// turnout points, from the geometry's own marks
const xy = (dx, u) => [X + dx, ZB - u];
const turnouts = [
  { id: 'crossover, on P3', at: xy(4.5, M.u0) }, { id: 'crossover, on P2', at: xy(0, M.uX) },
  { id: 'P1 joins P2', at: xy(0, M.joins.find(j => j.id === 'P1').run) }, { id: 'goods road joins P3', at: xy(4.5, M.joins.find(j => j.id === 'G').run) },
  { id: 'west line off P2', at: xy(0, M.uA) }, { id: 'south line off the west line', at: [M.legStart.west.x - P.dS, M.legStart.west.z] },
  ...geo.sheds.map(s => ({ id: `${s.id} siding off ${s.from}`, at: s.points })),
].map(t => ({ ...t, at: t.at.map(v => +v.toFixed(1)) }));
const thin = pts => pts.filter((_, i) => i % 4 === 0 || i === pts.length - 1).map(p => [+p.x.toFixed(2), +p.z.toFixed(2)]);
const lines = [...geo.routes.map(r => ({ id: r.id, leg: r.leg, pts: thin(r.pts) })), ...geo.sheds.map(s => ({ id: `siding: ${s.id}`, leg: 'siding', pts: thin(s.pts.filter(p => p.s >= s.pointsS)) }))];
const inMap = (x, z) => x >= SITE.x0 && x <= SITE.x1 && z >= SITE.z0 && z <= SITE.z1;
const trackSegs = lines.flatMap(l => l.pts.slice(1).map((b, i) => [l.pts[i], b])).filter(([a, b]) => inMap(...a) || inMap(...b));
const legLines = ['north', 'west', 'south', 'east'].map(l => ({ id: `${l} line`, pts: geo.routes.find(r => r.id === `P2:${l}` || (l === 'east' && r.id === 'P3:east')).pts })).concat(geo.sheds.map(s => ({ id: `${s.id} siding`, pts: s.pts })));
const mapPts = pts => pts.filter(p => inMap(p.x, p.z) && Math.round(p.s * 2) % 2 === 0);   // every meter, inside the map

const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, 420000);
const results = { rule: RULE, train: TRAIN, marks: M, turnouts, sweeps, beside, platformGap, release, regions: {} };
try {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  await page.goto(`http://127.0.0.1:${port}/town/frontier.html`);
  await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });

  // ---- 1. sample the generator: water labels at 1 m (1 river, 2 creek), the centerlines, heights along every line
  const sample = await page.evaluate(({ SITE, lines }) => {
    const g = window.townReview.S.terrain.ground.ground, today = window.townReview.layout.net.lines.filter(l => l.kind === 'river');
    const nearest = (x, z) => { let best = null, bd = 1e9; for (const r of today) for (const p of r.pts) { const d = (p[0] - x) ** 2 + (p[1] - z) ** 2; if (d < bd) { bd = d; best = r.id; } } return best; };
    const nx = SITE.x1 - SITE.x0 + 1, nz = SITE.z1 - SITE.z0 + 1, label = new Uint8Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const x = SITE.x0 + i, z = SITE.z0 + j; if (g(x, z, 1) > 0) label[j * nx + i] = nearest(x, z) === 'river:main' ? 1 : 2; }
    let bin = ''; for (let k = 0; k < label.length; k += 8192) bin += String.fromCharCode(...label.subarray(k, k + 8192));
    return { nx, nz, label: btoa(bin), rivers: today.map(r => ({ id: r.id, pts: r.pts })), heights: lines.map(l => l.pts.map(p => g(p[0], p[1]))) };
  }, { SITE, lines: legLines.map(l => ({ id: l.id, pts: mapPts(l.pts).map(p => [p.x, p.z]) })) });
  const grid = { x0: SITE.x0, z0: SITE.z0, res: 1, nx: sample.nx, nz: sample.nz, label: Uint8Array.from(Buffer.from(sample.label, 'base64')) };
  const river = sample.rivers.find(r => r.id === 'river:main').pts;
  const riverX = z => { let b = null, dd = 1e9; for (const p of river) { const d = Math.abs(p[1] - z); if (d < dd) { dd = d; b = p[0]; } } return b; };

  // ---- 2. the revised water: the moved creek joins from the east bank; the crossing window at the east line
  const eastLine = geo.routes.find(r => r.id === 'P3:east').pts.map(p => [p.x, p.z]);
  const cross0 = crossingPoint(eastLine, river), crossIn = cross0 && inMap(...cross0.at), cross = crossIn ? cross0 : null;
  // the moved creek (Joshua: it joins from the east bank): from the east edge to the river's east bank where today's
  // creek meets it, north of every far-bank block row
  const creek = creekFor(P, riverX);   // town-d2.mjs: round 4 brings it in south of the east line, beyond the window
  const W = reviseWater(grid, river, { cross, ...RULE.window, creek: { pts: creek, half: RULE.creekHalf } });   // no window when the east line meets the river off the map
  const wet = new Uint8Array(grid.nx * grid.nz); for (let j = 0; j < grid.nz; j++) for (let i = 0; i < grid.nx; i++) wet[j * grid.nx + i] = W.water(SITE.x0 + i, SITE.z0 + j);
  const isWet = q => wet[q] > 0;
  const todayWet = (x, z) => { const i = Math.round(x - SITE.x0), j = Math.round(z - SITE.z0); return i >= 0 && j >= 0 && i < grid.nx && j < grid.nz && grid.label[j * grid.nx + i] > 0; };
  // the window's own shape: how far it moves the channel off today's centerline, and its tightest bend (three points 5 m apart)
  function windowShape(win) {
    if (!win.length) return {};
    let shift = 0, rMin = Infinity;
    for (const p of win) shift = Math.max(shift, Math.hypot(p.x - p.ox, p.z - p.oz));
    for (let i = 10; i < win.length - 10; i++) { const a = win[i - 10], b = win[i], c = win[i + 10], ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ca = Math.hypot(a.x - c.x, a.z - c.z), cr = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)); if (cr > 1e-9) rMin = Math.min(rMin, ab * bc * ca / (2 * cr)); }
    return { maxShiftM: +shift.toFixed(1), minBendRadiusM: rMin === Infinity ? null : +rMin.toFixed(1), lengthM: +(win.at(-1).s - win[0].s).toFixed(1) };
  }
  const water = {
    bridge: cross ? bridgeCheck(eastLine.filter(p => inMap(...p)), W.wet, cross.at, RULE.bridge) : { offMap: true, ...clearOfWater(eastLine.filter(p => inMap(...p)), W.wet, RULE.bridge.bank) },
    crossing: cross0 ? { at: cross0.at.map(v => +v.toFixed(1)), inMap: !!crossIn, beyondNorthEdgeM: +(SITE.z0 - cross0.at[1]).toFixed(1) } : null,
    // the same rule on today's water (no window): what the generator gives at the crossing before the edit
    bridgeToday: cross ? bridgeCheck(eastLine.filter(p => inMap(...p)), (x, z) => { const i = Math.round(x - SITE.x0), j = Math.round(z - SITE.z0); return i >= 0 && j >= 0 && i < grid.nx && j < grid.nz && grid.label[j * grid.nx + i] === 1; }, cross.at, RULE.bridge) : null,
    creekMouthToCrossingM: cross ? +Math.hypot(creek.at(-1)[0] - cross.at[0], creek.at(-1)[1] - cross.at[1]).toFixed(1) : null, windowReachM: RULE.window.core + RULE.window.ease,
    otherLines: legLines.filter(l => l.id !== 'east line').map(l => { const pts = mapPts(l.pts).map(p => [p.x, p.z]), r = clearOfWater(pts, W.wet, RULE.bridge.bank); return { line: l.id, ...r, wetRunsToday: clearOfWater(pts, todayWet, RULE.bridge.bank).wetRuns }; }),
    formation: legLines.map((l, k) => { const pts = mapPts(l.pts); return { line: l.id, ...formation(sample.heights[k], pts.map(p => p.s), pts.map(p => W.wet(p.x, p.z)), RULE.formationGrade) }; }),
    window: { core: RULE.window.core, ease: RULE.window.ease, halfWidthM: RULE.window.half, ...windowShape(W.window) },
  };

  // ---- 3. streets before lots: the lattice along Main Street, clipped where a street would come within 3 m of water,
  // 4 m of a track, into reserved ground or past the map edge; then the rear lanes, the freight road and the square walks
  const [bw, bd] = RULE.block, pitchA = bw + RULE.street, pitch = bd + RULE.street, anchor = COL - bw / 2;
  const reserveHit = (x, z, h) => [...D.reserve.map(v => v.rect), D.civic].some(r => x > r[0] - h && x < r[2] + h && z > r[1] - h && z < r[3] + h);
  const trackD = (x, z) => { let m = Infinity; for (const [a, b] of trackSegs) { if (Math.min(a[0], b[0]) - x > 20 || x - Math.max(a[0], b[0]) > 20 || Math.min(a[1], b[1]) - z > 20 || z - Math.max(a[1], b[1]) > 20) continue; const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); m = Math.min(m, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)); } return m; };
  const why = (x, z, h) => !(x >= SITE.x0 + RULE.edgeClear && x <= SITE.x1 - RULE.edgeClear && z >= SITE.z0 + RULE.edgeClear && z <= SITE.z1 - RULE.edgeClear) ? 'edge'
    : trackD(x, z) < h + RULE.streetTrackClear ? 'track' : reserveHit(x, z, 0) ? 'reserved' : rectToWater([x, z, x, z], grid, isWet, h + RULE.streetWaterClear + 1) < h + RULE.streetWaterClear ? 'water' : null;
  const okAt = (x, z, h) => !why(x, z, h);
  // a road bridge (Addendum 12 answer 4): where an east-west street is cut by water only, for no more than maxGapM, and
  // the river runs within maxDeg of square to it there (measured on the water, like the rail bridge), the street
  // crosses on a bridge whose span is the cut (the wet width plus 3 m of dry bank and the street's half width each side)
  const bridges = [];
  const roadBridge = (street, a, b, h) => {
    const wetPts = []; for (let x = a[0]; x <= b[0]; x += 0.25) if (W.wet(x, a[1])) wetPts.push(x);
    if (!wetPts.length) return null;
    const mid = off => { const xs = []; for (let x = a[0]; x <= b[0]; x += 0.25) if (W.wet(x, a[1] + off)) xs.push(x); return xs.length ? xs.reduce((t, v) => t + v, 0) / xs.length : null; };
    const m1 = mid(-h), m2 = mid(h), off = m1 === null || m2 === null ? 90 : Math.abs(Math.atan2(m2 - m1, 2 * h) * 180 / Math.PI);
    const r = { street, at: [+((wetPts[0] + wetPts.at(-1)) / 2).toFixed(1), +a[1].toFixed(1)], spanM: +(b[0] - a[0]).toFixed(1), wetM: +(wetPts.at(-1) - wetPts[0] + 0.25).toFixed(1), offSquareDeg: +off.toFixed(1) };
    r.ok = r.spanM <= RULE.roadBridge.maxGapM && r.offSquareDeg <= RULE.roadBridge.maxDeg; bridges.push(r); return r;
  };
  // the piece of a lattice line that holds `keep`, or every piece of at least 10 m
  const clip = (a, b, h, keep, street) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / 0.5), pieces = []; let cur = null, gap = [];
    for (let q = 0; q <= n; q++) {
      const p = [a[0] + (b[0] - a[0]) * q / n, a[1] + (b[1] - a[1]) * q / n], w = why(...p, h);
      if (w) { if (cur) { pieces.push(cur); cur = null; } gap.push(w); continue; }
      if (!cur) {
        const last = pieces.at(-1);
        if (street && last && gap.length && gap.every(g => g === 'water')) { const rb = roadBridge(street, last.b, p, h); if (rb?.ok) { pieces.pop(); cur = { a: last.a, b: p, bridges: [...last.bridges, rb] }; } }
        if (!cur) cur = { a: p, b: p, bridges: [] };
      } else cur.b = p;
      gap = [];
    }
    if (cur) pieces.push(cur);
    return pieces.filter(pc => Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]) >= 10 && (!keep || keep([pc.a, pc.b]))).map(pc => Object.assign([pc.a, pc.b], { bridges: pc.bridges }));
  };
  const ways = [], ends = [];
  for (const pc of clip([SITE.x0, MAIN], [SITE.x1, MAIN], RULE.mainHalf, pc => pc[0][0] <= COL && pc[1][0] >= COL, 'Main Street')) { ways.push({ id: 'Main Street', kind: 'street', half: RULE.mainHalf, pts: pc }); ends.push(...pc.map(p => ({ street: 'Main Street', at: p }))); }
  const mainSpan = ways[0].pts;
  // forecourt: the stretch of Main Street in front of the depot is its own way, flagged; freight may not use it
  { const [a, b] = mainSpan; ways.splice(0, 1, { id: 'Main Street', kind: 'street', half: RULE.mainHalf, pts: [a, [D.forecourt[0], MAIN]] }, { id: 'Main Street (forecourt)', kind: 'street', half: RULE.mainHalf, forecourt: true, pts: [[D.forecourt[0], MAIN], [D.forecourt[2], MAIN]] }, { id: 'Main Street', kind: 'street', half: RULE.mainHalf, pts: [[D.forecourt[2], MAIN], b] }); }
  for (let j = 0; j < 8; j++) for (const [side, z] of [['S', MAIN + RULE.mainHalf + 1 + bd + RULE.street / 2 + j * pitch], ['N', MAIN - RULE.mainHalf - 1 - bd - RULE.street / 2 - j * pitch]]) for (const [i, pc] of clip([SITE.x0, z], [SITE.x1, z], RULE.streetHalf, null, `${side} cross street ${j + 1}`).entries()) ways.push({ id: `${side} cross street ${j + 1}${i ? `.${i}` : ''}`, kind: 'street', half: RULE.streetHalf, pts: pc, bridges: pc.bridges });
  { const gl = goodsLane(P, D.forecourt, RULE.mainHalf); if (gl) ways.push(gl); }   // town-d2.mjs: round 4 only
  const goodsDoor = [D.goods[2], (D.goods[1] + D.goods[3]) / 2], eastSide = anchor + pitchA - RULE.street / 2;
  ways.push({ id: 'freight road', kind: 'freight', half: 3, pts: [goodsDoor, [eastSide, goodsDoor[1]]] });
  const sq = D.center;
  // the square's walks: from Main Street through the square to the cross street behind it, and side street to side street
  const cv = D.civic, behind = CIVIC.north ? cv[1] - RULE.street / 2 : cv[3] + RULE.street / 2;
  ways.push({ id: 'square walks', kind: 'walk', pts: [[sq[0], MAIN], sq, [sq[0], behind]] }, { id: 'square walks', kind: 'walk', pts: [[cv[0] - RULE.street / 2, sq[1]], sq, [cv[2] + RULE.street / 2, sq[1]]] });

  // ---- 4. blocks: the lattice slots; a slot is usable when its rectangle (exactly, not on grid cells) keeps 12 m from
  // every track, 8 m from the revised water, 6 m from the map edge, off reserved ground and the square, and both its
  // street faces reach a street that walks to the square and takes deliveries from the goods shed
  const hit = (r, q) => r[0] < q[2] && q[0] < r[2] && r[1] < q[3] && q[1] < r[3];
  const center0 = riverX(D.center[1]);
  const cand = [];
  for (let kb = 0; kb < 8; kb++) for (const [side, b0] of [['S', MAIN + RULE.mainHalf + 1 + kb * pitch], ['N', MAIN - RULE.mainHalf - 1 - bd - kb * pitch]]) for (let ka = -4; ka <= 4; ka++) {
    const a0 = anchor + ka * pitchA, r = [a0, b0, a0 + bw, b0 + bd], mx = (r[0] + r[2]) / 2, mz = (r[1] + r[3]) / 2, rx = riverX(mz);
    const why = r[0] < SITE.x0 + RULE.edgeClear || r[2] > SITE.x1 - RULE.edgeClear || r[1] < SITE.z0 + RULE.edgeClear || r[3] > SITE.z1 - RULE.edgeClear ? 'map edge'
      : [...D.reserve.map(v => v.rect), D.civic].some(q => hit(r, q)) ? 'reserved'
        : rectToLines(r, trackSegs) < RULE.lineClear ? 'track' : rectToWater(r, grid, isWet, RULE.waterClear + 1) < RULE.waterClear ? 'water' : null;
    cand.push({ key: `${side}${kb + 1}:${ka}`, side, kb, ka, r, why, bank: rx !== null && center0 !== null && Math.sign(mx - rx) !== Math.sign(D.center[0] - center0) ? 'far' : 'near', distM: +Math.hypot(mx - D.center[0], mz - D.center[1]).toFixed(1) });
  }
  // the far bank (Addendum 12 answer 4): one column of blocks east of the river, framed by a street along the bank;
  // reached only over the road bridges on the cross streets
  let eastBank = -Infinity; for (let j = 0; j < grid.nz; j++) { const z = SITE.z0 + j; if (z < -110 || z > 30) continue; for (let i = grid.nx - 1; i >= 0; i--) if (wet[j * grid.nx + i] === 1 && SITE.x0 + i > 40) { eastBank = Math.max(eastBank, SITE.x0 + i + 0.5); break; } }
  // the far bank is 64.5 m wide: a 10 m street, 3 m from the water, plus a 46 m block and the 6 m edge needs 65 m, so
  // the bank gets a 4 m service lane (walks and deliveries) and the blocks front the bridged cross streets
  const farX = Math.ceil(eastBank + RULE.streetWaterClear + RULE.laneHalf), farBlockX = Math.max(farX + RULE.laneHalf, Math.ceil(eastBank + RULE.waterClear));
  for (const [i, pc] of clip([farX, SITE.z0], [farX, SITE.z1], RULE.laneHalf).entries()) ways.push({ id: `far bank lane${i ? ` .${i}` : ''}`, kind: 'lane', half: RULE.laneHalf, pts: pc });
  // the lattice's side streets on the near bank only (on the far bank the bank lane and the cross streets serve)
  for (let k = -4; k <= 5; k++) { const x = anchor + k * pitchA - RULE.street / 2; if (x > eastBank) continue; for (const [i, pc] of clip([x, SITE.z0], [x, SITE.z1], RULE.streetHalf).entries()) ways.push({ id: `side street ${k}${i ? `.${i}` : ''}`, kind: 'street', half: RULE.streetHalf, pts: pc }); }
  for (let kb = 0; kb < 8; kb++) for (const [side, b0] of [['S', MAIN + RULE.mainHalf + 1 + kb * pitch], ['N', MAIN - RULE.mainHalf - 1 - bd - kb * pitch]]) {
    const r = [farBlockX, b0, farBlockX + bw, b0 + bd], mx = (r[0] + r[2]) / 2, mz = (r[1] + r[3]) / 2;
    const why2 = r[0] < SITE.x0 + RULE.edgeClear || r[2] > SITE.x1 - RULE.edgeClear || r[1] < SITE.z0 + RULE.edgeClear || r[3] > SITE.z1 - RULE.edgeClear ? 'map edge'
      : rectToLines(r, trackSegs) < RULE.lineClear ? 'track' : rectToWater(r, grid, isWet, RULE.waterClear + 1) < RULE.waterClear ? 'water' : null;
    cand.push({ key: `F${side}${kb + 1}`, side, kb, ka: 'F', r, why: why2, bank: 'far', distM: +Math.hypot(mx - D.center[0], mz - D.center[1]).toFixed(1) });
  }
  const faces = s => [[(s.r[0] + s.r[2]) / 2, s.r[1]], [(s.r[0] + s.r[2]) / 2, s.r[3]]];
  const lanes = s => ({ id: `rear lane ${s.key}`, kind: 'lane', half: RULE.laneHalf, pts: [[s.ka === 'F' ? farX : s.r[0] - RULE.street / 2, (s.r[1] + s.r[3]) / 2], [s.ka === 'F' ? s.r[2] : s.r[2] + RULE.street / 2, (s.r[1] + s.r[3]) / 2]] });
  // no block may overlap a street or lane (its own rear lane comes after)
  const band = w => { const [a, b] = [w.pts[0], w.pts.at(-1)], h = w.half ?? 1; return [Math.min(a[0], b[0]) - h, Math.min(a[1], b[1]) - h, Math.max(a[0], b[0]) + h, Math.max(a[1], b[1]) + h]; };
  for (const s of cand) if (!s.why && ways.some(w => w.kind !== 'walk' && hit(s.r, band(w)))) s.why = 'street';
  const usable = cand.filter(s => !s.why);
  const pre = accessCheck(ways, { entrances: usable.flatMap(s => faces(s).map((at, i) => ({ id: `${s.key}#${i}`, at }))), square: sq, freight: goodsDoor });
  for (const s of usable) { const bad = pre.rows.filter(r => r.id.startsWith(`${s.key}#`) && !r.ok); if (bad.length) s.why = `access: ${bad[0].why}`; }
  const slots = cand.filter(s => !s.why);
  const at = new Map(slots.map(s => [`${s.side}${s.kb}:${s.ka}`, s.key]));
  for (const s of slots) s.adj = [[s.side, s.kb, s.ka - 1], [s.side, s.kb, s.ka + 1], [s.side, s.kb - 1, s.ka], [s.side, s.kb + 1, s.ka], [s.side === 'S' ? 'N' : 'S', 0, s.ka]].filter(([sd, kb, ka]) => kb >= 0 && (sd !== s.side ? s.kb === 0 : true)).map(([sd, kb, ka]) => at.get(`${sd}${kb}:${ka}`)).filter(Boolean);
  const allWays = [...ways, ...slots.map(lanes)];
  const streetsOut = { ways: allWays.map(w => ({ id: w.id, kind: w.kind, half: w.half, forecourt: !!w.forecourt, pts: w.pts.map(p => p.map(v => +v.toFixed(1))) })), mainStreet: { from: mainSpan[0].map(v => +v.toFixed(1)), to: mainSpan[1].map(v => +v.toFixed(1)) }, rejected: cand.filter(s => s.why).map(s => ({ key: s.key, why: s.why })) };

  // ---- 5. per region: claims (oldest first, nearest the center, near bank only), then access from every occupied lot
  let png = null;
  for (const [ri, region] of regions.entries()) {
    const near = claimBlocks({ efforts: snap.efforts, region, slots, prior: [] });                      // round 3 rule: near bank only
    const open = claimBlocks({ efforts: snap.efforts, region, slots, prior: [], opts: { allowFarBank: true } });   // Addendum 12: may grow across the river
    const c = HOLD_FAR ? near : open;                                                                          // Addendum 13: far-bank blocks held
    const slotOf = new Map(slots.map(s => [s.key, s]));
    const lotFace = (s, lot) => { const r = lotRect(s, lot); return lot < 6 ? [(r[0] + r[2]) / 2, s.r[1]] : [(r[0] + r[2]) / 2, s.r[3]]; };
    const acc = accessCheck(allWays, { entrances: c.buildings.map(b => ({ id: b.id, at: lotFace(slotOf.get(b.slot), b.lot) })), square: sq, freight: goodsDoor });
    const tops = snap.efforts.filter(e => e.region === region && !e.parentId);
    const efforts = tops.map(e => ({ id: e.id, name: e.id.replace(/^(ada|dp|tl)-/, ''), state: e.state, buildings: c.buildings.filter(b => b.effortId === e.id).length + (c.shortages.find(s => s.effortId === e.id)?.buildingIds.length || 0), parts: c.claims.filter(k => k.effortId === e.id).map(k => ({ part: k.part, slot: k.slot, lots: Object.keys(k.lots).length })) }));
    const m = {
      region, efforts: tops.length, buildings: c.buildings.length + c.shortages.reduce((t, s) => t + s.buildingIds.length, 0), placedEfforts: efforts.filter(e => e.parts.length).length,
      blocksClaimed: new Set(c.claims.map(k => k.slot)).size, lotsUsed: c.buildings.length, lotsReservedFree: c.claims.length * 12 - c.buildings.length,
      slotsNearBank: slots.filter(s => s.bank === 'near').length, slotsFarBank: slots.filter(s => s.bank === 'far').length, spareNearBank: slots.filter(s => s.bank === 'near' && !c.claims.some(k => k.slot === s.key)).length,
      shortages: c.shortages, orphans: c.orphans, nearBankOnly: { placedEfforts: tops.filter(e => near.claims.some(k => k.effortId === e.id)).length, blocksClaimed: new Set(near.claims.map(k => k.slot)).size, shortages: near.shortages.map(x => ({ effortId: x.effortId, buildings: x.buildingIds.length })) }, farBankBlocksUsed: [...new Set(c.claims.map(k => k.slot))].filter(k => slotOf.get(k).bank === 'far').length, farBankHeld: HOLD_FAR, ifFarBankOpened: { blocksClaimed: new Set(open.claims.map(k => k.slot)).size, farBlocks: [...new Set(open.claims.map(k => k.slot))].filter(k => slotOf.get(k).bank === 'far').length, shortages: open.shortages.length }, accessFailing: acc.failing, walkMaxM: Math.max(...acc.rows.map(r => r.walkM ?? 0)), deliveryMaxM: Math.max(...acc.rows.map(r => r.deliveryM ?? 0)),
      farthestBlockM: Math.max(0, ...c.claims.map(k => slotOf.get(k.slot).distM)), deadEnds: acc.deadEnds, efforts: efforts,
    };
    results.regions[region] = { ...m, claims: c.claims };
    console.log(region, JSON.stringify({ ...m, efforts: undefined, deadEnds: m.deadEnds.length, shortages: m.shortages.length }));
    if (ri === 0) {
      const claimed = c.claims.map(k => { const s = slotOf.get(k.slot), e = efforts.find(x => x.id === k.effortId); return { r: s.r, label: `${e.name}${e.parts.length > 1 ? ` ${k.part}/${e.parts.length}` : ''}`, lots: Object.values(k.lots), state: e.state }; });
      // a street that stops at the map edge runs on into the next map; only a street that stops inside gets a turnaround
      const inside = p => p[0] > SITE.x0 + RULE.edgeClear + 1 && p[0] < SITE.x1 - RULE.edgeClear - 1 && p[1] > SITE.z0 + RULE.edgeClear + 1 && p[1] < SITE.z1 - RULE.edgeClear - 1;
      const turn = acc.deadEnds.filter(p => inside(p) && allWays.some(w => w.kind === 'street' && w.pts.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.2)));
      results.turnarounds = turn;
      png = await draw(page, { claimed, turn, region, efforts: tops.length });
    }
  }
  results.water = water; results.streets = streetsOut; results.roadBridges = { candidates: bridges, farLaneX: farX, farBlockX, eastBank };
  results.slots = slots.map(s => ({ key: s.key, bank: s.bank, distM: s.distM, adj: s.adj }));
  results.layout = LAYOUT; results.civic = { rect: D.civic, center: D.center }; results.riverCenterline = river;
  writeFileSync(`${outDir}/${OUT.png}`, Buffer.from(png.split(',')[1], 'base64'));
  writeFileSync(`${outDir}/${OUT.json}`, JSON.stringify(results, null, 1) + '\n');
  console.log(JSON.stringify({ marks: M, water: { ...water, formation: undefined }, slots: slots.length, rejected: streetsOut.rejected.length, beside, platformGap, worst: sweeps.reduce((w, s) => ({ off: w.off + s.in.offTrack + s.out.offTrack, oh: Math.max(w.oh, s.in.overhang, s.out.overhang) }), { off: 0, oh: 0 }) }));

  // ---- the drawing (page canvas): ground and revised water, streets, blocks with their claims, track, sheds, inset
  async function draw(page, { claimed, turn, region, efforts }) {
    const wetCells = []; for (let q = 0; q < wet.length; q++) if (wet[q]) wetCells.push(q);
    return page.evaluate(({ D, RULE, SITE, lines, turnouts, stand, wetCells, nx, today, win, cross, ways, claimed, turn, region, efforts, release, sheds, X, ZB, slots, bridgeLabel }) => {
      const g = window.townReview.S.terrain.ground.ground, inMap = (x, z) => x >= SITE.x0 && x <= SITE.x1 && z >= SITE.z0 && z <= SITE.z1;
      const wetSet = new Uint8Array(nx * (SITE.z1 - SITE.z0 + 1)); for (const q of wetCells) wetSet[q] = 1;
      const wetAt = (x, z) => { const i = Math.round(x - SITE.x0), j = Math.round(z - SITE.z0); return i >= 0 && j >= 0 && i < nx && wetSet[j * nx + i] === 1; };
      const off = 70, xw = SITE.x0 - off, xe = SITE.x1 + off, zn = SITE.z0 - off, zs = SITE.z1 + off, px = 2.4, Wm = Math.round((xe - xw) * px), Hm = Math.round((zs - zn) * px);
      const is = 3, ix0 = -62, ix1 = 46, iz0 = -186, iz1 = ZB + 30, Wi = Math.round((ix1 - ix0) * is) + 40, W = Math.max(Wm + Wi, 1700), H = Math.max(Hm, Math.round((iz1 - iz0) * is) + 20) + 190;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
      const T = (x, z) => [(x - xw) * px, (z - zn) * px];
      const img = c.createImageData(W, H); let hmin = 1e9, hmax = -1e9; for (let z = SITE.z0; z < SITE.z1; z += 4) for (let x = SITE.x0; x < SITE.x1; x += 4) { const h = g(x, z); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const x = xw + i / px, z = zn + j / px, q = (j * W + i) * 4; img.data[q + 3] = 255;
        if (j >= Hm || i >= Wm) { img.data[q] = img.data[q + 1] = img.data[q + 2] = 255; continue; }
        if (!inMap(x, z)) { const hatch = ((i + j) % 14) < 2; img.data[q] = img.data[q + 1] = img.data[q + 2] = hatch ? 208 : 238; continue; }
        if (wetAt(x, z)) { img.data[q] = 120; img.data[q + 1] = 165; img.data[q + 2] = 210; continue; }
        const h = g(x, z), sh = (h - hmin) / (hmax - hmin || 1), dx = g(x + 1, z) - g(x - 1, z), lit = Math.max(0, Math.min(1, 0.75 - dx * 0.6));
        img.data[q] = 150 + 60 * sh * lit; img.data[q + 1] = 165 + 50 * sh * lit; img.data[q + 2] = 120 + 40 * sh * lit;
      }
      c.putImageData(img, 0, 0);
      const mk = (TT, sc) => {
        const poly = (pts, style, w, dash = []) => { c.setLineDash(dash); c.strokeStyle = style; c.lineWidth = w; c.beginPath(); pts.forEach((p, i) => { const [a, b] = TT(p[0], p[1]); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); c.setLineDash([]); };
        const rect = (r, fill, stroke, dash = []) => { const [a, b] = TT(r[0], r[1]), [e, f] = TT(r[2], r[3]); if (fill) { c.fillStyle = fill; c.fillRect(a, b, e - a, f - b); } if (stroke) { c.setLineDash(dash); c.strokeStyle = stroke; c.lineWidth = 1.5; c.strokeRect(a, b, e - a, f - b); c.setLineDash([]); } };
        const shape = (pts, fill, stroke, dash = []) => { c.beginPath(); pts.forEach((p, i) => { const [a, b] = TT(p[0], p[1]); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.setLineDash(dash); c.strokeStyle = stroke; c.lineWidth = 1.5; c.stroke(); c.setLineDash([]); } };
        const label = (x, z, text, dx = 6, dy = -6, size = 12) => { const [a, b] = TT(x, z); c.font = `${size}px sans-serif`; const w = c.measureText(text).width; c.fillStyle = 'rgba(255,255,255,0.88)'; c.fillRect(a + dx - 2, b + dy - size + 1, w + 4, size + 4); c.fillStyle = '#111'; c.fillText(text, a + dx, b + dy); };
        const circle = (x, z, rM, style, fill) => { const [a, b] = TT(x, z); c.beginPath(); c.arc(a, b, rM * sc, 0, 7); if (fill) { c.fillStyle = fill; c.fill(); } c.strokeStyle = style; c.lineWidth = 1.5; c.stroke(); };
        return { poly, rect, shape, label, circle };
      };
      const drawWorld = (TT, sc, inset) => {
        const { poly, rect, shape, label, circle } = mk(TT, sc);
        for (const r of today) poly(r.pts, 'rgba(31,95,168,0.8)', 1, [4, 3]);
        poly(win.map(p => [p.x, p.z]), 'rgba(0,40,120,0.9)', 1.2, [2, 2]);
        for (const w of ways.filter(w => w.kind === 'street' || w.kind === 'freight')) poly(w.pts, w.kind === 'freight' ? '#8e6b3a' : '#a08a64', w.half * 2 * sc);
        for (const w of ways.filter(w => w.kind === 'lane')) poly(w.pts, '#b9a682', w.half * 2 * sc);
        for (const w of ways.filter(w => w.forecourt)) poly(w.pts, 'rgba(230,200,120,0.9)', w.half * 2 * sc);
        for (const w of ways.filter(w => w.kind === 'walk')) poly(w.pts, '#fff', 1.2, [3, 3]);
        for (const p of turn) circle(p[0], p[1], RULE.turnaroundR, '#7a6a50', '#a08a64');
        rect(D.civic, 'rgba(255,255,255,0.6)', '#555');
        for (const s of slots) rect(s.r, null, 'rgba(90,60,30,0.35)', [3, 3]);
        const tint = s => s === 'proposed' ? 'rgba(255,255,255,0.35)' : s === 'closed' ? 'rgba(150,150,150,0.55)' : s === 'stale' ? 'rgba(190,190,170,0.55)' : 'rgba(196,120,60,0.55)';
        for (const p of claimed) { rect(p.r, tint(p.state), '#5a3a20', p.state === 'proposed' ? [4, 3] : []); if (!inset) { const [a, b] = TT(p.r[0], p.r[1]); c.font = '11px sans-serif'; c.fillStyle = '#111'; c.fillText(p.label, a + 3, b + 12); c.fillText(`${p.lots.length} of 12 lots`, a + 3, b + 25); } }
        rect(D.goods, 'rgba(120,100,80,0.35)', '#4a3828', [5, 4]);
        for (const s of sheds) shape(s.outline, s.first ? 'rgba(90,70,50,0.6)' : 'rgba(120,100,80,0.3)', '#4a3828', s.first ? [] : [5, 4]);
        for (const l of lines) poly(l.pts.filter(p => p[0] > xw && p[0] < xe && p[1] > zn && p[1] < zs), '#c0392b', inset ? 2 : 2.6);
        for (const p of D.platforms) rect(p.rect, '#f5e6c8', '#333');
        rect(D.concourse, '#d9cfb8', '#333'); rect(D.depot, '#4a3828', '#000');
        for (const l of lines.filter(l => /^(P1|P2|P3|G):north$|^(P3|G):east$/.test(l.id))) { const [a, b] = TT(l.pts[0][0], l.pts[0][1]); c.fillStyle = '#000'; c.fillRect(a - 4, b - 1, 8, 3); }
        for (const t of turnouts) if (inMap(...t.at)) circle(...t.at, inset ? 2 : 1.7, '#000');
        for (const r of stand) rect(r, '#111', null);
        // the release: the head shunt (the engine stands here to reverse) and the fouling points it keeps clear of
        circle(...release.turntable.at, release.turntable.diameterM / 2, '#4a3828', 'rgba(120,100,80,0.45)');
        if (release.sidingFouling) circle(...release.sidingFouling.at, 1.5, '#0a7d3b', '#fff');
        for (const w of ways.filter(w => w.bridges?.length)) for (const b of w.bridges) { const [a, z] = b.at, hs = b.spanM / 2; poly([[a - hs, z], [a + hs, z]], '#3a2a1a', (w.half * 2 + 2) * sc); poly([[a - hs, z], [a + hs, z]], '#c9b48a', w.half * 2 * sc); }
        if (inset) {
          label(...release.turntable.at, 'turntable', 10, 4, 12);
          for (const s of sheds) label(s.outline[0][0], s.outline[0][1], `${s.id}${s.first ? ' (first build)' : ' (later)'}`, 4, -4, 12);
          label(D.goods[2], D.goods[1], 'goods shed (first build)', 4, 10, 12);
        } else {
          label(D.civic[0], D.civic[3], 'civic square', 2, -4, 11); label(D.depot[0], D.depot[3], 'depot', 0, 14, 11);
          if (cross) label(cross.at[0], cross.at[1], bridgeLabel, 12, 4, 11);
          for (const w of ways.filter(w => w.bridges?.length)) for (const b of w.bridges) label(b.at[0], b.at[1], `road bridge ${b.spanM} m`, 8, -10, 11);
        }
      };
      drawWorld(T, px, false);
      { const { label } = mk(T, px); c.strokeStyle = '#000'; c.lineWidth = 1.2; const [a, b] = T(SITE.x0, SITE.z0), [e, f] = T(SITE.x1, SITE.z1); c.strokeRect(a, b, e - a, f - b);
        const [cx, cz] = T(...D.center); c.fillStyle = '#000'; c.beginPath(); c.arc(cx, cz, 4, 0, 7); c.fill(); label(D.center[0], D.center[1], 'center', 6, 16, 11); }
      // inset: the throat, the sheds and the head shunt at 3x
      { const ox = Wm + 10, oy = 10, Ti = (x, z) => [ox + (x - ix0) * is, oy + (z - iz0) * is];
        c.save(); c.beginPath(); c.rect(ox, oy, (ix1 - ix0) * is, (iz1 - iz0) * is); c.clip(); c.fillStyle = 'rgba(244,242,232,1)'; c.fillRect(ox, oy, (ix1 - ix0) * is, (iz1 - iz0) * is);
        for (let z = iz0; z < iz1; z += 0.5) for (let x = ix0; x < ix1; x += 0.5) if (wetAt(x, z)) { const [a, b] = Ti(x, z); c.fillStyle = 'rgb(120,165,210)'; c.fillRect(a - 1, b - 1, is / 2 + 1, is / 2 + 1); }
        drawWorld(Ti, is, true); c.restore(); c.strokeStyle = '#000'; c.strokeRect(ox, oy, (ix1 - ix0) * is, (iz1 - iz0) * is);
        c.font = '12px sans-serif'; c.fillStyle = '#111'; c.fillText('Inset: the station straight, the sheds and the throat at 3x (green circle: the loco siding fouling point).', ox, oy + (iz1 - iz0) * is + 16); }
      const ly = Math.max(Hm, Math.round((iz1 - iz0) * is) + 20) + 24; c.font = '13px sans-serif'; c.fillStyle = '#111';
      [D.title,
        'Red: track. Circles: turnout points (1:8 frogs). Black bars: buffer stops. Cream: platforms. Dark: depot and a 39 m train standing at P2. Brown: loco shed and turntable, carriage shed, goods shed (all first build).',
        `Brown: streets (Main Street 12 m, side and cross streets 10 m); pale: rear lanes (4 m); darker brown: the freight road from the goods shed${ZB > 100 ? ' and the goods lane past the forecourt' : ''}; yellow: the depot forecourt (no freight); round ends: turnarounds; dark-edged: road bridges; white dashes: square walks.`,
        'Orange: claimed blocks (46 x 36 m, 12 lots, a 4 m rear lane); an effort that outgrows its block takes the next block (part 2/2) and keeps the rest for growth. Dashed outlines: every block that passes the rules.',
        cross ? "Blue: the revised water (today's river, the creek moved to join from the east bank, the squared crossing window at the east bridge). Dashed blue: today's centerlines." : "Blue: the revised water (today's river; the creek moved to join from the east bank). Dashed blue: today's centerlines. The lines leave the map north before they reach the river: no rail bridge in the map.",
        `Region ${region}: ${efforts} efforts. North is up. 1 px = ${(1 / px).toFixed(2)} m, all to scale.`,
      ].forEach((t, i) => c.fillText(t, 10, ly + i * 18));
      return cv.toDataURL('image/png');
    }, { D, RULE, SITE, lines, turnouts, stand: standing('P2').map(s => s.r), wetCells, nx: grid.nx, today: sample.rivers, win: W.window, cross: cross && { at: cross.at }, ways: allWays, claimed, turn, region, efforts, release, sheds: D.sheds, X, ZB, slots: slots.map(s => ({ r: s.r })), bridgeLabel: cross ? `east rail bridge: crossing window, ${water.bridge.wetM} m wet, ${water.bridge.offSquareDeg} deg off square` : '' });
  }
} finally { clearTimeout(kill); await browser.close(); }
