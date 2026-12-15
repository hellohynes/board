// The town page: one region at a time in 3D, a region switcher and an inset map (decision 6), sample data
// with a script, clicks that open the effort's card (decision 3). Loads only under /town.
import * as T from './vendor/three/three.module.js';
import { SETTINGS } from './config.js';
import { createSource, SOURCES } from './data/source.js';
import { layoutBoard, TILE_M, SITE_MID } from './engine/region.js';
import { terrainKey, WATER_LEVEL, regionNetwork } from './engine/terrain-gen.js';
import { createWorld, applyTownGrade, ZOOM } from './scene/world.js';
import { buildGround, loadTerrain, makeSampler } from './scene/ground.js';
import { makeKit, seeded } from './scene/kit/core.js';
import { createCountry } from './scene/country.js';
import { buildRegionPieces } from './scene/buildings.js';
import { createSmoke } from './scene/dressing.js';
import { createMovers } from './scene/movers.js';
import { createDeliveries, enterRegion } from './scene/deliveries.js';
import { describeSnapshot, applyUpdate, reuseLive, moverKey } from './scene/snapshot-update.js';
import { loadFigureKit, createFigures } from './scene/figures.js';
import { loadTreeKit, createTrees } from './scene/trees.js';
import { loadStorefronts, modelsForStages } from './scene/storefronts.js';
const storefrontNames = layout => modelsForStages([layout.seat.stage, ...layout.towns.map(t => t.stage)]);
import { createTelegram, createCue } from './scene/markers.js';
import { ClearanceAudit } from './scene/clearance.js';
import { createCardAdapter } from './cards.js';
import { createPanel } from './panel.js';

const $ = s => document.querySelector(s);
const canvas = $('#screen'), stateEl = $('#state'), tip = $('#tip'), logEl = $('#log'), statsEl = $('#stats');
const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)'), reduced = () => reducedQuery.matches;
const { renderer, scene, sun, cam } = createWorld(canvas);
const clock = { value: 0 }, viewport = { value: new T.Vector2(innerWidth, innerHeight) };
addEventListener('resize', () => viewport.value.set(innerWidth, innerHeight));
const logLines = [];
function log(text) { logLines.unshift(`${clock.value.toFixed(1).padStart(6)}s  ${text}`); logLines.length = Math.min(logLines.length, 60); logEl.textContent = logLines.join('\n'); }
const cards = createCardAdapter({ live: false, log, beforeLeave: () => S.regionId && writeView() });
const panel = createPanel({ snap: () => S.snap, cards, onClose: () => canvas.focus({ preventScroll: true }) });

const S = { source: null, snap: null, board: null, regionId: null, layout: null, built: null, live: null, update: null, deliveries: createDeliveries(), building: null, terrain: null, picks: [], telegrams: [], cues: [], fps: 0, frameTimes: null };
window.townReview = { S, cam, scene, renderer, cards, panel, clock, ready: false };

// ---- address: region and camera view live in the hash, so Back from a card returns to the same view
function readHash() { const p = new URLSearchParams(location.hash.slice(1)); return { r: p.get('r'), x: +p.get('x'), z: +p.get('z'), k: +p.get('k') }; }
let hashTimer = 0;
const writeView = () => { clearTimeout(hashTimer); history.replaceState(null, '', `${location.search}#r=${S.regionId}&x=${cam.focus.x.toFixed(1)}&z=${cam.focus.z.toFixed(1)}&k=${cam.k.toFixed(3)}`); };
function saveView() { clearTimeout(hashTimer); hashTimer = setTimeout(writeView, 250); }
cam.onChange(() => { if (S.regionId) saveView(); drawInsetView(); });

// ---- regions
function needsYou(regionLayout) { return regionLayout.towns.reduce((n, t) => n + [t.effort, ...t.subs].filter(e => (e.questions || 0) > 0 || e.state === 'needs-you').length, 0); }
function renderRegionButtons() {
  const nav = $('#regions'); nav.replaceChildren();
  for (const L of S.board.regions) {
    const r = S.snap.regions.find(x => x.id === L.region), n = needsYou(L), b = document.createElement('button');
    b.type = 'button'; b.dataset.region = L.region; b.setAttribute('aria-current', String(L.region === S.regionId));
    b.innerHTML = `<span>${r.name}</span><span class="count"${n ? '' : ' data-zero'} aria-label="${n} need you">${n}</span>`;
    b.onclick = () => openRegion(L.region);
    nav.append(b);
  }
}

