// Dressing, from the baseline's plants, woods, rocks and smoke (scene/baseline/scene.mjs), for a region:
// - pine and aspen forests thicken toward the region's edges, groves in open country, never on roads,
//   lots, plats or water. Trees are instanced per 48 m chunk so off-screen chunks are culled.
// - bank stones on the water's edge, and submerged rocks under the water in the deeper channel.
// - reeds only on slow, gentle margins. Grass blades are static (no grass animation) and built only near
//   the camera, in 24 m chunks, then dropped when far away.
// - smoke only where a fact lights a fire (a running run on that lot).
import * as T from '../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../vendor/three/BufferGeometryUtils.js';
import { TILE_M, PLAT, hash32 } from '../engine/region.js';
import { WATER_LEVEL } from '../engine/terrain-gen.js';

const mix = (a, b, t) => a + (b - a) * t;
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s, 1664525) + 1013904223 | 0) >>> 0) / 4294967296; }

function colored(g, color) { if (g.index) g = g.toNonIndexed(); const c = new T.Color(color).convertSRGBToLinear(), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; } g.setAttribute('color', new T.BufferAttribute(a, 3)); return g; }
function rodGeo(from, to, r1, r2, color) { const A = new T.Vector3(...from), B = new T.Vector3(...to), d = B.clone().sub(A), g = new T.CylinderGeometry(r2, r1, d.length(), 6); g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize())); g.translate(...A.add(B).multiplyScalar(0.5).toArray()); g.deleteAttribute('uv'); return colored(g, color); }

