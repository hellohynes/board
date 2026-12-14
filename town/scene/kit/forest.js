// Forest stands (scene/baseline/forest-stands.mjs), unchanged except that the stand list, the outer bound,
// the near-detail test and the seed are options. Baseline: its 13 stands, |x|,|z| <= 43, two crossed cards
// within 25 m of (-5, 4), seed 618097. Also returns the instanced meshes so a region can bound them.
// Original branch and leaf atlases. Species share the light direction but have
// different crowns, trunk exposure, bark and stand-density profiles.
export const BASELINE_STANDS = [['ponderosa', -25, -13, 10, 9], ['lodgepole', -11, -25, 12, 10], ['douglas-fir', 4, -29, 14, 11], ['aspen', 14, -11, 8, 10],
  ['aspen', -25, 10, 7, 10], ['douglas-fir', -36, -2, 9, 12], ['ponderosa', 26, 4, 9, 12], ['lodgepole', 25, -23, 12, 13], ['aspen', -29, -32, 8, 10],
  ['douglas-fir', -38, 24, 8, 10], ['ponderosa', 34, 30, 8, 12], ['lodgepole', -3, -39, 13, 8], ['aspen', 14, 34, 7, 7]];

export function speciesArt(T, species, rnd) {
  const c = document.createElement('canvas'); c.width = 192; c.height = 320; const p = c.getContext('2d'), aspen = species === 'aspen';
  const twig = (x, y, X, Y, width, color) => { p.lineWidth = width; p.strokeStyle = color; p.beginPath(); p.moveTo(x, y); p.lineTo(X, Y); p.stroke(); };
  const lean = rnd() * 12 - 6, trunkX = y => 95 + lean * (316 - y) / 304;
  for (let y = 314; y >= 15; y -= 3) {
    const t = (316 - y) / 310;
    twig(trunkX(y), y + 1, trunkX(y - 4), y - 4, (1 - t) * 8 + .6, aspen ? '#d7d3b5' : species === 'ponderosa' ? '#8b6747' : '#635e4e');
    if (aspen && rnd() < .24) twig(trunkX(y) - 2, y, trunkX(y) + rnd() * 2, y + .7, 1.4, '#595c54');
  }
  if (aspen) {
    for (let i = 0; i < 34; i++) {
      const t = i / 35, y = 201 - t * 175 + rnd() * 12, sign = i % 2 ? 1 : -1, ex = trunkX(y) + sign * (18 + 39 * Math.sin(Math.PI * (t * .89 + .07))) * (.55 + rnd() * .45), ey = y - 18 - rnd() * 27;
      twig(trunkX(y), y + 28, ex, ey, 1.6, '#9b9780');
      for (let j = 0; j < 64; j++) {
        const a = rnd() * 6.283, r = Math.sqrt(rnd()), x = ex + Math.cos(a) * r * 22, Y = ey + Math.sin(a) * r * 17;
        p.fillStyle = ['#789051', '#a3ad62', '#92a953', '#c4b663', '#718a51'][Math.floor(rnd() * 5)]; p.beginPath(); p.ellipse(x, Y, 2 + rnd() * 3, 2 + rnd() * 2, rnd() * 2, 0, 6.283); p.fill();
      }
    }
  } else {
    const fir = species === 'douglas-fir', pole = species === 'lodgepole', low = fir ? 287 : pole ? 228 : 189, tiers = fir ? 31 : pole ? 25 : 18;
    for (let j = 0; j < tiers; j++) {
      const t = j / (tiers - 1), y = low * (1 - t) + 12 * t;
      for (const sign of [-1, 1]) {
        const width = (fir ? 81 : pole ? 43 : 74) * Math.pow(1 - t, fir ? .75 : .49) * (.71 + .32 * rnd());
        const lift = fir ? -.09 : pole ? .13 : .22; const ex = trunkX(y) + sign * width, ey = y - width * lift + 3 * rnd();
        twig(trunkX(y), y - 5, ex, ey, Math.max(1, 3 * (1 - t)), '#656b4d');
        for (let k = 0; k < 24; k++) {
          const u = (k + rnd()) / 24, xx = trunkX(y) + (ex - trunkX(y)) * u, yy = y + (ey - y) * u;
          const drop = (1 - u) * (.15 + .65 * rnd()) * width * (fir ? .59 : .44) + 2;
          p.fillStyle = (fir ? ['#486653', '#3c5e4d', '#60836b', '#738965'] : pole ? ['#567958', '#466b56', '#688b60', '#82956d'] : ['#617b55', '#526e50', '#739364', '#889b6a'])[Math.floor(rnd() * 4)];
          p.beginPath(); p.moveTo(xx - sign * 4, yy - 4); p.lineTo(xx + sign * (6 + 5 * rnd()), yy + drop); p.lineTo(xx - sign * (6 + 4 * rnd()), yy + drop * .52); p.fill();
        }
      }
    }
  }
  const tex = new T.CanvasTexture(c); tex.encoding = T.sRGBEncoding; tex.anisotropy = 4; return tex;
}

