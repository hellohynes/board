#!/usr/bin/env node
// Validate 3D model manifests (schema 2.0.0) and measure the glTF binary each one names.
// A file without schemaVersion that names a model is read as the 3D sample's placement.json:
// only the geometry checks run on it.
// Usage: node tools/validate-model.mjs [--model-dir dir] manifest.json ...
// Exit 1 if any manifest fails. A model file that does not exist yet is listed, not failed.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const here = dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(readFileSync(resolve(here, '../docs/schema/town-model-2.0.0.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: true, strictTuples: false, strictRequired: false }).compile(schema);

const TOL = 0.01; // meters
const CUES = { needs: '#fa4b15', work: '#ffcf05', agent: '#12dcce' };
const lin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const cueLinear = Object.fromEntries(Object.entries(CUES).map(([k, h]) => [k, [1, 3, 5].map(i => lin(parseInt(h.slice(i, i + 2), 16) / 255))]));
const near = (a, b) => a && b && [0, 1, 2].every(i => Math.abs(a[i] - b[i]) < 0.01);
const r3 = v => +v.toFixed(3);

// ---- glTF binary reading ----
function readGlb(file) {
  const b = readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw Error('not a binary glTF');
  const jsonLength = b.readUInt32LE(12), json = JSON.parse(b.subarray(20, 20 + jsonLength).toString('utf8'));
  const binStart = 20 + jsonLength + 8;
  return { json, bin: b, binStart };
}
const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
function local(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}
const apply = (m, p) => [0, 1, 2].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
function worldMatrices(json) {
  const out = new Map(), I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const walk = (i, parent) => { const m = mul(parent, local(json.nodes[i])); out.set(i, m); for (const c of json.nodes[i].children || []) walk(c, m); };
  for (const s of json.scenes || []) for (const r of s.nodes) walk(r, I);
  return out;
}
function positions(glb, accessorIndex) {
  const { json, bin, binStart } = glb, a = json.accessors[accessorIndex], v = json.bufferViews[a.bufferView];
  const stride = v.byteStride || 12, begin = binStart + (v.byteOffset || 0) + (a.byteOffset || 0);
  return i => [0, 1, 2].map(k => bin.readFloatLE(begin + stride * i + 4 * k));
}

