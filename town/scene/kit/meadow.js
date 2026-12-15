// The meadow (scene/baseline/meadow.mjs dressMeadow), split into its three steps so a region can apply the
// blade tint and the flowers per grass chunk: the field (tree shade, dry patches, wear), the ground hook, the
// grass tint and the flower colonies. Unchanged except that the field covers [x0, z0, w, h] on nx by nz cells.
// Baseline: the 88 m square at the origin on 384 by 384 cells; 270 flower groups in x [-29, 22], z [-22, 22].
import * as T from '../../vendor/three/three.module.js';
import { drain } from './core.js';

const clamp = v => Math.max(0, Math.min(1, v));

export function makeMeadowField({ trees, ground, rect = [-44, -44, 88, 88], nx = 384, nz = nx }) {
  const [x0, z0, w, h] = rect, mask = new Uint8Array(nx * nz * 4), shade = new Float32Array(nx * nz);
  const cellX = v => ((v - x0) / w) * nx - .5, cellZ = v => ((v - z0) / h) * nz - .5;
  const coordX = i => (i + .5) / nx * w + x0, coordZ = j => (j + .5) / nz * h + z0;
  // Shade from tree crowns (kept as the maximum), then the mask, over cells i0..i1, j0..j1.
  function shadeTrees(list) {
    for (const [cx, cz, r] of list) {
      const rad = r * 1.42;
      for (let j = Math.max(0, Math.floor(cellZ(cz - rad))); j <= Math.min(nz - 1, Math.ceil(cellZ(cz + rad))); j++)
        for (let i = Math.max(0, Math.floor(cellX(cx - rad))); i <= Math.min(nx - 1, Math.ceil(cellX(cx + rad))); i++) {
          const dx = (coordX(i) - cx) / rad, dz = (coordZ(j) - cz) / rad, q = clamp(1 - dx * dx - dz * dz);
          shade[j * nx + i] = Math.max(shade[j * nx + i], q * q * (3 - 2 * q));
        }
    }
  }
  function paint(i0, i1, j0, j1) {
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = coordX(i), z = coordZ(j), id = j * nx + i, k = id * 4;
      const water = ground(x, z, 1), road = ground(x, z, 2), lot = ground(x, z, 3);
      const grassMask = clamp((road - .12) / .77) * clamp((lot - .15) / .77) * clamp((-water - .36) / .65);
      const field = Math.sin(x * .48 + z * .25 + 1.9 * Math.sin(z * .21)) + Math.cos(z * .52 - x * .21 + .82 * Math.sin(x * .38)) + .34 * Math.sin(x * 1.28 + z * .93);
      const dry = clamp((field - .35) / 1.25) * (1 - shade[id]) * .88;
      const wear = clamp(1 - Math.min(road / 2.0, lot / 1.45)) * (.68 + .26 * Math.sin(x * 1.5 - z * 1.2));
      mask[k] = 255 * shade[id] * grassMask; mask[k + 1] = 255 * dry * grassMask; mask[k + 2] = 255 * wear * grassMask; mask[k + 3] = 255;
    }
  }
  shadeTrees(trees); paint(0, nx - 1, 0, nz - 1);
  const fieldMap = new T.DataTexture(mask, nx, nz, T.RGBAFormat); fieldMap.minFilter = fieldMap.magFilter = T.LinearFilter; fieldMap.needsUpdate = true;
  function sample(x, z) { return 4 * (Math.round(clamp(cellZ(z) / (nz - 1)) * (nz - 1)) * nx + Math.round(clamp(cellX(x) / (nx - 1)) * (nx - 1))); }
  // A region adds trees as it builds country near the view: shade them and repaint [x0, z0, x1, z1].
  function addTrees(list, [ax, az, bx, bz]) {
    shadeTrees(list);
    paint(Math.max(0, Math.floor(cellX(ax))), Math.min(nx - 1, Math.ceil(cellX(bx))), Math.max(0, Math.floor(cellZ(az))), Math.min(nz - 1, Math.ceil(cellZ(bz))));
    fieldMap.needsUpdate = true;
  }
  return { mask, fieldMap, sample, rect, addTrees };
}

