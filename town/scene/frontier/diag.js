// The frontier sample's diagnostic overlay (#diag=1, and on the overview): road and river centerlines, rail colored
// by its planned curvature, reserved corridors and areas, building footprints and their 1 m clearance envelopes,
// surveyed lots, and the station straight with its switches. Drawn over everything, so nothing hides it.
import * as T from '../../vendor/three/three.module.js';

const COLORS = {
  road: 0xf4efe2, street: 0xf4efe2, track: 0xd8c39a, trail: 0xb89a6a, river: 0x4fa3d9,
  straight: 0x9aa6b2, wide: 0x3fbf5f, ok: 0xf0c419, tight: 0xe0412f,
  corridor: 0xff8c1a, area: 0xd36bff, footprint: 0x2fd6d6, envelope: 0xff4fa0, lot: 0xffffff, station: 0xffffff,
};
export function drawDiag(parent, plan, layout, ground, placed) {
  const group = new T.Group(); group.name = 'frontier diag'; group.visible = false; group.renderOrder = 10; parent.add(group);
  // Segments become flat ribbons (WebGL lines are 1 px at any width): a narrow set for the town view and a wide set
  // for the overview, one of them shown at a time.
  const segs = [], c = new T.Color();
  const y = (x, z) => ground(x, z) + 0.35;
  const seg = (a, b, hex) => segs.push([a, b, hex]);
  const poly = (pts, hex) => { for (let k = 1; k < pts.length; k++) seg(pts[k - 1], pts[k], hex); };
  const rect = ([x0, z0, x1, z1], hex, dash = 0) => {
    const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
    for (let k = 1; k < 5; k++) {
      const a = corners[k - 1], b = corners[k], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = dash ? Math.max(1, Math.floor(len / dash)) : 1;
      for (let i = 0; i < n; i += dash ? 2 : 1) { const t0 = i / n, t1 = Math.min(1, (i + 1) / n); seg([a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0], [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1], hex); }
    }
  };
  // centerlines
  for (const L of plan.lines) if (L.kind !== 'rail') poly(L.pts, COLORS[L.kind] ?? 0xffffff);
  // rail by curvature: straight (radius over 1000 m), 150 m or wider, 90 to 150 m, under 90 m
  const band = k => { const r = Math.abs(k) > 1e-9 ? 1 / Math.abs(k) : Infinity; return r > 1000 ? 'straight' : r >= 150 ? 'wide' : r >= 90 ? 'ok' : 'tight'; };
  const radii = {};
  for (const [id, tr] of Object.entries(plan.rail.tracks)) {
    for (let k = 1; k < tr.length; k++) { const b = band((tr[k - 1].k + tr[k].k) / 2); seg([tr[k - 1].x, tr[k - 1].z], [tr[k].x, tr[k].z], COLORS[b]); }
    radii[id] = Math.round(Math.min(...tr.map(p => (Math.abs(p.k) > 1e-9 ? 1 / Math.abs(p.k) : Infinity))));
  }
  // corridors and areas, footprints and envelopes, surveyed lots
  for (const q of plan.corridors) rect(q.rect, COLORS.corridor, 2);
  for (const a of plan.areas) rect(a.rect, COLORS.area, 3);
  for (const b of plan.buildings) { rect(b.rect, COLORS.footprint); rect([b.rect[0] - 1, b.rect[1] - 1, b.rect[2] + 1, b.rect[3] + 1], COLORS.envelope, 1); }
  for (const e of plan.empty) rect(e.rect, COLORS.lot, 0.8);
  // the station straight (corridor and its approaches) and the switches
  const zs = layout.net.stations[0].z;
  for (const x of [plan.station.span[0], plan.station.span[1]]) seg([x, zs - 4], [x, zs + 4], COLORS.station);
  for (const w of plan.rail.switches) { seg([w.x - 1.5, w.z - 1.5], [w.x + 1.5, w.z + 1.5], COLORS.tight); seg([w.x - 1.5, w.z + 1.5], [w.x + 1.5, w.z - 1.5], COLORS.tight); }
  for (const wg of placed.wagons) rect([wg.at[0] - wg.length / 2, wg.at[1] - wg.width / 2, wg.at[0] + wg.length / 2, wg.at[1] + wg.width / 2], COLORS.envelope);
  const ribbons = w => {
    const pos = [], col = [];
    for (const [a, b, hex] of segs) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / len * w / 2, nz = (b[0] - a[0]) / len * w / 2, ya = y(...a), yb = y(...b);
      const q = [[a[0] + nx, ya, a[1] + nz], [a[0] - nx, ya, a[1] - nz], [b[0] - nx, yb, b[1] - nz], [b[0] + nx, yb, b[1] + nz]];
      c.set(hex); for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(...q[k]); col.push(c.r, c.g, c.b); }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    const m = new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, depthTest: false, toneMapped: false, fog: false, side: T.DoubleSide, transparent: true, opacity: 0.9 }));
    m.renderOrder = 10; m.frustumCulled = false; group.add(m); return m;
  };
  const near = ribbons(0.3), wide = ribbons(1.3);
  const setMode = over => { near.visible = !over; wide.visible = over; };
  const sw = (hex, label) => `<div><i style="background:#${hex.toString(16).padStart(6, '0')}"></i>${label}</div>`;
  const legend = [
    '<strong>Diagnostic</strong>',
    sw(COLORS.road, 'road and street centerlines'), sw(COLORS.track, 'alleys and yard track'), sw(COLORS.trail, 'trail'), sw(COLORS.river, 'river and creek'),
    sw(COLORS.straight, 'rail, straight'), sw(COLORS.wide, 'rail, curve 150 m or wider'), sw(COLORS.ok, 'rail, curve 90 to 150 m'), sw(COLORS.tight, 'rail under 90 m (turnouts); switches'),
    sw(COLORS.corridor, 'utility corridors'), sw(COLORS.area, 'station and town areas'), sw(COLORS.footprint, 'footprints'), sw(COLORS.envelope, '1 m clearance; wagons'), sw(COLORS.lot, 'surveyed lots'),
    `<div>smallest radius: ${Object.entries(radii).map(([k, v]) => `${k.replace(/^.*:/, '')} ${v === Infinity ? 'straight' : v + ' m'}`).join(', ')}</div>`,
  ].join('');
  setMode(false);
  return { group, legend, radii, setMode };
}
