// Image comparison for the baseline merge. Two parts, one hidden headless browser, hard timeout, closed in finally.
//  proof:  the asset agent's own packed page (scene.html from its package, loaded as it loads
//          itself) against the same scene rebuilt from the split modules (baseline-harness.html, the same baked
//          assets). Moving pieces (wagons, walkers, telegram) are hidden in both and the clocks pinned, so any
//          difference is the split's. Pass: mean difference under 0.5% per view.
//  region: the same packed page against the /town region page at matching views (wide, town, water), same
//          viewport, pixel ratio, lighting and pinned clock. The ground shape differs by design (the region's is
//          generated from its seed); what is drawn on it should match in kind.
// Writes PNGs (baseline, other, difference) and stats.json to ../compare/.
// Usage: node compare-baseline.mjs [port of a town server] [region] [parts: proof,region]
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, readFileSync, createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4192', region = process.argv[3] || 'ada', parts = (process.argv[4] || 'proof,region').split(',');
const OUT = new URL('../compare/', import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
// The asset agent's packaged sample (outputs/frontier-3d/foundry-valley.zip, 13:04), unpacked here. Its folder keeps
// changing while it works, so the proof is pinned to this package; its source/ matches town/scene/baseline/.
const SRC_DIR = new URL('../baseline-snapshot', import.meta.url).pathname;
const REPO = new URL('../../../', import.meta.url).pathname;
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const VIEW = { width: 1456, height: 819 }; // the asset agent's own capture size, pixel ratio 1
const T_FIXED = 12.0;
const VIEWS = [
  { id: 'wide', zoom: 0.91, base: [-4.5, 0.82, 5.55] },
  { id: 'town', zoom: 1.12, base: [-8.5, 0.82, 1.5] },
  { id: 'water', zoom: 1.12, base: [-3.0, 0.0, 17.5] },
];

// Static server for the harness: /assets/ from the asset agent's folder (read only), everything else from the repo.
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.css': 'text/css' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.startsWith('/assets/') ? join(SRC_DIR, 'assets', normalize(path.slice(8))) : join(REPO, normalize(path));
  if ((!file.startsWith(SRC_DIR) && !file.startsWith(REPO)) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }); createReadStream(file).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const harnessUrl = `http://127.0.0.1:${server.address().port}/themes/town/prototype/baseline-harness.html`;

const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close(); server.close(); process.exit(2); }, 420000);
const stats = existsSync(`${OUT}stats.json`) ? JSON.parse(readFileSync(`${OUT}stats.json`, 'utf8')) : {};
Object.assign(stats, { viewport: VIEW, pinnedClockS: T_FIXED });

