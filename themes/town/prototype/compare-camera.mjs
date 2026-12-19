// Camera comparison (round 5 item 2). One hidden headless browser, hard timeout, closed in finally.
// The asset agent's current scene.html (served read-only from its folder) and the /town page at the same viewport:
// the town at its default view and fully zoomed in. For each camera: fov, zoom, effective fov, pitch, yaw, distance
// to the ground under the screen center, camera height and the ground height the view spans there.
// Writes ../compare/camera-{asset,town-default,town-zoomed}.png and ../compare/camera.json.
// Usage: node compare-camera.mjs [port of a town server]
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4192', outDir = new URL('../compare', import.meta.url).pathname, w = '1456', h = '829'; // Joshua's capture size
const SRC = '/Users/hynes/Documents/Codex/2026-12-12/figma-plugin-figma-openai-curated-remote/outputs/frontier-3d';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary' };
const server = createServer((req, res) => { const f = join(SRC, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))); if (!f.startsWith(SRC) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' }); createReadStream(f).pipe(res); }).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close(); server.close(); process.exit(2); }, 240000);
// Camera facts from a three camera and the ground point under the screen center (ray to y = groundY).
const facts = (camera, groundY) => {
  const V = camera.position.constructor, d = new V(); camera.getWorldDirection(d);
  const t = (groundY - camera.position.y) / d.y, target = camera.position.clone().addScaledVector(d, t);
  const deg = r => +(r * 180 / Math.PI).toFixed(3), eff = 2 * Math.atan(Math.tan(camera.fov * Math.PI / 360) / camera.zoom);
  const dist = camera.position.distanceTo(target);
  return { fov: camera.fov, zoom: +camera.zoom.toFixed(4), effectiveFov: deg(eff), aspect: +camera.aspect.toFixed(4), pitch: deg(Math.asin(-d.y)), yaw: deg(Math.atan2(-d.x, -d.z)),
    distance: +dist.toFixed(2), cameraHeight: +(camera.position.y - groundY).toFixed(2), viewHeightAtTarget: +(2 * dist * Math.tan(eff / 2)).toFixed(2), target: target.toArray().map(v => +v.toFixed(2)) };
};
try {
  const out = {};
  const a = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
  await a.goto(`http://127.0.0.1:${server.address().port}/scene.html`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await a.waitForFunction(() => window.sceneReview?.ready, null, { timeout: 180000 });
  await a.waitForTimeout(2500);
  out.asset = await a.evaluate(`(${facts})(window.sceneReview.camera, 0.82)`);
  await a.screenshot({ path: `${outDir}/camera-asset.png` }); await a.close();
  const b = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
  await b.goto(`http://127.0.0.1:${port}/town/region.html#r=ada`); await b.waitForFunction(() => window.townReview?.ready, null, { timeout: 90000 });
  await b.waitForTimeout(2500);
  const gy = await b.evaluate(() => { const c = window.townReview.cam; return c.focus.y ?? 0; });
  out.town = await b.evaluate(`(${facts})(window.townReview.cam.camera, ${gy})`);
  out.town.angles = await b.evaluate(() => window.townReview.cam.angles());
  await b.screenshot({ path: `${outDir}/camera-town-default.png` });
  // Fully zoomed in on the seat's Main Street: the dolly's near end.
  await b.evaluate(() => { const { cam, S } = window.townReview, o = S.layout.seat.origin; cam.setZoom(99); cam.centerOn((o[0] + 10) * 3, (o[1] + 11) * 3, 0); S.terrain.country.fill(cam.focus.x, cam.focus.z); });
  await b.waitForTimeout(2500);
  out.townZoomed = await b.evaluate(`(${facts})(window.townReview.cam.camera, 0)`);
  await b.screenshot({ path: `${outDir}/camera-town-zoomed.png` }); await b.close();
  writeFileSync(`${outDir}/camera.json`, JSON.stringify({ at: new Date().toISOString(), viewport: [+w, +h], ...out }, null, 1));
  console.log(JSON.stringify(out, null, 1));
} finally { clearTimeout(kill); await browser.close(); server.close(); }
