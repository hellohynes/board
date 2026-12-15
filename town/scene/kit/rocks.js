// Stones (scene/baseline/scene.mjs stoneFinish, addRocks): bedded stones half in the ground, a wet band and
// a foam ring cut where a stone meets the water, skerries on the shallow shelf. Unchanged except that the
// fixed stones, the scatter area and the skerry area are options, and a region may ask for fewer segments.
import * as T from '../../vendor/three/three.module.js';
import { mergeBufferGeometries } from '../../vendor/three/BufferGeometryUtils.js';
import { mix, drain } from './core.js';

export function stoneFinish() {
  const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: .9, envMapIntensity: .24 });
  m.onBeforeCompile = sh => {
    sh.vertexShader = 'varying vec3 lithic;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nlithic=position;');
    sh.fragmentShader = 'varying vec3 lithic;float sv(vec3 p){return fract(sin(dot(p,vec3(52.3,69.1,113.2)))*19345.22);}float stone(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(sv(i),sv(i+vec3(1,0,0)),f.x),mix(sv(i+vec3(0,1,0)),sv(i+vec3(1,1,0)),f.x),f.y),mix(mix(sv(i+vec3(0,0,1)),sv(i+vec3(1,0,1)),f.x),mix(sv(i+vec3(0,1,1)),sv(i+vec3(1)),f.x),f.y),f.z);}\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\nfloat grit=stone(lithic*24.);float seam=sin(lithic.y*37.+lithic.x*3.+stone(lithic*5.)*2.);diffuseColor.rgb*=.73+.31*grit+.16*stone(lithic*4.)+.07*seam;float wetBand=1.-smoothstep(-.335,-.265,lithic.y);diffuseColor.rgb*=mix(vec3(1.),vec3(.42,.55,.57),wetBand);');
  };
  return m;
}

function fromG(gx, gy) { return [(gx + gy) / 64 * 3 - 15, (gy - gx) / 64 * 3 - 15 + 15.8]; }
const BASELINE_FIXED = [[-125, 293, .49], [-118, 295, .30], [-131, 286, .34], [-179, 324, .20], [-184, 319, .12], [150, 350, .39], [63, 430, .26]].map(([a, b, r]) => [...fromG(a, b), r]);

// opts.fixed: [[x, z, r]]; opts.scatter: { tries, x0, w, z0, h }; opts.skerries: { tries, max, x0, w, z0, h }; opts.segments: [w, h].
export function addRocks(kit, opts = {}) { return drain(rocksSteps(kit, opts)); }
// The same work as a generator that yields every 25 scatter tries, every 1000 skerry tries and before the merges
// (round 7 frame budget). Output unchanged.
export function* rocksSteps(kit, opts = {}) {
  const { ground, rand, reserve, audit, append, batch, waterY } = kit;
  const [ws, hs] = opts.segments || [24, 16];
  let id = 0, stones = 0;
  function add(x, z, r, h, color) {
    const g = new T.SphereGeometry(1, ws, hs), v = g.attributes.position;
    for (let i = 0; i < v.count; i++) {
      const a = v.getX(i), b = v.getY(i), c = v.getZ(i), q = .90 + .06 * Math.sin(a * 3 + c * 2) * Math.cos(b * 4 - a * .7);
      // Smoothly compressed crown and sole give the stones bedding planes.
      v.setXYZ(i, a * q, .83 * Math.tanh(b * 1.65) + .07 * a, c * q);
    }
    g.scale(r, h, r * .64); g.rotateY(rand() * 6); g.translate(x, 0, z); g.computeVertexNormals();
    g.computeBoundingBox(); const half = g.boundingBox.getCenter(new T.Vector3()).y;
    const bed = ground(x, z), wet = ground(x, z, 1) > 0; g.translate(0, bed - half, 0); g.computeBoundingBox(); const bb = g.boundingBox;
    if (!reserve('stone-' + id++, x, z, r, r, bb.min.y, bb.max.y, true)) return;
    audit.bearing('embedded stone center ' + id, (bb.min.y + bb.max.y) * .5, bed);
    append('rock', g, color); stones++;
    if (wet && bb.min.y < waterY && bb.max.y > waterY + .015) {
      // Intersect the actual rounded stone with the horizontal water plane.
      const vp = g.attributes.position, idx = g.index, pos = [];
      for (let j = 0; j < idx.count; j += 3) {
        const crossings = [];
        for (let k = 0; k < 3; k++) {
          const a = idx.getX(j + k), b = idx.getX(j + ((k + 1) % 3)), ay = vp.getY(a), by = vp.getY(b);
          if ((ay > waterY) === (by > waterY)) continue;
          const t = (waterY - ay) / (by - ay); crossings.push([mix(vp.getX(a), vp.getX(b), t), mix(vp.getZ(a), vp.getZ(b), t)]);
        }
        if (crossings.length !== 2) continue;
        const outside = ([X, Z]) => { const l = Math.hypot(X - x, Z - z) || 1; return [X + .032 * (X - x) / l, Z + .032 * (Z - z) / l]; };
        const [a, b] = crossings, A = outside(a), B = outside(b);
        for (const [X, Z] of [a, b, B, a, B, A]) pos.push(X, waterY + .009, Z);
      }
      if (pos.length) { const ring = new T.BufferGeometry(); ring.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); ring.computeVertexNormals(); append('stone-foam', ring, 0xc6d7cb); }
    }
  }
  for (const [x, z, r] of opts.fixed || BASELINE_FIXED) add(x, z, r, r * .34, 0x827c6d);
  const sc = { tries: 780, x0: -25, w: 42, z0: -12, h: 43, ...(opts.scatter || {}) };
  for (let i = 0; i < sc.tries; i++) {
    if (i % 25 === 24) yield;
    const x = rand() * sc.w + sc.x0, z = rand() * sc.h + sc.z0, d = ground(x, z, 1); if (ground(x, z, 3) < .6 || ground(x, z, 2) < .48 && ground(x, z, 7) < .4) continue;
    if (Math.abs(d) > .45 && rand() > .03) continue; const r = .036 + rand() ** 3 * .19; add(x, z, r, r * .47, rand() > .47 ? 0x968a73 : 0x7c8073);
  }
  // Place partly submerged skerries on the shallow shelf, selected by bed depth.
  const sk = { tries: 13000, max: 14, x0: -17, w: 36, z0: 13, h: 15, ...(opts.skerries || {}) };
  const initialRings = batch.get('stone-foam')?.length || 0; let inWater = 0;
  for (let j = 0; j < sk.tries && inWater < sk.max; j++) {
    if (j % 1000 === 999) yield;
    const x = sk.x0 + rand() * sk.w, z = sk.z0 + rand() * sk.h, d = ground(x, z, 1), depth = waterY - ground(x, z);
    if (d < .045 || depth < .065 || depth > .25 || ground(x, z, 2) < 1.5) continue;
    add(x, z, .38 + rand() * .29, (depth + .12) * 1.7, 0x7d8078);
    inWater = (batch.get('stone-foam')?.length || 0) - initialRings;
  }
  yield;
  const rocks = kit.flush('rock', opts.material || stoneFinish()); const foamMat = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .83, depthWrite: false, side: T.DoubleSide });
  const foamParts = batch.get('stone-foam'); let foam = null;
  if (foamParts?.length) { foam = kit.mesh(mergeBufferGeometries(foamParts), foamMat, false, false); foam.renderOrder = 2; batch.delete('stone-foam'); }
  return { stones, skerries: inWater, rocks, foam };
}
