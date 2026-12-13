// The town view page: world map, one town at a time, pan-only camera, sample data with a script.
import { SETTINGS } from './config.js';
import { createSource, SOURCES } from './data/source.js';
import { createWorld, countsClosed } from './engine/sim.js';
import { createCamera, scaleFor } from './engine/camera.js';
import { toScreen } from './engine/iso.js';
import { drawTown, drawWorldMap, worldBounds, loadFoundry, pick, setTerrain } from './engine/render.js';
import { makeSnapper, snapRamps, GRAY_RAMPS } from './engine/terrain.js';
import { U0 } from './engine/plat.js';

const $ = s => document.querySelector(s);
const screen = $('#screen'), ctx = screen.getContext('2d');
const buf = document.createElement('canvas'), g = buf.getContext('2d');
const tip = $('#tip'), log = $('#log'), stats = $('#stats'), pins = $('#pins');
const state = { view: 'map', town: null, cams: new Map(), hover: null, mouse: null, source: null, foundry: null, snap: null, log: [], fps: 0 };

let dpr = 1, scale = 1, viewW = 0, viewH = 0;
function sizeUp() {
  dpr = window.devicePixelRatio || 1;
  const devW = Math.round(innerWidth * dpr), devH = Math.round(innerHeight * dpr);
  scale = scaleFor(devH); // fixed for the session's window height: no zoom
  viewW = Math.ceil(devW / scale); viewH = Math.ceil(devH / scale);
  screen.width = devW; screen.height = devH; screen.style.width = innerWidth + 'px'; screen.style.height = innerHeight + 'px';
  buf.width = viewW; buf.height = viewH;
  for (const cam of state.cams.values()) cam.resize(viewW, viewH);
  placePins();
}

const world = createWorld({ settings: SETTINGS, onBeat: (town, name) => addLog(`${town}: ${name}`) });
world.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
function addLog(text) { state.log.unshift(`${world.t.toFixed(1).padStart(6)}s  ${text}`); state.log.length = Math.min(state.log.length, 40); log.textContent = state.log.join('\n'); }

function camFor(T) {
  if (!state.cams.has(T.id)) {
    const cam = createCamera({ bounds: worldBounds(T), viewW, viewH, scale });
    const [x, y] = toScreen(U0 + 6, 13); cam.centerOn(x, y - 40);
    state.cams.set(T.id, cam);
  }
  const cam = state.cams.get(T.id);
  const b = worldBounds(T); if (b.x1 !== cam.bounds.x1) cam.setBounds(b); // the town grew
  return cam;
}

// ---- world map
const PIN_AT = { dialpad: [0.24, 0.5], tools: [0.5, 0.6], ada: [0.76, 0.46] };
function townSummaries() {
  return world.snap.towns.map(t => {
    const T = world.towns.get(t.id), es = T.layout.efforts;
    return { id: t.id, name: t.name, stage: T.layout.stage, closed: es.filter(countsClosed).length, efforts: es.length,
      needsYou: es.some(e => e.state === 'needs-you'), running: world.snap.runs.some(r => r.status === 'running' && T.layout.byId.has(r.effortId)),
      pin: (PIN_AT[t.id] || [0.5, 0.5]).map((f, i) => Math.round(f * (i ? viewH : viewW))) };
  });
}
function placePins() {
  if (!world.snap) return;
  pins.innerHTML = '';
  for (const s of townSummaries()) {
    const b = document.createElement('button');
    b.className = 'pin'; b.dataset.town = s.id;
    b.style.left = (s.pin[0] * scale) / dpr + 'px'; b.style.top = ((s.pin[1] + 8) * scale) / dpr + 'px';
    b.innerHTML = `<strong>${s.name}</strong><span>${s.stage.replace('-', ' ')} · ${s.closed} closed · ${s.efforts} efforts${s.needsYou ? ' · <em>needs you</em>' : ''}</span>`;
    b.onclick = () => openTown(s.id);
    pins.appendChild(b);
  }
  pins.hidden = state.view !== 'map';
}
function openTown(id) { state.view = 'town'; state.town = id; pins.hidden = true; $('#back').hidden = false; $('#where').textContent = world.snap.towns.find(t => t.id === id).name; }
function openMap() { state.view = 'map'; state.town = null; $('#back').hidden = true; $('#where').textContent = 'World map'; placePins(); }

// ---- input: drag, arrows and wheel pan; a pinch (ctrl+wheel) does nothing
let drag = null;
screen.addEventListener('pointerdown', e => { if (state.view !== 'town') return; drag = { x: e.clientX, y: e.clientY }; screen.setPointerCapture(e.pointerId); });
screen.addEventListener('pointermove', e => {
  state.mouse = { x: e.clientX, y: e.clientY };
  if (!drag || state.view !== 'town') return;
  const cam = camFor(world.towns.get(state.town));
  cam.panBy(-(e.clientX - drag.x) * dpr / scale, -(e.clientY - drag.y) * dpr / scale);
  drag = { x: e.clientX, y: e.clientY };
});
screen.addEventListener('pointerup', () => { drag = null; });
screen.addEventListener('pointerleave', () => { state.mouse = null; });
screen.addEventListener('wheel', e => { e.preventDefault(); if (state.view === 'town') camFor(world.towns.get(state.town)).wheel({ deltaX: e.deltaX * dpr, deltaY: e.deltaY * dpr, ctrlKey: e.ctrlKey }); }, { passive: false });
addEventListener('keydown', e => {
  if (e.key === 'Escape' && state.view === 'town') return openMap();
  if (e.key === 'd' && !e.metaKey && !e.ctrlKey) { $('#debug').hidden = !$('#debug').hidden; return; }
  if (state.view !== 'town') return;
  const step = { ArrowLeft: [-32, 0], ArrowRight: [32, 0], ArrowUp: [0, -32], ArrowDown: [0, 32] }[e.key];
  if (step) { e.preventDefault(); camFor(world.towns.get(state.town)).panBy(...step); }
});
addEventListener('resize', sizeUp);
document.addEventListener('visibilitychange', () => { if (!document.hidden) world.settle(); });
$('#back').onclick = openMap;