export function addForestStands({ T, scene, ground, treeCrowns, obstacles }, opts = {}) {
  let seed = opts.seed ?? 618097; const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  const c01 = v => Math.min(1, Math.max(0, v)), smooth = v => (v = c01(v)) * v * (3 - 2 * v);
  const groups = opts.stands || BASELINE_STANDS, tries = opts.tries || 390;
  const outside = opts.outside || ((x, z) => Math.max(Math.abs(x), Math.abs(z)) > 43);
  const detailAt = opts.detail || ((x, z) => Math.hypot(x + 5, z - 4) < 25);
  const blocked = opts.blocked || ((x, z) => obstacles.some(p => x > p.min[0] - .32 && x < p.max[0] + .32 && z > p.min[2] - .32 && z < p.max[2] + .32));
  const trees = {}, occupied = new Map(), key = (x, z) => Math.floor(x) + ',' + Math.floor(z);
  for (const [species, cx, cz, rx, rz] of groups) {
    for (let i = 0; i < tries; i++) {
      const x = cx + (rnd() * 2 - 1) * rx, z = cz + (rnd() * 2 - 1) * rz, r = Math.hypot((x - cx) / rx, (z - cz) / rz), density = smooth(1 - r);
      if (r > 1.04 || rnd() > density * .86 + .018 || outside(x, z) || ground(x, z, 1) > -.66 || ground(x, z, 2) < 1.30 || ground(x, z, 3) < 1.4) continue;
      if (blocked(x, z)) continue;
      let near = false; for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (occupied.has(key(x + k, z + j))) near = true;
      if (near) continue;
      const H = (species === 'aspen' ? 3.3 : 4.1) + rnd() * (species === 'douglas-fir' ? 3.4 : 2.6), width = H * (species === 'lodgepole' ? .42 : .58);
      const tree = { x, z, H, width, y: ground(x, z), tint: .80 + rnd() * .25, flip: rnd() < .5 ? -1 : 1, detail: detailAt(x, z) };
      (trees[species] ??= []).push(tree); occupied.set(key(x, z), 1); treeCrowns.push([x, z, width * .55]);
    }
  }
  const counts = {}, meshes = [], art = opts.art || {};
  for (const [species, list] of Object.entries(trees)) {
    counts[species] = list.length; const material = new T.MeshLambertMaterial({ map: art[species] || speciesArt(T, species, rnd), alphaTest: .32, side: T.DoubleSide });
    const g = new T.PlaneGeometry(1, 1); g.translate(0, .5, 0);
    const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, .2, .83, .52);
    const m = new T.InstancedMesh(g, material, list.reduce((sum, t) => sum + (t.detail ? 2 : 1), 0)), o = new T.Object3D(); let index = 0;
    for (const t of list) {
      for (let j = 0; j < (t.detail ? 2 : 1); j++) {
        o.position.set(t.x, t.y - .025, t.z); o.rotation.y = .56 + (j ? 1.36 : 0); o.scale.set(t.width * t.flip, t.H, 1); o.updateMatrix(); m.setMatrixAt(index, o.matrix); m.setColorAt(index++, new T.Color().setScalar(t.tint));
      }
    }
    m.name = species + ' stand'; m.castShadow = true; m.receiveShadow = true; (opts.parent || scene).add(m); meshes.push(m);
  }
  return { counts, farCards: Object.values(trees).flat().filter(t => !t.detail).length, meshes, trees };
}
