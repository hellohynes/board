// Broadleaf groves and underbrush (scene/baseline/scene.mjs addWoodlands), unchanged except that the grove
// centers and the keep-clear test are options. Baseline: its 15 centers, and no trees within 12 m either
// side of the camera's line through the review focus, more than 8 m in front of it.
import * as T from '../../vendor/three/three.module.js';
import { mix, drain } from './core.js';

const BASELINE_CENTERS = [[-14, -10, 6, 5], [-3, -14, 9, 6], [8, -9, 7, 5], [-23, -3, 7, 5], [13, 6, 5, 4],
  [-16, 10, 4, 4], [4, 12, 4, 4], [-22, -15, 10, 7], [-31, -3, 12, 8], [16, -20, 14, 8],
  [-10, -27, 15, 10], [-25, -25, 15, 10], [23, -4, 14, 9], [27, 12, 16, 10], [-34, 15, 13, 10]];

export function leafTexture(rand) {
  const paper = document.createElement('canvas'); paper.width = paper.height = 96; const ctx = paper.getContext('2d');
  for (let j = 0; j < 8; j++) {
    const a = -2.35 + j * .57, ex = 43 + Math.sin(a) * (22 + rand() * 21), ey = 68 - (.45 + .55 * Math.cos(a)) * (34 + rand() * 30);
    ctx.strokeStyle = '#82847b'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(42, 82); ctx.quadraticCurveTo((42 + ex) / 2 + 3, (82 + ey) / 2 - 1, ex, ey); ctx.stroke();
    for (let i = 0; i < 29; i++) {
      const t = .18 + rand() * .82, xx = mix(42, ex, t) + (rand() - .5) * 14, yy = mix(82, ey, t) + (rand() - .5) * 10, tone = 142 + Math.floor(rand() * 107);
      ctx.fillStyle = 'rgb(' + tone + ',' + tone + ',' + tone + ')'; ctx.beginPath(); ctx.ellipse(xx, yy, 2.2 + rand() * 3.0, 1.3 + rand() * 2.3, a + rand(), 0, 6.283); ctx.fill();
    }
  }
  const map = new T.CanvasTexture(paper); map.encoding = T.sRGBEncoding; return map;
}

