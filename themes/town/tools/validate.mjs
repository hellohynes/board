#!/usr/bin/env node
// Validate placement manifests against docs/schema/town-asset.schema.json, then run the
// checks JSON Schema cannot express, printing the numbers each check used.
// Usage: node tools/validate.mjs [--palette palette.json] manifest.json ...
// Exit 1 if any manifest fails.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPng } from './png.mjs';
import Ajv2020 from 'ajv/dist/2020.js';

const here = dirname(fileURLToPath(import.meta.url));
// 1.0.x files (and the sample, which has no schemaVersion) use the approved 1.0.0 schema; 1.1.x files the proposed 1.1.0.
const compile = f => new Ajv2020({ allErrors: true, strict: true, strictTuples: false, strictRequired: false }).compile(JSON.parse(readFileSync(resolve(here, '../docs/schema', f), 'utf8')));
const validators = { '1.0': compile('town-asset.schema.json'), '1.1': compile('town-asset-1.1.0.schema.json') };
const validatorFor = m => validators[(m.schemaVersion || '1.0').split('.').slice(0, 2).join('.')] || null;

const args = process.argv.slice(2);
let palette = null;
const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--palette') { const p = JSON.parse(readFileSync(args[++i], 'utf8')); palette = Array.isArray(p) ? p : p.colors; }
  else files.push(args[i]);
}

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const inCanvas = ([x, y], [w, h]) => x >= 0 && y >= 0 && x <= w && y <= h;

// Footprint diamond from the anchor (bottom vertex): top = anchor - (32(f0-f1), 16(f0+f1)).
export function footprintVertices(m) {
  const [f0, f1] = m.footprintTiles;
  const [[ax, ay], [bx, by]] = m.axes;
  const [x, y] = m.anchorPx;
  const top = [x - (ax * f0 + bx * f1), y - (ay * f0 + by * f1)];
  return {
    top,
    right: [top[0] + ax * f0, top[1] + ay * f0],
    left: [top[0] + bx * f1, top[1] + by * f1],
    bottom: [x, y],
    center: [top[0] + (ax * f0 + bx * f1) / 2, top[1] + (ay * f0 + by * f1) / 2],
  };
}

