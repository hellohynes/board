// The frontier town sample (/town/frontier.html, slice 1: layout). One planned town on its own site, laid out in the
// brief's order (land and drainage, rail, roads, lots; engine/frontier/plan.js), drawn with the shared ground,
// country, rail and bridge code and the verified model package (town/assets/packs/<active>). Today's /town is
// untouched. Views: the town at today's camera distance (default), #diag=1 (centerlines, curvature, corridors,
// footprints, clearance), #overview=1 (the whole site from above, for layout review).
import * as T from '../../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../../vendor/three/BufferGeometryUtils.js';
import { terrainKey, WATER_LEVEL } from '../../engine/terrain-gen.js';
import { planFrontier, frontierLayout, FRONTIER_VERSION } from '../../engine/frontier/plan.js';
import { planD3, D3_VERSION } from '../../engine/frontier/plan-d3.js';
import { panLimits } from '../../engine/frontier/pan-limits.js';
import { pickTheme, THEME_KEY } from '../../engine/frontier/themes/index.js';
import { createWorld, applyTownGrade, ZOOM } from '../world.js';
import { MIN_ZOOM, stepYaw, dragYaw } from '../orbit.js';
import { buildGround, loadTerrain, makeSampler } from '../ground.js';
import { makeKit, seeded } from '../kit/core.js';
import { createCountry } from '../country.js';
import { buildRegionPieces } from '../buildings.js';
import { loadStorefronts, drawStorefronts } from '../storefronts.js';
import { townLoader } from '../figures.js';
import { makeWalkFill, makeBrickFill } from '../../engine/frontier/boardwalk.js';
import { loadTreeKit, createTrees } from '../trees.js';
import { ClearanceAudit } from '../clearance.js';
import { drawDiag } from './diag.js';
import { roadMaps } from '../../engine/frontier/paving.js';
import { denverSite, denverLayout } from '../../engine/frontier/denver-site.js';
import { placeTown } from '../../engine/frontier/denver-place.js';
import { drawDenver } from './denver-draw.js';
import { loadTown } from '../../efforts.js';
import { createPanel } from '../../panel.js';

const $ = s => document.querySelector(s);
const canvas = $('#screen'), stateEl = $('#state'), tip = $('#tip'), logEl = $('#log'), statsEl = $('#stats');
// the camera here turns about its focus and zooms out to fit a whole town (orbit.js); /town's camera does neither
const { renderer, scene, sun, cam } = createWorld(canvas, { orbit: true, zoomMin: MIN_ZOOM });
const clock = { value: 0 };
const logLines = [];
function log(text) { logLines.unshift(`${clock.value.toFixed(1).padStart(6)}s  ${text}`); logLines.length = Math.min(logLines.length, 60); logEl.textContent = logLines.join('\n'); }
const S = { plan: null, layout: null, terrain: null, built: null, frameTimes: null, fps: 0 };
window.townReview = { S, cam, scene, renderer, clock, ready: false, frontier: true };
const hashOpts = () => new URLSearchParams(location.hash.slice(1));
// #layout=d3 shows the terminal layout (station 80 m south, graybox stand-ins); #layout=denver the Denver street plan on it, with the
// board's real efforts as buildings. Without one the page takes the layout its HTML asks for (data-layout on <html>), else today's frontier town.
const DEFAULT_LAYOUT = document.documentElement.dataset.layout || 'frontier';
const layoutOf = () => { const l = hashOpts().get('layout'); return l === 'd3' || l === 'denver' || l === 'frontier' ? l : DEFAULT_LAYOUT; };
const LAYOUT = layoutOf(), DENVER = LAYOUT === 'denver', D3LIKE = LAYOUT === 'd3' || DENVER;
const D3_FRAME = [-9, 126];
const DENVER_FRAME = [-70, 30], DENVER_ZOOM = 0.3;                  // the downtown blocks, the square and the station end on one screen
// the theme: #theme= first, then the one remembered in this browser (Denver is the only one for now)
const THEME = (() => { let stored = null; try { stored = localStorage.getItem(THEME_KEY); } catch { /* private mode */ } const t = pickTheme(location.hash, stored); if (t.remember) try { localStorage.setItem(THEME_KEY, t.theme.id); } catch { /* private mode: this visit only */ } return t; })();
const themeChanged = () => { const asked = hashOpts().get('theme'); return asked !== null && asked !== THEME.theme.id && asked !== THEME.unknown; };
// the view links keep the layout, so a click in D3 does not drop back to today's town
if (LAYOUT !== DEFAULT_LAYOUT) for (const a of document.querySelectorAll('#views a[data-view]')) a.setAttribute('href', `#layout=${LAYOUT}${a.hash.slice(1) ? '&' + a.hash.slice(1) : ''}`);

