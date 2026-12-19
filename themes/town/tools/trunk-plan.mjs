// Trunk route planner for themes/town/trunk-line-proposal.md (proposal only; builds nothing). Option A as approved in
// f4: a straight trunk along row 0's track line, edge to edge; branches along their own row's track line join it
// beyond the nearer map edge; the river turns in the empty east column to cross it square. Lays the route on each
// region's generated layout and terrain in a hidden headless browser, runs the whole train over it, and writes
// trunk-line-<region>.png and trunk-plan-results.json.  Usage: node trunk-plan.mjs <port> <out dir>
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildTrunk, buildBranch, consistFrom, sweep, testCurve, testReverse, placeTrain, TURNOUT } from './trunk-geom.mjs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const [,, port, outDir] = process.argv;
const TOWN = new URL('../../../town/', import.meta.url);
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', TOWN), 'utf8'));
const capFile = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, TOWN), 'utf8'));
const consist = consistFrom(capFile), TRAIN = consist.reduce((t, c) => t + c.len, 0);

const RULE = {
  R: 90,                 // every curve a train runs on: "90 m preferred where it fits" (it fits: all curves are off the map)
  between: 8,            // straight between reverse curves: a car length and more, as in the frontier's turnouts
  straightPastEdge: TRAIN, // a branch train is wholly on straight track as it crosses the map edge
  off: 50,               // track drawn and simulated past the west edge, and past the east junction
  wet: 5.0,              // the river narrows to 5 m over the bridge ("wet span <= 5 m centered")
  riverHalf: 2.8,        // today's river half width
  bed: 1.6, keepOff: 3,  // the rail bed's half width, and the river bank's distance from it
  padClear: 3,           // a swung bank stays 3 m off every pad and lot
  standHead: 2,
};
const r1 = v => +v.toFixed(1), r2 = v => +v.toFixed(2);
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { browser.close(); process.exit(2); }, 420000);
const results = { option: 'A', consist: consist.map(c => `${c.id} ${c.len} m`), trainM: TRAIN, rule: RULE, regions: {} };

// The 22 m spur minimum under the whole train: one curve and a reverse pair, at 22 m and up until the bodies clear.
{
  const at = R => { const a = testCurve(R), b = testReverse(R); const A = sweep(a, consist, TRAIN, a.pts.at(-1).s, [], 0.5), B = sweep(b, consist, TRAIN, b.pts.at(-1).s, [], 0.5); return { R, overhang: Math.max(A.worstOverhang, B.worstOverhang), coupler: Math.max(A.worstCoupler, B.worstCoupler), bodyGap: Math.min(A.minBodyGap, B.minBodyGap), at: A.minBodyGap <= B.minBodyGap ? A.minBodyGapAt : B.minBodyGapAt, offTrack: A.offTrack + B.offTrack }; };
  const rows = [22, 25, 30, 35, 40, 60, 90].map(at);
  let lo = 22, hi = 90; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; at(m).bodyGap >= 0 ? hi = m : lo = m; }
  results.spurTest = { rows, smallestRadiusBodiesClear: r1(hi), pass22: rows[0].bodyGap >= 0 && rows[0].coupler <= 0.15 };
}