// A baseline-type page (the packed page or the harness): wait, hide UI, stop traffic.
async function openBaseline(url) {
  const p = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 });
  const err = []; p.on('pageerror', e => err.push(e.message)); p.on('console', m => { if (m.type() === 'error') err.push(m.text().slice(0, 300)); });
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => window.sceneReview?.ready || /could not start/.test(document.querySelector('#state')?.textContent || ''), null, { timeout: 120000 });
  const ok = await p.evaluate(() => !!window.sceneReview?.ready);
  if (!ok) throw new Error(url + ': ' + (await p.evaluate(() => document.querySelector('#state').textContent)) + ' ' + err.join(' | '));
  await p.evaluate(() => {
    for (const s of ['aside', '#state']) { const e = document.querySelector(s); if (e) e.style.visibility = 'hidden'; }
    for (const b of document.querySelectorAll('.telegram-target')) b.style.visibility = 'hidden';
  });
  return { p, err };
}
async function setBaselineView(p, v, hideMoving) {
  await p.evaluate(({ f, k, t, hideMoving }) => {
    const { camera, clock, renderer, actors, telegrams } = sceneReview, el = 50 * Math.PI / 180, az = 32 * Math.PI / 180;
    const V = camera.position.constructor, F = new V(...f), view = new V(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    camera.position.copy(F).addScaledVector(view, Math.max(66, 74 / camera.aspect)); camera.lookAt(F); camera.zoom = k; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    if (hideMoving) {
      sceneReview.traffic.update = () => {};
      for (const a of [...actors.wagons, ...actors.walkers]) a.root.visible = false;
      for (const m of telegrams) { m.body.visible = false; if (m.ring) m.ring.visible = false; for (const w of m.waves || []) w.visible = false; }
      renderer.shadowMap.needsUpdate = true;
    }
    window.__pin = t; const base = renderer.render.bind(renderer);
    if (!renderer.__pinned) { renderer.__pinned = true; renderer.render = (s, c) => { if (window.__pin != null) clock.value = window.__pin; base(s, c); }; }
  }, { f: v.base, k: v.zoom, t: T_FIXED, hideMoving });
  await p.waitForTimeout(700);
}
async function diff(dp, aPath, bPath, outPath) {
  const a = readFileSync(aPath).toString('base64'), b = readFileSync(bPath).toString('base64');
  const r = await dp.evaluate(async ({ a, b }) => {
    const load = s => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + s; });
    const [A, B] = await Promise.all([load(a), load(b)]), w = A.width, h = A.height;
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    x.drawImage(A, 0, 0); const da = x.getImageData(0, 0, w, h).data; x.drawImage(B, 0, 0); const db = x.getImageData(0, 0, w, h).data;
    const out = x.createImageData(w, h); let sum = 0, over = 0; const mA = [0, 0, 0], mB = [0, 0, 0];
    for (let i = 0; i < da.length; i += 4) {
      let d = 0; for (let k = 0; k < 3; k++) { d += Math.abs(da[i + k] - db[i + k]); mA[k] += da[i + k]; mB[k] += db[i + k]; }
      d /= 3; sum += d; if (d > 32) over++;
      const g = Math.min(255, d * 3); out.data[i] = g; out.data[i + 1] = g * 0.55; out.data[i + 2] = 255 - g; out.data[i + 3] = 255;
    }
    x.putImageData(out, 0, 0); const n = da.length / 4;
    return { png: c.toDataURL().split(',')[1], meanAbs: +(sum / n).toFixed(3), meanAbsPct: +(sum / n / 255 * 100).toFixed(3), over32Pct: +(over / n * 100).toFixed(3), meanBaseline: mA.map(v => +(v / n).toFixed(1)), meanOther: mB.map(v => +(v / n).toFixed(1)) };
  }, { a, b });
  writeFileSync(outPath, Buffer.from(r.png, 'base64')); delete r.png; return r;
}

