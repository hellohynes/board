// Terrain mesh, water and the distant ridges, from a generated terrain (engine/terrain-gen.js).
// The water shader and hinterland are the baseline's, mapped onto the region's rectangle; the water is
// stronger (deeper color, more opaque, clearer flow bars) per the scene notes.
import * as T from '../vendor/three/three.module.js';
import { mergeVertices } from '../vendor/three/BufferGeometryUtils.js';
import { CHANNELS, WATER_LEVEL } from '../engine/terrain-gen.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;

// ground(x, z, k): channel k at world (x, z). k = 0 matches the rendered triangle, diagonal included,
// so props seated on it sit on the visible surface within 1 mm.
export function makeSampler(t) {
  const { x0, z0, cell, W, H, data } = t;
  function grid(x, z, k) {
    const a = clamp((x - x0) / cell, 0, W - 1.0001), b = clamp((z - z0) / cell, 0, H - 1.0001), i = Math.floor(a), j = Math.floor(b), fa = a - i, fb = b - j, p = (j * W + i) * CHANNELS + k;
    return mix(mix(data[p], data[p + CHANNELS], fa), mix(data[p + W * CHANNELS], data[p + (W + 1) * CHANNELS], fa), fb);
  }
  function ground(x, z, k = 0) {
    if (k) return grid(x, z, k);
    const a = clamp((x - x0) / cell, 0, W - 1.0001), b = clamp((z - z0) / cell, 0, H - 1.0001), i = Math.floor(a), j = Math.floor(b), u = a - i, v = b - j;
    const at = (I, J) => data[(J * W + I) * CHANNELS];
    return u + v < 1 ? at(i, j) * (1 - u - v) + at(i + 1, j) * u + at(i, j + 1) * v : at(i + 1, j + 1) * (u + v - 1) + at(i + 1, j) * (1 - v) + at(i, j + 1) * (1 - u);
  }
  return ground;
}

function dataTex(bytes, size, color) {
  const t = new T.DataTexture(bytes, size, size, T.RGBAFormat); t.needsUpdate = true; t.flipY = false;
  t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.wrapS = t.wrapT = T.ClampToEdgeWrapping;
  if (color) t.encoding = T.sRGBEncoding; return t;
}

