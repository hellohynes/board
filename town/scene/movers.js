// Movers for one region, each standing for a board fact (movement.md): workers for running runs, leads at
// their effort, a few townsfolk in railroad towns and cities (decision 13), and messages between towns by
// train on rail, by stagecoach on roads and trails, and by runner inside a town (decision 12). People at work
// at finished buildings and the waiting figures at the courthouse come from buildings.js as positions.
// Positions come from engine/traffic.js, so movers queue instead of overlapping. People and horses are the
// asset agent's models (scene/figures.js) playing their own clips; walk and gait clips run at the speed that
// matches the ground speed, and a figure that stops plays an idle.
import * as T from '../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../vendor/three/BufferGeometryUtils.js';
import { createTraffic, makeLane, offsetLine, lanePoint } from '../engine/traffic.js';
import { TILE_M, PLAT, streetEnds, hash32 } from '../engine/region.js';
import { regionLines, regionNetwork } from '../engine/terrain-gen.js';
import { seeded } from './kit/core.js';
import { tripsToStart } from './deliveries.js';

function colored(g, color) { if (g.index) g = g.toNonIndexed(); g.deleteAttribute('uv'); const c = new T.Color(color).convertSRGBToLinear(), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; } g.setAttribute('color', new T.BufferAttribute(a, 3)); return g; }
const boxG = (x, y, z, w, h, d, c) => { const g = new T.BoxGeometry(w, h, d); g.translate(x, y, z); return colored(g, c); };
const wheelG = (x, y, z, r, c) => { const g = new T.TorusGeometry(r, 0.04, 6, 16); g.translate(x, y, z); return colored(g, c); };
const MAT = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, envMapIntensity: 0.26 });
MAT.userData.keep = true;
// Vehicles drawn in code face +X, origin at the path point on the ground. The team is the asset agent's
// draft horse (withers 1.75 m), harnessed ahead of the coach.
const MODELS = {};
function model(kind) {
  if (MODELS[kind]) return MODELS[kind];
  const parts = [];
  if (kind === 'coach') {
    for (const u of [-1.4, -0.2]) for (const v of [-0.7, 0.7]) parts.push(wheelG(u - 0.4, 0.48, v, 0.44, 0x3a3934));
    parts.push(boxG(-1.2, 0.85, 0, 2.6, 0.15, 1.3, 0x756045), boxG(-1.25, 1.55, 0, 2.2, 1.25, 1.25, 0x6b4a3a), boxG(-1.25, 2.22, 0, 2.4, 0.1, 1.4, 0x4c4038), boxG(0.15, 1.5, 0, 0.4, 0.5, 1.0, 0x5d4a38));
    parts.push(boxG(0.75, 0.95, 0, 1.3, 0.06, 0.06, 0x5d4a38)); // the pole to the team
  } else if (kind === 'train') {
    parts.push(boxG(0, 1.3, 0, 6.5, 1.6, 2.2, 0x3e3f3c), boxG(-2.3, 2.4, 0, 1.9, 1.6, 2.4, 0x494a46), boxG(2.6, 2.6, 0, 0.6, 1.4, 0.6, 0x2f302e), boxG(-0.2, 2.25, 0, 3.0, 1.3, 1.6, 0x4a4b47));
    for (const u of [-2.4, -0.8, 0.8, 2.4]) for (const v of [-0.75, 0.75]) parts.push(wheelG(u, 0.5, v, 0.46, 0x2c2c2a));
    for (const c of [-7.6, -15]) { parts.push(boxG(c, 1.75, 0, 6.6, 2.4, 2.3, c < -10 ? 0x6e5240 : 0x5e5a4c)); for (const u of [c - 2.5, c + 2.5]) for (const v of [-0.75, 0.75]) parts.push(wheelG(u, 0.5, v, 0.46, 0x2c2c2a)); }
  }
  return (MODELS[kind] = mergeBufferGeometries(parts));
}
const HORSE_IDLES = ['stand-idle', 'idle-graze', 'idle-stamp', 'idle-ear-flick'];