// ---- f9: a building's stage is recorded once, when it first appears, and kept across reloads and reopenings. The
// ledger lives in this browser's storage; #reset-ledger=1 clears it (the checks use it to start clean).
const LEDGER = 'town.frontier.stageAtBuild.v1';
function readLedger() {
  if (hashOpts().get('reset-ledger') === '1') localStorage.removeItem(LEDGER);
  try { return JSON.parse(localStorage.getItem(LEDGER)) || {}; } catch { return {}; }
}
function recordStages(ledger, plan) {
  let added = 0;
  for (const b of plan.buildings) if (b.effort && b.stageAtBuild && !ledger[b.effort]) { ledger[b.effort] = { stage: b.stageAtBuild, firstSeen: b.firstSeen, recordedAt: new Date().toISOString() }; added++; }
  if (added) try { localStorage.setItem(LEDGER, JSON.stringify(ledger)); } catch { /* private mode: the stage holds for this visit only */ }
  return added;
}

// The model file for a package id: the capability file names its manifest (foundry-railroad-town is foundry).
const fileOf = (caps, id) => (caps[id]?.manifest || `${id}.model.json`).replace(/\.model\.json$/, '');

async function start() {
  const t0 = performance.now();
  const active = await fetch('./assets/packs/active.json').then(r => { if (!r.ok) throw new Error('no verified model package: run themes/town/tools/sync-pack.mjs'); return r.json(); });
  const PACK = new URL(`../../assets/packs/${active.version}/`, import.meta.url).href;
  const [snap, capFile] = await Promise.all([fetch('./data/sample.json').then(r => r.json()), fetch(`${PACK}asset-capabilities.json`).then(r => r.json())]);
  const caps = capFile.assets, ledger = readLedger(), recorded = Object.fromEntries(Object.entries(ledger).map(([k, v]) => [k, v.stage]));
  // #walk=2m draws the deck-free brick blocks with the pack's optional 2 m walk (-2m block, panel and step) instead of the default 1.8 m
  const planArgs = { snap, caps, recorded, brickDepth: hashOpts().get('walk') === '2m' ? 2 : 1.8 };
  const plan = D3LIKE ? planD3(planArgs) : planFrontier(planArgs), layout = frontierLayout(plan);
  const added = recordStages(ledger, plan);
  S.plan = plan; S.layout = layout; S.pack = { version: active.version, sha256: active.sha256 }; S.ledger = ledger;
  log(`plan ${plan.version}: ${plan.buildings.length} buildings, ${plan.empty.length} surveyed lots; ledger ${Object.keys(ledger).length} (${added} new)`);

  // terrain: generated in a worker that plans the sample again (the plan's built ground cannot be posted)
  const key = `${terrainKey(layout)}:${D3LIKE ? D3_VERSION : FRONTIER_VERSION}`;
  const models = [...new Set(plan.buildings.filter(b => b.model).map(b => b.model)
    .concat(plan.walks.modules.map(m => m.model), ...new Set((plan.walks.panels || []).map(p => p.model)), ['survey-tripod', 'hitch-trough', 'draft-horse', 'passenger', 'porter', 'worker']))];
  const tModels = performance.now();
  const loadGlb = file => fetch(`${PACK}${file}`).then(r => { if (!r.ok) throw new Error(`${file}: ${r.status}`); return r.arrayBuffer(); }).then(buf => townLoader().parseAsync(buf, PACK)).then(g => g.scene);
  const [{ terrain, source, ms }, treeKit, kitModels, walkTemplate, brickTemplate] = await Promise.all([
    loadTerrain(layout, key, { workerUrl: new URL('./worker.js', import.meta.url).href, message: { plan: { snap, caps, recorded }, layout: D3LIKE ? 'd3' : LAYOUT } }),
    loadTreeKit(),
    loadStorefronts(models.map(m => fileOf(caps, m)), PACK).then(k => (S.modelsMs = Math.round(performance.now() - tModels), k)),
    // the pack's straight walk, as loaded (its own materials): makeWalkFill cuts the infill boards from them
    plan.walks.fills.some(f => !f.brick) ? loadGlb('walk-straight.glb') : null,
    // the pack's brick panel, as loaded: makeBrickFill cuts the gap fills beside a brick walk from its materials
    plan.walks.fills.some(f => f.brick) ? loadGlb(`${plan.walks.panels[0].model}.glb`) : null,
  ]);
  const group = new T.Group(); group.name = 'frontier'; scene.add(group);
  const sampler = makeSampler(terrain);
  const kit = makeKit({ scene, parent: group, ground: sampler, rand: seeded(plan.seed >>> 0 || 1), waterY: WATER_LEVEL });
  // the built-up ground: packed dirt inside the town's core rects (grass at the edge), and the streets' own surface from the pack's road
  // textures (24 x 12 m and 12 x 12 m repeats, roads.json): cobblestone at the city stage, packed dirt before, each with its normal map (Denver keeps the plain ground)
  const street = D3LIKE ? null : await streetStyle(PACK, capFile.roadIndex, plan, hashOpts().get('street'));
  const style = D3LIKE ? undefined : { street, coreAmt: { camp: 0.45, 'railroad-town': 0.8, city: 0.95 }[plan.stage] ?? 0, core: plan.core };
  const ground = buildGround(group, terrain, { sun, clock, kit, style });
  S.terrain = { key, terrain, ground, source, ms, group };

  // rail, bridges, level crossings and switch stands: the shared pieces code, with no towns of its own
  const audit = new ClearanceAudit();
  const pieces = new T.Group(); pieces.name = 'pieces'; group.add(pieces);
  const g = ground.ground; g.routes = terrain.routes;
  const out = buildRegionPieces(pieces, layout, { ...snap, efforts: [], runs: [], agents: [], branches: [] }, g, audit, {});
  const placed = placeModels(group, plan, caps, kitModels, g, audit, walkTemplate, brickTemplate);
  for (const b of plan.buildings) if (b.kind === 'graybox') placed.boxes.push(b.rect);   // dressing keeps off the stand-ins too
  S.built = { out, placed, audit };
  // Denver: the street plan on this site, the board's efforts as buildings on it, the panel a click opens. Dressing keeps off all of it.
  const denver = DENVER ? await buildDenverTown({ plan, terrain, capFile, snap, group, ground: g }) : null;
  if (denver) { placed.boxes.push(...denver.boxes); S.denver = denver; }
  // Reservations for optional dressing on a coarse grid (as on /town): a tree or stone never lands in another solid.
  const cells = new Map(), C = 4;
  for (const b of placed.boxes) for (let i = Math.floor(b[0] / C); i <= Math.floor(b[2] / C); i++) for (let j = Math.floor(b[1] / C); j <= Math.floor(b[3] / C); j++) { const k = `${i},${j}`; if (!cells.has(k)) cells.set(k, []); cells.get(k).push({ min: [b[0], -99, b[1]], max: [b[2], 99, b[3]] }); }
  const reserve = (id, x, z, rx, rz, bottom, top, optional = false) => {
    const min = [x - rx, bottom, z - rz], max = [x + rx, top, z + rz], keys = [];
    for (let i = Math.floor(min[0] / C); i <= Math.floor(max[0] / C); i++) for (let j = Math.floor(min[2] / C); j <= Math.floor(max[2] / C); j++) keys.push(`${i},${j}`);
    if (optional && keys.some(k => (cells.get(k) || []).some(p => min.every((v, n) => p.max[n] > v - 0.002 && max[n] > p.min[n] - 0.002)))) return false;
    for (const k of keys) { if (!cells.has(k)) cells.set(k, []); cells.get(k).push({ min, max }); }
    audit.solid(id, id, min, max); return true;
  };
  const country = createCountry(group, layout, sampler, { audit, reserve, rect: ground.rect, clear: [...out.clear, ...(denver ? denver.clear : [])] });
  country.hook(ground.land.material);
  S.terrain.country = country;
  for (const m of country.forest.meshes) m.visible = false;
  S.terrain.trees = createTrees(group, treeKit, { renderer, scene, camera: cam.camera, stands: country.forest.trees });

  // camera: today's distance (f6); the default view frames Main Street and the depot
  const site = plan.site, pad = footprintRadius() + 4;
  S.panLimits = panLimits(plan, { x: [site.x0 + pad, site.x1 - pad], z: [site.z0 + pad, site.z1 - pad] });
  // Denver: the camera may travel out to every block it drew (plus the half diagonal of a block), so the farthest one can be centered
  if (denver) { const pts = denver.placed.districts.flatMap(d => d.slot.poly), m = 30; S.panLimits = { x: [Math.min(S.panLimits.x[0], Math.min(...pts.map(p => p[0])) - m), Math.max(S.panLimits.x[1], Math.max(...pts.map(p => p[0])) + m)], z: [Math.min(S.panLimits.z[0], Math.min(...pts.map(p => p[1])) - m), Math.max(S.panLimits.z[1], Math.max(...pts.map(p => p[1])) + m)] }; }
  cam.setBounds(S.panLimits);
  // the default frame: Main Street and the depot; in D3 the station end (head, concourse, platforms, goods shed all on screen), the yard end is a pan or a zoom out away
  cam.setZoom(DENVER ? DENVER_ZOOM : 1); if (DENVER) cam.centerOn(...DENVER_FRAME, 0); else if (LAYOUT === 'd3') cam.centerOn(...D3_FRAME, 0); else cam.centerOn(-62, -34, 0);
  S.terrain.trees.update(cam.focus.x, cam.focus.z, true);
  country.fill(cam.focus.x, cam.focus.z, 900, viewBox());
  try { S.terrain.clearance = audit.finish(); } catch (err) { S.terrain.clearance = { error: err.message }; log('clearance: ' + err.message.slice(0, 300)); }
  applyTownGrade(scene, ground.water);
  S.diag = drawDiag(group, plan, layout, g, placed);
  applyView();
  S.load = { terrainSource: source, terrainMs: Math.round(ms), modelsMs: S.modelsMs, totalMs: Math.round(performance.now() - t0), genMs: terrain.timings, pack: S.pack };
  log(`terrain from ${source} in ${Math.round(ms)} ms; scene ready in ${S.load.totalMs} ms; package ${active.version}`);
  stateEl.hidden = true;
  if (denver && denver.town.note) { stateEl.className = 'note'; stateEl.textContent = denver.town.note; stateEl.hidden = false; }   // the endpoint failed: the sample's buildings are drawn, and the page says so
  Object.assign(window.townReview, { ready: true, layoutName: LAYOUT, theme: THEME.theme.id, themeUnknown: THEME.unknown, load: S.load, plan, layout, placed, ledger, ledgerNew: added, pieces: out, panelTop: caps['walk-brick-1-5']?.topMeters ?? null, denver: denver && { layout: denver.layout, town: denver.town, placed: denver.placed, panel: denver.panel, draw: denver.draw } });
}

