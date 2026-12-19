// The Denver layout the page draws (engine/frontier/denver-site.js) holds to the drawing round's recorded option A+: same
// blocks, same square, same footbridge. No browser. run: node --test town/checks/denver-site.test.mjs
// Needs the art cache only for the capability file (themes/town/tools/sync-pack.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planD3 } from '../engine/frontier/plan-d3.js';
import { frontierLayout } from '../engine/frontier/plan.js';
import { generateTerrain } from '../engine/terrain-gen.js';
import { denverSite, denverLayout } from '../engine/frontier/denver-site.js';
import { DENVER } from '../engine/frontier/themes/denver.js';

const rd = p => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const active = rd('../assets/packs/active.json'), capFile = rd(`../assets/packs/${active.version}/asset-capabilities.json`), snap = rd('../data/sample.json');
const plan = planD3({ snap, caps: capFile.assets }), terrain = generateTerrain(frontierLayout(plan));
const site = denverSite({ plan, terrain, capFile }), layout = denverLayout(site, DENVER.layout);
const recorded = rd('../../themes/town/town-plan-5-results.json').options['A+'];

test('the page layout has the recorded option A+ blocks, square and footbridge', () => {
  assert.deepEqual(layout.slots.map(s => s.key).sort(), recorded.slots.map(s => s.key).sort());
  assert.deepEqual(layout.civic.map(v => +v.toFixed(1)), recorded.square.rect);
  assert.equal(layout.bridge?.z, recorded.footbridge.z);
  assert.equal(layout.slots.filter(s => s.bank === 'near').length, recorded.blocks.near);
});

test('every block stands inside the map edge clearance and the near bank holds twelve', () => {
  for (const s of layout.slots) assert.ok(s.poly.every(p => p[0] >= site.ctx.site.x0 + 6 && p[0] <= site.ctx.site.x1 - 6 && p[1] >= site.ctx.site.z0 + 6 && p[1] <= site.ctx.site.z1 - 6), `${s.key} inside the map`);
  assert.equal(layout.slots.filter(s => s.bank === 'near').length, 12);
});
