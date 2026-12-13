// Lane overlap check: runs the sample and its script headless for 240 simulated seconds at 30 steps a second,
// and at every step measures, for movers travelling a lane, whether two of them stand in the same half-tile cell.
// Prints numbers; exits 1 on any shared cell outside a counted stuck-guard pass.
import { readFileSync } from 'node:fs';
import { createSource } from '../data/source.js';
import { createWorld } from '../engine/sim.js';
import { SETTINGS } from '../config.js';

const file = new URL('../data/sample.json', import.meta.url);
const timers = [];
const src = createSource('sample', { fetchJson: async () => JSON.parse(readFileSync(file, 'utf8')), setTimer: (f, ms) => timers.push({ at: ms / 1000, f }), clearTimer: () => {}, now: () => '2026-12-13T12:00:00.000Z' });
const world = createWorld({ settings: SETTINGS });
await src.load();
src.subscribe((s, step) => (step && step.reset ? world.apply(s, { initial: true }) : world.apply(s)));
src.replay();
const DT = 1 / 30, END = 240;
let shared = 0, samples = 0, minGap = Infinity, laneSteps = 0;
const cellOf = m => { const to = m.path && m.path[m.i + 1]; if (!to || !to.lane) return null; const along = to.lane.startsWith('x') ? m.v : m.u; return { lane: to.lane, along }; };
for (let t = 0; t < END; t += DT) {
  for (const x of timers.filter(x => x.at <= world.t && !x.done)) { x.done = true; x.f(); }
  world.step(DT);
  for (const T of world.towns.values()) {
    const on = [];
    for (const m of T.movers.values()) { const c = cellOf(m); if (c && !m.ghost) on.push({ m, ...c }); }
    laneSteps += on.length;
    for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) {
      const a = on[i], b = on[j]; if (a.lane !== b.lane) continue;
      samples++;
      const gap = Math.abs(a.along - b.along); minGap = Math.min(minGap, gap);
      const ca = new Set(a.m.held), cb = new Set(b.m.held);
      if ([...ca].some(k => cb.has(k))) shared++;
    }
  }
}
const s = world.stats;
console.log(`simulated ${END}s at ${Math.round(1 / DT)} steps/s; mover-steps on lanes ${laneSteps}; same-lane pairs measured ${samples}`);
console.log(`shared half-tile cells ${shared}; closest same-lane gap ${minGap === Infinity ? 'n/a' : minGap.toFixed(3) + ' tiles'}`);
console.log(`stuck-guard passes ${s.stuckPasses}; peak movers in one town ${s.peakMovers} (cap 40); trains ${s.trainsRun}; wagons ${s.wagonsRun}; beats ${s.beats}; lots moved ${s.moved}`);
for (const T of world.towns.values()) console.log(`  ${T.id}: stage ${T.layout.stage}, ${T.layout.closed} closed and shipped, ${T.movers.size} movers at end`);
process.exit(shared || s.moved ? 1 : 0);