// The streets as straight runs for the ground shader (axis 0 east-west or 1 north-south, centerline, from, to), and the stage's road
// textures from the verified package: the pack's road index (roads.json, capability file `roadIndex`) names each color map, its
// normal map and the repeat in meters (PAVING.md: sRGB color maps, linear normals, repeat wrapping, mipmaps, all set by the pack's
// roadMaps). #street=dirt or #street=cobble shows the other stage's surface (the checks measure both).
async function streetStyle(PACK, roadIndex, plan, force) {
  if (!roadIndex) throw new Error('the model package has no road index (needs 2.0.7 or later)');
  const roads = await fetch(`${PACK}${roadIndex}`).then(r => { if (!r.ok) throw new Error(`${roadIndex}: ${r.status}`); return r.json(); });
  const streets = plan.lines.filter(l => l.kind === 'street').map(l => {
    const [a, b] = [l.pts[0], l.pts[l.pts.length - 1]];
    if (Math.abs(a[1] - b[1]) < 1e-6) return [0, a[1], Math.min(a[0], b[0]), Math.max(a[0], b[0])];
    if (Math.abs(a[0] - b[0]) < 1e-6) return [1, a[0], Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    throw new Error(`${l.id} is not a straight east-west or north-south street`);
  });
  const city = force === 'cobble' || (force !== 'dirt' && plan.stage === 'city'), name = city ? 'cobblestone' : 'packed-dirt', spec = roads[name], load = f => new T.TextureLoader().loadAsync(`${PACK}${f}`);
  const [color, normal] = await Promise.all([load(spec.file), load(roads[spec.normal].file)]);
  const m = roadMaps(T, color, normal, spec.repeatMeters); const out = { kind: city ? 2 : 1, color: m.map, normal: m.normalMap, normalScale: m.normalScale.x, repeat: spec.repeatMeters, streets }; m.dispose();
  return out;
}

// ---- models from the verified package, never scaled: buildings on their footprints (origin at the lot center, at
// grade), walk modules, survey tripods on surveyed lots, hitching rails, and the f5 still (two passing wagons and
// pedestrians on Main Street). A footprint on uneven ground stands on the highest point with a foundation down.
function placeModels(group, plan, caps, kitModels, ground, audit, walkTemplate, brickTemplate) {
  const placements = [], boxes = [], misses = [], found = [];
  const maxG = ([x0, z0, x1, z1]) => { let m = -Infinity; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) m = Math.max(m, ground(x0 + (x1 - x0) * i / 4, z0 + (z1 - z0) * j / 4)); return m; };
  const minG = ([x0, z0, x1, z1]) => { let m = Infinity; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) m = Math.min(m, ground(x0 + (x1 - x0) * i / 4, z0 + (z1 - z0) * j / 4)); return m; };
  const put = (id, model, x, z, rot, rect = null, kind = 'prop', atY = null) => {
    const m = kitModels[fileOf(caps, model)]; if (!m) { misses.push(`${id}: ${model}`); return null; }
    const r = rect || [x - 0.4, z - 0.4, x + 0.4, z + 0.4], y = atY ?? maxG(r), base = minG(r);
    if (rect && y - base > 0.01) found.push([r, base, y]);
    placements.push({ id, town: 'frontier', kind: kind === 'station' ? 'depot' : kind, name: m.name, x, y, z, rot });
    if (rect) { boxes.push(rect); audit.solid(`${id}:model`, id, [rect[0], y, rect[1]], [rect[2], y + m.box.max.y, rect[3]]); }
    return { y, m };
  };
  const stood = new Map();   // building id -> the height it stands at
  for (const b of plan.buildings) if (b.model) stood.set(b.id, put(b.id, b.model, b.mx ?? b.x, b.mz ?? b.z, b.rot, b.rect, b.kind)?.y);   // graybox stand-ins are drawn with the pieces; a Main Street building stands where its walk meets the street edge (plan.js walksOf)
  // a brick block's ten walk panels stand at the block's own height, so the walk meets its threshold with no step
  for (const p of plan.walks.panels || []) put(`panel:${p.id}:${p.x}`, p.model, p.x, p.z, p.rot, null, 'prop', stood.get(p.id) ?? null);
  for (const w of plan.walks.modules) put(`walk:${w.x},${w.z}`, w.model, w.x, w.z, w.rot);
  // the walk between and in front of the decks: wooden fills are cut to length from the pack's boards at the ground's height
  // there (buildings stand on the highest point of their footprint, so a fill does too); brick ones are cut from the brick panel's materials
  const fillRect = f => [f.x - f.width / 2, f.z - f.depth / 2, f.x + f.width / 2, f.z + f.depth / 2], onGround = f => { const r = fillRect(f), y = maxG(r), base = minG(r); if (y - base > 0.01) found.push([r, base, y]); return { ...f, y }; };
  const woodFills = plan.walks.fills.filter(f => !f.brick).map(onGround), brickFills = plan.walks.fills.filter(f => f.brick).map(onGround);
  if (woodFills.length) { const fill = makeWalkFill(T, walkTemplate, woodFills); fill.name = 'boardwalk fills'; group.add(fill); }
  if (brickFills.length) group.add(makeBrickFill(T, brickTemplate, brickFills));
  for (const e of plan.empty) { // a surveyed lot: tripods at its two front corners
    const [x0, z0, x1, z1] = e.rect, zf = e.side === 'N' ? z1 - 0.6 : z0 + 0.6;
    put(`${e.id}:tripod:w`, 'survey-tripod', x0 + 0.6, zf, e.rot); put(`${e.id}:tripod:e`, 'survey-tripod', x1 - 0.6, zf, e.rot + 0.6);
  }
  // hitching rails at the street edge in front of every third Main Street lot (f5); layout D3 has no Main Street yet
  const street = plan.numbers.street, edgeN = street.z - street.clear / 2 + 0.6, edgeS = street.z + street.clear / 2 - 0.6;
  plan.buildings.filter(b => b.district === 'main').forEach((b, k) => { if (k % 3 === 0) put(`hitch:${b.id}`, 'hitch-trough', b.x, b.side === 'N' ? edgeN : edgeS, b.side === 'N' ? 0 : Math.PI); });
  // f5 still: two wagons passing on Main Street, each behind a pair of draft horses (forward +X), and people on the walks
  const wagons = [];
  for (const [x, dir] of plan.d3 ? [] : [[-58, 1], [-50, -1]]) {
    const z = street.z + (dir > 0 ? 2.6 : -2.6), rot = dir > 0 ? 0 : Math.PI;
    for (const off of [-0.75, 0.75]) put(`team:${x}:${off}`, 'draft-horse', x, z + off, rot);
    // the bed's front 0.6 m behind the horses' rumps (1.5 m behind their centers), its tongue running up between them
    wagons.push({ id: `wagon:${dir > 0 ? 'east' : 'west'}`, at: [x - dir * (1.5 + 0.6 + 2.1), z], dir, length: 4.2, width: 1.9 });
  }
  // people on the walks: each on the deck nearest the x it asks for
  const onWalk = (x, side) => (plan.walks.spots || []).filter(m => m.side === side).reduce((b, m) => (!b || Math.abs(m.x - x) < Math.abs(b.x - x) ? m : b), null);
  [['passenger', -70, 'N', 0.4], ['passenger', -45, 'S', 2.9], ['worker', -90, 'S', -1.6], ['porter', -77, 'N', 1.2], ['passenger', -40, 'N', -2.2]]
    .forEach(([m, x, side, rot], k) => { const w = onWalk(x, side); if (w) put(`folk:${k}`, m, w.x, w.z, rot); });   // no walks, no people, in D3
  // foundations and the fallback wagons (no standalone wagon export yet: a code-built box wagon)
  const geo = [];
  for (const [r, base, y] of found) { const q = new T.BoxGeometry(r[2] - r[0], y - base, r[3] - r[1]); q.translate((r[0] + r[2]) / 2, (base + y) / 2, (r[1] + r[3]) / 2); geo.push(q); }
  const foundation = geo.length ? new T.Mesh(mergeBufferGeometries(geo), new T.MeshStandardMaterial({ color: new T.Color(0x797568).convertSRGBToLinear(), roughness: 0.9 })) : null;
  if (foundation) { foundation.castShadow = foundation.receiveShadow = true; foundation.name = 'foundations'; group.add(foundation); }
  for (const w of wagons) group.add(boxWagon(w, ground));
  // nothing placed here moves yet (slice 2a): every model is baked, merged per look in 64 m cells
  const drawn = drawStorefronts(group, kitModels, placements, { bake: Infinity, cell: 64 });
  return { placements, boxes, misses, wagons, drawCalls: drawn.drawCalls, count: drawn.count };
}
// A plain freight wagon, until the asset kit's standalone wagon lands: a bed with sideboards on four spoked wheels,
// its pieces merged per material (wood, iron): 2 draws a wagon instead of 38.
const WOOD = new T.MeshStandardMaterial({ color: new T.Color(0x7a5a3a).convertSRGBToLinear(), roughness: 0.9 }), IRON = new T.MeshStandardMaterial({ color: new T.Color(0x3b3833).convertSRGBToLinear(), roughness: 0.6, metalness: 0.4 });
function boxWagon({ id, at: [x, z], dir, length, width }, ground) {
  const y = ground(x, z), wood = WOOD, iron = IRON, pieces = new Map([[wood, []], [iron, []]]), o = new T.Object3D();
  const add = (geo, m, px, py, pz, rx = 0, rz = 0) => { o.position.set(px, py, pz); o.rotation.set(rx, 0, rz); o.updateMatrix(); geo.applyMatrix4(o.matrix); if (geo.index) geo = geo.toNonIndexed(); geo.deleteAttribute('uv'); pieces.get(m).push(geo); };
  const box = (w, h, d, px, py, pz, m) => add(new T.BoxGeometry(w, h, d), m, px, py, pz);
  box(length, 0.12, width, 0, 1.0, 0, wood);
  for (const s of [-1, 1]) box(length, 0.5, 0.06, 0, 1.31, s * (width / 2 - 0.03), wood);
  for (const s of [-1, 1]) box(0.06, 0.5, width, s * (length / 2 - 0.03), 1.31, 0, wood);
  box(2.9, 0.08, 0.08, dir * (length / 2 + 1.45), 0.85, 0, wood); // the tongue, up between the team
  for (const [wx, r] of [[-length / 2 + 0.6, 0.62], [length / 2 - 0.6, 0.46]]) for (const s of [-1, 1]) {
    const at = [dir * wx, r, s * (width / 2 + 0.08)];
    add(new T.TorusGeometry(r, 0.05, 6, 18), iron, ...at);
    add(new T.CylinderGeometry(0.09, 0.09, 0.14, 8), wood, ...at, Math.PI / 2);
    for (let k = 0; k < 6; k++) add(new T.BoxGeometry(0.04, r * 2, 0.03), wood, ...at, 0, k * Math.PI / 6);
  }
  const g = new T.Group(); g.name = id;
  for (const [m, list] of pieces) { const mesh = new T.Mesh(mergeBufferGeometries(list), m); mesh.castShadow = mesh.receiveShadow = true; g.add(mesh); }
  g.position.set(x, y, z);
  return g;
}

