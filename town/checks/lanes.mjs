// Lane overlap check: runs the sample and its script headless for 240 simulated seconds at 30 steps a second,
// and at every step measures, for movers travelling a lane, whether two of them stand in the same half-tile cell.
// Prints numbers; exits 1 on any shared cell outside a counted stuck-guard pass.
import { readFileSync } from 'node:fs';
import { createSource } from '../data/source.js';
import { createWorld, lotSpot, POINTS } from '../engine/sim.js';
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

// Stress: 36 walkers on random trips between lots and civic doors in one town, started 0.4 s apart, for 120 s.
let rs = 7; const rnd = () => { rs = (rs * 1103515245 + 12345) % 2147483648; return rs / 2147483648; };
const T = world.towns.get('dialpad');
const spots = [...T.layout.lots.values()].map(l => lotSpot(l, Math.floor(rnd() * 3))).concat([POINTS.townHall(), POINTS.telegraph(), POINTS.platform(), POINTS.freightShed()]);
const before = { stuck: world.stats.stuckPasses, peak: world.stats.peakMovers };
let touchCross = 0, touchLot = 0, touchPass = 0, touchElse = 0, started = 0, sharedS = 0, pairsS = 0, minGapS = Infinity, peakS = 0;
for (let t = 0; t < 120; t += DT) {
  if (started < 36 && t >= started * 0.4) { const a = spots[Math.floor(rnd() * spots.length)], b = spots[Math.floor(rnd() * spots.length)]; if (a !== b) world.trip('dialpad', a, b, rnd() < 0.2 ? 2.5 : 1.25); started++; }
  world.step(DT);
  const on = []; for (const m of T.movers.values()) { const c = cellOf(m); if (c && !m.ghost) on.push({ m, ...c }); }
  peakS = Math.max(peakS, T.movers.size);
  // Physical overlap: two figures whose 0.25-tile footprints touch, anywhere; at a cross street walkers may pass through each other.
  const figs = [...T.movers.values()].filter(m => m.kind === 'walker' && !m.hidden && m.path);
  for (let i = 0; i < figs.length; i++) for (let j = i + 1; j < figs.length; j++) {
    const a = figs[i], b = figs[j]; if (Math.abs(a.u - b.u) >= 0.25 || Math.abs(a.v - b.v) >= 0.25) continue;
    const inLot = m => !m.path[m.i + 1]?.lane && [...T.layout.lots.values()].some(l => m.u >= l.u[0] && m.u < l.u[1] && m.v >= l.v[0] && m.v < l.v[1]);
    if (a.box && a.box === b.box) touchCross++; else if (inLot(a) && inLot(b)) touchLot++; else if ((a.passingUntil || 0) > world.t || (b.passingUntil || 0) > world.t) touchPass++; else { touchElse++; if (process.env.WHERE && touchElse % 10 === 1) console.log(`  touch t=${t.toFixed(1)} ${a.id}@${a.u.toFixed(2)},${a.v.toFixed(2)} seg ${a.path[a.i + 1]?.lane} box ${a.box} / ${b.id}@${b.u.toFixed(2)},${b.v.toFixed(2)} seg ${b.path[b.i + 1]?.lane} box ${b.box}`); }
  }
  for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) {
    const a = on[i], b = on[j]; if (a.lane !== b.lane) continue; pairsS++;
    minGapS = Math.min(minGapS, Math.abs(a.along - b.along));
    const cb = new Set(b.m.held); if ([...a.m.held].some(k => cb.has(k))) sharedS++;
  }
}
console.log(`stress: 36 trips in dialpad over 120 s, peak movers ${peakS}; same-lane pairs ${pairsS}; shared half-tile cells ${sharedS}; closest same-lane gap ${minGapS.toFixed(3)} tiles; stuck-guard passes ${world.stats.stuckPasses - before.stuck}; trips still walking ${[...T.movers.values()].filter(m => m.id.startsWith('trip')).length}`);
console.log(`stress: frames with touching figures: in a crossing box ${touchCross}, both inside one lot ${touchLot} (random trips can share a work spot; real figures get one spot each), during a stuck-guard pass ${touchPass}, anywhere else ${touchElse}`);
const gapOk = minGap > 0.5 && minGapS > 0.5 && touchElse === 0;
console.log(`${gapOk ? 'ok  ' : 'FAIL'} closest same-lane gap over 0.5 tiles and no touching figures anywhere except crossings, one lot, or a stuck-guard pass`);
process.exit(shared || sharedS || s.moved || !gapOk ? 1 : 0);
