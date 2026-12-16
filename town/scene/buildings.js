// Gray-box buildings, props and network pieces for one region, written from the town plan's rules until
// the asset agent's models arrive (decision 1). Every solid is registered with the baseline's clearance
// audit, and every piece that rests on something records a bearing, so the scene check can count
// intersections and floating props at 1 mm.
import * as T from '../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../vendor/three/BufferGeometryUtils.js';
import { TILE_M, LOT_W, PLAT, M, modelTiles, hash32, unit as hunit, isFinished } from '../engine/region.js';
import { regionLines, regionNetwork } from '../engine/terrain-gen.js';
import { seeded } from './kit/core.js';
import { WATER_LEVEL, roadBridgeSpan, padRects, levelCrossings, RAIL_TOP } from '../engine/terrain-gen.js';
import { familyFor, modelName, drawStorefronts } from './storefronts.js';
import { RAIL_OFFSETS, railHeadXZ } from './rail-gauge.js';
import { bufferStopParts } from '../engine/station.js';

const STOREY = 2.3, DECK = 0.3;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
const STYLE = {
  camp: { wall: 0xb9ae95, roof: 0x8d8172, trim: 0x7c705e, max: 1 },
  'railroad-town': { wall: 0xa9a293, roof: 0x5f6460, trim: 0x847a68, max: 2 },
  city: { wall: 0x9c7363, roof: 0x55595a, trim: 0x6f6a63, max: 4 },
};
const GHOST = 0x8b8a84;

// Fill light kept on built pieces, as a share of the shared fill, and their direct sun, as a share of the shared
// sun (see batcher): less fill and a little more sun keep sunlit walls as bright and shade the others.
export const BUILT_FILL = 0.5, BUILT_SUN = 1.3;
// Batches geometry by material; flush() merges each batch into one mesh in the group.
function batcher(group) {
  const lists = new Map();
  const mats = {
    solid: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, envMapIntensity: 0.24 }),
    cloth: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, envMapIntensity: 0.15, side: T.DoubleSide }),
    metal: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.6, envMapIntensity: 0.5 }),
  };
  // Built pieces take less fill (sky, hemisphere and reflection light) than the land, so a wall turned from the
  // sun reads clearly shaded against one facing it (BUILT_SUN keeps the sunlit wall's brightness); the land and the shared lights (kit/lighting.js, also the
  // baseline's) stay as they are.
  for (const m of Object.values(mats)) m.onBeforeCompile = shader => { shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n\tirradiance *= ${BUILT_FILL.toFixed(2)}; iblIrradiance *= ${BUILT_FILL.toFixed(2)};`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n\treflectedLight.directDiffuse *= ${BUILT_SUN.toFixed(2)};`); };
  // shade(x, y, z): an optional per-vertex factor on the color (contact shading under eaves and porch roofs).
  function add(g, color, mat = 'solid', shade = null) {
    if (g.index) g = g.toNonIndexed();
    const c = new T.Color(color).convertSRGBToLinear(), a = new Float32Array(g.attributes.position.count * 3), P = g.attributes.position;
    for (let i = 0; i < a.length; i += 3) { const f = shade ? shade(P.getX(i / 3), P.getY(i / 3), P.getZ(i / 3)) : 1; a[i] = c.r * f; a[i + 1] = c.g * f; a[i + 2] = c.b * f; }
    g.setAttribute('color', new T.BufferAttribute(a, 3)); g.deleteAttribute('uv');
    if (!lists.has(mat)) lists.set(mat, []); lists.get(mat).push(g);
  }
  function flush() {
    for (const [mat, list] of lists) { if (!list.length) continue; const m = new T.Mesh(mergeBufferGeometries(list), mats[mat]); m.castShadow = m.receiveShadow = true; group.add(m); }
    lists.clear();
  }
  return { add, flush };
}

