// f11 frame run for the frontier sample (/town/frontier.html): 60 s after a warm-up (D3: the whole camera script, see RUN_S), at 2560 x 1600, day. A scripted
// camera holds, pans along Main Street, follows a train arriving from off the map over the river bridge to a stop at
// the platform (the package's consist, rest pose), then pans back. Measured per frame: the interval between frames,
// main-thread CPU for the scene's own work (dressing update, train placement, render submission) and GPU time
// (EXT_disjoint_timer_query_webgl2 around each render), with draws and triangles. The bar: 99.5% of intervals at or
// under 16.7 ms and none over 33 ms, compared as raw counts. Exit status is non-zero on a settling timeout, a page
// error, a missing camera phase or a failed bar (f11-verdict.mjs). Each run records its pack, viewport, drawing
// buffer, pixel ratio, GPU, mode and whether it is the first (cold) run in the page. Draws and triangles come in two
// series: the main pass (what earlier runs reported) and all passes including the shadow pass. Hidden headless
// shell, one browser, hard timeout.
// usage: node check-f11.mjs <port> [out.json] [label]      env: F11_WARMUP_S (default 10), F11_MODE (default day),
//   F11_LAYOUT (frontier, today's town, the default; or d3: the terminal layout, #layout=d3 with its own camera script)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { f11Verdict, installPassCounter, PHASES } from './f11-verdict.mjs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4192', OUT = process.argv[3] || new URL('./check-f11-results.json', import.meta.url).pathname, label = process.argv[4] || 'run';
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, 300000);
const WARMUP_S = Number(process.env.F11_WARMUP_S || 10), MODE = process.env.F11_MODE || 'day', LAYOUT = process.env.F11_LAYOUT === 'd3' ? 'd3' : 'frontier'; // the page has no night mode yet: the mode is the harness's setting
const load = [];
const sampler = setInterval(() => load.push(+loadavg()[0].toFixed(2)), 5000);
try {
  const ctx = await browser.newContext({ viewport: { width: 2560, height: 1600 } }), page = await ctx.newPage(), errors = [];
  page.on('pageerror', x => errors.push(x.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/town/frontier.html#reset-ledger=1${LAYOUT === 'd3' ? '&layout=d3' : ''}`);
  await page.waitForFunction(() => window.townReview?.ready, null, { timeout: 120000 });
  let settled = true;
  await page.waitForFunction(() => !(window.townReview.S.terrain?.country?.todo > 0), null, { timeout: 60000 }).catch(() => { settled = false; });
  await page.evaluate(`window.__f11InstallPassCounter = ${installPassCounter.toString()}`);
  const loadStart = loadavg().map(v => +v.toFixed(2));
  const result = await page.evaluate(async ({ WARMUP_S, LAYOUT }) => {
    const R = window.townReview, { S, cam, renderer, scene, layout, pieces } = R;
    const T = await import('/town/vendor/three/three.module.js');
    const { loadStorefronts } = await import('/town/scene/storefronts.js');
    const PACK = new URL(`/town/assets/packs/${S.pack.version}/`, location.href).href;
    const capFile = await fetch(`${PACK}asset-capabilities.json`).then(r => r.json());
    const consist = capFile.consist.map(id => { const c = capFile.assets[id], pv = (c.pivots || []).map(p => p.offset); return { id, file: (c.manifest || `${id}.model.json`).replace(/\.model\.json$/, ''), len: c.lengthMeters, pivots: pv.length >= 2 ? [Math.max(...pv), Math.min(...pv)] : [pv[0], -pv[0]] }; });
    const kit = await loadStorefronts([...new Set(consist.map(c => c.file))], PACK);

    // ---- the path: rail:east from its far end back to the station, then the station track to the platform
    let D3 = null;
    const g = S.terrain.ground.ground, line = id => layout.net.lines.find(l => l.id === id), route = id => (g.routes || []).find(r => r.id === id);
    const deck = (x, z) => { for (const b of pieces.bridges) if (b.kind === 'rail') { const y = b.surface(x, z); if (y !== null) return y; } return null; };
    const head = (x, z, f) => { const d = deck(x, z); return d !== null ? d + 0.25 : (f ?? g(x, z)) + 0.53; }; // rail head: formation + 0.53, deck + 0.25
    const pts = [];
    if (LAYOUT === 'd3') { // in along rail:east, then P3 to its buffer stop (engine/frontier/path.js)
      const { trainPathD3 } = await import('/town/engine/frontier/path.js'), P = trainPathD3(layout.net.lines);
      for (const p of P.pts) pts.push([p.x, head(p.x, p.z, route(p.line)?.f?.[p.k]), p.z]);
      D3 = P;
    } else {
    const east = line('rail:east'), ef = route('rail:east')?.f, st = line('station:frontier');
    for (let k = east.pts.length - 1; k >= 0; k--) pts.push([east.pts[k][0], head(east.pts[k][0], east.pts[k][1], ef?.[k]), east.pts[k][1]]);
    for (let k = st.pts.length - 2; k >= 0; k--) pts.push([st.pts[k][0], head(st.pts[k][0], st.pts[k][1]), st.pts[k][1]]);
    }
    const sAt = [0]; for (let k = 1; k < pts.length; k++) sAt.push(sAt[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][2] - pts[k - 1][2]));
    const at = s => { let lo = 0, hi = pts.length - 1; s = Math.max(0, Math.min(sAt[hi], s)); while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sAt[m] <= s) lo = m; else hi = m; } const t = (s - sAt[lo]) / ((sAt[hi] - sAt[lo]) || 1), a = pts[lo], b = pts[hi]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
    const sOfX = x => { for (let k = 1; k < pts.length; k++) if ((pts[k - 1][0] - x) * (pts[k][0] - x) <= 0 && Math.abs(pts[k][2] + 64) < 30) return sAt[k - 1] + (sAt[k] - sAt[k - 1]) * (pts[k - 1][0] - x) / ((pts[k - 1][0] - pts[k][0]) || 1); return null; };
    // the head starts past the east edge (x 180) and stops 3 m inside the platform's west end (D3: 3 m short of P3's buffer stop)
    const s0 = D3 ? D3.s0 : sOfX(180), s1 = D3 ? D3.s1 : sOfX(R.plan.station.platform[0] + 3), D = s1 - s0, V = 15, A = 1.0, dDec = V * V / 2 / A, tCruise = Math.max(0, (D - dDec) / V), tArr = tCruise + V / A;
    const sTrain = t => (t <= 0 ? s0 : t < tCruise ? s0 + V * t : t < tArr ? s0 + V * tCruise + V * (t - tCruise) - A * (t - tCruise) ** 2 / 2 : s1);

    // ---- the train: one group per car, its parts drawn as plain meshes (no new materials)
    const train = new T.Group(); train.name = 'f11 train'; scene.add(train);
    const cars = consist.map(c => { const grp = new T.Group(); grp.name = c.id; grp.rotation.order = 'YZX'; for (const p of kit[c.file].parts) { const m = new T.Mesh(p.geometry, p.material); m.castShadow = p.castShadow; m.receiveShadow = true; grp.add(m); } train.add(grp); return { ...c, grp }; });
    const placeTrain = s => { let front = s; for (const c of cars) { const mid = front - c.len / 2, f = at(mid + c.pivots[0]), r = at(mid + c.pivots[1]); c.grp.position.set((f[0] + r[0]) / 2, (f[1] + r[1]) / 2, (f[2] + r[2]) / 2); const dx = f[0] - r[0], dz = f[2] - r[2], h = Math.hypot(dx, dz) || 1; c.grp.rotation.set(0, Math.atan2(-dz, dx), Math.atan2(f[1] - r[1], h)); front -= c.len; } };
    placeTrain(s0);

    // ---- timing: CPU of the scene's work and GPU time of each render
    const runIndex = (window.__f11Runs = (window.__f11Runs || 0) + 1);
    const gl = renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const country = S.terrain.country, trees = S.terrain.trees, timed = [];
    let cpu = 0, part = { dressing: 0, render: 0, train: 0 };
    // each wrap keeps its own restore entry (country and trees both belong to the dressing key)
    const wrap = (obj, name, key) => { const f = obj[name].bind(obj); timed.push([obj, name, obj[name]]); obj[name] = (...a) => { const t = performance.now(); try { return f(...a); } finally { const d = performance.now() - t; cpu += d; part[key] += d; } }; };
    wrap(country, 'update', 'dressing'); wrap(trees, 'update', 'dressing');
    const pending = [], gpu = []; let tNow = 0;
    let disjoint = 0, gpuOn = false, gpuIssued = 0, gpuBusy = 0;
    // draws and triangles for every pass of every render, reset once just before it (f11-verdict.mjs)
    const pass = window.__f11InstallPassCounter(renderer, () => ({ t: +tNow.toFixed(3), cam: [+cam.focus.x.toFixed(2), +cam.focus.z.toFixed(2), +cam.k.toFixed(3)] }));
    const render = renderer.render;
    renderer.render = (s, c) => {
      const t = performance.now(), frame = pass.nextFrame(); let q = null;
      if (ext && gpuOn) { if (pending.length < 12) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); gpuIssued++; } else gpuBusy++; }
      try { return render.call(renderer, s, c); } finally { if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push([q, tNow, frame]); } const d = performance.now() - t; cpu += d; part.render += d; }
    };
    const pollGpu = () => {
      while (pending.length && gl.getQueryParameter(pending[0][0], gl.QUERY_RESULT_AVAILABLE)) {
        const [q, t, frame] = pending.shift(); if (gl.getParameter(ext.GPU_DISJOINT_EXT)) disjoint++; else gpu.push([gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6, t, frame]); gl.deleteQuery(q);
      }
    };
    let longTasks = 0; const obs = new PerformanceObserver(l => { longTasks += l.getEntries().length; }); try { obs.observe({ entryTypes: ['longtask'] }); } catch { /* not offered */ }

    // ---- the camera script (seconds into the run)
    const DEF = LAYOUT === 'd3' ? [-11, 100] : [-62, -34], STN = LAYOUT === 'd3' ? [-11, 112] : [-40, -58], TRAIN = 20; // the train sets off 20 s into the run
    const MID = LAYOUT === 'd3' ? [-11, -10] : [0, -24], BRIDGE = LAYOUT === 'd3' ? [100, -140] : [60, -60]; // D3: the throat, then the river crossing
    const RUN_S = D3 ? Math.ceil(TRAIN + tArr + 15) : 60; // D3's run-in is 444 m, so the arrival is at 57 s: the run covers the whole script, hold to default view included (the bar is the same share and the same hard limit)
    const ease = u => u * u * (3 - 2 * u), lerp = (a, b, u) => a + (b - a) * u;
    const camAt = (t, trainS) => {
      if (t < 5) return [DEF[0], DEF[1], 1];
      if (t < 14) { const u = ease((t - 5) / 9); return [lerp(DEF[0], MID[0], u), lerp(DEF[1], MID[1], u), 1]; } // pan east along Main Street (D3: north to the throat)
      if (t < 17) return [MID[0], MID[1], 1];
      if (t < TRAIN) { const u = ease((t - 17) / 3); return [lerp(MID[0], BRIDGE[0], u), lerp(MID[1], BRIDGE[1], u), 1]; } // to the bridge
      if (t < TRAIN + tArr) { const h = at(trainS); return LAYOUT === 'd3' ? [h[0], h[2], 1] : [Math.max(STN[0], Math.min(60, h[0] - 10)), -60, 1]; } // follow the train in
      const t2 = t - TRAIN - tArr;
      if (t2 < 5) return [STN[0], STN[1], 1]; // hold on the stopped train
      if (t2 < 9) { const u = ease((t2 - 5) / 4); return [STN[0], STN[1], lerp(1, 1.6, u)]; } // zoom in
      if (t2 < 13) { const u = ease((t2 - 9) / 4); return [lerp(STN[0], DEF[0], u), lerp(STN[1], DEF[1], u), lerp(1.6, 1, u)]; } // back to the town
      return [DEF[0], DEF[1], 1];
    };
    const runFor = (secs, measure) => new Promise(res => {
      const t0 = performance.now(); let last = t0; const iv = [], cpus = [], parts = [], stamp = [], r0 = pass.rows.length;
      (function f(now) {
        const t = (now - t0) / 1000; tNow = t;
        if (measure) { iv.push(now - last); cpus.push(cpu); parts.push(part); stamp.push(t); }
        last = now; cpu = 0; part = { dressing: 0, render: 0, train: 0 };
        const tp = performance.now(), ts = sTrain(t - TRAIN); placeTrain(ts); const [x, z, k] = camAt(t, ts); cam.setZoom(k); cam.centerOn(x, z, 0); const d = performance.now() - tp; cpu += d; part.train += d;
        if (ext) pollGpu();
        if (t < secs) requestAnimationFrame(f); else res({ iv: iv.slice(1), cpus: cpus.slice(1), parts: parts.slice(1), stamp: stamp.slice(1), passes: pass.rows.slice(r0) });
      })(t0);
    });
    // warm-up: compile every material (the train's included), then WARMUP_S seconds of the script unmeasured, so
    // shaders, caches and dressing chunks are warm. 10 s stops before the train sets off (20 s), so the measured run
    // holds the train's cold first arrival; a warm-up past TRAIN + arrival measures a warmed route instead.
    let r;
    try {
      renderer.compile(scene, cam.camera);
      await runFor(WARMUP_S, false);
      placeTrain(s0);
      gpuOn = true;
      r = await runFor(RUN_S, true);
      gpuOn = false;
      await new Promise(res => setTimeout(res, 300)); if (ext) pollGpu();
    } finally {
      // undo the wraps (a failed run too); the train stays at the platform for the optional pictures
      for (const [o, n, f] of timed.reverse()) o[n] = f; renderer.render = render; pass.restore(); obs.disconnect();
    }
    const stat = a => { const s = [...a].sort((x, y) => x - y), q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))]; return { n: s.length, mean: +(s.reduce((x, y) => x + y, 0) / s.length).toFixed(2), p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), p99: +q(0.99).toFixed(2), max: +s.at(-1).toFixed(2) }; };
    const n = r.iv.length, within = r.iv.filter(v => v <= 16.7).length;
    const series = (rows, key) => { const c = rows.map(x => x[key].calls), t = rows.map(x => x[key].triangles); return { frames: rows.length, drawsMin: Math.min(...c), drawsMax: Math.max(...c), drawsMean: Math.round(c.reduce((a, b) => a + b, 0) / (c.length || 1)), trianglesMinM: +(Math.min(...t) / 1e6).toFixed(2), trianglesMaxM: +(Math.max(...t) / 1e6).toFixed(2) }; };
    // per phase of the script: the interval bar, and where CPU and GPU time go
    const ends = [['hold, default view', 5], ['pan along Main Street', 14], ['hold, east end', 17], ['pan to the bridge', TRAIN], ['follow the train in', TRAIN + tArr], ['hold on the stopped train', TRAIN + 5 + tArr], ['zoom in', TRAIN + 9 + tArr], ['pan back', TRAIN + 13 + tArr], ['hold, default view', 99]];
    const phaseOf = t => ends.findIndex(([, e]) => t < e);
    const phases = ends.map(([name, e], k) => {
      const idx = r.stamp.map((t, i) => [t, i]).filter(([t]) => phaseOf(t) === k).map(([, i]) => i); if (!idx.length) return null;
      const ivs = idx.map(i => r.iv[i]), g = gpu.filter(([, t]) => phaseOf(t) === k).map(([v]) => v), sum = key => +(idx.reduce((a, i) => a + r.parts[i][key], 0) / idx.length).toFixed(2), mx = key => +Math.max(...idx.map(i => r.parts[i][key])).toFixed(1);
      const st = stat(ivs), pr = r.passes.filter(x => phaseOf(x.t) === k), meanOf = (key, f) => pr.length ? Math.round(pr.reduce((a, x) => a + x[key][f], 0) / pr.length) : null;
      return { phase: name, until: +Math.min(e, RUN_S).toFixed(1), frames: idx.length, within16_7: +(ivs.filter(v => v <= 16.7).length / ivs.length * 100).toFixed(2), over33: ivs.filter(v => v > 33).length, intervalP99: st.p99, intervalMax: st.max, cpuP95: stat(idx.map(i => r.cpus[i])).p95, cpuMean: { dressing: sum('dressing'), render: sum('render'), train: sum('train') }, cpuMax: { dressing: mx('dressing'), render: mx('render'), train: mx('train') }, gpuP95: g.length ? stat(g).p95 : null, gpuMax: g.length ? stat(g).max : null, drawsMean: { mainPass: meanOf('main', 'calls'), allPasses: meanOf('all', 'calls') } };
    }).filter(Boolean);
    // every interval over 16.7 ms with what the camera and train were doing in the frame before it (the stall lands on the next callback), the nearest GPU and draw sample, and any path seam under the train
    const trainLen = consist.reduce((a, c) => a + c.len, 0), seams = [];
    if (D3) for (let k = 1; k < pts.length; k++) {
      if (D3.pts[k].line !== D3.pts[k - 1].line) seams.push({ s: sAt[k], what: `${D3.pts[k - 1].line} to ${D3.pts[k].line}` });
      const a = deck(pts[k - 1][0], pts[k - 1][2]) !== null, b = deck(pts[k][0], pts[k][2]) !== null; if (a !== b) seams.push({ s: sAt[k], what: b ? 'bridge deck starts' : 'bridge deck ends' });
    }
    const near = (rows, t, get) => rows.reduce((best, x) => (best === null || Math.abs(get(x) - t) < Math.abs(get(best) - t) ? x : best), null);
    const slow = r.iv.map((v, i) => [v, i]).filter(([v]) => v > 16.7).map(([v, i]) => {
      const t = Math.max(0, r.stamp[i] - v / 1000), s = sTrain(t - TRAIN), [x, z, k] = camAt(t, s), g = near(gpu, t, q => q[1]), pr = near(r.passes, t, q => q.t);
      const under = seams.filter(m => m.s <= s && m.s >= s - trainLen).map(m => `${m.what} at ${m.s.toFixed(0)} m, ${(s - m.s).toFixed(0)} m behind the head`);
      return { at: +r.stamp[i].toFixed(2), ms: +v.toFixed(1), phase: ends[phaseOf(t)]?.[0], cpu: +r.cpus[i].toFixed(1), gpu: g ? +g[0].toFixed(1) : null, drawsMain: pr?.main.calls ?? null, trianglesMainM: pr ? +(pr.main.triangles / 1e6).toFixed(2) : null, cam: [+x.toFixed(1), +z.toFixed(1), +k.toFixed(2)], trainHeadS: +s.toFixed(1), seamUnderTrain: under };
    });
    const slowBySecond = {}; for (const q of slow) { const b = Math.floor(q.at); slowBySecond[b] = (slowBySecond[b] || 0) + 1; }
    const buf = new T.Vector2(); renderer.getDrawingBufferSize(buf);
    const meta = { pack: S.pack?.version ?? null, viewport: `${innerWidth}x${innerHeight}`, drawingBuffer: `${buf.x}x${buf.y}`, devicePixelRatio: window.devicePixelRatio, rendererPixelRatio: renderer.getPixelRatio(), gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'n/a', runInPage: runIndex, cold: runIndex === 1, warmupS: WARMUP_S, coldArrival: WARMUP_S < TRAIN + tArr };
    const gpuStat = gpu.length ? stat(gpu.map(([v]) => v)) : { n: 0, note: ext ? 'no results' : 'EXT_disjoint_timer_query_webgl2 not offered' };
    return {
      meta,
      intervals: { ...stat(r.iv), within: within, within16_7: +(within / n * 100).toFixed(2), missed16_7: n - within, over33: r.iv.filter(v => v > 33).length, worstAt: +r.stamp[r.iv.indexOf(Math.max(...r.iv))].toFixed(1) },
      phases, slow, slowBySecond, pathSeams: seams.map(m => ({ ...m, s: +m.s.toFixed(1) })), trainLenM: +trainLen.toFixed(1), runS: RUN_S, cpuMs: stat(r.cpus),
      // missing = measured frames with no timer sample (not issued while 12 were pending, disjoint, or unresolved at the end)
      gpuMs: { ...gpuStat, issued: gpuIssued, skippedWhileBusy: gpuBusy, disjoint, unresolved: pending.length, missing: n - gpu.length },
      drawsMainPass: series(r.passes, 'main'), drawsAllPasses: series(r.passes, 'all'), drawsShadowPass: series(r.passes, 'shadow'),
      longTasks, train: { cars: consist.map(c => c.id), meters: +D.toFixed(1), arrivalS: +tArr.toFixed(1), startsAt: TRAIN },
      memory: renderer.info.memory, programs: renderer.info.programs?.length,
    };
  }, { WARMUP_S, LAYOUT });
  const verdict = f11Verdict({ settled, errors, phasesSeen: result.phases.map(p => p.phase), expectedPhases: PHASES, intervals: { n: result.intervals.n, within: result.intervals.within, over33: result.intervals.over33 }, gpu: { missing: result.gpuMs.missing, disjoint: result.gpuMs.disjoint } });
  const out = { label, at: new Date().toISOString(), viewport: '2560x1600', settled, loadAvgStart: loadStart, loadAvgDuring: load, loadAvgEnd: loadavg().map(v => +v.toFixed(2)), errors, ...result, mode: MODE };
  out.meta.mode = MODE;
  out.pass = verdict.pass; out.failures = verdict.failures; out.warnings = verdict.warnings;
  process.exitCode = verdict.pass ? 0 : 1;
  console.log(JSON.stringify(out, null, 1));
  // F11_SHOTS=<dir>: the stopped train from the default view and up close (for my own checking, not for review)
  if (process.env.F11_SHOTS) for (const [name, x, z, k] of [['default', -62, -34, 1], ['train', -72, -60, 2.2]]) {
    await page.evaluate(([x, z, k]) => { const c = window.townReview.cam; c.setZoom(k); c.centerOn(x, z, 0); }, [x, z, k]);
    await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.F11_SHOTS}/f11-${label}-${name}.png` });
  }
  writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  await ctx.close();
} finally { clearTimeout(kill); clearInterval(sampler); await browser.close(); }
