// The frontier camera's rotation rules, through the real orbit.js (the browser side is themes/town/prototype/check-camera.mjs).
// node --test town/checks/orbit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { wrapYaw, stepYaw, dragYaw, isNorthUp, KEY_STEP, DRAG_RAD_PER_PX } from '../scene/orbit.js';

test('a yaw always lands in (-180, 180] degrees, whatever is added to it', () => {
  for (const deg of [-1e5, -721, -540, -181, -180, -179.9, 0, 179.9, 180, 181, 360, 540, 1e5]) {
    const y = wrapYaw(deg * Math.PI / 180);
    assert.ok(y > -Math.PI && y <= Math.PI, `${deg} wrapped to ${y}`);
  }
  assert.equal(wrapYaw(Math.PI), Math.PI);
  assert.ok(Math.abs(wrapYaw(-Math.PI) - Math.PI) < 1e-12, '-180 and 180 are the same view');
});
test('24 key steps (or 24 steps back) make a full circle and land on exactly north-up', () => {
  for (const dir of [1, -1]) { let y = 0; for (let i = 0; i < 24; i++) y = stepYaw(y, dir); assert.equal(y, 0); assert.ok(isNorthUp(y)); }
  assert.ok(Math.abs(stepYaw(0, 1) - KEY_STEP) < 1e-12 && Math.abs(stepYaw(0, -1) + KEY_STEP) < 1e-12);
});
test('a drag turns the view in proportion to its width, to the right for a drag right', () => {
  assert.ok(Math.abs(dragYaw(0, 100) - 100 * DRAG_RAD_PER_PX) < 1e-12);
  assert.ok(dragYaw(0, -100) < 0);
  assert.equal(dragYaw(dragYaw(0, 250), -250), 0);
});
