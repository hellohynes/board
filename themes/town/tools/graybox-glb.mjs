#!/usr/bin/env node
// Write a gray-box glTF binary that satisfies a 2.0.0 model manifest: footprint-sized shell,
// porch deck and cover for buildings, one small box per state-only node, empty attach:* nodes,
// a placeholder clip per declared clip, and extras.parts tags for the clearance check.
// The scene draws these until the asset agent's model arrives.
// Usage: node tools/graybox-glb.mjs manifest.json out.glb
import { readFileSync, writeFileSync } from 'node:fs';

const m = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const out = process.argv[3];
const nodes = [], meshes = [], accessors = [], views = [], chunks = [];
let byteLength = 0;
function view(buf, target) {
  const pad = (4 - (buf.length % 4)) % 4;
  views.push({ buffer: 0, byteOffset: byteLength, byteLength: buf.length, ...(target ? { target } : {}) });
  chunks.push(buf, Buffer.alloc(pad)); byteLength += buf.length + pad;
  return views.length - 1;
}
function floats(arr, type, extra = {}) {
  const b = Buffer.alloc(arr.length * 4); arr.forEach((v, i) => b.writeFloatLE(v, i * 4));
  accessors.push({ bufferView: view(b, extra.target), componentType: 5126, count: arr.length / (type === 'VEC3' ? 3 : 1), type, ...(extra.minmax || {}) });
  return accessors.length - 1;
}
// One mesh per box: 24 vertices with normals, so it shades flat.
function box(name, assembly, [x0, y0, z0], [x1, y1, z1]) {
  const P = [], N = [], I = [];
  const faces = [[[1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]], [[-1, 0, 0], [[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]]],
    [[0, 1, 0], [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]], [[0, -1, 0], [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]]],
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]], [[0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]]];
  faces.forEach(([n, q], f) => { q.forEach(p => { P.push(...p); N.push(...n); }); I.push(4 * f, 4 * f + 1, 4 * f + 2, 4 * f, 4 * f + 2, 4 * f + 3); });
  const pos = floats(P, 'VEC3', { target: 34962, minmax: { min: [x0, y0, z0], max: [x1, y1, z1] } });
  const nor = floats(N, 'VEC3', { target: 34962 });
  const ib = Buffer.alloc(I.length * 2); I.forEach((v, i) => ib.writeUInt16LE(v, i * 2));
  accessors.push({ bufferView: view(ib, 34963), componentType: 5123, count: I.length, type: 'SCALAR' });
  meshes.push({ name, primitives: [{ attributes: { POSITION: pos, NORMAL: nor }, indices: accessors.length - 1, material: 0, extras: { parts: [{ assembly, first: 0, count: 24, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] }] } }] });
  nodes.push({ name, mesh: meshes.length - 1 });
  return nodes.length - 1;
}
const empty = (name, t) => { nodes.push({ name, translation: t }); return nodes.length - 1; };

const roots = [];
const states = Object.values(m.states);
const always = states[0].nodes.filter(n => states.every(s => s.nodes.includes(n)));
const switched = [...new Set(states.flatMap(s => s.nodes))].filter(n => !always.includes(n));
const attach = {};