const hermite = (p0, t0, p1, t1, n) => { const o = []; for (let k = 0; k <= n; k++) { const s = k / n, a = 2 * s ** 3 - 3 * s ** 2 + 1, b = s ** 3 - 2 * s ** 2 + s, c = -2 * s ** 3 + 3 * s ** 2, d = s ** 3 - s ** 2; o.push([a * p0[0] + b * t0[0] + c * p1[0] + d * t1[0], a * p0[1] + b * t0[1] + c * p1[1] + d * t1[1]]); } return o; };
const rectDist = (r, p) => Math.hypot(p[0] - Math.max(r[0], Math.min(r[2], p[0])), p[1] - Math.max(r[1], Math.min(r[3], p[1])));
const radiusMin = path => { let m = Infinity; for (let i = 2; i < path.length; i++) { const [p, q, r] = [path[i - 2], path[i - 1], path[i]], a = Math.hypot(q[0] - p[0], q[1] - p[1]), b = Math.hypot(r[0] - q[0], r[1] - q[1]), c = Math.hypot(r[0] - p[0], r[1] - p[1]), ar = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2; if (ar > 1e-9) m = Math.min(m, a * b * c / (4 * ar)); } return m; };
const crossings = (line, other) => { const hits = []; for (let i = 1; i < line.length; i++) for (let j = 1; j < other.length; j++) { const p = line[i - 1], p2 = line[i], q = other[j - 1], q2 = other[j], rx = p2[0] - p[0], rz = p2[1] - p[1], sx = q2[0] - q[0], sz = q2[1] - q[1], den = rx * sz - rz * sx; if (Math.abs(den) < 1e-12) continue; const t = ((q[0] - p[0]) * sz - (q[1] - p[1]) * sx) / den, w = ((q[0] - p[0]) * rz - (q[1] - p[1]) * rx) / den; if (t >= 0 && t < 1 && w >= 0 && w < 1) hits.push({ at: [p[0] + t * rx, p[1] + t * rz], ang: Math.abs(Math.atan2(rx * sz - rz * sx, rx * sx + rz * sz)) * 180 / Math.PI }); } return hits; };
const banksOf = (line, halfAt) => [1, -1].map(sg => line.map((p, i) => { const a = line[Math.max(0, i - 2)], b = line[Math.min(line.length - 1, i + 2)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, h = halfAt(p); return [p[0] - (b[1] - a[1]) / l * h * sg, p[1] + (b[0] - a[0]) / l * h * sg]; }));

try {
  for (const region of ['ada', 'dialpad', 'tools']) {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(`http://127.0.0.1:${port}/town/region.html#r=${region}`);
    await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
    const D = await page.evaluate(async () => {
      const Rg = await import(new URL('engine/region.js', location.href).href), G = await import(new URL('engine/terrain-gen.js', location.href).href);
      const { TILE_M: TM, PLAT, SITE_V } = Rg, L = window.townReview.S.layout, net = G.regionNetwork(L);
      const solids = G.regionLots(L).map(l => ({ id: l.town + ':' + l.id, r: l.rect }));
      for (const t of L.all) if (t.kind !== 'town' && t.kind !== 'seat') solids.push({ id: t.id + ':cabin', r: G.CABIN_CORE.map((v, k) => (v + t.origin[k % 2]) * TM) });
      return {
        bounds: [L.bounds.u[0] * TM, L.bounds.v[0] * TM, L.bounds.u[1] * TM, L.bounds.v[1] * TM], zA: PLAT.track * TM, solids,
        pads: G.padRects(L).map((r, i) => ({ id: L.all[i].id, r: r.map(v => v * TM) })),
        towns: L.all.map(t => ({ id: t.id, kind: t.kind, stage: t.stage, i: t.i, j: t.j, x: (t.origin[0] + 6) * TM, z: (t.origin[1] + 6) * TM, trackZ: (t.origin[1] + PLAT.track) * TM })),
        stations: net.stations.map(s => ({ town: s.town, z: s.z, platform: s.platform })),
        rivers: net.lines.filter(l => l.kind === 'river').map(l => ({ id: l.id, pts: l.pts, half: l.half, halves: l.halves })),
        routes: net.lines.filter(l => ['road', 'trail', 'street', 'track'].includes(l.kind)).map(l => ({ id: l.id, kind: l.kind, pts: l.pts })),
        rail: net.lines.filter(l => l.kind === 'rail').map(l => l.pts),
      };
    });
    const [X0, Z0, X1, Z1] = D.bounds, { zA } = D;
    // 1. Stations: row 0's on the trunk; every other railroad town gets a branch from the nearer edge.
    const townOf = id => D.towns.find(t => t.id === id);
    const row0 = D.stations.filter(s => townOf(s.town)?.j === 0), others = D.stations.filter(s => townOf(s.town)?.j !== 0);
    const branches = others.map(s => { const t = townOf(s.town), mid = (s.platform[0] + s.platform[1]) / 2; return { town: s.town, row: t.j, trackZ: r1(t.trackZ), platform: s.platform, edge: mid - X0 < X1 - mid ? 'west' : 'east' }; });
    // 2. The branches beyond the east edge (all of today's branch towns are nearer it), and the trunk long enough to
    // reach past every junction.
    const east = branches.filter(b => b.edge === 'east').map(b => ({ ...b, geom: buildBranch({ zA, zB: b.trackZ, X1, R: RULE.R, between: RULE.between, straightPastEdge: RULE.straightPastEdge, bufferX: b.platform[0] - 2, lead: RULE.off }) }));
    if (branches.some(b => b.edge === 'west')) throw new Error(`${region}: a west-edge branch; add it to the planner`);
    const xEnd = Math.max(X1, ...east.map(b => b.geom.pointsX)) + RULE.off, trunk = buildTrunk({ X0, zA, xEnd, off: RULE.off });
    // 3. The river: today's course until it reaches the east column, then a bend south of the trunk, a straight run
    // across it at right angles (the river's half width + 4 m each side, as the generator squares rivers to roads), and
    // a bend back east to a new exit north of the trunk. Searched for the widest bends that keep the banks off the
    // trunk's bed, off every pad and lot, and inside the map.
    const river = D.rivers.find(r => r.id === 'river'), P = river.pts;
    const idxAt = x => P.findIndex(p => p[0] >= x);
    const core = RULE.wet / 2 + 4, obstacles = [...D.pads.map(p => p.r), ...D.solids.map(s => s.r)];
    const trunkGap = p => Math.abs(p[1] - zA) - RULE.bed - RULE.keepOff;
    // leave today's course before it drifts within the bed and keep-off of the trunk on its way to the east edge
    const firstClose = (() => { for (const p of P) if (p[0] > 140 && p[0] < X1 && Math.abs(p[1] - zA) - RULE.bed - RULE.keepOff - RULE.riverHalf < 0) return p[0]; return X1; })();
    let best = null;
    for (let xs = 120; xs <= Math.min(190, firstClose - 2); xs += 2) for (let xc = 172; xc <= 214; xc += 2) for (let ze = 8; ze <= 40; ze += 4) for (const k0 of [25, 40, 60, 85]) for (const k1 of [20, 30, 45, 65]) {
      const j = idxAt(xs); if (j < 2) continue;
      const a = P[j - 2], b = P[j], d0 = Math.hypot(b[0] - a[0], b[1] - a[1]), t0 = [(b[0] - a[0]) / d0 * k0, (b[1] - a[1]) / d0 * k0];
      const s1 = [xc, zA + core], s2 = [xc, zA - core];
      const A = hermite(P[j], t0, s1, [0, -k1], 40), B = hermite(s2, [0, -k1], [X1 + 6, ze], [k0, 0], 40);
      const seg = [...A, ...B], rmin = radiusMin(seg);
      let worst = Infinity; for (const p of seg) { if (Math.abs(p[0] - xc) > 0.5 || Math.abs(p[1] - zA) > core + 0.5) worst = Math.min(worst, trunkGap(p) - RULE.riverHalf); for (const o of obstacles) worst = Math.min(worst, rectDist(o, p) - RULE.riverHalf - RULE.padClear); if (p[0] > X1 + 6.5) worst = -1; }
      const score = Math.min(worst, (rmin - 12) / 4);
      if (!best || score > best.score) best = { score, xs, xc, ze, k0, k1, rmin, worst, seg, j };
    }
    const newRiver = [...P.slice(0, best.j), ...best.seg.slice(0, -1)];
    const C = [best.xc, zA];
    // narrowed over the squared run, easing back to today's width over 14 m
    const halfAt = p => { const d = Math.hypot(p[0] - C[0], p[1] - C[1]); return d <= core ? RULE.wet / 2 : d >= core + 14 ? RULE.riverHalf : RULE.wet / 2 + (RULE.riverHalf - RULE.wet / 2) * (d - core) / 14; };
    const banks = banksOf(newRiver, halfAt), tline = trunk.pts.map(p => [p.x, p.z]);
    const hitsRiver = crossings(tline, newRiver).filter(h => h.at[0] >= X0 && h.at[0] <= X1), atC = hitsRiver.filter(h => Math.abs(h.at[0] - C[0]) < 1);
    const bankX = banks.flatMap(b => crossings(tline, b).filter(h => Math.abs(h.at[0] - C[0]) < 20).map(h => h.at[0])).sort((a, b) => a - b);
    const nextCurveEast = Math.min(...east.map(b => b.geom.pointsX));
    // today's course: where its banks come within the bed and keep-off of the trunk's line inside the map (the
    // generator holds a river off rail lines when it shapes it, so these move once the trunk is a rail line)
    const tooClose = []; { let run = null; const tb = banksOf(P, () => RULE.riverHalf); for (let i = 0; i < P.length; i++) { const p = P[i]; if (p[0] < X0 || p[0] > best.xs) continue; const g = Math.min(trunkGap(tb[0][i]), trunkGap(tb[1][i]), (tb[0][i][1] - zA) * (tb[1][i][1] - zA) < 0 ? -1 : 9); if (g < 0) { if (!run) run = { from: p[0], to: p[0], worst: g }; run.to = p[0]; run.worst = Math.min(run.worst, g); } else if (run) { tooClose.push(run); run = null; } } if (run) tooClose.push(run); }
    const exitAt = line => { for (let i = 1; i < line.length; i++) if (line[i][0] >= X1) { const a = line[i - 1], b = line[i], t = (X1 - a[0]) / (b[0] - a[0]); return r1(a[1] + t * (b[1] - a[1])); } return null; };
    const routesMoved = D.routes.filter(rt => crossings(rt.pts, P).some(h => h.at[0] >= best.xs) || crossings(rt.pts, newRiver).some(h => h.at[0] >= best.xs)).map(rt => rt.id);
    const crossing = {
      at: C.map(r1), riverHitsTrunkAtCrossing: atC.length, riverHitsTrunkElsewhereToday: hitsRiver.length - atC.length, offSquareDeg: r1(Math.abs(90 - atC[0].ang)), wetSpanM: r2(bankX.at(-1) - bankX[0]), banksX: bankX.map(r2),
      offCenterM: r2(Math.abs((bankX[0] + bankX.at(-1)) / 2 - C[0])), squaredRunEachSideM: r1(core),
      westBankToWestEdgeM: r1(bankX[0] - X0), eastBankToNearestCurveM: r1(nextCurveEast - bankX.at(-1)),
      riverLeavesCourseAtX: best.xs, southmostZ: r1(Math.max(...best.seg.map(p => p[1]))), branchHits: east.reduce((n, b) => n + crossings(b.geom.pts.map(q => [q.x, q.z]), newRiver).length, 0), tightestBendM: r1(best.rmin), banksNearestBedKeepOffOrPadM: r1(best.worst),
      exit: { before: [X1, exitAt(P)], after: [X1, exitAt(newRiver)] }, todayTooCloseToTrunk: tooClose.map(r => ({ x: [r1(r.from), r1(r.to)], overlapM: r1(-r.worst) })), routesMoved,
    };
    // 4. Level crossings: roads, trails, streets and tracks that cross the trunk inside the map.
    const level = D.routes.flatMap(rt => crossings(rt.pts, tline).map(h => ({ id: rt.id, kind: rt.kind, x: r1(h.at[0]), angleDeg: r1(Math.min(h.ang, 180 - h.ang)) }))).filter(h => h.x >= X0 && h.x <= X1);
    const branchLevel = east.flatMap(b => D.routes.flatMap(rt => crossings(rt.pts, b.geom.pts.map(q => [q.x, q.z])).map(h => ({ branch: b.town, id: rt.id, kind: rt.kind, x: r1(h.at[0]), angleDeg: r1(Math.min(h.ang, 180 - h.ang)) }))).filter(h => h.x >= X0 && h.x <= X1));
    // 5. Stations on row 0 stand on the trunk's straight; the straight runs from past the west edge to the junction.
    const stops = row0.map(s => ({ town: s.town, platform: s.platform, straightWestToEdgeM: r1(s.platform[0] - X0), straightEastToJunctionM: r1(nextCurveEast - s.platform[1]) }));
    // 6. The whole train: a row-0 train from wholly past the west edge to wholly past the east edge; a branch train
    // from wholly on the trunk east of its junction, through the turnout and in to its platform, then backing out
    // through the turnout until it stands wholly on the trunk again.
    const lastHead = trunk.pts.find(p => p.x >= X1 + TRAIN + 1).s;
    const through = sweep(trunk, consist, TRAIN, lastHead, D.solids, 1);
    const f = placeTrain(trunk, consist, TRAIN), l = placeTrain(trunk, consist, lastHead);
    through.firstFrame = `rear ${r1(f.at(-1).rear[0])}, head ${r1(f[0].front[0])} (west edge ${X0})`; through.lastFrame = `rear ${r1(l.at(-1).rear[0])}, head ${r1(l[0].front[0])} (east edge ${X1})`;
    const branchRuns = east.map(b => {
      const g = b.geom, stop = g.pts.find(p => p.x <= b.platform[0] - 1 && Math.abs(p.z - b.trackZ) < 0.5).s;
      const inRun = sweep(g, consist, TRAIN, stop, D.solids, 1), outRun = sweep(g, consist, stop, TRAIN, D.solids, 1), stand = placeTrain(g, consist, stop), start = placeTrain(g, consist, TRAIN);
      const clearPt = g.pts.find(p => p.s > g.marks.points.s && Math.abs(p.z - zA) >= TURNOUT.spacing);
      return { town: b.town, platform: b.platform, junction: { pointsX: r1(g.pointsX), frogX: r1(g.marks.frog.x), heelX: r1(g.marks.heel.x), clearancePointX: r1(clearPt.x), trunkStraightFromX: X0 - RULE.off, trunkStraightToX: r1(xEnd), R: RULE.R, thetaDeg: r1(g.theta * 180 / Math.PI), straightBetweenM: RULE.between, branchStraightPastEdgeM: RULE.straightPastEdge, pointsPastEdgeM: r1(g.pointsX - X1) },
        startFrame: `wholly on the trunk: head ${r1(start[0].front[0])}, rear ${r1(start.at(-1).rear[0])}, points ${r1(g.pointsX)}`, standing: `head ${r1(stand[0].front[0])}, rear ${r1(stand.at(-1).rear[0])}`, inRun, outRun };
    });
    // 7. Ground along the trunk: natural grade, the formation held to 1.5% with the bridge lifted over, cut and fill.
    const inside = trunk.pts.filter(p => p.x >= X0 && p.x <= X1 && Math.round(p.s * 2) % 2 === 0);
    const ground = await page.evaluate(({ pts, bridge, X0, X1 }) => {
      const g = window.townReview.S.terrain.ground.ground, raw = pts.map(p => g(p[0], p[1])), s = pts.map(p => p[2]), grade = 0.015;
      const wet = pts.map(p => g(p[0], p[1], 1) > -3 || (p[0] >= bridge[0] && p[0] <= bridge[1]));
      let nat = 0; for (let i = 20; i < pts.length; i++) nat = Math.max(nat, Math.abs(raw[i] - raw[i - 20]) / (s[i] - s[i - 20]));
      const f = raw.map((h, i) => wet[i] ? null : h);
      for (let i = 0; i < f.length; i++) if (f[i] === null) { let a = i; while (a > 0 && f[a - 1] === null) a--; let b = i; while (b < f.length - 1 && f[b + 1] === null) b++; const ha = f[a - 1] ?? f[b + 1], hb = f[b + 1] ?? ha; for (let q = a; q <= b; q++) f[q] = Math.max(ha, hb); i = b; }
      const sm = f.map((_, i) => { let t = 0, c = 0; for (let q = Math.max(0, i - 40); q <= Math.min(f.length - 1, i + 40); q++) { t += f[q]; c++; } return t / c; });
      for (let pass = 0; pass < 3; pass++) { for (let i = 1; i < sm.length; i++) sm[i] = Math.min(Math.max(sm[i], sm[i - 1] - grade * (s[i] - s[i - 1])), sm[i - 1] + grade * (s[i] - s[i - 1])); for (let i = sm.length - 2; i >= 0; i--) sm[i] = Math.min(Math.max(sm[i], sm[i + 1] - grade * (s[i + 1] - s[i])), sm[i + 1] + grade * (s[i + 1] - s[i])); }
      let form = 0, cutIn = 0, cutEdge = 0, fill = 0; for (let i = 1; i < sm.length; i++) form = Math.max(form, Math.abs(sm[i] - sm[i - 1]) / (s[i] - s[i - 1]));
      pts.forEach((p, i) => { if (wet[i]) return; const d = raw[i] - sm[i], edge = p[0] < X0 + 30 || p[0] > X1 - 30; if (edge) cutEdge = Math.max(cutEdge, d); else cutIn = Math.max(cutIn, d); fill = Math.max(fill, -d); });
      return { naturalMaxGradePct: +(nat * 100).toFixed(1), formationMaxGradePct: +(form * 100).toFixed(2), maxCutInsideM: +cutIn.toFixed(1), maxCutWithin30mOfEdgesM: +cutEdge.toFixed(1), maxFillM: +fill.toFixed(1) };
    }, { pts: inside.map(p => [p.x, p.z, p.s]), bridge: [bankX[0] - 4, bankX.at(-1) + 4], X0, X1 });
    // 8. The drawing: the map to scale, the off-map track to its junctions, the trains at the edges.
    const drawn = [placeTrain(trunk, consist, trunk.pts.find(p => p.x >= X0 + 10).s), placeTrain(trunk, consist, trunk.pts.find(p => p.x >= X1 + 20).s)];
    for (const b of east) { const g = b.geom; drawn.push(placeTrain(g, consist, g.pts.find(p => p.x <= b.platform[0] - 1 && Math.abs(p.z - b.trackZ) < 0.5).s)); drawn.push(placeTrain(g, consist, g.pts.find(p => p.x <= X1 + 15 && Math.abs(p.z - b.trackZ) < 0.5).s)); }
    for (const s of row0) drawn.push(placeTrain(trunk, consist, trunk.pts.find(p => p.x >= s.platform[1] + RULE.standHead).s));
    const png = await page.evaluate(async (Q) => {
      const G = await import(new URL('engine/terrain-gen.js', location.href).href), L = window.townReview.S.layout, g = window.townReview.S.terrain.ground.ground, net = G.regionNetwork(L);
      const [X0, Z0, X1, Z1] = Q.bounds, xw = X0 - Q.off - 8, xe = Math.max(Q.xEnd, X1 + 175) + 8, px = 1.7, top = 14, W = Math.round((xe - xw) * px), H = Math.round((Z1 - Z0) * px) + top + 110;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
      const T = (x, z) => [(x - xw) * px, top + (z - Z0) * px];
      const img = c.createImageData(W, H); let hmin = 1e9, hmax = -1e9; for (let z = Z0; z < Z1; z += 4) for (let x = X0; x < X1; x += 4) { const h = g(x, z); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const x = xw + i / px, z = Z0 + (j - top) / px, k = (j * W + i) * 4; img.data[k + 3] = 255;
        if (z < Z0 || z > Z1) { img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; continue; }
        if (x < X0 || x > X1) { const hatch = ((i + j) % 14) < 2; img.data[k] = img.data[k + 1] = img.data[k + 2] = hatch ? 208 : 238; continue; }
        const h = g(x, z), sh = (h - hmin) / (hmax - hmin), dx = g(x + 1, z) - g(x - 1, z), lit = Math.max(0, Math.min(1, 0.75 - dx * 0.6));
        if (g(x, z, 1) > 0) { img.data[k] = 168; img.data[k + 1] = 196; img.data[k + 2] = 220; } else { img.data[k] = 150 + 60 * sh * lit; img.data[k + 1] = 165 + 50 * sh * lit; img.data[k + 2] = 120 + 40 * sh * lit; } }
      c.putImageData(img, 0, 0);
      const poly = (pts, style, w, dash = []) => { c.setLineDash(dash); c.strokeStyle = style; c.lineWidth = w; c.beginPath(); pts.forEach((p, i) => { const [a, b] = T(p[0], p[1]); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); c.setLineDash([]); };
      const inMap = p => p[0] >= X0 && p[0] <= X1, split = (pts, style, w) => { let run = [], mode = null; const flush = () => { if (run.length > 1) poly(run, style, w, mode ? [] : [9, 6]); }; for (const p of pts) { const m = inMap(p); if (m !== mode && run.length) { run.push(p); flush(); run = [p]; } else run.push(p); mode = m; } flush(); };
      for (const l of net.lines.filter(l => ['road', 'trail', 'street', 'track'].includes(l.kind))) poly(l.pts, '#8a7a60', 1.6);
      c.fillStyle = 'rgba(90,70,60,0.55)'; for (const o of Q.solids) { const [a, b] = T(o.r[0], o.r[1]), [cc, d] = T(o.r[2], o.r[3]); c.fillRect(a, b, cc - a, d - b); }
      for (const l of Q.rail) poly(l, '#666', 1.6, [5, 4]);
      const clip = pts => pts.filter(p => p[0] >= X0 - 1 && p[0] <= X1 + 1);
      c.fillStyle = 'rgba(31,95,168,0.85)'; c.beginPath(); clip(Q.banks[0]).forEach((p, i) => { const [a, b] = T(...p); i ? c.lineTo(a, b) : c.moveTo(a, b); }); clip(Q.banks[1]).reverse().forEach(p => c.lineTo(...T(...p))); c.closePath(); c.fill();
      split(Q.trunk, '#c0392b', 4);
      for (const b of Q.branches) split(b.pts, '#e67e22', 3.5);
      for (const b of Q.branches) { const [a, d] = T(b.bufferX, b.trackZ); c.fillStyle = '#e67e22'; c.fillRect(a - 3, d - 7, 6, 14); }
      for (const tr of Q.trains) for (const car of tr) { c.fillStyle = car.id === 'road-engine' ? '#111' : '#4a3828'; c.beginPath(); car.corners.filter((_, k) => k !== 2 && k !== 3).forEach((p, k) => { const [a, b] = T(...p); k ? c.lineTo(a, b) : c.moveTo(a, b); }); c.closePath(); c.fill(); }
      c.strokeStyle = '#000'; c.lineWidth = 1.2; for (const x of [X0, X1]) { const [a] = T(x, 0); c.beginPath(); c.moveTo(a, top); c.lineTo(a, top + (Z1 - Z0) * px); c.stroke(); }
      const label = (x, z, text, dx = 6, dy = -6) => { const [a, b] = T(x, z); c.font = '12px sans-serif'; const w = c.measureText(text).width; c.fillStyle = 'rgba(255,255,255,0.9)'; c.fillRect(a + dx - 2, b + dy - 11, w + 4, 15); c.fillStyle = '#111'; c.fillText(text, a + dx, b + dy); };
      const dot = (x, z) => { const [a, b] = T(x, z); c.fillStyle = '#000'; c.beginPath(); c.arc(a, b, 3.5, 0, 7); c.fill(); };
      label(X0 - Q.off, Q.zA, 'trunk: straight on to the west, off map', 0, -10);
      label(X1 + 8, Q.zA, 'trunk: straight on to the east, off map', 0, -10);
      for (const b of Q.branches) {
        for (const k of ['points', 'heel', 'curve1End', 'curve2Start', 'onRow']) dot(b.marks[k].x, b.marks[k].z);
        label(b.marks.heel.x - 95, Q.zA, `junction: turnout on the straight (x ${b.marks.heel.x.toFixed(0)} to ${b.marks.points.x.toFixed(0)})`, 0, -28);
        label(X1 + 4, b.trackZ, `branch to ${b.town}: ${b.straightPastEdge} m straight past the edge`, 0, 22);
        label(b.marks.curve2Start.x, b.marks.curve2Start.z, `R ${Q.R} curves, ${Q.between} m straight between`, 12, 4);
      }
      { const [a, b] = T(Q.C[0], Q.C[1]); c.strokeStyle = '#000'; c.lineWidth = 2; c.strokeRect(a - 9, b - 9, 18, 18); }
      const close = Q.crossing.todayTooCloseToTrunk.filter(r => r.overlapM > 1);
      for (const r of close) { const [a, b] = T(r.x[0], Q.zA); const [a2] = T(r.x[1], Q.zA); c.strokeStyle = '#7d3c98'; c.lineWidth = 2; c.strokeRect(a - 4, b - 10, a2 - a + 8, 20); }
      if (close.length) label(close[0].x[0], Q.zA, "purple boxes: today's river reaches the trunk's bed; held south when the trunk is built", 0, -30);
      label(Q.C[0], Q.C[1], `bridge: wet ${Q.crossing.wetSpanM} m, square, centered`, -250, 34);
      label(Q.C[0], Q.C[1], Q.branches.length ? `east bank: ${Q.crossing.eastBankToNearestCurveM} m straight to the junction` : 'east bank: no curve, straight past the east edge', -250, 50);
      label(Q.C[0], Q.C[1], 'west bank: no curve, straight past the west edge', -250, 66);
      label(X1, Q.crossing.exit.after[1], `river's new exit z ${Q.crossing.exit.after[1]} (today z ${Q.crossing.exit.before[1]})`, 6, -6);
      c.font = '12px sans-serif'; c.fillStyle = '#111'; for (const t of Q.towns) { const [a, b] = T(t.x, t.z); c.fillText(t.kind === 'seat' ? 'SEAT' : t.id.replace(/^(ada|dp|tl)-/, ''), a, b); }
      const ly = top + (Z1 - Z0) * px + 22; c.font = '13px sans-serif';
      c.fillText(`${Q.region}, option A. Red: the trunk. Orange: a branch and its buffer stop. Dashed on hatching: off the map.`, 10, ly);
      c.fillText(`Blue: the river as turned. Pale blue: today's water. Gray dashes: today's rail.`, 10, ly + 18);
      c.fillText(`Dark bodies: the ${Q.trainM} m train at the west edge, at each row-0 platform, past the east edge${Q.branches.length ? ', at the branch platform and at the edge' : ''}.`, 10, ly + 36);
      c.fillText(`${Q.branches.length ? "Dots: the junction's points, heel and curve ends. " : ''}Box: the bridge. Top is the far side. 1 px = ${(1 / px).toFixed(2)} m, all to scale.`, 10, ly + 54);
      return cv.toDataURL('image/png');
    }, { region, bounds: D.bounds, off: RULE.off, xEnd, zA, solids: D.solids, rail: D.rail, banks, trunk: tline, C, crossing, R: RULE.R, between: RULE.between, towns: D.towns, trainM: TRAIN,
      branches: east.map(b => ({ town: b.town, trackZ: b.trackZ, bufferX: b.platform[0] - 2, pts: b.geom.pts.map(p => [p.x, p.z]), marks: b.geom.marks, straightPastEdge: RULE.straightPastEdge })), trains: drawn });
    writeFileSync(`${outDir}/trunk-line-${region}.png`, Buffer.from(png.split(',')[1], 'base64'));
    results.regions[region] = { bounds: D.bounds, trunk: { z: zA, fromX: X0 - RULE.off, toX: r1(xEnd), curvesInMap: 0, lengthInMapM: X1 - X0 }, stops, branches: branches.map(b => ({ town: b.town, row: b.row, edge: b.edge })), branchRuns, crossing, levelCrossings: level, branchLevelCrossings: branchLevel, through, ground };
    await page.close();
  }
} finally { clearTimeout(kill); await browser.close(); }
writeFileSync(`${outDir}/trunk-plan-results.json`, JSON.stringify(results, null, 1));
console.log('ok');