export function buildGround(group, t, { sun, clock }) {
  const sizeX = t.x1 - t.x0, sizeZ = t.z1 - t.z0, cx = (t.x0 + t.x1) / 2, cz = (t.z0 + t.z1) / 2;
  const colorTex = dataTex(t.color, t.tex, true), fieldsTex = dataTex(t.fields, t.tex), flowTex = dataTex(t.flow, t.tex);
  const geo = new T.PlaneGeometry(sizeX, sizeZ, t.W - 1, t.H - 1); geo.rotateX(-Math.PI / 2); geo.translate(cx, 0, cz);
  const v = geo.attributes.position, uv = geo.attributes.uv;
  for (let k = 0; k < v.count; k++) { const i = k % t.W, j = Math.floor(k / t.W); v.setY(k, t.data[(j * t.W + i) * CHANNELS]); uv.setXY(k, (v.getX(k) - t.x0) / sizeX, (v.getZ(k) - t.z0) / sizeZ); }
  geo.computeVertexNormals();
  // Fine detail in the shader: a world-space grain over the 0.4 m texture, so close ground is not soft.
  const mat = new T.MeshStandardMaterial({ map: colorTex, envMapIntensity: 0.17, roughness: 0.96, metalness: 0 });
  mat.onBeforeCompile = sh => {
    sh.vertexShader = 'varying vec3 vWorldGrain;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldGrain=(modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = 'varying vec3 vWorldGrain;float gh(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float gn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(gh(i),gh(i+vec2(1,0)),f.x),mix(gh(i+vec2(0,1)),gh(i+1.),f.x),f.y);}\n' +
      sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\nfloat grain=.62*gn(vWorldGrain.xz*3.1)+.38*gn(vWorldGrain.xz*9.7);diffuseColor.rgb*=.9+.2*grain;');
  };
  const land = new T.Mesh(geo, mat); land.receiveShadow = true; land.castShadow = true; land.name = 'Region terrain'; group.add(land);

  const wmat = new T.ShaderMaterial({ transparent: true, depthWrite: false, fog: true,
    uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.fog), sunDirection: { value: sun.position.clone().sub(sun.target.position).normalize() }, fields: { value: fieldsTex }, flowTex: { value: flowTex }, time: clock, rect: { value: new T.Vector4(t.x0, t.z0, sizeX, sizeZ) } },
    vertexShader: `varying vec2 vXZ;
 #include <fog_pars_vertex>
 void main(){vXZ=(modelMatrix*vec4(position,1.)).xz;vec4 mvPosition=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mvPosition;
 #include <fog_vertex>
 }`,
    fragmentShader: `
 #include <fog_pars_fragment>
 varying vec2 vXZ;uniform sampler2D fields;uniform sampler2D flowTex;uniform vec3 sunDirection;uniform float time;uniform vec4 rect;
 float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
 void main(){vec2 st=(vXZ-rect.xy)/rect.zw;vec3 f=texture2D(fields,st).rgb;float sd=(f.r-.5)*3.6;if(sd<.002)discard;
 vec2 p=vXZ;vec3 fd=texture2D(flowTex,st).rgb;vec2 tangent=normalize(fd.rg*2.-1.);
 float sway=noise(p*.77+vec2(time*.045,0.));float det=noise(p*3.+vec2(0.,time*.077));
 vec2 normal=vec2(-tangent.y,tangent.x),adv=p-time*.14*tangent;
 float bars=.42*noise(adv*5.)+.32*noise((adv+.15*tangent)*5.)+.26*noise((adv-.15*tangent)*5.);
 float wind=sin(dot(p,vec2(7.,-13.))+2.8*sway+1.9*noise(p*1.8)+time*.78);
 float shortWave=sin(dot(adv,vec2(19.,9.))+noise(p*2.6)*5.+time*1.12);
 vec2 slope=.26*normal*wind+.2*vec2(.74,.67)*shortWave+.22*(vec2(det,sway)-.5);
 slope+=.13*normalize(sunDirection.xz)*sin(dot(p,vec2(9.,-6.))+det*3.+time*.58);
 vec3 waveNormal=normalize(vec3(slope.x,1.,slope.y));
 vec3 v=normalize(cameraPosition-vec3(p.x,${WATER_LEVEL.toFixed(3)},p.y)),halfLight=normalize(v+sunDirection);
 float spec=max(0.,dot(waveNormal,halfLight));
 float glint=pow(spec,180.)*smoothstep(.52,.76,det)*smoothstep(.42,.65,sway);
 vec3 deep=vec3(.008,.055,.098),shallow=vec3(.085,.226,.222);
 vec3 c=mix(shallow,deep,smoothstep(.03,.8,f.g));
 c=mix(c,vec3(.16,.2,.17),f.b*.55*(1.-f.g*.5));
 float rippleTone=(.7*bars+.3*wind-.35)*(.3+.7*f.g);
 c+=vec3(.022,.05,.06)*(sway-.5)+vec3(.012,.03,.034)*rippleTone+vec3(.28,.27,.2)*glint;
 float foam=(1.-smoothstep(.014,.06,sd))*smoothstep(.44,.84,noise(p*6.));c=mix(c,vec3(.36,.48,.46),foam*.24);
 gl_FragColor=vec4(c,clamp(.7+.32*f.g-.22*f.b,0.,.97));
 #include <tonemapping_fragment>
 #include <encodings_fragment>
 #include <fog_fragment>
 }` });
  const wgeo = new T.PlaneGeometry(sizeX, sizeZ); wgeo.rotateX(-Math.PI / 2); wgeo.translate(cx, WATER_LEVEL + 0.03, cz);
  const water = new T.Mesh(wgeo, wmat); water.renderOrder = 1; water.name = 'Rivers'; group.add(water);
  const ground = makeSampler(t);
  const ridges = addHinterland(group, t, ground, mat);
  return { land, water, ridges, ground, textures: [colorTex, fieldsTex, flowTex] };
}

