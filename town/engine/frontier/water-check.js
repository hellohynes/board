// Revised water for the town structure proposal (round 3, review L4): the ground the fit is measured on. Proposal only:
// the terrain generator is not changed by this file; it models the two edits Joshua took so the fit can be measured on
// them before they are built: (1) today's creek is gone and a moved creek joins the river from the east bank;
// (2) a crossing window squares and narrows the river where the east line crosses, with eased bends either side.
// Input is the generator's own water, sampled in the page: a label raster (0 dry, 1 river, 2 creek) and the river's
// centerline. Everything here is plain geometry and testable without a browser.

const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const dense = (pts, step = 0.5) => { const out = [{ x: pts[0][0], z: pts[0][1], s: 0 }]; let s = 0; for (let k = 1; k < pts.length; k++) { const [ax, az] = pts[k - 1], [bx, bz] = pts[k], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / step)); for (let q = 1; q <= n; q++) out.push({ x: ax + (bx - ax) * q / n, z: az + (bz - az) * q / n, s: s + L * q / n }); s += L; } return out; };
const segD = (px, pz, a, b) => { const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / L2)); return { d: Math.hypot(px - a.x - t * dx, pz - a.z - t * dz), t }; };

// where polyline A first crosses polyline B
export function crossingPoint(A, B) {
  for (let i = 1; i < A.length; i++) for (let j = 1; j < B.length; j++) {
    const a = A[i - 1], b = A[i], c = B[j - 1], d = B[j], r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) continue;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { at: [a[0] + r[0] * t, a[1] + r[1] * t], lineDir: [r[0] / Math.hypot(...r), r[1] / Math.hypot(...r)], i, j };
  }
  return null;
}

// grid: { x0, z0, res, nx, nz, label: Uint8Array }; river: [[x, z], ...]; spec: { cross: { at, lineDir }, core, ease, half, creek: { pts, half } }
export function reviseWater(grid, river, spec) {
  const { x0, z0, res, nx, nz, label } = grid, at = (x, z) => { const i = Math.round((x - x0) / res), j = Math.round((z - z0) / res); return i < 0 || j < 0 || i >= nx || j >= nz ? 0 : label[j * nx + i]; };
  const creek0 = dense(spec.creek.pts, 1), creekOnly = (x, z) => { for (let k = 1; k < creek0.length; k++) if (segD(x, z, creek0[k - 1], creek0[k]).d <= spec.creek.half) return true; return false; };
  if (!spec.cross) { const water = (x, z) => (creekOnly(x, z) ? 3 : at(x, z) === 1 ? 1 : 0); return { water, wet: (x, z) => water(x, z) > 0, window: [], square: null, box: null }; }
  const C = dense(river, 0.5);
  // the crossing: the river point nearest the line crossing, the square direction (normal to the line, along the flow)
  let iC = 0; C.forEach((p, i) => { if (Math.hypot(p.x - spec.cross.at[0], p.z - spec.cross.at[1]) < Math.hypot(C[iC].x - spec.cross.at[0], C[iC].z - spec.cross.at[1])) iC = i; });
  const sC = C[iC].s, flow = [C[Math.min(C.length - 1, iC + 4)].x - C[Math.max(0, iC - 4)].x, C[Math.min(C.length - 1, iC + 4)].z - C[Math.max(0, iC - 4)].z];
  let sq = [-spec.cross.lineDir[1], spec.cross.lineDir[0]]; if (sq[0] * flow[0] + sq[1] * flow[1] < 0) sq = [-sq[0], -sq[1]];
  const reach = spec.core + spec.ease;
  // natural half width at each centerline point in the window, by walking out across the flow until dry
  const halfAt = p => { const n = (C.find(q => q.s > p.s + 1) || p), dx = n.x - p.x, dz = n.z - p.z, L = Math.hypot(dx, dz) || 1, nx2 = -dz / L, nz2 = dx / L; let l = 0, r = 0; while (l < 60 && at(p.x + nx2 * l, p.z + nz2 * l) === 1) l += 0.25; while (r < 60 && at(p.x - nx2 * r, p.z - nz2 * r) === 1) r += 0.25; return Math.max(0.5, (l + r) / 2); };
  const win = C.filter(p => Math.abs(p.s - sC) <= reach).map(p => {
    const u = p.s - sC, w = Math.abs(u) <= spec.core ? 1 : smooth(1 - (Math.abs(u) - spec.core) / spec.ease);
    const tx = spec.cross.at[0] + sq[0] * u, tz = spec.cross.at[1] + sq[1] * u, h0 = halfAt(p);
    return { s: p.s, x: p.x + (tx - p.x) * w, z: p.z + (tz - p.z) * w, half: h0 + (spec.half - h0) * w, w, ox: p.x, oz: p.z };
  });
  // the window's own ground: river cells whose nearest centerline point lies in the window are replaced by the new channel
  const nearestS = (x, z) => { let best = 1e9, bs = 0; for (const p of C) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) { best = d; bs = p.s; } } return bs; };
  const bb = [Math.min(...win.map(p => Math.min(p.x, p.ox))) - 70, Math.min(...win.map(p => Math.min(p.z, p.oz))) - 70, Math.max(...win.map(p => Math.max(p.x, p.ox))) + 70, Math.max(...win.map(p => Math.max(p.z, p.oz))) + 70];
  const inBox = (x, z) => x >= bb[0] && x <= bb[2] && z >= bb[1] && z <= bb[3];
  const replaced = new Map(); const repl = (x, z) => { const k = `${Math.round((x - x0) / res)},${Math.round((z - z0) / res)}`; if (!replaced.has(k)) replaced.set(k, Math.abs(nearestS(x, z) - sC) <= reach); return replaced.get(k); };
  const channel = (x, z) => { for (let k = 1; k < win.length; k++) { const { d, t } = segD(x, z, win[k - 1], win[k]); if (d <= win[k - 1].half + (win[k].half - win[k - 1].half) * t) return true; } return false; };
  const creek = dense(spec.creek.pts, 1), creekAt = (x, z) => { for (let k = 1; k < creek.length; k++) if (segD(x, z, creek[k - 1], creek[k]).d <= spec.creek.half) return true; return false; };
  // 0 dry, 1 river, 3 moved creek
  const water = (x, z) => {
    if (creekAt(x, z)) return 3;
    const l = at(x, z);
    if (inBox(x, z)) { if (channel(x, z)) return 1; if (l === 1 && repl(x, z)) return 0; }
    return l === 1 ? 1 : 0;
  };
  return { water, wet: (x, z) => water(x, z) > 0, window: win.map(p => ({ s: +(p.s - sC).toFixed(1), x: +p.x.toFixed(2), z: +p.z.toFixed(2), half: +p.half.toFixed(2), w: +p.w.toFixed(2), ox: +p.ox.toFixed(2), oz: +p.oz.toFixed(2) })), square: sq, box: bb };
}

