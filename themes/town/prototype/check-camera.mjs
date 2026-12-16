// The frontier page's camera, in one hidden headless browser, with real mouse and key input: (1) the Denver page's default frame holds
// the whole station end (every building there wholly on screen); (2) at the widest zoom the whole town fits on screen, for both
// layouts; (3) turning: Q and E step 15 degrees, N puts the view back, a right-drag turns it (the near side follows the hand), a
// left-drag still pans the land with the hand at any turn, and 3000 random turns, pans and zooms never change tilt, lens, roll,
// distance or (on a turn) the focus, keep the yaw in (-180, 180], keep the focus in the pan limits, the sun's shadow box over the
// ground the screen shows, and the clip plane beyond its far corner; (4) Denver keeps its pan limits.
// Run at 1440 x 900 and 2560 x 1440. Usage: node check-camera.mjs [port]   (default 4198). Hard timeout; the browser is closed in finally.
import { createRequire } from 'node:module';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4198', base = `http://127.0.0.1:${port}/town/frontier.html`;
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
console.log(`browser pid ${browser.process?.()?.pid ?? 'n/a'}`);
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, Number(process.env.CHECKCAM_TIMEOUT_MS || 420000));
const EDGE_PX = 8, FIT_SHARE = 0.02, fails = [], errors = [];
const STATION = ['graybox:head', 'graybox:concourse', 'graybox:platform-island', 'graybox:platform-side', 'station:goods-shed'];   // the Denver station end
// Denver's pan limits before the zoom-out and turning work (measured on the commit before it): they must not move. They follow
// the window's width at load (the pad is the widest zoom's footprint), so each width has its own.
const D3_LIMITS = { 1440: { x: [-55.55094456755936, 46.116972457794844], z: [-64.11697245779484, 183.54994456755935] }, 2560: { x: [-55.55094456755936, 37.44167977368741], z: [-56.570944567559366, 183.54994456755935] } };
const fail = m => { fails.push(m); console.log('FAIL', m); };

// Everything below runs in the page. `inside` measures each building's slack: the closest any corner of its box (footprint at
// ground, footprint at roof height) comes to a viewport edge, in px.
const PAGE_HELPERS = `
  window.__cam = async () => {
    const T = await import('/town/vendor/three/three.module.js'), R = window.townReview, { cam, S } = R, g = S.terrain.ground.ground;
    const caps = await fetch('/town/assets/packs/' + S.pack.version + '/asset-capabilities.json').then(q => q.json()).then(j => j.assets);
    const gray = Object.fromEntries((R.pieces.grayboxes || []).map(b => [b.id, b.height]));
    const boxes = [...S.plan.buildings, ...S.plan.empty].filter(b => b.rect).map(b => ({ id: b.id, rect: b.rect, height: gray[b.id] ?? caps[b.model]?.heightMeters ?? 12 }));
    const project = (x, y, z) => { cam.camera.updateMatrixWorld(); cam.camera.matrixWorldInverse.copy(cam.camera.matrixWorld).invert(); const p = new T.Vector3(x, y, z).project(cam.camera); return [(p.x + 1) / 2 * innerWidth, (1 - p.y) / 2 * innerHeight, p.z]; };
    const slack = b => { let worst = Infinity; for (const x of [b.rect[0], b.rect[2]]) for (const z of [b.rect[1], b.rect[3]]) for (const dy of [0, b.height]) { const [px, py, pz] = project(x, g(x, z) + dy, z); worst = Math.min(worst, pz >= 1 ? -1e6 : Math.min(px, innerWidth - px, py, innerHeight - py)); } return worst; };
    // the ground the screen shows at the focus height: the four corner rays' hits
    const corners = () => { const ray = new T.Raycaster(), plane = new T.Plane(new T.Vector3(0, 1, 0), -cam.focus.y), p = new T.Vector3(), out = []; for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ray.setFromCamera({ x: sx, y: sy }, cam.camera); if (ray.ray.intersectPlane(plane, p)) out.push(p.clone()); } return out; };
    return { T, R, cam, S, g, boxes, slack, project, corners };
  };`;

