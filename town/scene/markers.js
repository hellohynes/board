// Markers. The telegram is the baseline's folded envelope (scene/baseline/telegram.mjs): fixed 56 px wide,
// by the roofline, a real button, a roof shadow and a count on the seal. Timing follows the merge plan
// (step 4): a hop about every 1.5 s with a pause and slight squash, and a ring that sends an outward ripple
// every few seconds. Reduced motion: no hop, no squash, no ripple, a steady ring.
// Cue lights (amber work, turquoise agent) stay small and steady at fixed screen sizes.
import * as T from '../vendor/three/three.module.js';

export const HOP_PERIOD = 1.5, HOP_PX = 9, RIPPLE_EVERY = 3;
// Pose at time t (seconds) for a marker whose cycle started at t0.
export function telegramPose(t, t0, reduced) {
  if (reduced) return { hop: 0, squash: 0, wave: -1 };
  const e = ((t - t0) % HOP_PERIOD + HOP_PERIOD) % HOP_PERIOD, up = 0.42;
  const hop = e < up ? HOP_PX * 4 * (e / up) * (1 - e / up) : 0;
  const squash = e >= up && e < up + 0.1 ? Math.sin(Math.PI * (e - up) / 0.1) : 0;
  const r = ((t - t0) % RIPPLE_EVERY + RIPPLE_EVERY) % RIPPLE_EVERY, wave = r < 0.86 ? r / 0.86 : -1;
  return { hop, squash, wave };
}

