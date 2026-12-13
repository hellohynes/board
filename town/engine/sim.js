// The town simulation: layout from facts, movers on one-way lanes with half-tile cell reservations,
// trains and wagons, and beats triggered by differences between two board snapshots.
// No DOM here, so the lane check (checks/lanes.mjs) runs it in Node.
import { placeTown } from './lots.js';
import { blockStartU, INSTITUTIONS, U0 } from './plat.js';
import { SETTINGS } from '../config.js';

// ---- facts to layout
export const stageFor = closed => (closed >= 15 ? 'city' : closed >= 5 ? 'railroad-town' : 'camp');
export const hasRail = stage => stage !== 'camp';
export const storeysFor = (merged, stage) => Math.min(merged >= 10 ? 4 : merged >= 5 ? 3 : merged >= 2 ? 2 : 1, stage === 'camp' ? 1 : stage === 'railroad-town' ? 2 : 4);
// Counted toward the stage: closed efforts that shipped (decision T4).
export const countsClosed = e => e.state === 'closed' && e.everShipped;

export function townLayout(snap, townId) {
  const efforts = snap.efforts.filter(e => e.town === townId);
  const lots = placeTown(efforts.map(e => ({ id: e.id, createdAt: e.createdAt, parentId: e.parentId || null })));
  const closed = efforts.filter(countsClosed).length;
  const maxBlock = Math.max(1, ...[...lots.values()].map(l => l.block));
  const drawnBlocks = maxBlock + 2; // every occupied block plus one surveyed block at the frontier
  return { efforts, byId: new Map(efforts.map(e => [e.id, e])), lots, closed, stage: stageFor(closed), drawnBlocks, uEnd: blockStartU(drawnBlocks) };
}

// ---- streets and lanes (tiles). Lane values are centers; plus travels +u (or +v on cross streets).
export const WALKWAYS = {
  back: { minus: 4.6, plus: 5.4 },
  'main-far': { minus: 10.35, plus: 10.65 },
  'main-near': { minus: 13.35, plus: 13.65 },
  civic: { minus: 18.6, plus: 19.4 },
  platform: { minus: 22.3, plus: 22.7 },
};
export const ROAD = { minus: 11.5, plus: 12.5, band: [11, 13] };
export const crossStart = k => 6 + 10 * k; // k 0 is in the mine edge, k >= 1 follows block k-1
export const CROSS_WALK = { plus: 0.2, minus: 1.8 };
export const CROSS_WAGON = { plus: 0.6, minus: 1.4 };
export const TRACK_V = 23.5;
const streetOfLot = lot => (lot.district === 'residential' ? 'back' : lot.district === 'main-street' ? (lot.side === 'far' ? 'main-far' : 'main-near') : lot.district === 'civic-row' || lot.district === 'park' ? 'civic' : 'platform');

const inst = id => INSTITUTIONS.find(i => i.id === id);
const doorOf = id => { const i = inst(id); return { u: (i.u[0] + i.u[1]) / 2, v: i.v[1], street: i.district === 'rail-industry' ? 'platform' : 'civic', inner: [] }; };
export const POINTS = {
  townHall: () => doorOf('town-hall'),
  courthouse: () => doorOf('courthouse'),
  telegraph: () => doorOf('telegraph-office'),
  freightShed: () => doorOf('freight-shed'),
  platform: () => ({ u: U0 + 3, v: 22.5, street: 'platform', inner: [] }),
  mineRoad: () => ({ u: -3, v: 10.5, street: 'main-far', inner: [] }),
  bench: i => { const u = blockStartU(1) + 1 + (i % 6) * 1.2; return { u, v: 18, street: 'civic', inner: [[u, 17.6]] }; },
};
// Where a figure stands on a lot: three spots per frontage tile, 0.4 tiles in from the viewer-side edge (the foundry worker stands 0.41 in).
export function lotSpot(lot, i) {
  // Near-side lots face away from the viewer, so their figures walk through the site to the visible side.
  const n = lot.frontage * 3, k = i % n;
  const u = lot.u[0] + (k + 0.5) / 3;
  const vSpot = lot.v[1] - 0.4;
  const entrance = { u: (lot.u[0] + lot.u[1]) / 2, v: lot.entrance[1] };
  return { u: entrance.u, v: entrance.v, street: streetOfLot(lot), inner: lot.side === 'far' ? [[u, vSpot]] : [[entrance.u, lot.v[0] + 0.3], [u, vSpot]] };
}

