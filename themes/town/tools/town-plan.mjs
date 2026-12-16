// Town structure proposal (Addendum 8): a region drawn as one town, its efforts as neighborhoods, with an east-west and
// a north-south line and the station just outside the center. Three layouts on the frontier sample's generated ground
// (the 336 x 372 m site that stands for one region), to scale. Neighborhoods are sized from a region's efforts in the
// sample snapshot by need: up to 6 buildings (the founding building and one per sub-effort) take half a block of 6
// lots, more take whole 12-lot blocks, one per 12 (the lot rule's merges aside); the oldest effort nearest the center.
// Measured per layout: water each line crosses on today's ground, its nearest water elsewhere, level crossings with
// streets, in-map curve radii, neighborhoods placed, and the distances from the center to the depot and the diamond.
// Writes town-structure-<option>.png and town-plan-results.json.  Usage: node town-plan.mjs <port> <out dir> [region]
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4192', outDir = process.argv[3] || '.', region = process.argv[4] || 'ada';
const snap = JSON.parse(readFileSync(new URL('../../../town/data/sample.json', import.meta.url)));

// ---- the region's efforts as neighborhoods
const tops = snap.efforts.filter(e => e.region === region && !e.parentId).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
const hoods = tops.map(e => { const subs = snap.efforts.filter(s => s.parentId === e.id).length, buildings = 1 + subs; return { id: e.id, name: e.id.replace(/^(ada|dp|tl)-/, ''), state: e.state, subs, buildings, blocks: buildings <= 6 ? 0.5 : Math.ceil(buildings / 12) }; });

// ---- rules carried over from the trunk work (trunk-line-proposal.md, revision 2) and Addendum 8
const RULE = { train: 39, platform: 45, corridor: 153, foul: 11, curvePref: 90, curveRegion: 60, curveFloor: 40, frog: Math.atan(1 / 8), frogTangent: 8, offMap: 60, lineClear: 12, waterClear: 8, edgeClear: 6, block: [46, 36], street: 10 };
const SITE = { x0: -168, x1: 168, z0: -186, z1: 186 };

// ---- the three layouts (world meters, +x east, +z south: north is up in the drawings)
const EW = { id: 'east-west', pts: [[SITE.x0 - RULE.offMap - 40, -64], [SITE.x1 + RULE.offMap + 40, -64]] };
function arcPath(x, z, th, parts, step = 1) { const out = [[x, z]]; for (const p of parts) { const n = Math.max(1, Math.round(p.len / step)), ds = p.len / n; for (let q = 0; q < n; q++) { const k = p.R ? p.sgn / p.R : 0; th += k * ds / 2; x += Math.cos(th) * ds; z += Math.sin(th) * ds; th += k * ds / 2; out.push([x, z]); } } return { pts: out, th }; }
const OPTIONS = {
  A: {
    title: 'A. Diamond one block off the center; union depot in its angle; Main Street along the east-west line',
    lines: [EW, { id: 'north-south', pts: [[-10, SITE.z0 - RULE.offMap - 40], [-10, SITE.z1 + RULE.offMap + 40]] }],
    diamond: [-10, -64],
    platforms: [{ line: 'east-west', rect: [-66, -61.5, -21, -59] }, { line: 'north-south', rect: [-16, -53, -13.5, -8] }],
    depot: [-42, -57, -19, -47],
    streets: [{ id: 'Main Street', pts: [[SITE.x0 - 12, 6], [SITE.x1 + 12, 6]], half: 6 }, { id: 'Depot Street', pts: [[-35, 0], [-35, -46]], half: 3 }],
    center: [-40, 22], civic: [-62, 12, -18, 40],
    reserve: [{ id: 'yard', rect: [-130, -100, -24, -72] }, { id: 'station', rect: [-70, -60, -12, -8] }],
    grid: { axis: 'z', at: 6, half: 6 },
  },
  B: {
    title: 'B. Diamond; the depot at the head of a north-south Main Street (a T-town); avenues east-west',
    lines: [EW, { id: 'north-south', pts: [[32, SITE.z0 - RULE.offMap - 40], [32, SITE.z1 + RULE.offMap + 40]] }],
    diamond: [32, -64],
    platforms: [{ line: 'east-west', rect: [-22, -61.5, 21, -59] }, { line: 'north-south', rect: [26, -53, 28.5, -8] }],
    depot: [-16, -57, 24, -48],
    streets: [{ id: 'Main Street', pts: [[-5, -46], [-5, 170]], half: 6 }, { id: 'First Avenue', pts: [[SITE.x0 - 12, 20], [SITE.x1 + 12, 20]], half: 5 }],
    center: [-5, 20], civic: [-50, 26, -12, 58],
    reserve: [{ id: 'yard', rect: [-130, -100, 20, -72] }, { id: 'station', rect: [-24, -60, 30, -8] }],
    grid: { axis: 'x', at: -5, half: 6 },
  },
  C: {
    title: 'C. No diamond: the north-south line joins the east-west line at a junction beside the station (north only)',
    lines: [EW], junction: { x: 8, R: 60 },
    platforms: [{ line: 'east-west', rect: [-97, -61.5, -52, -59] }],
    depot: [-86, -57, -63, -47],
    streets: [{ id: 'Main Street', pts: [[SITE.x0 - 12, -20], [SITE.x1 + 12, -20]], half: 6 }, { id: 'Depot Street', pts: [[-74.5, -26], [-74.5, -46]], half: 3 }],
    center: [-74, -4], civic: [-96, -14, -52, 14],
    reserve: [{ id: 'yard', rect: [-150, -100, -40, -72] }, { id: 'station', rect: [-100, -60, -50, -26] }],
    grid: { axis: 'z', at: -20, half: 6 },
  },
};
// C's junction: turnout on the straight east of the station (frog 1:8, 8 m straight), then the curve to the north
{ const J = OPTIONS.C.junction, a = arcPath(J.x, -64, 0, [{ len: J.R * RULE.frog, R: J.R, sgn: -1 }, { len: RULE.frogTangent }, { len: J.R * (Math.PI / 2 - RULE.frog), R: J.R, sgn: -1 }]);
  const end = a.pts.at(-1); a.pts.push([end[0], SITE.z0 - RULE.offMap - 40]); OPTIONS.C.lines.push({ id: 'north-south', pts: a.pts, curveR: J.R, endX: end[0] }); }

