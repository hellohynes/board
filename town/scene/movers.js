// Movers for one region, each standing for a board fact (movement.md): workers for running runs, leads at
// their effort, a few townsfolk in railroad towns and cities (decision 13), and messages between towns by
// train on rail, by stagecoach on roads and trails, and by runner inside a town (decision 12).
// Positions come from engine/traffic.js, so movers queue instead of overlapping.
import * as T from '../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../vendor/three/BufferGeometryUtils.js';
import { createTraffic, makeLane, offsetLine, lanePoint } from '../engine/traffic.js';
import { TILE_M, PLAT, streetEnds, hash32 } from '../engine/region.js';
import { regionLines } from '../engine/terrain-gen.js';

function colored(g, color) { if (g.index) g = g.toNonIndexed(); g.deleteAttribute('uv'); const c = new T.Color(color).convertSRGBToLinear(), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; } g.setAttribute('color', new T.BufferAttribute(a, 3)); return g; }
const boxG = (x, y, z, w, h, d, c) => { const g = new T.BoxGeometry(w, h, d); g.translate(x, y, z); return colored(g, c); };
const ballG = (x, y, z, r, c) => { const g = new T.SphereGeometry(r, 10, 8); g.translate(x, y, z); return colored(g, c); };
const wheelG = (x, y, z, r, c) => { const g = new T.TorusGeometry(r, 0.04, 6, 16); g.translate(x, y, z); return colored(g, c); };
const MAT = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, envMapIntensity: 0.26 });
// Models face +X, origin at the path point on the ground. Sizes follow the ruler: figure 1.76 m, draft horse withers 1.75 m.
const MODELS = {};
function model(kind) {
  if (MODELS[kind]) return MODELS[kind];
  const parts = [];
  if (['walker', 'townsfolk', 'runner', 'worker', 'lead'].includes(kind)) {
    const coat = { worker: 0x40545b, lead: 0x5c6a6e, runner: 0x6f5a45, townsfolk: 0x7a7060, walker: 0x5e6454 }[kind];
    parts.push(boxG(0, 0.42, -0.1, 0.16, 0.84, 0.14, 0x454746), boxG(0, 0.42, 0.1, 0.16, 0.84, 0.14, 0x454746), boxG(0, 1.15, 0, 0.28, 0.62, 0.42, coat), ballG(0, 1.6, 0, 0.13, 0xac8952), boxG(0, 1.73, 0, 0.3, 0.035, 0.31, 0x5c4935), boxG(0, 1.77, 0, 0.2, 0.08, 0.2, 0x6c5640));
    if (kind === 'runner') parts.push(boxG(-0.2, 1.15, 0, 0.12, 0.3, 0.3, 0xd8c9a2));
  } else if (kind === 'coach' || kind === 'wagon') {
    for (const u of [-1.4, -0.2]) for (const v of [-0.7, 0.7]) parts.push(wheelG(u, 0.48, v, 0.44, 0x3a3934));
    parts.push(boxG(-0.8, 0.85, 0, 2.6, 0.15, 1.3, 0x756045));
    if (kind === 'coach') parts.push(boxG(-0.85, 1.55, 0, 2.2, 1.25, 1.25, 0x6b4a3a), boxG(-0.85, 2.22, 0, 2.4, 0.1, 1.4, 0x4c4038), boxG(0.55, 1.5, 0, 0.4, 0.5, 1.0, 0x5d4a38));
    else parts.push(boxG(-0.8, 1.1, 0, 2.6, 0.35, 1.3, 0x8f6a43));
    // draft horse: body, neck, head, legs; withers at 1.75 m
    parts.push(boxG(1.65, 1.24, 0, 1.6, 0.8, 0.7, 0x8a6041), boxG(2.45, 1.72, 0, 0.35, 0.65, 0.4, 0x8a6041), boxG(2.72, 1.92, 0, 0.55, 0.3, 0.3, 0x8a6041));
    for (const u of [1.05, 2.2]) for (const v of [-0.22, 0.22]) parts.push(boxG(u, 0.43, v, 0.16, 0.86, 0.16, 0x77644d));
    parts.push(boxG(2.1, 1.7, 0, 0.5, 0.1, 0.72, 0x8a6041)); // withers top at 1.75
  } else if (kind === 'train') {
    parts.push(boxG(0, 1.3, 0, 6.5, 1.6, 2.2, 0x3e3f3c), boxG(-2.3, 2.4, 0, 1.9, 1.6, 2.4, 0x494a46), boxG(2.6, 2.6, 0, 0.6, 1.4, 0.6, 0x2f302e), boxG(-0.2, 2.25, 0, 3.0, 1.3, 1.6, 0x4a4b47));
    for (const u of [-2.4, -0.8, 0.8, 2.4]) for (const v of [-0.75, 0.75]) parts.push(wheelG(u, 0.5, v, 0.46, 0x2c2c2a));
    for (const c of [-7.6, -15]) { parts.push(boxG(c, 1.75, 0, 6.6, 2.4, 2.3, c < -10 ? 0x6e5240 : 0x5e5a4c)); for (const u of [c - 2.5, c + 2.5]) for (const v of [-0.75, 0.75]) parts.push(wheelG(u, 0.5, v, 0.46, 0x2c2c2a)); }
  }
  return (MODELS[kind] = mergeBufferGeometries(parts));
}