// Shortest walk on the street grid: along A's walkway to the best cross street, across, along B's walkway.
// With parallel streets and cross streets every block, a shortest path turns at most twice, so this equals A* on the lane graph.
export function routeWalk(a, b, crossCount) {
  // Entrances are two one-way columns 0.4 tiles apart: leave at +0.2, arrive at -0.2, so figures going
  // in and out of the same lot never meet head-on.
  const OUT = 0.2, IN = -0.2;
  const pts = [];
  const push = (u, v, lane) => pts.push({ u, v, lane });
  const leave = [...a.inner].reverse();
  leave.forEach(([u, v], i) => push(i === 0 ? u : u + OUT, v, null)); // the first is where the figure stands
  const au = a.u + OUT, bu = b.u + IN;
  push(au, a.v, null);
  const laneV = (street, dir) => WALKWAYS[street][dir >= 0 ? 'plus' : 'minus'];
  const laneId = (street, dir) => `${street}:${dir >= 0 ? '+' : '-'}`;
  if (a.street === b.street) {
    const dir = Math.sign(bu - au) || 1;
    push(au, laneV(a.street, dir), null);
    push(bu, laneV(a.street, dir), laneId(a.street, dir));
  } else {
    const down = WALKWAYS[b.street].plus > WALKWAYS[a.street].plus; // travelling +v
    let best = null;
    for (let k = 0; k <= crossCount; k++) {
      const cu = crossStart(k) + (down ? CROSS_WALK.plus : CROSS_WALK.minus);
      const cost = Math.abs(au - cu) + Math.abs(bu - cu);
      if (!best || cost < best.cost) best = { k, cu, cost };
    }
    const d1 = Math.sign(best.cu - au) || 1, d2 = Math.sign(bu - best.cu) || 1;
    push(au, laneV(a.street, d1), null);
    push(best.cu, laneV(a.street, d1), laneId(a.street, d1));
    push(best.cu, laneV(b.street, d2), `x${best.k}:${down ? '+' : '-'}`);
    push(bu, laneV(b.street, d2), laneId(b.street, d2));
  }
  push(bu, b.v, null);
  b.inner.forEach(([u, v], i) => push(i === b.inner.length - 1 ? u : u + IN, v, null)); // the last is where it will stand
  return pts;
}

// Wagon route: from a start point on a lane to a stop on the road, then on to an exit.
function roadLane(dir) { return { v: dir >= 0 ? ROAD.plus : ROAD.minus, id: `road:${dir >= 0 ? '+' : '-'}` }; }