// ---- Denver: the layout on this terrain, the town from the board's efforts, the drawn blocks and buildings, the panel
const fetchJson = u => fetch(u).then(r => { if (!r.ok) throw new Error(`${u} ${r.status}`); return r.json(); });
const aabb = poly => [Math.min(...poly.map(p => p[0])), Math.min(...poly.map(p => p[1])), Math.max(...poly.map(p => p[0])), Math.max(...poly.map(p => p[1]))];
async function buildDenverTown({ plan, terrain, capFile, snap, group, ground }) {
  const site = denverSite({ plan, terrain, capFile }), layout = denverLayout(site, THEME.theme.layout);
  const areas = await fetchJson('./data/areas-standin.json').then(d => d.areas).catch(() => ({}));
  let store = null; try { store = localStorage; } catch { /* private mode: the steps reached are not remembered */ }
  const town = await loadTown({ fetchJson, sample: snap, areas, store }), placed = placeTown(town, layout);
  const draw = drawDenver(T, group, { layout, placed }, ground);
  const panel = createPanel({ snap: () => snap, cards: { open() {} }, onClose: () => canvas.focus({ preventScroll: true }) });
  // dressing (trees, stones) keeps off every block and building, and off the streets between them
  const boxes = [...placed.districts.map(d => aabb(d.slot.poly)), ...placed.buildings.map(b => aabb(b.footprint.poly))], clear = [];
  for (const d of placed.districts) { const c = d.slot.center; clear.push({ x: c[0], z: c[1], r: 30 }); }
  for (const w of layout.ways) if (w.kind !== 'lane') for (let k = 0; k + 1 < w.pts.length; k++) {
    const a = w.pts[k], b = w.pts[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let t = 0; t <= L; t += 10) clear.push({ x: a[0] + (b[0] - a[0]) * t / L, z: a[1] + (b[1] - a[1]) * t / L, r: (w.half ?? 1) + 5 });
  }
  return { site, layout, town, placed, draw, panel, boxes, clear };
}
// the building under a screen point, or null
function pickDenver(cx, cy) {
  if (!S.denver) return null;
  const ray = new T.Raycaster(); ray.setFromCamera({ x: cx / innerWidth * 2 - 1, y: -(cy / innerHeight) * 2 + 1 }, overview || cam.camera);
  return S.denver.draw.pick(ray.ray);
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// the screen point a ground point lands on (the checks click there)
function screenOf(x, y, z) { const v = new T.Vector3(x, y, z).project(overview || cam.camera); return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight }; }
window.townReview.pickDenver = pickDenver; window.townReview.screenOf = screenOf;

