// Pan room on the frontier page, in one hidden headless browser. For each of the four edges, pan the camera to its limit
// and assert the building on that edge is wholly inside the viewport (not clipped: at least EDGE_PX from every side); then
// center on every building (clamped by the limits) and assert it has room to spare (4% of the viewport height all round). Run at 1440 x 900 and 2560 x 1440, at the default zoom and the widest.
// Usage: node check-pan.mjs [port]   (default 4198). Hard timeout; the browser is closed in finally and its pid printed.
import { createRequire } from 'node:module';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4198', url = `http://127.0.0.1:${port}/town/frontier.html#reset-ledger=1`;
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
console.log(`browser pid ${browser.process?.()?.pid ?? 'n/a'}`);
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, Number(process.env.CHECKPAN_TIMEOUT_MS || 180000));
const EDGE_PX = 8, EAST_SHARE = 0.12, fails = [], errors = [];   // the east end block keeps 12% of the viewport width from the screen edge at the east limit
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url); await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
  for (const [w, h] of [[1440, 900], [2560, 1440]]) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(500);
    const r = await page.evaluate(async () => {
      const T = await import('/town/vendor/three/three.module.js'), R = window.townReview, { cam, S } = R, g = S.terrain.ground.ground;
      const caps = await fetch(`/town/assets/packs/${S.pack.version}/asset-capabilities.json`).then(q => q.json()).then(j => j.assets);
      const spare = 0.04 * innerHeight, W = innerWidth, H = innerHeight;
      const boxes = S.plan.buildings.filter(b => b.model && b.rect).map(b => ({ id: b.id, rect: b.rect, height: caps[b.model]?.heightMeters ?? 12 }));
      // inside = every corner of the building's box (footprint at ground, footprint at roof height) is `spare` px from every viewport edge
      const slack = b => {
        cam.camera.updateMatrixWorld(); cam.camera.matrixWorldInverse.copy(cam.camera.matrixWorld).invert();
        let worst = Infinity;
        for (const x of [b.rect[0], b.rect[2]]) for (const z of [b.rect[1], b.rect[3]]) for (const dy of [0, b.height]) {
          const p = new T.Vector3(x, g(x, z) + dy, z).project(cam.camera), px = (p.x + 1) / 2 * W, py = (1 - p.y) / 2 * H;
          worst = Math.min(worst, px, W - px, py, H - py);
        }
        return worst;
      };
      const out = { size: [W, H], spare: Math.round(spare), limits: S.panLimits, edges: {}, centered: [] };
      const ex = { west: boxes.reduce((a, b) => b.rect[0] < a.rect[0] ? b : a), east: boxes.reduce((a, b) => b.rect[2] > a.rect[2] ? b : a), north: boxes.reduce((a, b) => b.rect[1] < a.rect[1] ? b : a), south: boxes.reduce((a, b) => b.rect[3] > a.rect[3] ? b : a) };
      for (const zoom of [1, cam.zoomRange[0]]) {
        cam.setZoom(zoom);
        for (const [edge, b] of Object.entries(ex)) {
          const cx = (b.rect[0] + b.rect[2]) / 2, cz = (b.rect[1] + b.rect[3]) / 2, far = 1e6;
          cam.centerOn(edge === 'west' ? -far : edge === 'east' ? far : cx, edge === 'north' ? -far : edge === 'south' ? far : cz);
          out.edges[`${edge}@${zoom}`] = { building: b.id, focus: [+cam.focus.x.toFixed(1), +cam.focus.z.toFixed(1)], slackPx: Math.round(slack(b)) };
        }
        let worst = { slack: Infinity };
        for (const b of boxes) { cam.centerOn((b.rect[0] + b.rect[2]) / 2, (b.rect[1] + b.rect[3]) / 2); const s = slack(b); if (s < worst.slack) worst = { slack: Math.round(s), id: b.id }; }
        out.centered.push({ zoom, buildings: boxes.length, worst });
      }
      return out;
    });
    console.log(JSON.stringify(r));
    for (const [k, e] of Object.entries(r.edges)) if (!(e.slackPx >= EDGE_PX)) fails.push(`${w}x${h} ${k}: ${e.building} has ${e.slackPx} px to the viewport edge, needs ${EDGE_PX}`);
    for (const [k, e] of Object.entries(r.edges)) if (k.startsWith('east@') && !(e.slackPx >= EAST_SHARE * w)) fails.push(`${w}x${h} ${k}: ${e.building} has ${e.slackPx} px, needs ${Math.round(EAST_SHARE * w)} (12% of the width)`);
    for (const c of r.centered) if (!(c.worst.slack >= r.spare)) fails.push(`${w}x${h} zoom ${c.zoom}: centered ${c.worst.id} has ${c.worst.slack} px, needs ${r.spare}`);
  }
  if (errors.length) fails.push(`page errors: ${errors.join(' | ')}`);
} finally { clearTimeout(kill); await browser.close(); }
for (const f of fails) console.log('FAIL', f);
console.log(fails.length ? `fail ${fails.length}` : 'pass');
process.exit(fails.length ? 1 : 0);
