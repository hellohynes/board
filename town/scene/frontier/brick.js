// Brick walks beside brick buildings (pack 2.0.5). The brick frontage and the run-end steps are the pack's own models
// (walk-brick-1-5, walk-brick-step), placed by page.js. What the pack cannot supply is a panel cut to a gap: the fill between
// a brick walk and a neighboring wooden deck is any width, 1.8 to 2 m deep. It is cut to length from the panel's own materials
// (granite base, brick paver top, as loaded), the way makeWalkFill cuts wooden fills from walk-straight, and at the panel's
// height, 0.30 m, so the joint has no step. Nothing is scaled; texture coordinates are world planar, one tile per 3 m like the panel.
const TOP = 0.30, SLAB = 0.217, TILE = 3;   // the panel's brick top starts at 0.217 m
export function makeBrickFill(T, template, fills) {
  const mats = new Map(); template.traverse(o => { if (o.material) mats.set(o.material.name, o.material); });
  for (const m of ['granite', 'brick']) if (!mats.has(m)) throw Error('Use the 2.0.5 walk-brick-1-5 as the template');
  const root = new T.Group(), batches = new Map(); root.name = 'Brick fills';
  function box(name, x, y, z, w, h, d) {
    const g = new T.BoxGeometry(w, h, d).toNonIndexed(); g.translate(x, y, z);
    if (!batches.has(name)) batches.set(name, { position: [], normal: [], uv: [] });
    const data = batches.get(name), pos = g.attributes.position, norm = g.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const X = pos.getX(i), Y = pos.getY(i), Z = pos.getZ(i), top = Math.abs(norm.getY(i)) > 0.67, alongX = Math.abs(norm.getX(i)) > 0.65;
      data.position.push(X, Y, Z); data.normal.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      data.uv.push((top ? X : alongX ? Z : X) / TILE, (top ? Z : -Y) / TILE);
    }
    g.dispose();
  }
  for (const f of fills) {
    box('granite', f.x, f.y + SLAB / 2, f.z, f.width, SLAB, f.depth);
    box('brick', f.x, f.y + SLAB + (TOP - SLAB) / 2, f.z, f.width, TOP - SLAB, f.depth);
  }
  for (const [name, data] of batches) {
    const g = new T.BufferGeometry();
    for (const key of ['position', 'normal', 'uv']) g.setAttribute(key, new T.Float32BufferAttribute(data[key], key === 'uv' ? 2 : 3));
    const mesh = new T.Mesh(g, mats.get(name)); mesh.name = `brick fill ${name}`; mesh.castShadow = mesh.receiveShadow = true; root.add(mesh);
  }
  return root;
}