// ---- tree variants at unit height (scaled per instance): the baseline's pine fronds and leaf-card crowns
function pineTexture(rand) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 192; const ctx = c.getContext('2d');
  const twig = (x1, y1, x2, y2, w, color) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
  twig(64, 191, 64, 7, 3, '#535e39');
  for (let i = 0; i < 100; i++) { const y = 10 + rand() * 171, s = rand() > 0.5 ? 1 : -1, width = (0.18 + 0.82 * Math.sin(y / 192 * Math.PI * 0.79)) * 57; const xx = 64 + s * width * (0.58 + rand() * 0.42), yy = y - 13 - rand() * 19; twig(64, y, xx, yy, 1.7, '#577553'); for (let j = 0; j < 14; j++) { const t = j / 14, x = mix(64, xx, t), Y = mix(y, yy, t); twig(x, Y, x + s * (4 + 6 * rand()), Y - (5 + rand() * 13), 1.25, rand() > 0.48 ? '#88a978' : '#497756'); } }
  const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; return t;
}
function pineVariant(rand) {
  const fronds = [], fc = [], fu = [], H = 1, r = 0.217, rings = 8, phase = rand() * 6;
  for (let j = 0; j < rings; j++) {
    const t = j / rings, cy = H * (0.27 + 0.70 * t), R = r * (1 - t * 0.88) * (0.84 + 0.21 * rand()), n = 7 - Math.floor(t * 3);
    for (let k = 0; k < n; k++) {
      const a = phase + k / n * 6.283 + j * 1.64 + (rand() - 0.5) * 0.38, dx = Math.cos(a), dz = Math.sin(a), length = R * (0.83 + 0.24 * rand()), wide = length * 0.38;
      const pts = [[-dz * wide * 0.12, cy + 0.02, dx * wide * 0.12], [dz * wide * 0.12, cy + 0.02, -dx * wide * 0.12], [dx * length + dz * wide, cy - length * 0.35, dz * length - dx * wide], [dx * length - dz * wide, cy - length * 0.35, dz * length + dx * wide], [dx * length * 0.53, cy - length * 0.04 + 0.02, dz * length * 0.53]];
      const uv = [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.53]], c = new T.Color().setScalar(0.65 + 0.29 * rand() + 0.12 * t);
      for (const i of [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]) { fronds.push(...pts[i]); fc.push(c.r, c.g, c.b); fu.push(...uv[i]); }
    }
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(fronds, 3)); g.setAttribute('color', new T.Float32BufferAttribute(fc, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(fu, 2)); g.computeVertexNormals();
  const trunk = rodGeo([0, 0, 0], [0.014, H, 0], 0.03, 0.006, 0x67533c);
  return { crown: g, trunk };
}
function leafTexture(rand) {
  const paper = document.createElement('canvas'); paper.width = paper.height = 96; const ctx = paper.getContext('2d');
  for (let j = 0; j < 8; j++) { const a = -2.35 + j * 0.57, ex = 43 + Math.sin(a) * (22 + rand() * 21), ey = 68 - (0.45 + 0.55 * Math.cos(a)) * (34 + rand() * 30); ctx.strokeStyle = '#82847b'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(42, 82); ctx.quadraticCurveTo((42 + ex) / 2 + 3, (82 + ey) / 2 - 1, ex, ey); ctx.stroke(); for (let i = 0; i < 29; i++) { const t = 0.18 + rand() * 0.82, xx = mix(42, ex, t) + (rand() - 0.5) * 14, yy = mix(82, ey, t) + (rand() - 0.5) * 10, tone = 142 + Math.floor(rand() * 107); ctx.fillStyle = `rgb(${tone},${tone},${tone})`; ctx.beginPath(); ctx.ellipse(xx, yy, 2.2 + rand() * 3.0, 1.3 + rand() * 2.3, a + rand(), 0, 6.283); ctx.fill(); } }
  const map = new T.CanvasTexture(paper); map.encoding = T.sRGBEncoding; return map;
}
function aspenVariant(rand, autumn) {
  // Slim pale trunk, a narrow crown of small leaf cards (aspen), unit height.
  const cards = [], R = 0.2;
  const base = new T.Color(autumn ? [0xd3b54a, 0xc9a43e][Math.floor(rand() * 2)] : [0x9aa85a, 0x8fa257, 0xa4b062][Math.floor(rand() * 3)]);
  for (let q = 0; q < 5; q++) {
    const angle = q * 2.4 + rand() * 0.7, spread = R * (0.15 + 0.6 * rand()), cx = spread * Math.cos(angle), cz = spread * Math.sin(angle), cy = 0.55 + 0.38 * (q / 5) + 0.05 * rand(), rr = R * (0.6 + rand() * 0.25);
    for (let j = 0; j < 10; j++) {
      const ang = j * 2.4 + rand(), ey = rand() * 1.8 - 0.7, lat = Math.sqrt(Math.max(0, 1 - ey * ey)), nx = Math.cos(ang) * lat, nz = Math.sin(ang) * lat;
      const pg = new T.PlaneGeometry(rr * 0.95, rr * 1.05); pg.lookAt(new T.Vector3(nx, ey, nz)); pg.translate(cx + nx * rr * 0.8, cy + ey * rr * 0.9, cz + nz * rr * 0.8);
      const ln = pg.attributes.normal, n = new T.Vector3(nx * 0.65, 0.72 + ey * 0.31, nz * 0.65).normalize(); for (let i = 0; i < ln.count; i++) ln.setXYZ(i, n.x, n.y, n.z);
      cards.push(colored(pg, base.clone().multiplyScalar(0.83 + rand() * 0.28).getHex()));
    }
  }
  return { crown: mergeBufferGeometries(cards), trunk: rodGeo([0, 0, 0], [0.01, 0.92, 0], 0.017, 0.006, 0xd9d4c3) };
}