// ---- data source switch: sample only in this phase
const sel = $('#source');
for (const s of SOURCES) { const o = document.createElement('option'); o.value = s.id; o.textContent = s.label; o.disabled = !s.enabled; sel.appendChild(o); }
sel.value = SETTINGS.dataSource;
sel.onchange = () => start(sel.value).catch(err => { addLog(`source ${sel.value}: ${err.message}`); sel.value = 'sample'; });
$('#replay').onclick = () => { if (state.source && state.source.kind === 'sample') { world.t = 0; state.log = []; addLog('script started'); state.source.replay(); } };

async function start(kind) {
  const src = createSource(kind);
  const snap = await src.load();
  if (state.unsub) state.unsub();
  state.source = src;
  world.apply(snap, { initial: true });
  state.unsub = src.subscribe((s, step) => {
    if (step && step.reset) { world.apply(s, { initial: true }); return; }
    world.apply(s); if (step && step.note) addLog(`▸ ${step.note}`);
    if (state.view === 'map') placePins();
  });
  if (state.view === 'map') openMap();
}

function hoverText() {
  if (!state.mouse || state.view !== 'town') return null;
  const T = world.towns.get(state.town), cam = camFor(T);
  const wx = cam.x + Math.floor(state.mouse.x * dpr / scale), wy = cam.y + Math.floor(state.mouse.y * dpr / scale);
  const hit = pick(T, world, wx, wy);
  state.hover = hit && hit.kind === 'effort' ? hit.e.id : null;
  if (!hit) return null;
  if (hit.kind === 'effort') { const e = hit.e; return `<strong>${e.name}</strong><br>${e.state}${e.state === 'closed' ? (e.everShipped ? ', shipped' : ', not shipped') : ''} · ${world.delivered(T, e)} merged PRs${e.parentId ? '<br>part of ' + (T.layout.byId.get(e.parentId)?.name || e.parentId) : ''}`; }
  if (hit.kind === 'institution') return `<strong>${hit.i.id.replace('-', ' ')}</strong>`;
  const m = hit.m, a = world.snap.agents.find(x => x.id === m.id);
  return `<strong>${a ? a.name : m.role}</strong><br>${m.role}${m.anim === 'stuck' ? ' · stuck' : m.anim === 'waiting' ? ' · waiting on you' : ''}`;
}

let last = performance.now(), frames = 0, fpsAt = last;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  world.step(dt);
  g.imageSmoothingEnabled = false;
  if (state.view === 'map') drawWorldMap(g, viewW, viewH, townSummaries(), world.t);
  else { const T = world.towns.get(state.town); drawTown(g, T, world, camFor(T), state.foundry, { hover: state.hover }); }
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(buf, 0, 0, viewW * scale, viewH * scale);
  const html = hoverText();
  tip.hidden = !html; if (html) { tip.innerHTML = html; tip.style.left = state.mouse.x + 14 + 'px'; tip.style.top = state.mouse.y + 14 + 'px'; }
  frames++; if (now - fpsAt > 1000) { state.fps = frames; frames = 0; fpsAt = now; renderStats(); }
  requestAnimationFrame(frame);
}
function renderStats() {
  const rows = [`fps ${state.fps} · scale ${scale}x · view ${viewW}x${viewH} art px`, `ambient people ${SETTINGS.ambientPeople ? 'on' : 'off'} (M1 held)`];
  for (const T of world.towns.values()) rows.push(`${T.id}: ${T.layout.stage}, ${T.layout.closed} closed, ${T.movers.size} movers${T.train ? ', train' : ''}${T.terrainStats ? `, terrain ${T.terrainStats.painted} px` : ''}`);
  const s = world.stats; rows.push(`trains ${s.trainsRun} · wagons ${s.wagonsRun} · beats ${s.beats} · stuck passes ${s.stuckPasses} · moved lots ${s.moved}`);
  stats.textContent = rows.join('\n');
}

(async () => {
  sizeUp();
  const palette = await fetch('./assets/foundry/palette.json').then(r => r.json());
  state.snap = makeSnapper(palette.colors || palette);
  const rampFile = await fetch('./assets/terrain/ramps.json').then(r => r.json()).catch(() => null);
  setTerrain({ ramps: snapRamps(rampFile ? rampFile.ramps : GRAY_RAMPS, state.snap) });
  state.foundry = await loadFoundry().catch(err => { addLog(`foundry art: ${err.message}`); return null; });
  await start(SETTINGS.dataSource);
  openMap();
  requestAnimationFrame(frame);
})();