function canvasTexture(w, h, paint) { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; return t; }
let stockTex = null;
function foldedEnvelope(count) {
  const body = new T.Group();
  stockTex ||= canvasTexture(128, 80, (c, w, h) => { c.fillStyle = '#f0dfb6'; c.fillRect(0, 0, w, h); for (let i = 0; i < 950; i++) { const x = (i * 67 + i * i * 7) % w, y = (i * 17 + i * i * 11) % h; c.fillStyle = i % 3 ? 'rgba(103,65,31,.07)' : 'rgba(255,252,227,.20)'; c.fillRect(x, y, 1 + i % 4, 1); } });
  const paper = color => new T.MeshStandardMaterial({ map: stockTex, color, roughness: 0.94, side: T.DoubleSide, transparent: true, depthTest: false, depthWrite: false, envMapIntensity: 0.28 });
  const add = (geom, mat, order) => { const m = new T.Mesh(geom, mat); m.renderOrder = order; body.add(m); return m; };
  add(new T.BoxGeometry(1, 0.617, 0.058), paper(0xa98762), 30);
  function flap(coords, color, order) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(coords.flat(), 3)); g.setAttribute('uv', new T.Float32BufferAttribute(coords.flatMap(([x, y]) => [x + 0.5, y / 0.617 + 0.5]), 2)); g.computeVertexNormals(); add(g, paper(color), order); }
  flap([[-0.50, 0.308, 0.029], [-0.50, -0.306, 0.030], [0.038, -0.025, 0.081]], 0xd3b58c, 31);
  flap([[0.50, -0.306, 0.030], [0.50, 0.308, 0.029], [-0.038, -0.025, 0.081]], 0xc2a27c, 31);
  flap([[-0.496, -0.306, 0.039], [0.496, -0.306, 0.039], [0, 0.088, 0.102]], 0xf8e7c9, 32);
  flap([[-0.50, 0.308, 0.045], [0, -0.052, 0.119], [0, 0.308, 0.068]], 0xffefd3, 33);
  flap([[0, 0.308, 0.068], [0, -0.052, 0.119], [0.50, 0.308, 0.045]], 0xf1daba, 33);
  for (const side of [-1, 1]) { const a = [side * 0.49, 0.303, 0.054], b = [0, -0.059, 0.122], c = [0, -0.082, 0.123], d = [side * 0.49, 0.285, 0.057]; flap([a, b, c], 0x917751, 33.4); flap([a, c, d], 0x917751, 33.4); }
  const shape = new T.Shape(), r = 0.173;
  for (let i = 0; i < 42; i++) { const a = i * Math.PI / 21, k = r * (1 + 0.044 * Math.sin(5 * a + 0.6) + 0.032 * Math.sin(8 * a)); const x = k * Math.cos(a), y = k * Math.sin(a); if (i) shape.lineTo(x, y); else shape.moveTo(x, y); } shape.closePath();
  const wax = new T.MeshStandardMaterial({ color: 0xe63c13, emissive: 0xfa4b15, emissiveIntensity: 0.24, metalness: 0.05, roughness: 0.43, transparent: true, depthTest: false, depthWrite: false });
  wax.fog = false; wax.onBeforeCompile = shader => { shader.fragmentShader = shader.fragmentShader.replace('#include <tonemapping_fragment>', `#include <tonemapping_fragment>
  float waxLight=clamp(dot(gl_FragColor.rgb,vec3(.299,.587,.114)),0.,1.);
  gl_FragColor.rgb=vec3(.926,.0704,.0075)*(.56+.49*waxLight)+vec3(.025)*smoothstep(.68,1.,waxLight);`); };
  const seal = add(new T.ExtrudeGeometry(shape, { depth: 0.028, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.009, bevelSegments: 3 }), wax, 34); seal.position.set(0.025, -0.057, 0.122);
  const rim = add(new T.TorusGeometry(0.143, 0.008, 6, 36), wax, 35); rim.position.copy(seal.position); rim.position.z += 0.041;
  const numeral = add(new T.PlaneGeometry(0.264, 0.264), new T.MeshBasicMaterial({ transparent: true, toneMapped: false, depthTest: false, depthWrite: false }), 36);
  numeral.position.copy(rim.position); numeral.position.z += 0.012;
  function setCount(n) {
    numeral.material.map?.dispose(); numeral.visible = n > 1;
    numeral.material.map = n > 1 ? canvasTexture(128, 128, c => { c.fillStyle = '#fff7dc'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = 'bold ' + (n < 10 ? 107 : n < 100 ? 83 : 57) + 'px Georgia'; c.fillText(String(n), 64, 69, 119); }) : null;
    numeral.material.needsUpdate = true;
  }
  setCount(count);
  return { body, wax, setCount };
}
function outline(scene, opacity) {
  const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, extensions: { derivatives: true },
    uniforms: { halfBox: { value: new T.Vector2() }, radius: { value: 5 }, alpha: { value: opacity }, stroke: { value: 1.6 } },
    vertexShader: 'varying vec2 point;void main(){point=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `varying vec2 point;uniform vec2 halfBox;uniform float radius,alpha,stroke;
   void main(){vec2 q=abs(point)-halfBox+radius;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-radius;
   float aa=max(.48,.5*fwidth(d));float cov=1.-smoothstep(.5*stroke-aa,.5*stroke+aa,abs(d));if(cov<.005)discard;
   gl_FragColor=vec4(0.98039,0.29412,0.08235,cov*alpha);}` });
  const line = new T.Mesh(new T.PlaneGeometry(128, 112), m); line.renderOrder = 28; line.frustumCulled = false; scene.add(line); return line;
}

export function createTelegram({ scene, camera, layer, effort, point, onOpen }) {
  let count = effort.questions;
  const { body, wax, setCount } = foldedEnvelope(count); scene.add(body);
  const button = document.createElement('button'); button.type = 'button'; button.className = 'telegram-target'; button.dataset.effortId = effort.id;
  const label = () => button.setAttribute('aria-label', `${effort.name}: ${count} pending ${count === 1 ? 'question' : 'questions'}. Open the decision card.`); label();
  button.addEventListener('click', ev => onOpen(effort, ev)); button.addEventListener('auxclick', ev => { if (ev.button === 1) onOpen(effort, ev); });
  layer.append(button);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const roofPoint = new T.Vector3(...point);
  const shadowMap = canvasTexture(96, 64, (c, w, h) => { c.scale(w, h); const g = c.createRadialGradient(0.5, 0.5, 0.04, 0.5, 0.5, 0.49); g.addColorStop(0, 'rgba(38,27,23,.88)'); g.addColorStop(0.5, 'rgba(38,27,23,.46)'); g.addColorStop(1, 'rgba(38,27,23,0)'); c.fillStyle = g; c.fillRect(0, 0, 1, 1); });
  const shadow = new T.Mesh(new T.PlaneGeometry(1.36, 0.69), new T.MeshBasicMaterial({ map: shadowMap, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.copy(roofPoint); shadow.position.y += 0.02; shadow.renderOrder = 2; scene.add(shadow);
  const ring = outline(scene, 0.96), wave = outline(scene, 0.6);
  const t0 = performance.now() / 1000 - Math.random() * HOP_PERIOD; // markers do not hop in step
  const localTilt = new T.Quaternion().setFromEuler(new T.Euler(-0.075, -0.145, 0.061));
  const v = new T.Vector3(), anchor = new T.Vector3(), width = 56;
  const state = { sx: 0, sy: 0, rest: 0, hop: 0, unit: 0, shown: false };
  function update(t) {
    const w = innerWidth, h = innerHeight; anchor.copy(roofPoint).project(camera);
    const hover = button.matches(':hover,:focus-visible'), pose = telegramPose(t, t0, reduced.matches), { hop, squash } = pose;
    const rest = (1 - anchor.y) * h / 2 - 23, sx = (anchor.x + 1) * w / 2, sy = rest - hop;
    const shown = anchor.z > -1 && anchor.z < 1 && sx > -40 && sx < w + 40 && sy > -40 && sy < h + 40;
    body.visible = ring.visible = shadow.visible = shown; button.hidden = !shown; wave.visible = shown && pose.wave >= 0;
    Object.assign(state, { sx, sy, rest, hop, shown });
    if (!shown) return;
    body.position.set(anchor.x, 1 - 2 * sy / h, anchor.z).unproject(camera);
    const depth = -v.copy(body.position).applyMatrix4(camera.matrixWorldInverse).z;
    const unit = 2 * depth * Math.tan(camera.fov * Math.PI / 360) / (h * camera.zoom); state.unit = unit;
    body.scale.set(width * unit * (1 + 0.046 * squash), width * unit * (1 - 0.105 * squash), width * unit);
    body.quaternion.copy(camera.quaternion).multiply(localTilt);
    ring.position.copy(body.position); ring.quaternion.copy(body.quaternion); ring.scale.setScalar(unit);
    ring.material.uniforms.halfBox.value.set(28 * (1 + 0.046 * squash) + 3.5, 17.28 * (1 - 0.105 * squash) + 3.5);
    if (wave.visible) {
      const f = pose.wave, spread = 20 * (1 - (1 - f) ** 1.25);
      wave.position.set(anchor.x, 1 - 2 * rest / h, anchor.z).unproject(camera); wave.quaternion.copy(body.quaternion); wave.scale.setScalar(unit);
      wave.material.uniforms.halfBox.value.set(31.5 + spread, 20.78 + spread); wave.material.uniforms.radius.value = 5 + spread; wave.material.uniforms.alpha.value = 0.72 * (1 - f) ** 1.4; wave.material.uniforms.stroke.value = 1.35;
    }
    shadow.material.opacity = 0.32 - 0.14 * hop / HOP_PX; shadow.scale.setScalar(1 + 0.16 * hop / HOP_PX);
    wax.emissiveIntensity = hover ? 0.61 : 0.24;
    button.style.transform = `translate(${sx - 38}px,${rest - 46}px)`;
  }
  function setEffort(next) { const prev = count; effort = next; count = next.questions; if (prev !== count) setCount(count); label(); }
  function dispose() {
    button.remove();
    for (const root of [body, shadow, ring, wave]) { scene.remove(root); root.traverse(n => { n.geometry?.dispose(); if (n.material) { n.material.map?.dispose?.(); n.material.dispose(); } }); }
  }
  return { effortId: effort.id, point: roofPoint, body, button, ring, wave, update, setEffort, dispose, state, width, reduced };
}

// Cue lights: a stamp held at a fixed CSS-pixel size at a world point (the baseline's signal shader).
const CUE = { work: { color: '#ffcf05', size: [14, 14] }, agent: { color: '#12dcce', size: [12, 10] } };
const stamps = {};
function stamp(kind) {
  if (stamps[kind]) return stamps[kind];
  const c = document.createElement('canvas'); c.width = 96; c.height = 72; const ctx = c.getContext('2d');
  ctx.fillStyle = '#383d35'; ctx.beginPath(); ctx.ellipse(48, 36, 32, 29, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = CUE[kind].color; ctx.beginPath(); ctx.ellipse(48, 36, kind === 'agent' ? 22 : 19, kind === 'agent' ? 11 : 19, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff6d7'; ctx.beginPath(); ctx.arc(43, 31, 3.6, 0, 6.283); ctx.fill();
  const map = new T.CanvasTexture(c); map.minFilter = T.LinearFilter; return (stamps[kind] = map);
}
export function createCue(scene, kind, at, viewport) {
  const m = new T.ShaderMaterial({ uniforms: { stamp: { value: stamp(kind) }, sizePx: { value: new T.Vector2(...CUE[kind].size) }, viewport }, transparent: true, depthWrite: false, depthTest: true,
    vertexShader: 'uniform vec2 sizePx,viewport;varying vec2 st;void main(){st=uv;vec4 pivot=projectionMatrix*modelViewMatrix*vec4(0.,0.,0.,1.);pivot.xy+=position.xy*sizePx*2./viewport*pivot.w;gl_Position=pivot;}',
    fragmentShader: 'uniform sampler2D stamp;varying vec2 st;void main(){vec4 c=texture2D(stamp,st);if(c.a<.08)discard;gl_FragColor=c;}' });
  const o = new T.Mesh(new T.PlaneGeometry(1, 1), m); o.position.set(...at); o.frustumCulled = false; o.renderOrder = 5; o.name = 'Cue · ' + kind; scene.add(o);
  return { kind, object: o, dispose() { scene.remove(o); o.geometry.dispose(); m.dispose(); } };
}
