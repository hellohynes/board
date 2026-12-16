// The checks that gate the frontier and the 3D town: they must fail when the behavior they guard breaks.
// node --test town/checks/frontier-checks.test.mjs   (no browser; the CLI cases run check-frontier.mjs and check-network.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { selectParts, walkFailures, gaugeFailures, railSeparation, FRONTIER_PARTS } from '../../themes/town/prototype/frontier-checks.mjs';
import { judge, failedChecks, networkPass, KNOWN_3D } from '../../themes/town/prototype/check-verdict.mjs';
import { RAIL_OFFSETS } from '../scene/rail-gauge.js';
import { planFrontier, frontierLayout, RAIL } from '../engine/frontier/plan.js';
import { panLimits, buildingExtent } from '../engine/frontier/pan-limits.js';

const proto = new URL('../../themes/town/prototype/', import.meta.url).pathname;
const W = new URL('../', import.meta.url);
const snap = JSON.parse(readFileSync(new URL('data/sample.json', W), 'utf8'));
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', W), 'utf8'));
const caps = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, W), 'utf8')).assets;
const plan = planFrontier({ snap, caps }), layout = frontierLayout(plan);
const walks = () => structuredClone(plan.walks);

// ---- part selection
test('selectParts: no argument is every part; an unknown or empty selection is an error', () => {
  assert.deepEqual(selectParts(undefined).parts, FRONTIER_PARTS);
  assert.deepEqual(selectParts('rail,lots'), { parts: ['rail', 'lots'] });
  for (const bad of ['bogus', '', 'rail,,lots', 'rail,nope', ',']) assert.ok(selectParts(bad).error, `"${bad}" must be rejected`);
});

test('check-frontier.mjs exits non-zero on an unknown or empty part and runs nothing', () => {
  const results = `${proto}check-frontier-results.json`, before = statSync(results).mtimeMs;
  for (const arg of ['bogus', '']) {
    const r = spawnSync('node', [`${proto}check-frontier.mjs`, arg], { encoding: 'utf8', timeout: 120000 });
    assert.notEqual(r.status, 0, `argument "${arg}" exited ${r.status}`);
    assert.doesNotMatch(r.stdout, /pass/, 'it must not print a pass line for a part that did not run');
  }
  assert.equal(statSync(results).mtimeMs, before, 'no results are written for a rejected selection');
});

// ---- walks: two full rows, both end steps, their orientation
test('walkFailures: the planned walks are whole', () => assert.deepEqual(walkFailures(plan.walks), []));

test('walkFailures: one whole row removed from a run fails', () => {
  const w = walks(), r = w.runs[0], zs = [...new Set(w.modules.filter(m => !m.end && m.side === r.side && m.x > r.x0 && m.x < r.x1).map(m => m.z))];
  w.modules = w.modules.filter(m => m.end || m.side !== r.side || m.x < r.x0 || m.x > r.x1 || m.z !== zs[0]);
  const f = walkFailures(w); assert.ok(f.length, 'a missing row must fail'); assert.match(f[0], /walk run 0/);
});

test('walkFailures: a gap in one row fails (the old unique-x count hid it when the other row filled the x)', () => {
  const w = walks(), r = w.runs[0], victim = w.modules.findIndex(m => !m.end && m.side === r.side && m.x > r.x0 + 6 && m.x < r.x1 - 6);
  w.modules.splice(victim, 1);
  assert.ok(walkFailures(w).some(m => /breaks at module|modules, not/.test(m)));
});

test('walkFailures: all steps removed fails', () => {
  const w = walks(); w.modules = w.modules.filter(m => !m.end);
  assert.equal(walkFailures(w).filter(m => /end steps/.test(m)).length, 2 * w.runs.length);
});

test('walkFailures: one end step removed, or turned the wrong way, or off the street edge fails', () => {
  let w = walks(); w.modules.splice(w.modules.findIndex(m => m.end), 1);
  assert.match(walkFailures(w).join(), /0 west end steps|0 east end steps/);
  w = walks(); w.modules.find(m => m.end).rot += Math.PI;
  assert.match(walkFailures(w).join(), /step turned/);
  w = walks(); w.modules.find(m => m.end).z += 1.5;
  assert.match(walkFailures(w).join(), /end steps/);
});

test('walkFailures: no runs fails', () => assert.deepEqual(walkFailures({ runs: [], modules: [] }), ['no walk runs']));

// ---- gauge: measured from the renderer's own offsets
test('gauge: the frontier rails measure the stated gauge from the renderer offsets', () => {
  assert.deepEqual(gaugeFailures(layout.net.lines, RAIL.gauge), []);
  assert.ok(Math.abs(railSeparation([[0, 0], [10, 0], [20, 4], [30, 12]]).min - 2 * RAIL_OFFSETS[1]) < 1e-9);
});

test('gauge: rails drawn at the wrong gauge fail, and a line with no rails fails', () => {
  assert.match(gaugeFailures(layout.net.lines, RAIL.gauge, [-0.8, 0.8]).join(), /not 1.44/);
  assert.match(gaugeFailures(layout.net.lines, RAIL.gauge, [-0.72, 0.5]).join(), /not 1.44/); // lopsided
  assert.deepEqual(gaugeFailures([{ id: 'road', kind: 'road', pts: [[0, 0], [1, 0]] }], 1.44), ['no rail lines to measure']);
});

// ---- exit decision for check-3d and check-network
const saved3d = () => ({ world: { pass: { relief: true, banks: false } }, bridges: { ada: { pass: false }, dialpad: { pass: true }, tools: { pass: false } }, crossings: { ada: { pass: true } }, clicks: { pass: true } });

