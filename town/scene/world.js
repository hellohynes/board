// Renderer, lighting, sky, color grade and the fixed camera. Values are the baseline's (scene/baseline/scene.mjs):
// lens 30, tilt 50, azimuth 32, ACES filmic at 0.88, the warm sun, hemisphere fill and outdoor reflection field.
import * as T from '../vendor/three/three.module.js';

export const LENS = 30, TILT = 50, AZIMUTH = 32, ZOOM = [0.91, 1.12];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createWorld(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.65)); renderer.outputEncoding = T.sRGBEncoding;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.88;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  scene.background = new T.Color(0xa9b8ac); scene.fog = new T.Fog(0x94a7a4, 85, 163);
  scene.add(new T.HemisphereLight(0xdce8ef, 0x87775c, 0.81));
  // The sun keeps the baseline's direction; its shadow box follows the camera focus (the region is wide).
  const sunOffset = new T.Vector3(-22, 25, 8);
  const sun = new T.DirectionalLight(0xffdb9c, 2.24); sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 0.25, far: 110 });
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.normalBias = 0.023; sun.shadow.bias = -0.00023; sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const skyData = new Uint8Array(256 * 128 * 4);
  for (let j = 0; j < 128; j++) for (let i = 0; i < 256; i++) {
    const y = j / 127, t = i / 255, glow = Math.exp(-((t - 0.73) ** 2 / 0.008 + (y - 0.66) ** 2 / 0.035));
    const c = y > 0.5 ? [154 + 80 * (1 - y) + 42 * glow, 178 + 45 * (1 - y) + 26 * glow, 189 + 38 * (1 - y) + 9 * glow] : [101 + 40 * y, 107 + 37 * y, 83 + 41 * y];
    skyData.set([...c, 255], (j * 256 + i) * 4);
  }
  const sky = new T.DataTexture(skyData, 256, 128); sky.mapping = T.EquirectangularReflectionMapping; sky.encoding = T.sRGBEncoding; sky.needsUpdate = true;
  const pm = new T.PMREMGenerator(renderer); scene.environment = pm.fromEquirectangular(sky).texture; sky.dispose(); pm.dispose();

  // ---- camera: fixed angle, pan in the ground plane, bounded zoom. Orientation never changes.
  const camera = new T.PerspectiveCamera(LENS, 1, 0.3, 320);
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
    const texel = 96 / 2048, snap = v => Math.round(v / texel) * texel;
    sun.target.position.set(snap(focus.x), focus.y, snap(focus.z)); sun.position.copy(sun.target.position).add(sunOffset);
    sun.target.updateMatrixWorld();
    for (const fn of listeners) fn();
  }
  function resize() {
    const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false);
    camera.aspect = w / h; distance = Math.max(66, 74 / camera.aspect);
    scene.fog.near = distance + 19; scene.fog.far = distance + 97; camera.updateProjectionMatrix(); update();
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

// The baseline's town grade: a slight cool shift on greens, saturation 1.07, contrast 1.085 around 0.47.
export function applyGrade(scene, skip = new Set()) {
  const graded = new Set();
  scene.traverse(obj => {
    for (const mat of [obj.material].flat()) {
      if (!mat || graded.has(mat) || skip.has(mat) || mat.userData.graded || (!mat.isMeshStandardMaterial && !mat.isMeshLambertMaterial)) continue;
      graded.add(mat); mat.userData.graded = true; const apply = mat.onBeforeCompile;
      mat.onBeforeCompile = function (shader, ...args) {
        apply.call(this, shader, ...args);
        shader.fragmentShader = shader.fragmentShader.replace('#include <encodings_fragment>', `#include <encodings_fragment>
    float greenWeight=smoothstep(.012,.14,gl_FragColor.g-max(gl_FragColor.r*.91,gl_FragColor.b));
    gl_FragColor.rgb+=greenWeight*vec3(-.023,.001,.019);
    float townLuma=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
    gl_FragColor.rgb=clamp((mix(vec3(townLuma),gl_FragColor.rgb,1.07)-.47)*1.085+.47,0.,1.);`);
      };
      const key = mat.customProgramCacheKey.bind(mat);
      mat.customProgramCacheKey = () => key() + apply.toString() + 'town-grade-1';
      mat.needsUpdate = true;
    }
  });
}
