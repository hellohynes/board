// The asset agent's Main Street storefronts (pack 2.0.0 in town/assets/models): five families, each in camp,
// railroad-town and city versions, 2 tiles of frontage and 3 deep (the bank 4). Models are never scaled.
// Each model is flattened once into parts (geometry in the model's own frame, merged by look: materials that are the
// same in every setting count as one) and drawn instanced: one mesh per part per town, so a town off screen costs no
// draw calls. Textures are shared by image content across models (the package embeds the same wood, iron, brick and
// limestone images in dozens of files). A static town can instead be baked (drawStorefronts' bake option): every
// placement's parts in world space, merged per look across models, a look's color folded into vertex colors.
import * as T from '../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../vendor/three/BufferGeometryUtils.js';
import { townLoader } from './figures.js';
import { hash32 } from '../engine/region.js';

const BASE = new URL('../assets/models/', import.meta.url).href;
export const FAMILIES = ['assay-office', 'bank', 'land-office', 'post-office', 'telegraph-office'];
const GHOST = 0x8b8a84;

// Model file for a family at a town stage. The railroad-town bank is bank-railroad-town; the plain bank is the city's.
export function modelName(family, stage) {
  if (family === 'bank') return stage === 'camp' ? 'bank-camp' : stage === 'city' ? 'bank' : 'bank-railroad-town';
  return stage === 'camp' ? `${family}-camp` : stage === 'city' ? `${family}-city` : family;
}
export const modelsForStages = stages => ['depot', 'depot-platform', 'town-hall', 'courthouse', ...[...new Set(stages)].flatMap(s => FAMILIES.map(f => modelName(f, s)))];

// A lot's family, from its effort id: no bank on a 3-deep lot, and never the family of the lot to its left.
export function familyFor(effortId, depthTiles, left) {
  let k = hash32(`${effortId}:storefront`) % FAMILIES.length;
  for (let n = 0; n < FAMILIES.length; n++, k = (k + 1) % FAMILIES.length) {
    const f = FAMILIES[k];
    if ((f === 'bank' && depthTiles < 4) || f === left) continue;
    return f;
  }
  return FAMILIES[0];
}