// The farthest ground point the screen can show from the focus at the widest zoom (as on /town).
function footprintRadius() {
  const k = cam.k; cam.setZoom(ZOOM[0]);
  const ray = new T.Raycaster(), plane = new T.Plane(new T.Vector3(0, 1, 0), -cam.focus.y), p = new T.Vector3(); let r = 0;
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ray.setFromCamera({ x: sx, y: sy }, cam.camera); if (ray.ray.intersectPlane(plane, p)) r = Math.max(r, Math.abs(p.x - cam.focus.x), Math.abs(p.z - cam.focus.z)); }
  cam.setZoom(k);
  return r;
}

// The ground the screen shows, as a box around the focus (the country builds what the view holds, turned or zoomed out).
const viewRay = new T.Raycaster(), viewPoint = new T.Vector3();
function viewBox() {
  const plane = new T.Plane(new T.Vector3(0, 1, 0), -cam.focus.y), box = { x0: 0, x1: 0, z0: 0, z1: 0 };
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    viewRay.setFromCamera({ x: sx, y: sy }, cam.camera);
    if (!viewRay.ray.intersectPlane(plane, viewPoint)) continue;
    box.x0 = Math.min(box.x0, viewPoint.x - cam.focus.x); box.x1 = Math.max(box.x1, viewPoint.x - cam.focus.x);
    box.z0 = Math.min(box.z0, viewPoint.z - cam.focus.z); box.z1 = Math.max(box.z1, viewPoint.z - cam.focus.z);
  }
  return box;
}
// the reset button shows only while the view is turned
const northBtn = $('#north');
northBtn.addEventListener('click', () => { cam.resetNorth(); canvas.focus(); });
cam.onChange(() => { northBtn.hidden = cam.yaw === 0; });

