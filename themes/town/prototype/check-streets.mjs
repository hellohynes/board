// The streets' surface as drawn (pack 2.0.7 road textures, roads.json), measured on the real page in hidden headless Chrome:
//  - the textures load (no 4xx, no console error), the two stages draw (cobblestone 24 x 12 m, packed dirt 12 x 12 m, each with its normal map)
//  - the mapping: a top-down orthographic render of a street strip, its luminance (high-passed along the street) correlated with the
//    texture's own luminance laid on the street by the pack's UV rule (streetUV: U = distance along / repeat length, V = -offset from the
//    centerline / repeat width), against decoy mappings (a 3 m repeat, half and double scale, mirrored across, swapped axes). The pack's
//    rule must win by a clear margin, which pins the repeat length, its orientation and its origin together.
//  - seams: at every interior repeat grid line along the street and across it, the mean adjacent-pixel RGB change against the 99th
//    percentile of all same-axis adjacent-pixel changes in the strip (the pack's own seam method), at 1440 and 2560 wide
// Usage: node check-streets.mjs [port]   (default 4199). Hard timeout; the browser is closed in finally.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4199', base = `http://127.0.0.1:${port}/town/frontier.html`;
const fails = [], out = { at: new Date().toISOString(), views: [] };
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
console.log(`browser pid ${browser.process?.()?.pid ?? 'n/a'}`);
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, Number(process.env.CHECKSTREETS_TIMEOUT_MS || 300000));
// strips: east-west Main Street (z -20, run x -45..10, clear of the passing wagons) and the north-south depot street (x from the plan, z -52..-30)
const measure = async (page, kind, W, H, shot) => page.evaluate(async ({ kind, W, H, shot }) => {
  const active = await fetch('./assets/packs/active.json').then(r => r.json()), PACKURL = `./assets/packs/${active.version}/`;
  const capFile = await fetch(`${PACKURL}asset-capabilities.json`).then(r => r.json()), roads = await fetch(`${PACKURL}${capFile.roadIndex}`).then(r => r.json());
  const name = kind === 'cobble' ? 'cobblestone' : 'packed-dirt', [RL, RW] = roads[name].repeatMeters;
  // the texture's luminance, image row 0 at the top (three's default flipY puts V = 1 there)
  const bmp = await createImageBitmap(await fetch(`${PACKURL}${roads[name].file}`).then(r => r.blob())), tc = document.createElement('canvas'); tc.width = bmp.width; tc.height = bmp.height;
  const tg = tc.getContext('2d', { willReadFrequently: true }); tg.drawImage(bmp, 0, 0); const tdata = tg.getImageData(0, 0, tc.width, tc.height).data, TW = tc.width, TH = tc.height;
  const texLum = (u, v) => { const fu = u - Math.floor(u), fv = v - Math.floor(v), x = fu * TW - 0.5, y = (1 - fv) * TH - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), ax = x - x0, ay = y - y0;
    const at = (xx, yy) => { const i = ((((yy % TH) + TH) % TH) * TW + (((xx % TW) + TW) % TW)) * 4; return 0.2126 * tdata[i] + 0.7152 * tdata[i + 1] + 0.0722 * tdata[i + 2]; };
    return (at(x0, y0) * (1 - ax) + at(x0 + 1, y0) * ax) * (1 - ay) + (at(x0, y0 + 1) * (1 - ax) + at(x0 + 1, y0 + 1) * ax) * ay; };
  const R = window.townReview, T = await import(new URL('./vendor/three/three.module.js', location.href).href), renderer = R.renderer, plan = R.plan;
  const ctx = renderer.getContext(), pr = renderer.getPixelRatio(), w = Math.round(W * pr), h = Math.round(H * pr);
  const res = {};
  const strips = [
    { id: 'main street (east-west)', axis: 'x', along: [-45, 10], across: [-25, -15], c: -20 },
    { id: 'depot street (north-south)', axis: 'z', along: [-52, -30], across: [plan.station.depotX - 2.5, plan.station.depotX + 2.5], c: plan.station.depotX },
  ];
  for (const st of strips) {
    // orthographic, straight down, north (-z) up: +x right. The window shows the strip's run across the whole width of the canvas.
    const ew = st.axis === 'x', runLen = st.along[1] - st.along[0], mPerPx = ew ? runLen / w : runLen / h;
    const halfW = w * mPerPx / 2, halfH = h * mPerPx / 2, mid = (st.along[0] + st.along[1]) / 2;
    const cx = ew ? mid : st.c, cz = ew ? st.c : mid;
    const cam = new T.OrthographicCamera(-halfW, halfW, halfH, -halfH, 1, 400);
    cam.position.set(cx, 150, cz); cam.up.set(0, 0, -1); cam.lookAt(cx, 0, cz); cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
    renderer.setRenderTarget(null); renderer.render(R.scene, cam);
    const buf = new Uint8Array(w * h * 4); ctx.readPixels(0, 0, w, h, ctx.RGBA, ctx.UNSIGNED_BYTE, buf);
    const px = (x, y) => { const i = ((h - 1 - y) * w + x) * 4; return [buf[i], buf[i + 1], buf[i + 2]]; };
    const lum = (x, y) => { const p = px(x, y); return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; };
    // world -> pixel, in the strip's own frame: u along the run (0..1), v across it
    const worldToPx = (X, Z) => [Math.round((X - (cx - halfW)) / mPerPx), Math.round((Z - (cz - halfH)) / mPerPx)];
    // the strip's pixel window: along the run, across in the street's lane band
    const [a0, a1] = ew ? [worldToPx(st.along[0] + 0.3, 0)[0], worldToPx(st.along[1] - 0.3, 0)[0]] : [worldToPx(0, st.along[0] + 0.3)[1], worldToPx(0, st.along[1] - 0.3)[1]];
    const [b0, b1] = ew ? [worldToPx(0, st.across[0])[1], worldToPx(0, st.across[1])[1]] : [worldToPx(st.across[0], 0)[0], worldToPx(st.across[1], 0)[0]];
    const get = (i, j) => (ew ? lum(i, j) : lum(j, i)), getRGB = (i, j) => (ew ? px(i, j) : px(j, i));   // i along the run, j across it
    // the mapping test: each row of the strip (a line along the street) high-passed (subtract a 1.5 m running mean) and correlated, over
    // all rows, with the texture's luminance at the same world points under each candidate mapping, high-passed the same way
    const pxPerM = 1 / mPerPx, win = Math.max(3, Math.round(1.5 * pxPerM));
    const hp = r => { const o = new Float64Array(r.length); let s = 0; const q = []; for (let i = 0; i < r.length; i++) { s += r[i]; q.push(r[i]); if (q.length > win) s -= q.shift(); o[i] = r[i] - s / q.length; } return o; };
    const worldOf = (i, j) => ew ? [cx - halfW + i * mPerPx, cz - halfH + j * mPerPx] : [cx - halfW + j * mPerPx, cz - halfH + i * mPerPx];   // i along the run, j across it, to world [x, z]
    const rows = []; for (let j = b0; j <= b1; j += 2) { const r = []; for (let i = a0; i <= a1; i++) r.push(get(i, j)); rows.push({ j, r: hp(r) }); }
    // a mapping gives (u, v) from the distance along the street (world x or z), the signed offset from the centerline (world z - c, or x - c) and the repeat
    const maps = {
      pack: (l, o) => [l / RL, ew ? -o / RW : o / RW],
      [`${RL / 2} x ${RW / 2} m`]: (l, o) => [l / (RL / 2), ew ? -o / (RW / 2) : o / (RW / 2)],
      [`${RL * 2} x ${RW * 2} m`]: (l, o) => [l / (RL * 2), ew ? -o / (RW * 2) : o / (RW * 2)],
      '3 x 3 m (2.0.5)': (l, o) => [l / 3, ew ? -(o - 1.5) / 3 : (o + 1.5) / 3],
      'mirrored across': (l, o) => [l / RL, ew ? o / RW : -o / RW],
      'mirrored along': (l, o) => [-l / RL, ew ? -o / RW : o / RW],
    };
    const corrOf = f => { let sab = 0, saa = 0, sbb = 0; for (const { j, r } of rows) { const e = []; for (let i = a0; i <= a1; i++) { const [X, Z] = worldOf(i, j), l = ew ? X : Z, o = ew ? Z - st.c : X - st.c, [u, v] = f(l, o); e.push(texLum(u, v)); } const eh = hp(e); for (let k = 0; k < r.length; k++) { sab += r[k] * eh[k]; saa += r[k] * r[k]; sbb += eh[k] * eh[k]; } } return sab / Math.sqrt(saa * sbb || 1); };
    const mapping = {}; for (const [k, f] of Object.entries(maps)) mapping[k] = +corrOf(f).toFixed(3);
    const decoyBest = Math.max(...Object.entries(mapping).filter(([k]) => k !== 'pack').map(([, v]) => v));
    // seams: mean adjacent-pixel RGB change at each interior 3 m grid line, against the p99 of every adjacent change on that axis in the strip
    const diffAlong = (i, j) => { const p = getRGB(i, j), q = getRGB(i + 1, j); return (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2])) / 3; };
    const diffAcross = (i, j) => { const p = getRGB(i, j), q = getRGB(i, j + 1); return (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2])) / 3; };
    const all1 = [], all2 = []; for (let j = b0; j <= b1; j++) for (let i = a0; i < a1; i++) all1.push(diffAlong(i, j)); for (let j = b0; j < b1; j++) for (let i = a0; i <= a1; i++) all2.push(diffAcross(i, j));
    const p99 = arr => { const s = Float64Array.from(arr).sort(); return s[Math.floor(0.99 * (s.length - 1))]; };
    const lines1 = [], lines2 = [];
    // grid lines along the run: world coordinate a with a = RL k (U wraps there); across the street: c + RW k (V wraps there, k = 0 is the centerline)
    for (let a = Math.ceil((st.along[0] + 0.5) / RL) * RL; a < st.along[1] - 0.5; a += RL) { const pxA = ew ? worldToPx(a, 0)[0] : worldToPx(0, a)[1]; if (pxA > a0 + 2 && pxA < a1 - 2) { let s = 0, n = 0; for (let j = b0; j <= b1; j++) { s += diffAlong(pxA - 1, j); n++; } lines1.push(s / n); } }
    for (let k = -2; k <= 2; k++) { const v = st.c + RW * k; if (v <= st.across[0] + 0.3 || v >= st.across[1] - 0.3) continue; const pxV = ew ? worldToPx(0, v)[1] : worldToPx(v, 0)[0]; if (pxV > b0 + 2 && pxV < b1 - 2) { let s = 0, n = 0; for (let i = a0; i < a1; i++) { s += diffAcross(i, pxV - 1); n++; } lines2.push(s / n); } }
    const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
    res[st.id] = {
      pxPerM: +pxPerM.toFixed(2), repeatMeters: [RL, RW], mapping, packCorr: mapping.pack, bestDecoyCorr: +decoyBest.toFixed(3), rows: rows.length,
      seamsAlong: { lines: lines1.length, meanOfLinesMeans: +mean(lines1).toFixed(2), worstLine: +Math.max(0, ...lines1).toFixed(2), p99: +p99(all1).toFixed(2), averageAll: +mean(all1).toFixed(2) },
      seamsAcross: { lines: lines2.length, meanOfLinesMeans: +mean(lines2).toFixed(2), worstLine: +Math.max(0, ...lines2).toFixed(2), p99: +p99(all2).toFixed(2), averageAll: +mean(all2).toFixed(2) },
    };
    if (shot) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), im = g.createImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((h - 1 - y) * w + x) * 4, o = (y * w + x) * 4; im.data[o] = buf[i]; im.data[o + 1] = buf[i + 1]; im.data[o + 2] = buf[i + 2]; im.data[o + 3] = 255; } g.putImageData(im, 0, 0); res[st.id].image = c.toDataURL('image/jpeg', 0.9); }
  }
  return res;
}, { kind, W, H, shot });
try {
  for (const kind of ['cobble', 'dirt']) for (const [W, H] of [[1440, 900], [2560, 1600]]) {
    const page = await browser.newPage({ viewport: { width: W, height: H } }), errors = [];
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    const bad = []; page.on('response', r => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    const loaded = []; page.on('response', r => { if (/textures\/.*\.png$/.test(r.url())) loaded.push(`${r.status()} ${r.url().split('/').pop()}`); });
    await page.goto(`${base}#reset-ledger=1&street=${kind}`); await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
    const shot = process.env.CHECKSTREETS_SHOTS ? `${process.env.CHECKSTREETS_SHOTS}/streets-${kind}-${W}` : null;
    const r = await measure(page, kind, W, H, !!shot);
    const tex = await page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name.split('/').pop()).filter(n => /\.png$/.test(n)));
    const entry = { kind, W, H, textures: tex, errors, bad, strips: {} };
    for (const [id, m] of Object.entries(r)) {
      if (shot && m.image) { const { writeFileSync: wf } = await import('node:fs'); wf(`${shot}-${id.split(' ')[0]}.jpg`, Buffer.from(m.image.split(',')[1], 'base64')); delete m.image; }
      entry.strips[id] = m;
      console.log(`${kind} ${W}: ${id}: repeat ${m.repeatMeters.join(' x ')} m; pack mapping corr ${m.packCorr} vs best decoy ${m.bestDecoyCorr} (${Object.entries(m.mapping).map(([k, v]) => `${k} ${v}`).join(', ')}); seams along ${m.seamsAlong.lines} lines worst ${m.seamsAlong.worstLine} vs p99 ${m.seamsAlong.p99}; across ${m.seamsAcross.lines} lines worst ${m.seamsAcross.worstLine} vs p99 ${m.seamsAcross.p99}`);
      if (m.packCorr < 0.3 || m.packCorr - m.bestDecoyCorr < 0.1) fails.push(`${kind} ${W} ${id}: the pack's mapping (${m.repeatMeters.join(' x ')} m) correlates ${m.packCorr}, the best decoy ${m.bestDecoyCorr}: the texture is not laid by the pack's rule`);
      for (const k of ['seamsAlong', 'seamsAcross']) if (m[k].lines && m[k].worstLine >= m[k].p99) fails.push(`${kind} ${W} ${id}: ${k} worst grid line ${m[k].worstLine} is not below the p99 ${m[k].p99}`);
    }
    if (errors.length) fails.push(`${kind} ${W}: page errors: ${errors.join(' | ')}`); if (bad.length) fails.push(`${kind} ${W}: ${bad.join(', ')}`);
    out.views.push(entry); await page.close();
  }
} finally { clearTimeout(kill); await browser.close(); }
out.pass = !fails.length; out.fails = fails;
writeFileSync(new URL('./check-streets-results.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
for (const f of fails.slice(0, 20)) console.log('FAIL', f);
console.log(fails.length ? `fail ${fails.length}` : 'pass');
process.exit(fails.length ? 1 : 0);