const cache = new Map();
// base: the folder the models come from (default the committed town/assets/models; the frontier sample passes its
// verified package cache).
export function loadStorefronts(names, base = BASE) {
  return Promise.all(names.map(n => { const k = `${base}|${n}`; if (!cache.has(k)) cache.set(k, load(n, base)); return cache.get(k); }))
    .then(list => Object.fromEntries(list.map(m => [m.name, m])));
}
// SHA-1 of each image the GLB embeds (an external image by its uri), by image index, so a texture can be shared by
// content across files. Without crypto.subtle (an insecure origin) textures stay per file.
async function imageIds(buf, name) {
  const dv = new DataView(buf), jl = dv.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl))), bin = 20 + jl + 8;
  return Promise.all((json.images || []).map(async (im, i) => {
    if (im.uri) return `uri:${im.uri}`;
    const bv = json.bufferViews[im.bufferView];
    if (!globalThis.crypto?.subtle) return `${name}:${i}`;
    const h = new Uint8Array(await crypto.subtle.digest('SHA-1', new Uint8Array(buf, bin + (bv.byteOffset || 0), bv.byteLength)));
    return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
  }));
}
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'lightMap', 'displacementMap'];
const TEXTURES = new Map();
function shareTextures(m, parser, ids) {
  for (const k of MAPS) {
    const t = m[k]; if (!t) continue;
    const ref = parser.associations.get(t)?.textures, def = ref !== undefined ? parser.json.textures[ref] : null;
    const src = def ? def.source ?? Object.values(def.extensions || {})[0]?.source : undefined;
    if (src === undefined || !ids[src]) continue;
    const key = [ids[src], t.wrapS, t.wrapT, t.magFilter, t.minFilter, t.flipY, t.encoding, t.anisotropy, ...t.offset.toArray(), ...t.repeat.toArray(), t.rotation, ...t.center.toArray()].join('|');
    if (!TEXTURES.has(key)) TEXTURES.set(key, t);
    m[k] = TEXTURES.get(key);
  }
}
// A material's look: everything that changes a pixel (textures by shared identity), with or without its base color.
// Anything but a plain standard material (and a cue, whose light the scene sets) keeps its own identity.
export function lookKey(m, withColor = true) {
  if (m.type !== 'MeshStandardMaterial' || m.userData.cue) return `uuid:${m.uuid}`;
  const n = v => +v.toFixed(4);
  return JSON.stringify([withColor ? m.color.toArray() : 0, MAPS.map(k => m[k]?.uuid || ''), n(m.roughness), n(m.metalness), n(m.opacity), m.alphaTest, m.aoMapIntensity, m.emissiveIntensity, m.envMapIntensity, m.normalScale.toArray(), m.emissive.toArray(), m.transparent, m.side, m.depthWrite, m.depthTest, m.vertexColors, m.flatShading, m.blending, m.normalMapType, m.alphaToCoverage]);
}
async function load(name, base) {
  const [buf, contract] = await Promise.all([fetch(`${base}${name}.glb`).then(r => { if (!r.ok) throw new Error(`${name}.glb: ${r.status}`); return r.arrayBuffer(); }), fetch(`${base}${name}.model.json`).then(r => r.json())]);
  const [ids, g] = await Promise.all([imageIds(buf, name), townLoader().parseAsync(buf, base)]);
  // Nodes shown only in another state (the work light, the telegraph office's dispatch seal) stay out: the scene
  // draws its own work cue at the model's work attach point.
  const shown = new Set(contract.states[contract.state].nodes);
  const hidden = new Set(Object.values(contract.states).flatMap(s => s.nodes).filter(n => !shown.has(n)));
  g.scene.updateMatrixWorld(true);
  const byMat = new Map(), looks = new Map(), box = new T.Box3(), attach = {};
  const visit = o => {
    if (hidden.has(o.name)) return;
    // three's loader drops the colon from node names: attach:telegram arrives as attachtelegram
    if (/^attach:?/.test(o.name)) attach[o.name.replace(/^attach:?/, '')] = o.getWorldPosition(new T.Vector3()).toArray();
    if (o.isMesh) {
      const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld), m = o.material;
      geometry.deleteAttribute('skinIndex'); geometry.deleteAttribute('skinWeight'); // a figure drawn here stands still, in its rest pose
      geometry.computeBoundingBox(); box.union(geometry.boundingBox);
      m.userData.keep = true; m.envMapIntensity = 0.35;
      if (m.userData.cue) { m.emissiveIntensity = 0; } // a cue whose condition is false shows no light
      shareTextures(m, g.parser, ids);
      const k = lookKey(m); if (!looks.has(k)) looks.set(k, m); // the model's glass is a dozen equal materials: one part
      const mm = looks.get(k); if (!byMat.has(mm)) byMat.set(mm, []); byMat.get(mm).push(geometry);
    }
    o.children.forEach(visit);
  };
  visit(g.scene);
  // Untextured, opaque, unlit materials (trim colors, interior, linen, brass) fold into one vertex-colored part:
  // a third of the draw calls for the same look (each keeps its color; roughness becomes their mean).
  const parts = [], plain = [], plainRough = [];
  for (const [material, list] of byMat) {
    const m = material, lit = m.emissive && m.emissive.r + m.emissive.g + m.emissive.b > 0;
    if (!m.map && !m.normalMap && !m.roughnessMap && !m.transparent && !lit && !m.userData.cue) {
      for (const g of list) {
        const q = new T.BufferGeometry(); q.setAttribute('position', g.attributes.position); q.setAttribute('normal', g.attributes.normal); if (g.index) q.setIndex(g.index);
        const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length; i += 3) { c[i] = m.color.r; c[i + 1] = m.color.g; c[i + 2] = m.color.b; }
        q.setAttribute('color', new T.BufferAttribute(c, 3)); plain.push(q.index ? q.toNonIndexed() : q); plainRough.push(m.roughness);
      }
      continue;
    }
    const merged = list.length > 1 ? mergeBufferGeometries(list) : list[0];
    if (merged) parts.push({ geometry: merged, material });
    else for (const geometry of list) parts.push({ geometry, material });
  }
  if (plain.length) {
    const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: plainRough.reduce((a, b) => a + b, 0) / plainRough.length, metalness: 0, envMapIntensity: 0.35 });
    material.userData.keep = true; material.name = `${name} plain`;
    parts.push({ geometry: mergeBufferGeometries(plain), material });
  }
  // Glass and small pieces (latches, hinges, signs under 0.6 m) cast no shadow: no visible change, half the shadow draws.
  for (const p of parts) { p.geometry.computeBoundingBox(); const sz = p.geometry.boundingBox.getSize(new T.Vector3()); p.castShadow = !p.material.transparent && Math.max(sz.x, sz.y, sz.z) >= 0.6; }
  const [fw, fd] = contract.footprintTiles;
  if (contract.kind === 'building' || contract.kind === 'institution') for (const k of ['telegram', 'work', 'entrance', 'work-spot-0']) if (!attach[k]) throw new Error(`${name}: no attach point ${k}`);
  return { name, contract, parts, box, attach, footprint: [fw, fd], family: contract.family, stage: contract.townStage };
}