export function buildRegionPieces(group, layout, snap, ground, audit, storefrontKit = {}) {
  const props = []; // near-side prop groups, for the spacing check
  const B = batcher(group), placements = [], misses = [], standIns = [], picks = [], telegraphs = [], cues = [], smoke = [], lamps = [], standers = [], stations = [], walks = [], steps = [];
  const W = (O, u) => (O[0] + u) * TILE_M, Zw = (O, v) => (O[1] + v) * TILE_M;
  const net = regionNetwork(layout), stationBy = new Map(net.stations.map(s => [s.town, s]));
  const effortById = new Map(snap.efforts.map(e => [e.id, e]));
  const runsBy = new Map(); for (const r of snap.runs) if (r.status === 'running') runsBy.set(r.effortId, (runsBy.get(r.effortId) || 0) + 1);
  const leads = new Set(snap.agents.filter(a => a.role === 'lead').map(a => a.effortId));
  const minGround = (x0, z0, x1, z1) => { let m = Infinity; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) m = Math.min(m, ground(x0 + (x1 - x0) * i / 4, z0 + (z1 - z0) * j / 4)); return m; };
  const maxGround = (x0, z0, x1, z1) => { let m = -Infinity; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) m = Math.max(m, ground(x0 + (x1 - x0) * i / 4, z0 + (z1 - z0) * j / 4)); return m; };

  function box(x, y, z, w, h, d, color, mat, id, assembly, rotY = 0) {
    const g = new T.BoxGeometry(w, h, d); if (rotY) g.rotateY(rotY); g.translate(x, y, z); B.add(g, color, mat);
    if (id) { g.computeBoundingBox(); audit.solid(id, assembly || id, g.boundingBox.min.toArray(), g.boundingBox.max.toArray()); }
    return g;
  }
  function rod(a, b, r, color, mat) {
    const A = new T.Vector3(...a), Bv = new T.Vector3(...b), d = Bv.clone().sub(A), g = new T.CylinderGeometry(r, r, d.length(), 6);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize())); g.translate(...A.add(Bv).multiplyScalar(0.5).toArray()); B.add(g, color, mat);
  }
  function gable(x, y, z, w, d, rise, color, overhang = 0.25) {
    // Two sloped planes as thin boxes, ridge along x.
    const half = d / 2 + overhang, pitch = Math.atan2(rise, d / 2), len = Math.hypot(half, rise * half / (d / 2));
    for (const s of [-1, 1]) { const g = new T.BoxGeometry(w + 2 * overhang, 0.12, len); g.rotateX(s * pitch); g.translate(x, y + rise / 2, z + s * half / 2); B.add(g, color); }
    const tri = new T.BufferGeometry(), p = [];
    for (const sx of [-1, 1]) { const X = x + sx * w / 2; p.push(X, y, z - d / 2, X, y, z + d / 2, X, y + rise, z); }
    tri.setAttribute('position', new T.Float32BufferAttribute(p, 3)); tri.computeVertexNormals(); const ng = tri.clone(); B.add(tri, color, 'cloth'); void ng;
  }
  function stake(x, z, id) { const y = ground(x, z); box(x, y + 0.41, z, 0.09, 0.82, 0.09, 0x967048, 'solid', id, id); box(x, y + 0.76, z, 0.1, 0.13, 0.1, 0xede0b8); audit.bearing(id, y, ground(x, z)); }
  const tint = (c, ghost) => ghost ? new T.Color(c).lerp(new T.Color(GHOST), 0.55).getHex() : c;
  // ---- fences: a run of posts along a polyline with two rails between neighbors. A closed run encloses a
  // corral, yard or field; its gate is a gap between two taller posts, closed by a braced leaf. Every rail
  // ends at a post, so no segment floats. Runs are recorded for the fence check.
  const fences = [];
  function fence(id, corners, { closed = true, gateSide = -1, gateAt = 0.5, ghost = false, color = 0x7d6648, ends = [], holds = null } = {}) {
    const pts = closed ? [...corners, corners[0]] : corners, posts = [], col = tint(color, ghost), railCol = tint(0x8a7150, ghost);
    const post = (x, z, tall) => { const y = ground(x, z), h = tall ? 1.3 : 1.05; box(x, y + h / 2, z, 0.12, h, 0.12, col, 'solid', `${id}:post${posts.length}`, id); audit.bearing(`${id}:post`, y, ground(x, z)); posts.push([x, z]); };
    const rails = (a, b) => { const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]), ya = ground(...a), yb = ground(...b);
      for (const yy of [0.5, 0.92]) { const g = new T.BoxGeometry(len, 0.07, 0.05); g.rotateZ(Math.atan2(yb - ya, len)); g.rotateY(-ang); g.translate((a[0] + b[0]) / 2, (ya + yb) / 2 + yy, (a[1] + b[1]) / 2); B.add(g, railCol); } };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
      const gc = i - 1 === gateSide ? clamp(len * gateAt, 1.7, len - 1.7) : null, gate = gc === null ? null : [gc - 1.0, gc + 1.0];
      const n = Math.max(1, Math.ceil(len / 2.4)), stops = [0, len];
      for (let k = 1; k < n; k++) { const s2 = len * k / n; if (!gate || s2 < gate[0] - 0.6 || s2 > gate[1] + 0.6) stops.push(s2); }
      if (gate) stops.push(gate[0], gate[1]);
      stops.sort((p, q) => p - q);
      for (let k = 0; k < stops.length; k++) {
        const s2 = stops[k], at = [a[0] + dx * s2, a[1] + dz * s2], tall = !!gate && (s2 === gate[0] || s2 === gate[1]);
        const shared = (k === 0 && i > 1) || (closed && i === pts.length - 1 && k === stops.length - 1);
        if (!shared) post(...at, tall);
        if (k === 0) continue;
        const prev = stops[k - 1], from = [a[0] + dx * prev, a[1] + dz * prev];
        if (gate && prev === gate[0] && s2 === gate[1]) { // the gate leaf, closed, with a brace
          const ya = ground(...from), yb = ground(...at), ang = Math.atan2(dz, dx), L = s2 - prev - 0.16;
          for (const yy of [0.32, 0.68, 1.04]) { const g = new T.BoxGeometry(L, 0.08, 0.05); g.rotateY(-ang); g.translate((from[0] + at[0]) / 2, (ya + yb) / 2 + yy, (from[1] + at[1]) / 2); B.add(g, railCol); }
          const br = new T.BoxGeometry(Math.hypot(L, 0.72), 0.07, 0.05); br.rotateZ(Math.atan2(0.72, L)); br.rotateY(-ang); br.translate((from[0] + at[0]) / 2, (ya + yb) / 2 + 0.68, (from[1] + at[1]) / 2); B.add(br, railCol);
          continue;
        }
        rails(from, at);
      }
    }
    fences.push({ id, closed, holds, posts: posts.length, gate: gateSide >= 0, ends: closed ? [] : ends, corners: pts.map(p => p.map(v => +v.toFixed(2))) });
  }

  // ---- one building on a lot. look: staked | construction | finished | garden | tent | block
  function building({ id, O, u, v, look, stage, storeys, ghost, effort, extra = {} }) {
    const S = STYLE[stage], x0 = W(O, u[0]) + 0.15, x1 = W(O, u[1]) - 0.15, zb = Zw(O, v[0]) + 0.15, zf = Zw(O, v[1]);
    const w = x1 - x0, cx = (x0 + x1) / 2, shellFront = zf - 1.4, d = shellFront - zb, cz = (zb + shellFront) / 2;
    const y = maxGround(x0, zb, x1, zf + 0.9), base = minGround(x0, zb, x1, zf + 0.9);
    const wall = tint(extra.wall || S.wall, ghost), roof = tint(S.roof, ghost), trim = tint(S.trim, ghost);
    const top = { y: y + DECK + Math.max(1, storeys) * STOREY, x: cx, z: cz };
    if (look === 'staked') {
      for (const [sx, sz] of [[x0, zb], [x1, zb], [x0, zf - 0.2], [x1, zf - 0.2]]) stake(sx, sz, `${id}:stake:${sx.toFixed(1)}:${sz.toFixed(1)}`);
      // the surveyor's tent
      const tx = cx, tz = cz, ty = ground(tx, tz);
      gable(tx, ty, tz, 1.8, 1.6, 1.25, tint(0xd8ceb4, ghost), 0.02); audit.solid(`${id}:tent`, `${id}:tent`, [tx - 0.9, ty, tz - 0.8], [tx + 0.9, ty + 1.25, tz + 0.8]); audit.bearing(`${id}:tent`, ty, ground(tx, tz));
      return { top: { y: ty + 1.6, x: tx, z: tz }, front: zf };
    }
    if (look === 'garden') {
      const gy = minGround(x0, zb, x1, zf);
      for (const zz of [zb, zf - 0.1]) box(cx, gy + 0.45, zz, w, 0.08, 0.06, tint(0x8b7556, ghost), 'solid', `${id}:fence:${zz.toFixed(2)}`, `${id}:fence`);
      for (const xx of [x0, x1]) box(xx, gy + 0.45, (zb + zf - 0.1) / 2, 0.06, 0.08, zf - 0.1 - zb - 0.08, tint(0x8b7556, ghost), 'solid', `${id}:fence:${xx.toFixed(2)}`, `${id}:fence`);
      for (let k = 0; k < 3; k++) { const bz = zb + 0.9 + k * (zf - zb - 1.6) / 2.5, by = ground(cx, bz); box(cx, by + 0.12, bz, w - 1.2, 0.24, 0.8, tint(0x5f7a44, ghost), 'solid', `${id}:bed${k}`, `${id}:bed${k}`); audit.bearing(`${id}:bed${k}`, by, ground(cx, bz)); }
      return { top: { y: gy + 1.2, x: cx, z: (zb + zf) / 2 }, front: zf };
    }
    if (look === 'tent') {
      const ty = ground(cx, (zb + zf) / 2);
      gable(cx, ty, (zb + zf) / 2, w - 0.2, zf - zb - 0.4, 1.5, tint(0xcfc4a6, ghost), 0.02);
      audit.solid(`${id}:tent`, `${id}:tent`, [x0 + 0.1, ty, zb + 0.2], [x1 - 0.1, ty + 1.5, zf - 0.2]); audit.bearing(`${id}:tent`, ty, ground(cx, (zb + zf) / 2));
      return { top: { y: ty + 1.9, x: cx, z: (zb + zf) / 2 }, front: zf };
    }
    // Every finished gray box is recorded where it is drawn, whatever path got here, so the models check sees it.
    if (look === 'finished') standIns.push(id);
    // Foundation from the lowest ground to deck height, so nothing floats on a slope.
    box(cx, (base + y + DECK) / 2, (zb + zf) / 2, w, y + DECK - base, zf - zb, tint(0x797568, ghost), 'solid', `${id}:foundation`, id);
    audit.bearing(`${id}:foundation`, base, minGround(x0, zb, x1, zf));
    const built = look === 'construction' ? Math.max(0.35, storeys * 0.45) : storeys;
    const h = built * STOREY;
    if (look === 'construction') {
      // Partial shell, scaffold to the full storey count, stacked lumber on the deck.
      box(cx, y + DECK + h / 2, cz, w, h, d, tint(0xbcae92, ghost), 'solid', `${id}:shell`, id);
      const sh = storeys * STOREY + 0.6;
      for (const xx of [x0 + 0.08, cx, x1 - 0.08]) for (const zz of [zb + 0.08, shellFront + 0.25]) rod([xx, y + DECK, zz], [xx, y + DECK + sh, zz], 0.05, tint(0x8f7552, ghost));
      for (let k = 1; k <= storeys; k++) box(cx, y + DECK + k * STOREY, shellFront + 0.25, w, 0.06, 0.5, tint(0x9b8058, ghost));
      box(x0 + 0.7, y + DECK + 0.18, zf - 0.6, 1.0, 0.3, 0.5, tint(0xa58a5f, ghost));
    } else {
      box(cx, y + DECK + h / 2, cz, w, h, d, wall, 'solid', `${id}:shell`, id);
      if (stage === 'city') { box(cx, y + DECK + h + 0.35, cz, w + 0.1, 0.7, d + 0.1, wall); box(cx, y + DECK + h + 0.75, cz + 0.05, w + 0.3, 0.12, d + 0.3, trim); }
      else gable(cx, y + DECK + h, cz, w, d, Math.min(1.6, d * 0.32), roof);
      // Door and windows on the front (+Z) face; dark openings when calm.
      const fz = shellFront + 0.03, dark = 0x3e4440;
      box(cx - w * 0.12, y + DECK + 1.05, fz, 0.9, 2.07, 0.06, dark);
      for (let k = 0; k < built; k++) for (const wx of w > 3.5 ? [cx - w * 0.36, cx + w * 0.28] : [cx + w * 0.28]) { if (k === 0 && Math.abs(wx - (cx - w * 0.12)) < 0.9) continue; box(wx, y + DECK + k * STOREY + 1.35, fz, 0.72, 0.95, 0.06, dark); }
      box(cx, y + DECK + 2.45, fz + 0.04, w * 0.55, 0.36, 0.06, tint(0xb5b2a4, ghost)); // the blank sign
      // Chimney for smoke facts, on the rear slope.
      box(x1 - 0.6, y + DECK + h + 0.9, zb + 0.9, 0.45, 1.8, 0.45, tint(0x7b7770, ghost));
    }
    // Contact shading: walls darken toward the eave line (a band 0.6 m deep just outside the shell, dark at the
    // top, the wall's own color at the bottom), where the sun's shadow map is too coarse to show it.
    if (look !== 'construction') { const yt = y + DECK + h, g = new T.BoxGeometry(w + 0.024, 0.6, d + 0.024); g.translate(cx, yt - 0.3, cz); B.add(g, wall, 'solid', (_, yy) => 1 - 0.45 * clamp((yy - (yt - 0.6)) / 0.6, 0, 1)); }
    // Porch: deck and a roof on posts, reaching up to 0.9 m past the lot front toward the street.
    const pf = zf + 0.85;
    box(cx, y + DECK - 0.05, (shellFront + pf) / 2, w, 0.1, pf - shellFront, tint(0x947e63, ghost), 'solid', `${id}:deck`, id);
    if (look !== 'construction') {
      box(cx, y + DECK + 2.75, (shellFront + pf) / 2 + 0.05, w + 0.1, 0.1, pf - shellFront + 0.1, roof);
      // Under the porch roof: the front wall darkens toward the roof, the deck toward the wall.
      { const yr = y + DECK + 2.7, g = new T.BoxGeometry(w - 0.02, 1.0, 0.02); g.translate(cx, yr - 0.5, shellFront + 0.032); B.add(g, wall, 'solid', (_, yy) => 1 - 0.5 * clamp((yy - (yr - 1.0)) / 1.0, 0, 1)); }
      { const g = new T.BoxGeometry(w - 0.02, 0.012, 0.8); g.translate(cx, y + DECK + 0.006, shellFront + 0.4); B.add(g, tint(0x947e63, ghost), 'solid', (_, __, zz) => 1 - 0.45 * clamp(1 - (zz - shellFront) / 0.8, 0, 1)); }
      for (const xx of [x0 + 0.12, x1 - 0.12]) box(xx, y + DECK + 1.35, pf - 0.12, 0.11, 2.7, 0.11, trim);
    }
    if (extra.crossboards) { const fz = shellFront + 0.08; for (const s of [-1, 1]) { const g = new T.BoxGeometry(1.15, 0.1, 0.05); g.rotateZ(s * 0.9); g.translate(cx - w * 0.12, y + DECK + 1.05, fz); B.add(g, 0x6d5a41); } }
    if (extra.weeds) for (let k = 0; k < 9; k++) { const wx = x0 + (k + 0.5) * w / 9, wz = pf + 0.2 + (k % 3) * 0.12, wy = ground(wx, wz); const g = new T.ConeGeometry(0.16, 0.45, 5); g.translate(wx, wy + 0.22, wz); B.add(g, 0x6d7a45); }
    if (extra.gate) { box(cx - w * 0.12, y + DECK + 0.5, pf - 0.05, 1.1, 0.08, 0.06, 0x6f5d44); for (const s of [-1, 1]) box(cx - w * 0.12 + s * 0.55, y + DECK + 0.35, pf - 0.05, 0.07, 0.7, 0.07, 0x6f5d44); box(cx + w * 0.2, y + DECK + 0.25, shellFront + 0.4, 1.2, 0.3, 0.6, 0x7c8579, 'cloth'); }
    if (extra.bunting) { for (let k = 0; k < Math.max(3, Math.round(w / 0.6)); k++) { const g = new T.ConeGeometry(0.12, 0.26, 3); g.rotateX(Math.PI); g.translate(x0 + 0.2 + k * 0.6, y + DECK + 2.55, pf - 0.02); B.add(g, [0xc2b28a, 0x7d8c8a, 0xb7a07a][k % 3], 'cloth'); } rod([cx + w * 0.3, top.y + (stage === 'city' ? 0.8 : 1.4), cz], [cx + w * 0.3, top.y + 3, cz], 0.03, 0x6b6558); box(cx + w * 0.3 + 0.35, top.y + 2.75, cz, 0.7, 0.4, 0.02, 0xbcae8a, 'cloth'); }
    return { top: { y: y + DECK + h + (stage === 'city' ? 0.8 : 1.0), x: cx, z: cz }, front: pf, chimney: [x1 - 0.6, y + DECK + h + 1.85, zb + 0.9], deckY: y + DECK, entrance: [cx - w * 0.12, pf], workSpot: [cx + w * 0.25, y + DECK, pf - 0.45], cx, w, shellFront, doorX: cx - w * 0.12 };
  }
  // ---- one of the asset agent's storefronts on a lot (scene/storefronts.js). The model sits at the lot's center
  // across, its boardwalk front 0.9 m past the lot front (where the gray-box porch ended, and where the town's
  // boardwalk starts), on the highest ground under it, with a foundation down to the lowest. Never scaled.
  function storefront({ id, town, O, u, v, model, ghost, extra = {} }) {
    const b = model.box, A = model.attach, cx = (W(O, u[0]) + W(O, u[1])) / 2, zc = Zw(O, v[1]) + 0.9 - b.max.z;
    const x0 = cx + b.min.x, x1 = cx + b.max.x, z0 = zc + b.min.z, z1 = zc + b.max.z;
    const y = maxGround(x0, z0, x1, z1), base = minGround(x0, z0, x1, z1);
    if (y - base > 0.01) { box(cx, (base + y) / 2, (z0 + z1) / 2, x1 - x0, y - base, z1 - z0, tint(0x797568, ghost), 'solid', `${id}:foundation`, id); audit.bearing(`${id}:foundation`, base, minGround(x0, z0, x1, z1)); }
    else audit.bearing(`${id}:model`, y, maxGround(x0, z0, x1, z1));
    placements.push({ id, town, name: model.name, x: cx, y, z: zc, ghost, lot: [W(O, u[0]), Zw(O, v[0]), W(O, u[1]), Zw(O, v[1])], box: [x0, z0, x1, z1] });
    // Clearance: the deck (boardwalk and floor) and the body behind the facade; the porch above the deck stays
    // open for the people, anvils and desks that stand on it.
    const deckY = y + 0.3, facade = zc + A.entrance[2];
    audit.solid(`${id}:deck`, id, [x0, y, z0], [x1, deckY, z1]);
    audit.solid(`${id}:body`, id, [x0, deckY, z0], [x1, y + b.max.y, facade]);
    const at = k => [cx + A[k][0], y + A[k][1], zc + A[k][2]];
    const tel = at('telegram'), work = at('work'), door = at('entrance'), front = z1;
    if (extra.crossboards) for (const sgn of [-1, 1]) { const g = new T.BoxGeometry(1.15, 0.1, 0.05); g.rotateZ(sgn * 0.9); g.translate(door[0], deckY + 1.05, facade + 0.08); B.add(g, 0x6d5a41); }
    if (extra.weeds) for (let k = 0; k < 9; k++) { const wx = x0 + (k + 0.5) * (x1 - x0) / 9, wz = front + 0.2 + (k % 3) * 0.12, wy = ground(wx, wz); const g = new T.ConeGeometry(0.16, 0.45, 5); g.translate(wx, wy + 0.22, wz); B.add(g, 0x6d7a45); }
    if (extra.gate) { box(door[0], deckY + 0.5, front - 0.05, 1.1, 0.08, 0.06, 0x6f5d44); for (const sgn of [-1, 1]) box(door[0] + sgn * 0.55, deckY + 0.35, front - 0.05, 0.07, 0.7, 0.07, 0x6f5d44); }
    if (extra.bunting) for (let k = 0; k < Math.round((x1 - x0) / 0.6); k++) { const g = new T.ConeGeometry(0.12, 0.26, 3); g.rotateX(Math.PI); g.translate(x0 + 0.3 + k * 0.6, deckY + 2.2, front - 0.02); B.add(g, [0xc2b28a, 0x7d8c8a, 0xb7a07a][k % 3], 'cloth'); }
    const top = { y: y + b.max.y, x: cx, z: zc + (b.min.z + facade - zc) / 2 };
    return { top, telegram: tel, work, front, chimney: [cx + 0.25 * (x1 - x0), top.y + 0.1, top.z], deckY, entrance: [door[0], front], workSpot: at('work-spot-0'), cx, w: x1 - x0, shellFront: facade, doorX: door[0], model: model.name };
  }
  // Which lots get a model: a finished building, and one whose effort has merged a PR (built, by the threshold
  // proposed for construction states; until that is approved, work with no merged PR keeps the scaffold).
  const modelFor = (look, e) => look === 'finished' || (look === 'construction' && (e?.mergedPrs || 0) > 0);
  const storeysOf = (e, stage) => Math.max(1, Math.min(STYLE[stage].max, 1 + Math.floor((e.mergedPrs || 0) / 4)));
  function lookOf(e) {
    if (e.state === 'proposed') return { look: 'staked' };
    if (e.state === 'closed') return e.everShipped ? { look: 'finished' } : { look: 'garden' };
    if (e.state === 'shipped') return { look: 'finished', extra: { bunting: true } };
    if (e.state === 'paused') return { look: e.everShipped ? 'finished' : 'construction', extra: { gate: true } };
    if (e.state === 'stale') return e.everShipped ? { look: 'finished', extra: { crossboards: true, weeds: true } } : { look: 'construction', extra: { weeds: true } };
    return { look: 'construction' };
  }
  function addEffortSignals(e, info, townId, ghost) {
    if ((e.questions || 0) > 0) telegraphs.push({ effort: e, point: info.telegram || [info.top.x - 0.25, info.top.y, info.top.z + 0.35], town: townId });
    if (!ghost && runsBy.get(e.id)) { cues.push({ kind: 'work', effortId: e.id, at: info.work || [info.top.x + 0.9, (info.deckY ?? info.top.y - 1) + 1.2, info.front - 0.5] }); if (info.chimney) smoke.push({ at: info.chimney, effortId: e.id }); }
    if (!ghost && leads.has(e.id)) cues.push({ kind: 'agent', effortId: e.id, at: [info.top.x - 1.2, (info.deckY ?? info.top.y - 1) + 1.75, info.front - 0.35] });
  }
  function pick(id, efforts, info, rect, town) { picks.push({ id, efforts, town, box: [rect[0], (info.deckY ?? info.top.y - 2) - 0.4, rect[1], rect[2], info.top.y, rect[3]], info }); }

  // ---- towns, cabins and homesteads
  for (const t of layout.towns) {
    const O = t.origin, ghost = t.look === 'ghost', stage = t.stage;
    if (t.kind !== 'town') {
      const e = t.effort, lot = t.units[0], { look, extra } = lookOf(e);
      const cab = look === 'finished' || look === 'construction' ? look : look;
      const info = building({ id: `${t.id}:cabin`, O, u: [lot.u[0], lot.u[0] + modelTiles(2)], v: [lot.v[1] - modelTiles(2), lot.v[1]], look: cab, stage: 'camp', storeys: 1, ghost, effort: e, extra: { ...extra, wall: 0x8f7a5c } });
      if (t.kind === 'homestead') {
        const bx0 = W(O, PLAT.barn[0]), bx1 = W(O, PLAT.barn[2]), bz0 = Zw(O, PLAT.barn[1]), bz1 = Zw(O, PLAT.barn[3]), by = maxGround(bx0, bz0, bx1, bz1), bb = minGround(bx0, bz0, bx1, bz1);
        box((bx0 + bx1) / 2, (bb + by + 0.2) / 2, (bz0 + bz1) / 2, bx1 - bx0, by + 0.2 - bb, bz1 - bz0, 0x797568, 'solid', `${t.id}:barn-base`, `${t.id}:barn`); audit.bearing(`${t.id}:barn`, bb, minGround(bx0, bz0, bx1, bz1));
        box((bx0 + bx1) / 2, by + 0.2 + 1.6, (bz0 + bz1) / 2, bx1 - bx0, 3.2, bz1 - bz0, tint(0x8a5a4a, ghost), 'solid', `${t.id}:barn`, `${t.id}:barn`);
        gable((bx0 + bx1) / 2, by + 3.4, (bz0 + bz1) / 2, bx1 - bx0, bz1 - bz0, 1.6, tint(0x5f6460, ghost));
        // A fenced field behind, in the second street's ground: closed, gate on the side facing the house.
        const fx0 = W(O, PLAT.field[0]), fx1 = W(O, PLAT.field[2]), fz0 = Zw(O, PLAT.field[1]), fz1 = Zw(O, PLAT.field[3]);
        fence(`${t.id}:field`, [[fx0, fz0], [fx1, fz0], [fx1, fz1], [fx0, fz1]], { gateSide: 2, gateAt: 0.3 + 0.4 * hunit(`${t.id}:gate`, layout.seed), ghost, color: 0x8b7556, holds: 'crops' });
        // What the fence is for: crop rows across the field (low ridges of grain, a headland left at each end).
        for (let fz = fz0 + 1.2; fz < fz1 - 0.9; fz += 1.15) {
          const g = new T.BoxGeometry(fx1 - fx0 - 2.4, 0.32, 0.55), y = maxGround(fx0 + 1.2, fz - 0.3, fx1 - 1.2, fz + 0.3);
          g.translate((fx0 + fx1) / 2, y + 0.1, fz); B.add(g, tint(fz % 2.3 < 1.15 ? 0xa39a4a : 0x968f45, ghost));
        }
      }
      addEffortSignals(e, info, t.id, ghost);
      pick(t.id, [e.id], info, [W(O, lot.u[0]), Zw(O, lot.v[0]), W(O, lot.u[0] + modelTiles(2)), info.front], t.id);
      continue;
    }
    const finished = [], families = new Map();
    // Storefront family per lot: from its effort, never a bank on a 3-deep lot, never the family to its left.
    // A block is one storefront per LOT_W (two efforts each), so it gets a family per storefront; the lot to its
    // right checks against the last one.
    for (const un of t.units.filter(x => x.kind === 'building' || x.kind === 'block').sort((a, b) => a.row.localeCompare(b.row) || a.u[0] - b.u[0])) {
      const left = [...families.entries()].find(([k]) => { const o = t.units.find(x => x.id === k); return o.row === un.row && o.u[1] === un.u[0]; });
      const depth = (un.v[1] - un.v[0]) * TILE_M / 3; // in the models' 3 m tiles
      let prev = left?.[1].at(-1);
      const list = un.kind === 'block' ? Array.from({ length: Math.round((un.u[1] - un.u[0]) / LOT_W) }, (_, i) => (prev = familyFor(un.efforts[2 * i] || un.efforts[0], depth, prev))) : [familyFor(un.efforts[0], depth, prev)];
      families.set(un.id, list);
    }
    for (const un of [...t.units, ...t.overflow]) {
      const efforts = un.efforts.map(id => effortById.get(id)).filter(Boolean);
      if (!efforts.length) continue;
      let info;
      if (un.kind === 'block') {
        // One storefront model per LOT_W, two efforts each, side by side across the block's frontage.
        const parts = families.get(un.id).map((fam, i) => {
          const pair = efforts.slice(2 * i, 2 * i + 2), id = `${t.id}:${un.id}:${i}`, u = [un.u[0] + i * LOT_W, un.u[0] + (i + 1) * LOT_W];
          const model = storefrontKit[modelName(fam, stage)], { extra } = lookOf(pair[0] || efforts[0]);
          if (!model) misses.push(id);
          const part = model ? storefront({ id, town: t.id, O, u, v: un.v, model, ghost, extra })
            : building({ id, O, u, v: [un.v[1] - modelTiles(2), un.v[1]], look: 'finished', stage, storeys: 2, ghost, extra });
          for (const e of pair) addEffortSignals(e, part, t.id, ghost);
          finished.push({ id, info: part });
          return part;
        });
        info = { ...parts[0], front: Math.max(...parts.map(p => p.front)), top: { ...parts[0].top, y: Math.max(...parts.map(p => p.top.y)) } };
        pick(`${t.id}:${un.id}`, efforts.map(e => e.id), info, [W(O, un.u[0]), Zw(O, un.v[0]), W(O, un.u[1]), info.front], t.id);
        continue;
      }
      if (un.kind === 'tent') info = building({ id: `${t.id}:${un.id}`, O, u: un.u, v: un.v, look: 'tent', stage: 'camp', storeys: 1, ghost });
      else {
        const e = efforts[0], { look, extra } = lookOf(e), model = storefrontKit[modelName(families.get(un.id)[0], stage)];
        // The gray box (staked lot, scaffold) stands on the footprint of the model the lot will get.
        const v = [un.v[1] - modelTiles(model ? model.footprint[1] : 2), un.v[1]];
        if (!model && modelFor(look, e)) misses.push(`${t.id}:${un.id}`);
        if (model && modelFor(look, e)) info = storefront({ id: `${t.id}:${un.id}`, town: t.id, O, u: un.u, v: un.v, model, ghost, extra });
        else info = building({ id: `${t.id}:${un.id}`, O, u: un.u, v, look, stage, storeys: storeysOf(e, stage), ghost, effort: e, extra });
        if (look === 'finished') finished.push({ id: `${t.id}:${un.id}`, info });
      }
      for (const e of efforts) addEffortSignals(e, info, t.id, ghost);
      pick(`${t.id}:${un.id}`, efforts.map(e => e.id), info, [W(O, un.u[0]), Zw(O, un.v[0]), W(O, un.u[1]), info.front], t.id);
    }
    nearSide(t, O, ghost, [...t.units].filter(u => u.row !== 's2').map(u => u.u));
    if (stage !== 'camp') { platform(t, O, ghost); boardwalks(t, O, ghost, [...t.units].filter(u => u.row === 's1').map(u => u.u)); }
    if (!ghost) stationsFor(finished);
    if (!ghost) for (const u of [PLAT.u0 + M(1.2), PLAT.blocks[1][0] - M(3), PLAT.u1 - M(1.2)]) lamps.push([W(O, u), Zw(O, PLAT.rows[1].road[1]) + 0.3]);
  }

  // ---- the seat: town hall, courthouse, land office, telegraph office, post office (dead letters)
  if (layout.seat) { // a planned layout (the frontier sample) draws its own town, so has no seat here
    const t = layout.seat, O = t.origin, stage = t.stage;
    const kinds = { 'town-hall': 2, courthouse: 2, 'land-office': 1, 'telegraph-office': 2, 'post-office': 1 };
    const openDecisions = snap.efforts.filter(e => (e.questions || 0) > 0).length, proposed = snap.efforts.filter(e => e.state === 'proposed').length;
    const deadLetters = (snap.deadLetters || []).filter(d => d.region === layout.region);
    const finished = [];
    for (const inst of t.institutions) {
      // The town hall and courthouse come in one version, used at every stage.
      const model = storefrontKit[inst.id === 'town-hall' || inst.id === 'courthouse' ? inst.id : modelName(inst.id, stage)];
      if (!model) misses.push(`seat:${inst.id}`);
      const info = model ? storefront({ id: `seat:${inst.id}`, town: 'seat', O, u: inst.u, v: inst.v, model, ghost: false })
        : building({ id: `seat:${inst.id}`, O, u: inst.u, v: [inst.v[1] - modelTiles(3), inst.v[1]], look: 'finished', stage, storeys: Math.min(STYLE[stage].max, kinds[inst.id]), ghost: false });
      finished.push({ id: `seat:${inst.id}`, info, inst: inst.id });
      if (inst.id === 'town-hall' && !model) box(info.top.x, info.top.y + 0.6, info.top.z, 1.1, 1.4, 1.1, 0xa29c8c);
      // Courthouse porch: one waiting figure per open decision (up to 8).
      if (inst.id === 'courthouse') for (let k = 0; k < Math.min(8, openDecisions); k++) figure(W(O, inst.u[0]) + 0.6 + k * 0.62, info.front - 0.45, 0x5c6a6e, `seat:court-figure:${k}`, info.deckY);
      if (inst.id === 'land-office') for (let k = 0; k < Math.min(8, proposed); k++) { const g = new T.CylinderGeometry(0.07, 0.07, 0.7, 8); g.rotateZ(Math.PI / 2); g.translate(info.top.x - 1 + (k % 4) * 0.5, info.deckY + 0.08 + 0.14 * Math.floor(k / 4), info.front - 0.4); B.add(g, 0xe2d6b4, 'cloth'); }
      if (inst.id === 'post-office') { for (let k = 0; k < Math.min(8, deadLetters.length); k++) box(info.top.x - 1.1 + (k % 4) * 0.55, info.deckY + 0.22 + 0.36 * Math.floor(k / 4), info.front - 0.45, 0.42, 0.36, 0.42, 0xc9b996, 'cloth'); }
      pick(`seat:${inst.id}`, [], info, [W(O, inst.u[0]), Zw(O, inst.v[0]), W(O, inst.u[1]), info.front], 'seat');
      picks.at(-1).institution = inst.id; picks.at(-1).detail = inst.id === 'post-office' ? deadLetters.map(d => d.title) : inst.id === 'courthouse' ? [`${openDecisions} open decisions`] : inst.id === 'land-office' ? [`${proposed} proposed efforts`] : [];
    }
    nearSide(t, O, false, t.institutions.map(i => i.u));
    if (stage !== 'camp') { platform(t, O, false); boardwalks(t, O, false, t.institutions.map(i => i.u)); }
    stationsFor(finished);
  }

  // A waiting figure (the asset agent's worker, placed by scene/movers.js); its footprint stays in the audit.
  function figure(x, z, color, id, deck) {
    const y = deck ?? ground(x, z);
    audit.solid(id, id, [x - 0.2, y, z - 0.15], [x + 0.2, y + 1.76, z + 0.15]); audit.bearing(id, y, deck ?? ground(x, z));
    standers.push({ id, at: [x, y, z], yaw: (hunit(id, layout.seed) - 0.5) * 0.8 });
  }

  // Near side of street 1: low pieces only (decision 2), so the street stays in view. Props come in groups
  // across from buildings, with open ground between groups: a freight wagon with its load, a hitching rail
  // with a trough, a yard of crates and barrels, and at most one corral per town. Type, size and turn vary;
  // the random is seeded by the town, so a town looks the same on every visit.
  function nearSide(t, O, ghost, fronts) {
    const z0 = Zw(O, PLAT.dress[0]), z1 = Zw(O, PLAT.dress[1]), rand = seeded(hash32(`${t.id}:props`, layout.seed) || 1), r = (a, b) => a + (b - a) * rand();
    const cross = [W(O, PLAT.cross[0]) - 1.5, W(O, PLAT.cross[1]) + 1.5];
    // The depot stands at the back of the near side: no props across its width.
    const st = stationBy.get(t.id), depot = st && [st.depotX - 7, st.depotX + 7];
    let lastEnd = -Infinity, corral = false, k = 0;
    // Footprints taken in this town's near side (circles): a piece that would touch another is not placed.
    const taken = [], free = (x, z, rad) => !taken.some(([a, b, c]) => Math.hypot(x - a, z - b) < rad + c + 0.08), take = (x, z, rad) => (taken.push([x, z, rad]), true);
    // Place a piece: geometry built at the origin, turned by yaw, set on the ground at (x, z) (+ lift).
    const put = (g, x, z, yaw, color, lift = 0) => { if (yaw) g.rotateY(yaw); g.computeBoundingBox(); const y = ground(x, z) + lift - g.boundingBox.min.y; g.translate(x, y, z); B.add(g, tint(color, ghost)); g.computeBoundingBox(); return g.boundingBox; };
    const solid = (id, bb, asm) => audit.solid(id, asm, bb.min.toArray(), bb.max.toArray());
    function crate(id, asm, x, z, size, yaw, on = null) {
      if (!on && !(free(x, z, size * 0.75) && take(x, z, size * 0.75))) return null;
      const g = new T.BoxGeometry(size, size * r(0.8, 1), size * r(0.85, 1.1)), lift = on ? on.max.y - ground(x, z) : 0;
      const bb = put(g, x, z, yaw, rand() < 0.5 ? 0xa4875c : 0x8f7550, lift); solid(id, bb, asm); audit.bearing(id, bb.min.y, on ? on.max.y : ground(x, z)); return bb;
    }
    function barrel(id, asm, x, z, s) { if (!(free(x, z, 0.3 * s) && take(x, z, 0.3 * s))) return null; const g = new T.CylinderGeometry(0.27 * s, 0.24 * s, 0.82 * s, 10); const bb = put(g, x, z, 0, 0x6f5a42); solid(id, bb, asm); audit.bearing(id, bb.min.y, ground(x, z)); return bb; }
    function wagon(id, asm, x, z, s, yaw) {
      const c = Math.cos(yaw), sn = Math.sin(yaw), at = (dx, dz) => [x + dx * c + dz * sn, z - dx * sn + dz * c];
      for (const f of [-0.75, 0, 0.75]) take(...at(f * s, 0), 0.95);
      for (const dx of [-0.95 * s, 0.95 * s]) for (const dz of [-0.62, 0.62]) {
        const [wx, wz] = at(dx, dz), g = new T.TorusGeometry(0.44 * s, 0.04, 6, 18); g.rotateY(yaw); g.translate(wx, ground(wx, wz) + 0.44 * s + 0.04, wz); B.add(g, 0x3a3934); audit.bearing(`${id}:wheel`, ground(wx, wz), ground(wx, wz));
      }
      const yb = ground(x, z), bed = new T.BoxGeometry(2.8 * s, 0.14, 1.3); bed.rotateY(yaw); bed.translate(x, yb + 0.82 * s, z); B.add(bed, tint(0x756045, ghost));
      bed.computeBoundingBox(); solid(id, bed.boundingBox, asm);
      for (const dz of [-0.62, 0.62]) { const g = new T.BoxGeometry(2.8 * s, 0.32, 0.06); g.translate(0, 0, dz); g.rotateY(yaw); g.translate(x, yb + 1.05 * s, z); B.add(g, tint(0x8f6a43, ghost)); }
      const tongue = new T.BoxGeometry(1.6, 0.07, 0.07); tongue.translate(-2.2 * s, 0, 0); tongue.rotateZ(-0.35); tongue.rotateY(yaw); tongue.translate(x, yb + 0.55, z); B.add(tongue, tint(0x6c573e, ghost));
    }
    // Groups are not tied to lot frontages (one per lot put them at the lot pitch, evenly spaced): walk along
    // the built stretch with uneven gaps (short ones and long empty runs), pick kinds so no two neighbors match,
    // and cap each kind per town (one freight wagon, two each of hitch and yard, one corral).
    const spans = fronts.slice().sort((p, q) => p[0] - q[0]);
    if (!spans.length) return;
    const xs0 = W(O, spans[0][0]) - 1, xs1 = W(O, spans[spans.length - 1][1]) + 1;
    const left = { freight: t.kind === 'seat' ? 2 : 1, hitch: 2, yard: 2, corral: 1 };
    let prev = null, x = xs0 + r(0.5, 6);
    while (x < xs1) {
      const id = `${t.id}:near:${k++}`;
      const pool = Object.keys(left).filter(q => left[q] > 0 && q !== prev && (q !== 'corral' || corral === false));
      if (!pool.length) break;
      const kind = pool[Math.floor(rand() * pool.length)];
      const width = kind === 'corral' ? r(4.6, 6) : kind === 'freight' ? 4.4 : kind === 'hitch' ? r(2.8, 3.6) : r(1.8, 3.2);
      if (x + width > xs1 || (x + width > cross[0] && x < cross[1])) { x = Math.max(x + 2, cross[1]) + r(0.5, 3); continue; }
      if (depot && x + width > depot[0] && x < depot[1]) { x = depot[1] + r(0.5, 3); continue; }
      left[kind]--; prev = kind; lastEnd = x + width;
      // The next group: usually a short gap, sometimes a long empty run.
      const at = x; x = lastEnd + (rand() < 0.35 ? r(9, 20) : r(2.2, 6.5));
      props.push({ town: t.id, kind, x: at, w: width });
      const zc = r(z0 + 1.0, z1 - 1.2);
      if (kind === 'corral') {
        corral = true; const d = r(2.6, Math.min(3.6, z1 - z0 - 0.5)), zz = z0 + 0.25;
        fence(id, [[at, zz], [at + width, zz], [at + width, zz + d], [at, zz + d]], { gateSide: 0, gateAt: r(0.3, 0.7), ghost, color: 0x7d6648, holds: ghost ? 'hay' : 'horse' });
        // What the corral is for: a horse standing in it (movers.js) and a hay pile in a corner.
        const hx = at + width - 0.9, hz = zz + d - 0.8, hy = ground(hx, hz), hay = new T.BoxGeometry(1.1, 0.5, 0.9); hay.rotateY(r(-0.3, 0.3)); hay.translate(hx, hy + 0.22, hz); B.add(hay, tint(0xb59d58, ghost));
        if (!ghost) stations.push({ kind: 'corral', id: `${id}:horse`, at: [at + width * 0.42, ground(at + width * 0.42, zz + d / 2), zz + d / 2], yaw: Math.PI / 2 + r(-0.35, 0.35) + (rand() < 0.5 ? Math.PI : 0) });
      } else if (kind === 'freight') {
        const s = r(0.88, 1.08), yaw = (rand() < 0.5 ? 0 : Math.PI) + r(-0.5, 0.5); wagon(id, id, at + 2.1, zc, s, yaw);
        const n = 1 + Math.floor(rand() * 3);
        for (let q = 0; q < n; q++) { const cx = at + 2.1 + r(1.9, 2.5) * (rand() < 0.5 ? -1 : 1), cz = zc + r(-0.7, 0.7); rand() < 0.6 ? crate(`${id}:c${q}`, id + ':load', cx, cz, r(0.5, 0.78), r(0, 1.5)) : barrel(`${id}:b${q}`, id + ':load', cx, cz, r(0.85, 1.1)); }
      } else if (kind === 'hitch') {
        const L = r(2.2, 3.0), zz = z0 + r(0.7, 1.2), yaw = r(-0.08, 0.08), p1 = [at + 0.2, zz], p2 = [at + 0.2 + L * Math.cos(yaw), zz - L * Math.sin(yaw)];
        for (const [px, pz] of [p1, p2]) { const py = ground(px, pz); box(px, py + 0.52, pz, 0.12, 1.04, 0.12, tint(0x746044, ghost), 'solid', `${id}:post${px.toFixed(2)}`, id); audit.bearing(`${id}:post`, py, ground(px, pz)); }
        const rl = new T.BoxGeometry(L + 0.2, 0.11, 0.11); rl.rotateY(yaw); rl.translate((p1[0] + p2[0]) / 2, Math.max(ground(...p1), ground(...p2)) + 1.04, (p1[1] + p2[1]) / 2); B.add(rl, tint(0x806848, ghost));
        if (rand() < 0.6) { const tx = at + r(0.4, L - 1.6), tz = zz + r(1.0, 1.6), py = minGround(tx, tz - 0.3, tx + 1.8, tz + 0.3), top = maxGround(tx, tz - 0.3, tx + 1.8, tz + 0.3); box(tx + 0.9, (py + top + 0.55) / 2, tz, 1.8, top + 0.55 - py, 0.6, tint(0x6f5c42, ghost), 'solid', `${id}:trough`, id + ':trough'); box(tx + 0.9, top + 0.5, tz, 1.6, 0.04, 0.45, 0x3d5458); audit.bearing(`${id}:trough`, py, minGround(tx, tz - 0.3, tx + 1.8, tz + 0.3)); }
        if (rand() < 0.4) barrel(`${id}:b`, id + ':b', at + L + 0.1, zz + r(0.8, 1.4), r(0.85, 1.05));
      } else {
        const n = 2 + Math.floor(rand() * 4); let below = null;
        for (let q = 0; q < n; q++) {
          if (below && rand() < 0.45) { const s = r(0.42, 0.6); crate(`${id}:c${q}`, `${id}:s${q}`, (below.min.x + below.max.x) / 2 + r(-0.06, 0.06), (below.min.z + below.max.z) / 2 + r(-0.06, 0.06), s, r(0, 1.5), below); below = null; continue; }
          const cx = at + r(0.4, width - 0.4), cz = zc + r(-0.9, 0.9);
          if (rand() < 0.65) below = crate(`${id}:c${q}`, `${id}:p${q}`, cx, cz, r(0.55, 0.85), r(0, 1.5)); else barrel(`${id}:b${q}`, `${id}:p${q}`, cx, cz, r(0.85, 1.1));
        }
      }
    }
  }
  // ---- the station: the asset agent's depot and its platform beside the station track (engine railPlan). A railroad
  // town no line reaches yet has no station.
  function platform(t, O, ghost) {
    const st = stationBy.get(t.id), dm = storefrontKit.depot, pm = storefrontKit['depot-platform'];
    if (!st) return;
    // Platform: its track-side edge at the bed's top edge (1.6 m from the track center). Depot: its front on the platform's back.
    const pz = st.z - 1.6 - (pm ? pm.box.max.z : 0.82), dz = pz + (pm ? pm.box.min.z : -0.82) - (dm ? dm.box.max.z : 3.27);
    const x0 = st.depotX + (dm ? dm.box.min.x : -5.7), x1 = st.depotX + (dm ? dm.box.max.x : 5.7), za = dz + (dm ? dm.box.min.z : -2.15), zb = st.z - 1.6;
    const y = maxGround(Math.min(x0, st.platform[0]), za, Math.max(x1, st.platform[1]), zb), base = minGround(Math.min(x0, st.platform[0]), za, Math.max(x1, st.platform[1]), zb);
    if (y - base > 0.01) { box((st.platform[0] + st.platform[1]) / 2, (base + y) / 2, (za + zb) / 2, st.platform[1] - st.platform[0], y - base, zb - za, tint(0x797568, ghost), 'solid', `${t.id}:depot:foundation`, `${t.id}:depot`); audit.bearing(`${t.id}:depot:foundation`, base, minGround(st.platform[0], za, st.platform[1], zb)); }
    else audit.bearing(`${t.id}:depot`, y, maxGround(x0, za, x1, zb));
    if (pm) { placements.push({ id: `${t.id}:depot-platform`, town: t.id, name: pm.name, x: (st.platform[0] + st.platform[1]) / 2, y, z: pz, ghost, kind: 'depot' }); audit.solid(`${t.id}:depot-platform`, `${t.id}:depot`, [st.platform[0], y, pz + pm.box.min.z], [st.platform[1], y + pm.box.max.y, pz + pm.box.max.z]); }
    if (dm) { placements.push({ id: `${t.id}:depot`, town: t.id, name: dm.name, x: st.depotX, y, z: dz, ghost, kind: 'depot', door: [st.depotX, za] }); audit.solid(`${t.id}:depot:body`, `${t.id}:depot`, [x0, y, za], [x1, y + dm.box.max.y, dz + dm.box.max.z - 1.4]); }
    // The depot hand works at the platform's east end, facing the track.
    if (!ghost) { const hx = st.platform[1] - 1.2, hz = pz; stations.push({ kind: 'depot', id: `${t.id}:depot`, at: [hx, y + (pm ? pm.box.max.y : 0), hz], yaw: 0 }); }
    return { x0, x1, za, zb, y };
  }

  // ---- boardwalks: plank walks along both sides of street 1, over the built frontage only (from the first Main Street
  // lot's outer edge to the last one's), the north one in front of the porches, the south one across from it, short
  // of the near-side props; one plank crossing over the street joins them. Each walk ends in a step down to the
  // street at both ends, so no plank strip just stops in the grass. Ambient walkers keep to them and cross only at the
  // crossing (scene/movers.js). Planks follow the town's level pad in 3 m sections.
  function boardwalks(t, O, ghost, fronts) {
    const BOARD = 0.12;
    if (!fronts.length) return;
    const xa = W(O, Math.min(...fronts.map(f => f[0]))), xb = W(O, Math.max(...fronts.map(f => f[1]))), col = tint(0x8d7656, ghost), edge = tint(0x75624a, ghost);
    const north = [Zw(O, PLAT.rows[1].lots[1]) + 0.9, Zw(O, PLAT.rows[1].lots[1]) + 2.1];
    const south = [Zw(O, PLAT.rows[1].road[1]) - 2.0, Zw(O, PLAT.rows[1].road[1]) - 0.45];
    for (const [side, [za, zb]] of [['north', north], ['south', south]]) {
      const n = Math.max(1, Math.ceil((xb - xa) / 3));
      for (let k = 0; k < n; k++) {
        const x0 = xa + k * (xb - xa) / n, x1 = xa + (k + 1) * (xb - xa) / n, gy = maxGround(x0, za, x1, zb), gb = minGround(x0, za, x1, zb), id = `${t.id}:walk:${side}:${k}`;
        box((x0 + x1) / 2, (gb + gy + BOARD) / 2, (za + zb) / 2, x1 - x0 - 0.02, gy + BOARD - gb, zb - za, col, 'solid', id, id);
        audit.bearing(id, gb, minGround(x0, za, x1, zb));
      }
      // a step at each end: a tread half the walk's height, 0.45 m out
      const ends = [];
      for (const [ex, dir] of [[xa, -1], [xb, 1]]) {
        const sx0 = Math.min(ex, ex + dir * 0.45), sx1 = Math.max(ex, ex + dir * 0.45), gy = maxGround(sx0, za, sx1, zb), gb = minGround(sx0, za, sx1, zb), id = `${t.id}:walk:${side}:step${dir}`;
        box((sx0 + sx1) / 2, (gb + gy + BOARD / 2) / 2, (za + zb) / 2, sx1 - sx0, gy + BOARD / 2 - gb, zb - za - 0.1, edge, 'solid', id, id);
        audit.bearing(id, gb, minGround(sx0, za, sx1, zb)); steps.push({ town: t.id, side, at: [ex + dir * 0.225, (za + zb) / 2], x: [sx0, sx1], z: [za, zb] }); ends.push('step');
      }
      walks.push({ town: t.id, side, x: [xa, xb], z: [za, zb], top: BOARD, ends });
    }
    // the crossing: at the cross street if it is on the walks, else as near it as the walks reach
    const cx = Math.max(xa + 1, Math.min(xb - 1, W(O, (PLAT.cross[0] + PLAT.cross[1]) / 2))), z0 = north[1], z1 = south[0];
    for (let z = z0 + 0.06; z < z1 - 0.2; z += 0.32) { const g = new T.BoxGeometry(1.6, 0.04, 0.26); g.translate(cx, ground(cx, z + 0.13) + 0.02, z + 0.13); B.add(g, edge); }
    walks.push({ town: t.id, side: 'crossing', x: [cx - 0.8, cx + 0.8], z: [z0, z1], top: 0.04, ends: ['walk', 'walk'] });
  }

  // ---- work stations: one or two people at work at each finished building of a live town (a smith at the
  // first, then shopkeepers sweeping and customers through the doors; the seat's telegraph office has its
  // operator), and a hand at each depot platform (added in platform()). Positions only; scene/movers.js
  // places the asset agent's worker and plays its clips there.
  function stationsFor(list) {
    let smith = false;
    for (const { id, info, inst } of list) {
      const rnd = seeded(hash32(`${id}:station`, layout.seed) || 1);
      const first = inst === 'telegraph-office' ? 'telegraph' : !inst && !smith ? (smith = true, 'smith') : rnd() < 0.5 ? 'sweep' : 'doors';
      const kinds = [first]; if (info.w > 5.5 || rnd() < 0.35) kinds.push(first === 'doors' ? 'sweep' : 'doors');
      for (const kind of kinds) stations.push(station(kind, id, info, rnd));
    }
  }
  function station(kind, id, info, rnd) {
    // Near the porch's front edge: the porch roof hides anything more than about a meter deeper from this camera.
    const y = info.deckY, sx = info.cx + info.w * 0.24, sz = info.front - 0.35;
    if (kind === 'doors') return { kind, id: `${id}:doors`, door: [info.doorX, y, info.shellFront + 0.06], at: [info.doorX, y, info.shellFront + 2.1], yaw: Math.PI, pause: 3 + rnd() * 5 };
    if (kind === 'sweep') return { kind, id: `${id}:sweep`, at: [info.w > 4 ? sx : info.cx + 0.6, y, info.front - 0.4], yaw: (rnd() < 0.5 ? 1 : -1) * Math.PI / 2 + (rnd() - 0.5) * 0.6 };
    // smith and telegraph: the asset agent's anvil or desk on the porch, its worker behind it facing the street
    const piece = kind === 'smith' ? 'anvil' : 'telegraph-desk', pid = `${id}:${piece}`, half = kind === 'smith' ? [0.45, 1.0, 0.35] : [0.4, 1.1, 0.25];
    audit.solid(pid, pid, [sx - half[0], y, sz - half[2]], [sx + half[0], y + half[1], sz + half[2]]); audit.bearing(pid, y, y);
    return { kind, id: `${id}:${kind}`, piece, pieceAt: [sx, y, sz], at: [sx, y, sz - 0.6], yaw: 0 };
  }

  // ---- crossings: a bridge for a road or rail, along its own line, from dry bank to dry bank (where the ground is
  // 3 m or more from the water, 3.7 m for rail, whose bed is graded to its level there). The deck is level at the
  // higher bank's height (its formation, level across the water by routeFormation), on timber bents every 3 m
  // or less and a crib at each end. A road gets a ramp of at most 1 in 10 down to the lower bank's ground, so nothing
  // dips toward the water. A trail fords (drawn by the ground and water). Bridge ends keep a clear zone.
  const lines = net.lines, clear = [], padsM = (layout.padRects ?? padRects(layout)).map(q => q.map(v => v * TILE_M)), railPtsM = net.lines.filter(l => l.kind === 'rail').flatMap(l => l.pts);
  const bridges = net.crossings.filter(c => c.kind !== 'ford');
  const segBox = (p, q, ya, yb, w, th, color, id, asm) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 1e-3) return;
    const g = new T.BoxGeometry(Math.hypot(len, yb - ya) + 0.02, th, w); g.rotateZ(Math.atan2(yb - ya, len)); g.rotateY(-Math.atan2(q[1] - p[1], q[0] - p[0]));
    g.translate((p[0] + q[0]) / 2, (ya + yb) / 2 - th / 2, (p[1] + q[1]) / 2); B.add(g, color);
    if (id) audit.solid(id, asm || id, [Math.min(p[0], q[0]) - w / 2, Math.min(ya, yb) - th, Math.min(p[1], q[1]) - w / 2], [Math.max(p[0], q[0]) + w / 2, Math.max(ya, yb), Math.max(p[1], q[1]) + w / 2]);
  };
  // A road bridge (Joshua's round 6 item B1, until the asset kit's bridge lands): a straight, level, rectangular deck
  // from abutment to abutment on the road's straight line over the river (straightenCrossings), cross planks of one
  // length, two stringers, a railing on each side, bents at even spacing no more than 3 m apart, and a timber
  // abutment square across each end down to the bank. Its ends meet the graded approaches at deck level.
  function roadDeck(id, A, Bp, top, w, rA, rB, depth = [0.9, 0.9]) {
    const len = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]), ux = (Bp[0] - A[0]) / len, uz = (Bp[1] - A[1]) / len, nx = -uz, nz = ux, yaw = -Math.atan2(uz, ux);
    const P0 = (a, c = 0) => [A[0] + ux * a + nx * c, A[1] + uz * a + nz * c];
    const slab = (a0, a1, c, y, h, wd, color, sid) => { const [x, z] = P0((a0 + a1) / 2, c); box(x, y - h / 2, z, a1 - a0, h, wd, color, sid ? 'solid' : undefined, sid, sid && id, yaw); };
    // top is the walking surface (the road's level): the planks' top, set into the slab so their joints show it 2 cm down
    const slabTop = top - 0.02, under = slabTop - 0.16;
    slab(0, len, 0, slabTop, 0.16, w, 0x5e3f27);
    // clearance: the deck in 1 m pieces, so a deck at an angle claims its own ground and not its bounding box's
    for (let a = 0, k = 0; a < len - 1e-6; a += 1, k++) { const p = P0(a), q = P0(Math.min(len, a + 1)), ex = Math.abs(nx) * w / 2, ez = Math.abs(nz) * w / 2; audit.solid(`${id}:deck${k}`, id, [Math.min(p[0], q[0]) - ex, top - 0.16, Math.min(p[1], q[1]) - ez], [Math.max(p[0], q[0]) + ex, top, Math.max(p[1], q[1]) + ez]); }
    for (const sd of [-1, 1]) slab(0, len, sd * (w / 2 - 0.35), under, 0.3, 0.22, 0x4f3a26); // stringers
    // planks: one length, square to the deck, at an even pitch over its whole length
    const np = Math.max(1, Math.round(len / 0.34)), pitch = len / np;
    for (let k = 0; k < np; k++) { const [x, z] = P0((k + 0.5) * pitch); const g = new T.BoxGeometry(pitch - 0.03, 0.05, w - 0.1); g.rotateY(yaw); g.translate(x, top - 0.025, z); B.add(g, [0x6d4a2f, 0x7b5636, 0x634329][(k * 7 + Math.floor(k / 3)) % 3]); }
    // bents: even spacing, at most 3 m, between the two abutments
    const nb = Math.max(1, Math.ceil(len / 3)), gap = len / nb;
    for (let b = 1; b < nb; b++) {
      for (const sd of [-1, 1]) { const [px, pz] = P0(b * gap, sd * (w / 2 - 0.35)), bed = ground(px, pz); rod([px, bed, pz], [px, under - 0.3, pz], 0.13, 0x5a4a3a); audit.bearing(`${id}:pile`, bed, ground(px, pz)); }
      const [cx, cz] = P0(b * gap); box(cx, under - 0.3 - 0.09, cz, 0.26, 0.18, w + 0.2, 0x4f4134, null, null, null, yaw);
    }
    // abutments: a timber crib square across each end, from the bank up to the deck
    // (a wall abutment at a pad's or rail bed's edge is 2 m deep: it holds that edge, which the 1.5 m terrain grid
    // spreads over up to 2 m in front of it)
    for (const [i, a] of [[0, depth[0] / 2], [1, len - depth[1] / 2]]) { const [x, z] = P0(a), r = depth[i] / 2 + 0.45, gy = Math.min(minGround(x - r, z - r, x + r, z + r), under - 0.6); box(x, (gy + under) / 2, z, depth[i], under - gy, w + 0.4, 0x5a4a3a, 'solid', `${id}:abutment${i}`, id, yaw); audit.bearing(`${id}:abutment${i}`, gy, gy); }
    // railings: posts at an even pitch near 1.5 m, a top rail and a mid rail, both sides, the deck's full length
    const nposts = Math.max(2, Math.round(len / 1.5) + 1);
    for (const sd of [-1, 1]) {
      const c = sd * (w / 2 - 0.06);
      slab(0, len, c, top + 1.0, 0.1, 0.1, 0x5c4129); slab(0, len, c, top + 0.55, 0.08, 0.08, 0x5c4129);
      for (let k = 0; k < nposts; k++) { const [x, z] = P0(Math.min(len - 0.05, Math.max(0.05, len * k / (nposts - 1))), c); const g = new T.BoxGeometry(0.11, 1.0, 0.11); g.rotateY(yaw); g.translate(x, top + 0.5, z); B.add(g, 0x5c4129); }
    }
    // a lower end the approach grading could not bring up to the deck keeps a short timber ramp (counted in br.ramp)
    for (const r of [rA, rB]) for (let k = 1; k < r.length; k++) segBox(r[k - 1], r[k], r[k - 1][2], r[k][2], w, 0.16, 0x5e3f27, `${id}:ramp${k}`, id);
  }
  for (const br of bridges) {
    const L0 = lines.find(l => l.id === br.line), rail = br.kind === 'rail', id = br.id;
    // A road bridge another road shares (two roads side by side over one river) is wide enough for both: its path is
    // the first road's line moved across to the middle of the two.
    let P = L0.pts, w = rail ? 3.0 : 3.6;
    if (br.shared?.length) {
      const k0 = br.index, a = P[Math.max(0, k0 - 3)], b = P[Math.min(P.length - 1, k0 + 3)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l;
      const offs = [0, ...br.shared.map(o => (o.at[0] - br.at[0]) * nx + (o.at[1] - br.at[1]) * nz)], lo = Math.min(...offs), hi = Math.max(...offs), mid = (lo + hi) / 2;
      w += hi - lo; P = P.map(p => [p[0] + nx * mid, p[1] + nz * mid]);
    }
    // A road deck runs from abutment to abutment on the span the terrain graded its approaches to (roadBridgeSpan).
    const route = !rail && (ground.routes || []).find(r => r.id === br.line);
    if (route) {
      const sp = roadBridgeSpan(br, L0.pts, route.f, (x, z) => ground(x, z, 1), padsM, railPtsM), A = sp.pt(sp.ab[0]), Bp = sp.pt(sp.ab[1]), top = sp.lev;
      const path = [[...A, top], [...Bp, top]];
      const depth = sp.wall.map(v => (v ? 2.0 : 0.9));
      roadDeck(id, A, Bp, top, w, [], [], depth);
      br.abutDepth = depth; br.deck = top; br.deckY = top; br.width = w; br.u = sp.u; br.len = sp.ab[1] - sp.ab[0]; br.ends = [A, Bp]; br.path = path; br.ramp = 0; br.span = sp;
      br.surface = (x, z) => { const t = (x - A[0]) * sp.u[0] + (z - A[1]) * sp.u[1], c = -(x - A[0]) * sp.u[1] + (z - A[1]) * sp.u[0]; return t >= -0.3 && t <= br.len + 0.3 && Math.abs(c) <= w / 2 + 0.3 ? top : null; };
      for (const e of path) clear.push({ x: e[0], z: e[1], r: 5 });
      continue;
    }
    const dryAt = rail ? -3.7 : -3, dry = k => ground(P[k][0], P[k][1], 1) <= dryAt;
    let ia = br.index - 1, ib = br.index; while (ia > 0 && !dry(ia)) ia--; while (ib < P.length - 1 && !dry(ib)) ib++;
    // deck top flush with what meets it: the road's ground, the rail's bed top
    const top = Math.max(ground(...P[ia]), ground(...P[ib]), WATER_LEVEL + 0.9) + (rail ? 0.28 : 0);
    // the path: [x, z, surface height] from one ramp foot over the deck to the other
    const path = [];
    const ramp = (k0, dir) => { // from the deck end outward, 1 in 10 down until it meets the ground
      const out = []; let s = 0;
      for (let k = k0 + dir; k >= 0 && k < P.length; k += dir) { s += Math.hypot(P[k][0] - P[k - dir][0], P[k][1] - P[k - dir][1]); const y = top - s / 10, gy = ground(...P[k]); if (gy >= y - 0.01) break; out.push([P[k][0], P[k][1], y]); }
      return out;
    };
    const rA = rail ? [] : ramp(ia, -1), rB = rail ? [] : ramp(ib, 1);
    path.push(...rA.slice().reverse()); for (let k = ia; k <= ib; k++) path.push([P[k][0], P[k][1], top]); path.push(...rB);
    br.deck = top; br.deckY = top + (rail ? 0.13 : 0); br.len = 0; for (let k = ia + 1; k <= ib; k++) br.len += Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]);
    br.ends = [P[ia], P[ib]]; br.path = path; br.ramp = Math.max(rA.length, rB.length);
    if (!rail) { roadDeck(id, P[ia], P[ib], top, w, rA, rB); }
    else {
    // Deck and ramps, segment by segment along the line, so a bridge on a curve follows it.
    for (let k = 1; k < path.length; k++) segBox(path[k - 1], path[k], path[k - 1][2], path[k][2], w, 0.16, rail ? 0x4e463c : 0x5e3f27, `${id}:deck${k}`, id);
    const tanAt = k => { const a = path[Math.max(0, k - 1)], b = path[Math.min(path.length - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    // A road deck is laid in cross planks of weathered timber (two tones, small gaps), as the baseline's bridge.
    if (!rail) { let acc = 0, n = 0;
      for (let k = 1; k < path.length; k++) { const p = path[k - 1], q = path[k], seg = Math.hypot(q[0] - p[0], q[1] - p[1]), ang = Math.atan2(q[1] - p[1], q[0] - p[0]), sl = Math.atan2(q[2] - p[2], seg);
        for (let t = 0.17 - acc; t < seg; t += 0.34, n++) { const f = t / seg, g = new T.BoxGeometry(0.31, 0.05, w - 0.1); g.rotateZ(sl); g.rotateY(-ang); g.translate(mix(p[0], q[0], f), mix(p[2], q[2], f) + 0.005, mix(p[1], q[1], f)); B.add(g, [0x6d4a2f, 0x7b5636, 0x634329][(n * 7 + Math.floor(n / 3)) % 3]); acc = seg - t; }
        if (seg < 0.34 - acc) acc += seg; } }
    // Bents: two posts and a cap every 3 m or less over the deck; a crib at each deck end down to the bank.
    const deckLen = br.len, nb = Math.max(2, Math.ceil(deckLen / 3) + 1);
    for (let b = 0; b < nb; b++) {
      let want = deckLen * b / (nb - 1), k = ia; while (k < ib && want > Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1])) { want -= Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1]); k++; }
      const q = P[Math.min(k + 1, ib)], f = k < ib ? want / (Math.hypot(q[0] - P[k][0], q[1] - P[k][1]) || 1) : 0, x = mix(P[k][0], q[0], f), z = mix(P[k][1], q[1], f), [tx, tz] = tanAt(path.indexOf(path.find(p => p[0] === P[k][0] && p[1] === P[k][1])));
      const end = b === 0 || b === nb - 1, under = top - 0.16;
      if (end) { const gy = minGround(x - 0.8, z - 0.8, x + 0.8, z + 0.8); if (under - gy > 0.05) box(x, (gy + under) / 2, z, 0.9, under - gy, w, 0x5a4a3a, 'solid', `${id}:crib${b}`, id, -Math.atan2(tz, tx)); continue; }
      for (const sd of [-1, 1]) { const px = x - tz * sd * (w / 2 - 0.2), pz = z + tx * sd * (w / 2 - 0.2), bed = ground(px, pz); rod([px, bed, pz], [px, under, pz], 0.12, 0x5a4a3a); audit.bearing(`${id}:pile`, bed, ground(px, pz)); }
      box(x, under - 0.09, z, 0.24, 0.18, w + 0.2, 0x4f4134, null, null, null, -Math.atan2(tz, tx));
    }
    // Railings on a road bridge: posts every 1.5 m and a top rail, both sides, over the deck.
    if (!rail) for (const sd of [-1, 1]) {
      const side = []; for (let k = 0; k < path.length; k++) { const [tx, tz] = tanAt(k); side.push([path[k][0] - tz * sd * (w / 2 - 0.05), path[k][1] + tx * sd * (w / 2 - 0.05), path[k][2]]); }
      for (let k = 1; k < side.length; k++) segBox(side[k - 1], side[k], side[k - 1][2] + 0.95, side[k][2] + 0.95, 0.1, 0.1, 0x5c4129);
      let acc = 0; for (let k = 1; k < side.length; k++) { acc += Math.hypot(side[k][0] - side[k - 1][0], side[k][1] - side[k - 1][1]); if (acc >= 1.5 || k === side.length - 1) { acc = 0; const g = new T.BoxGeometry(0.1, 0.9, 0.1); g.translate(side[k][0], side[k][2] + 0.45, side[k][1]); B.add(g, 0x5c4129); } }
    }
    }
    // Movers' height over the bridge: the surface of the nearest path point within the deck's half width.
    br.surface = (x, z) => { let best = null, bd = w / 2 + 0.3; for (let k = 1; k < path.length; k++) { const p = path[k - 1], q = path[k], dx = q[0] - p[0], dz = q[1] - p[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / L2)), d = Math.hypot(x - p[0] - t * dx, z - p[1] - t * dz); if (d < bd) { bd = d; best = mix(p[2], q[2], t); } } return best; };
    for (const e of [path[0], path.at(-1)]) clear.push({ x: e[0], z: e[1], r: 5 });
  }
  // Height of a rail's running surface at a point: on a bridge deck or its ramp, else on the rail's formation (the
  // level the terrain is graded to under it), from the nearest rail segment; so ground graded up to a level crossing
  // beside the rails does not lift them. Without the terrain's profiles, on the ground.
  const railSegs = new Map(), SEG = 4;
  for (const L of lines.filter(l => l.kind === 'rail')) {
    const f = (ground.routes || []).find(r => r.id === L.id)?.f; if (!f) continue;
    for (let k = 1; k < L.pts.length; k++) { const a = L.pts[k - 1], b = L.pts[k], key = `${Math.floor((a[0] + b[0]) / 2 / SEG)},${Math.floor((a[1] + b[1]) / 2 / SEG)}`; if (!railSegs.has(key)) railSegs.set(key, []); railSegs.get(key).push([a, b, f[k - 1], f[k], L.id]); }
  }
  const formationAt = (x, z, only = null) => {
    let best = null, bd = 3; const i = Math.floor(x / SEG), j = Math.floor(z / SEG);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const [a, b, fa, fb, id] of railSegs.get(`${i + di},${j + dj}`) || []) {
      if (only && id !== only) continue;
      const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / L2, 0, 1), d = Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
      if (d < bd) { bd = d; best = mix(fa, fb, t); }
    }
    return best;
  };
  function railBase(x, z) {
    for (const br of bridges) if (br.kind === 'rail') { const y = br.surface(x, z); if (y !== null) return { y, deck: true }; }
    return { y: (formationAt(x, z) ?? ground(x, z)) + 0.28, deck: false };
  }
  // ---- rail: a continuous gravel bed (a ribbon following the line, its bends included), dark timber ties
  // every 0.6 m and two steel rails laid as one unbroken strip each. On a bridge the deck carries the ties.
  const bedPos = [], bedCol = [], tieGeo = [], railPos = [];
  const gravel = [new T.Color(0x7a7770), new T.Color(0x74716a), new T.Color(0x807c74)].map(c => c.convertSRGBToLinear());
  lines.filter(l => l.kind === 'rail').forEach((L, li) => {
    const P = L.pts, n = P.length; if (n < 2) return;
    const tan = i => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const lift = 0.004 * li; // lines that overlap (a siding and its route) do not share one plane
    const base = P.map(([x, z]) => railBase(x, z));
    // Bed: top 3.2 m, foot 4.6 m, 0.28 m high over the rail's formation (where the ties sit), so gray gravel shows
    // past the tie ends at the default zoom; none on a bridge.
    for (let i = 1; i < n; i++) {
      if (base[i - 1].deck && base[i].deck) continue; // the bed runs onto the deck end, so no gap shows between them
      const q = [i - 1, i].map(k => { const [tx, tz] = tan(k), [x, z] = P[k], g = base[k].deck ? ground(x, z) : base[k].y - 0.28; return [[x + tz * 2.3, g - 0.05, z - tx * 2.3], [x + tz * 1.6, g + 0.28 + lift, z - tx * 1.6], [x - tz * 1.6, g + 0.28 + lift, z + tx * 1.6], [x - tz * 2.3, g - 0.05, z + tx * 2.3]]; });
      const c = gravel[(i * 7 + li) % 3];
      for (let s = 0; s < 3; s++) for (const [k, j] of [[0, s], [1, s + 1], [1, s], [0, s], [0, s + 1], [1, s + 1]]) { bedPos.push(...q[k][j]); bedCol.push(c.r, c.g, c.b); }
    }
    // Ties every 0.6 m of arc length.
    let acc = 0;
    for (let i = 1; i < n; i++) {
      const seg = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
      for (let s = 0.6 - acc; s <= seg; s += 0.6) {
        const t = s / seg, x = mix(P[i - 1][0], P[i][0], t), z = mix(P[i - 1][1], P[i][1], t), [tx, tz] = tan(i), b = railBase(x, z);
        const g = new T.BoxGeometry(0.22, 0.13, 2.3); g.rotateY(-Math.atan2(tz, tx)); g.translate(x, b.y + lift + 0.065, z); tieGeo.push(g);
        acc = seg - s;
      }
      if (seg < 0.6 - acc) acc += seg;
    }
    // Rails: each an unbroken strip of quads 0.1 wide (a little over a real head, so the pair still reads as two
    // bright lines at the default zoom), 0.12 high, on the ties.
    for (const off of RAIL_OFFSETS) {
      const pts = P.map(([x, z], i) => { const [tx, tz] = tan(i), [X, Z] = railHeadXZ(x, z, tx, tz, off); return [X, railBase(X, Z).y + lift + 0.13, Z, tx, tz]; });
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]];
        const quad = (h0, h1, w0, w1) => { const A0 = [a[0] - a[4] * w0, a[1] + h0, a[2] + a[3] * w0], A1 = [a[0] - a[4] * w1, a[1] + h1, a[2] + a[3] * w1], B0 = [b[0] - b[4] * w0, b[1] + h0, b[2] + b[3] * w0], B1 = [b[0] - b[4] * w1, b[1] + h1, b[2] + b[3] * w1]; railPos.push(...A0, ...B0, ...B1, ...A0, ...B1, ...A1); };
        quad(0.12, 0.12, -0.05, 0.05); quad(0, 0.12, 0.05, 0.05); quad(0.12, 0, -0.05, -0.05);
      }
    }
  });
  // ---- level crossings (Joshua's round 6 item B4): where a road, trail or track crosses the rail, a plank panel flush
  // with the rail heads, boards laid along the rail over the route's width and 0.5 m more each side, with a flangeway
  // beside the inside of each rail; between the rails the boards sit on the ties, outside them down to the bed. The
  // terrain grades the route up to the same height (levelCrossingGrade).
  const levels = [];
  for (const C of levelCrossings(lines)) {
    const b = railBase(C.at[0], C.at[1]); if (b.deck) continue;
    // the crossed line's own rail heads (its formation, and the small lift that keeps overlapping lines apart)
    const li = lines.filter(l => l.kind === 'rail').findIndex(l => l.id === C.rail), f = formationAt(C.at[0], C.at[1], C.rail) ?? b.y - 0.28;
    const [rx, rz] = C.railDir, nx = -rz, nz = rx, len = C.len, top = f + RAIL_TOP + 0.004 * Math.max(0, li), yaw = -Math.atan2(rz, rx);
    // a road deck ending just past the planks: the planks run out under its end (its far corner, as the deck end is
    // square to the road and the planks' edge parallel to the rail), so no wedge of ground shows between them; the
    // boards past the usual edge sit 1 cm low, under the deck's own planks
    const outer = { [-1]: C.wide, [1]: C.wide };
    for (const br of bridges) if (br.kind !== 'rail' && br.ends && br.u) for (const E of br.ends) {
      const cs = [-1, 1].map(sd => [E[0] - br.u[1] * sd * br.width / 2, E[1] + br.u[0] * sd * br.width / 2]);
      const o = cs.map(P => (P[0] - C.at[0]) * nx + (P[1] - C.at[1]) * nz), al = (E[0] - C.at[0]) * rx + (E[1] - C.at[1]) * rz;
      if (Math.sign(o[0]) !== Math.sign(o[1]) || Math.abs(al) > len / 2 + br.width) continue;
      const near = Math.min(...o.map(Math.abs)), far = Math.max(...o.map(Math.abs));
      if (near < C.wide + 1.5 && far > C.wide) outer[Math.sign(o[0])] = Math.max(outer[Math.sign(o[0])], far + 0.1);
    }
    let n = 0;
    for (const [o0, o1] of [[-outer[-1], -0.8], [-0.6, 0.6], [0.8, outer[1]]]) {
      const nb = Math.max(1, Math.round((o1 - o0) / 0.3)), bw = (o1 - o0) / nb;
      // a dark underlay just below the boards, so the joints between them read as dark lines, not as gaps to the bed
      const u = new T.BoxGeometry(len - 0.1, 0.06, o1 - o0 - 0.02); u.rotateY(yaw); u.translate(C.at[0] + nx * (o0 + o1) / 2, top - 0.05, C.at[1] + nz * (o0 + o1) / 2); B.add(u, 0x2e2118);
      for (let k = 0; k < nb; k++, n++) {
        const o = o0 + (k + 0.5) * bw, th = Math.abs(o) < 1.1 ? 0.12 : 0.26, g = new T.BoxGeometry(len - 0.04 * (n % 3), th - 0.006 * (n % 2), bw - 0.006);
        const low = Math.abs(o) > C.wide ? 0.012 : 0; g.rotateY(yaw); g.translate(C.at[0] + nx * o, top - low - th / 2, C.at[1] + nz * o); B.add(g, [0x6d4a2f, 0x7b5636, 0x634329][(n * 5 + 1) % 3]);
      }
    }
    levels.push({ id: C.id, line: C.line, rail: C.rail, at: C.at, top, len, railDir: C.railDir, roadDir: C.roadDir, half: C.half });
  }
  // Buffer stops at true ends only (a station track end that no line goes on from), set just past the last tie;
  // a switch stand (lever post and target) beside each switch, on the side away from the line that leaves.
  const bufferStops = [], switches = [];
  for (const st of net.stations) {
    for (const b of st.buffers) {
      const x = b.x, z = b.z, id = `buffer-stop:${st.town}:${b.id ?? (b.side > 0 ? 'east' : 'west')}`;
      const g = railBase(x, z).y - 0.08;
      if (b.dir) { // a stop on a track of any direction (the terminal's): the beam lies across the track
        const { posts, beam } = bufferStopParts(b);
        posts.forEach(([px, pz], i) => box(px, g + 0.45, pz, 0.22, 0.9, 0.22, 0x4a3c2e, 'solid', `${id}:post${i ? '+' : '-'}0.72`, id));
        box(beam.at[0], g + 0.78, beam.at[1], 0.26, 0.26, 2.1, 0x7a2f24, 'solid', `${id}:beam`, id, beam.rotY);
      } else {
        for (const sd of [-0.72, 0.72]) box(x, g + 0.45, z + sd, 0.22, 0.9, 0.22, 0x4a3c2e, 'solid', `${id}:post${sd}`, id);
        box(x, g + 0.78, z, 0.26, 0.26, 2.1, 0x7a2f24, 'solid', `${id}:beam`, id);
      }
      audit.bearing(id, g, railBase(x, z).y - 0.08);
      bufferStops.push({ id, at: [x, z], station: st.town, side: b.side, dir: b.dir });
    }
    for (const w of st.switches) {
      const id = `switch:${st.town}:${w.line}`, [ox, oz] = w.off ?? [0, -2.0], x = w.x + ox, z = w.z + oz, y = ground(x, z); // a stand beside the points, off the track
      box(x, y + 0.5, z, 0.14, 1.0, 0.14, 0x3d3a35, 'solid', id, id);
      box(x, y + 1.05, z, 0.42, 0.3, 0.06, 0xd2c3a0);
      audit.bearing(id, y, ground(x, z));
      switches.push({ id, at: [w.x, w.z], station: st.town, line: w.line, dir: w.dir });
    }
  }
  if (bedPos.length) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(bedPos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(bedCol, 3)); g.computeVertexNormals(); const m = new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, envMapIntensity: 0.15 })); m.receiveShadow = true; m.name = 'Rail gravel bed'; group.add(m); }
  if (tieGeo.length) { const m = new T.Mesh(mergeBufferGeometries(tieGeo), new T.MeshStandardMaterial({ color: new T.Color(0x33291f).convertSRGBToLinear(), roughness: 0.92 })); m.receiveShadow = m.castShadow = true; m.name = 'Rail ties'; group.add(m); }
  if (railPos.length) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(railPos, 3)); g.computeVertexNormals(); const m = new T.Mesh(g, new T.MeshStandardMaterial({ color: new T.Color(0xb9bdc1).convertSRGBToLinear(), roughness: 0.32, metalness: 0.3, envMapIntensity: 0.6, side: T.DoubleSide })); m.castShadow = true; m.name = 'Rails'; group.add(m); }
  // Diggings for orphaned branches, on the far edge of the open country (decision 8).
  const branches = (snap.branches || []).filter(b => b.region === layout.region).map(b => b.name).sort();
  branches.forEach((name, k) => {
    const x = (layout.bounds.u[0] + M(27) + M(12) * k) * TILE_M, z = (layout.bounds.v[0] + M(27) + M(3) * (hash32(name) % 3)) * TILE_M, y = ground(x, z), id = `digging:${name}`;
    const g = new T.SphereGeometry(1, 12, 8); g.scale(1.4, 0.55, 1.1); g.translate(x, y - 0.05, z); B.add(g, 0x8d7a5f);
    audit.solid(id, id, [x - 1.4, y - 0.6, z - 1.1], [x + 1.4, y + 0.5, z + 1.1]); audit.bearing(id, y, ground(x, z));
    stake(x + 1.9, z + 0.4, `${id}:stake`); stake(x - 1.9, z - 0.3, `${id}:stake2`);
    picks.push({ id, efforts: [], town: null, digging: name, box: [x - 2, y - 0.5, z - 1.5, x + 2, y + 1.2, z + 1.5], info: { top: { x, y: y + 1, z } } });
  });
  // ---- graybox stand-ins (layout D3): the buildings the asset agent has not delivered, as plain boxes in the ghost tint,
  // each on a foundation where the ground is uneven. They are named in the diagnostic overlay until the models arrive.
  const grayboxes = [];
  // a disc stands on the ground under its circle, not its corners (the square's corners reach into a neighbor's formation)
  const discGround = (cx, cz, r) => { let lo = Infinity, hi = -Infinity; for (let ring = 0; ring <= 4; ring++) for (let a = 0; a < 16; a++) { const v = ground(cx + Math.cos(a * Math.PI / 8) * r * ring / 4, cz + Math.sin(a * Math.PI / 8) * r * ring / 4); lo = Math.min(lo, v); hi = Math.max(hi, v); } return { lo, hi }; };
  const GRAY = { head: 0xb4b0a8, concourse: 0xaaa59a, platform: 0xbdb8aa, shed: 0xa8aaa6, turntable: 0x8f918e };
  for (const gb of layout.grayboxes || []) {
    const [x0, z0, x1, z1] = gb.rect, disc = gb.shape === 'disc', under = disc ? discGround(gb.x, gb.z, gb.size[0] / 2) : null, ground0 = under ? under.hi : maxGround(x0, z0, x1, z1), base = under ? under.lo : minGround(x0, z0, x1, z1), key = gb.id.replace('graybox:', '').split('-')[0], color = tint(GRAY[key] ?? 0xa8a8a8, true);
    // the turntable's deck is level with the rail heads of the siding it serves (0.53 m over grade); a box stands on the highest ground under it
    const top = disc ? ground0 + RAIL_TOP - gb.h : ground0;
    // the foundation is a box (a cylinder for the turntable pit) from the lowest ground to the underside; the body's bearing is the foundation's actual top
    let support = top;
    if (top - base > 0.01) {
      const fy = (base + top) / 2, fh = top - base;
      if (disc) { const g = new T.CylinderGeometry(gb.size[0] / 2, gb.size[0] / 2, fh, 28); g.translate(gb.x, fy, gb.z); g.computeBoundingBox(); B.add(g, tint(0x797568, true), 'solid'); audit.solid(`${gb.id}:foundation`, gb.id, g.boundingBox.min.toArray(), g.boundingBox.max.toArray()); support = g.boundingBox.max.y; }
      else { box((x0 + x1) / 2, fy, (z0 + z1) / 2, x1 - x0, fh, z1 - z0, tint(0x797568, true), 'solid', `${gb.id}:foundation`, gb.id); support = fy + fh / 2; }
      audit.bearing(`${gb.id}:foundation`, base, under ? under.lo : minGround(x0, z0, x1, z1));
    }
    if (disc) { const g = new T.CylinderGeometry(gb.size[0] / 2, gb.size[0] / 2, gb.h, 28); g.translate(gb.x, top + gb.h / 2, gb.z); g.computeBoundingBox(); B.add(g, color, 'solid'); audit.solid(gb.id, gb.id, g.boundingBox.min.toArray(), g.boundingBox.max.toArray()); audit.bearing(gb.id, g.boundingBox.min.y, support); }
    else { box(gb.x, top + gb.h / 2, gb.z, gb.size[0], gb.h, gb.size[1], color, 'solid', gb.id, gb.id, gb.rot); audit.bearing(gb.id, top + gb.h / 2 - gb.h / 2, support); }
    grayboxes.push({ id: gb.id, standsFor: gb.standsFor, rect: gb.rect, top: +top.toFixed(3), height: gb.h, foundation: +Math.max(0, top - base).toFixed(3) });
  }
  B.flush();
  const storefronts = { ...drawStorefronts(group, storefrontKit, placements), placements, misses, standIns };
  const rail = { network: net, lines: lines.filter(l => l.kind === 'rail'), stations: net.stations, depots: placements.filter(p => p.kind === 'depot') };
  rail.railY = (x, z) => railBase(x, z).y;
  return { storefronts, rail, steps, picks, telegraphs, cues, smoke, lamps, fences, clear, bridges, levels, bufferStops, switches, grayboxes, standers, stations, walks, props };
}
