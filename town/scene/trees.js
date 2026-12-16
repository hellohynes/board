// Stand trees from the asset agent's models (ponderosa-1, lodgepole-1, douglas-fir-1, aspen-1 in
// town/assets/models). Where the stands are comes from the forest kit (country.js); this draws them.
// Near and mid distance (the ground the view can reach while panning): the full model, instanced per species.
// The far edge: a card per tree, baked once from the same model at the town camera's fixed angle under the
// scene's own lights. On /town the camera never turns, so a card facing it shows the model's silhouette and shading. On
// the frontier page the camera may orbit: each card turns about its own vertical axis to face the camera (a vertex shader
// turn by setYaw), keeping the baked silhouette; the shading stays the default view's.
// Each tree takes one of four quarter turns, and its card is the bake of that same turn.
import * as T from '../vendor/three/three.module.js';
import { townLoader } from './figures.js';
import { FRAME } from './world.js';

const BASE = new URL('../assets/models/', import.meta.url).href;
const MODELS = { ponderosa: 'ponderosa-1', lodgepole: 'lodgepole-1', 'douglas-fir': 'douglas-fir-1', aspen: 'aspen-1' };
const TURNS = 4, TEX = 256;
let kitPromise = null;

export function loadTreeKit() {
  return (kitPromise ||= (async () => {
    const loader = townLoader(), kit = {};
    await Promise.all(Object.entries(MODELS).map(async ([species, file]) => {
      const g = await loader.loadAsync(`${BASE}${file}.glb`); g.scene.updateMatrixWorld(true);
      const parts = [], box = new T.Box3();
      g.scene.traverse(o => { if (!o.isMesh) return; const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld); geometry.computeBoundingBox(); box.union(geometry.boundingBox); o.material.userData.keep = true; parts.push({ geometry, material: o.material }); });
      kit[species] = { parts, box, height: box.max.y - box.min.y };
    }));
    return kit;
  })());
}

