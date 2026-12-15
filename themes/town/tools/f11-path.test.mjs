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
  assert.ok(P.s0 > 0 && P.pts[P.pts.findIndex((q, k) => P.sAt[k] >= P.s0)].x <= SITE.x1 + 12 + 1, 'the head starts 12 m past the east edge');
});
