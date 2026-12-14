// Rail pixels at the default zoom and zoomed in: ties (0.3 m off center), rails (0.72), gravel bed shoulder (1.45),
// ground beyond (3.2). Mean color, saturation and luma of each.
(async () => {
  const { regionNetwork } = await import('/town/engine/terrain-gen.js');
  const R = window.townReview, S = R.S, cam = R.cam.camera, g = S.terrain.ground.ground, net = regionNetwork(S.layout);
  const res = {};
  for (const zoom of [1, 2.2]) {
    R.cam.setZoom(zoom); R.renderer.render(R.scene, cam);
    const gl = R.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, px = new Uint8Array(4), V = cam.position.constructor, v = new V();
    const acc = {}; const add = (k, r, gg, b) => { const a = acc[k] ||= [0, 0, 0, 0, 0]; a[0] += r; a[1] += gg; a[2] += b; a[3] += Math.max(r, gg, b) - Math.min(r, gg, b); a[4]++; };
    for (const L of net.lines.filter(l => l.kind === 'rail')) {
      const P = L.pts;
      for (let i = 2; i < P.length - 2; i += 2) {
        const tx = P[i + 1][0] - P[i - 1][0], tz = P[i + 1][1] - P[i - 1][1], l = Math.hypot(tx, tz), nx = -tz / l, nz = tx / l;
        for (const [k, off] of [['ties', 0.3], ['rails', 0.72], ['bed', 1.45], ['ground', 3.2]]) for (const s of [-1, 1]) {
          const x = P[i][0] + nx * off * s, z = P[i][1] + nz * off * s; v.set(x, g(x, z) + 0.2, z).project(cam);
          if (Math.abs(v.x) > 0.98 || Math.abs(v.y) > 0.98 || v.z > 1) continue;
          gl.readPixels(Math.round((v.x + 1) / 2 * W), Math.round((v.y + 1) / 2 * H), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); add(k, px[0], px[1], px[2]);
        }
      }
    }
    res['zoom' + zoom] = Object.fromEntries(Object.entries(acc).map(([k, a]) => [k, { rgb: [a[0], a[1], a[2]].map(c => Math.round(c / a[4])), sat: Math.round(a[3] / a[4]), luma: Math.round((0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]) / a[4]), n: a[4] }]));
  }
  R.cam.setZoom(1); return res;
})()
