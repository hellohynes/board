// The region's countryside, drawn with the baseline's own modules (scene/kit) at the baseline's densities:
// forest stands, broadleaf groves and underbrush, frond pines, reeds, bedded stones and skerries, static
// grass, the meadow field (tree shade, dry patches, wear) and wildflowers.
// A region is 24 times the baseline valley, so the dense pieces are built in 24 m chunks around the view and
// dropped when far away. Each chunk has its own seeded random, so a place looks the same on every visit.
// Forest stands are cards, cheap enough to place over the whole region at once.
import { FRAME } from './world.js';
import * as T from '../vendor/three/three.module.js';
import { TILE_M, PLAT, hash32 } from '../engine/region.js';
import { WATER_LEVEL, regionLots } from '../engine/terrain-gen.js';
import { makeKit, seeded, clamp } from './kit/core.js';
import { grassSteps, GRASS_TRIES_PER_M2 } from './kit/grass.js';
import { makeMeadowField, hookMeadow, tintGrass, flowersSteps } from './kit/meadow.js';
import { plantsSteps, pineTexture } from './kit/plants.js';
import { woodlandsSteps, leafTexture } from './kit/woodlands.js';
import { addForestStands, speciesArt } from './kit/forest.js';
import { rocksSteps, stoneFinish } from './kit/rocks.js';

export const CHUNK = 24;
const AREA = CHUNK * CHUNK;
// Baseline counts per square meter (scene/baseline/scene.mjs and meadow.mjs).
const PER_M2 = {
  flowers: 270 / (51 * 44), rocks: 780 / (42 * 43), skerryTries: 13000 / (36 * 15), reeds: 6300 / (28 * 28),
};
const SPECIES = ['ponderosa', 'lodgepole', 'douglas-fir', 'aspen'];

export function inPlatTest(layout) {
  return (x, z, pad = 0) => layout.all.some(t => {
    const u = x / TILE_M - t.origin[0], v = z / TILE_M - t.origin[1];
    return t.kind === 'town' || t.kind === 'seat'
      ? u > PLAT.u0 - 1.5 - pad && u < PLAT.u1 + 1.5 + pad && v > PLAT.overflow.v[0] - 0.8 - pad && v < PLAT.track + 1.2 + pad
      : u > PLAT.u0 - 1.5 - pad && u < (t.kind === 'homestead' ? PLAT.barn[2] + 0.7 : PLAT.u0 + 5.5) + pad && v > (t.kind === 'homestead' ? PLAT.field[1] - 0.6 : PLAT.rows[1].lots[0] + 1) - pad && v < PLAT.rows[1].street + 1 + pad;
  });
}

// Woodland and pine planting follows broad groves; forests thicken toward the region's edges.
function groveAt(x, z, seed) {
  return Math.sin(x * 0.045 + seed) + Math.cos(z * 0.052 - seed * 0.3) + 0.6 * Math.sin((x + z) * 0.11);
}