// The baseline's outer landscape, joined to the region's edge along its actual height.
function addHinterland(group, t, ground, landMaterial) {
  const positions = [], colors = [], steps = 160;
  const X = [t.x0, t.x1], Z = [t.z0, t.z1], cx = (t.x0 + t.x1) / 2, cz = (t.z0 + t.z1) / 2;
  for (let side = 0; side < 4; side++) {
    const edgePoint = s => [[mix(X[0], X[1], s), Z[0]], [X[1], mix(Z[0], Z[1], s)], [mix(X[1], X[0], s), Z[1]], [X[0], mix(Z[1], Z[0], s)]][side];
    const point = (k, n) => {
      const [x, z] = edgePoint(k / steps), f = 1 + n * 0.06, Xp = cx + (x - cx) * f, Zp = cz + (z - cz) * f;
      const spine = 14 + 6 * Math.sin(Xp * 0.031 + Zp * 0.021) + 4 * Math.cos(Zp * 0.06 - Xp * 0.025) + 2 * Math.sin(Xp * 0.15 + Zp * 0.11);
      return [Xp, mix(ground(clamp(x, X[0], X[1]), clamp(z, Z[0], Z[1])), spine + n * 1.2, clamp(n / 5)), Zp];
    };
    for (let i = 0; i < steps; i++) for (let n = 0; n < 14; n++) {
      const q = [point(i, n), point(i + 1, n), point(i + 1, n + 1), point(i, n + 1)];
      for (const k of [0, 1, 2, 0, 2, 3]) { const [x, y, z] = q[k]; positions.push(x, y, z); const c = new T.Color(0x536e56).lerp(new T.Color(0x868d87), clamp((y - 9) / 14)).convertSRGBToLinear(); colors.push(c.r, c.g, c.b); }
    }
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(positions, 3)); g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  const smooth = mergeVertices(g, 0.001); smooth.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, envMapIntensity: 0.15, side: T.DoubleSide });
  const m = new T.Mesh(smooth, mat); m.receiveShadow = true; m.name = 'Distant ridges'; group.add(m); return m;
}

// ---- loading: IndexedDB cache first, else generate in a background worker, then store.
const DB = 'town-terrain', STORE = 'regions';
function idb() { return new Promise((ok, no) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
async function cacheGet(key) { try { const db = await idb(); return await new Promise(ok => { const r = db.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => ok(r.result || null); r.onerror = () => ok(null); }); } catch { return null; } }
async function cachePut(key, value) { try { const db = await idb(); await new Promise((ok, no) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(value, key); tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error); }); } catch (err) { console.warn('town: terrain not cached', err?.message || err); /* only costs a regeneration next time */ } }
export async function clearTerrainCache() { try { const db = await idb(); await new Promise(ok => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).clear(); tx.oncomplete = () => ok(); }); } catch { /* nothing cached */ } }

let worker = null;
export async function loadTerrain(layout, key) {
  const t0 = performance.now();
  const hit = await cacheGet(key);
  if (hit) return { terrain: hit, source: 'cache', ms: performance.now() - t0 };
  if (!worker) worker = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
  const terrain = await new Promise((ok, no) => {
    const id = Math.random();
    const onMsg = e => { if (e.data.id !== id) return; worker.removeEventListener('message', onMsg); e.data.error ? no(new Error(e.data.error)) : ok(e.data.terrain); };
    worker.addEventListener('message', onMsg); worker.postMessage({ id, layout });
  });
  const ms = performance.now() - t0;
  cachePut(key, terrain);
  return { terrain, source: 'generated', ms };
}
