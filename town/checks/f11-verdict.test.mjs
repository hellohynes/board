// The f11 gate's pass/fail verdict and its per-frame draw counter (themes/town/prototype/f11-verdict.mjs).
// node --test town/checks/f11-verdict.test.mjs   (no browser: a stand-in renderer that resets like three does)
import test from 'node:test';
import assert from 'node:assert/strict';
import { f11Verdict, installPassCounter, meetsShare, PHASES } from '../../themes/town/prototype/f11-verdict.mjs';

const good = (over = {}) => ({ settled: true, errors: [], phasesSeen: PHASES, expectedPhases: PHASES, intervals: { n: 7201, within: 7201, over33: 0 }, ...over });

test('a clean run passes', () => assert.deepEqual(f11Verdict(good()), { pass: true, failures: [], warnings: [] }));

test('36 misses in 7,199 intervals fail: counts are compared raw, not as a rounded 99.50%', () => {
  const run = good({ intervals: { n: 7199, within: 7163, over33: 0 } });
  assert.equal((7163 / 7199 * 100).toFixed(2), '99.50'); // the old check rounded to this and passed
  assert.equal(f11Verdict(run).pass, false);
  assert.match(f11Verdict(run).failures[0], /36 of 7199/);
  assert.equal(f11Verdict(good({ intervals: { n: 7199, within: 7164, over33: 0 } })).pass, true); // 35 misses is inside the rule
});

test('the share rule is integer-exact at its edge', () => {
  assert.equal(meetsShare(995, 1000), true);
  assert.equal(meetsShare(994, 1000), false);
  assert.equal(meetsShare(0, 0), false);
});

test('one interval over 33 ms fails even with every other frame fast', () => {
  const v = f11Verdict(good({ intervals: { n: 7201, within: 7200, over33: 1 } }));
  assert.equal(v.pass, false); assert.match(v.failures.join(), /over 33 ms/);
});

test('a settling timeout fails', () => assert.equal(f11Verdict(good({ settled: false })).pass, false));
test('any page error fails', () => { const v = f11Verdict(good({ errors: ['TypeError: x'] })); assert.equal(v.pass, false); assert.match(v.failures[0], /TypeError/); });

test('a missing camera phase fails, including the repeated last hold', () => {
  assert.equal(f11Verdict(good({ phasesSeen: PHASES.filter(p => p !== 'zoom in') })).pass, false);
  const noLast = PHASES.slice(0, -1); // the first and last phase share a name; the multiset compare still sees one gone
  const v = f11Verdict(good({ phasesSeen: noLast })); assert.equal(v.pass, false); assert.match(v.failures[0], /hold, default view/);
});

test('no intervals at all fails', () => assert.equal(f11Verdict(good({ intervals: { n: 0, within: 0, over33: 0 } })).pass, false));

test('missing or disjoint GPU samples are reported as their own warning, not a failure', () => {
  const v = f11Verdict(good({ gpu: { missing: 12, disjoint: 3 } }));
  assert.equal(v.pass, true); assert.match(v.warnings[0], /12 frames without a sample, 3 disjoint/);
});

// A stand-in for three's renderer: render() draws a shadow pass (5 calls), resets its counters itself only when
// autoReset is on (as three does, right after the shadow pass), then draws the main pass (10 calls).
function fakeRenderer({ shadowCalls = 5, mainCalls = 10 } = {}) {
  const info = { autoReset: true, render: { calls: 0, triangles: 0 }, reset() { this.render.calls = 0; this.render.triangles = 0; } };
  const shadowMap = { render() { info.render.calls += shadowCalls; info.render.triangles += shadowCalls * 100; } };
  const r = { info, shadowMap, render() { shadowMap.render(); if (info.autoReset === true) info.reset(); info.render.calls += mainCalls; info.render.triangles += mainCalls * 100; } };
  return r;
}

test('the stand-in shows the problem: with automatic reset the counters hold only the main pass', () => {
  const r = fakeRenderer(); r.render(); assert.equal(r.info.render.calls, 10);
});

test('the pass counter reports every pass: all >= main, with the shadow pass counted', () => {
  const r = fakeRenderer(), orig = { render: r.render, shadowRender: r.shadowMap.render }, pc = installPassCounter(r, () => ({ t: 1.5 }));
  r.render(); r.render(); r.render();
  assert.equal(pc.rows.length, 3);
  for (const [k, row] of pc.rows.entries()) {
    assert.equal(row.frame, k); assert.equal(row.t, 1.5);
    assert.deepEqual(row.main, { calls: 10, triangles: 1000 }); // what earlier runs reported
    assert.deepEqual(row.shadow, { calls: 5, triangles: 500 });
    assert.deepEqual(row.all, { calls: 15, triangles: 1500 });
    assert.ok(row.all.calls >= row.main.calls && row.all.triangles >= row.main.triangles);
  }
  pc.restore();
  assert.equal(r.render, orig.render); assert.equal(r.shadowMap.render, orig.shadowRender); assert.equal(r.info.autoReset, true);
});

test('a render that throws still records its frame and restore() puts every handle back', () => {
  const r = fakeRenderer(); r.render = () => { r.shadowMap.render(); throw new Error('context lost'); };
  const pc = installPassCounter(r);
  assert.throws(() => r.render(), /context lost/);
  assert.equal(pc.rows.length, 1); assert.equal(pc.rows[0].shadow.calls, 5);
  pc.restore(); assert.equal(r.info.autoReset, true);
});
