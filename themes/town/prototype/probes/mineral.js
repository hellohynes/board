// Rock on the land: the share of land pixels painted in the gray mineral tones (pale and near gray, as sunlit rock reads), drawn with
// only the land visible so trees, roofs and rails do not count. Runs on the region page and the baseline page.
(() => {
  const R = window.townReview, B = window.sceneReview, scene = R ? R.scene : B.scene, camera = R ? R.cam.camera : B.camera, renderer = R ? R.renderer : B.renderer;
  let land = null; scene.traverse(o => { if (/^(Region terrain|Mill Creek terrain)/.test(o.name)) land = o; });
  const hidden = []; scene.traverse(o => { if ((o.isMesh || o.isSprite || o.isPoints || o.isLine) && o !== land && o.visible) { o.visible = false; hidden.push(o); } });
  const bg = scene.background; scene.background = null; renderer.setClearColor(0xff00ff, 1);
  renderer.render(scene, camera);
  const c = document.createElement('canvas'), s = renderer.domElement; c.width = s.width; c.height = s.height; const x = c.getContext('2d'); x.drawImage(s, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  hidden.forEach(o => o.visible = true); scene.background = bg; renderer.render(scene, camera);
  let n = 0, rock = 0;
  for (let i = 0; i < d.length; i += 16) {
    const r = d[i], g = d[i + 1], b = d[i + 2]; if (r > 240 && b > 240 && g < 20) continue; n++;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 50 && 0.2126 * r + 0.7152 * g + 0.0722 * b > 140) rock++;
  }
  return { landSamples: n, rockShare: +(rock / Math.max(1, n)).toFixed(3) };
})()
