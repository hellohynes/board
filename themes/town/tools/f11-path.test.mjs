// The f11 camera path on layout D3 (check-f11.mjs with F11_LAYOUT=d3): the train comes in from past the east edge and
// stops 3 m short of P2's buffer stop, along one unbroken path. Proved in node; the frame run itself needs a quiet machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planD3 } from '../../../town/engine/frontier/plan-d3.js';
import { trainPathD3 } from '../../../town/engine/frontier/path.js';
import { SITE } from '../../../town/engine/frontier/plan.js';

const plan = planD3({}), P = trainPathD3(plan.lines);

test('the path is unbroken, starts outside the map and ends 3 m short of the buffer stop of P2', () => {
  const steps = P.pts.slice(1).map((p, k) => Math.hypot(p.x - P.pts[k].x, p.z - P.pts[k].z));
  assert.ok(Math.max(...steps) <= 1.5, `a step of ${Math.max(...steps).toFixed(2)} m`);
  assert.ok(P.pts[0].x > SITE.x1, 'the path starts outside the map');
  const stop = plan.station.buffers.find(b => b.id === 'p2'), last = P.pts.at(-1);
  assert.ok(Math.hypot(last.x - stop.x, last.z - stop.z) < 0.01, 'the path runs to the buffer stop');
  const head = P.pts.findIndex((p, k) => P.sAt[k] >= P.s1), p = P.pts[head];
  assert.ok(Math.abs(Math.hypot(p.x - stop.x, p.z - stop.z) - 3) < 0.5, `the train stops ${Math.hypot(p.x - stop.x, p.z - stop.z).toFixed(2)} m from the stop`);
  const first = P.pts[P.pts.findIndex((q, k) => P.sAt[k] >= P.s0)];
  assert.ok(P.s0 > 0 && Math.abs(first.x - (SITE.x1 + 12)) < 1, `the head starts ${(first.x - SITE.x1).toFixed(1)} m past the east edge, not 12`);
});

test('the trunk part starts at the trunk point nearest the crossover landing, not one past it', () => {
  const cross = plan.lines.find(l => l.id === 'rail:crossover').pts.at(-1), d = p => Math.hypot(p[0] - cross[0], p[1] - cross[1]);
  const nearest = Math.min(...plan.lines.find(l => l.id === 'rail:north').pts.map(d)), trunk = P.pts.find(p => p.line === 'rail:north');
  assert.ok(d([trunk.x, trunk.z]) <= nearest + 1e-9, `the trunk starts ${d([trunk.x, trunk.z]).toFixed(3)} m from the landing; the nearest trunk point is ${nearest.toFixed(3)} m`);
});

// A train does not turn back on itself: no two steps in a row turn more than 90 degrees. The path takes the crossover to
// P2 and reverses twice (east line, crossover, trunk, P2), which folds the 48 m consist over itself in the frame run. Pending
// until t1 decides the path's shape (end on P3, which has no reversal, or keep the turn-back as a camera-only path).
test('the path never turns more than 90 degrees between steps', { todo: 'the path shape awaits t1' }, () => {
  const dir = k => [P.pts[k + 1].x - P.pts[k].x, P.pts[k + 1].z - P.pts[k].z];
  let worst = 0, at = null;
  for (let k = 0; k + 2 < P.pts.length; k++) { const a = dir(k), b = dir(k + 1), n = Math.hypot(...a) * Math.hypot(...b); if (n < 1e-9) continue; const turn = Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / n))) * 180 / Math.PI; if (turn > worst) { worst = turn; at = P.pts[k + 1]; } }
  assert.ok(worst <= 90, `a turn of ${worst.toFixed(0)} degrees at ${at.x.toFixed(1)}, ${at.z.toFixed(1)} (${at.line})`);
});