// ---- checks ----
function measure(m, glb, report, fail, sampleMode = false) {
  const { json } = glb, W = worldMatrices(json);
  const nodeNames = new Set(json.nodes.map(n => n.name));
  const anims = new Map((json.animations || []).map(a => [a.name, Math.max(...a.samplers.map(s => json.accessors[s.input].max[0]))]));
  report.model = { nodes: json.nodes.length, meshes: json.meshes.length, primitives: json.meshes.reduce((n, x) => n + x.primitives.length, 0), materials: (json.materials || []).length, clips: anims.size };

  // Named nodes for states and attach points.
  const wanted = [...new Set([...Object.values(m.states || {}).flatMap(s => s.nodes), ...Object.values(m.attachPoints || {}).map(a => a.node)])];
  const missingNodes = wanted.filter(n => !nodeNames.has(n));
  report.namedNodes = { wanted: wanted.length, found: wanted.length - missingNodes.length, missing: missingNodes };
  if (missingNodes.length) fail(`${missingNodes.length} named node(s) not in the model: ${missingNodes.join(', ')}`);
  const missingClips = Object.keys(m.clips || {}).filter(c => !anims.has(c));
  report.clips = { wanted: Object.keys(m.clips || {}).length, found: Object.keys(m.clips || {}).length - missingClips.length, missing: missingClips };
  if (missingClips.length) fail(`${missingClips.length} clip(s) not in the model: ${missingClips.join(', ')}`);
  for (const [c, def] of Object.entries(m.clips || {})) for (const e of def.events || [])
    if (anims.has(c) && e.atMs > anims.get(c) * 1000 + 1) fail(`clip ${c}: event ${e.event} at ${e.atMs} ms is past the clip end (${r3(anims.get(c) * 1000)} ms)`);

  // Bounds, per part where parts are tagged, from the actual vertices.
  const parts = [], untagged = [];
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  json.nodes.forEach((n, ni) => {
    if (n.mesh == null || !W.has(ni)) return;
    json.meshes[n.mesh].primitives.forEach((p, pi) => {
      const at = positions(glb, p.attributes.POSITION), count = json.accessors[p.attributes.POSITION].count;
      const ranges = p.extras?.parts || [];
      const tagged = ranges.reduce((s, r) => s + r.count, 0);
      if (tagged !== count) untagged.push(`${n.name}#${pi}: ${count - tagged} of ${count} vertices untagged`);
      const material = json.materials?.[p.material];
      for (const r of ranges.length ? ranges : [{ assembly: '(untagged)', first: 0, count }]) {
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let i = r.first; i < r.first + r.count; i++) { const q = apply(W.get(ni), at(i)); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } }
        parts.push({ node: n.name, assembly: r.assembly, material, lo, hi });
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], lo[k]); max[k] = Math.max(max[k], hi[k]); }
      }
    });
  });
  report.boundsMeters = { min: min.map(r3), max: max.map(r3) };
  report.partsTagging = { parts: parts.length, assemblies: new Set(parts.map(p => p.assembly)).size, untagged };
  if (untagged.length) fail(`untagged vertices: ${untagged.join('; ')}`);
  if (m.porch && !parts.some(p => p.assembly === m.porch.deckAssembly)) fail(`deck assembly ${m.porch.deckAssembly} is not tagged in the model`);
  // A joined assembly the model does not use only skips nothing, so it is listed, not failed.
  report.partsTagging.joinedNotInModel = (m.parts?.joinedAssemblies || []).filter(a => !parts.some(p => p.assembly === a));

  // Grade: the anchor is at y = 0.
  report.gradeMeters = r3(min[1]);
  if (Math.abs(min[1]) > TOL) fail(`lowest point is ${r3(min[1])} m from grade (limit ${TOL})`);

  // Footprint: nothing leaves it except the porch deck and cover, toward the street, by overhangMeters.
  if (m.localOrigin === 'lot center at grade') {
    const hx = 1.5 * m.footprintTiles[0], hz = 1.5 * m.footprintTiles[1], front = (m.frontNormalWorld || [0, 0, 1])[2];
    // The 3D sample format declares no porch, so its front overhang is reported, not judged.
    const allowFront = m.porch ? m.porch.overhangMeters : sampleMode ? Infinity : 0;
    const over = parts.map(p => {
      const side = Math.max(p.lo[0] < -hx ? -hx - p.lo[0] : 0, p.hi[0] > hx ? p.hi[0] - hx : 0);
      const rear = front > 0 ? Math.max(0, -hz - p.lo[2]) : Math.max(0, p.hi[2] - hz);
      const fwd = front > 0 ? Math.max(0, p.hi[2] - hz) : Math.max(0, -hz - p.lo[2]);
      return { part: p.assembly, side: r3(side), rear: r3(rear), front: r3(fwd) };
    });
    const worst = k => over.reduce((w, o) => (o[k] > w[k] ? o : w), { [k]: 0 });
    const s = worst('side'), r = worst('rear'), f = worst('front');
    report.footprint = { halfMeters: [hx, hz], sideOverMeters: s.side, sidePart: s.part || null, rearOverMeters: r.rear, rearPart: r.part || null, frontOverMeters: f.front, frontPart: f.part || null, frontAllowedMeters: allowFront === Infinity ? 'not declared (sample format)' : allowFront };
    if (s.side > TOL) fail(`part ${s.part} leaves the footprint sideways by ${s.side} m`);
    if (r.rear > TOL) fail(`part ${r.part} leaves the footprint at the rear by ${r.rear} m`);
    if (f.front > allowFront + TOL) fail(`part ${f.part} reaches ${f.front} m past the front, allowed ${allowFront}`);
    if (m.frontFootprintVertexLocalMeters) {
      const want = [hx, 0, front * hz];
      if (!near(m.frontFootprintVertexLocalMeters, want)) fail(`frontFootprintVertexLocalMeters ${JSON.stringify(m.frontFootprintVertexLocalMeters)} does not match the footprint corner ${JSON.stringify(want)}`);
    }
  }

  // Cue colors may only sit in geometry a state turns on and off, never in always-visible geometry.
  const stateNodes = Object.values(m.states || {}).map(s => new Set(s.nodes));
  // A node is switched by state only if some state shows it and some state does not; any other node is always visible.
  const toggled = name => stateNodes.some(s => s.has(name)) && stateNodes.some(s => !s.has(name));
  const cueHits = [];
  for (const p of parts) {
    const mat = p.material; if (!mat) continue;
    const base = mat.pbrMetallicRoughness?.baseColorFactor, em = mat.emissiveFactor;
    for (const [cue, c] of Object.entries(cueLinear)) if ((base && near(base, c)) || (em && near(em, c))) cueHits.push({ cue, material: mat.name, part: p.assembly, node: p.node, toggled: toggled(p.node) });
  }
  const fixed = cueHits.filter(h => !h.toggled);
  report.cueColors = { partsUsingCueColors: cueHits.length, inAlwaysVisibleGeometry: [...new Set(fixed.map(h => `${h.cue}: material ${h.material}, part ${h.part}`))] };
  if (fixed.length) fail(`cue colors in always-visible geometry: ${report.cueColors.inAlwaysVisibleGeometry.join('; ')}`);

  // Attach points.
  const nodeIndex = new Map(json.nodes.map((n, i) => [n.name, i]));
  const where = name => (nodeIndex.has(name) && W.has(nodeIndex.get(name)) ? apply(W.get(nodeIndex.get(name)), [0, 0, 0]) : null);
  const ap = {};
  for (const [k, a] of Object.entries(m.attachPoints || {})) { const p = where(a.node); ap[k] = p && p.map(r3); }
  report.attachPointsMeters = ap;
  if (m.localOrigin === 'lot center at grade' && ap.telegram) {
    const hx = 1.5 * m.footprintTiles[0], hz = 1.5 * m.footprintTiles[1];
    if (Math.abs(ap.telegram[0]) > hx || Math.abs(ap.telegram[2]) > hz) fail('attach:telegram is outside the footprint');
    if (ap.telegram[1] < 2.3) fail(`attach:telegram is ${ap.telegram[1]} m up, below one storey (2.30 m)`);
  }

  // Mover scale.
  if (m.scaleCheck) {
    const got = m.scaleCheck.measure === 'figure-height' ? max[1] - min[1] : m.scaleCheck.measure === 'withers-height' ? ap.withers?.[1] : null;
    report.scaleMeters = { measure: m.scaleCheck.measure, declared: m.scaleCheck.meters, measured: got == null ? null : r3(got) };
    if (got == null) fail(`cannot measure ${m.scaleCheck.measure}`);
    else if (Math.abs(got - m.scaleCheck.meters) > 0.03) fail(`${m.scaleCheck.measure} measured ${r3(got)} m, declared ${m.scaleCheck.meters} m`);
  }
}