// ---- build a region: terrain (cache or worker), ground, pieces, dressing, movers, markers
let buildSeq = 0;
async function openRegion(id, view) {
  const seq = ++buildSeq; panel.close();
  enterRegion(S.deliveries, id);
  S.regionId = id; renderRegionButtons();
  const layout = S.board.regions.find(r => r.region === id);
  stateEl.hidden = false; stateEl.textContent = 'Surveying the region…';
  const t0 = performance.now();
  const key = terrainKey(layout);
  const tModels = performance.now();
  const [{ terrain, source, ms }, figureKit, treeKit, storefrontKit] = await Promise.all([loadTerrain(layout, key), loadFigureKit(), loadTreeKit(), loadStorefronts(storefrontNames(layout)).then(k => (S.storefrontsMs = Math.round(performance.now() - tModels), k))]);
  S.storefrontKit = storefrontKit;
  S.figureKit = figureKit;
  if (seq !== buildSeq) return;
  const tTerrain = performance.now() - t0;
  disposeRegion();
  const group = new T.Group(); group.name = 'region:' + id; scene.add(group);
  const sampler = makeSampler(terrain);
  const kit = makeKit({ scene, parent: group, ground: sampler, rand: seeded(layout.seed >>> 0 || 1), waterY: WATER_LEVEL });
  const ground = buildGround(group, terrain, { sun, clock, kit });
  S.terrain = { key, terrain, ground, source, ms, group };
  buildPieces(layout);
  const audit = S.built.audit;
  const country = createCountry(group, layout, sampler, { audit, reserve: S.built.reserve, rect: ground.rect, clear: S.built.clear });
  country.hook(ground.land.material);
  S.terrain.country = country;
  // Stand trees: the asset agent's models near the view, cards baked from them at the far edge (scene/trees.js).
  for (const m of country.forest.meshes) m.visible = false;
  const tTrees = performance.now();
  S.terrain.trees = createTrees(group, treeKit, { renderer, scene, camera: cam.camera, stands: country.forest.trees });
  const treesMs = performance.now() - tTrees;
  // camera: clamp to the occupied sites plus one ring of open country, inset so the edge stays in view
  const b = layout.bounds, pad = footprintRadius() + 4;
  cam.setBounds({ x: [b.u[0] * TILE_M + pad, b.u[1] * TILE_M - pad], z: [b.v[0] * TILE_M + pad, b.v[1] * TILE_M - pad] });
  if (view && Number.isFinite(view.x) && view.x) { cam.setZoom(view.k || 1); cam.centerOn(view.x, view.z, 0); }
  else { const seat = layout.seat || layout.all?.[0], o = seat?.origin || [0, 0]; cam.setZoom(1); cam.centerOn(...plotView((o[0] + SITE_MID[0]) * TILE_M, (o[1] + SITE_MID[1]) * TILE_M), 0); } // the seat's whole plot
  S.terrain.trees.update(cam.focus.x, cam.focus.z, true);
  const tCountry = performance.now(); country.fill(cam.focus.x, cam.focus.z, 700); const countryMs = performance.now() - tCountry;
  let report = null; try { report = audit.finish(); } catch (err) { report = { error: err.message }; log('clearance: ' + err.message.slice(0, 300)); }
  S.terrain.clearance = report;
  applyTownGrade(scene, ground.water);
  drawInsetMap(); renderRegionButtons();
  const total = performance.now() - t0;
  S.load = { region: id, countryMs: Math.round(countryMs), countryChunks: country.count, terrainSource: source, terrainMs: Math.round(ms), terrainStepMs: Math.round(tTerrain), treesMs: Math.round(treesMs), totalMs: Math.round(total), genMs: terrain.timings };
  log(`region ${id}: terrain from ${source} in ${Math.round(ms)} ms; scene ready in ${Math.round(total)} ms`);
  stateEl.hidden = true;
  window.townReview.ready = true; window.townReview.load = S.load;
}
function disposeRegion() {
  if (S.built) disposePieces();
  disposeLive();
  if (S.terrain) { S.terrain.country?.dispose(); S.terrain.trees?.dispose(); scene.remove(S.terrain.group); S.terrain.group.traverse(o => { o.geometry?.dispose(); if (o.material && !o.material.userData?.keep) [o.material].flat().forEach(m => m.dispose()); }); S.terrain.ground.textures.forEach(t => t.dispose()); S.terrain = null; }
}
// Pieces (buildings, markers, movers) rebuild on every data change without touching the terrain.
function buildPieces(layout) {
  const audit = new ClearanceAudit(), cells = new Map(), C = 4;
  // Reservations for optional dressing: a coarse grid of boxes, so a tree or stone never lands in another solid.
  const reserve = (id, x, z, rx, rz, bottom, top, optional = false) => {
    const min = [x - rx, bottom, z - rz], max = [x + rx, top, z + rz], keys = [];
    for (let i = Math.floor(min[0] / C); i <= Math.floor(max[0] / C); i++) for (let j = Math.floor(min[2] / C); j <= Math.floor(max[2] / C); j++) keys.push(`${i},${j}`);
    if (optional && keys.some(k => (cells.get(k) || []).some(p => min.every((v, n) => p.max[n] > v - 0.002 && max[n] > p.min[n] - 0.002)))) return false;
    for (const k of keys) { if (!cells.has(k)) cells.set(k, []); cells.get(k).push({ min, max }); }
    audit.solid(id, id, min, max); return true;
  };
  const group = new T.Group(); group.name = 'pieces'; S.terrain.group.add(group);
  const g = S.terrain.ground.ground; g.routes = S.terrain.terrain.routes; // road levels, for the bridges' spans
  const out = buildRegionPieces(group, layout, S.snap, g, { solid(id, asm, min, max) { audit.solid(id, asm, min, max); const keys = []; for (let i = Math.floor(min[0] / C); i <= Math.floor(max[0] / C); i++) for (let j = Math.floor(min[2] / C); j <= Math.floor(max[2] / C); j++) keys.push(`${i},${j}`); for (const k of keys) { if (!cells.has(k)) cells.set(k, []); cells.get(k).push({ min, max }); } }, bearing: (...a) => audit.bearing(...a) }, S.storefrontKit);
  const layer = $('#markers');
  const telegrams = out.telegraphs.map(m => createTelegram({ scene, camera: cam.camera, layer, effort: m.effort, point: m.point, onOpen: (e, ev) => openTarget(e, ev, { question: true }) }));
  const cues = out.cues.map(c => createCue(group, c.kind, c.at, viewport));
  const smoke = createSmoke(group, out.smoke);
  // Figures and movers outlive a pieces rebuild while what they read from the pieces is unchanged, so a message's trip
  // in flight is not cancelled and started again by an unrelated snapshot.
  const { movers, figures, group: liveGroup } = ensureLive(layout, out, g);
  group.add(liveGroup);
  movers.syncRuns(S.snap.runs); movers.syncMessages(S.snap.messages);
  S.built = { layout, group, picks: out.picks, telegrams, cues, smoke, movers, audit, reserve, lamps: out.lamps, fences: out.fences, clear: out.clear, bridges: out.bridges, bufferStops: out.bufferStops, figures, stations: out.stations, walks: out.walks, props: out.props };
  S.layout = layout; S.update = describeSnapshot(layout, S.snap, S.terrain.key);
  window.townReview.storefronts = out.storefronts && { count: out.storefronts.count, drawCalls: out.storefronts.drawCalls, ms: S.storefrontsMs, placements: out.storefronts.placements, misses: out.storefronts.misses, standIns: out.storefronts.standIns }; window.townReview.walks = { walks: out.walks, steps: out.steps, picks: out.picks }; window.townReview.rail = { ...out.rail, levels: out.levels, bufferStops: out.bufferStops, switches: out.switches, bridges: out.bridges, ground: g }; window.townReview.telegrams = telegrams; window.townReview.picks = out.picks; window.townReview.fences = out.fences; window.townReview.movers = movers; window.townReview.figures = figures;
}
function ensureLive(layout, out, g) {
  return (S.live = reuseLive(S.live, moverKey(layout, out), sig => makeLive(sig, layout, out, g), l => destroyLive(l)));
}
function makeLive(sig, layout, out, g) {
  const group = new T.Group(); group.name = 'live'; // hangs under the pieces group while they stand, so it is drawn and measured as before
  const figures = createFigures(group, S.figureKit, { camera: cam.camera, reduced });
  const movers = createMovers(group, layout, g, { reduced, log, figures, deliveries: S.deliveries, standers: out.standers, stations: out.stations, walks: out.walks, steps: out.steps, depots: out.rail?.depots, picks: out.picks, townsfolkPerTown: SETTINGS.townsfolkPerTown });
  return { sig, group, figures, movers };
}
function destroyLive(l) { l.movers.dispose(); l.figures.dispose(); l.group.parent?.remove(l.group); }
function disposeLive() { if (S.live) destroyLive(S.live); S.live = null; }
function disposePieces() {
  for (const t of S.built.telegrams) t.dispose();
  for (const c of S.built.cues) c.dispose();
  S.live?.group.removeFromParent(); // the movers' group is not the pieces' to dispose
  S.built.group.parent?.remove(S.built.group);
  S.built.group.traverse(o => { o.geometry?.dispose(); if (o.material && !o.material.userData?.keep) [o.material].flat().forEach(m => m.dispose()); });
  S.built = null;
}
// A data change (planUpdate): rebuild the region only when the terrain's shape changed (new lots, new roads), the
// pieces when something they read changed, and only update the markers when just question counts moved. An explicit
// replay (step.reset) clears the delivered-message ledger; nothing else does.
async function applySnapshot(snap, step) {
  const prevLayout = S.layout;
  S.snap = snap; S.board = layoutBoard(snap);
  renderRegionButtons();
  if (!S.terrain) return;
  const layout = S.board.regions.find(r => r.region === S.regionId);
  if (prevLayout) warnMoves(prevLayout, layout);
  await applyUpdate({ prev: S.update, next: describeSnapshot(layout, snap, terrainKey(layout)), step, deliveries: S.deliveries, regionId: S.regionId }, {
    resetLive: disposeLive,
    openRegion: () => openRegion(S.regionId, { x: cam.focus.x, z: cam.focus.z, k: cam.k }),
    async rebuildPieces() { S.storefrontKit = await loadStorefronts(storefrontNames(layout)); disposePieces(); buildPieces(layout); applyTownGrade(scene, S.terrain.ground.water); }, // storefronts: cached; loads only a stage new to this region
    updateMarkers() { const byId = new Map(snap.efforts.map(e => [e.id, e])); for (const t of S.built.telegrams) { const e = byId.get(t.effortId); if (e) t.setEffort(e); } S.layout = S.built.layout = layout; },
    sync() { S.built.movers.syncRuns(snap.runs); S.built.movers.syncMessages(snap.messages); }, // each message starts one trip, however often a snapshot arrives
  });
  // A refresh sends the scheduled train, at most once per scheduledTrainGapS (decision M2).
  if (step && step.set && step.set.some(s => s[0] === 'refresh')) {
    if (S.lastTrainAt == null || clock.value - S.lastTrainAt >= SETTINGS.scheduledTrainGapS) { S.lastTrainAt = clock.value; S.built.movers.scheduledTrain(); }
    else log('refresh: a scheduled train ran recently, so this one waits');
  }
  drawInsetMap();
}
// The lot rule promises no building moves; warn in the console if a refresh would move one.
function warnMoves(a, b) {
  const where = L => { const m = new Map(); for (const t of L.towns) { m.set(t.id, t.origin.join()); for (const u of [...t.units, ...t.overflow]) for (const id of u.efforts) m.set(id + '@', `${t.origin.join()}:${u.kind === 'block' ? 'block' : u.u.join()}`); } return m; };
  const A = where(a), B = where(b); let moved = 0;
  for (const [k, v] of A) if (B.has(k) && B.get(k) !== v && !B.get(k).endsWith(':block')) { moved++; console.warn('town: moved', k, v, '->', B.get(k)); }
  if (moved) log(`warning: ${moved} buildings moved`);
}