// The ground reads the field at its own uv (the field and the ground cover the same rectangle).
export function hookMeadow(material, field) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, ...rest) {
    previous.call(this, shader, ...rest); shader.uniforms.meadowField = { value: field.fieldMap };
    shader.fragmentShader = 'uniform sampler2D meadowField;\n' + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  vec3 meadow=texture2D(meadowField,vUv).rgb;
  diffuseColor.rgb*=mix(vec3(1.),vec3(.55,.68,.66),meadow.r);
  diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.52,1.15,.64)+vec3(.016,.010,0.),meadow.g);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.20,.143,.077),meadow.b*.60);`);
  };
  material.needsUpdate = true;
}

export function tintGrass(grass, field) {
  const { mask, sample } = field;
  const geo = grass.geometry, verts = geo.attributes.position, cols = geo.attributes.color;
  for (let i = 0; i < verts.count; i += 3) {
    const x = verts.getX(i), z = verts.getZ(i), k = sample(x, z), dark = mask[k] / 255, dry = mask[k + 1] / 255, worn = mask[k + 2] / 255;
    for (let d = 0; d < 3; d++) {
      const v = i + d; cols.setXYZ(v, cols.getX(v) * (1 - .43 * dark + .57 * dry), cols.getY(v) * (1 - .32 * dark + .13 * dry), cols.getZ(v) * (1 - .30 * dark - .28 * dry));
      if (d === 2) { verts.setY(v, verts.getY(i) + (verts.getY(v) - verts.getY(i)) * (1 - .72 * worn)); }
    }
  }
  cols.needsUpdate = verts.needsUpdate = true;
}

export function addFlowers(parent, field, ground, opts) { return drain(flowersSteps(parent, field, ground, opts)); }
// The same work as a generator that yields every 10 flower groups (round 7 frame budget). Output unchanged.
export function* flowersSteps(parent, field, ground, { seed = 6317, groups = 270, x0 = -29, w = 51, z0 = -22, h = 44, material } = {}) {
  const { mask, sample } = field;
  let s = seed; const random = () => ((s = Math.imul(s, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  const xyz = [], colors = []; const color = hx => new T.Color(hx).convertSRGBToLinear();
  const stems = color(0x66774a), warm = color(0xe0c976), cream = color(0xe2ddc1), lilac = color(0xad9ab3);
  function tri(a, b, c, t) { xyz.push(...a, ...b, ...c); for (let n = 0; n < 3; n++) colors.push(t.r, t.g, t.b); }
  for (let group = 0; group < groups; group++) {
    if (group % 10 === 9) yield;
    const cx = random() * w + x0, cz = random() * h + z0, k = sample(cx, cz);
    if (mask[k] > 117 || mask[k + 2] > 88 || ground(cx, cz, 1) > -.8 || ground(cx, cz, 2) < .9 || ground(cx, cz, 3) < 1.05) continue;
    if (random() > .42) continue;
    const col = mask[k + 1] > 100 ? warm : random() < .45 ? lilac : cream;
    for (let head = 0; head < 22 + group % 15; head++) {
      const x = cx + (random() + random() - 1) * 1.15, z = cz + (random() + random() - 1) * .84;
      if (ground(x, z, 2) < .75 || ground(x, z, 3) < .85 || ground(x, z, 1) > -.48) continue;
      const y = ground(x, z), ht = .13 + random() * .18, dx = (random() - .5) * .05, x1 = x + dx, cy = y + ht;
      tri([x - .009, y, z], [x + .009, y, z], [x1, cy, z], stems);
      for (let p = 0; p < 5; p++) {
        const a = p * 1.25664 + .31 * head, r = .032 + random() * .024;
        tri([x1, cy, z], [x1 + Math.cos(a - .48) * r, cy + .009, z + Math.sin(a - .48) * r], [x1 + Math.cos(a + .48) * r, cy + .012, z + Math.sin(a + .48) * r], col);
      }
    }
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3)); g.setAttribute('color', new T.Float32BufferAttribute(colors, 3)); g.computeVertexNormals();
  const flowers = new T.Mesh(g, material || new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })); flowers.name = 'Meadow wildflower colonies'; flowers.receiveShadow = true; parent.add(flowers);
  return flowers;
}

// The baseline's one call, for the pixel proof.
export function dressMeadow({ land, grass, trees, worldSize, ground, scene }) {
  const field = makeMeadowField({ trees, ground, rect: [-worldSize / 2, -worldSize / 2, worldSize, worldSize] });
  hookMeadow(land.material, field); tintGrass(grass, field); addFlowers(scene, field, ground);
  return field;
}