// ---- the world
export function createWorld({ settings = SETTINGS, onBeat = () => {} } = {}) {
  const world = { towns: new Map(), snap: null, t: 0, stats: { cellConflicts: 0, boxConflicts: 0, stuckPasses: 0, peakMovers: 0, trainsRun: 0, wagonsRun: 0, beats: 0, moved: 0 }, settings, reducedMotion: false };
  let seq = 0;
  const nextId = p => `${p}${++seq}`;

  function town(id) {
    if (!world.towns.has(id)) world.towns.set(id, { id, movers: new Map(), cells: new Map(), boxes: new Map(), trainQueue: [], train: null, lastScheduled: -1e9, pendingCrates: [], pendingMail: { msgs: [], passengersIn: [], passengersOut: [], since: null }, fx: [], delivered: new Map(), layout: null, prevLots: null, waitingPlatform: new Set(), beatsActive: 0, beatQueue: [] });
    return world.towns.get(id);
  }

  // ---- reservations
  const cellKey = (lane, pos) => `${lane}#${Math.floor(pos * 2)}`;
  function tryCell(T, key, id) { const h = T.cells.get(key); if (h && h !== id) return false; T.cells.set(key, id); return true; }
  function freeCell(T, key, id) { if (T.cells.get(key) === id) T.cells.delete(key); }
  // Crossing boxes: where a cross street meets a street band. Walkers share a box; a wagon holds it alone.
  const BOX_BANDS = [[4, 6], [10, 14], [18, 20], [22, 23]];
  function boxFor(u, v) {
    const band = BOX_BANDS.findIndex(([a, b]) => v >= a && v <= b);
    if (band < 0) return null;
    const k = Math.floor((u - 6) / 10); const s = crossStart(k);
    return k >= 0 && u >= s && u <= s + 2 ? `box${k}:${band}` : null;
  }
  function tryBox(T, key, m) {
    const b = T.boxes.get(key) || { wagon: null, walkers: new Set() };
    if (m.kind === 'wagon') { if ((b.wagon && b.wagon !== m.id) || b.walkers.size) return false; b.wagon = m.id; }
    else { if (b.wagon) return false; b.walkers.add(m.id); }
    T.boxes.set(key, b); return true;
  }
  function freeBox(T, key, m) { const b = T.boxes.get(key); if (!b) return; if (b.wagon === m.id) b.wagon = null; b.walkers.delete(m.id); }

  // ---- movers
  function addMover(T, m) {
    if (T.movers.size >= 40 && m.kind !== 'wagon') { m.hidden = true; } // cap: past 40 a figure is counted at its lot, not drawn
    m.speed ??= m.kind === 'wagon' ? 2 : 1.25;
    m.held = new Set(); m.box = null; m.wait = 0; m.i = 0;
    T.movers.set(m.id, m);
    world.stats.peakMovers = Math.max(world.stats.peakMovers, T.movers.size);
    return m;
  }
  function removeMover(T, m) { for (const k of m.held) freeCell(T, k, m.id); if (m.box) freeBox(T, m.box, m); T.movers.delete(m.id); }
  // Send a mover along a path; then() runs on arrival.
  function go(T, m, path, then) {
    if (world.reducedMotion && path.length) { const end = path[path.length - 1]; m.u = end.u; m.v = end.v; m.path = null; if (then) then(); return; }
    m.path = path; m.i = 0; m.then = then; m.anim = 'walk';
    if (path.length) { m.u = path[0].u; m.v = path[0].v; }
  }

  function stepMover(T, m, dt) {
    if (m.dwell > 0) { m.dwell -= dt; if (m.dwell <= 0 && m.afterDwell) { const f = m.afterDwell; m.afterDwell = null; f(); } return; }
    if (!m.path) return;
    let budget = m.speed * dt;
    while (budget > 1e-9 && m.path && m.i < m.path.length - 1) {
      const to = m.path[m.i + 1];
      const du = to.u - m.u, dv = to.v - m.v, len = Math.hypot(du, dv);
      if (len < 1e-9) { m.i++; continue; }
      const step = Math.min(budget, len, 0.125); // small steps so every half-tile cell boundary is checked
      const nu = m.u + (du / len) * step, nv = m.v + (dv / len) * step;
      const lane = to.lane;
      // cells
      const want = [];
      const span = (ln, along) => {
        const ks = m.kind === 'wagon'
          ? [0, 0.5, 1, 1.5].map(d => cellKey(ln, along - (ln.endsWith('+') ? 1 : -1) * d)) // the wagon and its team
          : [cellKey(ln, along - 0.25), cellKey(ln, along + 0.25)]; // a walker's half-tile span, so walkers stay over 0.5 tiles apart
        for (const k of ks) if (!want.includes(k)) want.push(k);
      };
      const alongOf = (ln, u, v) => (ln.startsWith('x') ? v : u);
      if (lane) span(lane, alongOf(lane, nu, nv));
      // Joining a lane: hold its cells at the join point from 0.35 tiles out, so nobody steps onto a lane
      // over a figure already on it. Leaving one: keep its cells until 0.35 tiles clear.
      const JOIN = 0.35, nxt = m.path[m.i + 2], from = m.path[m.i];
      if (nxt && nxt.lane && nxt.lane !== lane && Math.hypot(to.u - nu, to.v - nv) < JOIN) span(nxt.lane, alongOf(nxt.lane, to.u, to.v));
      if (from && from.lane && from.lane !== lane && Math.hypot(from.u - nu, from.v - nv) < JOIN) span(from.lane, alongOf(from.lane, from.u, from.v));
      const bx = boxFor(nu, nv);
      // Stepping across a walkway (to or from a lot, or onto the far lane): hold the cells of any walkway lane
      // whose line is within 0.3 tiles, so a figure walking that lane waits instead of passing through.
      if (m.kind === 'walker' && !bx) for (const [street, w] of Object.entries(WALKWAYS)) for (const dir of ['minus', 'plus']) {
        const id = `${street}:${dir === 'plus' ? '+' : '-'}`;
        if (id !== lane && Math.abs(nv - w[dir]) < 0.3) span(id, nu);
      }
      const newCells = want.filter(k => !m.held.has(k));
      let blocked = false;
      for (const k of newCells) if (T.cells.get(k) && T.cells.get(k) !== m.id) { blocked = true; break; }
      if (!blocked && bx && bx !== m.box) blocked = !tryBox(T, bx, m);
      if (blocked) {
        m.wait += dt;
        // Stuck guard: after 5 s blocked, pass through once and count it, so a jam never freezes the town.
        if (m.wait > 5) { world.stats.stuckPasses++; m.wait = 0; m.ghost = true; m.passingUntil = world.t + 1.5; } else break;
      }
      // commit
      if (bx !== m.box) { if (m.box) freeBox(T, m.box, m); m.box = bx; }
      for (const k of [...m.held]) if (!want.includes(k)) { freeCell(T, k, m.id); m.held.delete(k); }
      for (const k of newCells) { if (!m.ghost) T.cells.set(k, m.id); m.held.add(k); }
      m.ghost = false; m.wait = 0;
      m.dir = Math.abs(du) > Math.abs(dv) ? (du > 0 ? 'u+' : 'u-') : (dv > 0 ? 'v+' : 'v-');
      m.u = nu; m.v = nv; budget -= step;
      if (Math.hypot(to.u - m.u, to.v - m.v) < 1e-6) m.i++;
    }
    if (m.path && m.i >= m.path.length - 1) {
      m.path = null; m.anim = m.restAnim || 'idle';
      const f = m.then; m.then = null; if (f) f();
    }
  }

  // ---- trains
  const CARS = { loco: 3, freight: 2.5, mail: 2.5, passenger: 2.5 };
  const GAP = 0.25;
  function requestTrain(T, req) { T.trainQueue.push(req); }
  function carOffsets(cars) { let off = 0; return cars.map(c => { const o = { kind: c, front: off, len: CARS[c] }; off += CARS[c] + GAP; return o; }); }
  function startTrain(T) {
    const req = T.trainQueue.shift();
    const cars = carOffsets(req.cars);
    const length = cars.reduce((n, c) => Math.max(n, c.front + c.len), 0);
    let stopHead = null;
    if (req.stopCar) { const c = cars.find(x => x.kind === req.stopCar) || cars[1]; stopHead = req.stopU + c.front + c.len / 2; }
    T.train = { id: nextId('train'), cars, length, head: -6, speed: 4, phase: stopHead === null ? 'through' : 'in', stopHead, dwell: req.dwell ?? 4, req };
    world.stats.trainsRun++;
  }
  function stepTrain(T, dt) {
    if (!T.train && T.trainQueue.length) startTrain(T);
    const tr = T.train; if (!tr) return;
    const end = T.layout.uEnd + 6 + tr.length;
    if (world.reducedMotion) { if (tr.req.onStop) tr.req.onStop(); T.train = null; return; }
    if (tr.phase === 'in') {
      const d = tr.stopHead - tr.head;
      if (d <= 0.02) { tr.head = tr.stopHead; tr.speed = 0; tr.phase = 'dwell'; tr.t = 0; if (tr.req.onStop) tr.req.onStop(); onBeat(T.id, 'train-stop'); }
      else { if (tr.speed * tr.speed / 2 >= d) tr.speed = Math.max(0.3, tr.speed - dt); tr.head += Math.min(d, tr.speed * dt); }
    } else if (tr.phase === 'dwell') {
      tr.t += dt; if (tr.t >= tr.dwell) { tr.phase = 'out'; if (tr.req.onDepart) tr.req.onDepart(); }
    } else {
      tr.speed = Math.min(4, tr.speed + dt); tr.head += tr.speed * dt;
      if (tr.head - tr.length > end) T.train = null;
    }
  }

  // ---- figures for agents
  const crossCount = T => T.layout.drawnBlocks;
  const walk = (T, m, to, then) => go(T, m, routeWalk(m.at || POINTS.mineRoad(), to, crossCount(T)), () => { m.at = to; if (then) then(); });
  function placeAt(m, p) { const last = p.inner.length ? p.inner[p.inner.length - 1] : [p.u, p.v]; m.u = last[0]; m.v = last[1]; m.at = p; m.path = null; }
  function lotOf(T, effortId) { return T.layout.lots.get(effortId); }
  function spotFor(T, effortId, agentId) {
    const lot = lotOf(T, effortId); if (!lot) return null;
    const here = world.snap.runs.filter(r => r.effortId === effortId && (r.status === 'running' || r.status === 'blocked')).map(r => r.agentId).sort();
    const idx = here.indexOf(agentId);
    return lotSpot(lot, 1 + Math.max(0, idx));
  }
  const leadSpot = (T, effortId) => { const lot = lotOf(T, effortId); return lot ? lotSpot(lot, 0) : null; };

  function arriveWorker(T, run, initial) {
    const m = addMover(T, { id: run.agentId, kind: 'walker', role: 'worker', town: T.id, runId: run.id, effortId: run.effortId, anim: 'walk' });
    const spot = spotFor(T, run.effortId, run.agentId);
    if (!spot) { removeMover(T, m); return; }
    const settle = () => { m.anim = run.status === 'blocked' ? 'stuck' : 'working'; m.restAnim = m.anim; };
    if (initial) { placeAt(m, spot); settle(); return; }
    if (hasRail(T.layout.stage)) {
      m.hidden = true;
      queueMail(T, { passengerIn: () => { m.hidden = false; placeAt(m, POINTS.platform()); walk(T, m, spot, settle); } });
    } else { placeAt(m, POINTS.mineRoad()); walk(T, m, spot, settle); }
  }
  function departWorker(T, m, failed) {
    m.anim = 'walk'; m.slumped = failed; m.restAnim = 'idle';
    if (hasRail(T.layout.stage)) {
      walk(T, m, POINTS.platform(), () => { T.waitingPlatform.add(m.id); queueMail(T, { passengerOut: m.id }); });
    } else walk(T, m, POINTS.mineRoad(), () => removeMover(T, m));
  }

  // Mail and passenger trains, coalesced: one train per 20 s window (decision M3). In a camp, a rider runs down the mine road instead.
  function queueMail(T, item) {
    const pm = T.pendingMail;
    if (item.msg) pm.msgs.push(item.msg);
    if (item.passengerIn) pm.passengersIn.push(item.passengerIn);
    if (item.passengerOut) pm.passengersOut.push(item.passengerOut);
    if (pm.since === null) pm.since = world.t;
  }
  function flushMail(T) {
    const pm = T.pendingMail;
    if (pm.since === null || world.t - pm.since < Math.min(20, settings.mailWindowS)) return;
    const msgs = pm.msgs.splice(0), ins = pm.passengersIn.splice(0), outs = pm.passengersOut.splice(0);
    pm.since = null;
    if (!hasRail(T.layout.stage)) { for (const f of ins) f(); for (const msg of msgs) runMessage(T, msg, POINTS.mineRoad(), 3.5); return; }
    const cars = ['loco']; if (msgs.length) cars.push('mail'); if (ins.length || outs.length) cars.push('passenger');
    requestTrain(T, {
      kind: 'mail', cars, stopCar: cars.includes('passenger') ? 'passenger' : 'mail', stopU: POINTS.platform().u, dwell: 3 + 0.5 * (ins.length + outs.length),
      onStop: () => {
        for (const f of ins) f();
        for (const id of outs) { const m = T.movers.get(id); if (m) { T.waitingPlatform.delete(id); m.anim = 'board'; removeMover(T, m); } }
        for (const msg of msgs) runMessage(T, msg, POINTS.platform(), 2.5);
      },
    });
  }
  // A runner carries a delivered message to the agent that receives it, waits 600 ms, and goes back.
  function runMessage(T, msg, from, speed) {
    const target = T.movers.get(msg.toAgentId);
    const to = target && target.at ? target.at : POINTS.townHall();
    const r = addMover(T, { id: nextId('runner'), kind: 'walker', role: 'runner', speed, anim: 'walk' });
    placeAt(r, from);
    walk(T, r, to, () => { r.dwell = 0.6; r.afterDwell = () => walk(T, r, hasRail(T.layout.stage) ? POINTS.telegraph() : POINTS.courthouse(), () => removeMover(T, r)); });
  }

  // Crates for merged PRs: with the scheduled train (decision M2, at most one per 90 s), or by wagon down the mine road in a camp.
  function scheduleCrates(T) {
    const due = world.t - T.lastScheduled >= Math.min(90, settings.scheduledTrainGapS);
    if (!T.refreshPending || !due) return;
    T.refreshPending = false; T.lastScheduled = world.t;
    const crates = T.pendingCrates.splice(0);
    if (!hasRail(T.layout.stage)) { crates.forEach((c, i) => setTimeoutSim(i * 2.5, () => sendWagon(T, c, 'mine'))); return; }
    if (!crates.length) { requestTrain(T, { kind: 'scheduled', cars: ['loco', 'freight'] }); return; }
    const cars = ['loco', ...Array.from({ length: Math.min(3, Math.ceil(crates.length / 3)) }, () => 'freight')];
    requestTrain(T, { kind: 'scheduled', cars, stopCar: 'freight', stopU: POINTS.freightShed().u, dwell: 4, onStop: () => crates.forEach((c, i) => setTimeoutSim(i * 2.5, () => sendWagon(T, c, 'yard'))) });
  }
  const timers = [];
  function setTimeoutSim(s, f) { timers.push({ at: world.t + s, f }); }

  function sendWagon(T, crate, from) {
    const lot = lotOf(T, crate.effortId); if (!lot) return;
    const w = addMover(T, { id: nextId('wagon'), kind: 'wagon', speed: 2, anim: 'walk' });
    world.stats.wagonsRun++;
    const target = (lot.u[0] + lot.u[1]) / 2;
    const residential = lot.district === 'residential';
    const pts = [];
    let dir;
    if (from === 'mine') {
      dir = 1; const L = roadLane(1);
      pts.push({ u: -4, v: L.v, lane: null });
      const stopU = residential ? nearestCross(T, target).cu : target;
      pts.push({ u: stopU, v: L.v, lane: L.id });
      w.stopIndex = pts.length - 1;
      pts.push({ u: T.layout.uEnd + 4, v: L.v, lane: L.id });
    } else {
      const k = 1; const s = crossStart(k); // the cross street beside the freight shed (rail block 1)
      const upU = s + CROSS_WAGON.minus;
      pts.push({ u: upU, v: 21.5, lane: null });
      dir = target >= upU ? 1 : -1; const L = roadLane(dir);
      pts.push({ u: upU, v: L.v, lane: `x${k}w:-` });
      const stopU = residential ? nearestCross(T, target).cu : target;
      pts.push({ u: stopU, v: L.v, lane: L.id });
      w.stopIndex = pts.length - 1;
      // on to the next cross street in the travel direction, then down it to the yard
      let k2 = Math.max(0, Math.min(T.layout.drawnBlocks, dir > 0 ? Math.ceil((stopU - 6) / 10) : Math.floor((stopU - 6) / 10)));
      if (k2 === k && dir < 0) k2 = Math.max(0, k - 1);
      const downU = crossStart(k2) + CROSS_WAGON.plus;
      pts.push({ u: downU, v: L.v, lane: L.id });
      pts.push({ u: downU, v: 21.5, lane: `x${k2}w:+` });
    }
    go(T, w, pts.slice(0, w.stopIndex + 1), () => {
      w.dwell = 1.5;
      w.afterDwell = () => {
        // drop: the crate is on the lot now
        T.delivered.set(crate.effortId, (T.delivered.get(crate.effortId) || 0) + 1);
        T.fx.push({ kind: 'crate-land', effortId: crate.effortId, t0: world.t, life: 0.6 });
        T.fx.push({ kind: 'dust', u: target, v: lot.entrance[1], t0: world.t, life: 0.8 });
        if (residential) porter(T, crate, nearestCross(T, target), lot);
        go(T, w, pts.slice(w.stopIndex), () => removeMover(T, w));
      };
    });
  }
  function nearestCross(T, u) { let best = null; for (let k = 0; k <= T.layout.drawnBlocks; k++) { const cu = crossStart(k) + 1; if (!best || Math.abs(cu - u) < Math.abs(best.cu - u)) best = { k, cu }; } return best; }
  function porter(T, crate, cross, lot) {
    const p = addMover(T, { id: nextId('porter'), kind: 'walker', role: 'porter', speed: 2.5, anim: 'walk' });
    placeAt(p, { u: cross.cu, v: 10, street: 'main-far', inner: [] });
    walk(T, p, lotSpot(lot, 2), () => { p.dwell = 0.4; p.afterDwell = () => removeMover(T, p); });
  }

  // ---- beats: at most 3 at once per town; queued beats older than 60 s jump to their end state.
  function beat(T, name, run) {
    world.stats.beats++;
    onBeat(T.id, name);
    if (T.beatsActive < 3) { T.beatsActive++; run(); setTimeoutSim(6, () => { T.beatsActive--; pump(T); }); }
    else T.beatQueue.push({ name, run, at: world.t });
  }
  function pump(T) {
    while (T.beatQueue.length && T.beatsActive < 3) {
      const b = T.beatQueue.shift();
      if (world.t - b.at > 60) continue; // its end state is already drawn from the facts
      T.beatsActive++; b.run(); setTimeoutSim(6, () => { T.beatsActive--; pump(T); });
    }
  }

  // ---- applying a snapshot
  world.apply = (snap, { initial = false } = {}) => {
    const prev = world.snap;
    world.snap = snap;
    const townIds = snap.towns.map(t => t.id);
    for (const id of townIds) {
      const T = town(id);
      const before = T.layout;
      T.layout = townLayout(snap, id);
      // A refresh must never move a building: compare every lot with the last layout.
      if (before) for (const [eid, lot] of before.lots) { const now = T.layout.lots.get(eid); if (now && now.id !== lot.id) { world.stats.moved++; console.warn(`town ${id}: ${eid} moved from ${lot.id} to ${now.id}`); } }
      if (before && before.stage !== T.layout.stage) { T.stageFx = { from: before.stage, to: T.layout.stage, t0: world.t }; beat(T, 'stage-up', () => {}); if (hasRail(T.layout.stage) && !hasRail(before.stage)) T.refreshPending = true; }
    }
    if (initial || !prev) { seedFigures(snap); return; }
    diff(prev, snap);
  };

  function seedFigures(snap) {
    for (const T of world.towns.values()) {
      for (const m of [...T.movers.values()]) removeMover(T, m);
      T.delivered = new Map(T.layout.efforts.map(e => [e.id, e.mergedPrs || 0]));
      T.pendingCrates = []; T.trainQueue = []; T.train = null;
    }
    for (const a of snap.agents) {
      const T = world.towns.get(a.town); if (!T) continue;
      if (a.role === 'chief') placeAt(addMover(T, { id: a.id, kind: 'walker', role: 'chief', anim: 'idle' }), POINTS.townHall());
      if (a.role === 'lead') {
        const m = addMover(T, { id: a.id, kind: 'walker', role: 'lead', anim: 'idle', effortId: a.effortId });
        const e = a.effortId && T.layout.byId.get(a.effortId);
        if (e && T.layout.lots.get(e.id)) { placeAt(m, leadSpot(T, e.id)); m.anim = m.restAnim = e.state === 'needs-you' ? 'waiting' : 'idle'; }
        else placeAt(m, POINTS.bench([...T.movers.values()].filter(x => x.role === 'lead' && !x.effortId).length));
      }
    }
    for (const r of snap.runs) if (r.status === 'running' || r.status === 'blocked') { const e = snap.efforts.find(x => x.id === r.effortId); if (e) arriveWorker(town(e.town), r, true); }
    if (settings.ambientPeople) for (const T of world.towns.values()) for (let i = 0; i < 4; i++) ambient(T, i);
  }
  // Held decision M1: off by default. Every figure is a board fact unless this setting is turned on.
  function ambient(T, i) {
    const m = addMover(T, { id: nextId('folk'), kind: 'walker', role: 'townsfolk', anim: 'walk', speed: 0.9 });
    const a = { u: 9 + i * 3, v: 10, street: 'main-far', inner: [] }, b = { u: T.layout.uEnd - 4 - i * 2, v: 14, street: 'main-near', inner: [] };
    placeAt(m, a);
    const loop = (x, y) => walk(T, m, y, () => { m.dwell = 2; m.afterDwell = () => loop(y, x); });
    loop(a, b);
  }

  function diff(prev, snap) {
    const pe = new Map(prev.efforts.map(e => [e.id, e]));
    for (const e of snap.efforts) {
      const T = world.towns.get(e.town); if (!T || !T.layout.lots.get(e.id)) continue;
      const was = pe.get(e.id);
      const lot = T.layout.lots.get(e.id);
      if (!was || was.state !== e.state) {
        T.fx.push({ kind: 'state', effortId: e.id, from: was ? was.state : null, to: e.state, t0: world.t, life: 1.2 });
        stateBeat(T, e, was ? was.state : null, lot);
      }
      if (was && (e.mergedPrs || 0) > (was.mergedPrs || 0)) for (let i = was.mergedPrs || 0; i < e.mergedPrs; i++) { T.pendingCrates.push({ effortId: e.id }); }
    }
    // runs
    const pr = new Map(prev.runs.map(r => [r.id, r]));
    for (const r of snap.runs) {
      const e = snap.efforts.find(x => x.id === r.effortId); if (!e) continue;
      const T = world.towns.get(e.town); if (!T) continue;
      const was = pr.get(r.id);
      if (!was && r.status === 'running') beat(T, 'worker-spawns', () => arriveWorker(T, r, false));
      else if (was && was.status !== r.status) {
        const m = T.movers.get(r.agentId);
        if (r.status === 'blocked') beat(T, 'worker-stuck', () => { if (m) { m.anim = m.restAnim = 'stuck'; } });
        else if (r.status === 'running' && m) { m.anim = m.restAnim = 'working'; }
        else if (['finished', 'stopped', 'failed'].includes(r.status) && m) beat(T, 'worker-leaves', () => departWorker(T, m, r.status === 'failed'));
      }
    }
    // inbox deliveries
    const pi = new Map(prev.inbox.map(i => [i.id, i]));
    for (const msg of snap.inbox) {
      const to = snap.agents.find(a => a.id === msg.toAgentId); if (!to) continue;
      const T = world.towns.get(to.town); if (!T) continue;
      const was = pi.get(msg.id);
      if (!was) T.fx.push({ kind: 'telegraph', t0: world.t, life: 1 });
      if ((!was || !was.deliveredAt) && msg.deliveredAt) beat(T, 'message-delivered', () => queueMail(T, { msg }));
    }
    // refreshes drive the scheduled train
    if ((snap.refreshes || 0) > (prev.refreshes || 0)) for (const T of world.towns.values()) T.refreshPending = true;
  }

  function stateBeat(T, e, from, lot) {
    const lead = [...T.movers.values()].find(m => m.role === 'lead' && m.effortId === e.id);
    const chief = [...T.movers.values()].find(m => m.role === 'chief');
    if (e.state === 'needs-you') beat(T, 'needs-you', () => {
      if (!lead) return;
      const home = leadSpot(T, e.id);
      walk(T, lead, hasRail(T.layout.stage) ? POINTS.telegraph() : POINTS.courthouse(), () => {
        T.fx.push({ kind: 'telegraph', t0: world.t, life: 1 });
        lead.dwell = 1; lead.afterDwell = () => walk(T, lead, home, () => { lead.anim = lead.restAnim = 'waiting'; });
      });
    });
    else if (from === 'needs-you' && e.state === 'with-agents') beat(T, 'answer', () => {
      if (lead) { lead.anim = lead.restAnim = 'idle'; }
      const r = addMover(T, { id: nextId('runner'), kind: 'walker', role: 'runner', speed: 2.5, anim: 'walk' });
      placeAt(r, hasRail(T.layout.stage) ? POINTS.telegraph() : POINTS.courthouse());
      walk(T, r, leadSpot(T, e.id), () => { r.dwell = 0.6; r.afterDwell = () => walk(T, r, POINTS.townHall(), () => removeMover(T, r)); });
    });
    else if (from === 'with-agents' && e.state === 'active') beat(T, 'agent-replies', () => {
      if (!chief) return;
      walk(T, chief, leadSpot(T, e.id), () => { chief.dwell = 6; chief.afterDwell = () => walk(T, chief, POINTS.townHall()); });
    });
    else if (e.state === 'shipped') beat(T, 'ships', () => { T.fx.push({ kind: 'band', t0: world.t, life: 4 }); T.fx.push({ kind: 'scaffold-down', effortId: e.id, t0: world.t, life: 1 }); });
    else if (e.state === 'closed') beat(T, 'closes', () => { if (lead) { lead.effortId = null; walk(T, lead, POINTS.bench(3)); } });
    else if (e.state === 'stale') beat(T, 'stale', () => { for (const m of T.movers.values()) if (m.role === 'worker' && m.effortId === e.id) departWorker(T, m, false); });
    else if (e.state === 'active' && (from === null || from === 'proposed')) beat(T, 'starts', () => { T.fx.push({ kind: 'dust', u: (lot.u[0] + lot.u[1]) / 2, v: lot.v[1] - 0.6, t0: world.t, life: 0.8 }); });
    else if (e.state === 'proposed') beat(T, 'proposed', () => {});
    else if (e.state === 'paused' || from === 'paused') beat(T, e.state === 'paused' ? 'paused' : 'resumed', () => {});
  }

  world.step = dt => {
    world.t += dt;
    for (let i = timers.length - 1; i >= 0; i--) if (timers[i].at <= world.t) { const f = timers[i].f; timers.splice(i, 1); f(); }
    for (const T of world.towns.values()) {
      flushMail(T); scheduleCrates(T);
      stepTrain(T, dt);
      for (const m of [...T.movers.values()]) stepMover(T, m, dt);
      T.fx = T.fx.filter(f => world.t - f.t0 < f.life);
      if (T.stageFx && world.t - T.stageFx.t0 > 4) T.stageFx = null;
    }
  };
  // Crates and storeys follow delivered PRs, so a storey rises when its crate lands, not when the PR merges.
  world.delivered = (T, e) => T.delivered.get(e.id) ?? (e.mergedPrs || 0);
  world.cratesShown = (T, e) => Math.min(3, world.delivered(T, e));
  // A trip between two points of a town, removed on arrival. Used by the lane check to crowd the lanes.
  world.trip = (townId, from, to, speed = 1.25) => {
    const T = world.towns.get(townId);
    const m = addMover(T, { id: nextId('trip'), kind: 'walker', role: 'townsfolk', speed, anim: 'walk' });
    placeAt(m, from); walk(T, m, to, () => removeMover(T, m));
    return m;
  };
  // Jump every trip to its end, for a tab that was hidden or for reduced motion.
  world.settle = () => { for (const T of world.towns.values()) for (const m of [...T.movers.values()]) if (m.path) { const end = m.path[m.path.length - 1]; m.u = end.u; m.v = end.v; m.i = m.path.length - 1; stepMover(T, m, 0); } };
  return world;
}
