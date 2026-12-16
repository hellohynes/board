// Pure parts of the f11 frame run (check-f11.mjs): the pass/fail verdict and the per-frame draw counter. No browser
// here, so both can be unit tested (town/checks/f11-verdict.test.mjs).

// The bar: 99.5% of intervals at or under 16.7 ms, none over 33 ms. The share is compared as raw counts
// (within * 1000 >= n * 995), never as a rounded percentage: 36 misses in 7,199 intervals prints 99.50 and must fail.
export const BAR = { shareNum: 995, shareDen: 1000, intervalMs: 16.7, hardMs: 33 };

// The camera script's phases, in order; every one must have frames in a measured run.
export const PHASES = ['hold, default view', 'pan along Main Street', 'hold, east end', 'pan to the bridge', 'follow the train in', 'hold on the stopped train', 'zoom in', 'pan back', 'hold, default view'];

export const meetsShare = (within, n) => n > 0 && within * BAR.shareDen >= n * BAR.shareNum;

// run: { settled, errors[], phasesSeen[], expectedPhases[], intervals: { n, within, over33 }, gpu?: { missing, disjoint } }
// Returns { pass, failures[], warnings[] }. A failure is anything that makes the run unusable as a gate; GPU samples
// that are missing or disjoint are reported as warnings with their own counts.
export function f11Verdict(run) {
  const failures = [], warnings = [];
  const { intervals: iv, errors = [], expectedPhases = PHASES, phasesSeen = [] } = run;
  if (run.settled === false) failures.push('settling timed out: the country did not finish building before the run');
  if (errors.length) failures.push(`${errors.length} page error${errors.length === 1 ? '' : 's'}: ${errors[0]}`);
  // a phase name can repeat (the script starts and ends on the default view): compare as a multiset, so a missing last phase is not hidden by the first
  const left = new Map(); for (const p of phasesSeen) left.set(p, (left.get(p) || 0) + 1);
  const missing = expectedPhases.filter(p => { const k = left.get(p) || 0; if (k > 0) left.set(p, k - 1); return k === 0; });
  if (missing.length) failures.push(`camera phase missing: ${missing.join(', ')}`);
  if (!(iv?.n > 0)) failures.push('no frame intervals were measured');
  else {
    if (!meetsShare(iv.within, iv.n)) failures.push(`${iv.n - iv.within} of ${iv.n} intervals over ${BAR.intervalMs} ms; ${iv.within} within is under the ${BAR.shareNum / 10}% rule (needs ${Math.ceil(iv.n * BAR.shareNum / BAR.shareDen)})`);
    if (iv.over33 > 0) failures.push(`${iv.over33} interval${iv.over33 === 1 ? '' : 's'} over ${BAR.hardMs} ms`);
  }
  const g = run.gpu;
  if (g && (g.missing > 0 || g.disjoint > 0)) warnings.push(`GPU timer: ${g.missing || 0} frames without a sample, ${g.disjoint || 0} disjoint`);
  return { pass: failures.length === 0, failures, warnings };
}

// Counts draws and triangles for every pass of each frame. Three resets its counters itself after the shadow pass, so
// by default only the main pass is left to read. Here automatic reset is off and the counters are reset once, just
// before each render: a row's `all` is every pass, `shadow` is what the shadow pass drew (measured around
// shadowMap.render) and `main` is the rest, the figure the earlier runs reported. One row per render, with its frame
// id and whatever tag() returns (time, camera). restore() puts back every handle it replaced.
// Self-contained on purpose: the harness sends this function's source into the page.
export function installPassCounter(renderer, tag) {
  const info = renderer.info, sm = renderer.shadowMap, origRender = renderer.render, origShadow = sm.render, prevAutoReset = info.autoReset;
  const rows = []; let shadow = { calls: 0, triangles: 0 };
  info.autoReset = false;
  sm.render = function (...a) {
    const c = info.render.calls, t = info.render.triangles;
    try { return origShadow.apply(this, a); } finally { shadow = { calls: info.render.calls - c, triangles: info.render.triangles - t }; }
  };
  renderer.render = function (...a) {
    info.reset(); shadow = { calls: 0, triangles: 0 };
    const frame = rows.length;
    try { return origRender.apply(this, a); } finally {
      const all = { calls: info.render.calls, triangles: info.render.triangles };
      rows.push({ frame, ...(tag ? tag() : {}), all, shadow, main: { calls: all.calls - shadow.calls, triangles: all.triangles - shadow.triangles } });
    }
  };
  return { rows, nextFrame: () => rows.length, restore() { renderer.render = origRender; sm.render = origShadow; info.autoReset = prevAutoReset; } };
}