test('judge: the known check-3d failures are reported and do not fail the run', () => {
  assert.deepEqual(failedChecks(saved3d()), ['bridges.ada', 'bridges.tools', 'world.banks']);
  const j = judge(saved3d(), KNOWN_3D); assert.equal(j.ok, true); assert.deepEqual(j.known, ['bridges.ada', 'bridges.tools', 'world.banks']);
});

test('judge: a new false check fails the run, in a flag object or a section', () => {
  const a = saved3d(); a.crossings.ada.pass = false; assert.deepEqual(judge(a, KNOWN_3D).fresh, ['crossings.ada']);
  const b = saved3d(); b.world.pass.rail = false; assert.deepEqual(judge(b, KNOWN_3D).fresh, ['world.rail']);
  const c = saved3d(); c.clicks.pass = false; assert.equal(judge(c, KNOWN_3D).ok, false);
});

test('judge: strict mode fails on the known ones too; a fixed one is reported; a part not run is not "fixed"', () => {
  assert.equal(judge(saved3d(), KNOWN_3D, { strict: true }).fresh.length, 3);
  const fixed = saved3d(); fixed.bridges.ada.pass = true;
  assert.deepEqual(judge(fixed, KNOWN_3D).fixed, ['bridges.ada']);
  assert.deepEqual(judge({ clicks: { pass: true } }, KNOWN_3D).fixed, []);
});

test('networkPass: each stated condition flips its own flag', () => {
  const ok = { maxAxisRunM: 4, platIntrusions: 0, railRoadMinM: 5, multiCross: [] };
  assert.deepEqual(Object.values(networkPass(ok)), [true, true, true, true]);
  assert.equal(networkPass({ ...ok, maxAxisRunM: 10 }).axisRuns, false);
  assert.equal(networkPass({ ...ok, platIntrusions: 1 }).platIntrusions, false);
  assert.equal(networkPass({ ...ok, railRoadMinM: 3 }).railRoadClear, false);
  assert.equal(networkPass({ ...ok, multiCross: ['a|river'] }).singleCrossings, false);
});

test('check-network.mjs: exit 0 on the known failures, non-zero with --strict (a required condition is false)', () => {
  const run = args => spawnSync('node', [`${proto}check-network.mjs`, ...args], { encoding: 'utf8', timeout: 120000 });
  const known = run([]), strict = run(['--strict']);
  assert.equal(known.status, 0, known.stdout.slice(-400));
  assert.notEqual(strict.status, 0, '--strict must fail on the sample');
  assert.match(strict.stdout, /network: FAIL regions\./);
});

// ---- brick blocks (pack 2.0.3): the real plan through the real rule
const brickRects = p => p.buildings.filter(b => b.model?.startsWith('brick-block-3-'));
const touching = (b, others, dir) => others.some(o => o !== b && o.side === b.side && o.rect[1] < b.rect[3] - 0.1 && o.rect[3] > b.rect[1] + 0.1 && Math.abs((dir > 0 ? o.rect[0] - b.rect[2] : b.rect[0] - o.rect[2])) <= 1.6 && (dir > 0 ? o.rect[0] >= b.rect[2] - 0.1 : o.rect[2] <= b.rect[0] + 0.1));
test('brick blocks: every blank +X wall meets a building, mid blocks have a block behind them, none overlaps', () => {
  const blocks = brickRects(plan); assert.ok(blocks.length > 0, 'the active pack draws brick blocks');
  const all = [...plan.buildings, ...plan.empty];
  for (const b of blocks) {
    const blank = b.rot === 0 ? 1 : -1;   // +X points east at rot 0 and west at rot pi
    assert.ok(touching(b, plan.buildings, blank), `${b.id}: its blank +X wall faces the street or an open gap`);
    const behind = touching(b, blocks, -blank);
    assert.equal(b.model === 'brick-block-3-mid', behind, `${b.id}: ${b.model} with ${behind ? 'a' : 'no'} block on its open side`);
    for (const o of all) if (o !== b) assert.ok(o.rect[2] <= b.rect[0] + 0.01 || o.rect[0] >= b.rect[2] - 0.01 || o.rect[3] <= b.rect[1] + 0.01 || o.rect[1] >= b.rect[3] - 0.01, `${b.id} overlaps ${o.id}`);
  }
});
test('brick blocks: the same input gives the same plan, and a pack without them gets none', () => {
  assert.deepEqual(planFrontier({ snap, caps }).buildings, plan.buildings);
  const old = JSON.parse(readFileSync(new URL('assets/packs/2.0.1/asset-capabilities.json', W), 'utf8')).assets;
  assert.equal(brickRects(planFrontier({ snap, caps: old })).length, 0);
});

// ---- pan limits: the camera can reach past every building's far edge, and no side is narrower than before
test('panLimits: every building edge is inside the limits by the margin, and the old box is kept', () => {
  const old = { x: [-88, 88], z: [-100, 100] }, lim = panLimits(plan, old), e = buildingExtent(plan);
  assert.ok(lim.x[0] <= e.x[0] - e.margin && lim.x[1] >= e.x[1] + e.margin && lim.z[0] <= e.z[0] - e.margin && lim.z[1] >= e.z[1] + e.margin);
  assert.ok(lim.x[0] <= old.x[0] && lim.x[1] >= old.x[1] && lim.z[0] <= old.z[0] && lim.z[1] >= old.z[1]);
  assert.ok(e.margin >= 10, `margin ${e.margin} covers the 15 m block's half diagonal`);
});