export function createCountry(group, layout, ground, { audit, reserve: reserveAny, rect, clear = [] }) {
  const seed = layout.seed, [x0, z0, w, h] = rect, x1 = x0 + w, z1 = z0 + h;
  const inPlat = layout.keepOff ?? inPlatTest(layout); // a planned layout (the frontier sample) names its own built ground
  // Groves keep off the lots (built or not) and the streets, but may grow behind them, as in the baseline.
  const lots = regionLots(layout).map(l => l.rect);
  // On a planned layout the town ground was cleared: groves keep off its pads and areas too.
  const inLot = (x, z, pad) => lots.some(([a, b, c, d]) => x > a - pad && x < c + pad && z > b - pad && z < d + pad) || (layout.keepOff?.(x, z, pad) ?? false);
  // Clear zones: no tree within 2.5 m of a road's edge, and nothing at a bridge end (its ramps and approach).
  const atBridge = (x, z) => clear.some(c => Math.hypot(x - c.x, z - c.z) < c.r);
  const reserve = (id, x, z, ...rest) => {
    if (atBridge(x, z) || (/^(pine|deciduous|stand)/.test(id) && ground(x, z, 2) < 2.5)) return false;
    return reserveAny(id, x, z, ...rest);
  };
  const edge = (x, z) => Math.min(x - x0, x1 - x, z - z0, z1 - z);
  const forestness = (x, z) => Math.max(0, 1 - edge(x, z) / 70) ** 1.3;
  const grove = (x, z) => Math.max(0, groveAt(x, z, seed % 97) - 1.0);
  // Hill country: how far a spot stands above the lowest ground within 24 m. The baseline's slopes are
  // forest, so stands and groves thicken with it.
  const hill = (x, z) => { const h0 = ground(x, z); let m = h0; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; m = Math.min(m, ground(x + 24 * Math.cos(a), z + 24 * Math.sin(a))); } const r = h0 - m; return r <= 1.5 ? 0 : Math.min(1, (r - 1.5) / 4); };

  // Shared materials and textures: one set per region, as the baseline makes one set per scene.
  const artRand = seeded(seed ^ 0x51ed);
  const pineMaterial = new T.MeshLambertMaterial({ map: pineTexture(artRand), vertexColors: true, alphaTest: .24, side: T.DoubleSide });
  const leafMap = leafTexture(artRand);
  const leafMaterial = new T.MeshLambertMaterial({ map: leafMap, vertexColors: true, alphaTest: .36, side: T.DoubleSide });
  const woodMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: .9, envMapIntensity: .18 });
  const timberMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: .94 });
  const reedMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: .95 });
  const grassMaterial = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const flowerMaterial = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const stoneMaterial = stoneFinish();
  const art = Object.fromEntries(SPECIES.map(s => [s, speciesArt(T, s, artRand)]));
  const shared = [pineMaterial, leafMaterial, woodMaterial, timberMaterial, reedMaterial, grassMaterial, flowerMaterial, stoneMaterial];
  for (const m of shared) m.userData.keep = true;

  // ---- forest stands over the whole region: a jittered 22 m grid, kept by edge forest and groves.
  const standRand = seeded(hash32('stands', seed)), stands = [];
  for (let x = x0 + 11; x < x1; x += 22) for (let z = z0 + 11; z < z1; z += 22) {
    const cx = x + (standRand() - 0.5) * 14, cz = z + (standRand() - 0.5) * 14;
    const p = Math.min(0.92, forestness(cx, cz) * 1.1 + grove(cx, cz) * 0.35 + hill(cx, cz) * 0.3);
    if (standRand() > p || inPlat(cx, cz, 2) || ground(cx, cz, 1) > -3 || ground(cx, cz, 2) < 4) continue;
    const high = ground(cx, cz) > 4, wet = ground(cx, cz, 1) > -12;
    const species = wet && standRand() < 0.6 ? 'aspen' : high ? (standRand() < 0.6 ? 'lodgepole' : 'douglas-fir') : SPECIES[Math.floor(standRand() * 4)];
    stands.push([species, cx, cz, 7 + standRand() * 7, 7 + standRand() * 6]);
  }
  const standCrowns = [];
  let standId = 0;
  const forest = addForestStands({ T, scene: group, ground, treeCrowns: standCrowns, obstacles: [] }, {
    stands, seed: hash32('forest', seed), art, parent: group,
    outside: (x, z) => edge(x, z) < 1 || inPlat(x, z, 1),
    detail: () => true,
    blocked: (x, z) => { const y = ground(x, z); return !reserve(`stand-${standId++}`, x, z, 0.3, 0.3, y, y + 3, true); },
  });
  // three 0.139 culls an InstancedMesh by its geometry's sphere at the origin: bound the instances instead.
  for (const im of forest.meshes) {
    const box = new T.Box3(), m = new T.Matrix4(), p = new T.Vector3();
    for (let i = 0; i < im.count; i++) { im.getMatrixAt(i, m); p.setFromMatrixPosition(m); box.expandByPoint(p); }
    box.expandByScalar(8); im.geometry.boundingSphere = box.getBoundingSphere(new T.Sphere());
  }

  // ---- the meadow field over the whole region (0.5 m cells); chunks add their trees' shade as they build.
  const nx = Math.round(w / 0.5), nz = Math.round(h / 0.5);
  const meadow = makeMeadowField({ trees: standCrowns, ground, rect, nx, nz });

  // ---- chunks near the view
  const live = new Map(), stats = { built: 0, lastMs: 0, maxMs: 0, stepMs: {}, pieceMs: {}, centers: 0, groups: 0, woods: 0, pines: 0, stones: 0, skerries: 0 };
  let job = null, todo = 0, lastF = null;
  const fade = (x, z) => clamp(edge(x, z) / 4.3);
  // A chunk is built in pieces so a frame never pays for a whole chunk; it shows when the last piece is done.
  // Round 7: woods, plants and grass run as the kit's step generators, so no piece is a whole grove or a
  // quarter of the grass (those took up to 7.1 and 6.3 ms). stepMs is each step's total, pieceMs its longest piece.
  function* build(ci, cj) {
    let t0 = performance.now(), ms = 0;
    const step = name => { const d = performance.now() - t0; ms += d; stats.stepMs[name] = Math.max(stats.stepMs[name] || 0, d); stats.pieceMs[name] = Math.max(stats.pieceMs[name] || 0, d); };
    // Run a kit step generator one piece per yield, timing each piece.
    function* pieces(name, gen) {
      let total = 0;
      for (;;) {
        const t = performance.now(), r = gen.next(), d = performance.now() - t;
        total += d; ms += d; stats.pieceMs[name] = Math.max(stats.pieceMs[name] || 0, d); stats.pieces = (stats.pieces || 0) + 1; if (d > 2) (stats.over2 ||= {})[name] = (stats.over2[name] || 0) + 1;
        if (r.done) { stats.stepMs[name] = Math.max(stats.stepMs[name] || 0, total); return r.value; }
        yield;
      }
    }
    const cx0 = ci * CHUNK, cz0 = cj * CHUNK, area = { x0: cx0, w: CHUNK, z0: cz0, h: CHUNK };
    const chunk = new T.Group(); chunk.name = `country ${ci},${cj}`; chunk.visible = false; group.add(chunk);
    const rand = seeded(hash32(`${ci},${cj}`, seed)), crowns = [];
    const kit = makeKit({ scene: group, parent: chunk, ground, rand, reserve, audit, treeCrowns: crowns, waterY: WATER_LEVEL, grassMaterial });
    // Groves: up to 3 centers in this chunk, weighted by the grove field and edge forest, and 2 more on hills.
    const centers = [], groups = [];
    for (let k = 0; k < 5; k++) {
      const x = cx0 + rand() * CHUNK, z = cz0 + rand() * CHUNK, hl = hill(x, z), p = k < 3 ? Math.min(0.95, grove(x, z) * 0.6 + forestness(x, z) * 0.5 + 0.7 + hl * 0.4) : hl * 0.3; // base 0.7 (0.45 before round 6: the closer default view shows less edge forest)
      if (rand() < p && !inLot(x, z, 3) && ground(x, z, 2) > 2.5) centers.push([x, z, 4 + Math.floor(rand() * 12), 4 + rand() * 11]);
      const q = Math.min(0.6, grove(x, z) * 0.3 + forestness(x, z) * 0.4 + 0.1), px = cx0 + rand() * CHUNK, pz = cz0 + rand() * CHUNK;
      if (rand() < q && !inLot(px, pz, 3) && ground(px, pz, 2) > 2.5) groups.push([px, pz, 4 + Math.floor(rand() * 6)]);
    }
    step('plan'); yield; t0 = performance.now();
    const woods = { trees: 0 };
    for (const c of centers) {
      woods.trees += (yield* pieces('woods', woodlandsSteps(kit, { centers: [c], keepClear: (x, z) => inLot(x, z, 1.5) || edge(x, z) < 1, leafMap, woodMaterial, leafMaterial }))).trees;
      yield;
    }
    const plants = yield* pieces('plants', plantsSteps(kit, { groups, pineMaterial, timberMaterial, reedMaterial,
      reeds: { tries: Math.round(PER_M2.reeds * AREA), ...area, where: (x, z) => ground(x, z, 4) > .48 } }));
    yield; t0 = performance.now();
    if (crowns.length) meadow.addTrees(crowns, [cx0 - 6, cz0 - 6, cx0 + CHUNK + 6, cz0 + CHUNK + 6]);
    step('meadow'); yield; t0 = performance.now();
    for (const z0 of [cz0, cz0 + CHUNK / 4, cz0 + CHUNK / 2, cz0 + CHUNK * 3 / 4]) {
      const blades = yield* pieces('grass', grassSteps(kit, { ...area, z0, h: CHUNK / 4, tries: Math.round(GRASS_TRIES_PER_M2 * AREA / 4), boundary: fade }));
      yield; t0 = performance.now(); tintGrass(blades, meadow);
      step('grass tint'); yield; t0 = performance.now();
    }
    yield* pieces('flowers', flowersSteps(chunk, meadow, ground, { seed: hash32(`flowers ${ci},${cj}`, seed), groups: Math.round(PER_M2.flowers * AREA), ...area, material: flowerMaterial }));
    yield;
    const rocks = yield* pieces('rocks', rocksSteps(kit, { fixed: [], material: stoneMaterial, segments: [12, 8], // a country stone is 30 px across at most; 24 x 16 cost 12 ms a chunk
      scatter: { tries: Math.round(PER_M2.rocks * AREA), ...area },
      skerries: { tries: Math.round(PER_M2.skerryTries * AREA), max: 6, ...area } }));
    chunk.visible = true;
    (stats.centerAt ||= []).push(...centers.map(c => [Math.round(c[0]), Math.round(c[1]), c[2], woods.trees]));
    stats.centers += centers.length; stats.groups += groups.length;
    stats.built++; stats.lastMs = ms; stats.maxMs = Math.max(stats.maxMs, ms);
    stats.woods += woods.trees; stats.pines += plants.pines; stats.stones += rocks.stones; stats.skerries += rocks.skerries;
    return chunk;
  }
  function drop(chunk) {
    group.remove(chunk);
    chunk.traverse(o => { o.geometry?.dispose(); if (o.material && !o.material.userData.keep) o.material.dispose(); });
  }
  const inside = (i, j) => (i + 1) * CHUNK > x0 && i * CHUNK < x1 && (j + 1) * CHUNK > z0 && j * CHUNK < z1;
  return {
    meadow, forest, stands, stats,
    hook(landMaterial) { hookMeadow(landMaterial, meadow); },
    // Work on missing chunks in view (nearest first) for at most `budgetMs` this frame; drop chunks well out of view.
    // `view` (optional, the frontier page's turning and wide cameras): the ground the screen shows as a box around the focus
    // { x0, x1, z0, z1 } (negative to positive offsets); the window grows to hold it plus a chunk. Without it, the fixed window.
    update(fx, fz, budgetMs = 3, view = null) {
      const wx0 = Math.min(-70 * FRAME, view ? view.x0 - CHUNK : 0), wx1 = Math.max(70 * FRAME, view ? view.x1 + CHUNK : 0), wz0 = Math.min(-60 * FRAME, view ? view.z0 - CHUNK : 0), wz1 = Math.max(40 * FRAME, view ? view.z1 + CHUNK : 0);
      const ci0 = Math.floor((fx + wx0) / CHUNK), ci1 = Math.floor((fx + wx1) / CHUNK), cj0 = Math.floor((fz + wz0) / CHUNK), cj1 = Math.floor((fz + wz1) / CHUNK);
      const want = [];
      for (let i = ci0; i <= ci1; i++) for (let j = cj0; j <= cj1; j++) if (inside(i, j) && !live.has(`${i},${j}`)) want.push([Math.hypot((i + 0.5) * CHUNK - fx, (j + 0.5) * CHUNK - fz), i, j]);
      want.sort((a, b) => a[0] - b[0]); todo = want.length;
      // After a jump (the focus moved a chunk or more since the last frame, or most of the view is missing) fill
      // faster: one slow frame beats seconds of bare ground. A steady pan at the wide framing uncovers a strip of
      // 12 to 16 chunks at the view's edge; those fill at the frame budget, nearest first.
      const jump = !lastF || Math.hypot(fx - lastF[0], fz - lastF[1]) > CHUNK || want.length > 60; lastF = [fx, fz];
      if (jump && want.length > 10) budgetMs = Math.max(budgetMs, 12);
      const t0 = performance.now();
      let built = 0, next = 0;
      while (performance.now() - t0 < budgetMs) {
        if (!job) { while (next < want.length && live.has(`${want[next][1]},${want[next][2]}`)) next++; if (next >= want.length) break; const [, i, j] = want[next++]; job = { key: `${i},${j}`, it: build(i, j) }; }
        const r = job.it.next();
        if (r.done) { live.set(job.key, r.value); job = null; built++; todo--; }
      }
      if (!jump) stats.panUpdateMs = Math.max(stats.panUpdateMs || 0, performance.now() - t0); // one frame's country work while panning
      for (const [k, c] of live) { const [i, j] = k.split(',').map(Number); if (i < ci0 - 2 || i > ci1 + 2 || j < cj0 - 2 || j > cj1 + 2) { drop(c); live.delete(k); } }
      return built;
    },
    // Build chunks in view now, nearest first: all of them (the checks) or until `maxMs` runs out (load, where
    // update finishes the far ones over the next frames).
    fill(fx, fz, maxMs = Infinity, view = null) { const t0 = performance.now(); let n = 0; while (performance.now() - t0 < maxMs && this.update(fx, fz, Math.min(1e9, maxMs - (performance.now() - t0)), view)) n++; return n; },
    // Chunks in view not built yet, as of the last update.
    get todo() { return todo + (job ? 1 : 0); },
    get count() { return live.size; },
    get pending() { return !!job; },
    dispose() { if (job) { job.it.return(); job = null; } for (const c of live.values()) drop(c); live.clear(); for (const m of shared) m.dispose(); meadow.fieldMap.dispose(); Object.values(art).forEach(t => t.dispose()); },
  };
}
