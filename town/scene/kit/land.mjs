// The baseline terrain material and its outer landscape (scene/baseline/scene.mjs addHinterland), unchanged
// except that the playable ground is any rectangle [x0, z0, w, h] instead of the 88 m square at the origin.
// lift raises the far ridges for a region whose own edge stands higher than the baseline valley's.
import * as T from '../../vendor/three/three.module.js';
import { mergeVertices } from '../../vendor/three/BufferGeometryUtils.js';
import { clamp, mix } from './core.mjs';

export function makeLandMaterial({ map, ao, bump = map }) {
  return new T.MeshStandardMaterial({ map, envMapIntensity: .17, roughness: .96, metalness: 0, aoMap: ao, aoMapIntensity: 1.30, bumpMap: bump, bumpScale: .034 });
}

export function addHinterland(kit, landMaterial, { rect, lift = 0 }) {
  const { T: _T, ground } = kit; void _T;
  // Join the playable basin to a continuous outer landscape along its actual height.
  const [x0, z0, w, h] = rect, cx = x0 + w / 2, cz = z0 + h / 2, ex = w / 2, ez = h / 2;
  const positions = [], colors = [], steps = 100;
  for (let side = 0; side < 4; side++) {
    function edgePoint(t) { return [[-ex + t * w, -ez], [ex, -ez + t * h], [ex - t * w, ez], [-ex, ez - t * h]][side]; }
    function point(k, n) {
      const [x, z] = edgePoint(k / steps), r = 1 + n * .065, X = x * r, Z = z * r;
      const spine = 7 + 4 * Math.sin(X * .067 + Z * .042) + 3 * Math.cos(Z * .12 - X * .05) + 1.4 * Math.sin(X * .29 + Z * .22) + lift;
      const y = mix(ground(x + cx, z + cz), spine + Math.max(0, -Z * .09), clamp(n / 6));
      return [X + cx, y, Z + cz];
    }
    for (let i = 0; i < steps; i++) for (let n = 0; n < 25; n++) {
      const q = [point(i, n), point(i + 1, n), point(i + 1, n + 1), point(i, n + 1)];
      for (const k of [0, 1, 2, 0, 2, 3]) { const [x, y, z] = q[k]; positions.push(x, y, z); const c = new T.Color(0x536e56).lerp(new T.Color(0x868d87), clamp((y - 5 - lift) / 8)).convertSRGBToLinear(); colors.push(c.r, c.g, c.b); }
    }
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(positions, 3)); g.setAttribute('color', new T.Float32BufferAttribute(colors, 3)); g.computeVertexNormals();
  g.deleteAttribute('normal'); const smooth = mergeVertices(g, .001); smooth.computeVertexNormals();
  const v = smooth.attributes.position, uv = new Float32Array(v.count * 2);
  for (let i = 0; i < v.count; i++) {
    const x = v.getX(i) - cx, z = v.getZ(i) - cz, scale = Math.max(Math.abs(x) / ex, Math.abs(z) / ez);
    uv[2 * i] = x / scale / w + .5; uv[2 * i + 1] = z / scale / h + .5;
  }
  smooth.setAttribute('uv', new T.BufferAttribute(uv, 2)); smooth.setAttribute('uv2', smooth.attributes.uv.clone());
  const mat = landMaterial.clone(); mat.side = T.DoubleSide; const m = kit.mesh(smooth, mat, false, true); m.name = 'Distant mountain ridges'; return m;
}
