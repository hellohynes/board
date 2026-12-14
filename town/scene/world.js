// The fixed camera, on the baseline's renderer, sky, lights and grade (scene/kit/lighting.js): lens 30,
// tilt 50, azimuth 32, ACES filmic at 0.88, the warm sun, hemisphere fill and outdoor reflection field.
import * as T from '../vendor/three/three.module.js';
import { configureRenderer, setSky, addLights } from './kit/lighting.js';

export const LENS = 30, TILT = 50, AZIMUTH = 32;
// FRAME: how much farther back than the baseline's camera (66 m) the region camera sits, so that at zoom 1 one whole
// 24-tile town plot (72 m, a diamond about 100 m across at azimuth 32) fits on screen with country around it,
// as the asset agent's camera frames its whole town. The zoom range runs from that view in to about the baseline's.
export const FRAME = 2.75, ZOOM = [0.9, 2.75];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createWorld(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  configureRenderer(renderer);
  const scene = new T.Scene(); setSky(scene);
  // The baseline's lights. Its 70 m shadow box follows the camera focus here, because the region is wide.
  const { sun } = addLights(scene, renderer), sunOffset = sun.position.clone(); scene.add(sun.target);
  // The baseline's 70 m shadow box covers its view; this view is FRAME times wider, so the box is too, at twice the
  // map size (texels 3.9 cm against the baseline's 3.4).
  const BOX = 70 * FRAME; Object.assign(sun.shadow.camera, { left: -BOX / 2, right: BOX / 2, top: BOX / 2, bottom: -BOX / 2, far: 95 * FRAME }); sun.shadow.mapSize.set(4096, 4096);
  sunOffset.multiplyScalar(FRAME); sun.shadow.camera.updateProjectionMatrix();

  // ---- camera: fixed angle, pan in the ground plane, bounded zoom. Orientation never changes.
  const camera = new T.PerspectiveCamera(LENS, 1, 0.5, 700);
  const elevation = TILT * Math.PI / 180, azimuth = AZIMUTH * Math.PI / 180;
  const forward = new T.Vector3(Math.sin(azimuth), 0, Math.cos(azimuth)), right = new T.Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth));
  const view = forward.clone().multiplyScalar(Math.cos(elevation)); view.y = Math.sin(elevation);
  const focus = new T.Vector3();
  let distance = 66, bounds = { x: [-1e9, 1e9], z: [-1e9, 1e9] };
  const listeners = new Set();
  function update() {
    focus.x = clamp(focus.x, bounds.x[0], bounds.x[1]); focus.z = clamp(focus.z, bounds.z[0], bounds.z[1]);
    camera.position.copy(focus).addScaledVector(view, distance); camera.lookAt(focus); camera.updateMatrixWorld();
    // Shadow box follows the focus, snapped to whole shadow texels so edges do not crawl while panning.
    const texel = BOX / 4096, snap = v => Math.round(v / texel) * texel;
    sun.target.position.set(snap(focus.x), focus.y, snap(focus.z)); sun.position.copy(sun.target.position).add(sunOffset);
    sun.target.updateMatrixWorld();
    for (const fn of listeners) fn();
  }
  function resize() {
    const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false);
    camera.aspect = w / h; distance = FRAME * Math.max(66, 74 / camera.aspect);
    scene.fog.near = distance + 19 * FRAME; scene.fog.far = distance + 97 * FRAME; camera.updateProjectionMatrix(); update();
  }
  const cam = {
    camera, focus, forward, right, get distance() { return distance; },
    setBounds(b) { bounds = b; update(); },
    // Screen-pixel pan, as in the baseline: drag right moves the land right.
    pan(dx, dy) {
      const span = 2 * distance * Math.tan(camera.fov * Math.PI / 360) / (camera.zoom * innerHeight);
      focus.addScaledVector(right, -dx * span); focus.addScaledVector(forward, -dy * span / Math.sin(elevation)); update();
    },
    centerOn(x, z, y = focus.y) { focus.set(x, y, z); update(); },
    zoomBy(f) { camera.zoom = clamp(camera.zoom * f, ZOOM[0], ZOOM[1]); camera.updateProjectionMatrix(); update(); },
    setZoom(z) { camera.zoom = clamp(z, ZOOM[0], ZOOM[1]); camera.updateProjectionMatrix(); update(); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // Read back the angles from the camera itself (for the camera check).
    angles() {
      const d = new T.Vector3(); camera.getWorldDirection(d);
      return { lens: camera.fov, tilt: Math.asin(-d.y) * 180 / Math.PI, azimuth: Math.atan2(-d.x, -d.z) * 180 / Math.PI, zoom: camera.zoom, roll: camera.up.y };
    },
  };
  addEventListener('resize', resize); resize();
  return { renderer, scene, sun, cam, resize };
}

export { applyTownGrade } from './kit/lighting.js';