// Draw placements [{ town, name, x, y, z, rot, ghost }] (rot: yaw in radians, optional) into group, instanced per town,
// model and part. bake: a model placed that many times or fewer (and not a ghost) is baked instead, merged per look
// with every other baked model in the same cell of `cell` meters (so a cell off screen is still culled); only for
// what never moves.
export function drawStorefronts(group, kit, placements, { bake = 0, cell = 64 } = {}) {
  const ghostMats = new Map();
  const ghostOf = m => { if (!ghostMats.has(m)) { const c = m.clone(); c.color = m.color.clone().lerp(new T.Color(GHOST), 0.55); c.userData = { ...m.userData, keep: false }; ghostMats.set(m, c); } return ghostMats.get(m); };
  const sets = new Map();
  // Depots (one per railroad town, about 15 parts each) are drawn as one set per region: 15 draws, not 15 a town.
  for (const p of placements) { const k = `${p.kind === 'depot' ? '*' : p.town}|${p.name}|${p.ghost ? 1 : 0}`; if (!sets.has(k)) sets.set(k, []); sets.get(k).push(p); }
  const meshes = [], o = new T.Object3D(), baked = new Map();
  for (const list of sets.values()) {
    const model = kit[list[0].name], ghost = list[0].ghost;
    if (!ghost && list.length <= bake) { for (const p of list) bakeInto(baked, model, p, cell, o); continue; }
    // One bounding sphere for the set (the model's box at every placement), so the town is culled as a whole.
    const extent = new T.Box3();
    const r = Math.hypot(Math.max(-model.box.min.x, model.box.max.x), Math.max(-model.box.min.z, model.box.max.z)); // covers any yaw
    for (const p of list) extent.union(p.rot ? new T.Box3(new T.Vector3(p.x - r, p.y + model.box.min.y, p.z - r), new T.Vector3(p.x + r, p.y + model.box.max.y, p.z + r)) : model.box.clone().translate(new T.Vector3(p.x, p.y, p.z)));
    const sphere = extent.getBoundingSphere(new T.Sphere());
    for (const part of model.parts) {
      const geometry = new T.BufferGeometry(); // shares the part's buffers; only its bounds differ
      for (const [k, a] of Object.entries(part.geometry.attributes)) geometry.setAttribute(k, a);
      if (part.geometry.index) geometry.setIndex(part.geometry.index);
      geometry.boundingSphere = sphere.clone(); geometry.boundingBox = extent.clone();
      const mesh = new T.InstancedMesh(geometry, ghost ? ghostOf(part.material) : part.material, list.length);
      list.forEach((p, i) => { o.position.set(p.x, p.y, p.z); o.rotation.set(0, p.rot || 0, 0); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); });
      mesh.castShadow = part.castShadow; mesh.receiveShadow = true; mesh.name = `storefront ${model.name}`;
      group.add(mesh); meshes.push(mesh);
    }
  }
  for (const { material, cast, geos } of baked.values()) {
    const geometry = mergeBufferGeometries(geos); if (!geometry) throw new Error(`bake: ${material.name} parts do not merge`);
    geometry.computeBoundingSphere(); geometry.computeBoundingBox();
    const mesh = new T.Mesh(geometry, material); mesh.castShadow = cast; mesh.receiveShadow = true; mesh.name = `baked ${material.name}`;
    group.add(mesh); meshes.push(mesh);
  }
  return { meshes, count: placements.length, drawCalls: meshes.length, baked: baked.size };
}

// A look with its color folded out (white, vertex colors on): parts that differ only in color share it.
const FOLDED = new Map();
function folded(m) {
  const k = lookKey(m, false); if (k.startsWith('uuid:')) return [m, k];
  if (!FOLDED.has(k)) { const c = m.clone(); c.color.setRGB(1, 1, 1); c.vertexColors = true; c.userData = { ...m.userData, keep: true }; c.name = m.name || 'look'; FOLDED.set(k, c); }
  return [FOLDED.get(k), k];
}
const UV_MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'displacementMap'];
function bakeInto(baked, model, p, cell, o) {
  o.position.set(p.x, p.y, p.z); o.rotation.set(0, p.rot || 0, 0); o.updateMatrix();
  const where = cell ? `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}` : '';
  for (const part of model.parts) {
    const src = part.material, [material, k] = folded(src), g = part.geometry.clone().applyMatrix4(o.matrix);
    g.morphAttributes = {};
    if (material !== src) { // fold the color: map x color x vertex color, as three shades it
      const n = g.attributes.position.count, c = new Float32Array(n * 3), vc = src.vertexColors ? g.attributes.color : null;
      for (let i = 0; i < n; i++) { c[i * 3] = src.color.r * (vc ? vc.getX(i) : 1); c[i * 3 + 1] = src.color.g * (vc ? vc.getY(i) : 1); c[i * 3 + 2] = src.color.b * (vc ? vc.getZ(i) : 1); }
      g.setAttribute('color', new T.BufferAttribute(c, 3));
    }
    const keep = new Set(['position', 'normal']);
    if (material.vertexColors) keep.add('color');
    if (UV_MAPS.some(m => material[m])) keep.add('uv');
    if (material.aoMap || material.lightMap) keep.add('uv2');
    if (material.normalMap) keep.add('tangent');
    for (const a of Object.keys(g.attributes)) if (!keep.has(a)) g.deleteAttribute(a);
    if (!g.index) g.setIndex(new T.BufferAttribute(Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i), 1));
    const key = `${k}|${Object.keys(g.attributes).sort().join(',')}|${part.castShadow}|${where}`;
    if (!baked.has(key)) baked.set(key, { material, cast: part.castShadow, geos: [] });
    baked.get(key).geos.push(g);
  }
}