// Bake each species' four turns into one atlas row, through the given camera's orientation and the scene's lights.
// Measured on one stand at the default view: models 66,95,46, cards untoned 105,133,68 (ground between included).
const CARD_TONE = [0.5, 0.58, 0.55];
const cardTurn = { value: 0 };   // radians about the vertical axis: minus the camera's yaw (0 on /town)
function bake(kit, renderer, scene, camera) {
  if (kit.cards) return kit.cards;
  const q = camera.getWorldQuaternion(new T.Quaternion()), dir = new T.Vector3(0, 0, -1).applyQuaternion(q);
  const stage = new T.Scene(); stage.environment = scene.environment;
  scene.traverse(o => {
    if (!o.isLight) return;
    const l = o.clone(); l.castShadow = false; o.getWorldPosition(l.position);
    if (o.target) { l.target = new T.Object3D(); o.target.getWorldPosition(l.target.position); stage.add(l.target); }
    stage.add(l);
  });
  const prevTarget = renderer.getRenderTarget(), prevColor = renderer.getClearColor(new T.Color()), prevAlpha = renderer.getClearAlpha(), prevShadow = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false; renderer.setClearColor(0x000000, 0);
  const cards = {};
  for (const [species, k] of Object.entries(kit)) {
    if (species === 'cards') continue;
    const rt = new T.WebGLRenderTarget(TEX * TURNS, TEX, { type: T.HalfFloatType }); rt.texture.generateMipmaps = false;
    const sphere = k.box.getBoundingSphere(new T.Sphere()), r = sphere.radius * 1.02, centers = [];
    renderer.setRenderTarget(rt); renderer.clear();
    for (let v = 0; v < TURNS; v++) {
      const model = new T.Group(); for (const p of k.parts) model.add(new T.Mesh(p.geometry, p.material)); model.rotation.y = v * Math.PI / 2; stage.add(model);
      const c = sphere.center.clone().applyAxisAngle(new T.Vector3(0, 1, 0), v * Math.PI / 2); centers.push(c);
      const cam = new T.OrthographicCamera(-r, r, r, -r, 0.01, r * 6); cam.quaternion.copy(q); cam.position.copy(c).addScaledVector(dir, -r * 3); cam.updateMatrixWorld(true);
      rt.viewport.set(v * TEX, 0, TEX, TEX); rt.scissor.set(v * TEX, 0, TEX, TEX); rt.scissorTest = true; renderer.setRenderTarget(rt);
      renderer.render(stage, cam); stage.remove(model);
    }
    rt.scissorTest = false;
    // A card has no shadow from its neighbors, which a stand of models casts on itself: tone it to the models' mean.
    const material = new T.MeshBasicMaterial({ map: rt.texture, alphaTest: 0.5, color: new T.Color(...CARD_TONE) }); material.userData.keep = material.userData.townGrade = true;
    material.onBeforeCompile = shader => {
      shader.uniforms.cardTurn = cardTurn;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float cardTurn;').replace('#include <project_vertex>', `
        vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          vec3 cardAt = instanceMatrix[3].xyz;
          vec3 cardOff = ( instanceMatrix * mvPosition ).xyz - cardAt;
          float cardC = cos( cardTurn ), cardS = sin( cardTurn );
          mvPosition = vec4( cardAt + vec3( cardC * cardOff.x + cardS * cardOff.z, cardOff.y, -cardS * cardOff.x + cardC * cardOff.z ), 1.0 );
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`);
    };
    const geometries = Array.from({ length: TURNS }, (_, v) => { const g = new T.PlaneGeometry(1, 1), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, (v + uv.getX(i)) / TURNS); return g; });
    cards[species] = { rt, material, geometries, centers, size: 2 * r };
  }
  renderer.setRenderTarget(prevTarget); renderer.setClearColor(prevColor, prevAlpha); renderer.shadowMap.enabled = prevShadow;
  return (kit.cards = cards);
}

export function createTrees(group, kit, { renderer, scene, camera, stands }) {
  const cards = bake(kit, renderer, scene, camera), q = camera.getWorldQuaternion(new T.Quaternion());
  const meshes = [], near = {}, far = {}, stats = { near: 0, far: 0, nearTriangles: 0, rebuilds: 0 };
  const list = {};
  for (const [species, trees] of Object.entries(stands)) {
    const k = kit[species]; if (!k) continue;
    list[species] = trees.map((t, i) => ({ ...t, turn: (Math.imul(i + 1, 2654435761) >>> 0) % TURNS, s: t.H / k.height }));
    near[species] = k.parts.map(p => { const m = new T.InstancedMesh(p.geometry, p.material, trees.length); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; m.name = `${species} model`; group.add(m); meshes.push(m); return m; });
    far[species] = cards[species].geometries.map(g => { const m = new T.InstancedMesh(g, cards[species].material, trees.length); m.castShadow = true; m.frustumCulled = false; m.count = 0; m.name = `${species} card`; group.add(m); meshes.push(m); return m; });
  }
  const tris = Object.fromEntries(Object.entries(kit).filter(([s]) => s !== 'cards').map(([s, k]) => [s, k.parts.reduce((n, p) => n + (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3, 0)]));
  const o = new T.Object3D(), color = new T.Color(), m4 = new T.Matrix4(), qTurn = new T.Quaternion(), up = new T.Vector3(0, 1, 0);
  let lastX = Infinity, lastZ = Infinity, lastK = 0, r = 1;
  // Near: full models over the baseline's own reach when zoomed in (zoom 2.75 frames what the baseline frames), and
  // over about the seat's plot at the default zoom, where a tree is some 20 px tall and its card reads the same.
  // Beyond that, cards. Every model in a FRAME-wide reach cost 1,067 models and 6.1M triangles (p95 25 ms).
  // The near box is the view's own frame (x across, z away): it turns with the yaw. Below zoom 0.9 (the frontier page's wide views) the reach stops growing: far trees are cards.
  const zoomK = () => camera.userData.k ?? 1, reach = () => Math.max(1, FRAME / Math.max(zoomK(), 0.9) * 0.45);
  let yawNow = 0, lastYaw = 0;
  const isNear = (t, fx, fz) => { const dx = t.x - fx, dz = t.z - fz, c = Math.cos(yawNow), s = Math.sin(yawNow), lx = c * dx + s * dz, lz = -s * dx + c * dz; return Math.abs(lx) < 58 * r && lz > -52 * r && lz < 36 * r; };
  function update(fx, fz, force = false, yaw = 0) {
    yawNow = yaw;
    if (!force && Math.hypot(fx - lastX, fz - lastZ) < 6 * r && Math.abs(zoomK() - lastK) < 0.15 * lastK && Math.abs(yaw - lastYaw) < 0.1) return;
    lastX = fx; lastZ = fz; lastK = zoomK(); lastYaw = yaw; r = reach(); stats.near = 0; stats.far = 0; stats.nearTriangles = 0; stats.rebuilds++;
    for (const [species, trees] of Object.entries(list)) {
      const nm = near[species], fm = far[species], card = cards[species];
      let n = 0; const fc = new Array(TURNS).fill(0);
      for (const t of trees) {
        color.setScalar(t.tint);
        if (isNear(t, fx, fz)) {
          o.position.set(t.x, t.y - 0.02, t.z); o.quaternion.setFromAxisAngle(up, t.turn * Math.PI / 2); o.scale.setScalar(t.s); o.updateMatrix();
          for (const m of nm) { m.setMatrixAt(n, o.matrix); m.setColorAt(n, color); }
          n++;
        } else {
          const c = card.centers[t.turn], k = fc[t.turn]++;
          o.position.set(t.x + c.x * t.s, t.y + c.y * t.s, t.z + c.z * t.s); o.quaternion.copy(q); o.scale.set(card.size * t.s, card.size * t.s, 1); o.updateMatrix();
          fm[t.turn].setMatrixAt(k, o.matrix); fm[t.turn].setColorAt(k, color);
        }
      }
      for (const m of nm) { m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      fm.forEach((m, v) => { m.count = fc[v]; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; });
      stats.near += n; stats.far += fc.reduce((a, b) => a + b, 0); stats.nearTriangles += n * tris[species];
    }
  }
  function dispose() { for (const m of meshes) { m.parent?.remove(m); m.dispose?.(); } }
  // The cards face the camera (called every frame; the near box follows at the next rebuild).
  const setYaw = yaw => { cardTurn.value = -yaw; };
  return { update, setYaw, dispose, stats, meshes };
}