// The farthest ground point the screen can show from the focus, at the widest zoom: the camera keeps its
// focus this far inside the region, so the generated ground's edge never comes into view.
function footprintRadius() {
  const k = cam.k; cam.setZoom(ZOOM[0]);
  const ray = new T.Raycaster(), plane = new T.Plane(new T.Vector3(0, 1, 0), -cam.focus.y), p = new T.Vector3(); let r = 0;
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ray.setFromCamera({ x: sx, y: sy }, cam.camera); if (ray.ray.intersectPlane(plane, p)) r = Math.max(r, Math.abs(p.x - cam.focus.x), Math.abs(p.z - cam.focus.z)); }
  cam.setZoom(k);
  return r;
}
addEventListener('resize', () => { if (S.layout) { const b = S.layout.bounds, pad = footprintRadius() + 4; cam.setBounds({ x: [b.u[0] * TILE_M + pad, b.u[1] * TILE_M - pad], z: [b.v[0] * TILE_M + pad, b.v[1] * TILE_M - pad] }); } });

// ---- inset map: the region's ground, one dot per town, the camera's footprint; click to go there
const inset = $('#inset-map'), ictx = inset.getContext('2d'); let insetBase = null;
function insetXY(x, z) { const L = S.layout, b = L.bounds, sx = (b.u[1] - b.u[0]) * TILE_M, sz = (b.v[1] - b.v[0]) * TILE_M, s = Math.min(200 / sx, 200 / sz); return [(x - b.u[0] * TILE_M) * s + (200 - sx * s) / 2, (z - b.v[0] * TILE_M) * s + (200 - sz * s) / 2, s]; }
function drawInsetMap() {
  if (!S.terrain || !S.layout) return;
  const t = S.terrain.terrain, c = document.createElement('canvas'); c.width = c.height = 200; const x = c.getContext('2d');
  const img = x.createImageData(200, 200);
  for (let j = 0; j < 200; j++) for (let i = 0; i < 200; i++) {
    const [wx, wz] = [t.x0 + (i + 0.5) / 200 * (t.x1 - t.x0), t.z0 + (j + 0.5) / 200 * (t.z1 - t.z0)];
    const ti = Math.min(t.tex - 1, Math.floor((wx - t.x0) / (t.x1 - t.x0) * t.tex)), tj = Math.min(t.tex - 1, Math.floor((wz - t.z0) / (t.z1 - t.z0) * t.tex)), p = (tj * t.tex + ti) * 4, q = (j * 200 + i) * 4;
    const wet = t.fields[p] > 128 + 2, road = t.landA[p + 1] < 128 + 8, hill = t.landA[p + 3] / 255 * 32 - 2, k = Math.max(0, Math.min(1, (hill - 2) / 8));
    const c = wet ? [40, 82, 98] : road ? [150, 128, 92] : [92 + 40 * k, 112 + 20 * k, 66 + 50 * k]; img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2]; img.data[q + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  for (const tw of S.layout.all) {
    const [px, pz] = insetXY((tw.origin[0] + SITE_MID[0]) * TILE_M, (tw.origin[1] + SITE_MID[1]) * TILE_M);
    const efforts = tw.kind === 'seat' ? [] : [tw.effort, ...tw.subs], need = efforts.some(e => (e.questions || 0) > 0);
    x.beginPath(); x.arc(px, pz, tw.kind === 'seat' ? 5 : tw.kind === 'town' ? 4.2 : 3, 0, 6.283);
    x.fillStyle = need ? '#fa4b15' : tw.look === 'ghost' ? '#9a978d' : tw.kind === 'seat' ? '#332f23' : '#f4f1e2'; x.fill(); x.lineWidth = 1; x.strokeStyle = '#332f23'; x.stroke();
  }
  insetBase = c; drawInsetView();
}
function drawInsetView() {
  if (!insetBase) return;
  ictx.drawImage(insetBase, 0, 0);
  // The ground footprint of the screen: four corners cast onto the plane y = 0.
  const ray = new T.Raycaster(), plane = new T.Plane(new T.Vector3(0, 1, 0), 0), p = new T.Vector3();
  ictx.beginPath();
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], k) => { ray.setFromCamera({ x: sx, y: sy }, cam.camera); if (!ray.ray.intersectPlane(plane, p)) p.copy(cam.focus); const [ix, iz] = insetXY(p.x, p.z); k ? ictx.lineTo(ix, iz) : ictx.moveTo(ix, iz); });
  ictx.closePath(); ictx.strokeStyle = '#332f23'; ictx.lineWidth = 1.5; ictx.stroke();
}
inset.addEventListener('click', e => {
  if (!S.layout) return;
  const r = inset.getBoundingClientRect(), mx = (e.clientX - r.left) * 200 / r.width, my = (e.clientY - r.top) * 200 / r.height;
  let best = null;
  for (const tw of S.layout.all) { const cx = (tw.origin[0] + SITE_MID[0]) * TILE_M, cz = (tw.origin[1] + SITE_MID[1]) * TILE_M, [px, pz] = insetXY(cx, cz), d = Math.hypot(px - mx, pz - my); if (!best || d < best.d) best = { d, cx, cz }; }
  const [, , s] = insetXY(0, 0), b = S.layout.bounds;
  const target = best && best.d < 10 ? plotView(best.cx, best.cz) : [b.u[0] * TILE_M + (mx - (200 - (b.u[1] - b.u[0]) * TILE_M * s) / 2) / s, b.v[0] * TILE_M + (my - (200 - (b.v[1] - b.v[0]) * TILE_M * s) / 2) / s];
  glideTo(target[0], target[1]);
});
let glide = null;
// Where to aim to frame a plot centered at (x, z): perspective draws a plot's near half larger, so the aim moves
// toward the camera by 6% of its distance and the plot sits centered on screen.
// The focus that centers the site's plot (28 x 31 tiles, 56 x 62 m) around (x, z) on screen, measured from its projected corners at their
// ground height (hills behind a plot lift its back corner), so the whole plot fits with country around it.
function plotView(x, z) {
  const f0 = cam.focus.clone(), g = S.terrain?.ground?.ground || (() => 0), hu = SITE_MID[0] * TILE_M, hv = SITE_MID[1] * TILE_M, c = cam.camera, v = new T.Vector3();
  cam.centerOn(x, z, 0);
  for (let pass = 0; pass < 3; pass++) {
    c.updateMatrixWorld();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const px = x + dx * hu, pz = z + dz * hv; v.set(px, g(px, pz), pz).project(c); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    cam.pan(-(x0 + x1) / 4 * innerWidth, (y0 + y1) / 4 * innerHeight);
  }
  const out = [cam.focus.x, cam.focus.z]; cam.centerOn(f0.x, f0.z, f0.y); return out;
}
function glideTo(x, z) { if (reduced()) { cam.centerOn(x, z, 0); return; } glide = { from: [cam.focus.x, cam.focus.z], to: [x, z], t: 0 }; }

