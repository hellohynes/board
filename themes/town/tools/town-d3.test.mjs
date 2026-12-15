// Layout D3 (Addendum 13, option B). Run: node --test tools/town-d3.test.mjs
// Each geometry change runs on the round 4 parameters (must pass) and on round 3's (must fail). The water comes from
// fixtures/frontier-river-ne.json: the frontier sample's water at 1 m around the east crossing, sampled from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTerminal } from './terminal-geom.mjs';
import { crossingPoint, reviseWater, bridgeCheck } from './town-water.mjs';
import { accessCheck } from './town-streets.mjs';
import { D2, D3, ROUND2, SOUTH_B, SITE, civicFor, creekFor, goodsLane } from './town-d2.mjs';

const fx = JSON.parse(readFileSync(new URL('fixtures/frontier-river-ne.json', import.meta.url)));
const label = new Uint8Array(fx.nx * fx.nz); { let k = 0; for (const run of fx.labelRle.split(',').filter(Boolean)) { const v = +run[0], n = +run.slice(1); label.fill(v, k, k + n); k += n; } }
const grid = { x0: fx.x0, z0: fx.z0, res: 1, nx: fx.nx, nz: fx.nz, label };
const riverX = z => fx.river.reduce((b, p) => (Math.abs(p[1] - z) < Math.abs(b[1] - z) ? p : b))[0];
const inMap = ([x, z]) => x >= SITE.x0 && x <= SITE.x1 && z >= SITE.z0 && z <= SITE.z1;
const eastLine = P => buildTerminal(P).routes.find(r => r.id === 'P3:east').pts.map(p => [p.x, p.z]);
const RULE = { window: { core: 10, ease: 35, half: 2.3 }, creekHalf: 2, bridge: { maxWet: 5, maxErr: 0.25, maxDeg: 2, bank: 3 } };

test(`the buffer stops sit ${SOUTH_B} m south of round 2 (option B), not 30`, () => {
  const z = P => buildTerminal(P).routes.find(r => r.id === 'P2:north').pts[0].z;
  assert.equal(z(D3) - z(ROUND2), SOUTH_B);
  assert.notEqual(z(D2) - z(ROUND2), SOUTH_B);
});

test('the east line crosses the river inside the map (round 3: beyond the north edge)', () => {
  const c3 = crossingPoint(eastLine(D3), fx.river), c2 = crossingPoint(eastLine(D2), fx.river);
  assert.ok(c3 && inMap(c3.at), JSON.stringify(c3?.at));
  assert.ok(!c2 || !inMap(c2.at));
});

// the rail bridge rule on the crossing window: one wet run of at most 5 m, centered, square within 2 degrees, 3 m banks
const bridgeWith = creek => {
  const line = eastLine(D3).filter(p => inMap(p) && p[0] >= fx.x0), cross = crossingPoint(line, fx.river);
  const W = reviseWater(grid, fx.river, { cross, ...RULE.window, creek: { pts: creek, half: RULE.creekHalf } });
  return bridgeCheck(line, W.wet, cross.at, RULE.bridge);
};
test('the east rail bridge passes the bridge rule in the crossing window once the creek joins south of the line', () => {
  const after = bridgeWith(creekFor(D3, riverX));
  assert.equal(after.ok, true, JSON.stringify(after));
  const before = bridgeWith(creekFor(D2, riverX));                     // round 3's creek runs across the D3 east line
  assert.equal(before.ok, false);
  assert.equal(before.wetRuns, 2);
});

test('the civic square lies on the map, 6 m inside its edge (round 3 rule: south of Main Street, off the map)', () => {
  const inside = r => r[0] >= SITE.x0 + 6 && r[2] <= SITE.x1 - 6 && r[1] >= SITE.z0 + 6 && r[3] <= SITE.z1 - 6;
  assert.ok(inside(civicFor(D3).rect));
  assert.ok(!inside(civicFor({ ...D3, square: undefined }).rect));
});

// west of the station only Main Street crosses the railway; freight may not use the forecourt
test('a lot west of the station gets deliveries from the goods shed over the goods lane, not the forecourt', () => {
  const X = D3.X, MAIN = D3.zb + 28, fc = [X - 16, MAIN - 6, X + 20, MAIN + 6], door = [X + 24, D3.zb - 28], east = 19.25, west = -36.75, sq = civicFor(D3).center;
  const ways = [
    { id: 'Main Street', kind: 'street', half: 6, pts: [[-146, MAIN], [fc[0], MAIN]] }, { id: 'forecourt', kind: 'street', half: 6, forecourt: true, pts: [[fc[0], MAIN], [fc[2], MAIN]] }, { id: 'Main Street', kind: 'street', half: 6, pts: [[fc[2], MAIN], [75, MAIN]] },
    { id: 'east side street', kind: 'street', half: 5, pts: [[east, MAIN], [east, 0]] }, { id: 'freight road', kind: 'freight', half: 3, pts: [door, [east, door[1]]] },
    { id: 'west side street', kind: 'street', half: 5, pts: [[west, MAIN], [west, 0]] }, { id: 'square walk', kind: 'walk', pts: [[sq[0], MAIN], sq] },
  ];
  const lot = { entrances: [{ id: 'west lot', at: [west - 7, 100] }], square: sq, freight: door };
  assert.equal(accessCheck(ways, lot).rows[0].why, 'no delivery route off the forecourt');
  const gl = goodsLane(D3, fc), r = accessCheck([...ways, gl], lot).rows[0];
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(goodsLane(D2, fc), null);                                 // round 3 has streets south of the station instead
});