function semantic(m, fail) {
  if (m.states && !m.states[m.state]) fail(`default state "${m.state}" is not in states`);
  if ((m.kind === 'building' || m.kind === 'institution') && m.frontageTiles !== m.footprintTiles[0]) fail(`frontageTiles ${m.frontageTiles} is not footprintTiles[0] ${m.footprintTiles[0]}`);
  if ((m.kind === 'building' || m.kind === 'institution') && !Number.isInteger(m.footprintTiles[0] + m.footprintTiles[1])) fail('building footprints are whole tiles');
  for (const [s, d] of Object.entries(m.states || {})) for (const c of d.clips || []) if (!m.clips?.[c]) fail(`state ${s} plays clip ${c}, which is not in clips`);
  if (m.movement && !m.clips?.[m.movement.cycleClip]) fail(`movement.cycleClip ${m.movement.cycleClip} is not in clips`);
  const needAttach = new Set(Object.values(m.states || {}).flatMap(s => s.cueLights || []));
  if (m.kind === 'building' || m.kind === 'institution') ['telegram', 'entrance', 'work-spot-0'].forEach(a => needAttach.add(a));
  for (const a of needAttach) if (!m.attachPoints?.[a]) fail(`attach point ${a} is required (kind ${m.kind}${['work', 'agent'].includes(a) ? ', cue light used by a state' : ''})`);
}

// ---- main ----
const args = process.argv.slice(2);
let modelDir = null;
const files = [];
for (let i = 0; i < args.length; i++) if (args[i] === '--model-dir') modelDir = args[++i]; else files.push(args[i]);
let failed = 0;
for (const f of files) {
  const m = JSON.parse(readFileSync(f, 'utf8')), problems = [], fail = s => problems.push(s), report = {};
  const sample = !m.schemaVersion;
  report.format = sample ? '3D sample (placement.json): geometry checks only' : `schema ${m.schemaVersion}`;
  if (!sample) {
    if (!validate(m)) for (const e of validate.errors) fail(`schema: ${e.instancePath || '/'} ${e.message}`);
    else semantic(m, fail);
  }
  const candidates = [modelDir && join(modelDir, m.model.split('/').pop()), join(dirname(f), m.model)].filter(Boolean);
  const file = candidates.find(existsSync);
  if (!file) report.modelFile = `not delivered yet (${m.model})`;
  else if (!file.endsWith('.glb')) report.modelFile = `${file}: only .glb is measured for now`;
  else {
    report.modelFile = file;
    try { measure(m, readGlb(file), report, fail, sample); } catch (e) { fail(`model: ${e.message}`); }
  }
  console.log(`\n${f}\n${JSON.stringify(report, null, 1).replace(/\n\s*/g, ' ')}`);
  if (problems.length) { failed++; console.log(`FAIL (${problems.length}):\n  - ${problems.join('\n  - ')}`); } else console.log('PASS');
}
console.log(`\n${files.length - failed} of ${files.length} manifests pass`);
process.exit(failed ? 1 : 0);
