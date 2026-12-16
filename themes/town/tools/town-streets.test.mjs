// Street access rules (review L2). Run: node --test tools/town-streets.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, accessCheck } from './town-streets.mjs';

// a main street, two side streets off it (T junctions), a cross street joining their far ends: one loop
const main = { id: 'main', kind: 'street', pts: [[-100, 0], [100, 0]] };
const west = { id: 'west', kind: 'street', pts: [[-50, 0], [-50, 60]] }, east = { id: 'east', kind: 'street', pts: [[50, 0], [50, 60]] };
const cross = { id: 'cross', kind: 'street', pts: [[-50, 60], [50, 60]] };
const spokes = { id: 'square walk', kind: 'walk', pts: [[0, 0], [0, 20]] };          // the square at (0, 20) off main
const freightRoad = { id: 'freight', kind: 'freight', pts: [[80, -40], [80, 0]] };
const square = [0, 20], freight = [80, -40];

test('T junctions split the through street, so a route can turn there', () => {
  const g = buildGraph([main, west]);
  assert.equal(g.edges.length, 3);                       // main cut at x -50 into two, plus the side street
  assert.ok(g.nodes.some(n => n.x === -50 && n.z === 0));
});

test('an entrance on the far cross street walks to the square and gets deliveries round the loop', () => {
  const r = accessCheck([main, west, east, cross, spokes, freightRoad], { entrances: [{ id: 'lot', at: [0, 64] }], square, freight });
  assert.equal(r.failing.length, 0);
  assert.equal(r.rows[0].walkM, 4 + 50 + 60 + 50 + 20);  // spur 4, cross to a side street, down it, along main, up the square walk
});

test('a disconnected street loop fails: no walk and no delivery', () => {
  const island = [{ id: 'i1', kind: 'street', pts: [[200, 100], [260, 100], [260, 150], [200, 150], [200, 100]] }];
  const r = accessCheck([main, west, east, cross, spokes, freightRoad, ...island], { entrances: [{ id: 'lot on the island', at: [230, 96] }], square, freight });
  assert.equal(r.failing.length, 1);
  assert.equal(r.rows[0].why, 'no walk to the square');
  assert.equal(r.rows[0].deliveryM, null);
});

test('deliveries never use the passenger forecourt: blocked when it is the only way, routed round when there is a bypass', () => {
  const fore = [{ ...main, id: 'main west', pts: [[-100, 0], [-10, 0]] }, { id: 'forecourt', kind: 'street', pts: [[-10, 0], [10, 0]], forecourt: true }, { ...main, id: 'main east', pts: [[10, 0], [100, 0]] }];
  const at = { entrances: [{ id: 'west lot', at: [-80, 4] }], square, freight };
  const blocked = accessCheck([...fore, spokes, freightRoad], at);
  assert.equal(blocked.rows[0].why, 'no delivery route off the forecourt');
  assert.ok(blocked.rows[0].walkM !== null);             // people may still walk across the forecourt
  const bypass = accessCheck([...fore, west, east, cross, spokes, freightRoad], at);
  assert.equal(bypass.failing.length, 0);
  assert.equal(bypass.rows[0].deliveryM, 40 + 30 + 60 + 100 + 60 + 30 + 4); // freight road, main to the east street, round the cross street, back down, west to the lot
});

test('an entrance with no street within reach fails', () => {
  const r = accessCheck([main, spokes, freightRoad], { entrances: [{ id: 'field', at: [0, -50] }], square, freight });
  assert.equal(r.rows[0].why, 'no street within reach');
});