// ---- picking: a ray against each lot's box, the hit area larger than the building (round 5 item 7): the box grows
// by PICK_PAD meters around and above, and a click that still misses tries a ring of rays PICK_RING_PX out.
const ray = new T.Raycaster(), PICK_PAD = 0.75, PICK_RING_PX = 10;
// All boxes the ray meets, grown by pad, nearest first.
function rayHits(cx, cy, pad) {
  ray.setFromCamera({ x: cx / innerWidth * 2 - 1, y: -(cy / innerHeight) * 2 + 1 }, cam.camera);
  const hits = [], box = new T.Box3(), hit = new T.Vector3();
  for (const p of S.built.picks) { box.min.set(p.box[0] - pad, p.box[1], p.box[2] - pad); box.max.set(p.box[3] + pad, p.box[4] + pad * 0.8, p.box[5] + pad); if (ray.ray.intersectBox(box, hit)) hits.push({ d: hit.distanceTo(ray.ray.origin), p }); }
  return hits.sort((a, b) => a.d - b.d);
}
// Screen distance from the pointer to a building's outline: the convex hull of its box's eight projected corners.
function outlineGap(p, cx, cy) {
  const v = new T.Vector3(), pts = [];
  for (const i of [0, 3]) for (const j of [1, 4]) for (const k of [2, 5]) { v.set(p.box[i], p.box[j], p.box[k]).project(cam.camera); pts.push([(v.x + 1) * innerWidth / 2, (1 - v.y) * innerHeight / 2]); }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], hi = [];
  for (const q of pts) { while (lo.length > 1 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); }
  for (const q of pts.slice().reverse()) { while (hi.length > 1 && cross(hi.at(-2), hi.at(-1), q) <= 0) hi.pop(); hi.push(q); }
  const hull = lo.slice(0, -1).concat(hi.slice(0, -1));
  let d = Infinity;
  for (let i = 0; i < hull.length; i++) { const a = hull[i], b = hull[(i + 1) % hull.length], ex = b[0] - a[0], ey = b[1] - a[1], t = Math.max(0, Math.min(1, ((cx - a[0]) * ex + (cy - a[1]) * ey) / (ex * ex + ey * ey || 1))); d = Math.min(d, Math.hypot(cx - a[0] - t * ex, cy - a[1] - t * ey)); }
  return d;
}
// On the building itself, the nearest one wins; in the margin around buildings, the one whose outline is nearest.
function pickAt(cx, cy, { pad = PICK_PAD, ring = PICK_RING_PX } = {}) {
  if (!S.built) return null;
  const direct = rayHits(cx, cy, 0); if (direct.length) return direct[0].p;
  const near = new Set(rayHits(cx, cy, pad).map(h => h.p));
  if (ring) for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; for (const h of rayHits(cx + Math.cos(a) * ring, cy + Math.sin(a) * ring, pad)) near.add(h.p); }
  let best = null, gap = Infinity; for (const p of near) { const g = outlineGap(p, cx, cy); if (g < gap) { gap = g; best = p; } }
  return best;
}
window.townReview.pickAt = pickAt;
const effortById = id => S.snap.efforts.find(e => e.id === id);
function describe(p) {
  if (p.digging) return `<strong>Unregistered digging</strong><br>branch ${p.digging} has no effort`;
  if (p.institution) return `<strong>${p.institution.replace('-', ' ')}</strong>${p.detail.length ? '<br>' + p.detail.slice(0, 6).join('<br>') : ''}`;
  const es = p.efforts.map(effortById).filter(Boolean); if (!es.length) return null;
  if (es.length > 1) return `<strong>Brick block</strong><br>${es.map(e => e.name).join('<br>')}`;
  const e = es[0], town = S.layout.towns.find(t => t.id === p.town);
  return `<strong>${e.name}</strong><br>${e.state}${e.state === 'closed' ? (e.everShipped ? ', shipped' : ', not shipped') : ''} · ${e.mergedPrs || 0} merged PRs${e.parentId ? `<br>part of ${town?.effort.name}` : town ? `<br>${town.kind}${town.kind === 'town' ? ', ' + town.stage.replace('-', ' ') : ''}` : ''}`;
}
let down = null;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); glide = null; });
canvas.addEventListener('pointermove', e => {
  if (down) { const dx = e.clientX - down.x, dy = e.clientY - down.y; down.moved += Math.abs(dx) + Math.abs(dy); cam.pan(dx, dy); down.x = e.clientX; down.y = e.clientY; tip.hidden = true; return; }
  const p = pickAt(e.clientX, e.clientY), html = p && describe(p);
  canvas.classList.toggle('over-target', !!(p && p.efforts.length));
  tip.hidden = !html; if (html) { tip.innerHTML = html; tip.style.left = e.clientX + 14 + 'px'; tip.style.top = e.clientY + 14 + 'px'; }
});
// One click opens the details panel; Cmd or Ctrl click, or a middle click, opens the card in a new tab.
function openTarget(e, ev, { question = false, others = [] } = {}) {
  if (ev && (ev.metaKey || ev.ctrlKey || ev.button === 1)) return cards.open(e, ev, question ? 'decision' : 'effort');
  tip.hidden = true; panel.open(e, { question, others }); return { panel: e.id };
}
function clickAt(x, y, ev) {
  const p = pickAt(x, y), es = p ? p.efforts.map(effortById).filter(Boolean) : [];
  if (!es.length) { if (!(ev && (ev.metaKey || ev.ctrlKey || ev.button === 1))) panel.close(); return null; }
  return openTarget(es[0], ev, { others: es.slice(1) });
}
canvas.addEventListener('pointerup', e => { const d = down; down = null; if (d && d.moved < 6 && e.button === 0) clickAt(e.clientX, e.clientY, e); });
canvas.addEventListener('auxclick', e => { if (e.button === 1) clickAt(e.clientX, e.clientY, e); });
canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
canvas.addEventListener('wheel', e => { e.preventDefault(); cam.zoomBy(Math.exp(-Math.max(-150, Math.min(150, e.deltaY)) * 0.0014)); }, { passive: false });
addEventListener('keydown', e => {
  if (e.key === 'Escape' && !panel.el.hidden) { e.preventDefault(); panel.close(); return; }
  if (e.key === 'd' && !e.metaKey && !e.ctrlKey && !e.altKey && document.activeElement?.tagName !== 'SELECT') { $('#debug').hidden = !$('#debug').hidden; return; }
  const off = { ArrowLeft: [36, 0], ArrowRight: [-36, 0], ArrowUp: [0, 36], ArrowDown: [0, -36] }[e.key];
  if (off && (document.activeElement === canvas || document.activeElement === document.body)) { e.preventDefault(); cam.pan(...off); }
});
document.addEventListener('visibilitychange', () => { last = performance.now(); });

