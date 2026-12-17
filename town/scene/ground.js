// Terrain mesh, water and the distant ridges, from a generated terrain (engine/terrain-gen.js), drawn with
// the baseline's own modules (scene/kit): its land material, water shader and hinterland.
import * as T from '../vendor/three/three.module.js';
import { makeWater } from './kit/water.js';
import { makeLandMaterial, addHinterland } from './kit/land.js';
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

function dataTex(bytes, size) {
  const t = new T.DataTexture(bytes, size, size, T.RGBAFormat); t.needsUpdate = true; t.flipY = false;
  t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.wrapS = t.wrapT = T.ClampToEdgeWrapping;
  return t;
}

// The baseline baker's ground color (work/modern/ground.mjs), run per pixel from the generator's inputs
// instead of baked into a 2048 image: the region is 432 m wide, so a baked map would be 42 cm per pixel
// where the baseline's is 4.3 cm. Same noise fields (the lattice hash of ground-fields.mjs at the same
// frequencies per meter), same colors and weights. Generalized only where the baker named its one street:
// distances come from the nearest road of any kind, and every road keeps wheel ruts at its own lane.
// Bump reads the gamma-encoded red as the baseline's bumpMap did; contact shade reads the lot distance.
const LAND_PARS = `
uniform sampler2D landA;uniform sampler2D landB;varying vec3 vLandW;float landH;float landContact;float streetMix;vec2 streetGx;vec2 streetGy;
float landLattice(ivec2 c,uint seed){uint a=(uint(c.x)+97u)*1597334677u^(uint(c.y)+31u)*3812015801u^seed*2798796415u;a=(a^(a>>15u))*2246822507u;return float(a^(a>>13u))/4294967296.;}
float landField(vec2 p,uint seed){vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);ivec2 c=ivec2(i);
 return mix(mix(landLattice(c,seed),landLattice(c+ivec2(1,0),seed),f.x),mix(landLattice(c+ivec2(0,1),seed),landLattice(c+ivec2(1,1),seed),f.x),f.y);}
float landSoft(float t){t=clamp(t,0.,1.);return t*t*(3.-2.*t);}
vec3 landBlend(vec3 a,vec3 b,float t){return mix(a,b,clamp(t,0.,1.));}
// The frontier town's built-up ground (style in buildGround): rects where grass gives way to packed dirt, and the streets' own
// surface (the pack's cobblestone at the city stage, its packed dirt before, each with its normal map). All off (count 0, no street kind) for every other
// page, so they draw as before.
uniform float uCoreAmt;uniform int uCoreN;uniform vec4 uCore[6];
float landCore(vec2 p){float c=0.;for(int i=0;i<6;i++){if(i>=uCoreN)break;vec4 r=uCore[i];vec2 e=max(max(r.xy-p,p-r.zw),vec2(0.));c=max(c,1.-landSoft(length(e)/7.));}return c;}
// The streets' own surface (pack 2.0.7 road textures, repeat in meters from roads.json: 24 x 12 cobblestone, 12 x 12 packed dirt): a
// street is a straight run along X or Z (axis, center, from, to). U is the distance along the street over the repeat's length and V
// the negative signed offset from the centerline over its width (the pack's streetUV). On an east-west street that is (x, -(z - c));
// on a north-south one (z, x - c): both right handed, so the normal map's +Y follows +V. World-continuous, so no seam appears where
// two surfaces meet. A pixel takes the street whose centerline it is nearest within the street's own run.
uniform sampler2D uStreetTex;uniform sampler2D uStreetNorm;uniform int uStreetKind;uniform int uStreetN;uniform vec4 uStreets[8];uniform float uStreetNormScale;uniform vec2 uStreetRepeat;
struct StreetMap{vec2 uv;vec2 tu;vec2 tv;};
StreetMap streetMap(vec2 w){
 StreetMap m;m.uv=vec2(w.x,-w.y)/uStreetRepeat;m.tu=vec2(1.,0.);m.tv=vec2(0.,-1.);float best=1e9;
 for(int i=0;i<8;i++){if(i>=uStreetN)break;vec4 s=uStreets[i];bool ew=s.x<.5;float along=ew?w.x:w.y,across=ew?w.y-s.y:w.x-s.y;
  if(along<s.z||along>s.w||abs(across)>=best)continue;best=abs(across);
  if(ew){m.uv=vec2(w.x,-across)/uStreetRepeat;m.tu=vec2(1.,0.);m.tv=vec2(0.,-1.);}else{m.uv=vec2(w.y,across)/uStreetRepeat;m.tu=vec2(0.,1.);m.tv=vec2(1.,0.);}}
 return m;
}
StreetMap streetM;
`;
const LAND_COLOR = `{
 vec2 q=vLandW.xz+1000.,fw=fwidth(vLandW.xz);float px=max(fw.x,fw.y);float x=vLandW.x,z=vLandW.z;
 vec4 A=texture2D(landA,vUv),Bt=texture2D(landB,vUv),Ct=texture2D(aoMap,vUv);
 float d=(A.r-.5)*7.2,sgn0=(A.g-.5)*16.,lot=A.b*8.,hilltop=A.a*32.-2.;
 float lat=Bt.r*6.,lane=Bt.g*9.,bar=Bt.b,cut=Bt.a,shelf=Ct.g*2.,ford=Ct.b,fill=Ct.a;
 // 4.3 cm grain and 17 cm grit fade to their mean once a pixel covers them, as the baked map's mipmaps did.
 float broad=landField(q*vec2(11.,9.)/88.,7u),tuft=landField(q*vec2(51.,39.)/88.,14u),rough=landField(q*vec2(109.,98.)/88.,22u),meadowN=landField(q*vec2(4.,6.)/88.,71u);
 float grain=mix(landLattice(ivec2(floor(q*2048./88.)),11u),.5,smoothstep(.03,.09,px));
 vec3 rgb=landBlend(vec3(51,78,38),vec3(146,144,72),landSoft(.41*broad+.59*meadowN));rgb=landBlend(rgb,vec3(69,106,50),tuft*.36);
 rgb=landBlend(rgb,vec3(143,128,74),landSoft((tuft*.55+meadowN*.45-.62)*4.)*.7);
 float ridgeBand=.5+.5*sin(x*1.4+z*.58+hilltop*3.7+rough*.9);
 vec3 mineral=landBlend(vec3(84,92,88),vec3(139,137,117),.48*rough+.34*broad+.18*ridgeBand);
 rgb=landBlend(rgb,mineral,landSoft((hilltop-2.1)/3.)*(.72+.28*ridgeBand));
 float sand=landSoft((d+bar*1.18+.12*tuft)/.18);rgb=landBlend(rgb,landBlend(vec3(160,137,94),vec3(206,188,133),rough),sand);
 float erode=landSoft((d+.46*cut+.03)/.13)*cut*(1.-fill);rgb=landBlend(rgb,vec3(104,85,65),erode);
 // Banks: the slope face under the grass lip is bare dark earth except on
 // sand bars, so a bank reads as a brow over the water as the baseline's cut banks do.
 float brow=landSoft((d+1.6+1.2*cut)/.5)*(1.-landSoft((d+.04)/.1))*(1.-landSoft(bar/.45))*(1.-fill);rgb=landBlend(rgb,landBlend(vec3(80,64,45),vec3(102,83,58),rough),brow*.9);
 float grit=mix(landField(q*vec2(517.,445.)/88.,101u),.5,smoothstep(.1,.3,px)),packed=landField(q*vec2(147.,182.)/88.,15u);
 // The baker's street edge wanders by up to .64+.38 m; a narrow track's by .21 m. Lane says which.
 float wide=clamp(lane/2.48,0.,1.);
 float wob=mix(.21*sin(x*.42+z*.31),.64*sin(x*.52+z*.33+.8)+.38*sin(x*.97+.4*z),wide);
 float sgn=sgn0-wob,rd=max(0.,sgn0-.21*wob);
 float scatter=(tuft-.5)*1.04+(packed-.5)*.60+(grit-.5)*.24;
 float shoulderWear=1.-landSoft((sgn+1.09+scatter)/1.93);
 float narrowTrack=1.-landSoft((rd-.02-.22*rough)/.95);
 float verge=max(0.,1.-abs(sgn+.9)/3.1);
 float trail=max(shoulderWear*(1.-.70*verge*landSoft((tuft*.57+.43*packed-.40)/.43)),narrowTrack*.70);
 float apron=(1.-landSoft((lot+.15-.92*tuft)/.93))*(.57+.43*rough);
 vec3 dirt=landBlend(vec3(107,87,64),vec3(157,131,92),.38*grit+.32*packed+.30*grain);
 // the built-up ground is packed dirt, with a few grass tufts left; the edge of town keeps its grass
 float built=landCore(vLandW.xz)*uCoreAmt*(1.-.5*landSoft((tuft*.6+meadowN*.4-.56)*5.));
 rgb=landBlend(rgb,dirt,max(max(apron,trail),built));
 float wheelOffset=abs(abs(lat-lane)-.71+.09*sin(x*.53+z*.37));
 // Ruts only on a road's own surface (inside its edge): past it, the lateral distance belongs to whichever road
 // is nearest, and ruts drawn there crossed the lot aprons as a web of lines. Where two roads meet (the lateral
 // distance or the lane jumps between texels, which drew jagged lines) no rut is drawn either.
 float rut=(1.-landSoft(wheelOffset/(.15+.07*packed)))*trail*(.58+.37*tuft)*(1.-landSoft((sgn0+.35)/.7))*(1.-landSoft(fwidth(lane)*6.))*(1.-landSoft((fwidth(lat)/max(px,.02)-1.6)/1.2));
 rgb=landBlend(rgb,vec3(85,69,51),rut*.77);
 // a street (a wide lane, inside its edge) wears the pack's road texture, laid over everything below
 float paved=float(uStreetKind>0)*step(.9,lane)*(1.-landSoft((sgn0+.1)/.45));
 if(d>0.){rgb=landBlend(rgb,landBlend(vec3(102,116,100),vec3(150,151,116),rough),landSoft(d/(shelf+.15))*.7);rgb*=1.-.3*ford;if(ford>.25&&grain>.84)rgb=landBlend(rgb,vec3(128,122,104),ford*.6);}
 float fac=mix(.84+.15*broad+.13*rough+.10*grain,.90+.08*packed+.08*grit+.09*grain,max(trail,max(built,paved)));
 rgb=min(vec3(255.),rgb*fac)/255.;landH=rgb.r;
 diffuseColor.rgb*=mix(pow(rgb*.9478673+.0521327,vec3(2.4)),rgb*.0773993808,vec3(lessThanEqual(rgb,vec3(.04045))));
 streetMix=paved;streetM=streetMap(vLandW.xz);
 {vec2 gx=vec2(dot(dFdx(vLandW.xz),streetM.tu),dot(dFdx(vLandW.xz),streetM.tv))/uStreetRepeat,gy=vec2(dot(dFdy(vLandW.xz),streetM.tu),dot(dFdy(vLandW.xz),streetM.tv))/uStreetRepeat;
  diffuseColor.rgb=mix(diffuseColor.rgb,textureGrad(uStreetTex,streetM.uv,gx,gy).rgb,paved);streetGx=gx;streetGy=gy;}
 landH=mix(landH,.5,paved);
 landContact=.53*exp(-lot*3.6);
}
`;
// The street's normal map (cobblestone or packed dirt, OpenGL +Y, tangent space) laid on the street's own tangent frame: +U and +V as the street's UV runs
// them, taken to view space and squared to the surface normal.
const STREET_NORMAL = `if(uStreetKind>0&&streetMix>0.){
 vec3 mapN=textureGrad(uStreetNorm,streetM.uv,streetGx,streetGy).xyz*2.-1.;mapN.xy*=uStreetNormScale;
 vec3 Tv=mat3(viewMatrix)*vec3(streetM.tu.x,0.,streetM.tu.y),Bv=mat3(viewMatrix)*vec3(streetM.tv.x,0.,streetM.tv.y);
 vec3 Tn=normalize(Tv-normal*dot(Tv,normal));vec3 Bn=normalize(Bv-normal*dot(Bv,normal)-Tn*dot(Bv,Tn));
 normal=normalize(mix(normal,normalize(Tn*mapN.x+Bn*mapN.y+normal*mapN.z),streetMix));
}`;
const NO_STYLE = { coreAmt: 0, core: [], street: null };
const NO_TEX = (() => { const t = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, T.RGBAFormat); t.needsUpdate = true; return t; })();
function hookLand(material, textures, style = NO_STYLE) {
  material.onBeforeCompile = shader => {
    shader.uniforms.landA = { value: textures.landA }; shader.uniforms.landB = { value: textures.landB };
    const st = style.street, sk = st ? st.kind : 0;
    shader.uniforms.uStreetKind = { value: sk }; shader.uniforms.uStreetTex = { value: st?.color || NO_TEX }; shader.uniforms.uStreetNorm = { value: st?.normal || NO_TEX };
    shader.uniforms.uStreetNormScale = { value: st?.normalScale ?? 0 }; shader.uniforms.uStreetRepeat = { value: new T.Vector2(...(st?.repeat || [3, 3])) }; shader.uniforms.uStreetN = { value: Math.min(8, st?.streets.length || 0) };
    shader.uniforms.uStreets = { value: Array.from({ length: 8 }, (_, k) => new T.Vector4(...(st?.streets[k] || [0, 0, 0, 0]))) };
    shader.uniforms.uCoreAmt = { value: style.coreAmt }; shader.uniforms.uCoreN = { value: Math.min(6, style.core.length) };
    shader.uniforms.uCore = { value: Array.from({ length: 6 }, (_, k) => new T.Vector4(...(style.core[k] || [0, 0, 0, 0]))) };
    shader.vertexShader = 'varying vec3 vLandW;\n' + shader.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvLandW=(modelMatrix*vec4(transformed,1.)).xyz;');
    shader.fragmentShader = LAND_PARS + shader.fragmentShader
      .replace('#include <bumpmap_pars_fragment>', shaderChunk('bumpmap_pars_fragment').replace('vec2 dHdxy_fwd() {', 'vec2 dHdxy_fwd() {\n\t\treturn bumpScale*vec2(dFdx(landH),dFdy(landH));'))
      .replace('#include <map_fragment>', LAND_COLOR + '#include <map_fragment>')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + STREET_NORMAL)
      .replace('#include <aomap_fragment>', shaderChunk('aomap_fragment').replace('texture2D( aoMap, vUv2 ).r', 'max(0.,texture2D( aoMap, vUv2 ).r-landContact*.88)'));
  };
  material.customProgramCacheKey = () => 'town-land-4';
}
const shaderChunk = name => T.ShaderChunk[name];

