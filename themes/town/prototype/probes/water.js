// Water at the default view: each ford's middle against open river nearby (a ford read as a pale patch when its
// water film went clear over pale gravel), and the share of river samples that read pale: luma over 110 and near
// gray, as the old ford blotches did. Grass or a tree hiding the far river (green over blue, or orange) is not pale.
// Bridges and fords left out.
(async () => {
  const { regionNetwork } = await import('/town/engine/terrain-gen.js');
  const R = window.townReview, S = R.S, cam = R.cam.camera, net = regionNetwork(S.layout);
  R.renderer.render(R.scene, cam);
  const gl = R.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, px = new Uint8Array(4), v = new cam.position.constructor();
  const read = (x, z) => { v.set(x, -0.34, z).project(cam); if (Math.abs(v.x) > 0.98 || Math.abs(v.y) > 0.98 || v.z > 1) return null; gl.readPixels(Math.round((v.x + 1) / 2 * W), Math.round((v.y + 1) / 2 * H), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return [px[0], px[1], px[2]]; };
  const luma = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const fords = [];
  for (const c of net.crossings.filter(c => c.kind === 'ford')) {
    const R2 = net.lines.find(l => l.id === c.river), mid = read(...c.at); if (!mid) continue;
    let k = 0, best = 1e9; R2.pts.forEach((p, i) => { const d = Math.hypot(p[0] - c.at[0], p[1] - c.at[1]); if (Math.abs(d - 24) < best) { best = Math.abs(d - 24); k = i; } });
    const open = read(...R2.pts[k]); if (!open) continue;
    fords.push({ at: c.at.map(Math.round), fordLuma: Math.round(luma(mid)), riverLuma: Math.round(luma(open)), ratio: +(luma(mid) / Math.max(1, luma(open))).toFixed(2) });
  }
  let n = 0, pale = 0;
  for (const L of net.lines.filter(l => l.kind === 'river')) for (let i = 1; i < L.pts.length - 1; i++) {
    const P = L.pts, tx = P[i + 1][0] - P[i - 1][0], tz = P[i + 1][1] - P[i - 1][1], l = Math.hypot(tx, tz), half = (L.halves?.[i] ?? L.half) - 1.2;
    if (net.crossings.some(c => Math.hypot(c.at[0] - P[i][0], c.at[1] - P[i][1]) < c.span / 2 + 3)) continue;
    for (let f = -0.75; f <= 0.751; f += 0.25) { const c = read(P[i][0] - tz / l * half * f, P[i][1] + tx / l * half * f); if (!c) continue; n++; if (luma(c) > 110 && Math.max(...c) - Math.min(...c) < 60 && c[1] < c[2] + 30) pale++; }
  }
  return { fords, openRiverSamples: n, paleShare: +(pale / Math.max(1, n)).toFixed(4) };
})()
