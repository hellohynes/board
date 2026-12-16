// The D3 layout on the frontier page, in one hidden headless browser: /town/frontier.html#layout=d3 reaches ready with no
// page errors, the scene's pieces hold the four buffer stops and the graybox stand-ins, the overlay (D key) names what
// still fails, and today's page (no hash) still loads as it did. Hard timeout; the browser is closed in finally.
// Usage: node check-d3-page.mjs [port] [shot.png]   (default port 4192; the shot, if given, is for the checker's own eyes)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4192', shot = process.argv[3], base = `http://127.0.0.1:${port}/town/frontier.html`;
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, Number(process.env.CHECKD3_TIMEOUT_MS || 240000));
const out = { at: new Date().toISOString(), d3: {}, today: {} }, fails = [];
const fail = m => { fails.push(m); console.log('FAIL', m); };
const GRAY = ['head', 'concourse', 'platform-island', 'platform-side', 'loco-shed', 'carriage-shed', 'turntable'].map(k => `graybox:${k}`);
async function open(ctx, hash) {
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + hash); await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
  return { page, errors };
}
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  {
    const { page, errors } = await open(ctx, '#layout=d3&reset-ledger=1');
    const r = await page.evaluate(() => { const t = window.townReview; return { layout: t.layoutName, theme: t.theme, themeUnknown: t.themeUnknown, version: t.plan.version, bufferStops: t.pieces.bufferStops.map(b => b.id), grayboxes: t.pieces.grayboxes.map(g => g.id), foundations: Object.fromEntries(t.pieces.grayboxes.map(g => [g.id, g.foundation])), goods: t.placed.placements.some(p => p.id === 'station:goods-shed'), misses: t.placed.misses, switches: t.pieces.switches.map(s => s.id), openFailures: t.plan.openFailures.map(f => f.text), key: t.S.terrain.key, source: t.S.load.terrainSource, clearance: t.S.terrain.clearance }; });
    // the f11 train path's own height logic (check-f11.mjs), without the frame run: no jump along the way
    r.path = await page.evaluate(async () => {
      const R = window.townReview, g = R.S.terrain.ground.ground, { trainPathD3 } = await import('/town/engine/frontier/path.js'), P = trainPathD3(R.layout.net.lines);
      const route = id => (g.routes || []).find(q => q.id === id), deck = (x, z) => { for (const b of R.pieces.bridges) if (b.kind === 'rail') { const y = b.surface(x, z); if (y !== null) return y; } return null; };
      const y = P.pts.map(p => { const d = deck(p.x, p.z); return d !== null ? d + 0.25 : (route(p.line)?.f?.[p.k] ?? g(p.x, p.z)) + 0.53; });
      return { points: P.pts.length, lengthM: +P.sAt.at(-1).toFixed(1), maxStepY: +Math.max(...y.slice(1).map((v, k) => Math.abs(v - y[k]))).toFixed(3), allFinite: y.every(Number.isFinite) };
    });
    if (!r.path.allFinite || r.path.maxStepY > 0.05) fail(`the f11 path heights jump (max step ${r.path.maxStepY} m)`);
    await page.keyboard.press('d'); await page.waitForTimeout(1500);
    r.overlay = await page.evaluate(() => document.querySelector('#stats').textContent);
    out.d3 = { ...r, errors };
    if (r.layout !== 'd3' || r.version !== 'frontier-d3-4') fail(`the page did not plan D3 (${r.layout} ${r.version})`);
    if (r.theme !== 'denver' || r.themeUnknown || !/theme denver/.test(r.overlay)) fail(`the theme seam: ${r.theme} ${r.themeUnknown} (the overlay should say theme denver)`);
    if (r.bufferStops.length !== 4) fail(`expected 4 buffer stops, found ${r.bufferStops.length}`);
    for (const id of GRAY) if (!r.grayboxes.includes(id)) fail(`missing ${id}`);
    // the station, sheds and turntable stand on graded ground: a tall foundation means the ground was not leveled under one.
    // The turntable's own 0.13 m is by design (its deck is 0.53 m over grade and the disc is 0.4 m thick).
    for (const id of GRAY) if (!(r.foundations[id] <= 0.2)) fail(`${id} stands on a ${r.foundations[id]} m foundation`);
    if (!r.goods) fail('the goods shed model was not placed');
    if (r.misses.length) fail(`missing models: ${r.misses.join(', ')}`);
    if (errors.length) fail(`page errors: ${errors.join(' | ')}`);
    if (r.clearance?.error) fail(`clearance audit: ${r.clearance.error}`);
    // the crossing window and the moved creek leave nothing for the overlay to list
    if (r.openFailures.length || /open:/.test(r.overlay)) fail(`the overlay still lists open failures: ${r.openFailures.join(' | ')}`);
    if (shot) { await page.evaluate(() => window.townReview.cam.centerOn(-11, 118, 0)); await page.waitForTimeout(1500); writeFileSync(shot, await page.screenshot()); }
    await page.close();
  }
  {
    const { page, errors } = await open(ctx, '');
    const r = await page.evaluate(() => { const t = window.townReview; return { layout: t.layoutName, version: t.plan.version, buildings: t.plan.buildings.length, grayboxes: t.pieces.grayboxes.length, bufferStops: t.pieces.bufferStops.length }; });
    out.today = { ...r, errors };
    if (r.layout !== 'frontier' || r.version !== 'frontier-6') fail(`today's page changed (${r.layout} ${r.version})`);
    if (r.grayboxes) fail('today\'s page draws graybox boxes');
    if (errors.length) fail(`today's page errors: ${errors.join(' | ')}`);
    await page.close();
  }
} finally { clearTimeout(kill); await browser.close(); }
out.pass = !fails.length; out.failures = fails;
writeFileSync(new URL('check-d3-page-results.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`d3 page: ${out.pass ? 'pass' : 'FAIL'}`);
process.exit(out.pass ? 0 : 1);
