// A station whose tracks run north-south (layout D3): the generator levels every platform track and the approach meets
// it, and a buffer stop turns to the stop's direction. Before the change both assumed an east-west station.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFormation } from '../../../town/engine/terrain-gen.js';
import { bufferStopParts } from '../../../town/engine/station.js';

const along = (x, z0, z1) => { const out = []; for (let z = z0; z <= z1 + 1e-9; z += 1) out.push([x, z]); return out; };
const HELD = 0.019;
// ground rises 3% toward the south; dry everywhere
const hAt = (x, z, water) => (water ? -10 : 0.03 * z);
const station = { town: 't', z: 153, span: [-5, 5], platform: [-5, 5], depotX: 0, tracks: [along(0, 0, 153), along(-4.5, 0, 153)], buffers: [{ id: 'p2', x: 0, z: 153, dir: [0, 1] }], switches: [], lines: [] };
const lines = [
  { id: 'station:t', kind: 'rail', half: 1.5, station: 't', pts: along(0, 0, 153) },
  { id: 'rail:p1', kind: 'rail', half: 1.5, maxGrade: HELD, pts: along(-4.5, 0, 153) },
  { id: 'rail:in', kind: 'rail', half: 1.5, maxGrade: HELD, pts: along(0, -200, 0) },
];
const byId = id => routeFormation(lines, [station], hAt).find(r => r.id === id);
const spanOf = r => r.pts.map((p, k) => (k ? Math.hypot(p[0] - r.pts[k - 1][0], p[1] - r.pts[k - 1][1]) : 0));

test('a north-south station\'s platform tracks are level along the whole platform', () => {
  const level = byId('station:t').f[0], p1 = byId('rail:p1');
  const worst = Math.max(...p1.f.map(v => Math.abs(v - level)));
  assert.ok(worst < 0.05, `rail:p1 is ${worst.toFixed(2)} m off the station level along the platform`);
});

test('the track approaching a north-south station meets the platform level within the held grade', () => {
  const level = byId('station:t').f[0], r = byId('rail:in'), ds = spanOf(r);
  assert.ok(Math.abs(r.f.at(-1) - level) < 0.05, `the approach ends ${(r.f.at(-1) - level).toFixed(2)} m from the platform level`);
  const worst = Math.max(...r.f.map((v, k) => (k ? Math.abs(v - r.f[k - 1]) / ds[k] : 0)));
  assert.ok(worst <= HELD + 1e-9, `grade ${(worst * 100).toFixed(2)}% over the held ${HELD * 100}%`);
});

test('a buffer stop given a direction of [0, 1] has its beam across the track, along x', () => {
  const { beam, posts } = bufferStopParts(station.buffers[0]);
  // three's rotateY(a) turns the beam's long axis (0, 1) to (sin a, cos a)
  const axis = [Math.sin(beam.rotY), Math.cos(beam.rotY)];
  assert.ok(Math.abs(Math.abs(axis[0]) - 1) < 1e-9 && Math.abs(axis[1]) < 1e-9, `beam long axis is ${axis.map(v => v.toFixed(2))}`);
  assert.ok(posts.every(p => p[1] < 153 && p[1] > 152.8), 'both posts stand across the track, on its side of the stop point');
  assert.ok(beam.at[1] < 153 && beam.at[1] > 152.8 && Math.abs(beam.at[0]) < 1e-9, 'the beam is centered on the track');
});