if (m.localOrigin === 'lot center at grade') {
  const hx = 1.5 * m.footprintTiles[0], hz = 1.5 * m.footprintTiles[1], f = m.facing === 'back' ? -1 : 1;
  const deckH = m.porch ? m.porch.deckHeightMeters : 0, porchDepth = m.porch ? 1.2 : 0, over = m.porch ? m.porch.overhangMeters : 0;
  const top = Math.max(1, m.storeys || 1) * 2.3;
  const zs = [-hz + 0.1, hz - porchDepth - 0.05].map(z => z * f).sort((a, b) => a - b);
  roots.push(box(always[0] || 'shell', 'shell', [-hx + 0.1, 0, zs[0]], [hx - 0.1, top, zs[1]]));
  for (const n of always.slice(1)) roots.push(box(n, 'shell-detail-' + n, [-0.3, top, -0.3], [0.3, top + 0.4, 0.3]));
  if (m.porch) {
    const zd = [hz - porchDepth, hz + over - 0.05].map(z => z * f).sort((a, b) => a - b);
    roots.push(box('deck', m.porch.deckAssembly, [-hx + 0.1, 0, zd[0]], [hx - 0.1, deckH, zd[1]]));
    roots.push(box('porch-cover', 'porch-cover', [-hx + 0.1, 2.9, zd[0]], [hx - 0.1, 3.0, zd[1]]));
  }
  switched.forEach((n, i) => { const x = -hx + 0.6 + i * 0.8, z = (hz - porchDepth - 0.05) * f; roots.push(box(n, 'state-' + n, [x, 0.3, Math.min(z, z + 0.4 * f)], [x + 0.6, 0.9, Math.max(z, z + 0.4 * f)])); });
  const frontZ = (hz - porchDepth - 0.05) * f, deckZ = (hz - 0.4) * f;
  const spots = Object.keys(m.attachPoints).filter(k => k.startsWith('work-spot-'));
  const at = { telegram: [0, top, 0], work: [0, 1.2, frontZ], agent: [0.8, 1.6, deckZ], entrance: [0, deckH, deckZ], smoke: [hx - 1, top + 0.4, -hz * f * 0.5] };
  spots.forEach((k, i) => { at[k] = [-hx + (i + 1) * (2 * hx) / (spots.length + 1), deckH, deckZ]; });
  for (const [k, a] of Object.entries(m.attachPoints)) roots.push(attach[k] = empty(a.node, at[k] || [0, top, 0]));
} else {
  // Movers: a box as tall as the declared figure height, or a body with withers at the declared height.
  const hx = 1.5 * m.footprintTiles[0], hz = 1.5 * m.footprintTiles[1];
  const h = m.scaleCheck.measure === 'figure-height' ? m.scaleCheck.meters : m.scaleCheck.meters + 0.35;
  const joined = (m.parts.joinedAssemblies[0]) || 'body';
  roots.push(box(always[0] || 'body', joined, [-hx, 0, -hz], [hx, h, hz]));
  for (const n of always.slice(1)) roots.push(box(n, joined, [-hx, h * 0.5, -hz], [hx, h * 0.6, hz]));
  switched.forEach((n, i) => roots.push(box(n, joined, [hx, h * 0.5 + 0.1 * i, -0.05], [hx + 0.1, h * 0.5 + 0.1 * i + 0.08, 0.05])));
  for (const [k, a] of Object.entries(m.attachPoints || {})) roots.push(empty(a.node, k === 'withers' ? [hx * 0.4, m.scaleCheck.meters, 0] : [0, h + 0.1, 0]));
}

// Placeholder clips: a slow scale pulse on the first node of a state that plays the clip, long enough for its events.
const animations = [];
for (const [name, c] of Object.entries(m.clips || {})) {
  const owner = Object.values(m.states).find(s => (s.clips || []).includes(name)) || states[0];
  const target = nodes.findIndex(n => n.name === owner.nodes[0]);
  const end = Math.max(1, ...(c.events || []).map(e => e.atMs / 1000 + 0.1));
  const input = floats([0, end / 2, end], 'SCALAR', { minmax: { min: [0], max: [end] } });
  const output = floats([1, 1, 1, 1, 1.02, 1, 1, 1, 1], 'VEC3');
  animations.push({ name, samplers: [{ input, output, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: target, path: 'scale' } }] });
}

const json = {
  asset: { version: '2.0', generator: 'town gray box' },
  scene: 0, scenes: [{ nodes: roots }], nodes, meshes, accessors, bufferViews: views,
  buffers: [{ byteLength }], materials: [{ name: 'gray box', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.5, 0.5, 1], metallicFactor: 0, roughnessFactor: 0.9 } }],
  ...(animations.length ? { animations } : {})
};
let js = Buffer.from(JSON.stringify(json)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
const bin = Buffer.concat(chunks);
const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
const h1 = Buffer.alloc(8); h1.writeUInt32LE(js.length, 0); h1.writeUInt32LE(0x4e4f534a, 4);
const h2 = Buffer.alloc(8); h2.writeUInt32LE(bin.length, 0); h2.writeUInt32LE(0x004e4942, 4);
writeFileSync(out, Buffer.concat([head, h1, js, h2, bin]));
console.log(`${out}: ${nodes.length} nodes, ${meshes.length} boxes, ${animations.length} clips, ${12 + 16 + js.length + bin.length} bytes`);