// opts.view = { start, forward, right } (baseline keep-clear) or opts.keepClear(x, z) -> true to skip.
export function addWoodlands(kit, opts = {}) { return drain(woodlandsSteps(kit, opts)); }
// The same work as a generator that yields after each tree, every 20 underbrush tries and before each merge, so a
// region can spread a grove over frames (round 7 frame budget). The random sequence and output are unchanged.
export function* woodlandsSteps(kit, opts = {}) {
  const { ground, rand, reserve, audit, treeCrowns, rod, append } = kit;
  // Leaf clusters are small textured cards on forked limbs, with shaded cores.
  const map = opts.leafMap || leafTexture(rand);
  const palette = [0x789349, 0x8a9c58, 0x66894e, 0x84955a, 0xab9b4a, 0xb78542, 0xb8814c];
  const centers = opts.centers || BASELINE_CENTERS;
  const keepClear = opts.keepClear || (({ start, forward, right }) => (x, z) => {
    const screenForward = (x - start.x) * forward.x + (z - start.z) * forward.z;
    return screenForward > 8 && Math.abs((x - start.x) * right.x + (z - start.z) * right.z) < 12;
  })(opts.view);
  const touched = [];
  for (const [a, b, count, radius] of centers) for (let i = 0; i < count; i++) {
    const x = a + (rand() + rand() - 1) * radius, z = b + (rand() + rand() - 1) * radius, y = ground(x, z);
    if (ground(x, z, 1) > -.46 || ground(x, z, 2) < 1.2 || ground(x, z, 3) < 1.4 || touched.some(([u, v]) => Math.hypot(x - u, z - v) < 1.06)) continue;
    if (keepClear(x, z)) continue;
    touched.push([x, z]);
    const H = 2.35 + rand() * 3.15, R = H * (.22 + rand() * .14);
    const autumn = rand() < .14; let base = new T.Color(palette[autumn ? 4 + Math.floor(rand() * 3) : Math.floor(rand() * 4)]);
    if (!reserve('deciduous-' + x, x, z, 1.33 * R, 1.33 * R, y, y + H + R, true)) continue;
    treeCrowns.push([x, z, R * 1.18]); audit.bearing('tree root', y, ground(x, z));
    rod('woods', [x, y, z], [x + .14, y + H * .68, z + .05], H * .029, .048, 0x655f4d);
    for (let q = 0; q < 8; q++) {
      const angle = q * 2.40 + rand() * .7, spread = R * (q === 7 ? .11 : .27 + .74 * rand()), cx = x + spread * Math.cos(angle), cz = z + spread * Math.sin(angle), cy = y + H * (q === 7 ? .94 : .50 + .35 * rand());
      if (q % 2 === 0) rod('woods', [x, y + H * .35, z], [cx, cy, cz], .065, .025, 0x716954);
      const rr = R * (.55 + rand() * .25);
      for (let j = 0; j < 24; j++) {
        const ang = j * 2.4 + rand(), ey = rand() * 1.8 - .70, lat = Math.sqrt(Math.max(0, 1 - ey * ey)), nx = Math.cos(ang) * lat, nz = Math.sin(ang) * lat;
        const pg = new T.PlaneGeometry(rr * (.92 + .30 * rand()), rr * (.86 + .35 * rand()));
        pg.lookAt(new T.Vector3(nx, ey, nz)); pg.translate(cx + nx * rr * .81, cy + ey * rr * .70, cz + nz * rr * .81);
        const ln = pg.attributes.normal, leafNormal = new T.Vector3(nx * .65, .72 + ey * .31, nz * .65).normalize();
        for (let ni = 0; ni < ln.count; ni++) ln.setXYZ(ni, leafNormal.x, leafNormal.y, leafNormal.z);
        append('leaves', pg, base.clone().multiplyScalar(.83 + rand() * .28).getHex());
      }
    }
    yield;
  }
  const brush = opts.underbrush ?? 140;
  for (let i = 0; i < brush; i++) {
    if (i % 20 === 19) yield;
    const c = touched[Math.floor(rand() * touched.length)]; if (!c) continue;
    const x = c[0] + (rand() - .5) * 4, z = c[1] + (rand() - .5) * 4;
    if (ground(x, z, 1) > -.45 || ground(x, z, 2) < .72 || ground(x, z, 3) < .9) continue;
    const r = .22 + rand() * .47; if (!reserve('underbrush-' + i, x, z, r, r, ground(x, z), ground(x, z) + r * 1.7, true)) continue; const tone = rand() > .30 ? 0x71814d : 0x9a884e;
    const rootY = ground(x, z); audit.bearing('shrub root', rootY, ground(x, z));
    for (let j = 0; j < 12; j++) {
      const a = j * 2.4, dx = Math.cos(a), dz = Math.sin(a), top = rootY + r * (.5 + rand() * .8);
      if (j % 3 === 0) rod('woods', [x, rootY, z], [x + dx * r * .32, top, z + dz * r * .32], .021, .009, 0x70664a);
      const g = new T.PlaneGeometry(r * (.8 + rand() * .3), r * .88);
      g.lookAt(new T.Vector3(dx, .55, dz)); g.translate(x + dx * r * .41, top, z + dz * r * .41); append('leaves', g, tone);
    }
  }
  yield;
  const woods = kit.flush('woods', opts.woodMaterial || new T.MeshStandardMaterial({ vertexColors: true, roughness: .9, envMapIntensity: .18 }));
  yield;
  const leaves = kit.flush('leaves', opts.leafMaterial || new T.MeshLambertMaterial({ map, vertexColors: true, alphaTest: .36, side: T.DoubleSide }));
  return { trees: touched.length, woods, leaves, leafMap: map };
}
