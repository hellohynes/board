// Building wall light balance at the current view. Rays from the camera through a pixel grid over each building's
// screen area; a hit on a vertical face of a built piece between deck and eave counts by its world normal against
// the sun: sunward (normal . sun > 0.2) or away (< -0.05). Luma is read from the frame at that pixel.
// awayOverSun under 0.75 means a wall turned from the sun reads clearly shaded.
(async () => {
  const T = await import('/town/vendor/three/three.module.js');
  const R = window.townReview, S = R.S, cam = R.cam.camera, scene = R.scene;
  let sun = null; scene.traverse(o => { if (o.isDirectionalLight) sun = o; });
  const L = sun.position.clone().sub(sun.target.position).normalize();
  R.renderer.render(scene, cam); cam.updateMatrixWorld();
  const gl = R.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, px = new Uint8Array(4), ray = new T.Raycaster(), v = new T.Vector3();
  ray.camera = cam;
  const built = []; S.built.group.traverse(o => { if (o.isMesh && !o.isSkinnedMesh && o.material?.vertexColors) built.push(o); });
  const acc = { sunward: [0, 0], away: [0, 0] };
  for (const p of S.built.picks) {
    const [x0, y0, z0, x1, y1, z1] = p.box; if (y1 - y0 < 2) continue;
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) { v.set(x, y, z).project(cam); a = Math.min(a, v.x); b = Math.max(b, v.x); c = Math.min(c, v.y); d = Math.max(d, v.y); }
    const step = 4 / W * 2;
    for (let sx = Math.max(a, -0.98); sx <= Math.min(b, 0.98); sx += step) for (let sy = Math.max(c, -0.98); sy <= Math.min(d, 0.98); sy += step * W / H) {
      ray.setFromCamera({ x: sx, y: sy }, cam);
      const hit = ray.intersectObjects(built, false)[0]; if (!hit || !hit.face) continue;
      if (hit.point.x < x0 - 0.3 || hit.point.x > x1 + 0.3 || hit.point.z < z0 - 0.3 || hit.point.z > z1 + 0.3 || hit.point.y < y0 + 0.9 || hit.point.y > y1 - 1.2) continue;
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld); if (Math.abs(n.y) > 0.1) continue;
      const ndl = n.x * L.x + n.z * L.z, cls = ndl > 0.2 ? 'sunward' : ndl < -0.05 ? 'away' : null; if (!cls) continue;
      gl.readPixels(Math.round((sx + 1) / 2 * W), Math.round((sy + 1) / 2 * H), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      acc[cls][0]++; acc[cls][1] += 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2];
    }
  }
  const s = acc.sunward[1] / acc.sunward[0], w = acc.away[1] / acc.away[0];
  return { sun: L.toArray().map(c => +c.toFixed(2)), sunwardN: acc.sunward[0], awayN: acc.away[0], sunwardLuma: Math.round(s), awayLuma: Math.round(w), awayOverSun: +(w / s).toFixed(3) };
})()