// The east rail bridge against the rules: one wet run on the line, at most `maxWet` m, its middle within `maxErr` of
// the bridge center, the river within `maxDeg` of square, and every other track point `bank` m from water.
export function bridgeCheck(linePts, wet, center, { maxWet = 5, maxErr = 0.25, maxDeg = 2, bank = 3, step = 0.1, side = 3 } = {}) {
  const P = dense(linePts, step), runs = []; let run = null;
  for (const p of P) { const w = wet(p.x, p.z); if (w && !run) run = { a: p, b: p }; else if (w) run.b = p; else if (run) { runs.push(run); run = null; } }
  if (run) runs.push(run);
  const one = runs.length === 1 ? runs[0] : null, wetM = one ? one.b.s - one.a.s : null, mid = one ? [(one.a.x + one.b.x) / 2, (one.a.z + one.b.z) / 2] : null;
  const errM = mid ? Math.hypot(mid[0] - center[0], mid[1] - center[1]) : null;
  // the river's direction at the crossing, measured on the water itself: the middle of the wet run on two lines
  // parallel to the track `side` m either side of it (the channel's centerline through the bridge)
  const k = P.findIndex(p => Math.hypot(p.x - center[0], p.z - center[1]) < step * 1.5), ld = [P[k + 5].x - P[k - 5].x, P[k + 5].z - P[k - 5].z], L = Math.hypot(...ld), n = [-ld[1] / L, ld[0] / L];
  const midOn = off => { const pts = []; for (let t = -15; t <= 15; t += step) { const x = center[0] + ld[0] / L * t + n[0] * off, z = center[1] + ld[1] / L * t + n[1] * off; if (wet(x, z)) pts.push([x, z]); } return pts.length ? [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length] : null; };
  const m1 = midOn(-side), m2 = midOn(side), rd = m1 && m2 ? [m2[0] - m1[0], m2[1] - m1[1]] : n;
  const cos = Math.abs(ld[0] * rd[0] + ld[1] * rd[1]) / (L * Math.hypot(...rd)), offDeg = Math.abs(90 - Math.acos(Math.min(1, cos)) * 180 / Math.PI);
  // bank clearance: every track point outside the bridge span (wet run plus `bank` each side) keeps `bank` m from water
  let worstBank = Infinity, worstAt = null;
  for (const p of P) {
    if (one && p.s >= one.a.s - bank && p.s <= one.b.s + bank) continue;
    for (let a = 0; a < 16; a++) for (const r of [bank * 0.5, bank]) { const x = p.x + Math.cos(a * Math.PI / 8) * r, z = p.z + Math.sin(a * Math.PI / 8) * r; if (wet(x, z) && r < worstBank) { worstBank = r; worstAt = [+p.x.toFixed(1), +p.z.toFixed(1)]; } }
  }
  const ok = runs.length === 1 && wetM <= maxWet + 1e-9 && errM <= maxErr && offDeg <= maxDeg && worstBank === Infinity;
  return { ok, wetRuns: runs.length, wetM: wetM && +wetM.toFixed(2), centerErrM: errM && +errM.toFixed(2), offSquareDeg: +offDeg.toFixed(2), bankBreachWithinM: worstBank === Infinity ? null : worstBank, bankBreachAt: worstAt };
}