export function buildDressing(group, layout, ground, audit, reserve) {
  const seed = layout.seed, rand = rng(seed ^ 0x5eed);
  const x0 = layout.bounds.u[0] * TILE_M, x1 = layout.bounds.u[1] * TILE_M, z0 = layout.bounds.v[0] * TILE_M, z1 = layout.bounds.v[1] * TILE_M;
  const inPlat = (x, z, pad = 0) => layout.all.some(t => { const u = x / TILE_M - t.origin[0], v = z / TILE_M - t.origin[1]; return t.kind === 'town' || t.kind === 'seat' ? u > PLAT.u0 - 1.5 - pad && u < PLAT.u1 + 1.5 + pad && v > PLAT.overflow.v[0] - 0.8 - pad && v < PLAT.track + 1.2 + pad : u > 1.5 - pad && u < (t.kind === 'homestead' ? 9.6 : 6.5) + pad && v > (t.kind === 'homestead' ? 3.4 : 8.5) - pad && v < 15 + pad; });
  const edge = (x, z) => Math.min(x - x0, x1 - x, z - z0, z1 - z);
  const stats = { pines: 0, aspens: 0, stones: 0, submerged: 0, reeds: 0 };
  // ---- trees
  const pineMap = pineTexture(rng(seed + 1)), leafMap = leafTexture(rng(seed + 2));
  const pines = [0, 1, 2].map(k => pineVariant(rng(seed + 10 + k))), aspens = [0, 1, 2, 3].map(k => aspenVariant(rng(seed + 20 + k), k === 3));
  const pineMat = new T.MeshLambertMaterial({ map: pineMap, vertexColors: true, alphaTest: 0.24, side: T.DoubleSide });
  const leafMat = new T.MeshLambertMaterial({ map: leafMap, vertexColors: true, alphaTest: 0.36, side: T.DoubleSide });
  const barkMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.18 });
  const chunks = new Map(); // key -> { pine: [[] x3], aspen: [[] x4] }
  const CH = 48;
  for (let x = x0 + 1.6; x < x1; x += 3.1) for (let z = z0 + 1.6; z < z1; z += 3.1) {
    const px = x + (rand() - 0.5) * 2.6, pz = z + (rand() - 0.5) * 2.6;
    const e = edge(px, pz), forest = Math.max(0, 1 - e / 70) ** 1.3, grove = Math.max(0, (Math.sin(px * 0.045 + seed) + Math.cos(pz * 0.052 - seed * 0.3) + 0.6 * Math.sin((px + pz) * 0.11)) - 1.25);
    const p = Math.min(0.92, forest * 1.05 + grove * 0.55);
    if (rand() > p) continue;
    if (ground(px, pz, 1) > -2.6 || ground(px, pz, 2) < 3.2 || ground(px, pz, 3) < 5 || inPlat(px, pz)) continue;
    const isPine = e < 40 ? rand() < 0.8 : rand() < 0.35 + 0.4 * (ground(px, pz) > 4 ? 1 : 0);
    const H = isPine ? 4.2 + rand() * 4.2 + (e < 25 ? 2 : 0) : 4.5 + rand() * 3.2, R = isPine ? H * 0.217 : H * 0.2 * 0.9;
    const y = ground(px, pz);
    if (!reserve(`tree-${px.toFixed(2)}-${pz.toFixed(2)}`, px, pz, R, R, y, y + H, true)) continue;
    audit.bearing('tree root', y, ground(px, pz));
    const key = `${Math.floor(px / CH)},${Math.floor(pz / CH)}`;
    if (!chunks.has(key)) chunks.set(key, { pine: [[], [], []], aspen: [[], [], [], []] });
    const m = new T.Matrix4().compose(new T.Vector3(px, y, pz), new T.Quaternion().setFromEuler(new T.Euler(0, rand() * 6.28, 0)), new T.Vector3(H, H, H));
    if (isPine) { chunks.get(key).pine[Math.floor(rand() * 3)].push(m); stats.pines++; } else { chunks.get(key).aspen[rand() < 0.14 ? 3 : Math.floor(rand() * 3)].push(m); stats.aspens++; }
  }
  const treeCrowns = [];
  for (const c of chunks.values()) {
    const put = (geo, mat, list, shadow) => { if (!list.length) return; const im = new T.InstancedMesh(geo, mat, list.length); list.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere?.(); group.add(im); };
    c.pine.forEach((list, k) => { put(pines[k].crown, pineMat, list, true); put(pines[k].trunk, barkMat, list, false); });
    c.aspen.forEach((list, k) => { put(aspens[k].crown, leafMat, list, true); put(aspens[k].trunk, barkMat, list, false); });
    for (const list of [...c.pine, ...c.aspen]) for (const m of list) { const p = new T.Vector3(), s = new T.Vector3(); m.decompose(p, new T.Quaternion(), s); treeCrowns.push([p.x, p.z, s.x * 0.24]); }
  }
  // InstancedMesh in three 0.139 culls by its geometry's sphere at the origin; give each chunk a sphere that covers its instances.
  group.children.filter(o => o.isInstancedMesh).forEach(im => { const box = new T.Box3(), m = new T.Matrix4(), p = new T.Vector3(); for (let i = 0; i < im.count; i++) { im.getMatrixAt(i, m); p.setFromMatrixPosition(m); box.expandByPoint(p); } box.expandByScalar(10); im.geometry = im.geometry.clone(); im.geometry.boundingSphere = box.getBoundingSphere(new T.Sphere()); });

  // ---- stones: bank stones at the water's edge, submerged rocks in the channel
  const rocks = [];
  function stone(x, z, r, h, color, submerged) {
    const g = new T.SphereGeometry(1, 10, 7), v = g.attributes.position;
    for (let i = 0; i < v.count; i++) { const a = v.getX(i), b = v.getY(i), c = v.getZ(i), q = 0.9 + 0.06 * Math.sin(a * 3 + c * 2) * Math.cos(b * 4 - a * 0.7); v.setXYZ(i, a * q, 0.83 * Math.tanh(b * 1.65) + 0.07 * a, c * q); }
    g.scale(r, h, r * 0.64); g.rotateY(rand() * 6); g.translate(x, 0, z);
    let gap = Infinity; for (let i = 0; i < v.count; i++) gap = Math.min(gap, v.getY(i) - ground(v.getX(i), v.getZ(i)));
    g.translate(0, -gap, 0); g.computeBoundingBox(); const bb = g.boundingBox;
    if (submerged && bb.max.y > WATER_LEVEL - 0.06) return; // too shallow here: a submerged rock stays under the surface
    if (!reserve(`stone-${rocks.length}`, x, z, r, r, g.boundingBox.min.y, g.boundingBox.max.y, true)) return;
    let bearing = Infinity; for (let i = 0; i < v.count; i++) bearing = Math.min(bearing, v.getY(i) - ground(v.getX(i), v.getZ(i)));
    audit.bearing(submerged ? 'submerged rock' : 'bank stone', bearing, 0);
    g.computeVertexNormals(); rocks.push(colored(g, color)); submerged ? stats.submerged++ : stats.stones++;
  }
  for (let i = 0; i < 9000 && rocks.length < 900; i++) {
    const x = mix(x0, x1, rand()), z = mix(z0, z1, rand()), d = ground(x, z, 1);
    if (d > -1.8 && d < 0.25 && ground(x, z, 2) > 1.5 && ground(x, z, 3) > 2) { if (rand() < 0.55) { const r = 0.06 + rand() ** 3 * 0.42; stone(x, z, r, r * 0.47, rand() > 0.47 ? 0x968a73 : 0x7c8073, false); } }
    else if (d > 0.8 && rand() < 0.5) { const r = 0.18 + rand() * 0.45; stone(x, z, r, r * 0.42, 0x6f7468, true); }
  }
  const stoneMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.24 });
  if (rocks.length) { const m = new T.Mesh(mergeBufferGeometries(rocks), stoneMat); m.castShadow = m.receiveShadow = true; group.add(m); }

  // ---- reeds on slow, gentle margins only
  const reeds = [];
  for (let i = 0; i < 12000; i++) {
    const x = mix(x0, x1, rand()), z = mix(z0, z1, rand()), d = ground(x, z, 1);
    if (d < -0.5 || d > 0.35 || ground(x, z, 4) < 0.15 || ground(x, z, 2) < 2.5) continue;
    if (!reserve('reeds-' + i, x, z, 0.24, 0.24, ground(x, z) - 0.12, ground(x, z) + 0.8, true)) continue;
    for (let j = 0; j < 6; j++) { const zz = z + (rand() - 0.5) * 0.23, xx = x + (rand() - 0.5) * 0.22, y = ground(xx, zz), h = 0.28 + rand() * 0.4, off = (rand() - 0.5) * 0.2; reeds.push(rodGeo([xx, y, zz], [xx + off, y + h, zz + 0.04], 0.014, 0.006, rand() > 0.4 ? 0x7d8350 : 0x626e3d)); }
    stats.reeds++;
  }
  if (reeds.length) { const m = new T.Mesh(mergeBufferGeometries(reeds), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })); m.receiveShadow = true; group.add(m); }
  for (const t of [pineMat, leafMat, barkMat]) t.userData.keep = true;
  return { treeCrowns, stats, chunkCount: chunks.size };
}

