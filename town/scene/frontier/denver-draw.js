// Draws the Denver town: streets, rear lanes and walks as ribbons laid on the ground, a pad under each district's block, park
// wedges, the civic square, the footbridge, and a gray box per building at the step's size (the building rule's 5/20/40/80).
// Everything is plain meshes from the placement (engine/frontier/denver-place.js); no model is loaded here, so a step shows its
// graybox until the tower models land (themes/denver.js).
import { WATER_LEVEL } from '../../engine/terrain-gen.js';

const STEP_COLOR = { house: 0xc9a46a, shop: 0xd2b27a, 'brick block': 0xa8553a, tower: 0x8794a6, skyscraper: 0x6f8fb4 };
const WAY = { street: [0xa08a64, 0.2], lane: [0xb9a782, 0.17], freight: [0x8e6b3a, 0.21], walk: [0xe6dcc3, 0.24] };
// a district's hue from its Area id, so the same Area keeps its tint
const hueOf = area => { let h = 0; for (const c of area) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };

// Meshes only: the page adds the returned group. `ground(x, z)` is the terrain sampler.
export function drawDenver(T, parent, { layout, placed }, ground) {
  const group = new T.Group(); group.name = 'denver'; parent.add(group);
  const surfaceY = (x, z) => Math.max(ground(x, z), WATER_LEVEL + 0.2);          // a street over water is a bridge deck at the bank's height
  const mat = (color, extra = {}) => new T.MeshStandardMaterial({ color: new T.Color(color).convertSRGBToLinear(), roughness: 0.95, ...extra });
  const flat = (color, lift) => mat(color, { side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 - lift * 20, polygonOffsetUnits: -2 });

  // a ribbon along a polyline, laid on the ground: a vertex every 1.5 m along and about every 2 m across (the terrain's cell is 1.5 m)
  const ribbon = (pts, half, lift) => {
    const pos = [], idx = [], across = Math.max(1, Math.ceil(half)), row = across + 1; let n = 0;
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.max(1, Math.ceil(L / 1.5)), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], nrm = [-d[1], d[0]];
      for (let s = 0; s <= steps; s++) {
        const x = a[0] + (b[0] - a[0]) * s / steps, z = a[1] + (b[1] - a[1]) * s / steps;
        for (let c = 0; c <= across; c++) { const o = -half + 2 * half * c / across, px = x + nrm[0] * o, pz = z + nrm[1] * o; pos.push(px, surfaceY(px, pz) + lift, pz); }
        if (s) for (let c = 0; c < across; c++) { const p0 = n - row + c, p1 = p0 + 1, q0 = n + c, q1 = q0 + 1; idx.push(p0, p1, q0, p1, q1, q0); }
        n += row;
      }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  };
  // a patch over a convex quad, cols x rows cells, laid on the ground
  const patch = (poly, lift, cols = 8, rows = 6) => {
    const pos = [], idx = [], lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) { const [x, z] = lerp(lerp(poly[0], poly[1], i / cols), lerp(poly[3], poly[2], i / cols), j / rows); pos.push(x, surfaceY(x, z) + lift, z); }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  };
  const add = (geo, material, name) => { const m = new T.Mesh(geo, material); m.name = name; m.receiveShadow = true; group.add(m); return m; };
  const merge = (geos, material, name) => { // one mesh from many indexed geometries (same attributes)
    const pos = [], idx = []; let off = 0;
    for (const g of geos) { const p = g.getAttribute('position').array; for (let i = 0; i < p.length; i++) pos.push(p[i]); for (const i of g.index.array) idx.push(i + off); off += p.length / 3; }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return add(g, material, name);
  };

  // ground cover first (lowest), then lanes, streets, walks on top
  const byKind = { lane: [], street: [], freight: [], walk: [] };
  for (const w of layout.ways) if (byKind[w.kind]) byKind[w.kind].push(w);
  for (const [kind, list] of Object.entries(byKind)) if (list.length) merge(list.map(w => ribbon(w.pts, w.half ?? 1, WAY[kind][1])), flat(WAY[kind][0], WAY[kind][1]), `${kind}s`);
  const boulevard = layout.ways.filter(w => w.seam);
  if (boulevard.length) merge(boulevard.map(w => ribbon(w.pts, w.half, 0.22)), flat(0xc9a064, 0.22), 'boulevard');
  merge([patch(rectToQuad(layout.civic), 0.2, 23, 18)], flat(0xe9dfc6, 0.2), 'civic square');
  // district pads: a pale tint under each placed block so the Areas read as districts
  const pads = new Map();
  for (const d of placed.districts) {
    const hue = hueOf(d.area), color = new T.Color().setHSL(hue / 360, 0.28, 0.62);
    const m = add(patch(d.slot.poly, 0.14, 23, 18), new T.MeshStandardMaterial({ color: color.convertSRGBToLinear(), roughness: 1, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -2 }), `district ${d.area}`);
    pads.set(d.area, m);
  }
  // park wedges
  for (const w of layout.wedges) { const q = w.poly; if (q.length >= 3) add(fan(T, q, surfaceY, 0.12), flat(0x7da35a, 0.12), `park ${w.key}`); }
  // the footbridge: a deck over the rail
  if (layout.bridge) {
    const b = layout.bridge, L = Math.hypot(b.to[0] - b.from[0], b.to[1] - b.from[1]), deck = new T.Mesh(new T.BoxGeometry(L, 0.3, 3), mat(0x5a4632));
    deck.position.set((b.from[0] + b.to[0]) / 2, Math.max(ground(b.from[0], b.from[1]), ground(b.to[0], b.to[1])) + 5.5, (b.from[1] + b.to[1]) / 2); deck.name = 'footbridge'; deck.castShadow = true; group.add(deck);
  }

  // buildings: one box each, standing on the highest ground under its footprint with a foundation down to the lowest
  const boxes = new Map(), pickable = [];
  for (const b of placed.buildings) {
    const f = b.footprint, [w, d] = f.size; let lo = Infinity, hi = -Infinity;
    for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) { const x = f.poly[0][0] + (f.poly[1][0] - f.poly[0][0]) * i / 2 + (f.poly[3][0] - f.poly[0][0]) * j / 2, z = f.poly[0][1] + (f.poly[1][1] - f.poly[0][1]) * i / 2 + (f.poly[3][1] - f.poly[0][1]) * j / 2, g = ground(x, z); lo = Math.min(lo, g); hi = Math.max(hi, g); }
    const total = b.height + (hi - lo), mesh = new T.Mesh(new T.BoxGeometry(w, total, d), mat(STEP_COLOR[b.step] ?? 0xc9a46a));
    mesh.position.set(f.center[0], lo + total / 2, f.center[1]); mesh.rotation.y = -f.rot; mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = `building ${b.id}`; mesh.userData.building = b; group.add(mesh); boxes.set(b.id, mesh); pickable.push(mesh);
  }
  const ray = new T.Raycaster();
  // the building under a ray (a THREE.Ray), nearest first
  const pick = r => { ray.ray.copy(r); const hit = ray.intersectObjects(pickable, false)[0]; return hit ? hit.object.userData.building : null; };
  return { group, boxes, pads, pick };
}

const rectToQuad = r => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
// a flat polygon as a triangle fan about its centroid, laid on the ground
function fan(T, poly, surfaceY, lift) {
  const c = [poly.reduce((t, p) => t + p[0], 0) / poly.length, poly.reduce((t, p) => t + p[1], 0) / poly.length], pos = [c[0], surfaceY(...c) + lift, c[1]], idx = [];
  poly.forEach((p, i) => { pos.push(p[0], surfaceY(p[0], p[1]) + lift, p[1]); idx.push(0, 1 + i, 1 + (i + 1) % poly.length); });
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
