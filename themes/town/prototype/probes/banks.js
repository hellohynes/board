// Bank brow: on river banks whose slope faces the camera, the slope face's luma against the grass 4 m up;
// browShare is the share of faces at least 20% darker than their grass.
(async () => {
  const { regionNetwork } = await import('/town/engine/terrain-gen.js');
  const R = window.townReview, S = R.S, cam = R.cam.camera, g = S.terrain.ground.ground, net = regionNetwork(S.layout);
  R.renderer.render(R.scene, cam);
  const gl = R.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, px = new Uint8Array(4), v = new cam.position.constructor();
  const luma = (x, z) => { v.set(x, g(x, z), z).project(cam); if (Math.abs(v.x) > 0.97 || Math.abs(v.y) > 0.97 || v.z > 1) return null; gl.readPixels(Math.round((v.x + 1) / 2 * W), Math.round((v.y + 1) / 2 * H), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]; };
  let n = 0, dark = 0, ratioSum = 0;
  for (const L of net.lines.filter(l => l.kind === 'river')) {
    const P = L.pts;
    for (let i = 1; i < P.length - 1; i += 2) {
      const tx = P[i + 1][0] - P[i - 1][0], tz = P[i + 1][1] - P[i - 1][1], l = Math.hypot(tx, tz), nx = -tz / l, nz = tx / l, half = L.halves?.[i] ?? L.half;
      if (net.crossings.some(c => Math.hypot(c.at[0] - P[i][0], c.at[1] - P[i][1]) < c.span + 8)) continue;
      for (const s of [-1, 1]) {
        if ((nx * s * R.cam.forward.x + nz * s * R.cam.forward.z) < 0.2) continue; // only banks whose face turns to the camera
        const gx = P[i][0] + nx * s * (half + 4), gz = P[i][1] + nz * s * (half + 4), top = g(gx, gz), grass = luma(gx, gz); let fs = 0, fn = 0;
        for (let o = -1.5; o <= 3; o += 0.25) { const x = P[i][0] + nx * s * (half + o), z = P[i][1] + nz * s * (half + o), h = g(x, z); if (h < -0.22 || h > top - 0.25) continue; const y = luma(x, z); if (y !== null) { fs += y; fn++; } }
        if (!fn || grass === null) continue; const face = fs / fn;
        n++; ratioSum += face / grass; if (face / grass < 0.8) dark++;
      }
    }
  }
  return { samples: n, browShare: +(dark / n).toFixed(3), meanFaceToGrass: +(ratioSum / n).toFixed(3) };
})()
