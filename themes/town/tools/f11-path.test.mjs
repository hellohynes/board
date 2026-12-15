// The f11 camera path on layout D3 (check-f11.mjs with F11_LAYOUT=d3): the train comes in from past the east edge and
// stops 3 m short of P3's buffer stop, along one unbroken path with no turn back. Proved in node; the frame run itself needs a quiet machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planD3 } from '../../../town/engine/frontier/plan-d3.js';
import { trainPathD3 } from '../../../town/engine/frontier/path.js';
import { SITE } from '../../../town/engine/frontier/plan.js';

const plan = planD3({}), P = trainPathD3(plan.lines);

test('the path is unbroken, starts outside the map and ends 3 m short of the buffer stop of P3', () => {
  const steps = P.pts.slice(1).map((p, k) => Math.hypot(p.x - P.pts[k].x, p.z - P.pts[k].z));
  assert.ok(Math.max(...steps) <= 1.5, `a step of ${Math.max(...steps).toFixed(2)} m`);
  assert.ok(P.pts[0].x > SITE.x1, 'the path starts outside the map');
  const stop = plan.station.buffers.find(b => b.id === 'p3'), last = P.pts.at(-1);
  assert.ok(Math.hypot(last.x - stop.x, last.z - stop.z) < 0.01, 'the path runs to the buffer stop of P3');
  const head = P.pts.findIndex((p, k) => P.sAt[k] >= P.s1), p = P.pts[head];
  assert.ok(Math.abs(Math.hypot(p.x - stop.x, p.z - stop.z) - 3) < 0.5, `the train stops ${Math.hypot(p.x - stop.x, p.z - stop.z).toFixed(2)} m from the stop`);
  const first = P.pts[P.pts.findIndex((q, k) => P.sAt[k] >= P.s0)];
  assert.ok(P.s0 > 0 && Math.abs(first.x - (SITE.x1 + 12)) < 1, `the head starts ${(first.x - SITE.x1).toFixed(1)} m past the east edge, not 12`);
});

test('the path runs along the east line then P3 only, and the two lines meet', () => {
  assert.deepEqual([...new Set(P.pts.map(p => p.line))], ['rail:east', 'station:p3']);
  const k = P.pts.findIndex(p => p.line === 'station:p3'), a = P.pts[k - 1], b = P.pts[k];
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) <= 1.5, 'the lines meet');
});

// A train does not turn back on itself: no two steps in a row turn more than 90 degrees (round 8: the run ends on P3, which has no reversal).
test('the path never turns more than 90 degrees between steps', () => {
  const dir = k => [P.pts[k + 1].x - P.pts[k].x, P.pts[k + 1].z - P.pts[k].z];
  let worst = 0, at = null;
  for (let k = 0; k + 2 < P.pts.length; k++) { const a = dir(k), b = dir(k + 1), n = Math.hypot(...a) * Math.hypot(...b); if (n < 1e-9) continue; const turn = Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / n))) * 180 / Math.PI; if (turn > worst) { worst = turn; at = P.pts[k + 1]; } }
  assert.ok(worst <= 90, `a turn of ${worst.toFixed(0)} degrees at ${at.x.toFixed(1)}, ${at.z.toFixed(1)} (${at.line})`);
});
