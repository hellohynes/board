// Trunk route planner for themes/town/trunk-line-proposal.md (proposal only; builds nothing). Lays the route in each
// region's generated terrain in a hidden headless browser and writes trunk-line-<region>.png. Usage: node trunk-plan.mjs <port> <out dir> [theta deg] [radius m]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const [,, port, outDir, TH = '55', RR = '55'] = process.argv;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { browser.close(); process.exit(2); }, 300000);
const results = {};
try {
  for (const region of ['ada', 'dialpad', 'tools']) {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(`http://127.0.0.1:${port}/town/#r=${region}`);
    await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
    const res = await page.evaluate(async ({ TH, RR }) => {
      const Rg = await import(new URL('engine/region.js', location.href).href), G = await import(new URL('engine/terrain-gen.js', location.href).href);
      const { TILE_M: TM, PLAT, SITE_V, SITE_U } = Rg, L = window.townReview.S.layout, g = window.townReview.S.terrain.ground.ground;
      const net = G.regionNetwork(L), rivers = net.lines.filter(l => l.kind === 'river');
      const X0 = L.bounds.u[0] * TM, X1 = L.bounds.u[1] * TM, Z0 = L.bounds.v[0] * TM, Z1 = L.bounds.v[1] * TM;
      const zA = PLAT.track * TM, zB = (SITE_V + PLAT.track) * TM, th = TH * Math.PI / 180, R = RR;
      const dz = zB - zA, arcLat = 2 * R * (1 - Math.cos(th)), S = (dz - arcLat) / Math.sin(th), horiz = 2 * R * Math.sin(th) + S * Math.cos(th);
      // The crossing sits in the east ring column (empty in every region): the second curve ends 6 m short of the east edge.
      const xEnd = X1 - 6, xa = xEnd - horiz;
      const pts = [];
      for (let x = X0 - 2; x < xa; x += 1) pts.push([x, zA]);
      const arc = (cx, cz, a0, a1) => { const n = Math.ceil(Math.abs(a1 - a0) * R); for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n; pts.push([cx + R * Math.cos(a), cz + R * Math.sin(a)]); } };
      arc(xa, zA + R, -Math.PI / 2, -Math.PI / 2 + th);
      const p1 = pts.at(-1), dir = [Math.cos(th), Math.sin(th)];
      for (let s = 1; s < S; s += 1) pts.push([p1[0] + dir[0] * s, p1[1] + dir[1] * s]);
      const p2 = [p1[0] + dir[0] * S, p1[1] + dir[1] * S];
      arc(p2[0] + R * Math.sin(th), p2[1] - R * Math.cos(th), Math.PI / 2 + th, Math.PI / 2);
      for (let x = pts.at(-1)[0] + 1; x <= X1 + 2; x += 1) pts.push([x, zB]);
      // length inside the region, natural ground, formation at 1.5%
      const ins = pts.filter(p => p[0] >= X0 && p[0] <= X1);
      const sArr = [0]; for (let i = 1; i < ins.length; i++) sArr.push(sArr[i - 1] + Math.hypot(ins[i][0] - ins[i - 1][0], ins[i][1] - ins[i - 1][1]));
      const raw = ins.map(p => g(p[0], p[1])), wet = ins.map(p => g(p[0], p[1], 1) > -3);
      let natMax = 0; for (let i = 20; i < ins.length; i++) natMax = Math.max(natMax, Math.abs(raw[i] - raw[i - 20]) / (sArr[i] - sArr[i - 20]));
      // formation: ground with water bridged, smoothed over 40 m, grade held to G by forward and backward passes
      const G15 = 0.015, f = raw.map((h, i) => wet[i] ? null : h);
      for (let i = 0; i < f.length; i++) if (f[i] === null) { let a = i; while (a > 0 && f[a - 1] === null) a--; let b = i; while (b < f.length - 1 && f[b + 1] === null) b++; const ha = f[a - 1] ?? f[b + 1], hb = f[b + 1] ?? ha; for (let q = a; q <= b; q++) f[q] = Math.max(ha, hb); i = b; }
      const sm = f.map((_, i) => { let t = 0, c = 0; for (let q = Math.max(0, i - 40); q <= Math.min(f.length - 1, i + 40); q++) { t += f[q]; c++; } return t / c; });
      for (let pass = 0; pass < 3; pass++) { for (let i = 1; i < sm.length; i++) sm[i] = Math.min(Math.max(sm[i], sm[i - 1] - G15 * (sArr[i] - sArr[i - 1])), sm[i - 1] + G15 * (sArr[i] - sArr[i - 1])); for (let i = sm.length - 2; i >= 0; i--) sm[i] = Math.min(Math.max(sm[i], sm[i + 1] - G15 * (sArr[i + 1] - sArr[i])), sm[i + 1] + G15 * (sArr[i + 1] - sArr[i])); }
      let formMax = 0, cut = 0, fill = 0, cutAt = null; for (let i = 1; i < sm.length; i++) formMax = Math.max(formMax, Math.abs(sm[i] - sm[i - 1]) / (sArr[i] - sArr[i - 1]));
      ins.forEach((p, i) => { if (wet[i]) return; const d = raw[i] - sm[i]; if (d > cut) { cut = d; cutAt = p; } fill = Math.max(fill, -d); });
      // river crossings and their angle to the river
      const cross = [];
      const gridRivers = L.network.rivers.map(r => ({ id: r.id, pts: r.line.map(([u, v]) => [u * TM, v * TM]) }));
      for (const r of gridRivers) for (let i = 1; i < ins.length; i++) for (let j = 1; j < r.pts.length; j++) {
        const [p, p2] = [ins[i - 1], ins[i]], [q, q2] = [r.pts[j - 1], r.pts[j]], rx = p2[0] - p[0], rz = p2[1] - p[1], sx = q2[0] - q[0], sz = q2[1] - q[1], den = rx * sz - rz * sx;
        if (Math.abs(den) < 1e-9) continue; const t = ((q[0] - p[0]) * sz - (q[1] - p[1]) * sx) / den, w = ((q[0] - p[0]) * rz - (q[1] - p[1]) * rx) / den;
        if (t >= 0 && t < 1 && w >= 0 && w < 1) { const a = j > 2 ? r.pts[j - 3] : q, b = r.pts[Math.min(r.pts.length - 1, j + 2)], ang = Math.abs(Math.atan2(rx * (b[1] - a[1]) - rz * (b[0] - a[0]), rx * (b[0] - a[0]) + rz * (b[1] - a[1]))) * 180 / Math.PI; cross.push({ river: r.id, at: [+(p[0] + t * rx).toFixed(1), +(p[1] + t * rz).toFixed(1)], offSquareDeg: +Math.abs(90 - Math.min(ang, 180 - ang)).toFixed(1) }); }
      }
      // clearance: lots and cabin cores (the trunk runs on row 0's track line, inside the plats' siding band)
      const lots = G.regionLots(L).map(l => ({ id: l.town + ':' + l.id, r: l.rect }));
      for (const t of L.all) if (t.kind !== 'town' && t.kind !== 'seat') lots.push({ id: t.id + ':cabin', r: G.CABIN_CORE.map((v, k) => (v + t.origin[k % 2]) * TM) });
      let clear = 1e9, clearId = null; for (const p of ins) for (const o of lots) { const [a, b, c, d] = o.r, dd = Math.hypot(p[0] - Math.max(a, Math.min(c, p[0])), p[1] - Math.max(b, Math.min(d, p[1]))); if (dd < clear) { clear = dd; clearId = o.id; } }
      // towns on the line: row 0 towns it runs in front of; railroad towns elsewhere need a spur
      const onLine = L.all.filter(t => t.j === 0 && (t.origin[0] + PLAT.u1) * TM < xa + 10).map(t => `${t.id} (${t.kind === 'seat' ? 'seat, ' + t.stage : t.kind === 'town' ? t.stage : t.kind})`);
      const spurs = L.all.filter(t => t.j !== 0 && (t.kind === 'town') && t.stage !== 'camp').map(t => { const zt = (t.origin[1] + PLAT.track) * TM, st = net.stations.find(s => s.town === t.id); return { town: t.id, row: t.j, trackZ: +zt.toFixed(1), station: st && st.platform.map(v => +v.toFixed(1)) }; });
      const wp = [[X0, zA], [xa, zA], p1, p2, [xEnd, zB], [X1, zB]].map(p => p.map(v => +v.toFixed(1)));
      // The crossing: the middle of the straight. The river's grid line swings south there to meet it square.
      const mid = [p1[0] + dir[0] * S / 2, p1[1] + dir[1] * S / 2], gr = gridRivers.find(r => r.id === 'river'), gz = (x => { for (let j = 1; j < gr.pts.length; j++) if (gr.pts[j][0] >= x) { const a = gr.pts[j - 1], b = gr.pts[j], t = (x - a[0]) / (b[0] - a[0]); return a[1] + t * (b[1] - a[1]); } })(mid[0]);
      const dip = mid[1] - gz, bent = gr.pts.map(([x, z]) => [x, z + dip * Math.exp(-(((x - mid[0]) / 26) ** 2))]);
      const straightBeforeM = S / 2, onStraight = { at: mid.map(v => +v.toFixed(1)), riverGridZ: +gz.toFixed(1), riverSwingM: +dip.toFixed(1), straightEachSideM: +straightBeforeM.toFixed(1) };
      // top-down drawing
      const px = 1.7, W = Math.round((X1 - X0) * px) + 40, H = Math.round((Z1 - Z0) * px) + 40, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
      const P = (x, z) => [20 + (x - X0) * px, 20 + (z - Z0) * px];
      const img = c.createImageData(W, H);
      let hmin = 1e9, hmax = -1e9; for (let z = Z0; z < Z1; z += 4) for (let x = X0; x < X1; x += 4) { const h = g(x, z); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const x = X0 + (i - 20) / px, z = Z0 + (j - 20) / px, k = (j * W + i) * 4; if (x < X0 || x > X1 || z < Z0 || z > Z1 || j > H - 60) { img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = 255; continue; }
        const h = g(x, z), wtr = g(x, z, 1) > 0, sh = (h - hmin) / (hmax - hmin), dx = g(x + 1, z) - g(x - 1, z), lit = Math.max(0, Math.min(1, 0.75 - dx * 0.6));
        if (wtr) { img.data[k] = 70; img.data[k + 1] = 120; img.data[k + 2] = 170; } else { img.data[k] = 150 + 60 * sh * lit; img.data[k + 1] = 165 + 50 * sh * lit; img.data[k + 2] = 120 + 40 * sh * lit; } img.data[k + 3] = 255; }
      c.putImageData(img, 0, 0);
      c.strokeStyle = '#8a7a60'; c.lineWidth = 2; for (const l of net.lines.filter(l => l.kind === 'road' || l.kind === 'trail' || l.kind === 'street')) { c.beginPath(); l.pts.forEach((p, i) => { const [a, b] = P(...p); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); }
      c.fillStyle = 'rgba(90,70,60,0.55)'; for (const o of lots) { const [a, b] = P(o.r[0], o.r[1]), [cc, d] = P(o.r[2], o.r[3]); c.fillRect(a, b, cc - a, d - b); }
      c.setLineDash([6, 5]); c.strokeStyle = '#555'; c.lineWidth = 2; for (const l of net.lines.filter(l => l.kind === 'rail')) { c.beginPath(); l.pts.forEach((p, i) => { const [a, b] = P(...p); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); } c.setLineDash([]);
      c.strokeStyle = '#c0392b'; c.lineWidth = 5; c.beginPath(); pts.forEach((p, i) => { const [a, b] = P(...p); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke();
      for (const sp of spurs) { const st = sp.station || [((L.all.find(t => t.id === sp.town).origin[0] + 13) * TM), 0]; c.strokeStyle = '#e67e22'; c.lineWidth = 4; c.beginPath(); c.moveTo(...P(xEnd - 4, zB)); c.lineTo(...P(st[0], sp.trackZ)); c.stroke(); }
      c.setLineDash([8, 5]); c.strokeStyle = '#1f5fa8'; c.lineWidth = 3; c.beginPath(); bent.forEach((p, i) => { const [a, b] = P(...p); i ? c.lineTo(a, b) : c.moveTo(a, b); }); c.stroke(); c.setLineDash([]);
      { const [a, b] = P(...mid); c.strokeStyle = '#000'; c.lineWidth = 2; c.strokeRect(a - 10, b - 10, 20, 20); }
      c.font = '13px sans-serif'; c.fillStyle = '#111'; for (const t of L.all) { const [a, b] = P((t.origin[0] + 6) * TM, (t.origin[1] + 6) * TM); c.fillText(t.kind === 'seat' ? 'SEAT' : t.id.replace(/^(ada|dp|tl)-/, ''), a, b); }
      c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(20, H - 62, W - 40, 42); c.fillStyle = '#111'; c.font = '12px sans-serif';
      c.fillText(`Red: trunk. Orange: spur. Gray dashes: today's rail. Box: river crossing.`, 26, H - 46);
      c.fillText(`Blue dashes: river line swung to the crossing. Top: far side. 1 px = ${(1 / px).toFixed(2)} m.`, 26, H - 28);
      return { waypoints: wp, crossing: onStraight, R, thetaDeg: TH, straightOverRiverM: +S.toFixed(1), lengthM: +sArr.at(-1).toFixed(0), naturalMaxGradePct: +(natMax * 100).toFixed(1), formationMaxGradePct: +(formMax * 100).toFixed(2), maxCutM: +cut.toFixed(1), cutAt: cutAt && cutAt.map(v => +v.toFixed(0)), maxFillM: +fill.toFixed(1), crossings: cross, minClearToLotsM: +clear.toFixed(1), nearest: clearId, onLine, spurs, png: cv.toDataURL('image/png'), bounds: [X0, Z0, X1, Z1] };
    }, { TH: +TH, RR: +RR });
    writeFileSync(`${outDir}/trunk-line-${region}.png`, Buffer.from(res.png.split(',')[1], 'base64')); delete res.png;
    results[region] = res; await page.close();
  }
} finally { clearTimeout(kill); await browser.close(); }
console.log(JSON.stringify(results, null, 1));