async function open(hash, w, h) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + hash); await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
  await page.evaluate(PAGE_HELPERS); await page.waitForTimeout(500);
  return page;
}

try {
  for (const [layout, hash] of [['d3', '#layout=d3&reset-ledger=1'], ['frontier', '#reset-ledger=1']]) for (const [w, h] of [[1440, 900], [2560, 1440]]) {
    const tag = `${layout} ${w}x${h}`, page = await open(hash, w, h);
    // ---- 1 and 4: the default frame (Denver), and Denver's limits
    const dflt = await page.evaluate(async () => { const c = await window.__cam(); return { slack: Object.fromEntries(c.boxes.map(b => [b.id, Math.round(c.slack(b))])), limits: c.S.panLimits, k: c.cam.k, zoomRange: c.cam.zoomRange }; });
    console.log(tag, 'default frame', JSON.stringify({ k: dflt.k, zoomRange: dflt.zoomRange, slack: dflt.slack }));
    if (layout === 'd3') {
      const inFrame = STATION.filter(id => dflt.slack[id] >= EDGE_PX);
      console.log(tag, `station buildings wholly on screen at the default frame: ${inFrame.length} of ${STATION.length}`);
      for (const id of STATION) if (!(dflt.slack[id] >= EDGE_PX)) fail(`${tag}: ${id} is not wholly on screen at the default frame (slack ${dflt.slack[id]} px, needs ${EDGE_PX})`);
      for (const ax of ['x', 'z']) for (const i of [0, 1]) if (Math.abs(dflt.limits[ax][i] - D3_LIMITS[w][ax][i]) > 0.01) fail(`${tag}: Denver's pan limit ${ax}[${i}] moved to ${dflt.limits[ax][i]} (was ${D3_LIMITS[w][ax][i]})`);
    }
    // ---- 2: the widest zoom fits the whole town
    const fit = await page.evaluate(async () => {
      const c = await window.__cam(), { cam, boxes } = c, lo = cam.zoomRange[0], out = { lo };
      cam.setZoom(0.001); out.clamped = cam.k;
      const x = (Math.min(...boxes.map(b => b.rect[0])) + Math.max(...boxes.map(b => b.rect[2]))) / 2, z = (Math.min(...boxes.map(b => b.rect[1])) + Math.max(...boxes.map(b => b.rect[3]))) / 2;
      cam.centerOn(x, z, 0); out.focus = [+cam.focus.x.toFixed(1), +cam.focus.z.toFixed(1)]; out.asked = [+x.toFixed(1), +z.toFixed(1)];
      out.worst = boxes.map(b => ({ id: b.id, slack: Math.round(c.slack(b)) })).sort((a, b) => a.slack - b.slack)[0]; out.buildings = boxes.length;
      return out;
    });
    console.log(tag, 'widest zoom', JSON.stringify(fit));
    if (fit.clamped !== fit.lo) fail(`${tag}: zoom 0.001 gave ${fit.clamped}, not the floor ${fit.lo}`);
    if (!(fit.lo <= 0.4)) fail(`${tag}: the widest zoom is ${fit.lo}`);
    if (fit.focus[0] !== fit.asked[0] || fit.focus[1] !== fit.asked[1]) fail(`${tag}: the town's center ${fit.asked} is outside the pan limits (focus stopped at ${fit.focus})`);
    if (!(fit.worst.slack >= FIT_SHARE * h)) fail(`${tag}: at the widest zoom ${fit.worst.id} has ${fit.worst.slack} px to the viewport edge, needs ${Math.round(FIT_SHARE * h)} (the whole town of ${fit.buildings} must fit)`);

    // ---- 3: turning, with real keys and a real mouse
    await page.evaluate(async () => { const c = await window.__cam(); c.cam.setZoom(1); c.cam.centerOn(-30, 40, 0); c.cam.resetNorth(); });
    const yaw = () => page.evaluate(() => window.townReview.cam.yaw * 180 / Math.PI);
    const press = async (key, n = 1, opts = {}) => { for (let i = 0; i < n; i++) await page.evaluate(([k, o]) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o })), [key, opts]); };
    const near = (a, b) => Math.abs(a - b) < 1e-6;
    await press('e', 3); if (!near(await yaw(), 45)) fail(`${tag}: three E presses gave ${await yaw()} degrees, not 45`);
    await press('q', 3); if (!near(await yaw(), 0)) fail(`${tag}: three Q presses back gave ${await yaw()} degrees, not 0`);
    await press('e', 24); if ((await yaw()) !== 0) fail(`${tag}: 24 E presses gave ${await yaw()} degrees, not exactly 0`);
    await press('ArrowRight', 2, { shiftKey: true }); if (!near(await yaw(), 30)) fail(`${tag}: two shift+right gave ${await yaw()} degrees, not 30`);
    await press('n'); if ((await yaw()) !== 0) fail(`${tag}: N left ${await yaw()} degrees, not 0`);
    const focus0 = await page.evaluate(() => window.townReview.cam.focus.toArray());
    await press('q', 5); await press('n');
    if (JSON.stringify(focus0) !== JSON.stringify(await page.evaluate(() => window.townReview.cam.focus.toArray()))) fail(`${tag}: turning moved the focus`);

    // a right-drag turns the view, the near side follows the hand; a left-drag pans and keeps the yaw
    // a ground point 30 m toward the camera from the focus, fixed in the world when the drag starts
    const hold = () => page.evaluate(async () => { const c = await window.__cam(), f = c.cam.focus, n = c.cam.forward; window.__near = [f.x + n.x * 30, f.y, f.z + n.z * 30]; });
    const probe = () => page.evaluate(async () => { const c = await window.__cam(); return { yaw: c.cam.yaw * 180 / Math.PI, near: window.__near ? c.project(...window.__near) : null }; });
    const drag = async (button, dx) => { await page.mouse.move(w / 2, h / 2); await page.mouse.down({ button }); await page.mouse.move(w / 2 + dx, h / 2, { steps: 6 }); await page.mouse.up({ button }); };
    await hold(); const before = await probe(); await drag('right', 100); const after = await probe();
    console.log(tag, 'right-drag +100 px', JSON.stringify({ yaw: +after.yaw.toFixed(2), nearDx: Math.round(after.near[0] - before.near[0]) }));
    if (!near(after.yaw, 35)) fail(`${tag}: a 100 px right-drag turned ${after.yaw} degrees, not 35`);
    if (!(after.near[0] - before.near[0] > 10)) fail(`${tag}: after a right-drag the ground on the near side moved ${Math.round(after.near[0] - before.near[0])} px, it should follow the hand to the right`);
    await drag('left', 60); if (!near((await probe()).yaw, 35)) fail(`${tag}: a left-drag changed the yaw`);
    // pan follows the hand at any turn: the ground point that was at the screen center moves with the cursor, 100 px right
    for (const turnTo of [0, 120, -75, 180]) {
      const r = await page.evaluate(async turn => {
        const c = await window.__cam(); c.cam.setYaw(turn * Math.PI / 180); c.cam.centerOn(-30, 40, 0);
        const f = c.cam.focus.clone(); window.__held = f.toArray(); return c.project(f.x, f.y, f.z);
      }, turnTo);
      await drag('left', 100);
      const now = await page.evaluate(async () => { const c = await window.__cam(), [x, y, z] = window.__held; return c.project(x, y, z); });
      const dx = Math.round(now[0] - r[0]);
      if (!(dx > 90 && dx < 110)) fail(`${tag}: at ${turnTo} degrees a 100 px left-drag moved the held ground ${dx} px on screen, not about 100`);
    }
    await press('n');

    // invariants over 3000 random turns, pans and zooms
    const inv = await page.evaluate(async () => {
      const c = await window.__cam(), { cam, S, T, R } = c, lo = cam.zoomRange[0], hi = cam.zoomRange[1], a0 = cam.angles(), fails = [];
      let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const canvas = document.querySelector('#screen'), sun = (() => { let s; R.scene.traverse(o => { if (o.isDirectionalLight) s = o; }); return s; })();
      const b = S.panLimits, norm = d => ((d % 360) + 540) % 360 - 180, stat = { turns: 0, pans: 0, zooms: 0, shadowChecks: 0, farChecks: 0, maxYawDeg: 0, minYawDeg: 0 };
      for (let i = 0; i < 3000; i++) {
        const kind = rnd();
        if (kind < 0.5) {
          const f0 = cam.focus.toArray(), d0 = cam.distance, t0 = cam.angles().tilt;
          cam.rotateBy((rnd() - 0.5) * 6 * Math.PI); stat.turns++;
          const a = cam.angles(), y = cam.yaw * 180 / Math.PI;
          if (!(y > -180 && y <= 180)) fails.push(`yaw ${y} left (-180, 180]`);
          stat.maxYawDeg = Math.max(stat.maxYawDeg, y); stat.minYawDeg = Math.min(stat.minYawDeg, y);
          if (JSON.stringify(f0) !== JSON.stringify(cam.focus.toArray())) fails.push('a turn moved the focus');
          if (Math.abs(cam.distance - d0) > 1e-9) fails.push('a turn changed the distance');
          if (Math.abs(a.tilt - t0) > 1e-6 || Math.abs(a.tilt - a0.tilt) > 1e-6 || Math.abs(a.lens - a0.lens) > 1e-9 || a.roll !== 1) fails.push(`a turn changed the tilt, lens or roll (${a.tilt} ${a.lens} ${a.roll})`);
          if (Math.abs(norm(a.azimuth - (a0.azimuth - y))) > 1e-4) fails.push(`azimuth ${a.azimuth} is not ${a0.azimuth} minus the yaw ${y}`);
        } else if (kind < 0.75) { cam.pan((rnd() - 0.5) * 900, (rnd() - 0.5) * 900); stat.pans++; }
        else { if (rnd() < 0.5) cam.zoomBy(Math.exp((rnd() - 0.5) * 6)); else canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: (rnd() - 0.5) * 2000, bubbles: true, cancelable: true })); stat.zooms++; }
        if (cam.k < lo - 1e-12 || cam.k > hi + 1e-12) fails.push(`zoom ${cam.k} left [${lo}, ${hi}]`);
        if (cam.focus.x < b.x[0] - 1e-9 || cam.focus.x > b.x[1] + 1e-9 || cam.focus.z < b.z[0] - 1e-9 || cam.focus.z > b.z[1] + 1e-9) fails.push(`focus ${cam.focus.x}, ${cam.focus.z} left the pan limits`);
        if (i % 25 === 0) {
          // the sun's shadow box holds the ground the screen shows, and the far plane is past its farthest corner
          sun.updateMatrixWorld(true); sun.target.updateMatrixWorld(true); sun.shadow.updateMatrices(sun); sun.shadow.camera.updateMatrixWorld(true);
          for (const p of c.corners()) {
            const q = p.clone().applyMatrix4(sun.shadow.camera.matrixWorldInverse).applyMatrix4(sun.shadow.camera.projectionMatrix);
            if (Math.abs(q.x) > 1.002 || Math.abs(q.y) > 1.002) fails.push(`shadow box misses a corner of the view at yaw ${(cam.yaw * 180 / Math.PI).toFixed(0)}, zoom ${cam.k.toFixed(2)} (ndc ${q.x.toFixed(3)}, ${q.y.toFixed(3)})`);
            if (p.distanceTo(cam.camera.position) >= cam.camera.far) fails.push(`the far plane ${cam.camera.far} is inside the view at zoom ${cam.k.toFixed(2)}`);
            stat.shadowChecks++; stat.farChecks++;
          }
        }
      }
      return { fails: [...new Set(fails)].slice(0, 8), stat, angles: a0 };
    });
    console.log(tag, 'random inputs', JSON.stringify(inv.stat));
    for (const f of inv.fails) fail(`${tag}: ${f}`);
    await page.close();
  }
  if (errors.length) fail(`page errors: ${[...new Set(errors)].join(' | ')}`);
} finally { clearTimeout(kill); await browser.close(); }
console.log(fails.length ? `fail ${fails.length}` : 'pass');
process.exit(fails.length ? 1 : 0);
