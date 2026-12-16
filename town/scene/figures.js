// Figures from the asset agent's models (town/assets/models, copied with their contracts from
// outputs/frontier-3d/models): the worker, the draft horse, the telegraph desk and the anvil. Each figure is a
// clone with its own skeleton and plays the model's own clips; nothing here makes up a pose. The clips show
// and hide their props (hammer, broom, crate) through scale tracks.
// Agents (a worker for a running run, a lead) light the worker's lens with the agent cue color; ambient figures
// keep the model's dark lens. Only figures inside the camera's view advance their clips.
import * as T from '../vendor/three/three.module.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';

export const CUE_COLORS = { agent: '#12dcce', work: '#ffcf05' };
const BASE = new URL('../assets/models/', import.meta.url).href;
const NAMES = ['worker', 'draft-horse', 'telegraph-desk', 'anvil'];
let kitPromise = null;
// Embedded textures load through <img> (the page's policy allows blob: images but not blob: fetches,
// which three's default ImageBitmapLoader uses).
export function townLoader() { return new GLTFLoader().register(parser => { parser.textureLoader = new T.TextureLoader(parser.options.manager); return { name: 'town_img_textures' }; }); }

export function loadFigureKit() { return (kitPromise ||= load()); }
async function load() {
  const loader = townLoader();
  const [gltfs, contracts] = await Promise.all([
    Promise.all(NAMES.map(n => loader.loadAsync(`${BASE}${n}.glb`))),
    Promise.all(NAMES.map(n => fetch(`${BASE}${n}.model.json`).then(r => r.json()))),
  ]);
  const kit = {};
  NAMES.forEach((n, i) => {
    const scene = gltfs[i].scene;
    scene.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true; for (const m of [o.material].flat()) { m.userData.keep = true; m.envMapIntensity = 0.35; } });
    kit[n] = { scene, clips: new Map(gltfs[i].animations.map(c => [c.name, c])), contract: contracts[i] };
  });
  // Ground speed of one walk cycle, from the contracts (tiles of 3 m): worker 1.26 m/s, horse 2.0 m/s.
  for (const n of ['worker', 'draft-horse']) {
    const mv = kit[n].contract.movement, tile = kit[n].contract.tileMeters || 3, clip = kit[n].clips.get(mv.cycleClip);
    kit[n].gait = { clip: mv.cycleClip, metersPerSecond: (mv.advancePerCycleTiles * tile) / clip.duration };
  }
  return kit;
}

// A clone that owns its bones (three's SkeletonUtils.clone, which this vendored three does not ship).
function cloneSkinned(src) {
  const out = src.clone(true), toClone = new Map(), toSource = new Map();
  (function walk(a, b) { toClone.set(a, b); toSource.set(b, a); a.children.forEach((c, i) => walk(c, b.children[i])); })(src, out);
  out.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const s = toSource.get(o);
    o.skeleton = new T.Skeleton(s.skeleton.bones.map(b => toClone.get(b)), s.skeleton.boneInverses.map(m => m.clone()));
    o.bind(o.skeleton, s.bindMatrix);
  });
  return out;
}

