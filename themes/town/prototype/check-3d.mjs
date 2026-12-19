// Hidden headless checks for the 3D /town page: terrain load time (cold and cached), scene clearance per
// region, camera angles and limits, telegram size and motion, frame times during pan and zoom, and card clicks.
// One browser, hard timeout, closed in finally. Usage: node check-3d.mjs [port] [part,...]
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { judge, reportJudgement, KNOWN_3D } from './check-verdict.mjs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4191', parts = (process.argv[3] || 'load,camera,plotfit,world,telegram,reduced,frames,clicks,fences,props,figures,models,rail,bridges,crossings,grading,shadow,walkers').split(',');
const base = `http://127.0.0.1:${port}`;
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close(); process.exit(2); }, Number(process.env.CHECK3D_TIMEOUT_MS || 420000));
const out = {};
const ready = page => page.waitForFunction(() => window.townReview?.ready, null, { timeout: 90000 });
// The country past the near ring builds over the first frames after load; frame and view checks wait for it.
const settled = page => page.waitForFunction(() => !(window.townReview.S.terrain?.country?.todo > 0), null, { timeout: Number(process.env.CHECK3D_SETTLE_MS || 30000) }); // raise on a busy machine
const errorsOf = page => { const e = []; page.on('pageerror', x => e.push(x.message)); page.on('console', m => { if (m.type() === 'error') e.push(m.text()); }); return e; };
try {
  if (parts.includes('load')) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage(), errors = errorsOf(page);
    out.gpu = await (async () => { await page.goto(`${base}/town/region.html`); await ready(page); return page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl'), x = gl.getExtension('WEBGL_debug_renderer_info'); return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'n/a'; }); })();
    // Fresh cache for the cold numbers.
    await page.evaluate(() => new Promise(r => { const q = indexedDB.deleteDatabase('town-terrain'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
    out.load = [];
    for (const r of ['ada', 'dialpad', 'tools']) {
      const row = { region: r };
      for (const pass of ['cold', 'warm']) {
        await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page);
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
    await page.goto(`${base}/town/region.html#r=ada`); await ready(page);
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
  // At default zoom one whole plot (the seat's site, SITE_U x SITE_V tiles from the page's own engine) fits on screen with country around it: every corner at least
  // 24 px inside and the plot under half the screen. Measured again at full zoom-in, which is about the old framing
  // and must not fit.
  if (parts.includes('plotfit')) {
    out.plotfit = [];
    for (const [width, height] of [[1440, 900], [2560, 1440]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(`${base}/town/region.html#r=ada`); await ready(page);
      const measure = () => page.evaluate(async () => {
        const { TILE_M: TM, SITE_U: SU, SITE_V: SV } = await import(new URL('engine/region.js', location.href).href);
        const R = window.townReview, c = R.cam.camera, L = R.S.layout, seat = L.all.find(t => t.kind === 'seat') || L.all[0];
        const g = R.S.terrain.ground.ground, [u0, v0] = seat.origin, V = c.position.constructor, w = innerWidth, h = innerHeight;
        c.updateMatrixWorld(); c.updateProjectionMatrix();
        const pts = [[u0, v0], [u0 + SU, v0], [u0 + SU, v0 + SV], [u0, v0 + SV]].map(([u, v]) => { const x = u * TM, z = v * TM, p = new V(x, g(x, z), z).project(c); return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h]; });
        let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % 4]; a += x1 * y2 - x2 * y1; }
        const margin = Math.round(Math.min(...pts.flatMap(([x, y]) => [x, y, w - x, h - y]))), share = +(Math.abs(a) / 2 / (w * h)).toFixed(3);
        return { zoom: +R.cam.k.toFixed(2), distance: +R.cam.distance.toFixed(1), plotM: [SU * TM, SV * TM], minMarginPx: margin, plotShareOfScreen: share, fits: margin >= 24 && share <= 0.5 };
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
    await page.goto(`${base}/town/region.html#r=ada`); await ready(page); await settled(page); await page.waitForTimeout(1500);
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
    await page.goto(`${base}/town/region.html#r=ada`); await ready(page);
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
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page);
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
        // Gray boxes drawn as finished buildings, recorded where they are drawn (blocks and the seat included);
        // cabins and homesteads have no model in the kit yet, so they are listed apart.
        const standIns = (sf.standIns || []).filter(id => !/:cabin$/.test(id)), cabins = (sf.standIns || []).length - standIns.length;
        // Independent of that list: every merged block and every seat institution is always built, so its pick
        // must carry a model (round 5 drew blocks, and the town hall and courthouse below city, as gray boxes).
        const bareBuilt = (window.townReview.picks || []).filter(p => (/:m\d+$/.test(p.id) || p.institution) && !p.info?.model).map(p => p.id);
        return { models: sf.count, kinds: names.length, names, misses: sf.misses, standIns, bareBuilt, cabins, maxScaleError: Math.max(0, ...scales.map(v => Math.abs(v - 1))), bad, drawCalls: sf.drawCalls, loadMs: sf.ms,
          frontagePx: widths.length ? { n: widths.length, meanPx: +(widths.reduce((a, x) => a + x.px, 0) / widths.length).toFixed(1), meanM: +(widths.reduce((a, x) => a + x.m, 0) / widths.length).toFixed(2) } : null,
          pass: sf.count > 0 && !sf.misses.length && !standIns.length && !bareBuilt.length && !bad.length && Math.max(0, ...scales.map(v => Math.abs(v - 1))) < 1e-6 };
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
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page);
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
        // grade along each line over 5 m on the rails as drawn, off bridges and their ramps; the bed's cross slope on
        // the ground beside it, except under a level crossing's planks (the crossings part measures those)
        const y = R.railY || ((x, z) => g(x, z));
        const planked = (x, z) => (R.levels || []).some(c => { const dx = x - c.at[0], dz = z - c.at[1]; return Math.abs(dx * c.railDir[0] + dz * c.railDir[1]) < c.len / 2 + 1.5 && Math.abs(-dx * c.railDir[1] + dz * c.railDir[0]) < 3; });
        for (const L of R.lines) { const P = L.pts; let lo = Infinity, hi = -Infinity;
          for (let i = 0; i < P.length; i++) {
            const [x, z] = P[i]; if (onBridge(x, z)) continue;
            const h = y(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h);
            const t = [P[Math.min(P.length - 1, i + 1)][0] - P[Math.max(0, i - 1)][0], P[Math.min(P.length - 1, i + 1)][1] - P[Math.max(0, i - 1)][1]], tl = Math.hypot(...t) || 1;
            const cs = planked(x, z) ? 0 : Math.abs(g(x - t[1] / tl * 1.6, z + t[0] / tl * 1.6) - g(x + t[1] / tl * 1.6, z - t[0] / tl * 1.6)) / 3.2; if (cs > maxCross) { maxCross = cs; worst.cross = [L.id, +x.toFixed(1), +z.toFixed(1)]; }
            const k = i + 5; if (k < P.length && !onBridge(...P[k])) { const gr = Math.abs(y(...P[k]) - h) / Math.hypot(P[k][0] - x, P[k][1] - z); if (gr > maxGrade) { maxGrade = gr; worst.grade = [L.id, +x.toFixed(1), +z.toFixed(1)]; } }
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
      }, { RMIN: 21, GRADE: 0.02 }); // RAIL_R 22 less 1 m (24 and 23 before round 6)
    }
    await page.close();
  }
  if (parts.includes('bridges')) {
    // Bridges (Joshua's round 3 item 4), measured on what is drawn: the surface along each bridged road or rail is the
    // highest of the ground and any piece under a ray cast down its centerline (deck, ramp, bed; ties and rails left
    // out). Each crossing: angle off perpendicular to the river; the deck over the water level (spread) and at bank
    // height or above (the dry ground where the bank stops falling toward the water, 3 m from the water's edge); and
    // the deepest dip along the line within 12 m of the banks: on each side, from the deck outward, how far a point
    // sits below both the deck and the surface farther out (a road that sags toward the water and climbs back onto the
    // deck, or a step down off the deck end). A valley (both sides climbing away) is fine; valleyTrough reports it.
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.bridges = {};
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page);
      out.bridges[r] = await page.evaluate(async ({ TOL, DIP }) => {
        const T = await import('/town/vendor/three/three.module.js'), WATER = (await import('/town/engine/terrain-gen.js')).WATER_LEVEL;
        const TR = window.townReview, g = TR.rail.ground, net = TR.rail.network, bad = [], rows = [];
        const targets = []; TR.S.built.group.traverse(o => { if (o.isMesh && !o.isInstancedMesh && !/^(Rails|Rail ties)$/.test(o.name)) targets.push(o); });
        const ray = new T.Raycaster(), down = new T.Vector3(0, -1, 0);
        const surf = (x, z) => { ray.set(new T.Vector3(x, 60, z), down); const h = ray.intersectObjects(targets, false)[0]; return Math.max(g(x, z), h ? h.point.y : -99); };
        const tan = (P, i, k) => { const a = P[Math.max(0, i - k)], b = P[Math.min(P.length - 1, i + k)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
        for (const c of net.crossings.filter(c => c.kind !== 'ford')) {
          const L = net.lines.find(l => l.id === c.line), R = net.lines.find(l => l.id === c.river);
          // the crossing on the drawn line and river
          let hit = null;
          for (let i = 1; i < L.pts.length && !hit; i++) for (let j = 1; j < R.pts.length && !hit; j++) {
            const [p, p2] = [L.pts[i - 1], L.pts[i]], [q, q2] = [R.pts[j - 1], R.pts[j]], rr = [p2[0] - p[0], p2[1] - p[1]], ss = [q2[0] - q[0], q2[1] - q[1]], den = rr[0] * ss[1] - rr[1] * ss[0];
            if (Math.abs(den) < 1e-9) continue;
            const t = ((q[0] - p[0]) * ss[1] - (q[1] - p[1]) * ss[0]) / den, w = ((q[0] - p[0]) * rr[1] - (q[1] - p[1]) * rr[0]) / den;
            if (t >= 0 && t < 1 && w >= 0 && w < 1) hit = { i, j };
          }
          if (!hit) { bad.push(`${c.id}: line does not cross its river`); continue; }
          const rail = c.kind === 'rail', rails = net.lines.filter(l => l.kind === 'rail').flatMap(l => l.pts);
          const tl = tan(L.pts, hit.i, 3), tr = tan(R.pts, hit.j, 2), off = Math.abs(90 - Math.acos(Math.min(1, Math.abs(tl[0] * tr[0] + tl[1] * tr[1]))) * 180 / Math.PI);
          // walk the line both ways: wet (over water), then out to the dry bank (3 m from the edge), then 12 m on
          const prof = []; let bank = [null, null];
          for (const dir of [-1, 1]) { let dry = null;
            for (let k = hit.i + (dir < 0 ? -1 : 0), n = 0; k >= 0 && k < L.pts.length && n < 60; k += dir, n++) {
              const [x, z] = L.pts[k], d = g(x, z, 1); if (dry === null && d <= -3) dry = n;
              // the approach ends 12 m past the dry bank, or where the line meets a rail bed (a level crossing)
              if (dry !== null && (n > dry + 12 || (!rail && rails.some(q => Math.hypot(q[0] - x, q[1] - z) < 3.2)))) break;
              prof.push({ k, x, z, d, s: surf(x, z) }); if (dry === n) bank[dir < 0 ? 0 : 1] = g(x, z);
            } }
          prof.sort((a, b) => a.k - b.k);
          const wet = prof.filter(p => p.d > 0), deck = wet.map(p => p.s), spread = deck.length ? Math.max(...deck) - Math.min(...deck) : 0;
          const bankTop = Math.max(...bank.filter(v => v !== null)), deckLow = deck.length ? Math.min(...deck) : NaN;
          // dip: how far the approach drops below the deck before it (a road sagging toward the water, a step down off
          // the deck). The valley itself is fine (the hills stay): valleyTrough is reported, not judged.
          let dip = 0, dipAt = null, trough = 0;
          // per side, from the deck outward: a point below both the deck and something farther out on its side
          const iw = prof.findIndex(p => p.d > 0), jw = prof.length - 1 - [...prof].reverse().findIndex(p => p.d > 0);
          for (const side of [prof.slice(0, iw).reverse(), prof.slice(jw + 1)]) for (let q = 0; q < side.length; q++) {
            const far = Math.max(-Infinity, ...side.slice(q + 1).map(p => p.s)), dd = Math.min(deckLow, far) - side[q].s;
            if (dd > dip) { dip = dd; dipAt = [+side[q].x.toFixed(1), +side[q].z.toFixed(1)]; }
          }
          for (let q = 1; q < prof.length - 1; q++) trough = Math.max(trough, Math.min(Math.max(...prof.slice(0, q).map(p => p.s)), Math.max(...prof.slice(q + 1).map(p => p.s))) - prof[q].s);
          const row = { id: c.id, kind: c.kind, offPerpendicularDeg: +off.toFixed(1), deckSpread: +spread.toFixed(3), deckOverBank: +(deckLow - bankTop).toFixed(2), maxDip: +dip.toFixed(2), dipAt, valleyTrough: +trough.toFixed(2) };
          rows.push(row);
          // Road deck shape (round 6 B1) and approaches (B3), measured on what is drawn. Across the deck at five
          // stations over the water: its width (a run of hits at deck level, railing posts on its edges included),
          // its center against the road's line, and a railing (hits 0.6 m over the deck) on each side. Under it: the
          // supports met by level rays along the deck's axis between water and deck, and the gaps between them. At
          // each end: the ground from the deck end down to the water (spill slope) and across the approach beyond
          // the road's graded flat (side slope), steepest over 1 m.
          if (!rail && wet.length) {
            const P = L.pts, ka = wet[0].k, kb = wet.at(-1).k, A = P[ka], B = P[kb], al = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, ux = (B[0] - A[0]) / al, uz = (B[1] - A[1]) / al;
            const hitAt = (x, z) => { ray.set(new T.Vector3(x, 60, z), down); const h = ray.intersectObjects(targets, false)[0]; return h ? h.point.y : -99; };
            const widths = [], centers = [], railSides = [];
            let deckY = -99;
            for (const f of [0.2, 0.35, 0.5, 0.65, 0.8]) {
              const kk = Math.round(ka + (kb - ka) * f), [sx, sz] = P[kk], t = tan(P, kk, 2), nx = -t[1], nz = t[0], yc = hitAt(sx, sz); deckY = Math.max(deckY, yc);
              const prof = []; for (let o = -4; o <= 4.0001; o += 0.05) prof.push([o, hitAt(sx + nx * o, sz + nz * o)]);
              const on = y => Math.abs(y - yc) < 0.12 || y > yc + 0.3, mid = prof.findIndex(p => Math.abs(p[0]) < 0.026);
              let lo = mid, hi = mid; while (lo > 0 && on(prof[lo - 1][1])) lo--; while (hi < prof.length - 1 && on(prof[hi + 1][1])) hi++;
              widths.push(prof[hi][0] - prof[lo][0]); centers.push((prof[hi][0] + prof[lo][0]) / 2);
              railSides.push([prof.some(p => p[0] < 0 && p[1] > yc + 0.6), prof.some(p => p[0] > 0 && p[1] > yc + 0.6)]);
            }
            // supports: level rays along the axis, from 4 m before the first wet point, at the deck's middle and edges
            const along = []; const y = (deckY + Math.max(-0.34, Math.min(...wet.map(p => g(p.x, p.z))))) / 2, nx = -uz, nz = ux;
            for (const o of [-1.5, -1, 0, 1, 1.5]) { ray.set(new T.Vector3(A[0] - ux * 4 + nx * o, y, A[1] - uz * 4 + nz * o), new T.Vector3(ux, 0, uz)); ray.far = al + 8; for (const h of ray.intersectObjects(targets, false)) along.push((h.point.x - A[0]) * ux + (h.point.z - A[1]) * uz); }
            ray.far = Infinity;
            along.sort((a, b) => a - b); const sup = []; for (const a of along) if (!sup.length || a - sup.at(-1) > 0.5) sup.push(a);
            const gaps = sup.slice(1).map((a, i) => a - sup[i]);
            // ends: walk the line out from the water to the first point with no deck over it
            const spill = [], side = [];
            for (const [end_i, k0, dir] of [[0, ka, -1], [1, kb, 1]]) {
              let k = k0; while (k > 0 && k < P.length - 1 && hitAt(...P[k]) > g(...P[k]) + 0.05) k += dir;
              // spill slope: ground under the deck toward the water, over 0.5 m steps along the line, from past the
              // abutment (the scene's own depth for it where it gives one: a wall abutment holds a pad's or a rail
              // bed's edge; else 1 m past the deck end) to 0.75 m short of the water's edge (the shore's own lip,
              // half a terrain cell, as along the rest of the river)
              const end = c.ends?.[end_i] || P[k], skip = c.abutDepth?.[end_i] ?? 1, back = [-dir * ux, -dir * uz];
              let sMax = 0, prev = null;
              for (let t = skip; t < 30; t += 0.5) { const x = end[0] + back[0] * t, z = end[1] + back[1] * t; if (g(x, z, 1) > -0.75 || g(x, z) < WATER + 0.05) break; const h = g(x, z); if (prev !== null) sMax = Math.max(sMax, Math.abs(h - prev) / 0.5); prev = h; }
              spill.push(sMax);
              // side slope: across the approach 2, 5 and 8 m past the deck end, from 3 m out (past the flat) to 9 m,
              // 1 in 2 at most (the approaches are graded at 1 in 3; natural ground beside them may be steeper)
              let xMax = 0, xAt = null;
              for (const m of [2, 5, 8]) { const q = Math.max(0, Math.min(P.length - 1, k + dir * m)), t = tan(P, q, 2), [px, pz] = P[q];
                if (rails.some(r => Math.hypot(r[0] - px, r[1] - pz) < 9)) continue; // a rail bed beside the approach grades its own ground
                for (const sd of [-1, 1]) for (let o = 3; o < 9; o += 1) { const h0 = g(px - t[1] * sd * o, pz + t[0] * sd * o), h1 = g(px - t[1] * sd * (o + 1), pz + t[0] * sd * (o + 1)); if (Math.abs(h1 - h0) > xMax) { xMax = Math.abs(h1 - h0); xAt = [m, sd * o, +(px - t[1] * sd * o).toFixed(1), +(pz + t[0] * sd * o).toFixed(1)]; } } }
              side.push(xMax); (row.sideAt ||= []).push(xAt);
            }
            Object.assign(row, { deckWidth: [+Math.min(...widths).toFixed(2), +Math.max(...widths).toFixed(2)], centerOff: +Math.max(...centers.map(Math.abs)).toFixed(2), railBothSides: railSides.every(([a, b]) => a && b),
              supports: sup.length, gapRange: gaps.length ? [+Math.min(...gaps).toFixed(2), +Math.max(...gaps).toFixed(2)] : null, spillSlope: spill.map(v => +v.toFixed(2)), sideSlope: side.map(v => +v.toFixed(2)) });
            if (Math.max(...widths) - Math.min(...widths) > 0.1) bad.push(`${c.id}: deck width ${row.deckWidth.join(' to ')} m`);
            if (row.centerOff > 0.15) bad.push(`${c.id}: deck ${row.centerOff} m off the road's center`);
            if (!row.railBothSides) bad.push(`${c.id}: railing missing on a side`);
            if (gaps.length < 2 || Math.max(...gaps) - Math.min(...gaps) > 0.3 || Math.max(...gaps) > 3.2) bad.push(`${c.id}: supports ${sup.length}, gaps ${row.gapRange?.join(' to ')} m`);
            if (Math.max(...spill) > 0.55) bad.push(`${c.id}: spill slope ${Math.max(...spill).toFixed(2)} under a deck end`);
            if (Math.max(...side) > 0.5) bad.push(`${c.id}: approach side slope ${Math.max(...side).toFixed(2)}`);
          }
          if (off > TOL) bad.push(`${c.id}: ${off.toFixed(0)} deg off perpendicular`);
          if (spread > 0.08) bad.push(`${c.id}: deck not level (${spread.toFixed(2)} m)`);
          if (!(deckLow >= bankTop - 0.02)) bad.push(`${c.id}: deck ${(bankTop - deckLow).toFixed(2)} m under bank height`);
          if (dip > DIP) bad.push(`${c.id}: dips ${dip.toFixed(2)} m at ${dipAt}`);
        }
        return { bridges: rows.length, rows, bad, pass: !bad.length && rows.length > 0 };
      }, { TOL: 15, DIP: 0.1 });
    }
    await page.close();
  }
  if (parts.includes('crossings')) {
    // Level crossings (Joshua's round 6 item B4), found here from the lines (a road, trail or track crossing a rail;
    // lines within 4 m of each other on one rail share one crossing) and measured on what is drawn. Planks: along the
    // route across the rail, every 0.1 m within 1.6 m of the rail's center (outside the flangeways, 0.62 to 0.82 m),
    // the surface stands within 0.03 m of the rail heads. Approach: the ground just past the planks' outer edge (2.6 m
    // from the rail's center) is within 0.08 m of it and climbs to it no steeper than 10% over the next 8 m.
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.crossings = {};
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page);
      out.crossings[r] = await page.evaluate(async () => {
        const T = await import('/town/vendor/three/three.module.js');
        const TR = window.townReview, g = TR.rail.ground, net = TR.rail.network, bad = [], rows = [];
        const targets = []; TR.S.built.group.traverse(o => { if (o.isMesh && !o.isInstancedMesh) targets.push(o); });
        const ray = new T.Raycaster(), down = new T.Vector3(0, -1, 0), surf = (x, z) => { ray.set(new T.Vector3(x, 60, z), down); const h = ray.intersectObjects(targets, false)[0]; return Math.max(g(x, z), h ? h.point.y : -99); };
        const dir = (P, i) => { const a = P[Math.max(0, i - 3)], b = P[Math.min(P.length - 1, i + 3)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
        const found = [];
        for (const L of net.lines.filter(l => ['road', 'trail', 'track'].includes(l.kind))) for (const R of net.lines.filter(l => l.kind === 'rail')) for (let i = 1; i < L.pts.length; i++) for (let j = 1; j < R.pts.length; j++) {
          const [p, p2] = [L.pts[i - 1], L.pts[i]], [q, q2] = [R.pts[j - 1], R.pts[j]], a = [p2[0] - p[0], p2[1] - p[1]], b = [q2[0] - q[0], q2[1] - q[1]], den = a[0] * b[1] - a[1] * b[0];
          if (Math.abs(den) < 1e-9) continue;
          const t = ((q[0] - p[0]) * b[1] - (q[1] - p[1]) * b[0]) / den, w = ((q[0] - p[0]) * a[1] - (q[1] - p[1]) * a[0]) / den;
          if (t < 0 || t >= 1 || w < 0 || w >= 1) continue;
          const at = [p[0] + t * a[0], p[1] + t * a[1]];
          if (found.some(f => f.rail === R.id && Math.hypot(f.at[0] - at[0], f.at[1] - at[1]) < 4)) continue;
          found.push({ line: L.id, rail: R.id, at, u: dir(L.pts, i), rd: dir(R.pts, j) });
        }
        for (const c of found) {
          const [ux, uz] = c.u, nx = -c.rd[1], nz = c.rd[0], sin = Math.max(0.3, Math.abs(ux * nx + uz * nz)), pt = s => [c.at[0] + ux * s, c.at[1] + uz * s], perp = s => Math.abs(s * (ux * nx + uz * nz));
          // the rail heads: the lower of the two (where a switch overlaps two lines, the planks meet the line they cross)
          const head = Math.min(surf(c.at[0] + nx * 0.72, c.at[1] + nz * 0.72), surf(c.at[0] - nx * 0.72, c.at[1] - nz * 0.72));
          let n = 0, flush = 0, worst = 0;
          for (let s = -1.6 / sin; s <= 1.6 / sin + 1e-6; s += 0.1) { const d = perp(s); if (d > 0.6 && d < 0.84) continue; n++; const off = Math.abs(surf(...pt(s)) - head); worst = Math.max(worst, off); if (off <= 0.03) flush++; }
          const edge = [], grade = [];
          for (const sg of [-1, 1]) {
            // on the drawn surface: a bridge deck that starts at the crossing is road too
            const s0 = sg * 2.7 / sin; edge.push(Math.abs(surf(...pt(s0)) - head));
            let gMax = 0; for (let k = 0; k < 16; k++) { const a = pt(s0 + sg * k * 0.5), b = pt(s0 + sg * (k + 1) * 0.5); gMax = Math.max(gMax, Math.abs(surf(...b) - surf(...a)) / 0.5); } grade.push(gMax);
          }
          const row = { line: c.line, rail: c.rail, at: c.at.map(v => +v.toFixed(1)), flushShare: +(flush / n).toFixed(2), worstOff: +worst.toFixed(3), edgeStep: edge.map(v => +v.toFixed(2)), approachGrade: grade.map(v => +v.toFixed(3)) };
          rows.push(row);
          if (flush / n < 0.95) bad.push(`${c.line} x ${c.rail}: ${(100 * flush / n).toFixed(0)}% of the crossing flush with the rail heads`);
          if (Math.max(...edge) > 0.08) bad.push(`${c.line} x ${c.rail}: ground ${Math.max(...edge).toFixed(2)} m off the planks' edge`);
          if (Math.max(...grade) > 0.1) bad.push(`${c.line} x ${c.rail}: approach grade ${(100 * Math.max(...grade)).toFixed(0)}%`);
        }
        return { crossings: rows.length, rows, bad, pass: !bad.length };
      });
    }
    await page.close();
  }
  if (parts.includes('grading')) {
    // Grading (Joshua's round 3 item 5): level ground under everything built (rise across each building's footprint,
    // the depot's included), roads on graded beds (grade over 5 m and cross slope, off the water and bridges and away
    // from the rail, where the rail's bed wins), every boardwalk end at a step, a crossing or a building, and every
    // street end at another route.
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.grading = {};
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page);
      out.grading[r] = await page.evaluate(({ RISE, GRADE, CROSS }) => {
        const TR = window.townReview, g = TR.rail.ground, net = TR.rail.network, kit = TR.S.storefrontKit, bad = [];
        const rise = (x0, z0, x1, z1) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) { const h = g(x0 + (x1 - x0) * i / 6, z0 + (z1 - z0) * j / 6); lo = Math.min(lo, h); hi = Math.max(hi, h); } return hi - lo; };
        // buildings: storefront lots, other picked buildings, the depot
        const feet = [];
        for (const p of TR.storefronts.placements) {
          if (p.lot) feet.push([p.id, ...p.lot]);
          else if (p.kind === 'depot' && kit[p.name]) { const b = kit[p.name].box; feet.push([p.id, p.x + b.min.x, p.z + b.min.z, p.x + b.max.x, p.z + b.max.z]); }
        }
        for (const p of TR.walks.picks) if (p.town && !p.digging && !feet.some(f => f[0] === p.id)) feet.push([p.id, p.box[0], p.box[2], p.box[3], p.box[5]]);
        let worstB = 0, worstBAt = null;
        for (const [id, x0, z0, x1, z1] of feet) { const v = rise(x0, z0, x1, z1); if (v > worstB) { worstB = v; worstBAt = id; } if (v > RISE) bad.push(`${id}: ground rises ${v.toFixed(2)} m under it`); }
        // roads
        const rails = net.lines.filter(l => l.kind === 'rail').flatMap(l => l.pts), onBridge = (x, z) => net.crossings.some(c => c.path && c.surface && c.surface(x, z) !== null);
        let maxGrade = 0, maxCross = 0, gAt = null, cAt = null, n = 0;
        for (const L of net.lines.filter(l => l.kind === 'road')) { const P = L.pts, arc = [0]; for (let k = 1; k < P.length; k++) arc.push(arc[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
          const head = k => Math.atan2(P[Math.min(P.length - 1, k + 1)][1] - P[k][1], P[Math.min(P.length - 1, k + 1)][0] - P[k][0]), bend = k => { let d = Math.abs(head(Math.min(P.length - 2, k + 3)) - head(Math.max(0, k - 3))); return d > Math.PI ? 2 * Math.PI - d : d; };
          const ok = k => { const [x, z] = P[k]; return g(x, z, 1) <= -3 && !onBridge(x, z) && !rails.some(q => Math.hypot(q[0] - x, q[1] - z) < 6); };
          const others = net.lines.filter(l => l !== L && ['road', 'trail', 'track', 'street'].includes(l.kind)).flatMap(l => l.pts), junction = k => others.some(q => Math.hypot(q[0] - P[k][0], q[1] - P[k][1]) < 4);
          for (let k = 0; k < P.length; k++) { if (!ok(k)) continue; n++;
            const [x, z] = P[k], a = P[Math.max(0, k - 1)], b = P[Math.min(P.length - 1, k + 1)], tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, tx = (b[0] - a[0]) / tl, tz = (b[1] - a[1]) / tl;
            // across, on straight stretches away from junctions only
            const cs = bend(k) > 0.35 || junction(k) ? 0 : Math.abs(g(x - tz * 1.5, z + tx * 1.5) - g(x + tz * 1.5, z - tx * 1.5)) / 3; if (cs > maxCross) { maxCross = cs; cAt = [L.id, +x.toFixed(1), +z.toFixed(1)]; }
            const q = k + 5; if (q < P.length && ok(q)) { const gr = Math.abs(g(...P[q]) - g(x, z)) / (arc[q] - arc[k]); if (gr > maxGrade) { maxGrade = gr; gAt = [L.id, +x.toFixed(1), +z.toFixed(1)]; } }
          } }
        if (maxGrade > GRADE) bad.push(`road grade ${(maxGrade * 100).toFixed(1)}% at ${gAt}`);
        if (maxCross > CROSS) bad.push(`road cross slope ${(maxCross * 100).toFixed(1)}% at ${cAt}`);
        // boardwalk ends
        const { walks, steps } = TR.walks; let ends = 0, stepEnds = 0;
        for (const w of walks.filter(w => w.side !== 'crossing')) for (const [ex, dir] of [[w.x[0], -1], [w.x[1], 1]]) {
          ends++; const st = (steps || []).find(s => s.town === w.town && s.side === w.side && Math.abs(s.at[0] - (ex + dir * 0.225)) < 0.3);
          const cross = walks.find(c => c.town === w.town && c.side === 'crossing' && ex >= c.x[0] - 0.1 && ex <= c.x[1] + 0.1);
          if (st) stepEnds++; else if (!cross) bad.push(`${w.town} ${w.side} walk ends at ${ex.toFixed(1)} in the open`);
        }
        for (const c of walks.filter(w => w.side === 'crossing')) { const ns = walks.filter(w => w.town === c.town && w.side !== 'crossing' && (c.x[0] + c.x[1]) / 2 >= w.x[0] && (c.x[0] + c.x[1]) / 2 <= w.x[1]); if (ns.length < 2) bad.push(`${c.town} crossing joins ${ns.length} walks`); }
        // street ends: each end of a street meets a road, trail or track (within 4 m), or stops at a built lot's side
        const routes = net.lines.filter(l => ['road', 'trail', 'track'].includes(l.kind)).flatMap(l => l.pts);
        let streetEnds = 0, open = [];
        const atLot = p => TR.walks.picks.some(b => b.town && Math.abs(p[1] - (b.box[2] + b.box[5]) / 2) < 14 && (Math.abs(p[0] - b.box[0]) < 1.5 || Math.abs(p[0] - b.box[3]) < 1.5));
        for (const L of net.lines.filter(l => l.kind === 'street')) for (const p of [L.pts[0], L.pts.at(-1)]) { streetEnds++; if (!routes.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 4) && !atLot(p)) open.push(`${L.id}@${p.map(v => v.toFixed(0))}`); }
        for (const o of open) bad.push(`street end in the open: ${o}`);
        return { buildings: feet.length, worstRise: +worstB.toFixed(3), worstRiseAt: worstBAt, roadPoints: n, roadGradePct: +(maxGrade * 100).toFixed(2), roadGradeAt: gAt, roadCrossPct: +(maxCross * 100).toFixed(2), roadCrossAt: cAt,
          walkEnds: ends, stepEnds, streetEnds, openStreetEnds: open.length, bad, pass: !bad.length };
      }, { RISE: 0.15, GRADE: 0.10, CROSS: 0.06 }); // roads are formed at 8% (ROAD_GRADE); pins where roads meet allow a little more
    }
    await page.close();
  }
  if (parts.includes('walkers')) {
    // Walkers (round 5 item 6), over 90 s of simulated time (the page's own movers and figures stepped faster), with
    // a worker sent to a lot and back and a runner sent to a town, all read from the traffic and figure state:
    // - every townsfolk trip starts at a door or the depot and ends at a door, the depot or a walk-end step
    //   (within END_M of one, from the picks, the depot's door and the steps), and never where it started;
    // - between its first and last short step, a townsfolk walker is on the planks (a walk or a step, 0.1 m slack);
    // - no person appears or disappears at full opacity (a pop) except a walker turning into the worker at its lot
    //   (same spot, same moment), and no visible person moves more than SNAP_M in one 0.05 s step.
    const END_M = 0.8, SNAP_M = 0.6, SIM_S = 90; out.walkers = {};
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page); await settled(page);
      out.walkers[r] = await page.evaluate(({ END_M, SNAP_M, SIM_S }) => new Promise(res => {
        const TR = window.townReview, S = TR.S, mv = S.built.movers, figs = S.built.figures, walks = TR.walks.walks, steps = TR.walks.steps || [];
        const doors = TR.picks.filter(p => p.info?.entrance).map(p => p.info.entrance), saloon = (S.built.stations || []).filter(x => x.kind === 'doors').map(x => [x.at[0], x.at[2]]);
        const depots = (TR.rail.depots || []).filter(d => d.door).map(d => d.door), stepsAt = steps.map(x => x.at);
        const near = (p, list) => list.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) <= END_M);
        const onPlanks = (x, z) => walks.some(w => x >= w.x[0] - 0.1 && x <= w.x[1] + 0.1 && z >= w.z[0] - 0.1 && z <= w.z[1] + 0.1) || steps.some(w => x >= w.x[0] - 0.1 && x <= w.x[1] + 0.1 && z >= w.z[0] - 0.1 && z <= w.z[1] + 0.1);
        const town = S.layout.towns.find(t => t.kind === 'town' && TR.picks.some(p => p.town === t.id && p.efforts?.length));
        const effort = town && TR.picks.find(p => p.town === town.id && p.efforts?.length).efforts[0];
        if (effort) mv.syncRuns([{ id: 'walkers-check-run', effortId: effort, status: 'running' }]);
        if (town) mv.syncMessages([{ id: 'walkers-check-msg', from: 'seat', to: town.effort?.id || effort }]);
        const trips = new Map(), seen = new Map(), opac = f => { let o = 1; f.root.traverse(m => { if (m.isMesh) for (const x of [m.material].flat()) if (x.transparent) o = Math.min(o, x.opacity); }); return o; };
        const vis = f => { for (let p = f.root; p; p = p.parent) if (!p.visible) return false; return !!f.root.parent; };
        let simT = 0, pops = [], snaps = [], offPlanks = 0, innerSamples = 0, sentOff = false;
        const sample = () => {
          for (const m of mv.traffic.movers.values()) {
            if (m.kind !== 'walker') continue;
            let t = trips.get(m.id); if (!t) trips.set(m.id, t = { role: m.info.role, first: null, last: null, done: false, pre: simT === 0 });
            if (m.pending) continue;
            const p = [m.x, m.z]; t.first ||= p; t.last = p; t.done = m.done;
            if (m.info.role === 'townsfolk' && m.leg > 0 && m.leg < m.legs.length - 1) { innerSamples++; if (!onPlanks(m.x, m.z)) offPlanks++; }
          }
          const now = new Map();
          for (const f of figs.all) { if (f.kind !== 'worker') continue; const v = vis(f), o = v ? opac(f) : 0, p = [f.root.position.x, f.root.position.z]; now.set(f, { v, o, p }); }
          const ins = [], outs = [];
          for (const [f, c] of now) { const b = seen.get(f); if (b === undefined) { if (c.v && c.o > 0.95 && simT > 0) ins.push(c.p); continue; }
            if (!b.v && c.v && c.o > 0.95) ins.push(c.p); if (b.v && !c.v && b.o > 0.95) outs.push(b.p);
            if (b.v && c.v && Math.hypot(c.p[0] - b.p[0], c.p[1] - b.p[1]) > SNAP_M) snaps.push({ at: c.p.map(v => +v.toFixed(1)), jump: +Math.hypot(c.p[0] - b.p[0], c.p[1] - b.p[1]).toFixed(2) }); }
          for (const [f, b] of seen) if (!now.has(f) && b.v && b.o > 0.95) outs.push(b.p);
          // a walker becoming the worker at its lot: one out and one in at the same spot
          for (const p of ins) { const k = outs.findIndex(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.5); if (k >= 0) outs.splice(k, 1); else pops.push({ kind: 'in', at: p.map(v => +v.toFixed(1)), t: +simT.toFixed(1) }); }
          for (const p of outs) pops.push({ kind: 'out', at: p.map(v => +v.toFixed(1)), t: +simT.toFixed(1) });
          seen.clear(); for (const [f, c] of now) seen.set(f, c);
        };
        sample();
        (function f() {
          for (let i = 0; i < 6; i++) { mv.step(0.05, simT); figs.update(0.05); simT += 0.05; sample(); }
          if (!sentOff && simT > SIM_S / 2) { sentOff = true; if (effort) mv.syncRuns([{ id: 'walkers-check-run', effortId: effort, status: 'done' }]); }
          if (simT < SIM_S) requestAnimationFrame(f);
          else {
            // trips already under way when sampling began are judged on their ends only
            const folk = [...trips.values()].filter(t => t.role === 'townsfolk' && t.first && !t.pre);
            const badStart = folk.filter(t => !near(t.first, [...doors, ...saloon, ...depots])), finished = [...trips.entries()].filter(([id, t]) => t.role === 'townsfolk' && !mv.traffic.movers.has(id) && t.first), whole = finished.filter(([, t]) => !t.pre);
            const badEnd = finished.filter(([, t]) => !near(t.last, [...doors, ...saloon, ...depots, ...stepsAt])), backHome = whole.filter(([, t]) => Math.hypot(t.last[0] - t.first[0], t.last[1] - t.first[1]) < 2);
            const out = { simS: SIM_S, folkTrips: folk.length, finished: finished.length, badStart: badStart.length, badEnd: badEnd.length, endedWhereStarted: backHome.length, innerSamples, offPlanks,
              offPlanksPct: +(100 * offPlanks / Math.max(1, innerSamples)).toFixed(1), pops: pops.length, popSample: pops.slice(0, 4), snaps: snaps.length, snapSample: snaps.slice(0, 4),
              workerAndRunner: [...trips.values()].filter(t => t.role !== 'townsfolk').length, badEndAt: badEnd.slice(0, 3).map(([, t]) => t.last.map(v => +v.toFixed(1))), badStartAt: badStart.slice(0, 3).map(t => t.first.map(v => +v.toFixed(1))), backHomeAt: backHome.slice(0, 3).map(([, t]) => [...t.first, ...t.last].map(v => +v.toFixed(1))) };
            out.pass = folk.length > 0 && finished.length > 0 && !badStart.length && !badEnd.length && !backHome.length && offPlanks === 0 && !pops.length && !snaps.length;
            res(out);
          }
        })();
      }), { END_M, SNAP_M, SIM_S });
    }
    await page.close();
  }
  if (parts.includes('shadow')) {
    // Shadow box fitted to the view (round 5 item 5): at zoom 1 and fully in, at both review sizes and after a pan,
    // the view's ground (the four screen corners met with the focus plane, in the sun's frame) lies inside the
    // shadow box and fills at least SHARE of it, with texels no coarser than TEXEL_CM. The old fixed 192 m box
    // used 7% of itself fully zoomed in.
    out.shadow = []; const SHARE = 0.4, TEXEL_CM = 9;
    for (const [w, h] of [[1440, 900], [2560, 1600]]) {
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      await page.goto(`${base}/town/region.html#r=ada`); await ready(page);
      for (const z of ['1', 'max', 'max-pan']) {
        const r = await page.evaluate(async z => {
          const { cam, scene } = window.townReview, c = cam.camera, V = c.position.constructor;
          let sun; scene.traverse(o => { if (o.isDirectionalLight && o.castShadow) sun = o; });
          cam.setZoom(z === '1' ? 1 : cam.zoomRange[1]); if (z === 'max-pan') cam.pan(-700, 450);
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const sc = sun.shadow.camera; sc.updateMatrixWorld(); const light = sc.matrixWorldInverse, pts = [];
          for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            const d = new V(sx, sy, 0.5).unproject(c).sub(c.position).normalize(), t = (cam.focus.y - c.position.y) / d.y;
            pts.push(c.position.clone().addScaledVector(d, t).applyMatrix4(light));
          }
          let a = 0; for (let i = 0; i < 4; i++) { const p = pts[i], q = pts[(i + 1) % 4]; a += p.x * q.y - q.x * p.y; }
          const bw = sc.right - sc.left, bh = sc.top - sc.bottom, inside = pts.every(p => p.x >= sc.left - 0.01 && p.x <= sc.right + 0.01 && p.y >= sc.bottom - 0.01 && p.y <= sc.top + 0.01);
          return { zoom: z, boxM: [+bw.toFixed(1), +bh.toFixed(1)], map: sun.shadow.mapSize.x, texelCm: +(100 * Math.max(bw, bh) / sun.shadow.mapSize.x).toFixed(2), viewShare: +(Math.abs(a) / 2 / (bw * bh)).toFixed(3), inside };
        }, z);
        out.shadow.push({ viewport: `${w}x${h}`, ...r, pass: r.inside && r.viewShare >= SHARE && r.texelCm <= TEXEL_CM });
      }
      await page.close();
    }
  }
  if (parts.includes('fences')) {
    // Every fence run is closed, or each of its two ends meets a post on a building or a gate.
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); out.fences = {};
    for (const r of ['ada', 'dialpad', 'tools']) {
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page);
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
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=${r}`); await ready(page);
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
    await page.goto(`${base}/town/region.html#r=ada`); await ready(page); await settled(page); await page.waitForTimeout(800);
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
    // FRAMES_VIEWPORTS=2560 runs only the 2560 x 1600 view (the before and after comparison).
    for (const [w, h, dpr] of [[1440, 900, 2], [1440, 900, 1], [2560, 1600, 1]].filter(([w]) => !process.env.FRAMES_VIEWPORTS || process.env.FRAMES_VIEWPORTS.split(',').includes(String(w)))) {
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
          else { const ft = S.frameTimes.slice(1); S.frameTimes = null; ft.sort((a, b) => a - b); const q = p => ft[Math.min(ft.length - 1, Math.floor(p * ft.length))]; res({ frames: ft.length, meanMs: ft.reduce((a, b) => a + b, 0) / ft.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: ft[ft.length - 1], over20ms: ft.filter(x => x > 20).length, pixelRatio: renderer.getPixelRatio(), drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, panned: Math.hypot(cam.focus.x - c0[0], cam.focus.z - c0[1]), chunkStepMaxMs: Object.fromEntries(Object.entries(S.terrain.country.stats.stepMs).map(([k, v]) => [k, +v.toFixed(1)])), chunkPieceMaxMs: Object.fromEntries(Object.entries(S.terrain.country.stats.pieceMs || {}).map(([k, v]) => [k, +v.toFixed(1)])), panUpdateMaxMs: +(S.terrain.country.stats.panUpdateMs || 0).toFixed(1), pieces: S.terrain.country.stats.pieces, piecesOver2ms: S.terrain.country.stats.over2 || {}, chunksBuilt: S.terrain.country.stats.built, nearTrees: S.terrain.trees?.stats.near, nearTreeTriangles: S.terrain.trees?.stats.nearTriangles }); }
        })(t0);
      }));
      out.frames.push({ viewport: `${w}x${h}@${dpr}x`, ...r });
      await ctx.close();
    }
  }
  if (parts.includes('edgefill')) {
    // Edge fill-in (Joshua's round 10 frame budget): while the view pans steadily at 20 and 60 m/s, a country chunk
    // (woods, grass, plants, rocks) that finishes building must not already be on screen. Counts chunks that turn
    // visible inside the camera frustum, at 2560 x 1600.
    const ctx = await browser.newContext({ viewport: { width: 2560, height: 1600 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    out.edgefill = [];
    for (const [speed, dir] of [[20, 1], [60, -1], [20, -1], [60, 1]]) {
      // a fresh page each pass, so the pan uncovers chunks not built yet
      await page.goto('about:blank'); await page.goto(`${base}/town/region.html#r=ada`); await ready(page); await settled(page); await page.waitForTimeout(1500);
      out.edgefill.push(await page.evaluate(({ speed, dir }) => import('/town/vendor/three/three.module.js').then(T => new Promise(res => {
        const { cam, scene } = window.townReview, chunks = [];
        scene.traverse(o => { if (/^country -?\d+,-?\d+$/.test(o.name)) chunks.push(o); });
        const seen = new Set(chunks.filter(c => c.visible)), fr = new T.Frustum(), M = new T.Matrix4(), box = new T.Box3();
        let appeared = 0, onScreen = 0, frames = 0, last = performance.now(); const t0 = last, hits = [];
        (function f(now) {
          const dt = Math.min(0.05, (now - last) / 1000); last = now; frames++;
          cam.centerOn(cam.focus.x + dir * speed * dt, cam.focus.z);
          const c = cam.camera; c.updateMatrixWorld(); M.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); fr.setFromProjectionMatrix(M);
          const live = []; scene.traverse(o => { if (/^country -?\d+,-?\d+$/.test(o.name)) live.push(o); });
          for (const ch of live) if (ch.visible && !seen.has(ch)) { seen.add(ch); appeared++; box.setFromObject(ch); if (!box.isEmpty() && fr.intersectsBox(box)) { onScreen++; hits.push(ch.name); } }
          for (const ch of [...seen]) if (!ch.parent) seen.delete(ch);
          if (now - t0 < 4000) requestAnimationFrame(f); else res({ speed, dir, frames, appeared, onScreen, hits: hits.slice(0, 8) });
        })(t0);
      })), { speed, dir }));
    }
    out.edgefillPass = out.edgefill.every(r => r.onScreen === 0);
    await ctx.close();
  }
  if (parts.includes('clicks')) {
    // Clicks (round 5 item 7), with real mouse and keys on the default page (no ?follow):
    // - hit area: points PAD_PX outside each on-screen building's projected box, where no other building is, still
    //   open that building's panel;
    // - one click opens the panel: its title is the effort's name, every row label is a board field, State and
    //   Merged PRs match the snapshot, and "Open card" links to the effort's card; Esc closes it;
    // - Cmd click opens the card in a new tab and leaves this tab and the panel as they were;
    // - "Open card" follows the link in this tab, and Back returns to the same view;
    // - a telegram click opens the panel on that effort's open questions, its link on the decision card.
    const PAD_PX = 8, LABELS = ['State', 'Open questions', 'Merged PRs', 'Workers', 'Part of', 'Sub-efforts', 'Started', 'Closed'];
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${base}/town/region.html#r=ada`); await ready(page);
    await page.evaluate(() => { const t = window.townReview.S.layout.towns.find(t => t.id === 'ada-byron'); window.townReview.cam.centerOn((t.origin[0] + 10) * 3, (t.origin[1] + 11) * 3, 0); window.townReview.cam.setZoom(1.05); }); await page.waitForTimeout(150);
    const panelState = () => page.evaluate(() => { const el = document.getElementById('panel'); if (!el || el.hidden) return null; return { effort: el.dataset.effortId, which: el.dataset.which, title: el.querySelector('h2')?.textContent, rows: [...el.querySelectorAll('dl > div')].map(d => [d.querySelector('dt').textContent, d.querySelector('dd').textContent, d.className]), link: el.querySelector('a.open-card')?.getAttribute('href'), linkText: el.querySelector('a.open-card')?.textContent }; });
    // Buildings on screen with effort, and test points just outside each projected box where no box is.
    const targets = await page.evaluate(PAD_PX => {
      const { picks, cam, S } = window.townReview, c = cam.camera, V = cam.focus.constructor, out = [];
      return import('/town/vendor/three/three.module.js').then(T => {
        const rc = new T.Raycaster(), box = new T.Box3(), hit = new T.Vector3();
        const raw = (x, y) => { rc.setFromCamera({ x: x / innerWidth * 2 - 1, y: -(y / innerHeight) * 2 + 1 }, c); let best = null; for (const p of picks) { box.min.set(p.box[0], p.box[1], p.box[2]); box.max.set(p.box[3], p.box[4], p.box[5]); if (rc.ray.intersectBox(box, hit)) { const d = hit.distanceTo(rc.ray.origin); if (!best || d < best.d) best = { d, p }; } } return best && best.p; };
        for (const p of picks) {
          if (!p.efforts.length) continue;
          // a point on the building's roof that the ray meets first, then out from it to its outline and PAD_PX past
          const v = new V((p.box[0] + p.box[3]) / 2, p.box[4] - 0.3, (p.box[2] + p.box[5]) / 2).project(c), cx = (v.x + 1) * innerWidth / 2, cy = (1 - v.y) * innerHeight / 2;
          if (cx < 320 || cx > innerWidth - 360 || cy < 80 || cy > innerHeight - 120 || raw(cx, cy) !== p) continue; // clear of the panel and the bar
          const e = S.snap.efforts.find(e => e.id === p.efforts[0]);
          for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            let k = 0; while (k < 400 && raw(cx + dx * k, cy + dy * k) === p) k++;
            if (raw(cx + dx * k, cy + dy * k)) continue; // a neighbor touches it on this side
            const x = cx + dx * (k + PAD_PX), y = cy + dy * (k + PAD_PX);
            // only clear margin: no other building within 2 PAD_PX of the point (a narrow gap between two is a tie)
            let clear = !raw(x, y); for (const r of [PAD_PX, 2 * PAD_PX]) for (let a = 0; a < 16 && clear; a++) { const q = raw(x + Math.cos(a * Math.PI / 8) * r, y + Math.sin(a * Math.PI / 8) * r); if (q && q !== p) clear = false; }
            if (clear) out.push({ pick: p.id, effort: e.id, x, y });
          }
          if (!out.center) out.center = { pick: p.id, effort: e.id, card: e.cardId, name: e.name, state: e.state, mergedPrs: e.mergedPrs, x: cx, y: cy };
        }
        return { points: out.slice(0, 12), center: out.center };
      });
    }, PAD_PX);
    const res = { padPx: PAD_PX, hitArea: { tested: targets.points.length, opened: 0, misses: [] } };
    for (const t of targets.points) {
      await page.keyboard.press('Escape'); await page.mouse.click(t.x, t.y); await page.waitForTimeout(60);
      const ps = await panelState(); if (ps?.effort === t.effort) res.hitArea.opened++; else res.hitArea.misses.push({ ...t, got: ps?.effort || null });
    }
    await page.keyboard.press('Escape');
    const c = targets.center;
    // one click: the panel
    await page.mouse.click(c.x, c.y); await page.waitForTimeout(80);
    const ps = await panelState(), stateRow = ps?.rows.find(r => r[0] === 'State'), prRow = ps?.rows.find(r => r[0] === 'Merged PRs');
    res.panel = { effort: c.effort, opened: !!ps, title: ps?.title, rows: ps?.rows.map(r => r[0] + ': ' + r[1]), link: ps?.link,
      ok: !!ps && ps.effort === c.effort && ps.title === c.name && ps.rows.every(r => LABELS.includes(r[0])) && !!stateRow && stateRow[1].toLowerCase().startsWith(c.state.replace('-', ' ')) && prRow?.[1] === String(c.mergedPrs || 0) && ps.link === `/#card=${encodeURIComponent(c.card)}` };
    // Esc closes it
    await page.keyboard.press('Escape'); await page.waitForTimeout(40); res.esc = { closed: !(await panelState()) };
    // Cmd click: a new tab with the card; this tab and its panel stay as they were
    const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null), page.mouse.move(c.x, c.y).then(() => page.keyboard.down('Meta')).then(() => page.mouse.down()).then(() => page.mouse.up()).then(() => page.keyboard.up('Meta'))]);
    res.cmdClick = { newTab: !!popup, newTabUrl: popup ? popup.url() : null, thisTabUrl: page.url(), panelAfter: !!(await panelState()) };
    if (popup) { await popup.waitForLoadState('domcontentloaded').catch(() => {}); res.cmdClick.newTabUrl = popup.url(); await popup.close(); }
    // Open card: this tab goes to the card; Back returns to the same view
    await page.mouse.click(c.x, c.y); await page.waitForTimeout(80);
    const viewBefore = await page.evaluate(() => ({ x: +window.townReview.cam.focus.x.toFixed(1), z: +window.townReview.cam.focus.z.toFixed(1), k: +window.townReview.cam.k.toFixed(3) }));
    await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/town'), { timeout: 8000 }).catch(() => null), page.click('#panel a.open-card').catch(() => null)]);
    res.openCard = { url: page.url() };
    if (!page.url().includes('/town')) { await page.goBack(); await ready(page); }
    res.afterBack = { url: page.url(), viewBefore, view: await page.evaluate(() => ({ x: +window.townReview.cam.focus.x.toFixed(1), z: +window.townReview.cam.focus.z.toFixed(1), k: +window.townReview.cam.k.toFixed(3) })) };
    // a telegram: the panel on its questions
    const tg = await page.evaluate(() => { const tg = window.townReview.telegrams[0], p = tg.point; window.townReview.cam.centerOn(p.x, p.z, 0); const e = window.townReview.S.snap.efforts.find(x => x.id === tg.effortId); return { effort: tg.effortId, card: e.decisionCardId || e.cardId, questions: e.questions }; });
    await page.waitForTimeout(300);
    await page.click(`button.telegram-target[data-effort-id="${tg.effort}"]`); await page.waitForTimeout(80);
    const pt = await panelState(), qRow = pt?.rows.find(r => r[0] === 'Open questions');
    res.telegram = { ...tg, opened: !!pt, which: pt?.which, questionRow: qRow, link: pt?.link, linkText: pt?.linkText,
      ok: !!pt && pt.effort === tg.effort && pt.which === 'decision' && qRow?.[1] === String(tg.questions || 0) && /focus/.test(qRow?.[2] || '') && pt.link === `/#card=${encodeURIComponent(tg.card)}` };
    res.pass = res.hitArea.tested >= 4 && res.hitArea.opened === res.hitArea.tested && res.panel.ok && res.esc.closed
      && res.cmdClick.newTab && res.cmdClick.newTabUrl?.endsWith(`/#card=${encodeURIComponent(c.card)}`) && res.cmdClick.thisTabUrl.includes('/town') && !res.cmdClick.panelAfter
      && res.openCard.url.endsWith(`/#card=${encodeURIComponent(c.card)}`) && JSON.stringify(res.afterBack.view) === JSON.stringify(viewBefore) && res.telegram.ok;
    out.clicks = res;
    await ctx.close();
  }
} finally { clearTimeout(kill); await browser.close(); }
const file = process.env.OUT || new URL('./check-3d-results.json', import.meta.url).pathname;
writeFileSync(file, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
// a required check that is false fails the run, except the failures already known (check-verdict.mjs)
const judged = judge(out, KNOWN_3D, { strict: process.argv.includes('--strict') || process.env.CHECK3D_STRICT === '1' });
console.log(reportJudgement('check-3d', judged));
process.exitCode = judged.ok ? 0 : 1;