try {
  const dp = await browser.newPage();
  if (parts.includes('proof')) {
    const A = await openBaseline('file://' + SRC_DIR + '/scene.html');
    for (const v of VIEWS) { await setBaselineView(A.p, v, true); await A.p.screenshot({ path: `${OUT}proof-${v.id}-packed.png` }); }
    const inventory = () => { const out = []; sceneReview.scene.traverse(o => { if (o.isMesh || o.isSprite) out.push([o.name || o.type, o.geometry?.attributes?.position?.count || 0, o.count || 0, o.material?.type]); }); return out; };
    const info = await A.p.evaluate(() => ({ forest: sceneReview.forest, draws: sceneReview.renderer.info.render.calls, triangles: sceneReview.renderer.info.render.triangles }));
    const invA = await A.p.evaluate(`(${inventory})()`);
    await A.p.close();
    const B = await openBaseline(harnessUrl);
    for (const v of VIEWS) { await setBaselineView(B.p, v, true); await B.p.screenshot({ path: `${OUT}proof-${v.id}-split.png` }); }
    const infoB = await B.p.evaluate(() => ({ forest: { counts: sceneReview.forest.counts, farCards: sceneReview.forest.farCards }, draws: sceneReview.renderer.info.render.calls, triangles: sceneReview.renderer.info.render.triangles }));
    const invB = await B.p.evaluate(`(${inventory})()`);
    writeFileSync(`${OUT}proof-inventory.json`, JSON.stringify({ packed: invA, split: invB }));
    await B.p.close();
    stats.proof = { packed: info, split: infoB, errors: { packed: A.err.slice(0, 5), split: B.err.slice(0, 5) }, views: [] };
    for (const v of VIEWS) { const r = await diff(dp, `${OUT}proof-${v.id}-packed.png`, `${OUT}proof-${v.id}-split.png`, `${OUT}proof-${v.id}-diff.png`); stats.proof.views.push({ id: v.id, ...r }); console.log('proof', v.id, JSON.stringify(r)); }
    console.log('proof info', JSON.stringify({ packed: info, split: infoB, errors: stats.proof.errors }));
  }
  if (parts.includes('region')) {
    const A = await openBaseline('file://' + SRC_DIR + '/scene.html');
    const rp = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 });
    const rerr = []; rp.on('pageerror', e => rerr.push(e.message));
    await rp.goto(`http://127.0.0.1:${port}/town/region.html#r=${region}`);
    await rp.waitForFunction(() => window.townReview?.ready, null, { timeout: 90000 });
    await rp.waitForFunction(() => window.townReview.S.terrain.country.todo === 0, null, { timeout: 60000 });
    await rp.evaluate(() => { for (const s of ['#regions', '#inset', 'footer.bar', '#state', '#tip', '#debug']) { const e = document.querySelector(s); if (e) e.style.visibility = 'hidden'; } });
    const spots = await rp.evaluate(() => {
      const { S } = window.townReview, g = S.terrain.ground.ground, L = S.layout, TM = 3;
      const towns = L.all.filter(t => t.kind === 'town' || t.kind === 'seat');
      const big = towns.slice().sort((a, b) => (b.units?.length || 0) - (a.units?.length || 0))[0] || L.all[0];
      const tx = (big.origin[0] + 12) * TM, tz = (big.origin[1] + 11) * TM;
      let best = null;
      for (let x = tx - 120; x < tx + 120; x += 1.5) for (let z = tz - 120; z < tz + 120; z += 1.5) { const d = g(x, z, 1); if (d > 1.2 && d < 4) { const r = Math.hypot(x - tx, z - tz); if (!best || r < best.r) best = { x, z, r }; } }
      return { town: [tx, g(tx, tz), tz], water: best ? [best.x, 0, best.z] : [tx, 0, tz + 30], wide: best ? [(tx + best.x) / 2, 0.8, (tz + best.z) / 2] : [tx, 0.8, tz] };
    });
    stats.region = { region, spots, views: [] };
    // Numbers per view, measured on what each side draws: relief and tree cover on both, and on the region its bank
    // brows, ford and pale-water readings and wall balance. Region-wide shapes (roads, rivers, rail) are measured once.
    const probe = name => readFileSync(new URL(`./probes/${name}.js`, import.meta.url), 'utf8');
    const settle = async () => { await rp.waitForFunction(() => window.townReview.S.terrain.country.todo === 0, null, { timeout: 60000 }); await rp.waitForTimeout(1500); };
    for (const v of VIEWS) {
      await setBaselineView(A.p, v, false); await A.p.screenshot({ path: `${OUT}${v.id}-baseline.png` });
      const baseNums = { relief: await A.p.evaluate(probe('relief')), mineral: await A.p.evaluate(probe('mineral')) };
      // wide: the region's own default view (the seat's whole plot at zoom 1), exactly what opens on the page.
      if (v.id !== 'wide') await rp.evaluate(({ f, k }) => { const { cam, S } = window.townReview; cam.setZoom(k); cam.centerOn(f[0], f[2], 0); S.terrain.country.fill(f[0], f[2]); }, { f: spots[v.id], k: v.zoom });
      await rp.evaluate(({ t }) => {
        const { renderer, clock } = window.townReview; window.__pin = t; const base = renderer.render.bind(renderer);
        if (!renderer.__pinned) { renderer.__pinned = true; renderer.render = (s, c) => { if (window.__pin != null) clock.value = window.__pin; base(s, c); }; }
      }, { t: T_FIXED });
      await settle();
      await rp.screenshot({ path: `${OUT}${v.id}-region.png` });
      const regionNums = {}; for (const name of ['relief', 'mineral', 'banks', 'water', 'walls']) regionNums[name] = await rp.evaluate(probe(name)).catch(e => ({ error: e.message.slice(0, 120) }));
      const zoom = await rp.evaluate(() => +window.townReview.cam.k.toFixed(2));
      const r = await diff(dp, `${OUT}${v.id}-baseline.png`, `${OUT}${v.id}-region.png`, `${OUT}${v.id}-diff.png`);
      stats.region.views.push({ id: v.id, zoom: v.zoom, regionZoom: zoom, baselineFocus: v.base, regionFocus: v.id === 'wide' ? 'default view' : spots[v.id], baseNums, regionNums, ...r }); console.log('region', v.id, JSON.stringify({ ...r, baseNums, regionNums }));
    }
    stats.region.shapes = {}; for (const name of ['roads', 'river', 'rail']) stats.region.shapes[name] = await rp.evaluate(probe(name)).catch(e => ({ error: e.message.slice(0, 120) }));
    stats.region.info = await rp.evaluate(() => ({ draws: window.townReview.renderer.info.render.calls, triangles: window.townReview.renderer.info.render.triangles }));
    stats.region.errors = rerr.slice(0, 5);
  }
  writeFileSync(`${OUT}stats.json`, JSON.stringify(stats, null, 2));
} finally { clearTimeout(kill); await browser.close(); server.close(); }
