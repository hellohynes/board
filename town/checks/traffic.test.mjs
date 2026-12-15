// Lanes stress check on the 3D layout: every region of the sample, many workers walking in and out and
// many messages by train, coach and runner at once. Movers keep to one-way lanes in 1.5 m cells; two never
// hold the same cell, and nobody waits forever. Run: node --test town/checks/traffic.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../vendor/three/three.module.js';
import { layoutBoard, PLAT, TILE_M, streetEnds } from '../engine/region.js';
import { createMovers } from '../scene/movers.js';

// Movers draw people and horses through scene/figures.js, which needs the glb models and a browser. The
// lanes do not depend on them, so this check passes plain stand-ins with the same play/action surface.
function stubFigures(group) {
  const make = ({ x = 0, y = 0, z = 0, yaw = 0, parent = group } = {}) => {
    const root = new T.Group(); root.position.set(x, y, z); root.rotation.y = yaw; parent.add(root);
    const action = () => ({ time: 0, timeScale: 1, getClip: () => ({ duration: 1 }), isRunning: () => false });
    return { root, current: null, inView: false, action, play(name) { this.current = name; return action(); }, clipTime: () => 0, dispose() { root.parent?.remove(root); }, fadeIn() { return this; }, fadeOut(sec, then = () => this.dispose()) { then(); return this; } };
  };
  return { worker: make, horse: make, prop: (kind, o) => make(o), gait: { worker: { metersPerSecond: 1.26 }, horse: { metersPerSecond: 2 } } };
}

// Boardwalks, their end steps and a door per Main Street lot, laid out as scene/buildings.js lays them (that module
// needs the models), so townsfolk and workers share the walk lanes here too.
function walkPlaces(layout) {
  const walks = [], steps = [], picks = [];
  for (const t of layout.all) {
    const O = t.origin, Zw = v => (O[1] + v) * TILE_M, lots = (t.units || []).filter(u => u.v?.[1] === PLAT.rows[1].lots[1]);
    if (!lots.length) continue;
    const [w, e] = streetEnds(t), xa = Math.max(w[0] * TILE_M, (O[0] + Math.min(...lots.map(u => u.u[0]))) * TILE_M), xb = Math.min(e[0] * TILE_M, (O[0] + Math.max(...lots.map(u => u.u[1]))) * TILE_M);
    const north = [Zw(PLAT.rows[1].lots[1]) + 0.9, Zw(PLAT.rows[1].lots[1]) + 2.1], south = [Zw(PLAT.rows[1].road[1]) - 2.0, Zw(PLAT.rows[1].road[1]) - 0.45], cx = (xa + xb) / 2;
    walks.push({ town: t.id, side: 'north', x: [xa, xb], z: north }, { town: t.id, side: 'south', x: [xa, xb], z: south }, { town: t.id, side: 'crossing', x: [cx - 0.8, cx + 0.8], z: [north[1], south[0]] });
    for (const [side, z] of [['north', north], ['south', south]]) for (const x of [xa - 0.225, xb + 0.225]) steps.push({ town: t.id, side, at: [x, (z[0] + z[1]) / 2] });
    for (const u of lots) { const x0 = (O[0] + u.u[0]) * TILE_M, x1 = (O[0] + u.u[1]) * TILE_M; picks.push({ id: `${t.id}:${u.u[0]}`, town: t.id, efforts: u.efforts, box: [x0, 0, north[0] - 12, x1, 6, north[0]], info: { entrance: [(x0 + x1) / 2, north[0]], doorX: (x0 + x1) / 2 } }); }
  }
  return { walks, steps, picks };
}

const sample = JSON.parse(readFileSync(new URL('../data/sample.json', import.meta.url)));

function run(region, { workersPerEffort, messages, seconds }) {
  const board = layoutBoard(sample), layout = board.regions.find(r => r.region === region);
  const logs = [], group = new T.Group(), movers = createMovers(group, layout, () => 0, { reduced: () => false, log: t => logs.push(t), townsfolkPerTown: 2, figures: stubFigures(group), ...walkPlaces(layout) });
  const efforts = layout.towns.flatMap(t => [t.effort, ...t.subs]).filter(e => e && !['closed', 'stale'].includes(e.state));
  const runs = efforts.flatMap(e => Array.from({ length: workersPerEffort }, (_, k) => ({ id: `${e.id}:w${k}`, effortId: e.id, status: 'running' })));
  movers.syncRuns(runs);
  const ids = layout.towns.map(t => t.id), msgs = [];
  for (let k = 0; k < messages; k++) msgs.push({ id: `m${k}`, from: k % 3 === 0 ? 'seat' : ids[k % ids.length], to: ids[(k * 7 + 3) % ids.length] });
  movers.syncMessages(msgs);
  const dt = 1 / 30; let peak = 0;
  for (let t = 0; t < seconds; t += dt) {
    if (Math.abs(t - seconds / 2) < dt / 2) movers.syncRuns(runs.map(r => ({ ...r, status: 'done' }))); // everyone walks home halfway
    movers.step(dt, t); peak = Math.max(peak, movers.traffic.movers.size);
  }
  const s = movers.traffic.stats, delivered = logs.filter(l => /delivered/.test(l)).length, noRoute = logs.filter(l => /no route/.test(l)).length;
  return { region, folk: movers.counts().folk, workers: runs.length, messages, peak, left: movers.traffic.movers.size, sharedCells: s.sharedCells, maxBlockedS: +s.maxBlockedS.toFixed(1), minGap: +s.minGap.toFixed(3), admitted: s.admitted, delivered, noRoute };
}

for (const region of ['ada', 'dialpad', 'tools']) {
  test(`lanes under load in ${region}: no shared cells, everyone arrives`, () => {
    const r = run(region, { workersPerEffort: 4, messages: 24, seconds: 400 });
    console.log(JSON.stringify(r));
    assert.equal(r.sharedCells, 0, 'two movers held one cell');
    assert.equal(r.noRoute, 0, 'a message had no route');
    assert.equal(r.delivered, r.messages, 'every message is delivered');
    assert.ok(r.minGap >= 0, `gap ${r.minGap}`);
    assert.ok(r.folk > 0, 'townsfolk walk the boardwalks');
    assert.ok(r.left <= r.folk, `${r.left} movers still out after ${400} s (townsfolk ${r.folk})`);
  });
}
