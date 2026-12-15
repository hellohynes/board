// Station geometry for layout D2 (Addenda 11 and 12). Run: node --test tools/terminal-geom.test.mjs
// Each rule runs on the round 3 parameters (must pass) and on round 2's (must fail): the test that failed before the
// change and passes after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTerminal } from './terminal-geom.mjs';
import { releasePlan, shedWalls } from './terminal-release.mjs';
import { consistFrom } from './trunk-geom.mjs';
import { D2, ROUND2, STRAIGHT, SOUTH } from './town-d2.mjs';

const TOWN = new URL('../../../town/', import.meta.url);
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', TOWN)));
const train = consistFrom(JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, TOWN))));
const cons = { train, engine: train.slice(0, 2), stock: train.slice(2) };

// straight from each platform track's buffer stop to its first curve (turnout closures count)
const straightM = g => Math.min(...['P1', 'P2', 'P3'].flatMap(k => g.routes.filter(r => r.from === k && !r.drawOnly).map(r => r.pts.find(p => p.k)?.s ?? Infinity)));
test(`every platform track runs straight ${STRAIGHT} m from its buffer stop (was 53 m)`, () => {
  assert.ok(straightM(buildTerminal(D2)) >= STRAIGHT - 1e-6);
  assert.ok(straightM(buildTerminal(ROUND2)) < STRAIGHT);
});

test(`the buffer stops sit ${SOUTH} m south of round 2`, () => {
  const z = P => buildTerminal(P).routes.find(r => r.id === 'P2:north').pts[0].z;
  assert.equal(z(D2) - z(ROUND2), SOUTH);
});

// segment intersection with a closed outline
const crosses = (pts, outline) => { const o = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])); const E = outline.map((p, i) => [p, outline[(i + 1) % outline.length]]); for (let i = 1; i < pts.length; i++) for (const [c, d] of E) { const a = [pts[i - 1].x, pts[i - 1].z], b = [pts[i].x, pts[i].z]; if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) return true; } return false; };
const shedConflicts = P => {
  const g = buildTerminal(P), out = [];
  for (const s of g.sheds) {
    const box = shedWalls(s, 4, Math.min(26, s.len + 8)).outline;
    for (const r of g.routes) if (crosses(r.pts, box)) out.push(`${r.id} through the ${s.id}`);
    for (const o of g.sheds.filter(o => o !== s)) if (crosses(o.pts.filter(p => p.s > o.pointsS), box)) out.push(`${o.id} siding through the ${s.id}`);
  }
  return out;
};
test('no track runs through a shed: the carriage branch no longer cuts the loco shed (review L1)', () => {
  assert.deepEqual(shedConflicts(D2), []);
  assert.ok(shedConflicts(ROUND2).includes('carriage shed siding through the loco shed'));
});

test('engine release: E2 from the loco shed takes the stock out of P1, P2, P3 and G and E1 reaches the shed, every other track occupied', () => {
  const after = releasePlan(buildTerminal(D2), D2, cons);
  assert.equal(after.ok, true, JSON.stringify(after.cases.flatMap(c => c.steps.filter(s => s.offTrack || s.nearestStandingM < 1.4))));
  assert.ok(after.spaceSouthOfPointsM >= 9 + 0.5 + 1.4);                      // an engine and tender fits between the standing train and the points
  const before = releasePlan(buildTerminal(ROUND2), ROUND2, cons);
  assert.equal(before.ok, false);
  assert.equal(before.spaceSouthOfPointsM, 5);                                // the review's 5 m, less than the 6.2 m engine
});
