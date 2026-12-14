// River shape: length, mean and max sinuosity over 60 m windows (path over chord), width range, ponds per river.
(async () => {
  const { regionNetwork } = await import('/town/engine/terrain-gen.js');
  const net = regionNetwork(window.townReview.S.layout);
  return net.lines.filter(l => l.kind === 'river').map(L => {
    let len = 0; for (let i = 1; i < L.pts.length; i++) len += Math.hypot(L.pts[i][0] - L.pts[i - 1][0], L.pts[i][1] - L.pts[i - 1][1]);
    // sinuosity over 60 m windows (path / chord), mean
    const sw = []; let s0 = 0, acc = [0]; for (let i = 1; i < L.pts.length; i++) acc.push(acc[i - 1] + Math.hypot(L.pts[i][0] - L.pts[i - 1][0], L.pts[i][1] - L.pts[i - 1][1]));
    for (let i = 0; i < L.pts.length; i++) { let j = i; while (j < L.pts.length - 1 && acc[j] - acc[i] < 60) j++; if (acc[j] - acc[i] < 59) break; sw.push((acc[j] - acc[i]) / Math.hypot(L.pts[j][0] - L.pts[i][0], L.pts[j][1] - L.pts[i][1])); }
    const hs = (L.halves || [L.half]).map(h => 2 * h);
    return { id: L.id, lengthM: Math.round(len), sinuosity60m: +(sw.reduce((a, b) => a + b, 0) / sw.length).toFixed(3), sinuosityMax: +Math.max(...sw).toFixed(3), widthMinM: +Math.min(...hs).toFixed(1), widthMaxM: +Math.max(...hs).toFixed(1), ponds: (L.ponds || []).length };
  });
})()
