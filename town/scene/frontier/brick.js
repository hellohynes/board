// Brick walks beside brick buildings (the model pack has wood walks only): paved fills cut to the gap between decks, at the decks'
// 0.30 m height, bricks laid across the walk like the wooden planks, and a two-step brick stair at a run's end. Drawn from the
// plan's brick fills and its 'brick-steps' modules, merged into one mesh. A stand-in until the pack ships its own brick walk.
import * as T from '../../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../../vendor/three/BufferGeometryUtils.js';

const TILE = 1.28, TOP = 0.30, M = 1.5;   // one texture tile covers 1.28 m: 4 bricks of 0.32 m by 8 courses of 0.16 m
export function brickTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#8d7f6c'; g.fillRect(0, 0, 256, 256);   // mortar
  let seed = 7; const rnd = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;
  for (let row = 0; row < 8; row++) for (let col = -1; col < 4; col++) {
    const x = col * 64 + (row % 2 ? 32 : 0), y = row * 32, v = rnd(), r = 128 + 36 * v + 10 * (rnd() - 0.5), gg = 66 + 26 * v, b = 48 + 18 * v;
    g.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`; g.fillRect(x + 2, y + 2, 60, 28);
  }
  const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
}
// world-planar UVs so every piece continues the same brick course: top faces by (x, z), sides by their wall's axis and y
function planarUV(geo) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    const [u, v] = ay > 0.5 ? [x, z] : ax > 0.5 ? [z, y] : [x, y]; uv[2 * i] = u / TILE; uv[2 * i + 1] = v / TILE;
  }
  geo.setAttribute('uv', new T.BufferAttribute(uv, 2)); return geo;
}
// modules: the plan's modules (the brick steps are drawn); fills: its brick fills [{ x, z, width, depth }]; ground(x, z) the terrain
// height. Returns a mesh, or null with no brick walks.
export function drawBrickWalks(group, modules, ground, fills = []) {
  const list = [...modules.filter(m => m.model === 'brick-steps'), ...fills.map(f => ({ ...f, model: 'brick-fill', rot: 0 }))]; if (!list.length) return null;
  const geos = [], base = new T.Matrix4();
  for (const m of list) {
    const w = m.model === 'brick-fill' ? m.width : M, d = m.model === 'brick-fill' ? m.depth : M;
    let top = -Infinity, low = Infinity;
    for (let i = 0; i <= 3; i++) for (let j = 0; j <= 3; j++) { const h = ground(m.x - w / 2 + w * i / 3, m.z - d / 2 + d * j / 3); top = Math.max(top, h); low = Math.min(low, h); }
    const parts = m.model === 'brick-fill' ? [[w, TOP, d, 0, 0]] : [[M, TOP, M / 2, 0, -M / 4], [M, TOP / 2, M / 2, 0, M / 4]];   // a step: the high half against the walk, a half-height tread beyond
    for (const [w, h, d, ox, oz] of parts) {
      const hh = h + (top - low) + 0.05, box = new T.BoxGeometry(w, hh, d);
      box.translate(ox, -hh / 2 + h, oz);                    // top at h above the grade, foundation down to the lowest ground
      base.makeRotationY(m.rot); box.applyMatrix4(base); box.translate(m.x, top, m.z);
      geos.push(planarUV(box));
    }
  }
  const mat = new T.MeshStandardMaterial({ map: brickTexture(), roughness: 0.95, metalness: 0, color: 0xb9a090 });
  const mesh = new T.Mesh(mergeBufferGeometries(geos), mat); mesh.name = 'brick-walks'; mesh.castShadow = mesh.receiveShadow = true; group.add(mesh);
  return mesh;
}
