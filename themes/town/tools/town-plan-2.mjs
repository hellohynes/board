// Town structure proposal, round 2 (Addenda 9 and 10): the region is one town, each effort has its own block, and the
// station is a terminal (a head station): platform tracks dead-end at buffer stops in front of the concourse and the
// depot; one throat of 1:8 turnouts on the approach side; the west, north, east and south lines all curve in from
// outside through switches; no diamonds. Support lots (loco shed, carriage shed, goods shed) beside the throat.
// Track geometry and the full-train sweep run here (terminal-geom.mjs, trunk-geom.mjs); the ground, water, block fit and
// the drawing run in the frontier sample page. Writes town-structure-D.png and town-plan-2-results.json.
// Usage: node town-plan-2.mjs <port> <out dir> [region ...]   (the drawing uses the first region)
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
import { buildTerminal, reversed } from './terminal-geom.mjs';
import { consistFrom, sweep, placeTrain } from './trunk-geom.mjs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const [port = '4192', outDir = '.', ...regionArgs] = process.argv.slice(2);
const regions = regionArgs.length ? regionArgs : ['ada', 'dialpad', 'tools'];
const TOWN = new URL('../../../town/', import.meta.url);
const snap = JSON.parse(readFileSync(new URL('data/sample.json', TOWN)));
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', TOWN)));
const capFile = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, TOWN)));
const consist = consistFrom(capFile), TRAIN = consist.reduce((t, c) => t + c.len, 0);

// ---- each effort its own block (Addendum 9): one 46 x 36 m block of 12 lots, one more per 12 buildings beyond
const hoodsOf = region => snap.efforts.filter(e => e.region === region && !e.parentId).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  .map(e => { const subs = snap.efforts.filter(s => s.parentId === e.id).length, buildings = 1 + subs; return { id: e.id, name: e.id.replace(/^(ada|dp|tl)-/, ''), state: e.state, buildings, blocks: Math.max(1, Math.ceil(buildings / 12)) }; });

const RULE = { train: TRAIN, platform: 45, runOut: 3, after: 8, R: 60, curvePref: 90, curveRegion: 60, curveFloor: 40, frog: Math.atan(1 / 8), frogTangent: 8, spacing: 4.5, island: 8, offMap: 60, lineClear: 12, waterClear: 8, edgeClear: 6, block: [46, 36], street: 10 };
const SITE = { x0: -168, x1: 168, z0: -186, z1: 186 };

// ---- layout D: the terminal. Buffer stops at z ZB on x X; platforms north of them; the throat north of the platforms.
// The station, its head building and the support lots fill one column of the block lattice (46 m plus the streets);
// Main Street runs east-west past the depot's front, the civic square faces the depot across it.
const X = -11, ZB = +(process.env.ZB || 60), MAIN = ZB + 28, COL = X + 2.25;          // COL: the middle of P1 to G
const P = { X, zb: ZB, R: RULE.R, legR: RULE.R, plat: RULE.platform, after: RULE.after, gapL: 2, dS: 16, trunk: 'P2', east: 'P3',
  tracks: [{ id: 'P1', dx: -8 }, { id: 'P2', dx: 0 }, { id: 'P3', dx: 4.5 }, { id: 'G', dx: 12.5, us: 10 }],
  spurs: [{ id: 'loco shed', from: 'P1', at: 47, side: -1, lat: 4.5, len: 32 }, { id: 'carriage shed', from: 'loco shed', at: 2, side: -1, lat: 4.5, len: 24 }] };