function semantic(m, dir) {
  const out = [];
  const ok = (pass, msg) => out.push({ pass, msg });
  const [tw, th] = m.tilePx;
  ok(eq(m.axes, [[tw / 2, th / 2], [-tw / 2, th / 2]]), `axes ${JSON.stringify(m.axes)} = half tile ${tw}x${th}`);
  if (m.streetAxisPx) ok(eq(m.streetAxisPx, m.axes[0]), `streetAxisPx ${JSON.stringify(m.streetAxisPx)} = axes[0]`);
  if (m.frontageTiles !== undefined && m.frontageTiles !== null) ok(m.frontageTiles === m.footprintTiles[0], `frontageTiles ${m.frontageTiles} = footprintTiles[0] ${m.footprintTiles[0]}`);
  if (m.frontageTiles === null) ok(!['building', 'institution'].includes(m.kind), `frontageTiles null only for assets without a street frontage (kind ${m.kind ?? 'unset'})`);

  const v = footprintVertices(m);
  const corners = ['top', 'right', 'left', 'bottom'].map(k => `${k} ${v[k].join(',')}`).join('  ');
  ok(['top', 'right', 'left', 'bottom'].every(k => inCanvas(v[k], m.canvasPx)), `footprint inside canvas ${m.canvasPx.join('x')}: ${corners}`);
  if (m.pathPointPx) {
    const d = Math.hypot(m.pathPointPx[0] - v.center[0], m.pathPointPx[1] - v.center[1]);
    ok(d <= 1, `pathPointPx ${m.pathPointPx} is footprint center ${v.center.map(n => +n.toFixed(2))} (off ${d.toFixed(2)} px)`);
  }
  if (m.doorPx) {
    const h = m.doorPx.thresholdY - m.doorPx.topY;
    ok(h === m.doorHeightPx, `door thresholdY ${m.doorPx.thresholdY} - topY ${m.doorPx.topY} = ${h}, doorHeightPx ${m.doorHeightPx}`);
    // The door sits on the entrance face: lower-left face for front facing; for back facing it is hidden, so only the canvas is checked.
    if (m.facing === 'front') {
      const lo = Math.min(v.left[0], v.bottom[0]), hi = Math.max(v.left[0], v.bottom[0]);
      ok(m.doorPx.x > lo && m.doorPx.x < hi, `door column x ${m.doorPx.x} on the front face span ${lo}..${hi}`);
      // Threshold must sit on or behind the front edge line at that column (within the lot).
      const edgeY = v.left[1] + (m.doorPx.x - v.left[0]) * ((v.bottom[1] - v.left[1]) / (v.bottom[0] - v.left[0]));
      ok(m.doorPx.thresholdY <= edgeY, `door threshold y ${m.doorPx.thresholdY} at or behind front edge y ${edgeY.toFixed(1)} (setback ${(edgeY - m.doorPx.thresholdY).toFixed(1)} px)`);
    }
  }
  if (m.workerScaleCheck) ok(inCanvas(m.workerScaleCheck.footPx, m.canvasPx), `worker foot ${m.workerScaleCheck.footPx} inside canvas`);
  if (m.smokeEmitterPx) ok(inCanvas(m.smokeEmitterPx, m.canvasPx), `smoke emitter ${m.smokeEmitterPx} inside canvas`);
  if (m.movement?.couplersPx) for (const [k, p] of Object.entries(m.movement.couplersPx)) ok(inCanvas(p, m.canvasPx), `coupler ${k} ${p} inside canvas`);
  if (palette && m.paletteSize !== undefined) ok(m.paletteSize === palette.length, `paletteSize ${m.paletteSize} = palette.json ${palette.length} colors`);

  // States: the default state must match the top-level layers so a 0.x reader and a 1.x reader draw the same thing.
  if (m.states) {
    ok(m.state in m.states, `default state "${m.state}" listed in states (${Object.keys(m.states).join(', ')})`);
    if (m.states[m.state]) ok(eq(m.states[m.state].layers, m.layers), `states.${m.state}.layers = top-level layers`);
  }
  const overlayIds = new Set((m.overlays || []).map(o => o.id));
  const animIds = new Set((m.animations || []).map(a => a.id));
  for (const [name, s] of Object.entries(m.states || {})) {
    for (const o of s.overlays || []) ok(overlayIds.has(o), `state ${name} overlay "${o}" defined`);
    for (const a of s.animations || []) ok(animIds.has(a), `state ${name} animation "${a}" defined`);
  }
  for (const [dirName, d] of Object.entries(m.movement?.directions || {})) {
    ok(animIds.has(d.animation), `direction ${dirName} animation "${d.animation}" defined`);
    // Decided 2026-12-13 (S2): the engine never flips a sprite; a mirror is at most a draft that gets repainted.
    ok(d.mirror !== true, `direction ${dirName} is drawn art, not a runtime mirror`);
    if (d.source === 'mirror-draft') out.push({ pass: true, msg: `DRAFT direction ${dirName} is an unrepainted mirror: fine for review, not for batch approval` });
    if (d.shadowAnimation) ok(animIds.has(d.shadowAnimation), `direction ${dirName} shadow animation "${d.shadowAnimation}" defined`);
    const a = (m.animations || []).find(x => x.id === d.animation);
    if (a && m.movement.advancePerCycleTiles) {
      const cycleMs = a.frames.reduce((n, f) => n + f.ms, 0);
      const speed = m.movement.advancePerCycleTiles / (cycleMs / 1000);
      ok(Math.abs(speed - m.movement.tilesPerSecond) < 0.01, `direction ${dirName}: ${m.movement.advancePerCycleTiles} tiles per ${cycleMs} ms cycle = ${speed.toFixed(3)} tiles/s, tilesPerSecond ${m.movement.tilesPerSecond} (no foot slide)`);
    }
  }

  // Every file the manifest names, and where layer references point.
  const stateLayers = new Set([...m.layers, ...Object.values(m.states || {}).flatMap(s => s.layers)]);
  const named = new Set([...stateLayers, ...(m.workerScaleCheck?.optionalLayers || [])]);
  for (const o of m.overlays || []) {
    o.layers.forEach(f => named.add(f));
    if (o.insertAfter) ok(stateLayers.has(o.insertAfter), `overlay ${o.id} insertAfter "${o.insertAfter}" is a state layer`);
  }
  for (const a of m.animations || []) {
    if (a.replaces) ok(stateLayers.has(a.replaces), `animation ${a.id} replaces "${a.replaces}" is a state layer`);
    if (a.sheet) named.add(a.sheet.file);
    const usesSheet = a.frames.some(f => f.sheetIndex !== undefined);
    ok(!usesSheet || !!a.sheet, `animation ${a.id}: sheet frames have a sheet`);
    if (a.sheet) ok(a.frames.every(f => f.sheetIndex !== undefined), `animation ${a.id}: all frames use the sheet`);
    a.frames.forEach(f => f.file && named.add(f.file));
    const total = a.frames.reduce((n, f) => n + f.ms, 0);
    const events = a.frames.map((f, i) => f.event ? `${f.event}@${a.frames.slice(0, i).reduce((n, g) => n + g.ms, 0)}ms` : null).filter(Boolean);
    ok(true, `animation ${a.id}: ${a.frames.length} frames, ${total} ms, ${a.loop ? 'loop' : 'one-shot'}${events.length ? ', events ' + events.join(' ') : ''}`);
  }
  for (const f of Object.keys(m.layerRoles || {})) ok(named.has(f), `layerRoles "${f}" is a file the manifest uses`);

  // Files on disk: report, and check canvas size where they exist.
  const present = [...named].filter(f => existsSync(join(dir, f)));
  const missing = [...named].filter(f => !existsSync(join(dir, f)));
  for (const f of present) {
    const img = readPng(join(dir, f));
    const isSheet = (m.animations || []).some(a => a.sheet?.file === f);
    if (!isSheet) ok(img.width === m.canvasPx[0] && img.height === m.canvasPx[1], `${f} is ${img.width}x${img.height}, canvas ${m.canvasPx.join('x')}`);
  }
  out.push({ pass: true, msg: `files: ${present.length} present, ${missing.length} not drawn yet${missing.length ? ' (' + missing.length + ' listed in the manifest)' : ''}` });
  return out;
}

let failed = 0;
for (const f of files) {
  const m = JSON.parse(readFileSync(f, 'utf8'));
  const validate = validatorFor(m);
  if (!validate) { console.log(`\n${f}\n  schema ${m.schemaVersion}: UNKNOWN VERSION`); failed++; continue; }
  const okSchema = validate(m);
  console.log(`\n${f}\n  schema ${m.schemaVersion ? m.schemaVersion : '0.x (no schemaVersion: original sample format)'}: ${okSchema ? 'valid' : 'INVALID'}`);
  if (!okSchema) { failed++; for (const e of validate.errors) console.log(`    ${e.instancePath || '/'} ${e.message} ${JSON.stringify(e.params)}`); continue; }
  for (const r of semantic(m, dirname(f))) { console.log(`  ${r.pass ? 'ok  ' : 'FAIL'} ${r.msg}`); if (!r.pass) failed++; }
}
console.log(`\n${files.length} manifest(s), ${failed} failure(s)`);
process.exit(failed ? 1 : 0);