// style (the frontier page's): { coreAmt: how far the grass gives way, core: [[x0, z0, x1, z1], ...], street: { kind: 1 packed dirt or 2
// cobblestone, color, normal (textures), normalScale, repeat: [along, across] in meters, streets: [[axis 0 east-west or 1 north-south, centerline, from, to], ...] } }
export function buildGround(group, t, { sun, clock, kit, style }) {
  const sizeX = t.x1 - t.x0, sizeZ = t.z1 - t.z0, cx = (t.x0 + t.x1) / 2, cz = (t.z0 + t.z1) / 2, rect = [t.x0, t.z0, sizeX, sizeZ];
  const fieldsTex = dataTex(t.fields, t.tex), flowTex = dataTex(t.flow, t.tex), landA = dataTex(t.landA, t.tex), landB = dataTex(t.landB, t.tex), landC = dataTex(t.landC, t.tex);
  const white = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, T.RGBAFormat); white.needsUpdate = true;
  const geo = new T.PlaneGeometry(sizeX, sizeZ, t.W - 1, t.H - 1); geo.rotateX(-Math.PI / 2); geo.translate(cx, 0, cz);
  const v = geo.attributes.position, uv = geo.attributes.uv;
  for (let k = 0; k < v.count; k++) { const i = k % t.W, j = Math.floor(k / t.W); v.setY(k, t.data[(j * t.W + i) * CHANNELS]); uv.setXY(k, (v.getX(k) - t.x0) / sizeX, (v.getZ(k) - t.z0) / sizeZ); }
  geo.setAttribute('uv2', uv.clone()); geo.computeVertexNormals();
  const mat = makeLandMaterial({ map: white, ao: landC, bump: white });
  hookLand(mat, { landA, landB }, style);
  const land = kit.mesh(geo, mat, true, true); land.name = 'Region terrain';
  const water = makeWater(kit, { hydro: fieldsTex, flowTex, sun, clock, waterY: WATER_LEVEL, rect, fordStyle: 1 });
  water.name = 'Rivers';
  const ground = kit.ground;
  // The far ridges stand on the region's own edge, which is higher than the baseline valley's.
  let edge = 0, n = 0; for (let i = 0; i < t.W; i++) for (const j of [0, t.H - 1]) { edge += t.data[(j * t.W + i) * CHANNELS]; n++; }
  const ridges = addHinterland(kit, mat, { rect, lift: Math.max(0, edge / n - 4) });
  hookLand(ridges.material, { landA, landB }, style); // a material clone does not carry onBeforeCompile
  return { land, water, ridges, ground, rect, textures: [fieldsTex, flowTex, landA, landB, landC, white] };
}