const geo = buildTerminal(P);
const sp = id => geo.spurs.find(s => s.id === id).end;
const D = {
  title: 'D. Terminal (head station): three platform tracks and a goods road dead-end at the concourse; one throat; four lines curve in',
  platforms: [{ id: 'island (P1, P2)', rect: [X - 5.5, ZB - 45, X - 2.5, ZB] }, { id: 'side (P3)', rect: [X + 7, ZB - 45, X + 10, ZB] }],
  concourse: [X - 12, ZB, X + 16, ZB + 6], depot: [X - 16, ZB + 6, X + 20, ZB + 21],
  lots: [{ id: 'loco shed', rect: [sp('loco shed')[0] - 4, sp('loco shed')[1] - 2, sp('loco shed')[0] + 4, sp('loco shed')[1] + 26], first: true },
    { id: 'carriage shed', rect: [sp('carriage shed')[0] - 4, sp('carriage shed')[1] - 2, sp('carriage shed')[0] + 4, sp('carriage shed')[1] + 22], first: false },
    { id: 'goods shed', rect: [X + 16, ZB - 44, X + 24, ZB - 12], first: false }],
  streets: [{ id: 'Main Street', pts: [[-146, MAIN], [74, MAIN]], half: 6 }],
  center: [COL, MAIN + 25], civic: [COL - 23, MAIN + 7, COL + 23, MAIN + 43],
  grid: { axis: 'z', at: MAIN, half: 6 },
};
D.reserve = [{ id: 'station', rect: [X - 12, ZB - 50, X + 16, ZB] }, { id: 'head', rect: [X - 16, ZB, X + 20, ZB + 21] }, ...D.lots];

// ---- full-train sweeps: every route in (arriving head first to 3 m short of the buffer stop) and out (a new engine at
// the throat end, leaving with the stock), plus the spurs; then a standing train beside a moving one on each pair of
// neighboring tracks
const sw = (track, s0, s1, solids = []) => { const r = sweep(track, consist, s0, s1, solids, 0.5); return { offTrack: r.offTrack, overhang: r.worstOverhang, coupler: r.worstCoupler, bodyGap: r.minBodyGap, nearest: r.nearest === Infinity ? null : r.nearest, nearestAt: r.nearestAt }; };
const sweeps = [];
for (const r of geo.routes.filter(r => !r.drawOnly)) {
  const arr = reversed(r.pts), S = arr.pts.at(-1).s;
  sweeps.push({ route: r.id, in: sw(arr, TRAIN, S - RULE.runOut), out: sw({ pts: r.pts }, RULE.runOut + TRAIN, r.pts.at(-1).s) });
}
for (const s of geo.spurs) { const S = s.pts.at(-1).s; sweeps.push({ route: `siding: ${s.id}`, in: sw({ pts: s.pts }, TRAIN, S - 2), out: sw(reversed(s.pts), TRAIN + 2, S) }); }
const standing = id => { const r = geo.routes.find(r => r.id.startsWith(`${id}:`)), cars = placeTrain(r ? { pts: r.pts } : null, consist, RULE.runOut + TRAIN); return cars.map((c, i) => ({ id: `${id} standing ${c.id} ${i}`, r: [Math.min(...c.corners.map(p => p[0])), Math.min(...c.corners.map(p => p[1])), Math.max(...c.corners.map(p => p[0])), Math.max(...c.corners.map(p => p[1]))] })); };
const beside = [['P2', 'P1:north'], ['P1', 'P2:west'], ['P3', 'P2:east'], ['P2', 'P3:east'], ['P3', 'G:east'], ['G', 'P3:east']].map(([stand, mover]) => {
  const r = geo.routes.find(r => r.id === mover), arr = reversed(r.pts), S = arr.pts.at(-1).s, run = sweep(arr, consist, TRAIN, S - RULE.runOut - (mover.startsWith('G') ? 0 : 0), standing(stand), 0.5);
  return { standing: stand, moving: mover, nearestM: +run.nearest.toFixed(2), at: run.nearestAt };
});
const platformSolids = D.platforms.map(p => ({ id: p.id, r: p.rect }));
const platformGap = ['P1', 'P2', 'P3'].map(id => { const r = geo.routes.find(r => r.id.startsWith(`${id}:`)), arr = reversed(r.pts), S = arr.pts.at(-1).s, run = sweep(arr, consist, S - 60, S - RULE.runOut, platformSolids, 0.5); return { track: id, nearestPlatformM: +run.nearest.toFixed(2) }; });

