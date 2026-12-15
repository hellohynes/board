// Frond pines and reeds (scene/baseline/scene.mjs pineTexture, addPlants), unchanged except that the pine
// groups and the reed area are options. Baseline defaults are its own valley's.
import * as T from '../../vendor/three/three.module.js';
import { mix, drain } from './core.js';

export function pineTexture(rand) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 192; const ctx = c.getContext('2d');
  function twig(x1, y1, x2, y2, w, color) { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
  twig(64, 191, 64, 7, 3, '#535e39');
  for (let i = 0; i < 100; i++) {
    const y = 10 + rand() * 171, s = rand() > .5 ? 1 : -1, width = (.18 + .82 * Math.sin(y / 192 * Math.PI * .79)) * 57;
    const xx = 64 + s * width * (.58 + rand() * .42), yy = y - 13 - rand() * 19;
    twig(64, y, xx, yy, 1.7, '#577553'); for (let j = 0; j < 14; j++) { const t = j / 14, x = mix(64, xx, t), Y = mix(y, yy, t); twig(x, Y, x + s * (4 + 6 * rand()), Y - (5 + rand() * 13), 1.25, rand() > .48 ? '#88a978' : '#497756'); }
  }
  const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; return t;
}

const BASELINE_GROUPS = [[-20, -10, 6], [8, -14, 6], [14, -8, 4], [-21, 7, 5], [19, 8, 4], [-5, -17, 7], [-13, -23, 8], [-28, -11, 9], [22, -18, 6]];
const baselineReedSpot = ground => (x, z) => { const gx = (x - z + 15.8) * 32 / 3, gy = (x + z - 15.8 + 30) * 32 / 3; return Math.hypot((gx + 87) / 1.3, gy - 287) < 29 || (gx > 32 && gx < 72 && ground(x, z, 4) > .48); };

// opts.groups: [cx, cz, count]; opts.reeds: { tries, x0, w, z0, h, where(x, z) } or null; opts.pineMap: reuse a texture.
export function addPlants(kit, opts = {}) { return drain(plantsSteps(kit, opts)); }
// The same work as a generator that yields after each pine, every 600 reed tries and before each merge (round 7
// frame budget). Output unchanged.
export function* plantsSteps(kit, opts = {}) {
  const { ground, rand, reserve, audit, treeCrowns, rod } = kit;
  const groups = opts.groups || BASELINE_GROUPS;
  const fronds = [], fc = [], fu = [], pines = [];
  for (const [cx, cz, count] of groups) for (let i = 0; i < count; i++) {
    const x = cx + (rand() - .5) * 5.9, z = cz + (rand() - .5) * 5.9, y = ground(x, z);
    if (ground(x, z, 1) > -.45 || ground(x, z, 3) < 1 || pines.some(p => Math.hypot(p[0] - x, p[1] - z) < 1.1)) continue;
    const H = 3.5 + rand() * 2.45, r = H * .217; if (ground(x, z, 2) < 1 || !reserve('pine-' + i + '-' + x, x, z, r, r, y, y + H, true)) continue;
    audit.bearing('pine-root', y, ground(x, z)); pines.push([x, z]); treeCrowns.push([x, z, r]);
    rod('timber', [x, y, z], [x + .07, y + H, z], H * .030, .025, 0x67533c);
    const rings = 11, phase = rand() * 6;
    for (let j = 0; j < rings; j++) {
      const t = j / rings, cy = y + H * (.27 + .70 * t), R = r * (1 - t * .88) * (.84 + .21 * rand()), n = 9 - Math.floor(t * 4);
      for (let k = 0; k < n; k++) {
        const a = phase + k / n * 6.283 + j * 1.64 + (rand() - .5) * .38, dx = Math.cos(a), dz = Math.sin(a), length = R * (.83 + .24 * rand()), wide = length * .38;
        const pts = [[x - dz * wide * .12, cy + .10, z + dx * wide * .12], [x + dz * wide * .12, cy + .10, z - dx * wide * .12],
          [x + dx * length + dz * wide, cy - length * .35, z + dz * length - dx * wide], [x + dx * length - dz * wide, cy - length * .35, z + dz * length + dx * wide],
          [x + dx * length * .53, cy - length * .04 + .09, z + dz * length * .53]];
        const uv = [[0, 0], [1, 0], [1, 1], [0, 1], [.5, .53]], c = new T.Color().setScalar(.65 + .29 * rand() + .12 * t);
        for (const i of [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]) { fronds.push(...pts[i]); fc.push(c.r, c.g, c.b); fu.push(...uv[i]); }
      }
    }
    yield;
  }
  let pineMesh = null;
  if (fronds.length || !opts.groups) {
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(fronds, 3)); g.setAttribute('color', new T.Float32BufferAttribute(fc, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(fu, 2)); g.computeVertexNormals();
    pineMesh = kit.mesh(g, opts.pineMaterial || new T.MeshLambertMaterial({ map: opts.pineMap || pineTexture(rand), vertexColors: true, alphaTest: .24, side: T.DoubleSide }));
  }
  // Reed stems root on the stream bed. Understory is generated with leaf cards below.
  const reeds = opts.reeds === null ? null : { tries: 6300, x0: -14, w: 28, z0: 1.8, h: 28, where: baselineReedSpot(ground), ...(opts.reeds || {}) };
  if (reeds) for (let i = 0; i < reeds.tries; i++) {
    if (i % 600 === 599) yield;
    const x = rand() * reeds.w + reeds.x0, z = rand() * reeds.h + reeds.z0, d = ground(x, z, 1);
    if (d < -.09 || d > .15 || ground(x, z, 2) < .8) continue;
    if (!reeds.where(x, z)) continue;
    if (!reserve('reeds-' + i, x, z, .24, .24, ground(x, z) - .12, ground(x, z) + .8, true)) continue;
    for (let j = 0; j < 9; j++) {
      const z0 = z + (rand() - .5) * .23, x0 = x + (rand() - .5) * .22, y = ground(x0, z0), h = .28 + rand() * .40, off = (rand() - .5) * .20;
      rod('reeds', [x0, y, z0], [x0 + off, y + h, z0 + .04], .014, .006, rand() > .4 ? 0x7d8350 : 0x626e3d);
      if (j % 3 === 0) rod('reeds', [x0 + off, y + h - .07, z0 + .04], [x0 + off + .006, y + h + .018, z0 + .047], .025, .019, 0x695137);
    }
  }
  yield;
  const timber = kit.flush('timber', opts.timberMaterial || new T.MeshStandardMaterial({ vertexColors: true, roughness: .94 })); kit.flush('sage', new T.MeshLambertMaterial({ vertexColors: true }));
  yield;
  const reedMesh = kit.flush('reeds', opts.reedMaterial || new T.MeshStandardMaterial({ vertexColors: true, roughness: .95 }));
  return { pines: pines.length, pineMesh, timber, reedMesh };
}