export function createMovers(group, layout, ground, { reduced, log, figures, standers = [], stations = [], walks = [], steps = [], depots = [], picks = [], ...opts }) {
  const traffic = createTraffic(), bodies = new Map(), statics = [], extras = [];
  const W = (O, u) => (O[0] + u) * TILE_M, Zw = (O, v) => (O[1] + v) * TILE_M;
  const townOf = new Map(); // effort id -> town
  for (const t of layout.towns) { townOf.set(t.id, t); for (const s of t.subs) townOf.set(s.id, t); }
  const byTown = new Map(layout.all.map(t => [t.id, t]));
  const lotOf = new Map(); for (const t of layout.towns) for (const u of [...t.units, ...t.overflow]) for (const id of u.efforts) lotOf.set(id, { t, u });
  const rand = seeded(hash32('movers', layout.seed) || 1);

  // ---- heights: porch decks and platforms (from the picks), boardwalk tops, bridge decks, else the ground.
  const decks = picks.map(p => ({ x0: p.box[0], x1: p.box[3], z0: p.box[2], z1: p.box[5], y: p.info?.deckY })).filter(d => Number.isFinite(d.y));
  const walkTop = (x, z) => { for (const w of walks) if (x >= w.x[0] && x <= w.x[1] && z >= w.z[0] && z <= w.z[1]) return w.top; return 0; };
  const crossings = regionNetwork(layout).crossings.filter(b => b.deckY);
  function heightAt(x, z) {
    for (const d of decks) if (x > d.x0 && x < d.x1 && z > d.z0 && z < d.z1) return d.y;
    const h = ground(x, z);
    for (const br of crossings) if (br.surface && Math.hypot(x - br.at[0], z - br.at[1]) < br.len / 2 + br.ramp + 4) { const y = br.surface(x, z); if (y !== null) return Math.max(h, y + (br.kind === 'rail' ? 0.13 : 0)); }
    return h + walkTop(x, z);
  }

  // ---- lanes: per town, the boardwalks on both sides of street 1 (walkers, kept on the planks: each lane runs
  // the walk's own length) and the road (wagons); per network line, both directions.
  const lanes = new Map();
  const lane = (id, pts) => { if (!lanes.has(id)) lanes.set(id, makeLane(id, pts)); return lanes.get(id); };
  // Walk plans: per town with boardwalks, the lanes on each side, the crossing, and the places a walker leaves or
  // reaches (round 5 item 6): doors on the north walk, the depot's door off the south walk, the steps at the walk
  // ends (the edge of town). A walker changes sides only over the plank crossing.
  const plans = new Map(), doorStations = new Map();
  for (const st of stations) if (st.kind === 'doors') doorStations.set(st.id.slice(0, -':doors'.length), st);
  for (const t of layout.all) {
    const O = t.origin, [w, e] = streetEnds(t), xw = w[0] * TILE_M, xe = e[0] * TILE_M, zr = Zw(O, PLAT.rows[1].street);
    lane(`${t.id}:road+`, [[xw, zr + 1.2], [xe, zr + 1.2]]); lane(`${t.id}:road-`, [[xe, zr - 1.2], [xw, zr - 1.2]]);
    const N = walks.find(x => x.town === t.id && x.side === 'north'), S = walks.find(x => x.town === t.id && x.side === 'south'), C = walks.find(x => x.town === t.id && x.side === 'crossing');
    if (!N) continue;
    const both = (side, W, inset) => [lane(`${t.id}:walk${side}+`, [[W.x[0] + 0.3, W.z[0] + inset], [W.x[1] - 0.3, W.z[0] + inset]]), lane(`${t.id}:walk${side}-`, [[W.x[1] - 0.3, W.z[1] - inset], [W.x[0] + 0.3, W.z[1] - inset]])];
    const P = { t, N, S: S && C ? S : null, lanes: { N: both('N', N, 0.35), ...(S && C ? { S: both('S', S, 0.45) } : {}) }, cx: S && C ? (C.x[0] + C.x[1]) / 2 : null, doors: [], depot: null, edges: [] };
    for (const p of picks) {
      if (p.town !== t.id || !p.info?.entrance || Math.abs(p.info.entrance[1] - N.z[0]) > 0.5 || p.info.doorX < N.x[0] + 0.5 || p.info.doorX > N.x[1] - 0.5) continue;
      const st = doorStations.get(p.id);
      P.doors.push({ kind: 'door', id: p.id, side: 'N', x: p.info.doorX, pt: st ? [st.at[0], st.at[2]] : [p.info.doorX, p.info.entrance[1] - 0.35], doors: st });
    }
    const d = P.S && depots.find(x => x.town === t.id && x.door && !x.ghost);
    if (d) P.depot = { kind: 'depot', id: d.id, side: 'S', x: Math.max(P.S.x[0] + 0.5, Math.min(P.S.x[1] - 0.5, d.door[0])), pt: [d.door[0], d.door[1] - 0.2] };
    for (const sp of steps) if (sp.town === t.id && (sp.side === 'north' || P.S)) P.edges.push({ kind: 'edge', id: `${t.id}:${sp.side}:${sp.at[0] < (N.x[0] + N.x[1]) / 2 ? 'w' : 'e'}`, side: sp.side === 'north' ? 'N' : 'S', x: sp.at[0], pt: sp.at.slice() });
    plans.set(t.id, P);
  }
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  // Legs over the boardwalks from place a to place b: a short step from a's point onto its side's lane, along the
  // lane, over the crossing if b is on the other side, and a short step off to b's point.
  function overWalks(P, a, b) {
    const legs = []; let at = a.pt;
    const hop = to => { if (Math.hypot(to[0] - at[0], to[1] - at[1]) > 0.05) legs.push(path([at, to])); at = to; };
    const along = (side, x0, x1) => {
      const dir = x1 >= x0 ? 1 : -1, L = P.lanes[side][dir > 0 ? 0 : 1], s = x => clampN(dir > 0 ? x - L.pts[0][0] : L.pts[0][0] - x, 0, L.length);
      const p0 = lanePoint(L, s(x0)); hop([p0.x, p0.z]);
      if (s(x1) - s(x0) > 0.3) { legs.push({ lane: L, from: s(x0), to: s(x1) }); const p1 = lanePoint(L, s(x1)); at = [p1.x, p1.z]; }
    };
    if (a.side === b.side || P.cx == null) along(a.side, a.x, b.x); else { along(a.side, a.x, P.cx); along(b.side, P.cx, b.x); }
    hop(b.pt); return legs;
  }
  const lines = regionLines(layout).filter(l => ['trail', 'road', 'rail'].includes(l.kind));
  const lineEnds = new Map(); for (const n of [...layout.network.trails, ...layout.network.roads, ...layout.network.rails]) lineEnds.set(n.id, n);
  const edges = [];
  for (const L of lines) {
    const n = lineEnds.get(L.id); if (!n) continue;
    const off = L.kind === 'rail' ? 0 : L.kind === 'trail' ? 0.65 : 0.95;
    const P = L.run || L.pts; // a rail line's run goes depot to depot
    const fwd = lane(`${L.id}:ab`, off ? offsetLine(P, off) : P), back = lane(`${L.id}:ba`, off ? offsetLine(P.slice().reverse(), off) : P.slice().reverse());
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
  // A one-off lane (a step from where a figure stands onto a lane, or straight to a lot). Only its mover uses it.
  let adHoc = 0;
  const path = pts => { const l = makeLane(`step:${adHoc++}`, pts); return { lane: l, from: 0, to: l.length }; };

  // ---- bodies: a figure (people), a group with the coach and its team, or a train mesh
  const isAgent = role => role === 'worker' || role === 'lead';
  function body(kind, info) {
    if (kind === 'walker') {
      const fig = figures.worker({ agent: isAgent(info.role), clip: 'walk', phase: rand() * 1.1, name: info.role || 'walker' });
      return { root: fig.root, fig, kind: 'person' };
    }
    if (kind === 'coach') {
      const root = new T.Group(); root.name = 'coach'; group.add(root);
      const mesh = new T.Mesh(model('coach'), MAT); mesh.castShadow = true; root.add(mesh);
      const team = [-0.45, 0.45].map((z, i) => figures.horse({ parent: root, x: 2.4, z, clip: 'walk', phase: i * 0.37 }));
      return { root, team, kind: 'coach' };
    }
    const mesh = new T.Mesh(model(kind), MAT); mesh.castShadow = true; group.add(mesh);
    return { root: mesh, kind };
  }
  function spawn(kind, legs, info = {}) {
    if (reduced()) { legs = [{ ...legs.at(-1), from: legs.at(-1).to - 0.01 }]; }
    const m = traffic.add(kind, legs, info);
    // Under reduced motion a trip is not drawn: the delivery lands as its marker or state change, with no vehicle.
    // Drawn from its first step on, where that step is (not at the origin for a frame).
    const b = body(kind, info); b.speed = 0; b.still = 0; bodies.set(m.id, b); b.root.visible = false;
    const p0 = lanePoint(legs[0].lane, legs[0].from); b.root.position.set(p0.x, heightAt(p0.x, p0.z), p0.z);
    if (info.fade && info.fade !== 'out' && b.fig && !reduced()) b.fig.fadeIn(); // leaving a lot, the worker standing there sets off: no fade in
    return m;
  }
  function dropBody(m) { const b = bodies.get(m.id); if (!b) return; bodies.delete(m.id); disposeBody(b); }
  function disposeBody(b) { b.fig?.dispose(); b.team?.forEach(h => h.dispose()); b.root.parent?.remove(b.root); }
  function standFigure(role, x, z, yaw, { clip = 'wait-blink', y } = {}) {
    const fig = figures.worker({ agent: isAgent(role), x, y: y ?? heightAt(x, z), z, yaw, clip, phase: rand() * 3, timeScale: 0.9 + rand() * 0.2, name: role });
    statics.push(fig); return fig;
  }
  const faceYaw = (tx, tz) => Math.atan2(tx, tz); // the worker faces +Z

  // ---- facts to movers
  const workers = new Map(); // run id -> { fig, state }
  function workSpot(effortId) {
    const hit = lotOf.get(effortId); if (!hit) return null;
    const { t, u } = hit, k = (hash32(effortId) % 3) / 3;
    return { t, x: W(t.origin, u.u[0]) + 0.6 + k * Math.max(0.5, (u.u[1] - u.u[0]) * TILE_M - 1.2), z: Zw(t.origin, u.v[1]) + 0.35 };
  }
  // A lot as a place: on the north walk's frontage it is reached over the walk; a back-street lot is reached along
  // its street from the street's west end (there is no boardwalk there).
  function lotPlace(P, spot) { return { kind: 'lot', side: 'N', x: spot.x, pt: [spot.x, spot.z], back: Math.abs(spot.z - P.N.z[0]) > 2.5 }; }
  function legsBetween(P, a, b) {
    if (b?.back) { const z = b.pt[1] + 1.0, x0 = Math.min(P.N.x[0], b.pt[0] - 3); return [path([[x0, z], [b.pt[0], z], b.pt])]; }
    if (a.back) { const z = a.pt[1] + 1.0, x0 = Math.min(P.N.x[0], a.pt[0] - 3); return [path([a.pt, [a.pt[0], z], [x0, z]])]; }
    return overWalks(P, a, b);
  }
  const westEdge = P => P.edges.filter(e => e.side === 'N').sort((a, b) => a.x - b.x)[0] || { kind: 'edge', side: 'N', x: P.N.x[0], pt: [P.N.x[0], (P.N.z[0] + P.N.z[1]) / 2] };
  const nearEdge = (P, x) => P.edges.filter(e => e.side === 'N').sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0] || westEdge(P);
  // A worker or runner fades in at the edge of town (a runner off a train at the depot) and walks the boardwalk to
  // the lot; leaving, a worker walks to the nearest edge of town and fades out there. Without boardwalks: straight.
  function walkTo(t, spot, role, onDone, fromDepot) {
    const P = plans.get(t.id), b = P && lotPlace(P, spot), a = P && (fromDepot && P.depot ? P.depot : westEdge(P));
    const legs = P ? legsBetween(P, a, b) : [path([[spot.x - 12, spot.z + 1], [spot.x, spot.z]])];
    return spawn('walker', legs, { role, onDone, fade: true, from: a?.kind || 'edge', to: 'lot' });
  }
  function walkOut(t, spot, role, onDone) {
    const P = plans.get(t.id), a = P && lotPlace(P, spot), b = P && !a.back ? nearEdge(P, spot.x) : null;
    const legs = P ? legsBetween(P, a, b) : [path([[spot.x, spot.z], [spot.x - 12, spot.z + 1]])];
    return spawn('walker', legs, { role, onDone, fade: 'out', from: 'lot', to: 'edge' });
  }
  // Gone at the end of a trip: the walker fades out where it stopped.
  function vanish(m) { traffic.remove(m); const b = bodies.get(m.id); if (!b) return; bodies.delete(m.id); if (b.fig) b.fig.fadeOut(); else disposeBody(b); }
  function syncRuns(runs) {
    for (const r of runs) {
      const have = workers.get(r.id), spot = workSpot(r.effortId); if (!spot) continue;
      if (r.status === 'running' && !have) {
        const w = { status: 'arriving', fig: null };
        workers.set(r.id, w);
        const atWork = () => { w.status = 'working'; w.fig = standFigure('worker', spot.x, spot.z, 0, { clip: 'hammer' }); };
        if (spot.t.kind === 'town' && !reduced()) w.walk = walkTo(spot.t, spot, 'worker', m => { traffic.remove(m); dropBody(m); atWork(); });
        else { atWork(); if (reduced()) w.fig.fadeIn(); } // reduced motion: appears at the lot with a short fade, no pop
      } else if (have && r.status !== 'running' && have.status !== 'leaving') {
        have.status = 'leaving'; if (have.fig) { statics.splice(statics.indexOf(have.fig), 1); if (reduced() && r.status !== 'blocked') have.fig.fadeOut(); else have.fig.dispose(); have.fig = null; }
        if (r.status === 'blocked') { have.status = 'blocked'; have.fig = standFigure('worker', spot.x, spot.z, 0, { y: heightAt(spot.x, spot.z) - 0.45 }); continue; }
        if (spot.t.kind === 'town' && !reduced()) walkOut(spot.t, spot, 'worker', vanish);
        workers.delete(r.id);
      }
    }
  }
  // Leads stand at their effort's lot, at the left of the front.
  for (const t of layout.towns) for (const e of [t.effort, ...t.subs]) {
    if (!e || !['active', 'needs-you'].includes(e.state) || e.parentId) continue;
    const hit = lotOf.get(e.id); if (!hit) continue;
    standFigure('lead', W(t.origin, hit.u.u[0]) + 0.5, Zw(t.origin, hit.u.v[1]) + 0.3, 0.4);
  }
  // Waiting figures (one per open decision on the courthouse steps).
  for (const s of standers) standFigure('waiting', s.at[0], s.at[2], s.yaw, { y: s.at[1] });

  // ---- work stations at finished buildings (positions from buildings.js)
  const sparkGeo = new T.BufferGeometry(); sparkGeo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(12 * 3), 3));
  const sparkMat = new T.PointsMaterial({ color: new T.Color('#ffe7a8'), size: 0.07, transparent: true, opacity: 0.95, depthWrite: false }); sparkMat.userData.keep = true;
  const doorMat = new T.MeshStandardMaterial({ color: new T.Color(0x8b8a84).convertSRGBToLinear(), roughness: 0.8 }); doorMat.userData.keep = true;
  const doorGeo = new T.BoxGeometry(0.44, 1.05, 0.04).translate(0.22, 0, 0); // a leaf hinged at its outer edge
  const timers = [];
  for (const st of stations) {
    const [x, y, z] = st.at;
    if (st.kind === 'sweep') standFigure('shopkeeper', x, z, st.yaw, { clip: 'sweep', y });
    else if (st.kind === 'smith' || st.kind === 'telegraph') {
      const [px, py, pz] = st.pieceAt, piece = figures.prop(st.piece, { x: px, y: py, z: pz, clip: st.kind === 'telegraph' ? 'key-down' : undefined, phase: 0 });
      extras.push(piece);
      const fig = standFigure(st.kind, x, z, st.yaw, { clip: st.kind === 'smith' ? 'hammer' : 'tap-telegraph', y });
      if (st.kind === 'telegraph') { fig.play('tap-telegraph', { fade: 0 }); piece.play('key-down', { fade: 0 }); fig.onTick = () => { piece.action('key-down').time = fig.clipTime() % piece.action('key-down').getClip().duration; }; }
      else {
        // Sparks off the anvil at the clip's hammer-hit event (300 ms into each 1.16 s swing).
        const sparks = new T.Points(sparkGeo.clone(), sparkMat); sparks.frustumCulled = false; sparks.userData.ambient = true; sparks.visible = false; group.add(sparks); extras.push({ dispose: () => { sparks.parent?.remove(sparks); sparks.geometry.dispose(); } });
        const top = [px, py + 0.95, pz], vel = Array.from({ length: 12 }, () => [(rand() - 0.5) * 2.2, 1 + rand() * 1.6, (rand() - 0.5) * 2.2]);
        let last = 0, age = 9;
        fig.onTick = dt => {
          const dur = fig.action('hammer').getClip().duration, t = fig.clipTime() % dur;
          if (last < 0.3 && t >= 0.3) age = 0; last = t; age += dt;
          sparks.visible = age < 0.35; if (!sparks.visible) return;
          const a = sparks.geometry.attributes.position; vel.forEach((v, i) => a.setXYZ(i, top[0] + v[0] * age, top[1] + v[1] * age - 4.9 * age * age, top[2] + v[2] * age)); a.needsUpdate = true;
        };
      }
    } else if (st.kind === 'corral') {
      const h = figures.horse({ x, y, z, yaw: st.yaw, clip: 'idle-graze', phase: rand() * 3, name: 'corral horse' }); statics.push(h);
      h.idleIn = 4 + rand() * 4;
      timers.push(dt => { if ((h.idleIn -= dt) > 0) return; h.play(HORSE_IDLES[Math.floor(rand() * HORSE_IDLES.length)]); h.idleIn = 5 + rand() * 5; });
    } else if (st.kind === 'depot') {
      const fig = standFigure('depot hand', x, z, st.yaw, { clip: 'load-crate', y });
      fig.play('load-crate', { fade: 0, once: true }); let rest = 0;
      timers.push(dt => { if (fig.action('load-crate').isRunning()) return; rest += dt; if (rest > 1.4) { rest = 0; fig.current = null; fig.play('load-crate', { fade: 0, once: true }); } });
    } else if (st.kind === 'doors') {
      // Batwing doors (a gray stand-in: the asset agent has no door model yet) that swing on the clip's events.
      const [dx, dy, dz] = st.door, leaves = [-1, 1].map(s => { const m = new T.Mesh(doorGeo, doorMat); m.position.set(dx + s * 0.45, dy + 1.0, dz + 0.03); m.rotation.y = s < 0 ? 0 : Math.PI; m.castShadow = true; m.userData.ambient = true; group.add(m); extras.push({ dispose: () => m.parent?.remove(m) }); return m; });
      // The doors swing for a townsfolk whose trip ends here (see folk below): no customer loops through them alone.
      const swing = t => t < 0.45 ? 0 : t < 0.75 ? (t - 0.45) / 0.3 : t < 2.84 ? 1 : Math.exp(-(t - 2.84) * 3) * Math.cos((t - 2.84) * 9);
      st.through = (fig, done) => {
        fig.root.position.set(x, y, z); fig.root.rotation.y = st.yaw; fig.current = null; fig.play('walk-through-doors', { fade: 0, once: true });
        fig.onTick = () => { const t = fig.clipTime(), a = 1.15 * swing(t); leaves[0].rotation.y = -a; leaves[1].rotation.y = Math.PI + a; };
        const tick = () => { if (fig.action('walk-through-doors').isRunning()) return; timers.splice(timers.indexOf(tick), 1); fig.onTick = null; leaves[0].rotation.y = 0; leaves[1].rotation.y = Math.PI; done(); };
        timers.push(tick);
      };
    }
  }

  // A few townsfolk (config townsfolkPerTown) in each live railroad town or city and at the seat, none in camps
  // or ghost towns. Each trip leaves a door (or the depot), walks the boardwalks to another door, the depot or the
  // edge of town, and fades out there; a trip to a door with batwing doors ends through them. The next trip starts
  // at another door after a pause, so nobody walks back to where they began. Under reduced motion, no trips.
  const folk = [];
  for (const t of layout.all) {
    const P = plans.get(t.id);
    if (t.look !== 'live' || t.stage === 'camp' || (t.kind !== 'town' && t.kind !== 'seat') || !P || P.doors.length < 1) continue;
    for (let k = 0; k < (opts.townsfolkPerTown ?? 2); k++) folk.push({ P, k, r: seeded(hash32(`${t.id}:folk:${k}`, layout.seed) || 1), m: null, fig: null, wait: 0.5 + k * 2.5, trips: [] });
  }
  function plan(f) {
    const { P, r } = f, pick = list => list[Math.floor(r() * list.length)];
    const from = P.depot && r() < 0.25 ? P.depot : pick(P.doors);
    const doors = P.doors.filter(d => d !== from), u = r();
    const to = (u < 0.5 && doors.length) ? pick(doors) : (u < 0.72 && P.depot && from !== P.depot) ? P.depot : pick(P.edges.length ? P.edges : doors.length ? doors : [P.depot].filter(Boolean));
    return to && to !== from ? { from, to } : null;
  }
  function startTrip(f) {
    const tr = plan(f); if (!tr) { f.wait = 2; return; }
    if (!f.fig) f.fig = figures.worker({ agent: false, clip: 'walk', phase: f.r() * 1.1, name: 'townsfolk' });
    const legs = overWalks(f.P, tr.from, tr.to), fig = f.fig;
    fig.root.visible = true; fig.root.position.set(tr.from.pt[0], heightAt(tr.from.pt[0], tr.from.pt[1]), tr.from.pt[1]); fig.fadeIn();
    f.m = traffic.add('walker', legs, { role: 'townsfolk', from: tr.from.kind, to: tr.to.kind, fromId: tr.from.id, toId: tr.to.id, onDone: m => endTrip(f, m, tr) });
    bodies.set(f.m.id, { root: fig.root, fig, kind: 'person', speed: 0, still: 0 });
    f.trips.push({ from: tr.from.kind, to: tr.to.kind, start: tr.from.pt, end: tr.to.pt });
  }
  function endTrip(f, m, tr) {
    traffic.remove(m); bodies.delete(m.id); f.m = null; const fig = f.fig;
    const gone = () => fig.fadeOut(0.45, () => { fig.root.visible = false; f.wait = 2 + f.r() * 6; f.busy = false; });
    f.busy = true;
    if (tr.to.doors?.through) tr.to.doors.through(fig, gone); else { fig.play('wait-blink'); gone(); }
  }
  // Messages: vehicle between towns, then a runner to the receiving lot.
  const seen = new Set();
  function syncMessages(messages) {
    for (const msg of tripsToStart(messages, seen, opts.deliveries)) {
      const from = msg.from === 'seat' ? byTown.get('seat') : townOf.get(msg.from), to = townOf.get(msg.to);
      if (!from || !to) continue;
      const spot = workSpot(msg.to);
      const runnerAt = viaRail => { if (to.kind === 'town') walkTo(to, spot || { x: W(to.origin, 6), z: Zw(to.origin, PLAT.rows[1].lots[1]) + 1.25 }, 'runner', m => { vanish(m); opts.deliveries?.done.add(msg.id); log(`runner delivered ${msg.id} at ${msg.to}`); }, viaRail); else { opts.deliveries?.done.add(msg.id); log(`message ${msg.id} delivered at ${msg.to}`); } };
      if (from === to) { runnerAt(); continue; }
      const rail = route(from.id, to.id, true), road = rail ? null : route(from.id, to.id, false);
      if (!rail && !road) { log(`message ${msg.id}: no route ${from.id} to ${to.id}`); continue; }
      log(`message ${msg.id}: ${rail ? 'train' : 'stagecoach'} from ${from.id} to ${to.id}`);
      spawn(rail ? 'train' : 'coach', rail || road, { onDone: m => { traffic.remove(m); dropBody(m); runnerAt(!!rail); } });
    }
  }
  function scheduledTrain() {
    const e = edges.find(x => x.kind === 'rail' && (x.a === 'seat' || x.b === 'seat'));
    if (!e) { log('refresh: no rail at the seat yet, so no scheduled train'); return; }
    const out = e.a === 'seat' ? e.fwd : e.back, back = e.a === 'seat' ? e.back : e.fwd;
    log('refresh: the scheduled train runs');
    spawn('train', [{ lane: out, from: 0, to: out.length }, { lane: back, from: 0, to: back.length }], { onDone: m => { traffic.remove(m); dropBody(m); } });
  }

  // Gait: the walk clip runs at ground speed over the clip's own stride; under 0.15 m/s for 0.4 s a figure
  // or team stops and plays an idle.
  function gait(b, moved, dt) {
    const v = dt > 0 ? moved / dt : 0; b.speed += (v - b.speed) * Math.min(1, dt * 6); b.still = b.speed < 0.15 ? b.still + dt : 0;
    const moving = b.still < 0.4;
    if (b.fig) {
      if (moving) b.fig.play('walk', { scale: Math.max(0.1, b.speed / figures.gait.worker.metersPerSecond) });
      else if (b.fig.current === 'walk') b.fig.play('wait-blink');
    }
    if (b.team) b.team.forEach((h, i) => {
      if (moving) { h.play('walk', { scale: Math.max(0.1, b.speed / figures.gait.horse.metersPerSecond) }); h.idleIn = 2 + i * 1.3; }
      else if (h.current === 'walk' || (h.idleIn -= dt) <= 0) { h.play(HORSE_IDLES[(hash32(`${h.root.uuid}${Math.floor(performance.now() / 5000)}`) >>> 0) % HORSE_IDLES.length]); h.idleIn = 5 + rand() * 4; }
    });
  }
  let elapsed = 0;
  function step(dt, t) {
    elapsed += dt;
    for (const f of folk) {
      if (f.m || f.busy) continue;
      f.wait -= dt; if (f.wait > 0 || reduced()) continue;
      startTrip(f);
    }
    for (const tick of timers) tick(dt);
    traffic.step(dt);
    for (const m of traffic.movers.values()) {
      const b = bodies.get(m.id); if (!b) continue;
      b.root.visible = !m.pending && !m.done;
      const px = b.root.position.x, pz = b.root.position.z;
      b.root.position.set(m.x, heightAt(m.x, m.z), m.z);
      b.root.rotation.y = b.kind === 'person' ? faceYaw(m.tx, m.tz) : -Math.atan2(m.tz, m.tx);
      gait(b, b.seen ? Math.hypot(m.x - px, m.z - pz) : 0, dt); b.seen = true;
    }
  }
  function dispose() { for (const b of bodies.values()) disposeBody(b); bodies.clear(); for (const f of statics) f.dispose(); statics.length = 0; for (const e of extras) e.dispose(); extras.length = 0; for (const f of folk) f.fig?.dispose(); }
  return { step, syncRuns, syncMessages, scheduledTrain, dispose, traffic, lanes, edges, route, counts: () => ({ moving: traffic.movers.size, tripsShown: [...bodies.values()].filter(b => b.root.visible).length, standing: statics.length, folk: folk.length, stations: stations.length }) };
}
export { lanePoint };