// turnout points (where the switch rails start), from the geometry's own marks
const M = geo.marks, xPair = M.xRun;
// lines for drawing and clearance: every route and spur, every 2 m (the page draws and measures these)
const thin = pts => pts.filter((_, i) => i % 4 === 0 || i === pts.length - 1).map(p => [+p.x.toFixed(2), +p.z.toFixed(2)]);
const lines = [...geo.routes.map(r => ({ id: r.id, leg: r.leg, pts: thin(r.pts) })), ...geo.spurs.map(s => ({ id: `siding: ${s.id}`, leg: 'siding', pts: thin(s.pts) }))];
const legs = ['north', 'west', 'south', 'east'].map(l => ({ leg: l, pts: lines.find(r => r.id === `P2:${l}`).pts }));
const legStart = Object.fromEntries(['north', 'west', 'south', 'east'].map(l => { const r = geo.routes.find(r => r.id === `P2:${l}`); let last = -1; r.pts.forEach((p, i) => { if (p.k) last = i; }); const p = r.pts[last + 1]; return [l, [+p.x.toFixed(1), +p.z.toFixed(1)]]; }));
const stand = standing('P2').map(c => c.r);
const turnouts = [
  { id: 'crossover, P2 end', at: [X, ZB - M.u0] }, { id: 'crossover, P3 end', at: [X + 4.5, ZB - M.u0 - xPair] },
  { id: 'P1 joins P2', at: [X, ZB - M.joins.find(j => j.id === 'P1').run] }, { id: 'goods road joins P3', at: [X + 4.5, ZB - M.joins.find(j => j.id === 'G').run] },
  { id: 'west and south leg off P2', at: [X, ZB - M.uA] }, { id: 'south leg off the west leg', at: [legStart.west[0] - P.dS, legStart.west[1]] },
  { id: 'loco shed siding off P1', at: [X - 8, ZB - P.spurs[0].at] }, { id: 'carriage shed siding off the loco siding', at: [X - 12.5, ZB - P.spurs[0].at - xPair - P.spurs[1].at] },
].map(t => ({ ...t, at: t.at.map(v => +v.toFixed(1)) }));

