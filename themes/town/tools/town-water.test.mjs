// Revised water and the east bridge rules (review L4). Run: node --test tools/town-water.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviseWater, bridgeCheck, crossingPoint, rectToWater, rectToLines } from './town-water.mjs';

// a 200 m square of ground at 0.5 m: a river 16 m wide running at 30 degrees off north, and a creek band in the west
function ground() {
  const res = 0.5, x0 = -100, z0 = -100, nx = 401, nz = 401, label = new Uint8Array(nx * nz);
  const dir = [Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * res, z = z0 + j * res, d = Math.abs(x * dir[1] - z * dir[0]);
    label[j * nx + i] = d <= 8 ? 1 : (Math.abs(x + 70) <= 2 ? 2 : 0);
  }
  const river = [[-dir[0] * 140, -dir[1] * 140], [dir[0] * 140, dir[1] * 140]];
  return { grid: { x0, z0, res, nx, nz, label }, river };
}
const line = [[-100, 0], [100, 0]];                       // the east line, running east-west across the river
const creekPts = [[100, 40], [60, 35], [30, 30]];
const spec = (at, lineDir) => ({ cross: { at, lineDir }, core: 10, ease: 30, half: 2.3, creek: { pts: creekPts, half: 2 } });

test('today the line crosses the skewed river too wide and off square: the bridge check fails', () => {
  const { grid } = ground(), at = (x, z) => { const i = Math.round((x - grid.x0) / grid.res), j = Math.round((z - grid.z0) / grid.res); return grid.label[j * grid.nx + i] === 1; };
  const r = bridgeCheck(line, at, [0, 0]);
  assert.equal(r.ok, false);
  assert.ok(r.wetM > 16 && r.offSquareDeg > 25, JSON.stringify(r));
});

test('the crossing window squares and narrows the river at the line: one wet run of at most 5 m, centered, square, banks clear', () => {
  const { grid, river } = ground(), c = crossingPoint(line, river);
  const w = reviseWater(grid, river, spec(c.at, c.lineDir));
  const r = bridgeCheck(line, w.wet, c.at);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.wetM <= 5 && r.centerErrM <= 0.25 && r.offSquareDeg <= 2);
});

test('outside the window the river is unchanged; the old creek is gone and the moved creek is wet', () => {
  const { grid, river } = ground(), c = crossingPoint(line, river), w = reviseWater(grid, river, spec(c.at, c.lineDir));
  const far = [Math.sin(Math.PI / 6) * 90, Math.cos(Math.PI / 6) * 90];
  assert.equal(w.water(...far), 1);                      // 90 m down the river, past core + ease
  assert.equal(w.water(-70, -50), 0);                     // the old creek
  assert.equal(w.water(60, 35), 3);                       // on the moved creek
});

test('the window eases: the channel moves less than its full shift at the window ends', () => {
  const { grid, river } = ground(), c = crossingPoint(line, river), w = reviseWater(grid, river, spec(c.at, c.lineDir));
  const ends = [w.window[0], w.window.at(-1)], core = w.window.filter(p => Math.abs(p.s) <= 10);
  for (const e of ends) assert.ok(e.w < 0.05);
  for (const p of core) assert.equal(p.w, 1);
});

test('rectangle distances are exact, not rounded to grid cells or probed along the axes only', () => {
  const grid = { x0: 0, z0: 0, res: 1, nx: 50, nz: 50 }, wetCell = 20 * 50 + 30;       // one wet cell at (30, 20)
  const d = rectToWater([10, 10, 25, 15], grid, q => q === wetCell, 20);
  assert.ok(Math.abs(d - Math.hypot(30 - 0.5 - 25, 20 - 0.5 - 15)) < 1e-9);              // diagonal from the corner
  assert.equal(rectToLines([0, 0, 10, 10], [[[-5, 5], [15, 5]]]), 0);                     // a line through the block
  assert.ok(Math.abs(rectToLines([0, 0, 10, 10], [[[13, -20], [13, 20]]]) - 3) < 1e-9);
});