// ---- views: the town (default), the diagnostic overlay, the overview from above
let overview = null;
function applyView() {
  const h = hashOpts(), diag = h.get('diag') === '1', over = h.get('overview') === '1';
  if (S.diag) { S.diag.group.visible = diag || over; S.diag.setMode(over); }
  for (const a of document.querySelectorAll('#views a[data-view]')) a.setAttribute('aria-current', String(a.dataset.view === (over ? 'overview' : diag ? 'diag' : 'town')));
  const legend = $('#legend'); legend.hidden = !(diag || over); if (S.diag) legend.innerHTML = S.diag.legend;
  if (over && S.plan) {
    const s = S.plan.site, w = s.x1 - s.x0, d = s.z1 - s.z0, a = innerWidth / innerHeight, half = Math.max(w / 2 / a, d / 2) * 1.04;
    overview = new T.OrthographicCamera(-half * a, half * a, half, -half, 1, 900);
    overview.position.set((s.x0 + s.x1) / 2, 400, (s.z0 + s.z1) / 2); overview.up.set(0, 0, -1); overview.lookAt((s.x0 + s.x1) / 2, 0, (s.z0 + s.z1) / 2);
    S.terrain?.country.fill((s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2, 4000);
  } else overview = null;
  window.townReview.view = over ? 'overview' : diag ? 'diag' : 'town';
}
addEventListener('hashchange', () => { if (layoutOf() !== LAYOUT || themeChanged()) location.reload(); else applyView(); });
addEventListener('resize', () => { if (overview) applyView(); });

// ---- hover: what a building is, its model and recorded stage
function pickAt(cx, cy) {
  if (!S.plan) return null;
  const ray = new T.Raycaster(); ray.setFromCamera({ x: cx / innerWidth * 2 - 1, y: -(cy / innerHeight) * 2 + 1 }, overview || cam.camera);
  const hit = new T.Vector3(), box = new T.Box3(); let best = null, bd = Infinity;
  for (const b of [...S.plan.buildings, ...S.plan.empty]) {
    const y = S.terrain.ground.ground(b.x, b.z); box.min.set(b.rect[0], y, b.rect[1]); box.max.set(b.rect[2], y + 8, b.rect[3]);
    if (ray.ray.intersectBox(box, hit)) { const d = hit.distanceTo(ray.ray.origin); if (d < bd) { bd = d; best = b; } }
  }
  return best;
}
window.townReview.pickAt = pickAt;
let down = null;
// right-drag (or shift-drag) turns the view about the focus, left-drag pans; Q and E turn it a step, N puts it back north-up
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, moved: 0, turn: e.button === 2 || e.shiftKey }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (down) { down.moved += Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y); if (!overview) { if (down.turn) cam.setYaw(dragYaw(cam.yaw, e.clientX - down.x)); else cam.pan(e.clientX - down.x, e.clientY - down.y); } down.x = e.clientX; down.y = e.clientY; tip.hidden = true; return; }
  const d = pickDenver(e.clientX, e.clientY);
  if (d) { tip.hidden = false; tip.innerHTML = `<strong>${esc(d.name)}</strong><br>${esc(d.areaName)} · ${esc(d.step)}${d.shared ? ` · ${d.members.length} efforts` : ''} · ${d.prs} merged PRs`; tip.style.left = e.clientX + 14 + 'px'; tip.style.top = e.clientY + 14 + 'px'; return; }
  const b = pickAt(e.clientX, e.clientY);
  tip.hidden = !b; if (b) {
    const rec = b.effort && S.ledger[b.effort];
    tip.innerHTML = b.kind === 'graybox' ? `<strong>${b.id}</strong><br>graybox, stands in for ${b.standsFor}` : `<strong>${b.effort || b.id}</strong><br>${b.model}${b.stageAtBuild ? ` · built at ${b.stageAtBuild}` : b.id.startsWith('lot:') ? ' · surveyed lot, not built' : ''}${rec ? `<br>stage recorded ${rec.recordedAt.slice(0, 10)}` : ''}`;
    tip.style.left = e.clientX + 14 + 'px'; tip.style.top = e.clientY + 14 + 'px';
  }
});
// a click (not a drag) on a Denver building opens its panel; a click on empty ground closes it
canvas.addEventListener('pointerup', e => {
  const was = down; down = null;
  if (!S.denver || !was || was.moved > 5 || was.turn) return;
  const b = pickDenver(e.clientX, e.clientY);
  if (b) S.denver.panel.openBuilding(b); else S.denver.panel.close();
});
canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
canvas.addEventListener('wheel', e => { e.preventDefault(); if (!overview) cam.zoomBy(Math.exp(-Math.max(-150, Math.min(150, e.deltaY)) * 0.0014)); }, { passive: false });
addEventListener('keydown', e => {
  if (e.key === 'Escape' && S.denver && !S.denver.panel.el.hidden) { e.preventDefault(); S.denver.panel.close(); return; }
  if (e.key === 'd' && !e.metaKey && !e.ctrlKey && !e.altKey) { $('#debug').hidden = !$('#debug').hidden; return; }
  const live = !overview && (document.activeElement === canvas || document.activeElement === document.body) && !e.metaKey && !e.ctrlKey && !e.altKey;
  const turn = e.key === 'q' || e.key === 'Q' ? -1 : e.key === 'e' || e.key === 'E' ? 1 : e.shiftKey && e.key === 'ArrowLeft' ? -1 : e.shiftKey && e.key === 'ArrowRight' ? 1 : 0;
  if (live && turn) { e.preventDefault(); cam.setYaw(stepYaw(cam.yaw, turn)); return; }
  if (live && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); cam.resetNorth(); return; }
  const off = { ArrowLeft: [36, 0], ArrowRight: [-36, 0], ArrowUp: [0, 36], ArrowDown: [0, -36] }[e.key];
  if (off && live) { e.preventDefault(); cam.pan(...off); }
});