const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, 300000);
const results = { rule: RULE, train: TRAIN, marks: geo.marks, legStart, turnouts, sweeps, beside, platformGap, regions: {} };
try {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  await page.goto(`http://127.0.0.1:${port}/town/frontier.html`);
  await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
  for (const [ri, region] of regions.entries()) {
    const hoods = hoodsOf(region);
    const { png, m } = await page.evaluate(({ D, RULE, SITE, hoods, lines, legs, turnouts, stand, draw, region, X, ZB }) => {
      const g = window.townReview.S.terrain.ground.ground, wet = (x, z) => g(x, z, 1) > 0, inMap = (x, z) => x >= SITE.x0 && x <= SITE.x1 && z >= SITE.z0 && z <= SITE.z1;
      const today = window.townReview.layout.net.lines.filter(l => l.kind === 'river');
      const nearest = (x, z) => { let best = null, bd = 1e9; for (const r of today) for (const p of r.pts) { const d = Math.hypot(p[0] - x, p[1] - z); if (d < bd) { bd = d; best = r.id; } } return best; };
      const dense = pts => { const out = []; for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5)); for (let q = 0; q < n; q++) out.push([a[0] + (b[0] - a[0]) * q / n, a[1] + (b[1] - a[1]) * q / n]); } out.push(pts.at(-1)); return out; };
      // water each leg crosses on today's ground (runs along the line, named by the nearest centerline)
      const legWater = legs.map(l => { const runs = []; let run = null; for (const p of dense(l.pts)) { const w = inMap(...p) && wet(...p); if (w && !run) run = { from: p, to: p }; else if (w) run.to = p; else if (run) { runs.push(run); run = null; } } return { leg: l.leg, crossings: runs.map(r => ({ at: [Math.round((r.from[0] + r.to[0]) / 2), Math.round((r.from[1] + r.to[1]) / 2)], wetM: +Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]).toFixed(1), water: nearest((r.from[0] + r.to[0]) / 2, (r.from[1] + r.to[1]) / 2) })) }; });
      // the river crossing: the river's own direction there (from its centerline), against the line's (square is 90)
      const main = today.find(r => r.id === 'river:main');
      const riverAngle = at => { let bi = 0, bd = 1e9; main.pts.forEach((p, i) => { const d = Math.hypot(p[0] - at[0], p[1] - at[1]); if (d < bd) { bd = d; bi = i; } }); const a = main.pts[Math.max(0, bi - 3)], b = main.pts[Math.min(main.pts.length - 1, bi + 3)]; return Math.round(Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI)); };
      for (const lw of legWater) for (const c of lw.crossings) if (c.water === 'river:main') c.riverHeadingDeg = riverAngle(c.at);
      // straight track from each bank to the nearest curve on the east leg (its curve ends where the leg straight starts)
      // distance field to every track, 2 m cells, for the block clearance
      const cell = 2, nx = Math.ceil((SITE.x1 - SITE.x0) / cell) + 1, nz = Math.ceil((SITE.z1 - SITE.z0) / cell) + 1, field = new Float32Array(nx * nz).fill(1e9);
      const segs = []; for (const l of lines) for (let k = 1; k < l.pts.length; k++) { const a = l.pts[k - 1], b = l.pts[k]; if (Math.max(a[0], b[0]) < SITE.x0 - 20 || Math.min(a[0], b[0]) > SITE.x1 + 20 || Math.max(a[1], b[1]) < SITE.z0 - 20 || Math.min(a[1], b[1]) > SITE.z1 + 20) continue; segs.push([a, b]); }
      for (const [a, b] of segs) { const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - 14 - SITE.x0) / cell)), x1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) + 14 - SITE.x0) / cell)), z0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - 14 - SITE.z0) / cell)), z1 = Math.min(nz - 1, Math.ceil((Math.max(a[1], b[1]) + 14 - SITE.z0) / cell)); const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1; for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) { const x = SITE.x0 + i * cell, z = SITE.z0 + j * cell, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2)), d = Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz), q = j * nx + i; if (d < field[q]) field[q] = d; } }
      const distLine = (x, z) => { const i = Math.round((x - SITE.x0) / cell), j = Math.round((z - SITE.z0) / cell); return i < 0 || j < 0 || i >= nx || j >= nz ? 1e9 : field[j * nx + i]; };
      const distStreet = (x, z) => Math.min(...D.streets.map(s => { let mm = 1e9; for (let k = 1; k < s.pts.length; k++) { const a = s.pts[k - 1], b = s.pts[k], dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); mm = Math.min(mm, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) - s.half); } return mm; }));
      // level crossings: streets against every track
      const segX = (a, b, c, d) => { const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0]; if (Math.abs(den) < 1e-9) return null; const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den; return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + r[0] * t, a[1] + r[1] * t] : null; };
      const levels = []; for (const s of D.streets) for (let i = 1; i < s.pts.length; i++) for (const [a, b] of segs) { const p = segX(s.pts[i - 1], s.pts[i], a, b); if (p && inMap(...p) && !levels.some(l => l.street === s.id && Math.hypot(l.at[0] - p[0], l.at[1] - p[1]) < 5)) levels.push({ street: s.id, at: p.map(Math.round) }); }
      // blocks: 46 x 36 m on 10 m streets, a lattice along Main Street anchored on the center; a block is usable when it
      // keeps 12 m from every track, 8 m from water, 6 m from the map edge, a street's width from reserved ground
      const [bw, bd] = RULE.block, hit = (r, q) => r[0] < q[2] && q[0] < r[2] && r[1] < q[3] && q[1] < r[3];
      const riverX = z => { let b = null, dd = 1e9; for (const p of main.pts) { const d = Math.abs(p[1] - z); if (d < dd) { dd = d; b = p[0]; } } return b; };
      const G = D.grid, across = bd, along = bw, pitch = across + RULE.street, pitchA = along + RULE.street, S2 = RULE.street, center0 = riverX(D.center[1]);
      const anchor = D.center[0] - along / 2;
      // water for the blocks: the river only. Today's creek is set aside because Joshua answered that it moves to join
      // from the east bank (no block west of the river meets it then); the drawing still shows today's creek.
      const riverWet = new Uint8Array(nx * nz); for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const x = SITE.x0 + i * cell, z = SITE.z0 + j * cell; if (wet(x, z) && (D.keepCreek || nearest(x, z) === 'river:main')) riverWet[j * nx + i] = 1; }
      const wetB = (x, z) => { const i = Math.round((x - SITE.x0) / cell), j = Math.round((z - SITE.z0) / cell); return i >= 0 && j >= 0 && i < nx && j < nz && riverWet[j * nx + i] === 1; };
      const usable = r => {
        if (r[0] < SITE.x0 + RULE.edgeClear || r[2] > SITE.x1 - RULE.edgeClear || r[1] < SITE.z0 + RULE.edgeClear || r[3] > SITE.z1 - RULE.edgeClear) return false;
        if ([...D.reserve.map(v => v.rect), D.civic].some(q => hit(r, [q[0] - S2, q[1] - S2, q[2] + S2, q[3] + S2]))) return false;
        for (let x = r[0]; x <= r[2]; x += 2) for (let z = r[1]; z <= r[3]; z += 2) { if (distLine(x, z) < RULE.lineClear || distStreet(x, z) < 0.5) return false; for (const [dx, dz] of [[0, 0], [RULE.waterClear, 0], [-RULE.waterClear, 0], [0, RULE.waterClear], [0, -RULE.waterClear]]) if (wetB(x + dx, z + dz)) return false; }
        return true;
      };
      const slots = [];
      for (let kb = 0; kb < 8; kb++) for (const [side, b0] of [[1, G.at + G.half + 1 + kb * pitch], [-1, G.at - G.half - 1 - across - kb * pitch]]) for (let ka = -4; ka <= 4; ka++) {
        const a0 = anchor + ka * pitchA, r = [a0, b0, a0 + along, b0 + across]; if (!usable(r)) continue;
        const mx = (r[0] + r[2]) / 2, mz = (r[1] + r[3]) / 2, rx = riverX(mz), acr = rx !== null && center0 !== null && Math.sign(mx - rx) !== Math.sign(D.center[0] - center0);
        slots.push({ key: `${side > 0 ? 'S' : 'N'}${kb + 1}:${ka}`, r, used: false, across: acr, d: Math.hypot(mx - D.center[0], mz - D.center[1]) + (acr ? 1000 : 0) });
      }
      slots.sort((a, b) => a.d - b.d);
      // oldest effort first, nearest free block; an effort of more than 12 buildings takes its next block next door
      const placed = [];
      for (const h of hoods) {
        let first = null;
        for (let n = 0; n < h.blocks; n++) {
          const free = slots.filter(s => !s.used), s = first ? free.sort((a, b) => Math.hypot(a.r[0] - first.r[0], a.r[1] - first.r[1]) - Math.hypot(b.r[0] - first.r[0], b.r[1] - first.r[1]))[0] : free[0];
          if (!s) break; s.used = true; first = first || s;
          placed.push({ hood: h.name, state: h.state, buildings: h.buildings, part: h.blocks > 1 ? n + 1 : 0, of: h.blocks, key: s.key, r: s.r, across: s.across, d: s.d });
        }
      }
      const hoodCount = new Set(placed.map(p => p.hood)).size, xs = placed.flatMap(p => [p.r[0], p.r[2]]), zs = placed.flatMap(p => [p.r[1], p.r[3]]);
      const m = { region, legWater, levels, neighborhoods: hoods.length, placedHoods: hoodCount, blocksUsed: placed.length, spareBlocks: slots.filter(s => !s.used).length, spareOnCenterBank: slots.filter(s => !s.used && !s.across).length, farthestBlockM: Math.round(Math.max(...placed.map(p => p.d % 1000))), acrossRiver: placed.filter(p => p.across).length, townBox: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)].map(Math.round), placed: placed.map(p => ({ hood: p.hood, key: p.key, buildings: p.buildings, dM: Math.round(p.d % 1000) })) };
      if (!draw) return { png: null, m };

      // ---- drawing
      const off = 70, xw = SITE.x0 - off, xe = SITE.x1 + off, zn = SITE.z0 - off, zs2 = SITE.z1 + off, px = 2.4, Wm = Math.round((xe - xw) * px), W = Wm + 400, Hm = Math.round((zs2 - zn) * px), H = Hm + 170;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
      const T = (x, z) => [(x - xw) * px, (z - zn) * px];
      const img = c.createImageData(W, H); let hmin = 1e9, hmax = -1e9; for (let z = SITE.z0; z < SITE.z1; z += 4) for (let x = SITE.x0; x < SITE.x1; x += 4) { const h = g(x, z); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const x = xw + i / px, z = zn + j / px, q = (j * W + i) * 4; img.data[q + 3] = 255;
        if (j >= Hm || i >= Wm) { img.data[q] = img.data[q + 1] = img.data[q + 2] = 255; continue; }
        if (!inMap(x, z)) { const hatch = ((i + j) % 14) < 2; img.data[q] = img.data[q + 1] = img.data[q + 2] = hatch ? 208 : 238; continue; }
        if (wet(x, z)) { img.data[q] = 120; img.data[q + 1] = 165; img.data[q + 2] = 210; continue; }
        const h = g(x, z), sh = (h - hmin) / (hmax - hmin || 1), dx = g(x + 1, z) - g(x - 1, z), lit = Math.max(0, Math.min(1, 0.75 - dx * 0.6));
        img.data[q] = 150 + 60 * sh * lit; img.data[q + 1] = 165 + 50 * sh * lit; img.data[q + 2] = 120 + 40 * sh * lit;
      }
      c.putImageData(img, 0, 0);
      const poly = (pts, style, w, dash = []) => { c.setLineDash(dash); c.strokeStyle = style; c.lineWidth = w; c.beginPath(); pts.forEach((p, i) => { const [a, b] = T(p[0], p[1]); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); c.setLineDash([]); };
      const rect = (r, fill, stroke, dash = []) => { const [a, b] = T(r[0], r[1]), [e, f] = T(r[2], r[3]); if (fill) { c.fillStyle = fill; c.fillRect(a, b, e - a, f - b); } if (stroke) { c.setLineDash(dash); c.strokeStyle = stroke; c.lineWidth = 1.5; c.strokeRect(a, b, e - a, f - b); c.setLineDash([]); } };
      const label = (x, z, text, dx = 6, dy = -6, size = 12) => { const [a, b] = T(x, z); c.font = `${size}px sans-serif`; const w = c.measureText(text).width; c.fillStyle = 'rgba(255,255,255,0.88)'; c.fillRect(a + dx - 2, b + dy - size + 1, w + 4, size + 4); c.fillStyle = '#111'; c.fillText(text, a + dx, b + dy); };
      for (const r of today) poly(r.pts, 'rgba(31,95,168,0.9)', 1.2, [4, 3]);
      // the creek as Joshua answered: it joins the river from the east bank (proposed; the generator is not changed yet)
      const cz = -84, rxc = riverX(cz); poly([[SITE.x1 + 4, cz + 26], [rxc + 40, cz + 14], [rxc + 8, cz]], 'rgba(31,95,168,0.95)', 4, [8, 5]); label(rxc + 40, cz + 14, 'creek, proposed: joins from the east bank', 4, 22, 11);
      for (const s of D.streets) poly(s.pts, '#a08a64', s.half * 2 * px);
      for (const s of D.streets) poly(s.pts, '#7a6a50', 1);
      rect(D.civic, 'rgba(255,255,255,0.55)', '#555'); label(D.civic[0], D.civic[3], 'civic square', 2, -4, 11);
      const tint = s => s === 'proposed' ? 'rgba(255,255,255,0.35)' : s === 'closed' ? 'rgba(150,150,150,0.55)' : s === 'stale' ? 'rgba(190,190,170,0.55)' : 'rgba(196,120,60,0.55)';
      for (const p of placed) { rect(p.r, tint(p.state), '#5a3a20', p.state === 'proposed' ? [4, 3] : []); const [a, b] = T(p.r[0], p.r[1]); c.font = '11px sans-serif'; c.fillStyle = '#111'; c.fillText(`${p.hood}${p.part ? ` ${p.part}/${p.of}` : ''}`, a + 3, b + 12); c.fillText(`${p.buildings} bldg`, a + 3, b + 25); }
      for (const v of D.lots) { rect(v.rect, v.first ? 'rgba(90,70,50,0.55)' : 'rgba(120,100,80,0.3)', '#4a3828', v.first ? [] : [5, 4]); label(v.rect[0], v.rect[1], `${v.id}${v.first ? ' (first build)' : ' (later)'}`, 0, -4, 11); }
      // rail: every track (dashed where off the map), platforms, buffer stops, concourse, depot, turnout points
      const split = (pts, style, w) => { let run = [], mode = null; const flush = () => { if (run.length > 1) poly(run, style, w, mode ? [] : [9, 6]); }; for (const p of dense(pts)) { const mm = inMap(...p); if (mm !== mode && run.length) { run.push(p); flush(); run = [p]; } else run.push(p); mode = mm; } flush(); };
      for (const l of lines) split(l.pts.filter(p => Math.abs(p[0]) < SITE.x1 + off + 40 && Math.abs(p[1]) < SITE.z1 + off + 40), '#c0392b', 2.6);
      for (const p of D.platforms) rect(p.rect, '#f5e6c8', '#333');
      rect(D.concourse, '#d9cfb8', '#333'); rect(D.depot, '#4a3828', '#000'); label(D.depot[0], D.depot[3], 'depot (Victorian head building, asset request)', 0, 14, 11); label(D.concourse[2], D.concourse[1], 'concourse', 4, 8, 10);
      for (const l of lines.filter(l => /^(P1|P2|P3|G):north$|^(P3|G):east$/.test(l.id))) { const [a, b] = T(l.pts[0][0], l.pts[0][1]); c.fillStyle = '#000'; c.fillRect(a - 4, b - 1, 8, 3); }
      for (const t of turnouts) if (inMap(...t.at)) { const [a, b] = T(...t.at); c.strokeStyle = '#000'; c.lineWidth = 1.5; c.beginPath(); c.arc(a, b, 4, 0, 7); c.stroke(); }
      for (const r of stand) rect(r, '#111', null);
      label(D.platforms[0].rect[0], D.platforms[0].rect[1] + 20, 'P1', -22, 0, 11); label(D.platforms[1].rect[2], D.platforms[1].rect[1] + 20, 'P3', 4, 0, 11);
      // trains past each edge on each leg (the last car clear of the map)
      const trainAt = (x0, z0, x1, z1) => poly([[x0, z0], [x1, z1]], '#111', 2.4 * px);
      const legXZ = Object.fromEntries(legs.map(l => [l.leg, l.pts]));
      { const x = legXZ.north[0][0]; trainAt(x, SITE.z0 - 6 - RULE.train, x, SITE.z0 - 6); label(x, SITE.z0 - off + 10, 'north: the scheduled train and freight; straight on, off map', 6, 4, 11); }
      { const z = legXZ.west.at(-1)[1]; trainAt(SITE.x0 - 6 - RULE.train, z, SITE.x0 - 6, z); label(SITE.x0 - off + 4, z, 'west: other regions', 0, -12, 11); }
      { const z = legXZ.east.at(-1)[1]; trainAt(SITE.x1 + 6, z, SITE.x1 + 6 + RULE.train, z); label(SITE.x1 + 2, z, 'east: other regions', 0, -12, 11); }
      { const x = legXZ.south.at(-1)[0]; trainAt(x, SITE.z1 + 6, x, SITE.z1 + 6 + RULE.train); label(x, SITE.z1 + off - 12, 'south: the scheduled train and freight', 6, 4, 11); }
      for (const lw of legWater) for (const w of lw.crossings) { const [a, b] = T(...w.at); const river = w.water === 'river:main'; c.strokeStyle = river ? '#000' : '#7d3c98'; c.lineWidth = 2; c.strokeRect(a - 10, b - 10, 20, 20); label(w.at[0], w.at[1], river ? `river ${w.wetM} m wet today (bridge 5.0 m)` : `today's creek ${w.wetM} m (gone when it moves east)`, 14, 4, 11); }
            const [cx, cz2] = T(...D.center); c.fillStyle = '#000'; c.beginPath(); c.arc(cx, cz2, 4, 0, 7); c.fill(); label(D.center[0], D.center[1], 'center', 6, 16, 11);
      c.strokeStyle = '#000'; c.lineWidth = 1.2; { const [a, b] = T(SITE.x0, SITE.z0), [e, f] = T(SITE.x1, SITE.z1); c.strokeRect(a, b, e - a, f - b); }
      // inset: the station and throat at 4x
      { const ix0 = X - 32, iz0 = ZB - 160, ix1 = X + 54, iz1 = ZB + 26, s = 4.2, ox = Wm + 14, oy = 10, Ti = (x, z) => [ox + (x - ix0) * s, oy + (z - iz0) * s];
        c.fillStyle = 'rgba(250,248,240,0.97)'; c.fillRect(ox - 4, oy - 4, (ix1 - ix0) * s + 8, (iz1 - iz0) * s + 8); c.strokeStyle = '#000'; c.lineWidth = 1; c.strokeRect(ox - 4, oy - 4, (ix1 - ix0) * s + 8, (iz1 - iz0) * s + 8);
        c.save(); c.beginPath(); c.rect(ox - 4, oy - 4, (ix1 - ix0) * s + 8, (iz1 - iz0) * s + 8); c.clip();
        const R2 = (r, fill, stroke) => { const [a, b] = Ti(r[0], r[1]), [e, f] = Ti(r[2], r[3]); if (fill) { c.fillStyle = fill; c.fillRect(a, b, e - a, f - b); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.strokeRect(a, b, e - a, f - b); } };
        for (const v of D.lots) R2(v.rect, 'rgba(120,100,80,0.3)', '#4a3828');
        for (const p of D.platforms) R2(p.rect, '#f5e6c8', '#333'); R2(D.concourse, '#d9cfb8', '#333'); R2(D.depot, '#4a3828', '#000');
        for (const l of lines) { c.strokeStyle = '#c0392b'; c.lineWidth = 2; c.beginPath(); l.pts.forEach((p, i) => { const [a, b] = Ti(p[0], p[1]); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); }
        for (const r of stand) R2(r, '#111', null);
        for (const l of lines.filter(l => /^(P1|P2|P3|G):north$|^(P3|G):east$/.test(l.id))) { const [a, b] = Ti(l.pts[0][0], l.pts[0][1]); c.fillStyle = '#000'; c.fillRect(a - 7, b - 2, 14, 5); }
        for (const t of turnouts) { const [a, b] = Ti(...t.at); c.strokeStyle = '#000'; c.lineWidth = 1.5; c.beginPath(); c.arc(a, b, 6, 0, 7); c.stroke(); }
        c.font = '12px sans-serif'; c.fillStyle = '#111';
        const tx = (x, z, t) => { const [a, b] = Ti(x, z); c.fillText(t, a, b); };
        tx(X - 8 - 3, ZB - 50, 'P1'); tx(X - 3, ZB - 50, 'P2'); tx(X + 3.5, ZB - 50, 'P3'); tx(X + 11.5, ZB - 50, 'G');
        tx(X - 30, ZB - 10, 'buffer stops'); tx(X - 30, ZB - 6, '(3 m run-out)'); tx(X + 22, ZB - 150, 'east line'); tx(X - 30, ZB - 150, 'west, south'); tx(X + 2, ZB - 155, 'north'); for (const v of D.lots) tx(v.rect[2] + 1, v.rect[3] - 4, v.id);
        tx(X - 30, iz1 - 2, 'Station and throat at 4x. Circles: turnout points.'); c.restore(); }
      const ly = Hm + 20; c.font = '13px sans-serif'; c.fillStyle = '#111';
      [D.title,
        'Red: track (dashed on hatching: off the map). Circles: turnout points (1:8 frogs, 8 m straight past each frog). Black bars: buffer stops. Cream: platforms. Dark: depot, a 39 m train standing at P2, trains past each edge.',
        'Orange: one block (46 x 36 m, 12 lots) per effort; more than 12 buildings take the next block; oldest nearest the center. Gray closed, pale stale, dashed proposed. Brown: streets. Brown lots: loco shed (first build), carriage and goods sheds (later).',
        "Blue: water on the frontier sample's generated ground today; dashed blue: today's river and creek centerlines; heavy dashed blue: the creek's proposed course. Boxes: water a line crosses today.",
        `Region ${region}: ${hoods.length} efforts. North is up. 1 px = ${(1 / px).toFixed(2)} m, all to scale. Inset top right: the station at 4x.`,
      ].forEach((t, i) => c.fillText(t, 10, ly + i * 18));
      return { png: cv.toDataURL('image/png'), m };
    }, { D, RULE, SITE, hoods, lines, legs, turnouts, stand, draw: ri === 0, region, X, ZB });
    if (png) writeFileSync(`${outDir}/town-structure-D.png`, Buffer.from(png.split(',')[1], 'base64'));
    results.regions[region] = { hoods, ...m };
    console.log(region, JSON.stringify({ ...m, placed: undefined }));
  }
  writeFileSync(`${outDir}/town-plan-2-results.json`, JSON.stringify(results, null, 1) + '\n');
  console.log(JSON.stringify({ marks: geo.marks, legStart, turnouts: turnouts.length, beside, platformGap, worst: sweeps.reduce((w, s) => ({ off: w.off + s.in.offTrack + s.out.offTrack, gap: Math.min(w.gap, s.in.bodyGap, s.out.bodyGap), oh: Math.max(w.oh, s.in.overhang, s.out.overhang) }), { off: 0, gap: 9, oh: 0 }) }));
} finally { clearTimeout(kill); await browser.close(); }
