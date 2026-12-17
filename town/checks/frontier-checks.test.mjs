// The checks that gate the frontier and the 3D town: they must fail when the behavior they guard breaks.
// node --test town/checks/frontier-checks.test.mjs   (no browser; the CLI cases run check-frontier.mjs and check-network.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { selectParts, walkChecks, gaugeFailures, railSeparation, FRONTIER_PARTS } from '../../themes/town/prototype/frontier-checks.mjs';
import { judge, failedChecks, networkPass, KNOWN_3D } from '../../themes/town/prototype/check-verdict.mjs';
import { RAIL_OFFSETS } from '../scene/rail-gauge.js';
import { planFrontier, frontierLayout, RAIL } from '../engine/frontier/plan.js';
import { panLimits, buildingExtent, EAST_MARGIN } from '../engine/frontier/pan-limits.js';

const proto = new URL('../../themes/town/prototype/', import.meta.url).pathname;
const W = new URL('../', import.meta.url);
const snap = JSON.parse(readFileSync(new URL('data/sample.json', W), 'utf8'));
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', W), 'utf8'));
const caps = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, W), 'utf8')).assets;
const plan = planFrontier({ snap, caps }), layout = frontierLayout(plan);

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

// ---- walks: the real plan through the real rule (the pack's boardwalk planner: decks are the walk, fills cover the gaps, 12 m clear)
const walkPlan = () => ({ walks: structuredClone(plan.walks), empty: structuredClone(plan.empty), lines: plan.lines, numbers: plan.numbers });
test('walkChecks: the planned Main Street walks pass every verify point, and the measurements are the plan\'s own', () => {
  const r = walkChecks(plan); assert.deepEqual(r.fails, []);
  assert.equal(r.measured.clearRoadwayM, plan.numbers.street.clear); assert.ok(r.measured.maxOverlapM2 < 0.01); assert.equal(r.measured.runGaps, 0); assert.equal(r.measured.doorsOnDecks, r.measured.decks);
  assert.ok(r.measured.walkingDepthM.min >= 1.78 - 0.011 && r.measured.walkingDepthM.max <= 2.0 + 0.011, 'walking depth 1.78 to 2 m: the wooden decks and the pack\'s 1.8 m brick walk');
  assert.ok(r.measured.brickJoints.count > 0 && r.measured.brickJoints.maxGapM < 0.011 && r.measured.brickJoints.maxTopDiffM < 0.001, 'every brick joint has no gap and no height difference');
});
test('walkChecks: a missing fill, an overlapping one, a narrowed roadway, and a walk on open frontage or an alley mouth each fail', () => {
  let p = walkPlan(); p.walks.fills.splice(p.walks.fills.findIndex(f => f.kind === 'join'), 1);
  assert.match(walkChecks(p).fails.join(), /m of walk at x/);
  p = walkPlan(); p.walks.fills.push({ ...p.walks.fills.find(f => f.kind === 'join') });
  assert.match(walkChecks(p).fails.join(), /overlaps/);
  p = walkPlan(); for (const d of p.walks.decks) if (d.side === 'N') d.z = d.z.map(v => v + 0.5);
  assert.match(walkChecks(p).fails.join(), /roadway|street edge/);
  p = walkPlan(); const e = p.empty[0]; p.walks.fills.push({ kind: 'join', side: e.side, x: (e.rect[0] + e.rect[2]) / 2, z: (e.rect[1] + e.rect[3]) / 2, width: 2, depth: 1.8, rot: e.side === 'N' ? 0 : Math.PI, brick: false });
  assert.match(walkChecks(p).fails.join(), /must stay open/);
  p = walkPlan(); const mouth = plan.lines.find(l => l.id === 'track:alley-north').pts.find(q => q[1] === plan.walks.edge.N); p.walks.modules.push({ model: 'walk-steps', x: mouth[0], z: mouth[1] - 0.75, rot: Math.PI / 2, side: 'N', end: true });
  assert.match(walkChecks(p).fails.join(), /alley-north mouth/);
});
test('walkChecks: planks along the street, steps descending toward the walk, a door off its deck, and a fill with no deck beside it fail', () => {
  let p = walkPlan(); p.walks.fills.find(f => f.depth >= 0.1).rot += Math.PI / 2;
  assert.match(walkChecks(p).fails.join(), /planks must run across/);
  p = walkPlan(); p.walks.modules[0].rot += Math.PI;
  assert.match(walkChecks(p).fails.join(), /descends the wrong way/);
  p = walkPlan(); p.walks.decks[0].door = [p.walks.decks[0].x[1] + 3, p.walks.decks[0].z[0]];
  assert.match(walkChecks(p).fails.join(), /off its deck/);
  p = walkPlan(); p.walks.fills.find(f => f.kind === 'join').x += 0.3;
  assert.match(walkChecks(p).fails.join(), /does not match a joint|does not touch a deck/);
});
test('walkChecks: a wooden piece against a brick building\'s deck fails', () => {
  const p = walkPlan(), b = p.walks.fills.find(f => f.brick) || p.walks.modules.find(m => m.model.startsWith('brick-')); assert.ok(b, 'the plan has brick walks');
  if (b.kind) b.brick = false; else b.model = 'walk-steps';
  assert.match(walkChecks(p).fails.join(), /touches the brick deck/);
});
test('walkChecks: no runs fails', () => assert.deepEqual(walkChecks({ walks: { runs: [] } }).fails, ['no walk runs']));
test('boardwalk.js still matches the active pack\'s helper (run themes/town/tools/boardwalk.mjs after a pack change)', () => {
  const r = spawnSync('node', [`${new URL('../../themes/town/tools/boardwalk.mjs', import.meta.url).pathname}`, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
});
test('paving.js still matches the active pack\'s helper (run themes/town/tools/paving.mjs after a pack change)', () => {
  const r = spawnSync('node', [`${new URL('../../themes/town/tools/paving.mjs', import.meta.url).pathname}`, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
});
test('brick frontage: at each walk depth the plan puts every deck-free block, its ten panels and its end steps where the pack\'s brickFrontage and brickEnd say', async () => {
  const { brickFrontage, brickEnd } = await import('../engine/frontier/paving.js');
  for (const depth of [1.8, 2]) {
    const pl = planFrontier({ snap, caps, brickDepth: depth }), E = pl.walks.edge, blocks = pl.buildings.filter(b => /-nodeck(-2m)?$/.test(b.model || ''));
    assert.ok(blocks.length > 0 && blocks.every(b => b.model.endsWith('-2m') === (depth === 2)), `${depth} m: the deck-free blocks are the ${depth} m ones`);
    for (const b of blocks) {
      const f = brickFrontage(b.model, b.x, E[b.side], b.side, 0), mine = pl.walks.panels.filter(p => p.id === b.id);
      assert.ok(Math.abs(b.mz - f.building.z) < 1e-3, `${b.id} stands at z ${b.mz}, the pack says ${f.building.z}`);
      assert.deepEqual(mine.map(p => [p.model, p.x, p.z, p.rot]), f.modules.map(m => [m.model, +m.x.toFixed(3), +m.z.toFixed(3), m.rot]), `${b.id} panels`);
      assert.equal(mine.length, 10, `${b.id} has ten panels`);
    }
    // a run that ends on a brick block ends in the pack's one step across the whole walk
    const brickRunEnds = pl.walks.runs.flatMap(r => [['left', r.x0, r.ids[0]], ['right', r.x1, r.ids[r.ids.length - 1]]].map(([end, x, id]) => ({ r, end, x, b: pl.buildings.find(q => q.id === id) }))).filter(e => /brick/.test(e.b.model));
    assert.ok(brickRunEnds.length > 0, `${depth} m: a run ends on a brick block`);
    for (const e of brickRunEnds) {
      const want = brickEnd(e.x, e.r.edge, e.r.side, e.end, depth, 0), got = pl.walks.modules.find(m => m.side === e.r.side && Math.abs(m.x - want.x) < 1e-3);
      if (e.r.openEnds?.some(x => Math.abs(x - want.x) < 1e-3)) continue;
      assert.ok(got && got.model === want.model && Math.abs(got.z - want.z) < 1e-3 && Math.abs(got.rot - want.rot) < 1e-6, `${e.b.id}: ${e.end} end step`);
    }
    assert.ok(pl.walks.modules.some(m => m.model.startsWith('walk-brick-step')), `${depth} m: the plan has a brick step`);
  }
});
test('walkChecks: a gap at a brick joint fails', () => {
  const p = walkPlan(), f = p.walks.fills.find(q => q.brick); assert.ok(f, 'the plan has a brick fill'); f.x += 0.3;
  assert.match(walkChecks(p).fails.join(), /gap at the brick joint|overlaps/);
});
test('the vendored planner reproduces the asset agent\'s recorded trial (boardwalk-checks.json): same joins, depths, curbs and clear roadway on both sides', async () => {
  const dir = new URL(`assets/packs/${active.version}/`, W), rec = JSON.parse(readFileSync(new URL('boardwalk-checks.json', dir), 'utf8')), { planWalkRun } = await import('../engine/frontier/boardwalk.js');
  const lots = [{ model: 'bank', x: -10.5 }, { model: 'brick-block-3-end', x: 0 }, { model: 'post-office-city', x: 10.5 }, { model: 'land-office-city', x: 16.5 }];   // the example in BOARDWALK.md
  for (const t of rec.trialRuns) {
    const r = planWalkRun({ assets: caps }, lots, { side: t.side, streetZ: -20, clear: rec.roadClearanceM, grade: 0, minDepth: 1.8 });
    assert.equal(r.curb, t.curb);
    // the record is from 2.0.4, when every walk was padded to 1.8 m; since 2.0.6 the planner keeps an inherited 1.78 m porch as it is
    const same = (got, want) => got === want || (want === 1.8 && got >= 1.78 && got < 1.8);
    assert.deepEqual(r.joints.map(j => [j.from, j.to].map(v => +v.toFixed(3))), t.joins.map(j => [j.from, j.to].map(v => +v.toFixed(3))), `${t.side} joints`);
    r.joints.forEach((j, i) => assert.ok(same(+j.depth.toFixed(3), +t.joins[i].depth.toFixed(3)), `${t.side} joint ${i} depth ${j.depth}, recorded ${t.joins[i].depth}`));
    r.placements.forEach((p, i) => assert.ok(same(+p.depth.toFixed(3), t.depths[i]), `${t.side} placement ${i} depth ${p.depth}, recorded ${t.depths[i]}`));
    assert.equal(r.placements.length, t.depths.length, `${t.side} placements`);
  }
  // 2.0.6 rebuilt the timber step (planks across the street), so the 2.0.4 record's triangle count no longer applies to it
  for (const [id, piece] of Object.entries(rec.pieces)) { const a = caps[id]; assert.deepEqual(a.deckEdges, piece.sockets, `${id} sockets`); if (id !== 'walk-steps') assert.equal(a.triangles, piece.triangles, `${id} triangles`); assert.deepEqual(a.sizeMeters, [1.5, 1.5], `${id} size`); }
});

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
const MID = 'brick-block-3-mid-nodeck';
const touching = (b, others, dir) => others.some(o => o !== b && o.side === b.side && o.rect[1] < b.rect[3] - 0.1 && o.rect[3] > b.rect[1] + 0.1 && Math.abs((dir > 0 ? o.rect[0] - b.rect[2] : b.rect[0] - o.rect[2])) <= 1.6 && (dir > 0 ? o.rect[0] >= b.rect[2] - 0.1 : o.rect[2] <= b.rect[0] + 0.1));
test('brick blocks: every blank +X wall meets a building, mid blocks have a block behind them, none overlaps', () => {
  const blocks = brickRects(plan); assert.ok(blocks.length > 0, 'the active pack draws brick blocks');
  const all = [...plan.buildings, ...plan.empty];
  for (const b of blocks) {
    const blank = b.rot === 0 ? 1 : -1;   // +X points east at rot 0 and west at rot pi
    assert.ok(touching(b, plan.buildings, blank), `${b.id}: its blank +X wall faces the street or an open gap`);
    const behind = touching(b, blocks, -blank);
    assert.equal(b.model === MID, behind, `${b.id}: ${b.model} with ${behind ? 'a' : 'no'} block on its open side`);
    for (const o of all) if (o !== b) assert.ok(o.rect[2] <= b.rect[0] + 0.01 || o.rect[0] >= b.rect[2] - 0.01 || o.rect[3] <= b.rect[1] + 0.01 || o.rect[1] >= b.rect[3] - 0.01, `${b.id} overlaps ${o.id}`);
  }
});
test('brick blocks: the same input gives the same plan, and a pack without them gets none', () => {
  assert.deepEqual(planFrontier({ snap, caps }).buildings, plan.buildings);
  const old = Object.fromEntries(Object.entries(caps).filter(([id]) => !id.startsWith('brick-block')));   // a pack without the brick blocks
  assert.equal(brickRects(planFrontier({ snap, caps: old })).length, 0);
});

// ---- pan limits: the camera can reach past every building's far edge (the east side stops EAST_MARGIN past it), and Denver keeps its box
test('panLimits: the frontier\'s west, north and south reach every building by the margin; the east stops EAST_MARGIN past the east-most building; Denver keeps its old box', () => {
  const old = { x: [-88, 88], z: [-100, 100] }, lim = panLimits(plan, old), e = buildingExtent(plan);
  assert.ok(lim.x[0] <= e.x[0] - e.margin && lim.z[0] <= e.z[0] - e.margin && lim.z[1] >= e.z[1] + e.margin);
  assert.equal(lim.x[1], e.x[1] + EAST_MARGIN);
  assert.ok(lim.x[0] <= old.x[0] && lim.z[0] <= old.z[0] && lim.z[1] >= old.z[1]);
  assert.ok(e.margin >= 10, `margin ${e.margin} covers the 15 m block's half diagonal`);
  const d3 = panLimits({ ...plan, d3: true }, old); assert.ok(d3.x[1] >= old.x[1] && d3.x[1] >= e.x[1] + e.margin);
});