// ---- static grass, built near the camera in 24 m chunks (no wind: the grass does not move).
export function createGrass(group, layout, ground, seed) {
  const CH = 24, live = new Map();
  const mat = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const x0 = layout.bounds.u[0] * TILE_M, x1 = layout.bounds.u[1] * TILE_M, z0 = layout.bounds.v[0] * TILE_M, z1 = layout.bounds.v[1] * TILE_M;
  function build(ci, cj) {
    const rand = rng(hash32(`${ci},${cj}`, seed)), p = [], col = [];
    for (let i = 0; i < 1500; i++) {
      const x = (ci + rand()) * CH, z = (cj + rand()) * CH;
      if (x < x0 || x > x1 || z < z0 || z > z1) continue;
      const d = ground(x, z, 1), road = ground(x, z, 2), lot = ground(x, z, 3);
      if (d > -0.5 || road < 0.35 + rand() * 0.9 || lot < 0.4 + rand() * 0.9) continue; // gradual edges: a ragged, noisy margin
      const cluster = 0.5 + 0.24 * Math.sin(x * 2.3 + Math.sin(z * 1.2)) + 0.22 * Math.sin(z * 2.9 + x * 0.7); if (rand() > cluster * 0.68 + 0.18) continue;
      const y = ground(x, z) - 0.015, height = (0.08 + rand() * 0.18) * (0.68 + cluster * 0.65) * Math.min(1, road / 1.6, lot / 1.6), hue = rand();
      const leaf = new T.Color().setHSL(0.162 + rand() * 0.05, 0.24 + rand() * 0.16, 0.32 + rand() * 0.14).convertSRGBToLinear();
      const tip = new T.Color().setHSL(hue > 0.79 ? 0.12 : 0.17, 0.32 + rand() * 0.13, 0.39 + rand() * 0.17).convertSRGBToLinear();
      for (let b = 0; b < 3; b++) {
        const a = rand() * Math.PI * 2, r = 0.018 + rand() * 0.022, dx = Math.cos(a), dz = Math.sin(a), h = height * (0.72 + rand() * 0.48), lean = 0.025 + rand() * 0.07;
        p.push(x - dz * r, y, z + dx * r, x + dz * r, y, z - dx * r, x + dx * lean, y + h, z + dz * lean); col.push(leaf.r, leaf.g, leaf.b, leaf.r, leaf.g, leaf.b, tip.r, tip.g, tip.b);
      }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    const n = new Float32Array(p.length); for (let i = 0; i < n.length; i += 3) { n[i] = 0.04; n[i + 1] = 0.996; n[i + 2] = 0.08; } g.setAttribute('normal', new T.BufferAttribute(n, 3));
    const m = new T.Mesh(g, mat); m.receiveShadow = true; group.add(m); return m;
  }
  return {
    update(fx, fz) {
      const ci0 = Math.floor((fx - 70) / CH), ci1 = Math.floor((fx + 70) / CH), cj0 = Math.floor((fz - 60) / CH), cj1 = Math.floor((fz + 40) / CH);
      let built = 0;
      for (let i = ci0; i <= ci1; i++) for (let j = cj0; j <= cj1; j++) { const k = `${i},${j}`; if (!live.has(k) && built < 3) { live.set(k, build(i, j)); built++; } }
      for (const [k, m] of live) { const [i, j] = k.split(',').map(Number); if (i < ci0 - 2 || i > ci1 + 2 || j < cj0 - 2 || j > cj1 + 2) { group.remove(m); m.geometry.dispose(); live.delete(k); } }
      return built;
    },
    get count() { return live.size; },
    dispose() { for (const m of live.values()) { group.remove(m); m.geometry.dispose(); } live.clear(); mat.dispose(); },
  };
}

// ---- smoke: soft sprites rising from a chimney while a run is running on that lot
let smokeTex = null;
export function createSmoke(group, sources) {
  smokeTex ||= (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const ctx = c.getContext('2d'), g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32); g.addColorStop(0, 'rgba(210,204,184,.44)'); g.addColorStop(0.45, 'rgba(200,198,183,.20)'); g.addColorStop(1, 'rgba(200,198,183,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c); })();
  const puffs = [];
  for (const s of sources) for (let i = 0; i < 6; i++) { const sp = new T.Sprite(new T.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0.24 })); group.add(sp); puffs.push({ sp, s, i }); }
  return { update(t, reduced) { for (const { sp, s, i } of puffs) { const k = reduced ? 0.35 + i * 0.1 : (t * 0.16 + i / 6) % 1; sp.position.set(s.at[0] + k * 0.78, s.at[1] + k * 2.05, s.at[2] + k * 0.19); sp.scale.setScalar(0.36 + k * 1.12); sp.material.opacity = 0.32 * (1 - k); } } };
}
