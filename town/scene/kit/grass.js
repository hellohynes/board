// Static grass (scene/baseline/scene.mjs addGrass), unchanged except that its rectangle, try count and outer
// fade are options. Baseline: x in [-28, 21], z in [-23, 20], 92000 tries (about 44 tries per square meter).
import * as T from '../../vendor/three/three.module.js';
import { clamp, drain } from './core.js';

export const GRASS_TRIES_PER_M2 = 92000 / (49 * 43);
const baselineBoundary = (x, z) => clamp(Math.min(x + 28, 21 - x, z + 23, 20 - z) / 4.3);

export function addGrass(kit, opts) { return drain(grassSteps(kit, opts)); }
// The same work as a generator that yields every 800 tries (round 7 frame budget). Output unchanged.
export function* grassSteps(kit, { x0 = -28, w = 49, z0 = -23, h = 43, tries = 92000, boundary = baselineBoundary } = {}) {
  const { ground, rand } = kit;
  const p = [], col = [];
  function vertex(x, y, z, c) { p.push(x, y, z); col.push(c.r, c.g, c.b); }
  for (let i = 0; i < tries; i++) {
    if (i % 800 === 799) yield;
    const x = w * rand() + x0, z = h * rand() + z0, d = ground(x, z, 1), road = ground(x, z, 2), lot = ground(x, z, 3);
    if (d >= -.03 || lot < .03) continue;
    const edge = clamp((d * -1 - .15 - ground(x, z, 4) * .66) / .80) * clamp(lot / 1.4) * boundary(x, z);
    const fringe = clamp((road + .05) / 1.65);
    const cluster = .5 + .24 * Math.sin(x * 2.3 + Math.sin(z * 1.2)) + .22 * Math.sin(z * 2.9 + x * .7);
    if (rand() > (.012 + .988 * fringe * fringe * (3 - 2 * fringe)) * edge * (cluster * .63 + .21)) continue;
    const y = ground(x, z) - .012, height = (.08 + rand() * .18) * (.56 + cluster * .54) * (.44 + .56 * fringe), hue = rand();
    const leaf = new T.Color().setHSL(.162 + rand() * .05, .24 + rand() * .16, .32 + rand() * .14).convertSRGBToLinear();
    const tip = new T.Color().setHSL(hue > .79 ? .12 : .17, .32 + rand() * .13, .39 + rand() * .17).convertSRGBToLinear();
    for (let b = 0; b < 4; b++) {
      const a = rand() * Math.PI * 2, r = .018 + rand() * .022, dx = Math.cos(a), dz = Math.sin(a), hh = height * (.72 + rand() * .48), lean = .025 + rand() * .07;
      vertex(x - dz * r, y, z + dx * r, leaf); vertex(x + dz * r, y, z - dx * r, leaf); vertex(x + dx * lean, y + hh, z + dz * lean, tip);
    }
  }
  yield;
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  const normals = g.attributes.normal; for (let i = 0; i < normals.count; i++) normals.setXYZ(i, .04, .996, .08);
  const mat = kit.grassMaterial || new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const grass = kit.mesh(g, mat, false, true); grass.name = 'Static grass blades';
  return grass;
}
