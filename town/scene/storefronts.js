// The asset agent's Main Street storefronts (pack 2.0.0 in town/assets/models): five families, each in camp,
// railroad-town and city versions, 2 tiles of frontage and 3 deep (the bank 4). Models are never scaled.
// Each model is flattened once into parts (geometry in the model's own frame, merged by material) and drawn
// instanced: one mesh per part per town, so a town off screen costs no draw calls.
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
async function load(name, base) {
  const [g, contract] = await Promise.all([townLoader().loadAsync(`${base}${name}.glb`), fetch(`${base}${name}.model.json`).then(r => r.json())]);
  // Nodes shown only in another state (the work light, the telegraph office's dispatch seal) stay out: the scene
  // draws its own work cue at the model's work attach point.
  const shown = new Set(contract.states[contract.state].nodes);
  const hidden = new Set(Object.values(contract.states).flatMap(s => s.nodes).filter(n => !shown.has(n)));
  g.scene.updateMatrixWorld(true);
  const byMat = new Map(), box = new T.Box3(), attach = {};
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
      if (!byMat.has(m)) byMat.set(m, []); byMat.get(m).push(geometry);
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

// Draw placements [{ town, name, x, y, z, rot, ghost }] (rot: yaw in radians, optional) into group, instanced per town, model and part.
export function drawStorefronts(group, kit, placements) {
  const ghostMats = new Map();
  const ghostOf = m => { if (!ghostMats.has(m)) { const c = m.clone(); c.color = m.color.clone().lerp(new T.Color(GHOST), 0.55); c.userData = { ...m.userData, keep: false }; ghostMats.set(m, c); } return ghostMats.get(m); };
  const sets = new Map();
  // Depots (one per railroad town, about 15 parts each) are drawn as one set per region: 15 draws, not 15 a town.
  for (const p of placements) { const k = `${p.kind === 'depot' ? '*' : p.town}|${p.name}|${p.ghost ? 1 : 0}`; if (!sets.has(k)) sets.set(k, []); sets.get(k).push(p); }
  const meshes = [], o = new T.Object3D();
  for (const list of sets.values()) {
    const model = kit[list[0].name], ghost = list[0].ghost;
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
  return { meshes, count: placements.length, drawCalls: meshes.length };
}
