// Side-by-side proof: the asset agent's own scene (its packed scene.html, with its baked valley and assets,
// loaded from the read-only source folder exactly as it loads itself) against the /town region page, at the
// same fixed views, viewport, pixel ratio and lighting. Writes baseline, region and difference PNGs plus
// stats.json to ../compare/. One hidden headless browser, hard timeout, closed in finally.
// Usage: node compare-baseline.mjs [port] [region]
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4192', region = process.argv[3] || 'ada';
const OUT = new URL('../compare/', import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
const SRC = '/Users/hynes/Documents/Codex/2026-12-12/figma-plugin-figma-openai-curated-remote/outputs/frontier-3d/scene.html';
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const VIEW = { width: 1456, height: 819 }; // the asset agent's own capture size, pixel ratio 1
const T_FIXED = 12.0; // water and smoke clocks are pinned to the same second on both pages

// Views. Baseline focus points are in its 88 m valley; region focus points are found in the region
// (the largest town's street; the river point nearest that town; a wide view between them).
const VIEWS = [
  { id: 'wide', zoom: 0.91, base: [-4.5, 0.82, 5.55] },
  { id: 'town', zoom: 1.12, base: [-8.5, 0.82, 1.5] },
  { id: 'water', zoom: 1.12, base: [-3.0, 0.0, 17.5] },
];

const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
console.log('browser pid', browser.process?.()?.pid);
const kill = setTimeout(() => { console.log('hard timeout'); browser.close(); process.exit(2); }, 300000);
const stats = { viewport: VIEW, region, views: [] };
try {
  // ---- baseline
  const bp = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 });
  const berr = []; bp.on('pageerror', e => berr.push(e.message));
  await bp.goto('file://' + SRC, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await bp.waitForFunction(() => window.sceneReview?.ready, null, { timeout: 120000 });
  await bp.evaluate(() => { for (const s of ['aside', '#state']) { const e = document.querySelector(s); if (e) e.style.visibility = 'hidden'; } for (const b of document.querySelectorAll('.telegram-target')) b.style.visibility = 'hidden'; });
  stats.baselineInfo = await bp.evaluate(() => { const r = sceneReview.renderer; return { pixelRatio: r.getPixelRatio(), exposure: r.toneMappingExposure, fogNear: sceneReview.scene.fog.near, fogFar: sceneReview.scene.fog.far, forest: sceneReview.forest }; });
  // ---- region page
  const rp = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 });
  const rerr = []; rp.on('pageerror', e => rerr.push(e.message));
  await rp.goto(`http://127.0.0.1:${port}/town/#r=${region}`);
  await rp.waitForFunction(() => window.townReview?.ready, null, { timeout: 90000 });
  await rp.evaluate(() => { for (const s of ['#regions', '#inset', 'footer.bar', '#state', '#tip', '#debug']) { const e = document.querySelector(s); if (e) e.style.visibility = 'hidden'; } });
  const spots = await rp.evaluate(() => {
    const { S } = window.townReview, g = S.terrain.ground.ground, L = S.layout, TM = 3;
    const towns = L.all.filter(t => t.kind === 'town' || t.kind === 'seat');
    const big = towns.slice().sort((a, b) => (b.units?.length || 0) - (a.units?.length || 0))[0] || L.all[0];
    const tx = (big.origin[0] + 12) * TM, tz = (big.origin[1] + 9) * TM;
    let best = null;
    for (let x = tx - 120; x < tx + 120; x += 1.5) for (let z = tz - 120; z < tz + 120; z += 1.5) { const d = g(x, z, 1); if (d > 1.2 && d < 4) { const r = Math.hypot(x - tx, z - tz); if (!best || r < best.r) best = { x, z, r }; } }
    return { town: [tx, g(tx, tz), tz], water: best ? [best.x, 0, best.z] : [tx, 0, tz + 30], wide: best ? [(tx + best.x) / 2, 0.8, (tz + best.z) / 2] : [tx, 0.8, tz] };
  });
  stats.regionSpots = spots;
  for (const v of VIEWS) {
    await bp.evaluate(({ f, k, t }) => {
      const { camera, clock } = sceneReview, el = 50 * Math.PI / 180, az = 32 * Math.PI / 180;
      const F = new camera.position.constructor(...f), view = new camera.position.constructor(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      const dist = Math.max(66, 74 / camera.aspect);
      camera.position.copy(F).addScaledVector(view, dist); camera.lookAt(F); camera.zoom = k; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      window.__pin = t; const r = sceneReview.renderer, base = r.render.bind(r);
      if (!r.__pinned) { r.__pinned = true; r.render = (s, c) => { if (window.__pin != null) clock.value = window.__pin; base(s, c); }; }
    }, { f: v.base, k: v.zoom, t: T_FIXED });
    await bp.waitForTimeout(700);
    await bp.screenshot({ path: `${OUT}${v.id}-baseline.png` });
    const at = spots[v.id];
    await rp.evaluate(({ f, k, t }) => {
      const { cam, S } = window.townReview; cam.setZoom(k); cam.centerOn(f[0], f[2], 0);
      window.__pin = t; const r = window.townReview.renderer, base = r.render.bind(r);
      if (!r.__pinned) { r.__pinned = true; r.render = (s, c) => { if (window.__pin != null) window.townReview.clock.value = window.__pin; base(s, c); }; }
    }, { f: at, k: v.zoom, t: T_FIXED });
    await rp.waitForTimeout(1500); // grass chunks build near the camera over a few frames
    await rp.screenshot({ path: `${OUT}${v.id}-region.png` });
  }
  // ---- difference images and numbers, computed in a blank page
  const dp = await browser.newPage();
  const { readFileSync } = await import('node:fs');
  for (const v of VIEWS) {
    const a = readFileSync(`${OUT}${v.id}-baseline.png`).toString('base64'), b = readFileSync(`${OUT}${v.id}-region.png`).toString('base64');
    const r = await dp.evaluate(async ({ a, b }) => {
      const load = s => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + s; });
      const [A, B] = await Promise.all([load(a), load(b)]), w = A.width, h = A.height;
      const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      x.drawImage(A, 0, 0); const da = x.getImageData(0, 0, w, h).data; x.drawImage(B, 0, 0); const db = x.getImageData(0, 0, w, h).data;
      const out = x.createImageData(w, h); let sum = 0, over = 0; const meanA = [0, 0, 0], meanB = [0, 0, 0];
      for (let i = 0; i < da.length; i += 4) {
        let d = 0; for (let k = 0; k < 3; k++) { d += Math.abs(da[i + k] - db[i + k]); meanA[k] += da[i + k]; meanB[k] += db[i + k]; }
        d /= 3; sum += d; if (d > 32) over++;
        const g = Math.min(255, d * 3); out.data[i] = g; out.data[i + 1] = g * 0.55; out.data[i + 2] = 255 - g; out.data[i + 3] = 255;
      }
      x.putImageData(out, 0, 0); const n = da.length / 4;
      return { png: c.toDataURL().split(',')[1], meanAbs: sum / n, meanAbsPct: sum / n / 255 * 100, over32Pct: over / n * 100, meanBaseline: meanA.map(v => +(v / n).toFixed(1)), meanRegion: meanB.map(v => +(v / n).toFixed(1)) };
    }, { a, b });
    writeFileSync(`${OUT}${v.id}-diff.png`, Buffer.from(r.png, 'base64'));
    delete r.png; stats.views.push({ id: v.id, zoom: v.zoom, baselineFocus: v.base, regionFocus: spots[v.id], ...r });
    console.log(v.id, JSON.stringify(stats.views.at(-1)));
  }
  stats.errors = { baseline: berr.slice(0, 5), region: rerr.slice(0, 5) };
  writeFileSync(`${OUT}stats.json`, JSON.stringify(stats, null, 2));
} finally { clearTimeout(kill); await browser.close(); }
