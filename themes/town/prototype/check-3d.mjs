// Hidden headless checks for the 3D /town page: terrain load time (cold and cached), scene clearance per
// region, camera angles and limits, telegram size and motion, frame times during pan and zoom, and card clicks.
// One browser, hard timeout, closed in finally. Usage: node check-3d.mjs [port] [part,...]
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4191', parts = (process.argv[3] || 'load,camera,plotfit,world,telegram,reduced,frames,clicks,fences,props,figures,models,rail').split(',');
const base = `http://127.0.0.1:${port}`;
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close(); process.exit(2); }, 420000);
const out = {};
const ready = page => page.waitForFunction(() => window.townReview?.ready, null, { timeout: 90000 });
// The country past the near ring builds over the first frames after load; frame and view checks wait for it.
const settled = page => page.waitForFunction(() => !(window.townReview.S.terrain?.country?.todo > 0), null, { timeout: 30000 });
const errorsOf = page => { const e = []; page.on('pageerror', x => e.push(x.message)); page.on('console', m => { if (m.type() === 'error') e.push(m.text()); }); return e; };
try {
  if (parts.includes('load')) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage(), errors = errorsOf(page);
    out.gpu = await (async () => { await page.goto(`${base}/town/`); await ready(page); return page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl'), x = gl.getExtension('WEBGL_debug_renderer_info'); return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'n/a'; }); })();
    // Fresh cache for the cold numbers.
    await page.evaluate(() => new Promise(r => { const q = indexedDB.deleteDatabase('town-terrain'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
    out.load = [];
    for (const r of ['ada', 'dialpad', 'tools']) {
      const row = { region: r };
      for (const pass of ['cold', 'warm']) {
        await page.goto('about:blank'); await page.goto(`${base}/town/#r=${r}`); await ready(page);
        const s = await page.evaluate(() => ({ load: window.townReview.load, clearance: window.townReview.S.terrain.clearance, towns: window.townReview.S.layout.towns.length, dress: { ...window.townReview.S.terrain.country.stats, stands: window.townReview.S.terrain.country.forest.counts } }));
        row[pass] = { source: s.load.terrainSource, terrainMs: s.load.terrainMs, sceneMs: s.load.totalMs, genMs: s.load.genMs?.totalMs };
        if (pass === 'cold') await page.waitForTimeout(3000); // let the cache write finish
        if (pass === 'cold') { row.clearance = s.clearance; row.towns = s.towns; row.dress = s.dress; }
      }
      out.load.push(row);
    }
    out.loadErrors = errors.slice(0, 5);
    await ctx.close();
  }
  if (parts.includes('camera')) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/town/#r=ada`); await ready(page);
    out.camera = await page.evaluate(() => {
      const { cam } = window.townReview, a0 = cam.angles();
      let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      let zmin = Infinity, zmax = -Infinity, maxRot = 0, maxRotPan = 0, pans = 0, zooms = 0;
      const canvas = document.querySelector('#screen'), q0 = cam.camera.quaternion.clone();
      for (let i = 0; i < 5000; i++) {
        const kind = rnd();
        if (kind < 0.4) { canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: (rnd() - 0.5) * 2000, bubbles: true, cancelable: true })); zooms++; }
        else if (kind < 0.55) { cam.zoomBy(Math.exp((rnd() - 0.5) * 6)); zooms++; }
        else { const q = cam.camera.quaternion.clone(); cam.pan((rnd() - 0.5) * 900, (rnd() - 0.5) * 900); maxRotPan = Math.max(maxRotPan, q.angleTo(cam.camera.quaternion)); pans++; }
        zmin = Math.min(zmin, cam.k); zmax = Math.max(zmax, cam.k);
        maxRot = Math.max(maxRot, q0.angleTo(cam.camera.quaternion));
      }
      const a1 = cam.angles();
      return { before: a0, after: a1, inputs: 5000, zooms, pans, zoomMin: zmin, zoomMax: zmax, maxRotationRadAnyInput: maxRot, maxRotationRadPerPan: maxRotPan };
    });
    await page.close();
  }
  // At default zoom one whole 24-tile plot (the seat's) fits on screen with country around it: every corner at least
  // 24 px inside and the plot under half the screen. Measured again at full zoom-in, which is about the old framing
  // and must not fit.
  if (parts.includes('plotfit')) {
    out.plotfit = [];
    for (const [width, height] of [[1440, 900], [2560, 1440]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(`${base}/town/#r=ada`); await ready(page);
      const measure = () => page.evaluate(() => {
        const R = window.townReview, c = R.cam.camera, L = R.S.layout, seat = L.all.find(t => t.kind === 'seat') || L.all[0];
        const g = R.S.terrain.ground.ground, TM = 3, [u0, v0] = seat.origin, V = c.position.constructor, w = innerWidth, h = innerHeight;
        c.updateMatrixWorld(); c.updateProjectionMatrix();
        const pts = [[u0, v0], [u0 + 24, v0], [u0 + 24, v0 + 24], [u0, v0 + 24]].map(([u, v]) => { const x = u * TM, z = v * TM, p = new V(x, g(x, z), z).project(c); return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h]; });
        let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % 4]; a += x1 * y2 - x2 * y1; }
        const margin = Math.round(Math.min(...pts.flatMap(([x, y]) => [x, y, w - x, h - y]))), share = +(Math.abs(a) / 2 / (w * h)).toFixed(3);
        return { zoom: +R.cam.k.toFixed(2), distance: +R.cam.distance.toFixed(1), minMarginPx: margin, plotShareOfScreen: share, fits: margin >= 24 && share <= 0.5 };
      });
      const atDefault = await measure();
      await page.evaluate(() => window.townReview.cam.setZoom(99)); await page.waitForTimeout(300);
      out.plotfit.push({ viewport: `${width}x${height}`, atDefault, atZoomIn: await measure() });
      await page.close();
    }
  }
  // The same world as the baseline at the default view (ada, 1440x900): relief and tree cover at least the
  // baseline's (4.7 m, 11.5%); routes off the tile grid; rail with a gray bed and rails brighter than the ties;
  // fords that do not read as pale patches; dark brows on camera-facing cut banks (bars are sand by design); rivers that bend, widen and pond;
  // walls turned from the sun at most 0.75 of a sunlit wall's luma; trees not over 16% (40% above the baseline);
  // pale rock on at most 4.5% of the land (baseline 3%; generated hills painted 7.3% before rock followed the relief ratio).
  if (parts.includes('world')) {
    const probe = name => readFileSync(new URL(`./probes/${name}.js`, import.meta.url), 'utf8');
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/town/#r=ada`); await ready(page); await settled(page); await page.waitForTimeout(1500);
    const w = {};
    for (const name of ['relief', 'mineral', 'roads', 'rail', 'water', 'banks', 'river', 'walls']) w[name] = await page.evaluate(probe(name));
    const r1 = w.rail.zoom1;
    w.pass = { relief: w.relief.reliefP95P5m >= 4.7, trees: w.relief.treeCoverPct >= 11.5 && w.relief.treeCoverPct <= 16, rock: w.mineral.rockShare <= 0.045, roads: w.roads.axisAlignedShare <= 0.14,
      rail: r1.bed.sat < 45 && r1.rails.luma > r1.ties.luma, fords: w.water.fords.every(f => f.ratio < 2.2) && w.water.paleShare < 0.02, banks: w.banks.browShareCut >= 0.4,
      rivers: w.river.every(r => r.ponds >= 1 && r.sinuosity60m >= 1.1 && r.widthMaxM > 1.5 * r.widthMinM), walls: w.walls.awayOverSun <= 0.75 };
    out.world = w;
    await page.close();
  }
  if (parts.includes('telegram')) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/town/#r=ada`); await ready(page);
    const measure = () => page.evaluate(() => {
      const { telegrams, cam } = window.townReview, T = window.townReview.scene.constructor;
      const tg = telegrams[0], b = tg.button.getBoundingClientRect();
      const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
      tg.body.updateMatrixWorld(true);
      tg.body.traverse(o => { const p = o.geometry?.attributes?.position; if (!p) return; const v = new o.position.constructor(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).project(cam.camera); const x = (v.x + 1) * innerWidth / 2, y = (1 - v.y) * innerHeight / 2; box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x); box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y); } });
      return { zoom: cam.k, distance: cam.distance, envelopeW: box.maxX - box.minX, envelopeH: box.maxY - box.minY, targetW: b.width, targetH: b.height, shown: tg.state.shown, effort: tg.effortId };
    });
    // Center on the first telegram, then measure at both zoom ends with motion reduced (no hop, no squash).
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => { const { telegrams, cam } = window.townReview, p = telegrams[0].point; cam.centerOn(p.x, p.z, 0); });
    const ends = [];
    for (const z of [0.9, 99]) { await page.evaluate(z => window.townReview.cam.setZoom(z), z); await page.waitForTimeout(400); ends.push(await measure()); }
    const sample = async ms => page.evaluate(ms => new Promise(res => { const tg = window.townReview.telegrams[0]; let max = 0; const t0 = performance.now(); (function f() { max = Math.max(max, Math.abs(tg.state.rest - tg.state.sy)); if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(max); })(); }), ms);
    const hopReduced = await sample(4000);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const hopFull = await sample(4000);
    out.telegram = { ends, sizeDiffPx: Math.max(Math.abs(ends[0].envelopeW - ends[1].envelopeW), Math.abs(ends[0].envelopeH - ends[1].envelopeH)), hopReducedPx: hopReduced, hopFullMotionPx: hopFull, count: await page.evaluate(() => window.townReview.telegrams.length) };
    await page.close();
  }
  if (parts.includes('models')) {
    // Built lots show the asset agent's models (round 5 item 1): every lot that should have one has one, none is
    // scaled, each stands inside its lot (width and depth) with its boardwalk front 0.9 m past the lot front, and
    // at the default view a storefront's frontage is measured in pixels.
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.models = {};
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/#r=${r}`); await ready(page);
      out.models[r] = await page.evaluate(() => {
        const sf = window.townReview.storefronts || { placements: [], misses: [] }, bad = [];
        const scales = []; window.townReview.scene.traverse(o => { if (o.isInstancedMesh && /^storefront /.test(o.name)) for (let i = 0; i < o.count; i++) { const e = o.instanceMatrix.array.slice(i * 16, i * 16 + 16); scales.push(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])); } });
        for (const p of sf.placements.filter(p => p.lot)) {
          const [lx0, lz0, lx1, lz1] = p.lot, [x0, z0, x1, z1] = p.box;
          if (x0 < lx0 - 0.01 || x1 > lx1 + 0.01) bad.push(`${p.id}: wider than its lot`);
          if (z0 < lz0 - 0.01) bad.push(`${p.id}: deeper than its lot`);
          if (Math.abs(z1 - (lz1 + 0.9)) > 0.01) bad.push(`${p.id}: boardwalk front ${(z1 - lz1).toFixed(2)} m past the lot`);
        }
        // Frontage in pixels at the default view: the widest storefront nearest the view center.
        const cam = window.townReview.cam.camera, w = innerWidth, h = innerHeight, px = (x, y, z) => { const v = new cam.position.constructor(x, y, z).project(cam); return [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h]; };
        const widths = sf.placements.filter(p => p.box).map(p => { const a = px(p.box[0], p.y, p.box[3]), b = px(p.box[2], p.y, p.box[3]); return { id: p.id, name: p.name, px: Math.hypot(b[0] - a[0], b[1] - a[1]), m: p.box[2] - p.box[0], on: a[0] > 0 && b[0] < w && a[1] > 0 && a[1] < h }; }).filter(x => x.on);
        const names = [...new Set(sf.placements.map(p => p.name))];
        return { models: sf.count, kinds: names.length, names, misses: sf.misses, maxScaleError: Math.max(0, ...scales.map(v => Math.abs(v - 1))), bad, drawCalls: sf.drawCalls, loadMs: sf.ms,
          frontagePx: widths.length ? { n: widths.length, meanPx: +(widths.reduce((a, x) => a + x.px, 0) / widths.length).toFixed(1), meanM: +(widths.reduce((a, x) => a + x.m, 0) / widths.length).toFixed(2) } : null,
          pass: sf.count > 0 && !sf.misses.length && !bad.length && Math.max(0, ...scales.map(v => Math.abs(v - 1))) < 1e-6 };
      });
    }
    await page.close();
  }
  if (parts.includes('rail')) {
    // Rail as a network (Joshua's round 3 item 3): curves no tighter than the minimum radius, no sharp corner
    // (heading change over any 6 m), a buffer stop at every true end and nowhere else, every line between
    // stations running depot to depot, and the bed level (grade along the line, flat station tracks, no cross slope).
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.rail = {};
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/#r=${r}`); await ready(page);
      out.rail[r] = await page.evaluate(({ RMIN, GRADE }) => {
        const R = window.townReview.rail, g = R.ground, bad = [];
        const onBridge = (x, z) => g(x, z, 1) > -4 || R.bridges.some(b => b.kind === 'rail' && Math.abs((x - b.at[0]) * b.dir[1] - (z - b.at[1]) * b.dir[0]) < 3 && Math.abs((x - b.at[0]) * b.dir[0] + (z - b.at[1]) * b.dir[1]) < b.len / 2 + 8); // the bridge, its approaches and the bank (item 4 checks those)
        let minR = Infinity, maxTurn = 0, maxGrade = 0, maxStation = 0, maxCross = 0, worst = {};
        for (const L of R.lines) for (const P of [L.pts, L.run].filter(Boolean)) {
          for (let i = 3; i < P.length - 3; i++) {
            const [a, b, c] = [P[i - 3], P[i], P[i + 3]], ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
            const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
            if (area2 > 1e-6) minR = Math.min(minR, ab * bc * ca / (2 * area2));
          }
          for (let i = 0; i < P.length; i++) {
            let j = i; while (j < P.length - 1 && Math.hypot(P[j][0] - P[i][0], P[j][1] - P[i][1]) < 6) j++;
            if (j <= i + 1) continue;
            const h0 = Math.atan2(P[i + 1][1] - P[i][1], P[i + 1][0] - P[i][0]), h1 = Math.atan2(P[j][1] - P[j - 1][1], P[j][0] - P[j - 1][0]);
            let d = Math.abs(h1 - h0); if (d > Math.PI) d = 2 * Math.PI - d; maxTurn = Math.max(maxTurn, d);
          }
        }
        // grade along each line over 5 m, off bridges and their ramps
        for (const L of R.lines) { const P = L.pts; let lo = Infinity, hi = -Infinity;
          for (let i = 0; i < P.length; i++) {
            const [x, z] = P[i]; if (onBridge(x, z)) continue;
            const h = g(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h);
            const t = [P[Math.min(P.length - 1, i + 1)][0] - P[Math.max(0, i - 1)][0], P[Math.min(P.length - 1, i + 1)][1] - P[Math.max(0, i - 1)][1]], tl = Math.hypot(...t) || 1;
            const cs = Math.abs(g(x - t[1] / tl * 1.6, z + t[0] / tl * 1.6) - g(x + t[1] / tl * 1.6, z - t[0] / tl * 1.6)) / 3.2; if (cs > maxCross) { maxCross = cs; worst.cross = [L.id, +x.toFixed(1), +z.toFixed(1)]; }
            const k = i + 5; if (k < P.length && !onBridge(...P[k])) { const gr = Math.abs(g(...P[k]) - h) / Math.hypot(P[k][0] - x, P[k][1] - z); if (gr > maxGrade) { maxGrade = gr; worst.grade = [L.id, +x.toFixed(1), +z.toFixed(1)]; } }
          }
          if (L.station) maxStation = Math.max(maxStation, hi - lo);
        }
        // true ends: a line end that no other rail line reaches
        const ends = R.lines.flatMap(L => [L.pts[0], L.pts.at(-1)].map(p => ({ p, id: L.id })));
        const near = (p, q, d = 0.6) => Math.hypot(p[0] - q[0], p[1] - q[1]) < d;
        const trueEnds = ends.filter(e => !R.lines.some(L => L.id !== e.id && L.pts.some(q => near(e.p, q))));
        for (const e of trueEnds) if (!R.bufferStops.some(b => near(b.at, e.p, 1))) bad.push(`${e.id}: true end at ${e.p.map(v => v.toFixed(1))} has no buffer stop`);
        for (const b of R.bufferStops) if (!trueEnds.some(e => near(b.at, e.p, 1))) bad.push(`${b.id}: buffer stop not at a true end`);
        // depot to depot: every line between stations has a run from one depot to another
        const depotOf = new Map(R.depots.filter(d => d.name === 'depot').map(d => [d.town, d]));
        const links = R.lines.filter(L => !L.station);
        for (const L of links) {
          const [ta, tb] = L.ends || [], da = depotOf.get(ta), db = depotOf.get(tb);
          if (!da || !db) { bad.push(`${L.id}: no depot at ${!da ? ta : tb}`); continue; }
          if (!L.run || Math.abs(L.run[0][0] - da.x) > 1 || Math.abs(L.run.at(-1)[0] - db.x) > 1) bad.push(`${L.id}: run does not go depot to depot`);
        }
        if (minR < RMIN) bad.push(`radius ${minR.toFixed(1)} m under ${RMIN}`);
        if (maxTurn > 6 / RMIN + 0.05) bad.push(`turn ${(maxTurn * 180 / Math.PI).toFixed(0)} deg in 6 m`);
        if (maxGrade > GRADE + 0.004) bad.push(`grade ${(maxGrade * 100).toFixed(2)}%`);
        if (maxStation > 0.06) bad.push(`station track not flat (${maxStation.toFixed(2)} m)`);
        if (maxCross > 0.03) bad.push(`bed cross slope ${(maxCross * 100).toFixed(1)}%`);
        return { lines: R.lines.length, links: links.length, stations: R.stations.length, depots: depotOf.size, bufferStops: R.bufferStops.length, trueEnds: trueEnds.length, switches: R.switches.length,
          minRadius: +minR.toFixed(1), maxTurnDeg6m: +(maxTurn * 180 / Math.PI).toFixed(1), maxGradePct: +(maxGrade * 100).toFixed(2), stationRise: +maxStation.toFixed(3), maxCrossPct: +(maxCross * 100).toFixed(2), worst, bad, pass: !bad.length && links.length > 0 };
      }, { RMIN: 23, GRADE: 0.02 });
    }
    await page.close();
  }
  if (parts.includes('fences')) {
    // Every fence run is closed, or each of its two ends meets a post on a building or a gate.
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.fences = {};
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/#r=${r}`); await ready(page);
      const runs = await page.evaluate(() => window.townReview.fences);
      const bad = runs.filter(f => !(f.closed && f.corners.length > 3 && f.corners[0].join() === f.corners.at(-1).join()) && !(f.ends.length === 2 && f.ends.every(e => ['building', 'gate'].includes(e))));
      // ... and holds something: a corral its horse (a 'corral horse' figure inside the run), a field its crops.
      const horses = await page.evaluate(() => { const out = []; window.townReview.scene.traverse(o => { if (o.name === 'corral horse') out.push([o.position.x, o.position.z]); }); return out; });
      const inside = (f, [x, z]) => { const xs = f.corners.map(c => c[0]), zs = f.corners.map(c => c[1]); return x > Math.min(...xs) && x < Math.max(...xs) && z > Math.min(...zs) && z < Math.max(...zs); };
      const empty = runs.filter(f => !f.holds || (f.holds === 'horse' && !horses.some(h => inside(f, h))));
      out.fences[r] = { runs: runs.length, closed: runs.filter(f => f.closed).length, withGate: runs.filter(f => f.gate).length, posts: runs.reduce((n, f) => n + f.posts, 0), holds: runs.map(f => f.holds), open: bad.map(f => f.id), empty: empty.map(f => f.id), pass: bad.length === 0 && empty.length === 0 };
    }
    await page.close();
  }
  // Near-side props are not evenly repeated: at most one freight wagon per town (two in the seat) and no two
  // neighboring groups of the same kind; the gaps between groups are reported (mean, spread).
  if (parts.includes('props')) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.props = {};
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/#r=${r}`); await ready(page);
      out.props[r] = await page.evaluate(() => {
        const S = window.townReview.S, byTown = {}; for (const g of S.built.props) (byTown[g.town] ||= []).push(g);
        let wagonsOver = [], same = 0; const gaps = [];
        for (const [t, list] of Object.entries(byTown)) {
          list.sort((a, b) => a.x - b.x);
          const w = list.filter(g => g.kind === 'freight').length; if (w > (t === 'seat' ? 2 : 1)) wagonsOver.push(t);
          for (let i = 1; i < list.length; i++) { gaps.push(list[i].x - list[i - 1].x - list[i - 1].w); if (list[i].kind === list[i - 1].kind) same++; }
        }
        const mean = gaps.reduce((a, b) => a + b, 0) / (gaps.length || 1), sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / (gaps.length || 1));
        return { groups: S.built.props.length, towns: Object.fromEntries(Object.entries(byTown).map(([t, l]) => [t, l.map(g => g.kind).join(' ')])), wagonsOver, sameKindNeighbors: same, gapMeanM: +mean.toFixed(1), gapSpread: +(sd / (mean || 1)).toFixed(2), pass: !wagonsOver.length && same === 0 };
      });
    }
    await page.close();
  }
  if (parts.includes('figures')) {
    // Cue color: no ambient figure or station effect carries the agent, work or needs-you cue color (any material
    // color or lit emissive within 60 of one, in 0-255 sRGB); every agent has its lit lens.
    // Out-of-view animation: sample each figure's clip clock twice, 1 s apart, with an independent frustum test;
    // a figure whose clock moved while out of view fails. Also counts in-view figures that did not move (frozen).
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.figures = {};
    for (const [r, hash] of [['ada', '#r=ada&x=100&z=40&k=1.12'], ['dialpad', '#r=dialpad'], ['tools', '#r=tools']]) {
      await page.goto('about:blank'); await page.goto(`${base}/town/${hash}`); await ready(page); await settled(page); await page.waitForTimeout(1500);
      const sample = () => page.evaluate(async () => {
        const T = await import('/town/vendor/three/three.module.js'), { figures, cam } = window.townReview, c = cam.camera;
        const fr = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)), v = new T.Vector3();
        return [...figures.all].map((f, i) => { f.root.getWorldPosition(v); let vis = true; for (let p = f.root; p; p = p.parent) if (!p.visible) vis = false; return { i, kind: f.kind, agent: f.agent, time: f.mixer.time, inView: vis && fr.intersectsSphere(new T.Sphere(v.clone().setY(v.y + 0.9), f.radius)) }; });
      });
      const a = await sample(); await page.waitForTimeout(1000); const b = await sample();
      const moved = b.filter((x, i) => a[i] && x.time !== a[i].time), outMoved = moved.filter((x, i) => !x.inView && !a[x.i]?.inView);
      const frozen = b.filter(x => x.inView && a[x.i]?.inView && x.time === a[x.i].time);
      const cue = await page.evaluate(async () => {
        const T = await import('/town/vendor/three/three.module.js'), cues = ['#12dcce', '#ffcf05', '#fa4b15'].map(h => new T.Color(h)), hits = [], agentsLit = { agents: 0, lit: 0 };
        const near = col => { const a = col.clone().convertLinearToSRGB(); return cues.some(q => Math.hypot(a.r - q.r, a.g - q.g, a.b - q.b) * 255 < 60); };
        for (const f of window.townReview.figures.all) {
          let lit = false;
          f.root.traverse(o => { if (!o.isMesh) return; for (const m of [o.material].flat()) {
            const emissive = m.emissive && m.emissiveIntensity > 0 && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.01 && near(m.emissive);
            if (m.name === 'agentPresent:lit' && emissive) lit = true;
            if (!f.agent && ((m.color && near(m.color)) || emissive)) hits.push(`${f.kind}:${f.root.name}:${m.name}`);
          } });
          if (f.agent) { agentsLit.agents++; if (lit) agentsLit.lit++; }
        }
        // Station effects drawn in code (sparks, door leaves) are ambient too.
        window.townReview.scene.traverse(o => { if (!o.userData.ambient) return; for (const m of [o.material].flat()) if (m?.color && near(m.color)) hits.push(`effect:${o.type}:${m.type}`); });
        return { ambientWithCue: hits.length, hits: hits.slice(0, 5), ...agentsLit };
      });
      out.figures[r] = { total: b.length, inView: b.filter(x => x.inView).length, animatedInView: moved.filter(x => x.inView).length, animatedOutOfView: outMoved.length, frozenInView: frozen.length,
        people: b.filter(x => x.kind === 'worker').length, horses: b.filter(x => x.kind === 'draft-horse').length, ...cue, pass: outMoved.length === 0 && cue.ambientWithCue === 0 && cue.lit === cue.agents && frozen.length === 0 };
    }
    await page.close();
  }
  // Reduced motion: an arriving agent fades in at its lot (opacity passes through the middle over several frames,
  // not a pop), a message's train or coach is never drawn, and no figure clip advances. Before this round the
  // agent popped in (0 fade frames) and the vehicle showed for a frame at the trip's end.
  if (parts.includes('reduced')) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${base}/town/#r=ada`); await ready(page); await settled(page); await page.waitForTimeout(800);
    out.reduced = await page.evaluate(() => new Promise(res => {
      const { S } = window.townReview, L = S.layout, towns = L.towns.filter(t => t.kind === 'town');
      const e = towns[0].effort, far = towns.at(-1).effort, figs = () => { const o = []; S.built.figures && window.townReview.scene.traverse(m => { if (m.isSkinnedMesh) for (const x of [m.material].flat()) if (x.transparent && x.opacity < 1) o.push(x.opacity); }); return o; };
      S.built.movers.syncRuns([{ id: 'reduced-check-run', effortId: e.id, status: 'running' }]);
      S.built.movers.syncMessages([{ id: 'reduced-check-msg', from: 'seat', to: far.id }]);
      const t0 = performance.now(); let fadeFrames = 0, firstOpacity = null, tripsShownMax = 0, moving = 0, animatedMax = 0;
      (function f() {
        const o = figs(); if (o.length) { fadeFrames++; if (firstOpacity == null) firstOpacity = Math.min(...o); }
        const c = S.built.movers.counts(); tripsShownMax = Math.max(tripsShownMax, c.tripsShown); moving = Math.max(moving, c.moving);
        animatedMax = Math.max(animatedMax, S.built.figures.stats?.animated || 0);
        if (performance.now() - t0 < 2500) requestAnimationFrame(f);
        else res({ fadeFrames, firstOpacity: firstOpacity == null ? null : +firstOpacity.toFixed(2), tripsShownMax, tripsStarted: moving, animatedFiguresMax: animatedMax });
      })();
    }));
    out.reduced.pass = out.reduced.fadeFrames >= 5 && out.reduced.firstOpacity < 0.5 && out.reduced.tripsShownMax === 0 && out.reduced.animatedFiguresMax === 0;
    await page.close();
  }
  if (parts.includes('frames')) {
    out.frames = [];
    for (const [w, h, dpr] of [[1440, 900, 2], [1440, 900, 1], [2560, 1600, 1]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
      const page = await ctx.newPage();
      // FRAMES_HASH starts the pan elsewhere, e.g. at a region edge where the stand trees are full models.
      await page.goto(`${base}/town/${process.env.FRAMES_HASH || '#r=ada'}`); await ready(page); await settled(page); await page.waitForTimeout(1500);
      const r = await page.evaluate(() => new Promise(res => {
        const { S, cam, renderer } = window.townReview, c0 = [cam.focus.x, cam.focus.z];
        S.frameTimes = []; const t0 = performance.now();
        (function f(now) {
          const t = (now - t0) / 1000;
          cam.pan(Math.sin(t * 0.7) * 9, Math.cos(t * 0.45) * 6);
          cam.setZoom(1.015 + 0.105 * Math.sin(t * 1.3));
          if (t < 10) requestAnimationFrame(f);
          else { const ft = S.frameTimes.slice(1); S.frameTimes = null; ft.sort((a, b) => a - b); const q = p => ft[Math.min(ft.length - 1, Math.floor(p * ft.length))]; res({ frames: ft.length, meanMs: ft.reduce((a, b) => a + b, 0) / ft.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: ft[ft.length - 1], over20ms: ft.filter(x => x > 20).length, pixelRatio: renderer.getPixelRatio(), drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, panned: Math.hypot(cam.focus.x - c0[0], cam.focus.z - c0[1]), chunkStepMaxMs: Object.fromEntries(Object.entries(S.terrain.country.stats.stepMs).map(([k, v]) => [k, +v.toFixed(1)])), chunksBuilt: S.terrain.country.stats.built, nearTrees: S.terrain.trees?.stats.near, nearTreeTriangles: S.terrain.trees?.stats.nearTriangles }); }
        })(t0);
      }));
      out.frames.push({ viewport: `${w}x${h}@${dpr}x`, ...r });
      await ctx.close();
    }
  }
  if (parts.includes('clicks')) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${base}/town/?follow=1#r=ada`); await ready(page);
    // A building on screen: the first pick with an effort whose box center projects inside the view.
    const target = async () => page.evaluate(() => {
      const { picks, cam } = window.townReview, V = cam.focus.constructor;
      for (const p of picks) { if (!p.efforts.length) continue; const v = new V((p.box[0] + p.box[3]) / 2, p.box[4] - 0.3, (p.box[2] + p.box[5]) / 2).project(cam.camera); const x = (v.x + 1) * innerWidth / 2, y = (1 - v.y) * innerHeight / 2; if (x > 300 && x < innerWidth - 300 && y > 150 && y < innerHeight - 250) { const e = window.townReview.S.snap.efforts.find(e => e.id === p.efforts[0]); return { x, y, effort: e.id, card: e.cardId }; } }
      return null;
    });
    await page.evaluate(() => { const t = window.townReview.S.layout.towns.find(t => t.id === 'ada-byron'); window.townReview.cam.centerOn((t.origin[0] + 10) * 3, (t.origin[1] + 11) * 3, 0); window.townReview.cam.setZoom(1.05); }); await page.waitForTimeout(100);
    const t = await target(); if (!t) throw new Error('no building on screen to click');
    const viewBefore = await page.evaluate(() => ({ x: +window.townReview.cam.focus.x.toFixed(1), z: +window.townReview.cam.focus.z.toFixed(1), k: +window.townReview.cam.k.toFixed(3) }));
    const res = { target: t, viewBefore };
    // Cmd click: a new tab with the card; this tab stays.
    const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null), page.mouse.move(t.x, t.y).then(() => page.keyboard.down('Meta')).then(() => page.mouse.down()).then(() => page.mouse.up()).then(() => page.keyboard.up('Meta'))]);
    res.cmdClick = { newTab: !!popup, newTabUrl: popup ? popup.url() : null, thisTabUrl: page.url() };
    if (popup) await popup.close();
    // Plain click: same tab, the card's link; Back returns to the same view.
    await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/town'), { timeout: 8000 }), page.mouse.click(t.x, t.y)]);
    res.plainClick = { url: page.url() };
    await page.goBack(); await ready(page);
    res.afterBack = { url: page.url(), view: await page.evaluate(() => ({ x: +window.townReview.cam.focus.x.toFixed(1), z: +window.townReview.cam.focus.z.toFixed(1), k: +window.townReview.cam.k.toFixed(3) })) };
    // A telegram's button opens the decision card.
    const tg = await page.evaluate(() => { const tg = window.townReview.telegrams[0], p = tg.point; window.townReview.cam.centerOn(p.x, p.z, 0); return tg.effortId; });
    await page.waitForTimeout(300);
    await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/town'), { timeout: 8000 }), page.click(`button.telegram-target[data-effort-id="${tg}"]`)]);
    res.telegramClick = { effort: tg, url: page.url() };
    out.clicks = res;
    await ctx.close();
  }
} finally { clearTimeout(kill); await browser.close(); }
const file = process.env.OUT || new URL('./check-3d-results.json', import.meta.url).pathname;
writeFileSync(file, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
