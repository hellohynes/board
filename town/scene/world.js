// The fixed camera, on the baseline's renderer, sky, lights and grade (scene/kit/lighting.js): lens 30,
// tilt 50, azimuth 32, ACES filmic at 0.88, the warm sun, hemisphere fill and outdoor reflection field.
import * as T from '../vendor/three/three.module.js';
import { configureRenderer, setSky, addLights } from './kit/lighting.js';
import { wrapYaw } from './orbit.js';

export const LENS = 30, TILT = 50, AZIMUTH = 32;
// FRAME: how much farther back than the baseline's camera (66 m) the region camera sits, so that at zoom 1 one whole
// town plot (28 x 31 tiles of 2 m, 56 x 62 m, round 6; was 72 x 72 m at FRAME 2.75) fits on screen with country around it.
// Zoom is a dolly: the lens stays 30 degrees at every zoom and the camera moves along its view line, so zoomed fully
// in (NEAR_M, the asset agent's scene.html camera distance, measured 2026-12-14) the view is that scene's framing.
// ZOOM[1] follows the window's aspect (default distance / NEAR_M).
export const FRAME = 2.27, NEAR_M = 75, ZOOM = [0.9, 2.42];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// options: orbit (the camera may turn about the focus; off for /town, whose camera never turns) and zoomMin (a floor below
// ZOOM[0]; the frontier page zooms out far enough to fit a whole town). The fog and the clip planes follow the dolly below ZOOM[0].
export function createWorld(canvas, { orbit = false, zoomMin = ZOOM[0] } = {}) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  configureRenderer(renderer);
  const scene = new T.Scene(); setSky(scene);
  // The baseline's lights; the shadow box follows the camera focus, because the region is wide.
  const { sun } = addLights(scene, renderer), sunOffset = sun.position.clone(); scene.add(sun.target);
  // Shadow box fitted to the view (round 5): the sun's box covers just the ground the camera sees (its four corner rays
  // met with the ground, from 2 m below the focus to 22 m above it, so hills and trees inside the view still cast),
  // in the sun's own frame, rounded out to whole meters. The ground in view sits the same way around the focus at a
  // given zoom, so the box is refitted only on zoom and resize, and panning moves it whole. Map 2048 (was a fixed
  // 192 m box at 4096).
  const SHADOW_MAP = 2048; sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  sunOffset.multiplyScalar(FRAME); Object.assign(sun.shadow.camera, { far: 95 * FRAME });
  let boxW = 70 * FRAME;

  // ---- camera: fixed tilt and lens, pan in the ground plane, bounded zoom. Orientation changes only when orbit is on: a yaw
  // about the vertical axis through the focus (turn right is positive), nothing else.
  const camera = new T.PerspectiveCamera(LENS, 1, 0.5, 700);
  const elevation = TILT * Math.PI / 180, azimuth = AZIMUTH * Math.PI / 180;
  const forward = new T.Vector3(), right = new T.Vector3(), view = new T.Vector3();   // updated in place when the yaw changes
  let yaw = 0;
  function aim() {
    const az = azimuth - yaw;
    forward.set(Math.sin(az), 0, Math.cos(az)); right.set(Math.cos(az), 0, -Math.sin(az));
    view.copy(forward).multiplyScalar(Math.cos(elevation)); view.y = Math.sin(elevation);
  }
  aim();
  const zoomFloor = Math.min(zoomMin, ZOOM[0]);
  const focus = new T.Vector3();
  let distance = 66, base = 66, k = 1, bounds = { x: [-1e9, 1e9], z: [-1e9, 1e9] };
  const listeners = new Set();
  function update() {
    focus.x = clamp(focus.x, bounds.x[0], bounds.x[1]); focus.z = clamp(focus.z, bounds.z[0], bounds.z[1]);
    camera.position.copy(focus).addScaledVector(view, distance); camera.lookAt(focus); camera.updateMatrixWorld();
    // Shadow box follows the focus, snapped to whole shadow texels so edges do not crawl while panning.
    const texel = boxW / SHADOW_MAP, snap = v => Math.round(v / texel) * texel;
    sun.target.position.set(snap(focus.x), focus.y, snap(focus.z)); sun.position.copy(sun.target.position).add(sunOffset);
    sun.target.updateMatrixWorld();
    for (const fn of listeners) fn();
  }
  function resize() {
    const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false);
    camera.aspect = w / h; base = FRAME * Math.max(66, 74 / camera.aspect); ZOOM[1] = base / NEAR_M;
    camera.updateProjectionMatrix(); dolly(k);
  }
  // Fog stays where it was at zoom 1 (it hides the generated ground's edge), whatever the dolly.
  function dolly(z) {
    k = clamp(z, zoomFloor, ZOOM[1]); distance = base / k; camera.userData.k = k;
    // Below the shared floor the fog, the clip planes and the shadow depth scale with the dolly, so a wide view is the same view farther away.
    const s = Math.max(1, ZOOM[0] / k);
    scene.fog.near = (base + 19 * FRAME) * s; scene.fog.far = (base + 97 * FRAME) * s; camera.far = 700 * s; camera.updateProjectionMatrix(); sun.shadow.camera.far = 95 * FRAME * s;
    fitShadow(); update();
  }
  // The view's ground in the sun's frame, relative to the focus (see the shadow note above).
  function fitShadow() {
    const eye = view.clone().multiplyScalar(distance), q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, new T.Vector3(), new T.Vector3(0, 1, 0)));
    const light = new T.Matrix4().lookAt(sunOffset, new T.Vector3(), new T.Vector3(0, 1, 0)).invert(), th = Math.tan(LENS * Math.PI / 360);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const dir = new T.Vector3(sx * th * camera.aspect, sy * th, -1).applyQuaternion(q).normalize();
      for (const h of [-2, 22]) {
        const t = (h - eye.y) / dir.y, p = t > 0 ? eye.clone().addScaledVector(dir, Math.min(t, 4 * distance)) : eye.clone().addScaledVector(dir, 4 * distance);
        const v = p.applyMatrix4(light); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      }
    }
    Object.assign(sun.shadow.camera, { left: Math.floor(x0), right: Math.ceil(x1), bottom: Math.floor(y0), top: Math.ceil(y1) });
    boxW = Math.max(Math.ceil(x1) - Math.floor(x0), Math.ceil(y1) - Math.floor(y0)); sun.shadow.camera.updateProjectionMatrix();
  }
  const cam = {
    camera, focus, forward, right, get distance() { return distance; }, get yaw() { return yaw; }, orbit, get shadowBox() { const c = sun.shadow.camera; return { w: c.right - c.left, h: c.top - c.bottom, map: SHADOW_MAP }; },
    setBounds(b) { bounds = b; update(); },
    // Screen-pixel pan, as in the baseline: drag right moves the land right.
    pan(dx, dy) {
      const span = 2 * distance * Math.tan(camera.fov * Math.PI / 360) / innerHeight;
      focus.addScaledVector(right, -dx * span); focus.addScaledVector(forward, -dy * span / Math.sin(elevation)); update();
    },
    centerOn(x, z, y = focus.y) { focus.set(x, y, z); update(); },
    // Turn the view about the focus (orbit pages only): the yaw wraps to (-180, 180] degrees, tilt, lens, distance and focus stay.
    setYaw(a) { if (!orbit) return; yaw = wrapYaw(a); aim(); fitShadow(); update(); },
    rotateBy(d) { cam.setYaw(yaw + d); },
    resetNorth() { cam.setYaw(0); },
    get k() { return k; }, get zoomRange() { return [zoomFloor, ZOOM[1]]; },
    zoomBy(f) { dolly(k * f); },
    setZoom(z) { dolly(z); },
    // Where the camera would stand at zoom z (for the ground-edge reach), without moving it.
    distanceAt(z) { return base / clamp(z, zoomFloor, ZOOM[1]); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // Read back the angles from the camera itself (for the camera check).
    angles() {
      const d = new T.Vector3(); camera.getWorldDirection(d);
      return { lens: camera.fov, tilt: Math.asin(-d.y) * 180 / Math.PI, azimuth: Math.atan2(-d.x, -d.z) * 180 / Math.PI, zoom: k, distance, roll: camera.up.y, yaw };
    },
  };
  addEventListener('resize', resize); resize();
  return { renderer, scene, sun, cam, resize };
}

export { applyTownGrade } from './kit/lighting.js';