export function createMovers(group, layout, ground, { reduced, log, ...opts }) {
  const traffic = createTraffic(), meshes = new Map(), statics = [];
  const W = (O, u) => (O[0] + u) * TILE_M, Zw = (O, v) => (O[1] + v) * TILE_M;
  const townOf = new Map(); // effort id -> town
  for (const t of layout.towns) { townOf.set(t.id, t); for (const s of t.subs) townOf.set(s.id, t); }
  const byTown = new Map(layout.all.map(t => [t.id, t]));
  const lotOf = new Map(); for (const t of layout.towns) for (const u of [...t.units, ...t.overflow]) for (const id of u.efforts) lotOf.set(id, { t, u });

  // ---- lanes: per town, street 1 boardwalk (walkers) and road (wagons); per network line, both directions.
  const lanes = new Map();
  const lane = (id, pts) => { if (!lanes.has(id)) lanes.set(id, makeLane(id, pts)); return lanes.get(id); };
  for (const t of layout.all) {
    const O = t.origin, [w, e] = streetEnds(t), front = Zw(O, PLAT.rows[1].lots[1]) + 1.25;
    const xw = w[0] * TILE_M, xe = e[0] * TILE_M, zr = Zw(O, 13.75);
    lane(`${t.id}:walk+`, [[xw, front], [xe, front]]); lane(`${t.id}:walk-`, [[xe, front + 0.6], [xw, front + 0.6]]);
    lane(`${t.id}:road+`, [[xw, zr + 1.2], [xe, zr + 1.2]]); lane(`${t.id}:road-`, [[xe, zr - 1.2], [xw, zr - 1.2]]);
  }
  const lines = regionLines(layout).filter(l => ['trail', 'road', 'rail'].includes(l.kind));
  const lineEnds = new Map(); for (const n of [...layout.network.trails, ...layout.network.roads, ...layout.network.rails]) lineEnds.set(n.id, n);
  const edges = [];
  for (const L of lines) {
    const n = lineEnds.get(L.id); if (!n) continue;
    const off = L.kind === 'rail' ? 0 : L.kind === 'trail' ? 0.65 : 0.95;
    const fwd = lane(`${L.id}:ab`, off ? offsetLine(L.pts, off) : L.pts), back = lane(`${L.id}:ba`, off ? offsetLine(L.pts.slice().reverse(), off) : L.pts.slice().reverse());
    edges.push({ a: n.a, b: n.b, kind: L.kind, fwd, back });
  }
  // Shortest route between two towns by number of links; rail-only when asked.
  function route(from, to, railOnly) {
    const prev = new Map([[from, null]]), queue = [from];
    while (queue.length) { const x = queue.shift(); if (x === to) break; for (const e of edges) { if (railOnly !== (e.kind === 'rail')) continue; const y = e.a === x ? e.b : e.b === x ? e.a : null; if (y && !prev.has(y)) { prev.set(y, { x, e }); queue.push(y); } } }
    if (!prev.has(to)) return null;
    const legs = []; for (let y = to; prev.get(y); y = prev.get(y).x) { const { x, e } = prev.get(y); const l = e.a === x ? e.fwd : e.back; legs.unshift({ lane: l, from: 0, to: l.length }); }
    return legs;
  }

  function spawn(kind, legs, info = {}) {
    if (reduced()) { legs = [{ ...legs.at(-1), from: legs.at(-1).to - 0.01 }]; }
    const m = traffic.add(kind, legs, info);
    const mesh = new T.Mesh(model(kind === 'walker' ? (info.role || 'walker') : kind), MAT); mesh.castShadow = true; group.add(mesh); meshes.set(m.id, mesh);
    return m;
  }
  function staticFigure(role, x, z, yaw = Math.PI / 2, y) {
    const mesh = new T.Mesh(model(role), MAT); mesh.castShadow = true; mesh.position.set(x, y ?? ground(x, z), z); mesh.rotation.y = yaw; group.add(mesh); statics.push(mesh); return mesh;
  }
  // Walk from a town's west street end along the boardwalk to x, then call onDone.
  function walkTo(t, x, role, onDone) {
    const L = lanes.get(`${t.id}:walk+`); const s = Math.max(0.5, Math.min(L.length, x - L.pts[0][0]));
    return spawn('walker', [{ lane: L, from: 0, to: s }], { role, onDone });
  }
  function walkOut(t, x, role, onDone) {
    const L = lanes.get(`${t.id}:walk-`); const s0 = Math.max(0, Math.min(L.length - 0.5, L.pts[0][0] - x));
    return spawn('walker', [{ lane: L, from: s0, to: L.length }], { role, onDone });
  }

  // ---- facts to movers
  const workers = new Map(); // run id -> { fig, state }
  function workSpot(effortId) {
    const hit = lotOf.get(effortId); if (!hit) return null;
    const { t, u } = hit, k = (hash32(effortId) % 3) / 3;
    return { t, x: W(t.origin, u.u[0]) + 0.6 + k * Math.max(0.5, (u.u[1] - u.u[0]) * TILE_M - 1.2), z: Zw(t.origin, u.v[1]) + 0.35 };
  }
  function syncRuns(runs) {
    for (const r of runs) {
      const have = workers.get(r.id), spot = workSpot(r.effortId); if (!spot) continue;
      if (r.status === 'running' && !have) {
        const w = { status: 'arriving', fig: null };
        workers.set(r.id, w);
        if (spot.t.kind === 'town' || reduced()) w.walk = walkTo(spot.t, spot.x, 'worker', () => { w.status = 'working'; w.fig = staticFigure('worker', spot.x, spot.z, Math.PI / 2); traffic.remove(w.walk); dropMesh(w.walk); });
        else { w.status = 'working'; w.fig = staticFigure('worker', spot.x, spot.z, Math.PI / 2); }
      } else if (have && r.status !== 'running' && have.status !== 'leaving') {
        have.status = 'leaving'; if (have.fig) { group.remove(have.fig); statics.splice(statics.indexOf(have.fig), 1); }
        if (r.status === 'blocked') { have.status = 'blocked'; have.fig = staticFigure('worker', spot.x, spot.z, Math.PI / 2, ground(spot.x, spot.z) - 0.45); continue; }
        if (spot.t.kind === 'town') walkOut(spot.t, spot.x, 'worker', m => { traffic.remove(m); dropMesh(m); });
        workers.delete(r.id);
      }
    }
  }
  function dropMesh(m) { const mesh = meshes.get(m.id); if (mesh) { group.remove(mesh); meshes.delete(m.id); } }
  // Leads stand at their effort's lot, at the left of the front.
  for (const t of layout.towns) for (const e of [t.effort, ...t.subs]) {
    if (!e || !['active', 'needs-you'].includes(e.state) || e.parentId) continue;
    const hit = lotOf.get(e.id); if (!hit) continue;
    staticFigure('lead', W(t.origin, hit.u.u[0]) + 0.5, Zw(t.origin, hit.u.v[1]) + 0.3, Math.PI / 2 + 0.4);
  }
  // A few townsfolk (config townsfolkPerTown) in each live railroad town or city and at the seat, none in camps or ghost towns.
  const folk = [];
  for (const t of layout.all) {
    if (t.look !== 'live' || t.stage === 'camp' || (t.kind !== 'town' && t.kind !== 'seat')) continue;
    for (let k = 0; k < (opts.townsfolkPerTown ?? 2); k++) folk.push({ t, k, m: null, wait: k * 6 + (hash32(t.id) % 5) });
  }
  // Messages: vehicle between towns, then a runner to the receiving lot.
  const seen = new Set();
  function syncMessages(messages) {
    for (const msg of messages || []) {
      if (seen.has(msg.id)) continue; seen.add(msg.id);
      const from = msg.from === 'seat' ? byTown.get('seat') : townOf.get(msg.from), to = townOf.get(msg.to);
      if (!from || !to) continue;
      const spot = workSpot(msg.to);
      const runnerAt = () => { if (to.kind === 'town') walkTo(to, spot ? spot.x : W(to.origin, 6), 'runner', m => { traffic.remove(m); dropMesh(m); log(`runner delivered ${msg.id} at ${msg.to}`); }); else log(`message ${msg.id} delivered at ${msg.to}`); };
      if (from === to) { runnerAt(); continue; }
      const rail = route(from.id, to.id, true), road = rail ? null : route(from.id, to.id, false);
      if (!rail && !road) { log(`message ${msg.id}: no route ${from.id} to ${to.id}`); continue; }
      log(`message ${msg.id}: ${rail ? 'train' : 'stagecoach'} from ${from.id} to ${to.id}`);
      spawn(rail ? 'train' : 'coach', rail || road, { onDone: m => { traffic.remove(m); dropMesh(m); runnerAt(); } });
    }
  }
  function scheduledTrain() {
    const e = edges.find(x => x.kind === 'rail' && (x.a === 'seat' || x.b === 'seat'));
    if (!e) { log('refresh: no rail at the seat yet, so no scheduled train'); return; }
    const out = e.a === 'seat' ? e.fwd : e.back, back = e.a === 'seat' ? e.back : e.fwd;
    log('refresh: the scheduled train runs');
    spawn('train', [{ lane: out, from: 0, to: out.length }, { lane: back, from: 0, to: back.length }], { onDone: m => { traffic.remove(m); dropMesh(m); } });
  }

  function heightAt(x, z) {
    const h = ground(x, z);
    if (ground(x, z, 1) > -0.8) { const br = layout.network.bridges.find(b => Math.hypot(x - b.at[0] * TILE_M, z - b.at[1] * TILE_M) < b.span * TILE_M / 2 + 2.5); if (br && br.deckY) return Math.max(h, br.deckY); }
    return h;
  }
  let walkPhase = 0;
  function step(dt, t) {
    // townsfolk: walk a stretch of boardwalk, pause, walk back (few, and only in live towns)
    for (const f of folk) {
      if (f.m && !f.m.done) continue;
      if (f.m) { traffic.remove(f.m); dropMesh(f.m); f.m = null; f.wait = 4 + (hash32(f.t.id + t.toFixed(0)) % 6); }
      f.wait -= dt; if (f.wait > 0) continue;
      const L = lanes.get(`${f.t.id}:${(f.k + Math.floor(t / 20)) % 2 ? 'walk-' : 'walk+'}`), a = 2 + (hash32(`${f.t.id}${f.k}${Math.floor(t)}`) % 20), b = Math.min(L.length - 1, a + 12 + (hash32(f.t.id + f.k) % 18));
      f.m = spawn('walker', [{ lane: L, from: a, to: b }], { role: 'townsfolk' });
    }
    traffic.step(dt);
    walkPhase += dt;
    for (const m of traffic.movers.values()) {
      const mesh = meshes.get(m.id); if (!mesh) continue;
      mesh.visible = !m.pending && !m.done;
      const y = heightAt(m.x, m.z), bob = m.len < 1 && !reduced() ? Math.abs(Math.sin((walkPhase + m.id) * 7)) * 0.04 : 0;
      mesh.position.set(m.x, y + bob, m.z); mesh.rotation.y = -Math.atan2(m.tz, m.tx);
    }
  }
  function dispose() { for (const mesh of [...meshes.values(), ...statics]) group.remove(mesh); meshes.clear(); statics.length = 0; }
  return { step, syncRuns, syncMessages, scheduledTrain, dispose, traffic, lanes, edges, route, counts: () => ({ moving: traffic.movers.size, standing: statics.length, folk: folk.length }) };
}
export { lanePoint };