// ---- data source: sample only in this phase
const sel = $('#source');
for (const s of SOURCES) { const o = document.createElement('option'); o.value = s.id; o.textContent = s.label; o.disabled = !s.enabled; sel.appendChild(o); }
sel.value = SETTINGS.dataSource;
$('#replay').onclick = () => { if (S.source?.kind === 'sample') { log('script started'); S.source.replay(); } };

// ---- frame loop
let last = performance.now(), frames = 0, fpsAt = last;
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now; clock.value += dt;
  if (S.frameTimes) S.frameTimes.push(dt * 1000);
  if (glide) { glide.t = Math.min(1, glide.t + dt / 0.45); const k = glide.t * glide.t * (3 - 2 * glide.t); cam.centerOn(glide.from[0] + (glide.to[0] - glide.from[0]) * k, glide.from[1] + (glide.to[1] - glide.from[1]) * k, 0); if (glide.t >= 1) glide = null; }
  if (S.built) {
    S.built.movers.step(dt, clock.value); S.built.figures.update(dt);
    const t = now / 1000; for (const tg of S.built.telegrams) tg.update(t);
    S.built.smoke.update(clock.value, reduced());
  }
  if (S.terrain?.country) { S.terrain.country.update(cam.focus.x, cam.focus.z, 2); S.terrain.trees.update(cam.focus.x, cam.focus.z); }
  renderer.render(scene, cam.camera);
  frames++; if (now - fpsAt > 1000) { S.fps = frames; frames = 0; fpsAt = now; renderStats(); }
}
function renderStats() {
  if ($('#debug').hidden || !S.terrain) return;
  const info = renderer.info.render, d = S.terrain.country.stats, fc = S.terrain.country.forest.counts, tr = S.built?.movers.traffic.stats, c = S.built?.movers.counts();
  statsEl.textContent = [
    `fps ${S.fps} · draw calls ${info.calls} · triangles ${(info.triangles / 1000).toFixed(0)}k · pixel ratio ${renderer.getPixelRatio().toFixed(2)}`,
    `region ${S.regionId}: terrain from ${S.load?.terrainSource} ${S.load?.terrainMs} ms (generation ${S.load?.genMs?.totalMs} ms) · scene ready ${S.load?.totalMs} ms`,
    `towns ${S.layout.towns.length} · trails ${S.layout.network.trails.length} · roads ${S.layout.network.roads.length} · rails ${S.layout.network.rails.length} · bridges ${S.built?.bridges.length} · fords ${regionNetwork(S.layout).crossings.filter(c => c.kind === 'ford').length}`,
    `clearance ${JSON.stringify(S.terrain.clearance)}`,
    `stands ${Object.entries(fc).map(([k, v]) => k + ' ' + v).join(', ')} · grove trees ${d.woods} · pines ${d.pines} · stones ${d.stones} · skerries ${d.skerries} · chunks ${S.terrain.country.count} (last ${d.lastMs.toFixed(0)} ms, max ${d.maxMs.toFixed(0)} ms)`,
    c ? `movers ${c.moving} moving, ${c.standing} standing, ${c.folk} townsfolk · shared cells ${tr.sharedCells} · longest wait ${tr.maxBlockedS.toFixed(1)} s` : '',
    `zoom ${cam.k.toFixed(3)} (${cam.distance.toFixed(1)} m) · focus ${cam.focus.x.toFixed(1)}, ${cam.focus.z.toFixed(1)} · water level ${WATER_LEVEL} m`,
  ].join('\n');
}

(async () => {
  try {
    const src = createSource(SETTINGS.dataSource);
    S.source = src; S.snap = await src.load(); S.board = layoutBoard(S.snap);
    src.subscribe((snap, step) => { applySnapshot(snap, step).catch(err => log('update failed: ' + err.message)); if (step?.note) log('▸ ' + step.note); });
    const h = readHash(), first = S.board.regions.find(r => r.region === h.r) ? h.r : S.board.regions[0].region;
    await openRegion(first, h.r === first ? h : null);
    requestAnimationFrame(frame);
  } catch (err) { stateEl.hidden = false; stateEl.textContent = 'The town could not start: ' + err.message; console.error(err); }
})();
