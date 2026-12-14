// Gray-box buildings, props and network pieces for one region, written from the town plan's rules until
// the asset agent's models arrive (decision 1). Every solid is registered with the baseline's clearance
// audit, and every piece that rests on something records a bearing, so the scene check can count
// intersections and floating props at 1 mm.
import * as T from '../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../vendor/three/BufferGeometryUtils.js';
import { TILE_M, PLAT, hash32, unit as hunit, isFinished } from '../engine/region.js';
import { regionLines } from '../engine/terrain-gen.js';
import { WATER_LEVEL } from '../engine/terrain-gen.js';

const STOREY = 2.3, DECK = 0.3;
const STYLE = {
  camp: { wall: 0xb9ae95, roof: 0x8d8172, trim: 0x7c705e, max: 1 },
  'railroad-town': { wall: 0xa9a293, roof: 0x5f6460, trim: 0x847a68, max: 2 },
  city: { wall: 0x9c7363, roof: 0x55595a, trim: 0x6f6a63, max: 4 },
};
const GHOST = 0x8b8a84;

// Batches geometry by material; flush() merges each batch into one mesh in the group.
function batcher(group) {
  const lists = new Map();
  const mats = {
    solid: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, envMapIntensity: 0.24 }),
    cloth: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, envMapIntensity: 0.15, side: T.DoubleSide }),
    metal: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.6, envMapIntensity: 0.5 }),
  };
  function add(g, color, mat = 'solid') {
    if (g.index) g = g.toNonIndexed();
    const c = new T.Color(color).convertSRGBToLinear(), a = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
    g.setAttribute('color', new T.BufferAttribute(a, 3)); g.deleteAttribute('uv');
    if (!lists.has(mat)) lists.set(mat, []); lists.get(mat).push(g);
  }
  function flush() {
    for (const [mat, list] of lists) { if (!list.length) continue; const m = new T.Mesh(mergeBufferGeometries(list), mats[mat]); m.castShadow = m.receiveShadow = true; group.add(m); }
    lists.clear();
  }
  return { add, flush };
}

