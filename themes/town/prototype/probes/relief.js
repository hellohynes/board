// Relief and tree cover at the current view: land height spread over the visible land, the share of steep land,
// and the screen share covered by trees (pixels that change when tree objects are hidden).
(() => {
  const R = window.townReview, B = window.sceneReview, scene = R ? R.scene : B.scene, camera = R ? R.cam.camera : B.camera, renderer = R ? R.renderer : B.renderer;
  let land = null; scene.traverse(o => { if (/^(Region terrain|Mill Creek terrain)/.test(o.name)) land = o; });
  // Relief: land vertices that project on screen.
  const v = camera.position.clone(), n = camera.position.clone(), pos = land.geometry.attributes.position, nor = land.geometry.attributes.normal, hs = []; let steep = 0;
  land.updateMatrixWorld();
  for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(land.matrixWorld); const y = v.y; v.project(camera); if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z > 1) continue; hs.push(y); if (nor) { n.fromBufferAttribute(nor, i); if (n.y < Math.cos(12 * Math.PI / 180)) steep++; } }
  hs.sort((a, b) => a - b); const q = p => hs[Math.floor(p * (hs.length - 1))];
  // Tree cover: pixels that change when the trees are hidden.
  const isTree = o => (o.isMesh || o.isInstancedMesh) && !/grass|flower|meadow|reed|wildflower/i.test(o.name) && (/ stand$| model$| card$|stand cards|pine/i.test(o.name) || [o.material].flat().some(m => m && ((m.isMeshLambertMaterial && m.alphaTest >= 0.3 && m.side === 2) || (m.isMeshStandardMaterial && m.vertexColors && Math.abs(m.envMapIntensity - 0.18) < 1e-6))));
  const trees = []; scene.traverse(o => { if (isTree(o) && o.visible) trees.push(o); });
  const grab = () => { renderer.render(scene, camera); const c = document.createElement('canvas'), s = renderer.domElement; c.width = s.width; c.height = s.height; const x = c.getContext('2d'); x.drawImage(s, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
  const a = grab(); trees.forEach(o => o.visible = false); const b = grab(); trees.forEach(o => o.visible = true);
  let ch = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 36) ch++;
  return { reliefP95P5m: +(q(0.95) - q(0.05)).toFixed(2), heightStdM: +Math.sqrt(hs.reduce((s, h) => s + (h - hs.reduce((a, b) => a + b, 0) / hs.length) ** 2, 0) / hs.length).toFixed(2), steepShare12deg: +(steep / hs.length).toFixed(3), treeCoverPct: +(100 * ch / (a.length / 4)).toFixed(1), treeObjects: trees.length, treeNames: [...new Set(trees.map(o => o.name || o.material?.type))].slice(0, 12) };
})()