export function createFigures(group, kit, { camera, reduced }) {
  const all = new Set(), frustum = new T.Frustum(), m4 = new T.Matrix4(), sphere = new T.Sphere();
  const agentLens = (() => {
    let src = null; kit.worker.scene.traverse(o => { if (o.isMesh) for (const m of [o.material].flat()) if (m.name === 'agentPresent') src = m; });
    const cue = new T.Color(CUE_COLORS.agent).convertSRGBToLinear(), m = src.clone(); m.emissive = cue.clone(); m.emissiveIntensity = 1.6; m.color = cue.clone(); m.userData.keep = true; m.name = 'agentPresent:lit'; return m;
  })();
  const stats = { total: 0, inView: 0, animated: 0 };
  // Fades (allowed under reduced motion, where travel, bouncing and loops are not): opacity on per-figure material
  // clones that carry the town grade, swapped back to the shared materials when the fade ends.
  const fading = new Set();
  function fade(fig, to, sec, done) {
    const swaps = [];
    fig.root.traverse(o => {
      if (!o.isMesh) return;
      const orig = o.material, list = [orig].flat().map(m => { const c = m.clone(); c.onBeforeCompile = m.onBeforeCompile; c.customProgramCacheKey = m.customProgramCacheKey; c.transparent = true; c.opacity = 1 - to; return c; });
      o.material = Array.isArray(orig) ? list : list[0]; swaps.push([o, orig, list]);
    });
    fading.add({ fig, swaps, to, sec, t: 0, done });
  }

  function make(kind, { x = 0, y = 0, z = 0, yaw = 0, parent = group, agent = false, clip, phase = 0, timeScale = 1, name = kind }) {
    const k = kit[kind], root = cloneSkinned(k.scene);
    root.name = name; root.position.set(x, y, z); root.rotation.y = yaw; parent.add(root);
    if (agent) root.traverse(o => { if (o.isMesh && [o.material].flat().some(m => m.name === 'agentPresent')) o.material = Array.isArray(o.material) ? o.material.map(m => m.name === 'agentPresent' ? agentLens : m) : agentLens; });
    const mixer = new T.AnimationMixer(root), actions = new Map();
    const fig = { kind, root, mixer, agent, current: null, radius: kind === 'draft-horse' ? 1.6 : 1.1, inView: false, phase,
      action(name) { if (!actions.has(name)) actions.set(name, mixer.clipAction(k.clips.get(name))); return actions.get(name); },
      play(name, { fade = 0.25, scale = 1, once = false } = {}) {
        if (fig.current === name) { fig.action(name).timeScale = scale; return fig.action(name); }
        const a = fig.action(name); a.reset(); a.timeScale = scale; a.setLoop(once ? T.LoopOnce : T.LoopRepeat, Infinity); a.clampWhenFinished = once;
        const prev = fig.current && fig.action(fig.current);
        a.play(); if (prev && fade > 0) prev.crossFadeTo(a, fade, false); else if (prev) prev.stop();
        fig.current = name; return a;
      },
      clipTime() { return fig.current ? fig.action(fig.current).time : 0; },
      dispose() { mixer.stopAllAction(); root.parent?.remove(root); all.delete(fig); },
      fadeIn(sec = 0.45) { fade(fig, 1, sec); return fig; },
      // then: what happens once it is gone (default: dispose; a walker kept for its next trip is hidden instead).
      fadeOut(sec = 0.45, then = () => fig.dispose()) { fade(fig, 0, sec, then); return fig; },
    };
    if (clip) { fig.play(clip, { fade: 0, scale: timeScale }); mixer.update(phase); } // a varied, settled pose from frame one
    all.add(fig);
    return fig;
  }
  const worker = opts => make('worker', opts), horse = opts => make('draft-horse', opts);
  const prop = (kind, { x, y, z, yaw = 0, parent = group, clip, phase = 0 }) => make(kind, { x, y, z, yaw, parent, clip, phase });

  // Advance clips for figures in the camera's view only. Reduced motion holds every figure at its pose (fades run).
  const world = new T.Vector3();
  function update(dt) {
    m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(m4);
    for (const f of fading) {
      f.t += dt; const k = Math.min(1, f.t / f.sec), a = f.to ? k : 1 - k;
      for (const [, , list] of f.swaps) for (const m of list) m.opacity = a;
      if (k < 1) continue;
      for (const [o, orig, list] of f.swaps) { o.material = orig; list.forEach(m => m.dispose()); }
      fading.delete(f); f.done?.();
    }
    let inView = 0, animated = 0;
    for (const f of all) {
      f.root.getWorldPosition(world); sphere.set(world, f.radius); sphere.center.y += 0.9;
      f.inView = f.root.visible && visibleChain(f.root) && frustum.intersectsSphere(sphere);
      if (!f.inView) continue;
      inView++;
      if (reduced()) continue;
      f.mixer.update(dt); animated++;
      f.onTick?.(dt);
    }
    stats.total = all.size; stats.inView = inView; stats.animated = animated;
  }
  function visibleChain(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
  function dispose() { for (const f of [...all]) f.dispose(); }
  return { worker, horse, prop, update, dispose, stats, all, gait: { worker: kit.worker.gait, horse: kit['draft-horse'].gait } };
}