export function buildRegionPieces(group, layout, snap, ground, audit) {
  const B = batcher(group), picks = [], telegraphs = [], cues = [], smoke = [], lamps = [];
  const W = (O, u) => (O[0] + u) * TILE_M, Zw = (O, v) => (O[1] + v) * TILE_M;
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
    // Porch: deck and a roof on posts, reaching up to 0.9 m past the lot front toward the street.
    const pf = zf + 0.85;
    box(cx, y + DECK - 0.05, (shellFront + pf) / 2, w, 0.1, pf - shellFront, tint(0x947e63, ghost), 'solid', `${id}:deck`, id);
    if (look !== 'construction') {
      box(cx, y + DECK + 2.75, (shellFront + pf) / 2 + 0.05, w + 0.1, 0.1, pf - shellFront + 0.1, roof);
      for (const xx of [x0 + 0.12, x1 - 0.12]) box(xx, y + DECK + 1.35, pf - 0.12, 0.11, 2.7, 0.11, trim);
    }
    if (extra.crossboards) { const fz = shellFront + 0.08; for (const s of [-1, 1]) { const g = new T.BoxGeometry(1.15, 0.1, 0.05); g.rotateZ(s * 0.9); g.translate(cx - w * 0.12, y + DECK + 1.05, fz); B.add(g, 0x6d5a41); } }
    if (extra.weeds) for (let k = 0; k < 9; k++) { const wx = x0 + (k + 0.5) * w / 9, wz = pf + 0.2 + (k % 3) * 0.12, wy = ground(wx, wz); const g = new T.ConeGeometry(0.16, 0.45, 5); g.translate(wx, wy + 0.22, wz); B.add(g, 0x6d7a45); }
    if (extra.gate) { box(cx - w * 0.12, y + DECK + 0.5, pf - 0.05, 1.1, 0.08, 0.06, 0x6f5d44); for (const s of [-1, 1]) box(cx - w * 0.12 + s * 0.55, y + DECK + 0.35, pf - 0.05, 0.07, 0.7, 0.07, 0x6f5d44); box(cx + w * 0.2, y + DECK + 0.25, shellFront + 0.4, 1.2, 0.3, 0.6, 0x7c8579, 'cloth'); }
    if (extra.bunting) { for (let k = 0; k < Math.max(3, Math.round(w / 0.6)); k++) { const g = new T.ConeGeometry(0.12, 0.26, 3); g.rotateX(Math.PI); g.translate(x0 + 0.2 + k * 0.6, y + DECK + 2.55, pf - 0.02); B.add(g, [0xc2b28a, 0x7d8c8a, 0xb7a07a][k % 3], 'cloth'); } rod([cx + w * 0.3, top.y + (stage === 'city' ? 0.8 : 1.4), cz], [cx + w * 0.3, top.y + 3, cz], 0.03, 0x6b6558); box(cx + w * 0.3 + 0.35, top.y + 2.75, cz, 0.7, 0.4, 0.02, 0xbcae8a, 'cloth'); }
    return { top: { y: y + DECK + h + (stage === 'city' ? 0.8 : 1.0), x: cx, z: cz }, front: pf, chimney: [x1 - 0.6, y + DECK + h + 1.85, zb + 0.9], deckY: y + DECK, entrance: [cx - w * 0.12, pf], workSpot: [cx + w * 0.25, y + DECK, pf - 0.45] };
  }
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
    if ((e.questions || 0) > 0) telegraphs.push({ effort: e, point: [info.top.x - 0.25, info.top.y, info.top.z + 0.35], town: townId });
    if (!ghost && runsBy.get(e.id)) { cues.push({ kind: 'work', effortId: e.id, at: [info.top.x + 0.9, (info.deckY ?? info.top.y - 1) + 1.2, info.front - 0.5] }); if (info.chimney) smoke.push({ at: info.chimney, effortId: e.id }); }
    if (!ghost && leads.has(e.id)) cues.push({ kind: 'agent', effortId: e.id, at: [info.top.x - 1.2, (info.deckY ?? info.top.y - 1) + 1.75, info.front - 0.35] });
  }
  function pick(id, efforts, info, rect, town) { picks.push({ id, efforts, town, box: [rect[0], (info.deckY ?? info.top.y - 2) - 0.4, rect[1], rect[2], info.top.y, rect[3]], info }); }

  // ---- towns, cabins and homesteads
  for (const t of layout.towns) {
    const O = t.origin, ghost = t.look === 'ghost', stage = t.stage;
    if (t.kind !== 'town') {
      const e = t.effort, lot = t.units[0], { look, extra } = lookOf(e);
      const cab = look === 'finished' || look === 'construction' ? look : look;
      const info = building({ id: `${t.id}:cabin`, O, u: [lot.u[0], lot.u[0] + 2], v: lot.v, look: cab, stage: 'camp', storeys: 1, ghost, effort: e, extra: { ...extra, wall: 0x8f7a5c } });
      if (t.kind === 'homestead') {
        const bx0 = W(O, 6), bx1 = W(O, 8.6), bz0 = Zw(O, 9.6), bz1 = Zw(O, 11.4), by = maxGround(bx0, bz0, bx1, bz1), bb = minGround(bx0, bz0, bx1, bz1);
        box((bx0 + bx1) / 2, (bb + by + 0.2) / 2, (bz0 + bz1) / 2, bx1 - bx0, by + 0.2 - bb, bz1 - bz0, 0x797568, 'solid', `${t.id}:barn-base`, `${t.id}:barn`); audit.bearing(`${t.id}:barn`, bb, minGround(bx0, bz0, bx1, bz1));
        box((bx0 + bx1) / 2, by + 0.2 + 1.6, (bz0 + bz1) / 2, bx1 - bx0, 3.2, bz1 - bz0, tint(0x8a5a4a, ghost), 'solid', `${t.id}:barn`, `${t.id}:barn`);
        gable((bx0 + bx1) / 2, by + 3.4, (bz0 + bz1) / 2, bx1 - bx0, bz1 - bz0, 1.6, tint(0x5f6460, ghost));
        // fenced field behind, in the second street's ground
        const fx0 = W(O, 3), fx1 = W(O, 9), fz0 = Zw(O, 4), fz1 = Zw(O, 8);
        for (let x = fx0; x <= fx1 + 1e-6; x += 2.25) for (const z of [fz0, fz1]) { const py = ground(x, z); box(x, py + 0.5, z, 0.1, 1.0, 0.1, tint(0x8b7556, ghost), 'solid', `${t.id}:post:${x.toFixed(1)}:${z}`, `${t.id}:field`); audit.bearing(`${t.id}:post`, py, ground(x, z)); }
        for (const z of [fz0, fz1]) for (const yy of [0.55, 0.9]) { const g = new T.BoxGeometry(fx1 - fx0, 0.06, 0.05); g.translate((fx0 + fx1) / 2, ground((fx0 + fx1) / 2, z) + yy, z); B.add(g, tint(0x8b7556, ghost)); }
      }
      addEffortSignals(e, info, t.id, ghost);
      pick(t.id, [e.id], info, [W(O, lot.u[0]), Zw(O, lot.v[0]), W(O, lot.u[0] + 2), info.front], t.id);
      continue;
    }
    for (const un of [...t.units, ...t.overflow]) {
      const efforts = un.efforts.map(id => effortById.get(id)).filter(Boolean);
      if (!efforts.length) continue;
      let info;
      if (un.kind === 'block') info = building({ id: `${t.id}:${un.id}`, O, u: un.u, v: un.v, look: 'finished', stage: 'city', storeys: Math.min(4, 2 + Math.floor(efforts.length / 2)), ghost, extra: { wall: 0x96685a } });
      else if (un.kind === 'tent') info = building({ id: `${t.id}:${un.id}`, O, u: un.u, v: un.v, look: 'tent', stage: 'camp', storeys: 1, ghost });
      else { const e = efforts[0], { look, extra } = lookOf(e); info = building({ id: `${t.id}:${un.id}`, O, u: un.u, v: un.v, look, stage, storeys: storeysOf(e, stage), ghost, effort: e, extra }); }
      for (const e of efforts) addEffortSignals(e, info, t.id, ghost);
      pick(`${t.id}:${un.id}`, efforts.map(e => e.id), info, [W(O, un.u[0]), Zw(O, un.v[0]), W(O, un.u[1]), info.front], t.id);
    }
    nearSide(t, O, ghost);
    if (stage !== 'camp') platform(t, O, ghost);
    if (!ghost) for (const u of [PLAT.u0 + 0.4, PLAT.blocks[1][0] - 1, PLAT.u1 - 0.4]) lamps.push([W(O, u), Zw(O, PLAT.rows[1].road[1]) + 0.3]);
  }

  // ---- the seat: town hall, courthouse, land office, telegraph office, post office (dead letters)
  {
    const t = layout.seat, O = t.origin, stage = t.stage;
    const kinds = { 'town-hall': 2, courthouse: 2, 'land-office': 1, 'telegraph-office': 2, 'post-office': 1 };
    const openDecisions = snap.efforts.filter(e => (e.questions || 0) > 0).length, proposed = snap.efforts.filter(e => e.state === 'proposed').length;
    const deadLetters = (snap.deadLetters || []).filter(d => d.region === layout.region);
    for (const inst of t.institutions) {
      const info = building({ id: `seat:${inst.id}`, O, u: inst.u, v: inst.v, look: 'finished', stage, storeys: Math.min(STYLE[stage].max, kinds[inst.id]), ghost: false });
      if (inst.id === 'town-hall') box(info.top.x, info.top.y + 0.6, info.top.z, 1.1, 1.4, 1.1, 0xa29c8c);
      // Courthouse steps: one waiting figure per open decision (up to 8).
      if (inst.id === 'courthouse') for (let k = 0; k < Math.min(8, openDecisions); k++) figure(W(O, inst.u[0]) + 0.6 + k * 0.62, info.front + 0.6, 0x5c6a6e, `seat:court-figure:${k}`);
      if (inst.id === 'land-office') for (let k = 0; k < Math.min(8, proposed); k++) { const g = new T.CylinderGeometry(0.07, 0.07, 0.7, 8); g.rotateZ(Math.PI / 2); g.translate(info.top.x - 1 + (k % 4) * 0.5, info.deckY + 0.08 + 0.14 * Math.floor(k / 4), info.front - 0.4); B.add(g, 0xe2d6b4, 'cloth'); }
      if (inst.id === 'post-office') { for (let k = 0; k < Math.min(8, deadLetters.length); k++) box(info.top.x - 1.1 + (k % 4) * 0.55, info.deckY + 0.22 + 0.36 * Math.floor(k / 4), info.front - 0.45, 0.42, 0.36, 0.42, 0xc9b996, 'cloth'); }
      pick(`seat:${inst.id}`, [], info, [W(O, inst.u[0]), Zw(O, inst.v[0]), W(O, inst.u[1]), info.front], 'seat');
      picks.at(-1).institution = inst.id; picks.at(-1).detail = inst.id === 'post-office' ? deadLetters.map(d => d.title) : inst.id === 'courthouse' ? [`${openDecisions} open decisions`] : inst.id === 'land-office' ? [`${proposed} proposed efforts`] : [];
    }
    nearSide(t, O, false);
    if (stage !== 'camp') platform(t, O, false);
  }

  function figure(x, z, color, id) {
    const y = ground(x, z);
    box(x, y + 0.45, z, 0.32, 0.9, 0.22, 0x46443d, 'solid', id, id); box(x, y + 1.2, z, 0.42, 0.6, 0.26, color, 'solid'); const g = new T.SphereGeometry(0.13, 10, 8); g.translate(x, y + 1.62, z); B.add(g, 0xac8952);
    audit.bearing(id, y, ground(x, z));
  }

  // Near side of street 1: low pieces only (decision 2), so the street stays in view.
  function nearSide(t, O, ghost) {
    const z0 = Zw(O, PLAT.dress[0]), z1 = Zw(O, PLAT.dress[1]);
    let x = W(O, PLAT.u0) + 0.6; const xEnd = W(O, PLAT.u1) - 0.6; let k = 0;
    while (x < xEnd - 2.5) {
      const pickIt = hash32(`${t.id}:${k}`) % 6, id = `${t.id}:near:${k}`;
      if (x > W(O, PLAT.cross[0]) - 2.8 && x < W(O, PLAT.cross[1]) + 0.2) { x = W(O, PLAT.cross[1]) + 0.4; k++; continue; } // keep the cross street clear
      const zc = z0 + 1.0;
      if (pickIt === 0) { // hitching rail
        for (const dx of [0.15, 2.35]) { const py = ground(x + dx, zc); box(x + dx, py + 0.52, zc, 0.12, 1.04, 0.12, tint(0x746044, ghost), 'solid', `${id}:post${dx}`, id); audit.bearing(`${id}:post`, py, ground(x + dx, zc)); }
        box(x + 1.25, Math.max(ground(x + 0.15, zc), ground(x + 2.35, zc)) + 1.04, zc, 2.5, 0.12, 0.12, tint(0x806848, ghost)); x += 3.2;
      } else if (pickIt === 1) { // trough
        const py = minGround(x, zc - 0.3, x + 1.8, zc + 0.3), top = maxGround(x, zc - 0.3, x + 1.8, zc + 0.3);
        box(x + 0.9, (py + top + 0.55) / 2, zc, 1.8, top + 0.55 - py, 0.6, tint(0x6f5c42, ghost), 'solid', id, id); box(x + 0.9, top + 0.5, zc, 1.6, 0.04, 0.45, 0x3d5458); audit.bearing(id, py, minGround(x, zc - 0.3, x + 1.8, zc + 0.3)); x += 2.6;
      } else if (pickIt === 2) { // a corral: a small pen of rail fence
        const w = 4.2, d = 1.7;
        for (const [px, pz] of [[x, z0 + 0.15], [x + w, z0 + 0.15], [x, z0 + 0.15 + d], [x + w, z0 + 0.15 + d], [x + w / 2, z0 + 0.15], [x + w / 2, z0 + 0.15 + d]]) { const py = ground(px, pz); box(px, py + 0.6, pz, 0.12, 1.2, 0.12, tint(0x7d6648, ghost), 'solid', `${id}:p${px.toFixed(1)}${pz.toFixed(1)}`, id); audit.bearing(id, py, ground(px, pz)); }
        for (const yy of [0.55, 1.0]) for (const pz of [z0 + 0.15, z0 + 0.15 + d]) { const g = new T.BoxGeometry(w, 0.07, 0.05); g.translate(x + w / 2, ground(x + w / 2, pz) + yy, pz); B.add(g, tint(0x8a7150, ghost)); }
        for (const yy of [0.55, 1.0]) for (const px of [x, x + w]) { const g = new T.BoxGeometry(0.05, 0.07, d); g.translate(px, ground(px, z0 + 0.15 + d / 2) + yy, z0 + 0.15 + d / 2); B.add(g, tint(0x8a7150, ghost)); }
        x += w + 0.9;
      } else if (pickIt === 3) { // a parked wagon, empty bed
        const wx = x + 1.6, wy = ground(wx, zc);
        for (const dx of [-1, 1]) for (const dz of [-0.62, 0.62]) { const g = new T.TorusGeometry(0.44, 0.04, 6, 18); g.translate(wx + dx * 0.95, ground(wx + dx * 0.95, zc + dz) + 0.48, zc + dz); B.add(g, 0x3a3934); audit.bearing(`${id}:wheel`, ground(wx + dx * 0.95, zc + dz), ground(wx + dx * 0.95, zc + dz)); }
        box(wx, wy + 0.82, zc, 2.8, 0.14, 1.3, tint(0x756045, ghost), 'solid', id, id); for (const dz of [-0.62, 0.62]) box(wx, wy + 1.05, zc + dz, 2.8, 0.32, 0.06, tint(0x8f6a43, ghost));
        x += 4.0;
      } else if (pickIt === 4) { // crates
        const py = ground(x + 0.5, zc); box(x + 0.5, py + 0.35, zc, 0.7, 0.7, 0.7, tint(0xa4875c, ghost), 'solid', id, id); box(x + 1.3, py + 0.3, zc + 0.1, 0.6, 0.6, 0.6, tint(0x96784f, ghost), 'solid', id + 'b', id + 'b'); audit.bearing(id, py, ground(x + 0.5, zc)); x += 2.2;
      } else x += 1.6 + (hash32(id) % 3); // open ground
      k++;
    }
  }
  function platform(t, O, ghost) {
    const x0 = W(O, 4), x1 = W(O, 9), z0 = Zw(O, PLAT.platform[0]), z1 = Zw(O, PLAT.platform[1]);
    const y = maxGround(x0, z0, x1, z1), b = minGround(x0, z0, x1, z1);
    box((x0 + x1) / 2, (b + y + 0.45) / 2, (z0 + z1) / 2, x1 - x0, y + 0.45 - b, z1 - z0, tint(0x8f7d62, ghost), 'solid', `${t.id}:platform`, `${t.id}:platform`); audit.bearing(`${t.id}:platform`, b, minGround(x0, z0, x1, z1));
    // A low open shelter: canopy on posts, no walls (the near side stays see-through).
    for (const px of [x0 + 0.3, (x0 + x1) / 2, x1 - 0.3]) box(px, y + 0.45 + 1.25, (z0 + z1) / 2, 0.12, 2.5, 0.12, tint(0x6f6656, ghost));
    box((x0 + x1) / 2, y + 0.45 + 2.55, (z0 + z1) / 2, x1 - x0 + 0.6, 0.12, z1 - z0 + 1.2, tint(0x5f6460, ghost));
  }

  // ---- rails (ties and two rails), bridges, road fences, diggings
  const lines = regionLines(layout);
  const tieGeo = [], railGeo = [];
  for (const br of layout.network.bridges) {
    const cx = br.at[0] * TILE_M, cz = br.at[1] * TILE_M, len = br.span * TILE_M + 2;
    const ex = [cx - br.dir[0] * len / 2, cz - br.dir[1] * len / 2], ey = [cx + br.dir[0] * len / 2, cz + br.dir[1] * len / 2];
    br.deck = Math.max(ground(...ex), ground(...ey), WATER_LEVEL + 0.9) + 0.18; br.deckY = br.deck + (br.kind === 'rail' ? 0.16 : 0);
  }
  const bridgeNear = (x, z) => layout.network.bridges.some(br => Math.hypot(x - br.at[0] * TILE_M, z - br.at[1] * TILE_M) < br.span * TILE_M / 2 + 1.5);
  const riverAt = (x, z) => ground(x, z, 1) > -0.6;
  const posts = new Set(); // roads that share a corridor share fence posts
  for (const L of lines) {
    if (L.kind === 'rail') {
      let acc = 0;
      for (let i = 1; i < L.pts.length; i++) {
        const [a, b] = [L.pts[i - 1], L.pts[i]], len = Math.hypot(b[0] - a[0], b[1] - a[1]); acc += len;
        if (acc < 0.9) continue; acc = 0;
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), y = riverAt(b[0], b[1]) ? null : ground(b[0], b[1]);
        if (y === null) continue;
        const g = new T.BoxGeometry(0.22, 0.12, 2.2); g.rotateY(-ang); g.translate(b[0], y + 0.06, b[1]); tieGeo.push(g);
      }
      for (const off of [-0.72, 0.72]) {
        const pts = L.pts.map((p, i) => { const a = L.pts[Math.max(0, i - 1)], b = L.pts[Math.min(L.pts.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [p[0] - dz / l * off, p[1] + dx / l * off]; });
        for (let i = 1; i < pts.length; i++) {
          const [a, b] = [pts[i - 1], pts[i]], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 1e-3) continue;
          const ya = riverAt(...a) ? bridgeDeck(a) : ground(a[0], a[1]) + 0.16, yb = riverAt(...b) ? bridgeDeck(b) : ground(b[0], b[1]) + 0.16;
          if (ya === null || yb === null) continue;
          const g = new T.BoxGeometry(0.08, 0.1, Math.hypot(len, yb - ya)); g.rotateX(-Math.atan2(yb - ya, len)); g.rotateY(-Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2); g.translate((a[0] + b[0]) / 2, (ya + yb) / 2, (a[1] + b[1]) / 2); railGeo.push(g);
        }
      }
    }
    if (L.kind === 'road') {
      let acc = 0;
      for (let i = 1; i < L.pts.length; i++) {
        const [a, b] = [L.pts[i - 1], L.pts[i]]; acc += Math.hypot(b[0] - a[0], b[1] - a[1]); if (acc < 3) continue; acc = 0;
        if (ground(b[0], b[1], 3) < 7 || bridgeNear(b[0], b[1]) || ground(b[0], b[1], 1) > -2.2) continue;
        const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
        for (const s of [-1, 1]) { const px = b[0] - dz / l * 2.6 * s, pz = b[1] + dx / l * 2.6 * s, pk = `${Math.round(px * 2)},${Math.round(pz * 2)}`; if (posts.has(pk)) continue; posts.add(pk); if (ground(px, pz, 2) < 0.6 || ground(px, pz, 1) > -1.5) continue; const py = ground(px, pz); box(px, py + 0.45, pz, 0.11, 0.9, 0.11, 0x7f6a4c, 'solid', `fence:${L.id}:${i}:${s}`, `fence:${L.id}:${i}:${s}`); audit.bearing('fence post', py, ground(px, pz)); }
      }
    }
  }
  function bridgeDeck(p) { const br = layout.network.bridges.find(b => Math.hypot(p[0] - b.at[0] * TILE_M, p[1] - b.at[1] * TILE_M) < b.span * TILE_M / 2 + 2); return br ? br.deckY ?? null : null; }
  for (const br of layout.network.bridges) {
    const cx = br.at[0] * TILE_M, cz = br.at[1] * TILE_M, len = br.span * TILE_M + 2, ang = Math.atan2(br.dir[1], br.dir[0]);
    const deck = br.deck;
    const w = br.kind === 'rail' ? 2.6 : br.kind === 'trail' ? 2.4 : 3.4, id = br.id;
    box(cx, deck - 0.09, cz, len, 0.18, w, br.kind === 'rail' ? 0x5d5548 : 0x8a7457, 'solid', id, id, -ang);
    for (const s of [-1, 1]) { const g = new T.BoxGeometry(len, 0.1, 0.1); g.rotateY(-ang); g.translate(cx - br.dir[1] * s * (w / 2 - 0.05), deck + 0.9, cz + br.dir[0] * s * (w / 2 - 0.05)); B.add(g, 0x76614a); }
    for (const f of [-0.33, 0, 0.33]) for (const s of [-1, 1]) {
      const px = cx + br.dir[0] * f * len - br.dir[1] * s * (w / 2 - 0.15), pz = cz + br.dir[1] * f * len + br.dir[0] * s * (w / 2 - 0.15), bed = ground(px, pz);
      rod([px, bed, pz], [px, deck - 0.18, pz], 0.12, 0x5a4a3a); audit.bearing(`${id}:pile`, bed, ground(px, pz));
      for (const yy of [0.15, 0.9]) { const g = new T.BoxGeometry(0.1, 0.1, 0.1); g.translate(px, deck + yy * 0.95, pz); B.add(g, 0x76614a); }
    }
  }
  if (tieGeo.length) { const m = new T.Mesh(mergeBufferGeometries(tieGeo), new T.MeshStandardMaterial({ color: 0x5b4c3e, roughness: 0.95 })); m.receiveShadow = true; group.add(m); }
  if (railGeo.length) { const m = new T.Mesh(mergeBufferGeometries(railGeo), new T.MeshStandardMaterial({ color: 0x6d6a66, roughness: 0.4, metalness: 0.7 })); m.castShadow = true; group.add(m); }
  // Diggings for orphaned branches, on the far edge of the open country (decision 8).
  const branches = (snap.branches || []).filter(b => b.region === layout.region).map(b => b.name).sort();
  branches.forEach((name, k) => {
    const x = (layout.bounds.u[0] + 9 + 4 * k) * TILE_M, z = (layout.bounds.v[0] + 9 + (hash32(name) % 3)) * TILE_M, y = ground(x, z), id = `digging:${name}`;
    const g = new T.SphereGeometry(1, 12, 8); g.scale(1.4, 0.55, 1.1); g.translate(x, y - 0.05, z); B.add(g, 0x8d7a5f);
    audit.solid(id, id, [x - 1.4, y - 0.6, z - 1.1], [x + 1.4, y + 0.5, z + 1.1]); audit.bearing(id, y, ground(x, z));
    stake(x + 1.9, z + 0.4, `${id}:stake`); stake(x - 1.9, z - 0.3, `${id}:stake2`);
    picks.push({ id, efforts: [], town: null, digging: name, box: [x - 2, y - 0.5, z - 1.5, x + 2, y + 1.2, z + 1.5], info: { top: { x, y: y + 1, z } } });
  });
  B.flush();
  return { picks, telegraphs, cues, smoke, lamps };
}
