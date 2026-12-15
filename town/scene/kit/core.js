// The baseline scene, split (merge plan step 1). Shared helpers from scene/baseline/scene.mjs, unchanged except
// that the values they closed over (scene, ground, rand, reserve, the clearance audit) arrive in a kit object.
// The same kit feeds the asset agent's baked valley (scene/baseline/split-scene.mjs, the pixel proof) and a region.
import * as T from '../../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../../vendor/three/BufferGeometryUtils.js';

export const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v)), mix = (a, b, t) => a + (b - a) * t;
// The baseline's generator: seed 89641 is the scene's own; other seeds give other, repeatable sequences.
// Run a step generator (the kit's *Steps functions) to the end in one go: the same output as the stepped run.
export function drain(gen) { let r; while (!(r = gen.next()).done); return r.value; }
export function seeded(s) { let seed = s; return () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296; }

// kit fields: scene, parent (where meshes go), ground(x, z, k), rand(), reserve(...), audit (ClearanceAudit),
// treeCrowns, obstacles, waterY, crossings.
export function makeKit(opts) {
  const kit = { T, parent: opts.scene, treeCrowns: [], obstacles: [], crossings: [], ...opts };
  const batch = kit.batch = new Map();
  kit.mesh = function mesh(g, m, cast = true, receive = true) { const o = new T.Mesh(g, m); o.castShadow = cast; o.receiveShadow = receive; kit.parent.add(o); return o; };
  kit.append = function append(name, g, color) {
    if (g.index) g = g.toNonIndexed(); const c = new T.Color(color).convertSRGBToLinear(), a = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
    g.setAttribute('color', new T.BufferAttribute(a, 3)); if (!batch.has(name)) batch.set(name, []); batch.get(name).push(g);
  };
  kit.rod = function rod(name, from, to, r1, r2, color) {
    const A = new T.Vector3(...from), B = new T.Vector3(...to), delta = B.clone().sub(A); const g = new T.CylinderGeometry(r2, r1, delta.length(), 7);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize())); g.translate(...A.add(B).multiplyScalar(0.5).toArray()); kit.append(name, g, color);
  };
  kit.flush = function flush(name, mat) { if (!batch.get(name)?.length) return; const o = kit.mesh(mergeBufferGeometries(batch.get(name)), mat); batch.delete(name); return o; };
  return kit;
}