// ---- loading: IndexedDB cache first, else generate in a background worker, then store.
const DB = 'town-terrain', STORE = 'regions';
function idb() { return new Promise((ok, no) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
async function cacheGet(key) { try { const db = await idb(); return await new Promise(ok => { const r = db.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => ok(r.result || null); r.onerror = () => ok(null); }); } catch { return null; } }
async function cachePut(key, value) { try { const db = await idb(); await new Promise((ok, no) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(value, key); tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error); }); } catch (err) { console.warn('town: terrain not cached', err?.message || err); /* only costs a regeneration next time */ } }
export async function clearTerrainCache() { try { const db = await idb(); await new Promise(ok => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).clear(); tx.oncomplete = () => ok(); }); } catch { /* nothing cached */ } }

const workers = new Map();
// A planned layout carries functions (its built ground), which a worker message cannot; the frontier sample passes
// its own worker, which plans the layout again from the message (opts.workerUrl, opts.message).
export async function loadTerrain(layout, key, opts = {}) {
  const t0 = performance.now();
  const hit = await cacheGet(key);
  if (hit) return { terrain: hit, source: 'cache', ms: performance.now() - t0 };
  const url = opts.workerUrl || new URL('./terrain-worker.js', import.meta.url).href;
  if (!workers.has(url)) workers.set(url, new Worker(url, { type: 'module' }));
  const worker = workers.get(url);
  const terrain = await new Promise((ok, no) => {
    const id = Math.random();
    const onMsg = e => { if (e.data.id !== id) return; worker.removeEventListener('message', onMsg); e.data.error ? no(new Error(e.data.error)) : ok(e.data.terrain); };
    worker.addEventListener('message', onMsg); worker.postMessage({ id, ...(opts.message || { layout }) });
  });
  const ms = performance.now() - t0;
  cachePut(key, terrain);
  return { terrain, source: 'generated', ms };
}