const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, 240000);
const results = { region, hoods, rule: RULE, options: {} };
try {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  await page.goto(`http://127.0.0.1:${port}/town/frontier.html`);
  await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
  for (const [key, O] of Object.entries(OPTIONS)) {
    const { png, m } = await page.evaluate(({ key, O, RULE, SITE, hoods }) => {
      const g = window.townReview.S.terrain.ground.ground, wet = (x, z) => g(x, z, 1) > 0, inMap = (x, z) => x >= SITE.x0 && x <= SITE.x1 && z >= SITE.z0 && z <= SITE.z1;
      const L = window.townReview.layout, today = L.net.lines.filter(l => l.kind === 'river');
      // water each line crosses on today's ground, as runs along the line, each named river or creek by its nearest centerline
      const nearest = (x, z) => { let best = null, bd = 1e9; for (const r of today) for (const p of r.pts) { const d = Math.hypot(p[0] - x, p[1] - z); if (d < bd) { bd = d; best = r.id; } } return best; };
      const dense = pts => { const out = []; for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5)); for (let q = 0; q < n; q++) out.push([a[0] + (b[0] - a[0]) * q / n, a[1] + (b[1] - a[1]) * q / n]); } out.push(pts.at(-1)); return out; };
      const lineWater = O.lines.map(l => { const runs = []; let run = null; for (const p of dense(l.pts)) { const w = inMap(...p) && wet(...p); if (w && !run) run = { from: p, to: p }; else if (w) run.to = p; else if (run) { runs.push(run); run = null; } } return { line: l.id, crossings: runs.map(r => ({ at: [Math.round((r.from[0] + r.to[0]) / 2), Math.round((r.from[1] + r.to[1]) / 2)], wetM: +Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]).toFixed(1), water: nearest((r.from[0] + r.to[0]) / 2, (r.from[1] + r.to[1]) / 2) })) }; });
      // nearest water to each line inside the map (outside the crossings), to see whether the room rule holds
      const lineRoom = O.lines.map((l, li) => { let best = 1e9, at = null; const xs = lineWater[li].crossings; for (const p of dense(l.pts)) { if (!inMap(...p) || xs.some(w => Math.hypot(p[0] - w.at[0], p[1] - w.at[1]) < w.wetM / 2 + 15)) continue; for (let d = 0; d <= 40; d += 1) { const n = [[d, 0], [-d, 0], [0, d], [0, -d]]; if (n.some(([dx, dz]) => wet(p[0] + dx, p[1] + dz))) { if (d > 0 && d < best) { best = d; at = p.map(Math.round); } break; } } } return { line: l.id, nearestWaterM: best === 1e9 ? null : best, at }; });
      // level crossings: streets against lines
      const segX = (a, b, c, d) => { const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0]; if (Math.abs(den) < 1e-9) return null; const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den; return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + r[0] * t, a[1] + r[1] * t] : null; };
      const levels = [];
      for (const s of O.streets) for (const l of O.lines) for (let i = 1; i < s.pts.length; i++) for (let k = 1; k < l.pts.length; k++) { const p = segX(s.pts[i - 1], s.pts[i], l.pts[k - 1], l.pts[k]); if (p && inMap(...p)) levels.push({ street: s.id, line: l.id, at: p.map(Math.round) }); }
      // blocks: a grid of 46 x 36 m blocks on 10 m streets, kept clear of lines (12 m), water (8 m), the map edge (6 m),
      // reserved ground (station, yard, civic square) and the streets; ranked by distance to the center
      const [bw, bd] = RULE.block;
      const distLine = (x, z) => Math.min(...O.lines.map(l => { let m = 1e9; for (let k = 1; k < l.pts.length; k++) { const a = l.pts[k - 1], b = l.pts[k], dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); m = Math.min(m, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)); } return m; }));
      const distStreet = (x, z) => Math.min(...O.streets.map(s => { let m = 1e9; for (let k = 1; k < s.pts.length; k++) { const a = s.pts[k - 1], b = s.pts[k], dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); m = Math.min(m, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) - s.half); } return m; }));
      const main = today.find(r => r.id === 'river:main'), riverX = z => { if (!main) return null; let b = null, bd = 1e9; for (const p of main.pts) { const d = Math.abs(p[1] - z); if (d < bd) { bd = d; b = p[0]; } } return b; };
      const hit = (r, q) => r[0] < q[2] && q[0] < r[2] && r[1] < q[3] && q[1] < r[3];
      // A lattice of 46 x 36 m blocks parallel to Main Street (rows when it runs east-west, columns when north-south),
      // 10 m streets between them, anchored on the center. Each block is two halves of 6 lots (23 x 36 m). A slot is
      // usable when it keeps clear of lines (12 m), water (8 m), the map edge (6 m), reserved ground and streets
      // (a street's width). A slot across the river from the center ranks after every slot on the center's bank.
      const G = O.grid, horiz = G.axis === 'z', across = horiz ? bd : bw, along = horiz ? bw : bd, pitch = across + RULE.street, pitchA = along + RULE.street, half = along / 2;
      const anchor = (horiz ? O.center[0] : O.center[1]) - along / 2;
      const S2 = RULE.street, center0 = riverX(O.center[1]);
      const usable = r => {
        if (r[0] < SITE.x0 + RULE.edgeClear || r[2] > SITE.x1 - RULE.edgeClear || r[1] < SITE.z0 + RULE.edgeClear || r[3] > SITE.z1 - RULE.edgeClear) return false;
        if ([...O.reserve.map(v => v.rect), O.civic].some(q => hit(r, [q[0] - S2, q[1] - S2, q[2] + S2, q[3] + S2]))) return false;
        for (let x = r[0]; x <= r[2]; x += 2) for (let z = r[1]; z <= r[3]; z += 2) { if (distLine(x, z) < RULE.lineClear || distStreet(x, z) < 0.5) return false; for (const [dx, dz] of [[0, 0], [RULE.waterClear, 0], [-RULE.waterClear, 0], [0, RULE.waterClear], [0, -RULE.waterClear]]) if (wet(x + dx, z + dz)) return false; }
        return true;
      };
      const slots = [];
      for (let kb = 0; kb < 8; kb++) for (const b0 of [G.at + G.half + 1 + kb * pitch, G.at - G.half - 1 - across - kb * pitch]) for (let ka = -7; ka <= 7; ka++) {
        const a0 = anchor + ka * pitchA, mk = (s0, s1) => (horiz ? [s0, b0, s1, b0 + across] : [b0, s0, b0 + across, s1]);
        const halves = [mk(a0, a0 + half), mk(a0 + half, a0 + along)].map(r => (usable(r) ? r : null));
        const r = mk(a0, a0 + along), mx = (r[0] + r[2]) / 2, mz = (r[1] + r[3]) / 2, rx = riverX(mz), acr = rx !== null && center0 !== null && Math.sign(mx - rx) !== Math.sign(O.center[0] - center0);
        if (halves.some(Boolean)) slots.push({ r, halves, used: [false, false], across: acr, d: Math.hypot(mx - O.center[0], mz - O.center[1]) + (acr ? 1000 : 0) });
      }
      slots.sort((a, b) => a.d - b.d);
      // neighborhoods oldest first: 6 buildings or fewer take a half (sharing a block with a neighbor), more take whole
      // blocks, one per 12 buildings
      const placed = [];
      for (const h of hoods) {
        if (h.buildings <= 6) {
          const s = slots.find(s => s.halves.some((q, i) => q && !s.used[i]) && s.used.some(Boolean)) || slots.find(s => s.halves.some((q, i) => q && !s.used[i]));
          if (!s) continue; const i = s.halves.findIndex((q, i) => q && !s.used[i]); s.used[i] = true;
          placed.push({ hood: h.name, state: h.state, buildings: h.buildings, part: 0, r: s.halves[i], across: s.across, d: s.d });
        } else for (let n = 0; n < h.blocks; n++) {
          const s = slots.find(s => s.halves.every(Boolean) && !s.used.some(Boolean)); if (!s) break; s.used = [true, true];
          placed.push({ hood: h.name, state: h.state, buildings: h.buildings, part: h.blocks > 1 ? n + 1 : 0, r: s.r, across: s.across, d: s.d });
        }
      }
      const cand = slots.filter(s => !s.used.some(Boolean));
      const depotC = [(O.depot[0] + O.depot[2]) / 2, (O.depot[1] + O.depot[3]) / 2];
      const m = { title: O.title, lineWater, lineRoom, levels, neighborhoods: hoods.length, placedHoods: new Set(placed.map(p => p.hood)).size, halfBlocks: placed.filter(p => (p.r[2] - p.r[0]) * (p.r[3] - p.r[1]) < bw * bd - 1).length, wholeBlocks: placed.filter(p => (p.r[2] - p.r[0]) * (p.r[3] - p.r[1]) >= bw * bd - 1).length, spareBlocks: cand.length, farthestBlockM: Math.round(Math.max(...placed.map(p => p.d % 1000))), acrossRiver: placed.filter(p => p.across).length, centerToDepotM: Math.round(Math.hypot(depotC[0] - O.center[0], depotC[1] - O.center[1])), diamondToCenterM: O.diamond ? Math.round(Math.hypot(O.diamond[0] - O.center[0], O.diamond[1] - O.center[1])) : null, inMapCurves: O.lines.filter(l => l.curveR).map(l => ({ line: l.id, R: l.curveR })) };

      // ---- drawing
      const off = 70, xw = SITE.x0 - off, xe = SITE.x1 + off, zn = SITE.z0 - off, zs = SITE.z1 + off, px = 2.4, W = Math.round((xe - xw) * px), Hm = Math.round((zs - zn) * px), H = Hm + 150;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
      const T = (x, z) => [(x - xw) * px, (z - zn) * px];
      const img = c.createImageData(W, H); let hmin = 1e9, hmax = -1e9; for (let z = SITE.z0; z < SITE.z1; z += 4) for (let x = SITE.x0; x < SITE.x1; x += 4) { const h = g(x, z); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const x = xw + i / px, z = zn + j / px, q = (j * W + i) * 4; img.data[q + 3] = 255;
        if (j >= Hm) { img.data[q] = img.data[q + 1] = img.data[q + 2] = 255; continue; }
        if (!inMap(x, z)) { const hatch = ((i + j) % 14) < 2; img.data[q] = img.data[q + 1] = img.data[q + 2] = hatch ? 208 : 238; continue; }
        if (wet(x, z)) { img.data[q] = 120; img.data[q + 1] = 165; img.data[q + 2] = 210; continue; }
        const h = g(x, z), sh = (h - hmin) / (hmax - hmin || 1), dx = g(x + 1, z) - g(x - 1, z), lit = Math.max(0, Math.min(1, 0.75 - dx * 0.6));
        img.data[q] = 150 + 60 * sh * lit; img.data[q + 1] = 165 + 50 * sh * lit; img.data[q + 2] = 120 + 40 * sh * lit;
      }
      c.putImageData(img, 0, 0);
      const poly = (pts, style, w, dash = []) => { c.setLineDash(dash); c.strokeStyle = style; c.lineWidth = w; c.beginPath(); pts.forEach((p, i) => { const [a, b] = T(p[0], p[1]); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); c.setLineDash([]); };
      const rect = (r, fill, stroke, dash = []) => { const [a, b] = T(r[0], r[1]), [e, f] = T(r[2], r[3]); if (fill) { c.fillStyle = fill; c.fillRect(a, b, e - a, f - b); } if (stroke) { c.setLineDash(dash); c.strokeStyle = stroke; c.lineWidth = 1.5; c.strokeRect(a, b, e - a, f - b); c.setLineDash([]); } };
      const label = (x, z, text, dx = 6, dy = -6, size = 12) => { const [a, b] = T(x, z); c.font = `${size}px sans-serif`; const w = c.measureText(text).width; c.fillStyle = 'rgba(255,255,255,0.88)'; c.fillRect(a + dx - 2, b + dy - size + 1, w + 4, size + 4); c.fillStyle = '#111'; c.fillText(text, a + dx, b + dy); };
      // today's river and creek centerlines (as generated for the frontier sample's own plan)
      for (const r of today) poly(r.pts, 'rgba(31,95,168,0.9)', 1.2, [4, 3]);
      // streets, civic square, reserved ground, blocks
      for (const s of O.streets) poly(s.pts, '#a08a64', s.half * 2 * px);
      for (const s of O.streets) poly(s.pts, '#7a6a50', 1);
      rect(O.civic, 'rgba(255,255,255,0.55)', '#555'); label(O.civic[0], O.civic[3], 'civic square', 2, -4, 11);
      for (const v of O.reserve) if (v.id === 'yard') { rect(v.rect, 'rgba(120,100,80,0.35)', '#6b5b45', [5, 4]); label(v.rect[0], v.rect[1], 'freight yard and industry', 2, 14, 11); }
      const tint = s => s === 'proposed' ? 'rgba(255,255,255,0.35)' : s === 'closed' ? 'rgba(150,150,150,0.55)' : s === 'stale' ? 'rgba(190,190,170,0.55)' : 'rgba(196,120,60,0.55)';
      for (const p of placed) { rect(p.r, tint(p.state), '#5a3a20', p.state === 'proposed' ? [4, 3] : []); const [a, b] = T(p.r[0], p.r[1]); c.font = '11px sans-serif'; c.fillStyle = '#111'; c.fillText(`${p.hood}${p.part ? ` ${p.part}/2` : ''}`, a + 3, b + 12); c.fillText(`${p.buildings} bldg`, a + 3, b + 25); }
      // rail: lines (dashed off the map), station corridor 153 m on each line through the depot, platforms, depot, diamond
      const split = (pts, style, w) => { let run = [], mode = null; const flush = () => { if (run.length > 1) poly(run, style, w, mode ? [] : [9, 6]); }; for (const p of dense(pts)) { const mm = inMap(...p); if (mm !== mode && run.length) { run.push(p); flush(); run = [p]; } else run.push(p); mode = mm; } flush(); };
      for (const l of O.lines) split(l.pts, '#c0392b', 3.5);
      for (const pl of O.platforms) {
        rect(pl.rect, '#f5e6c8', '#333');
        const cx = (pl.rect[0] + pl.rect[2]) / 2, cz = (pl.rect[1] + pl.rect[3]) / 2, half = RULE.corridor / 2;
        const ew = pl.line === 'east-west', r = ew ? [cx - half, -64 - 7, cx + half, -64 + 7] : [O.lines[1].pts[0][0] - 7, cz - half, O.lines[1].pts[0][0] + 7, cz + half];
        rect(r, null, '#7d3c98', [6, 4]);
      }
      rect(O.depot, '#4a3828', '#000'); label(O.depot[0], O.depot[3], 'depot', 0, 14, 11);
      if (O.diamond) { const [a, b] = T(...O.diamond); c.strokeStyle = '#000'; c.lineWidth = 2; c.strokeRect(a - 8, b - 8, 16, 16); label(O.diamond[0], O.diamond[1], 'diamond (90 degrees)', 12, -10, 11); }
      // trains: 39 m, past each map edge on each line (the last car clear of the map), and at each platform
      const trainAt = (x0, z0, x1, z1) => poly([[x0, z0], [x1, z1]], '#111', 2.4 * px);
      for (const l of O.lines) {
        const a = l.pts.at(-1), b = l.pts.at(-2) || l.pts[0];
        if (l.id === 'east-west') { trainAt(SITE.x0 - 6 - RULE.train, -64, SITE.x0 - 6, -64); trainAt(SITE.x1 + 6, -64, SITE.x1 + 6 + RULE.train, -64); }
        else { const x = l.endX ?? l.pts[0][0]; trainAt(x, SITE.z0 - 6 - RULE.train, x, SITE.z0 - 6); if (!l.endX) trainAt(x, SITE.z1 + 6, x, SITE.z1 + 6 + RULE.train); }
      }
      for (const pl of O.platforms) { const ew = pl.line === 'east-west'; if (ew) { const x1 = pl.rect[2] - 3; trainAt(x1 - RULE.train, -64, x1, -64); } else { const x = O.lines[1].pts[0][0], z0 = pl.rect[1] + 3; trainAt(x, z0, x, z0 + RULE.train); } }
      // water each line crosses today, boxed
      for (const lw of lineWater) for (const w of lw.crossings) { const [a, b] = T(...w.at); c.strokeStyle = w.water === 'river:main' ? '#000' : '#7d3c98'; c.lineWidth = 2; c.strokeRect(a - 10, b - 10, 20, 20); label(w.at[0], w.at[1], `${w.water === 'river:main' ? 'river' : 'creek'} ${w.wetM} m wet today`, 14, 4, 11); }
      // off-map notes
      label(SITE.x0 - off + 4, -64, 'straight on, off map; curves R 90 beyond', 0, -12, 11);
      label(SITE.x1 + 2, -64, 'straight on, off map', 0, -12, 11);
      for (const l of O.lines.filter(l => l.id === 'north-south')) { const x = l.endX ?? l.pts[0][0]; label(x, SITE.z0 - off + 10, 'north, off map', 6, 4, 11); if (!l.endX) label(x, SITE.z1 + off - 12, 'south, off map', 6, 4, 11); }
      if (O.junction) label(O.junction.x, -64, `junction: turnout on the straight, R ${O.junction.R} curve to the north`, 6, 26, 11);
      const [cx, cz] = T(...O.center); c.fillStyle = '#000'; c.beginPath(); c.arc(cx, cz, 4, 0, 7); c.fill(); label(O.center[0], O.center[1], 'center', 6, 16, 11);
      c.strokeStyle = '#000'; c.lineWidth = 1.2; { const [a, b] = T(SITE.x0, SITE.z0), [e, f] = T(SITE.x1, SITE.z1); c.strokeRect(a, b, e - a, f - b); }
      const ly = Hm + 20; c.font = '13px sans-serif'; c.fillStyle = '#111';
      [O.title,
        'Red: rail (dashed on hatching: off the map). Purple dashes: the 153 m station corridor on each line. Cream: platforms. Dark: depot and 39 m trains.',
        'Orange: neighborhoods (a half block of 23 x 36 m, 6 lots, for up to 6 buildings; whole 46 x 36 m blocks beyond), oldest nearest the center; gray closed, pale stale, dashed proposed. Brown: streets.',
        "Blue: water on the frontier sample's generated ground today; dashed blue: today's river and creek centerlines. Boxes: water a line crosses today.",
        `Region ${hoods.length ? 'sized from' : ''} the sample's efforts. North is up. 1 px = ${(1 / px).toFixed(2)} m, all to scale.`,
      ].forEach((t, i) => c.fillText(t, 10, ly + i * 18));
      return { png: cv.toDataURL('image/png'), m };
    }, { key, O, RULE, SITE, hoods });
    writeFileSync(`${outDir}/town-structure-${key}.png`, Buffer.from(png.split(',')[1], 'base64'));
    results.options[key] = m;
    console.log(key, JSON.stringify(m));
  }
  writeFileSync(`${outDir}/town-plan-results.json`, JSON.stringify(results, null, 1) + '\n');
} finally { clearTimeout(kill); await browser.close(); }
