// Lanes stress check on the 3D layout: every region of the sample, many workers walking in and out and
// many messages by train, coach and runner at once. Movers keep to one-way lanes in 1.5 m cells; two never
// hold the same cell, and nobody waits forever. Run: node --test town/checks/traffic.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../vendor/three/three.module.js';
import { layoutBoard } from '../engine/region.js';
import { createMovers } from '../scene/movers.js';

// Movers draw people and horses through scene/figures.js, which needs the glb models and a browser. The
// lanes do not depend on them, so this check passes plain stand-ins with the same play/action surface.
function stubFigures(group) {
  const make = ({ x = 0, y = 0, z = 0, yaw = 0, parent = group } = {}) => {
    const root = new T.Group(); root.position.set(x, y, z); root.rotation.y = yaw; parent.add(root);
    const action = () => ({ time: 0, timeScale: 1, getClip: () => ({ duration: 1 }), isRunning: () => false });
    return { root, current: null, inView: false, action, play(name) { this.current = name; return action(); }, clipTime: () => 0, dispose() { root.parent?.remove(root); } };
  };
  return { worker: make, horse: make, prop: (kind, o) => make(o), gait: { worker: { metersPerSecond: 1.26 }, horse: { metersPerSecond: 2 } } };
}

const sample = JSON.parse(readFileSync(new URL('../data/sample.json', import.meta.url)));

function run(region, { workersPerEffort, messages, seconds }) {
  const board = layoutBoard(sample), layout = board.regions.find(r => r.region === region);
  const logs = [], group = new T.Group(), movers = createMovers(group, layout, () => 0, { reduced: () => false, log: t => logs.push(t), townsfolkPerTown: 2, figures: stubFigures(group) });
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
    assert.ok(r.left <= r.folk, `${r.left} movers still out after ${400} s (townsfolk ${r.folk})`);
  });
}
