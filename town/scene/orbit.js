// The orbit rules for the frontier page's camera (world.js applies them). The camera turns about the vertical axis through
// the focus point and nothing else: tilt, lens, distance and focus never change with a turn, and there is no roll. A turn
// is a yaw added to the fixed azimuth; yaw 0 is the default, north-up view. A full circle is allowed, so the only limit is
// the wrap: yaw always lands in (-180, 180] degrees, and a turn that comes back to the start lands on exactly 0.
const TAU = Math.PI * 2, SNAP = 1e-9;
export const KEY_STEP = 15 * Math.PI / 180;          // one Q or E press (24 presses make a full circle)
export const DRAG_RAD_PER_PX = 0.35 * Math.PI / 180; // a 1000 px drag turns the view 350 degrees
export const MIN_ZOOM = 0.35;                        // the frontier page's widest zoom (the shared camera's own floor is 0.9)

export function wrapYaw(a) {
  let y = a - TAU * Math.round(a / TAU);   // (-pi, pi]
  if (y <= -Math.PI) y += TAU;
  return Math.abs(y) < SNAP ? 0 : y;
}
// A turn to the right is positive: the near side of the scene moves right, as dragging right does.
export const stepYaw = (yaw, dir, step = KEY_STEP) => wrapYaw(yaw + Math.sign(dir) * step);
export const dragYaw = (yaw, dxPx) => wrapYaw(yaw + dxPx * DRAG_RAD_PER_PX);
export const isNorthUp = yaw => wrapYaw(yaw) === 0;