// a line with no bridge: wet runs on it and the nearest water within `bank` m of any point
export function clearOfWater(linePts, wet, bank = 3, step = 0.25) {
  const P = dense(linePts, step); let runs = 0, inRun = false, worst = Infinity;
  for (const p of P) { const w = wet(p.x, p.z); if (w && !inRun) runs++; inRun = w; for (let a = 0; a < 16; a++) for (const r of [bank * 0.5, bank]) if (r < worst && wet(p.x + Math.cos(a * Math.PI / 8) * r, p.z + Math.sin(a * Math.PI / 8) * r)) worst = r; }
  return { wetRuns: runs, bankBreachWithinM: worst === Infinity ? null : worst };
}

// The formation along a line (the trunk work's rule): bridge spans lifted to the higher bank, smoothed over 40 m, the
// grade held to `grade` both ways; reports natural and formation grades, cut and fill. raw: heights every step m.
export function formation(raw, s, wetMask, grade = 0.015) {
  let nat = 0; for (let i = 20; i < raw.length; i++) nat = Math.max(nat, Math.abs(raw[i] - raw[i - 20]) / (s[i] - s[i - 20]));
  const f = raw.map((h, i) => (wetMask[i] ? null : h));
  for (let i = 0; i < f.length; i++) if (f[i] === null) { let a = i; while (a > 0 && f[a - 1] === null) a--; let b = i; while (b < f.length - 1 && f[b + 1] === null) b++; const ha = f[a - 1] ?? f[b + 1], hb = f[b + 1] ?? ha; for (let q = a; q <= b; q++) f[q] = Math.max(ha, hb); i = b; }
  const sm = f.map((_, i) => { let t = 0, c = 0; for (let q = Math.max(0, i - 40); q <= Math.min(f.length - 1, i + 40); q++) { t += f[q]; c++; } return t / c; });
  for (let pass = 0; pass < 3; pass++) { for (let i = 1; i < sm.length; i++) sm[i] = Math.min(Math.max(sm[i], sm[i - 1] - grade * (s[i] - s[i - 1])), sm[i - 1] + grade * (s[i] - s[i - 1])); for (let i = sm.length - 2; i >= 0; i--) sm[i] = Math.min(Math.max(sm[i], sm[i + 1] - grade * (s[i + 1] - s[i])), sm[i + 1] + grade * (s[i + 1] - s[i])); }
  let form = 0, cut = 0, fill = 0; for (let i = 1; i < sm.length; i++) form = Math.max(form, Math.abs(sm[i] - sm[i - 1]) / (s[i] - s[i - 1]));
  raw.forEach((h, i) => { if (wetMask[i]) return; cut = Math.max(cut, h - sm[i]); fill = Math.max(fill, sm[i] - h); });
  return { naturalMaxGradePct: +(nat * 100).toFixed(1), formationMaxGradePct: +(form * 100).toFixed(2), maxCutM: +cut.toFixed(1), maxFillM: +fill.toFixed(1) };
}

// exact distance from a rectangle to the nearest wet cell of a raster (cells as squares of side res) and to a polyline set
export function rectToWater(r, grid, isWet, within) {
  const { x0, z0, res, nx, nz } = grid; let best = Infinity;
  const i0 = Math.max(0, Math.floor((r[0] - within - x0) / res)), i1 = Math.min(nx - 1, Math.ceil((r[2] + within - x0) / res)), j0 = Math.max(0, Math.floor((r[1] - within - z0) / res)), j1 = Math.min(nz - 1, Math.ceil((r[3] + within - z0) / res));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (!isWet(j * nx + i)) continue;
    const cx = x0 + i * res, cz = z0 + j * res, dx = Math.max(r[0] - (cx + res / 2), 0, (cx - res / 2) - r[2]), dz = Math.max(r[1] - (cz + res / 2), 0, (cz - res / 2) - r[3]);
    best = Math.min(best, Math.hypot(dx, dz));
  }
  return best;
}
export function rectToLines(r, segs) {
  let best = Infinity;
  const pd = (p, a, b) => segD(p[0], p[1], { x: a[0], z: a[1] }, { x: b[0], z: b[1] }).d;
  const corners = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], edges = corners.map((c, i) => [c, corners[(i + 1) % 4]]);
  const cross = (p, q, c, d) => { const o = (a, b, e) => Math.sign((b[0] - a[0]) * (e[1] - a[1]) - (b[1] - a[1]) * (e[0] - a[0])); return o(p, q, c) !== o(p, q, d) && o(c, d, p) !== o(c, d, q); };
  for (const [a, b] of segs) {
    if (edges.some(([c, d]) => cross(a, b, c, d))) return 0;
    if ((a[0] >= r[0] && a[0] <= r[2] && a[1] >= r[1] && a[1] <= r[3]) || (b[0] >= r[0] && b[0] <= r[2] && b[1] >= r[1] && b[1] <= r[3])) return 0;
    for (const [c, d] of edges) best = Math.min(best, pd(a, c, d), pd(b, c, d), pd(c, a, b), pd(d, a, b));
  }
  return best;
}
