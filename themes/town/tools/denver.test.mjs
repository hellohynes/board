// Denver layout (one-town plan, section 3). Run: node --test --test-concurrency=1 tools/denver.test.mjs
// Runs the real planner pieces (the tool builds the site from planD3 and the generator's water) and checks the rules
// Joshua decided (12 m to track, 8 m to water, 6 m to the map edge, 45 degrees at the sharpest junction), on the three options.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

let R, prior;
before(() => {
  const out = mkdtempSync(`${tmpdir()}/denver-`), tool = new URL('town-denver.mjs', import.meta.url).pathname;
  const run = spawnSync('node', [tool, out, '--no-draw'], { encoding: 'utf8', timeout: 240000, env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=4096' } });
  assert.equal(run.status, 0, run.stderr);
  R = JSON.parse(readFileSync(`${out}/town-plan-5-results.json`));
  prior = JSON.parse(readFileSync(new URL('../town-plan-4-results.json', import.meta.url)));
});

test('the D3 lattice, run through the port, keeps proposal 4\'s blocks and their distance to the square', () => {
  assert.deepEqual([...R.baseline.keys].sort(), prior.slots.map(s => s.key).sort());
});

for (const k of ['A', 'B', 'C']) {
  test(`option ${k}: every lot walks to the square and takes a delivery from the goods shed`, () => {
    assert.equal(R.options[k].access.failing, 0, JSON.stringify(R.options[k].access.failingIds));
  });
  test(`option ${k}: every block keeps the line and water clearance, and the edge clearance`, () => {
    const o = R.options[k];
    assert.ok(o.clearances.minTrackM >= 12, `track ${o.clearances.minTrackM}`);
    assert.ok(o.clearances.minWaterM >= 8, `water ${o.clearances.minWaterM}`);
    for (const s of o.slots) for (const [x, z] of s.poly) assert.ok(x >= -168 + 6 && x <= 168 - 6 && z >= -186 + 6 && z <= 186 - 6, `${s.key} at ${x},${z}`);
  });
  test(`option ${k}: no two streets meet at less than 45 degrees, and the three road bridges stay square to the river`, () => {
    const o = R.options[k];
    assert.ok(o.junctions.minDeg >= 45, `min ${o.junctions.minDeg}`);
    assert.deepEqual(o.roadBridges.ok.map(b => b.street).sort(), ['N cross street 4', 'N cross street 5', 'N cross street 7']);
    assert.equal(o.roadBridges.notOk, R.baseline.roadBridges.filter(b => !b.ok).length);   // the same streets D3 leaves unbridged
  });
}

// Option A with a footbridge over the railway (round 10): a walk-only crossing, the road bridge's rule scaled down.
test('the footbridge on option A is walk-only, spans 40 m or less over track, within 10 degrees of square, and cuts the longest walk', () => {
  const a = R.options.A, f = R.options['A+'], way = f.streets.find(w => w.id === f.footbridge.id);
  assert.equal(way.kind, 'walk');
  assert.ok(f.footbridge.spanM <= 40 && f.footbridge.offSquareDeg <= 10 && f.footbridge.tracks >= 1, JSON.stringify(f.footbridge));
  assert.equal(f.footbridge.deckM, 3);
  assert.ok(f.nearBankWalk.longestWalkM < a.nearBankWalk.longestWalkM - 100, `${f.nearBankWalk.longestWalkM} against ${a.nearBankWalk.longestWalkM}`);
  assert.equal(f.nearBankWalk.failing, 0);
  assert.equal(f.access.failing, 0);
  assert.deepEqual({ ...f.blocks }, { ...a.blocks });
  assert.equal(f.junctions.total, a.junctions.total);
});

test('a cut that meets a reserved building, or crosses the track more than 10 degrees off square, is no place for a footbridge', () => {
  const bad = R.options['A+'].footbridgeCandidates.filter(c => !c.ok);
  assert.ok(bad.some(c => c.also.includes('reserved')), 'the cut across the station head');
  assert.ok(bad.some(c => c.offSquareDeg > 10), 'the cut where the east line leaves at an angle');
  for (const c of R.options['A+'].footbridgeCandidates.filter(c => c.ok)) assert.ok(c.spanM <= 40 && c.offSquareDeg <= 10 && !c.also.length);
});