// ---- frame loop
let last = performance.now(), frames = 0, fpsAt = last;
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now; clock.value += dt;
  if (S.frameTimes) S.frameTimes.push(dt * 1000);
  if (S.terrain?.country && !overview) { S.terrain.country.update(cam.focus.x, cam.focus.z, 2, viewBox()); S.terrain.trees.setYaw(cam.yaw); S.terrain.trees.update(cam.focus.x, cam.focus.z, false, cam.yaw); }
  if (overview) { const fog = scene.fog; scene.fog = null; renderer.render(scene, overview); scene.fog = fog; } // the overview sees the whole site
  else renderer.render(scene, cam.camera);
  frames++; if (now - fpsAt > 1000) { S.fps = frames; frames = 0; fpsAt = now; renderStats(); }
}
document.addEventListener('visibilitychange', () => { last = performance.now(); });
function renderStats() {
  if ($('#debug').hidden || !S.terrain) return;
  const info = renderer.info.render, p = S.built.placed;
  statsEl.textContent = [
    `fps ${S.fps} · draw calls ${info.calls} · triangles ${(info.triangles / 1000).toFixed(0)}k`,
    `plan ${S.plan.version} · package ${S.pack.version} · terrain from ${S.load.terrainSource} ${S.load.terrainMs} ms · ready ${S.load.totalMs} ms`,
    `models placed ${p.count} (${p.drawCalls} draws) · missing ${p.misses.length ? p.misses.join(', ') : 'none'}`,
    `clearance ${JSON.stringify(S.terrain.clearance)}`,
    `theme ${THEME.theme.id}${THEME.unknown ? ` (no theme "${THEME.unknown}")` : ''}`,
    ...(S.plan.d3 ? [`layout D3 ${S.plan.version}`, ...S.plan.openFailures.map(f => `open: ${f.text}`), `graybox: ${S.plan.buildings.filter(b => b.kind === 'graybox').map(b => b.id.replace('graybox:', '')).join(', ')}`] : []),
    `zoom ${cam.k.toFixed(3)} (${cam.distance.toFixed(1)} m) · turn ${(cam.yaw * 180 / Math.PI).toFixed(0)}° · focus ${cam.focus.x.toFixed(1)}, ${cam.focus.z.toFixed(1)}`,
  ].join('\n');
}

start().then(() => requestAnimationFrame(frame)).catch(err => { stateEl.hidden = false; stateEl.textContent = 'The sample could not start: ' + err.message; console.error(err); });
