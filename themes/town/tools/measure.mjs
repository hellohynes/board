#!/usr/bin/env node
// Measure a manifest's registered PNGs and print the numbers: ground layer against the
// footprint computed from anchorPx, worker height and foot, door run, smoke emitter, palette use.
// Usage: node tools/measure.mjs [--palette palette.json] [--door x,topY,thresholdY] manifest.json
// --door is for manifests without doorPx (the original sample). Exit 1 on any failed check.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readPng, opaqueBounds, alphaAt, hexAt } from './png.mjs';

const args = process.argv.slice(2);
let palette = null, roles = null, doorArg = null, file = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--palette') { const p = JSON.parse(readFileSync(args[++i], 'utf8')); palette = Array.isArray(p) ? p : p.colors; roles = p.roles || null; }
  else if (args[i] === '--door') { const [x, topY, thresholdY] = args[++i].split(',').map(Number); doorArg = { x, topY, thresholdY }; }
  else file = args[i];
}
const m = JSON.parse(readFileSync(file, 'utf8'));
const dir = dirname(file);
let fails = 0;
const report = (pass, msg) => { console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${msg}`); if (!pass) fails++; };
const load = f => existsSync(join(dir, f)) ? readPng(join(dir, f)) : null;
console.log(file);

// Footprint from the anchor (bottom vertex).
const [f0, f1] = m.footprintTiles;
const [ax, ay] = m.anchorPx;
const O = [ax - 32 * (f0 - f1), ay - 16 * (f0 + f1)];
const V = { top: O, right: [O[0] + 32 * f0, O[1] + 16 * f0], left: [O[0] - 32 * f1, O[1] + 16 * f1], bottom: [ax, ay] };
const toTile = (x, y) => { const a = (x - O[0]) / 32, b = (y - O[1]) / 16; return [(a + b) / 2, (b - a) / 2]; };

// 1. Ground layer against the footprint.
const roleOf = f => m.layerRoles?.[f];
const groundFile = m.layers.find(f => roleOf(f) === 'ground') || m.layers[0];
const ground = load(groundFile);
if (ground) {
  const b = opaqueBounds(ground, 128);
  const gaps = { top: b.y0 - V.top[1], left: b.x0 - V.left[0], right: V.right[0] - b.x1, bottom: V.bottom[1] - (b.y1 + 1) };
  console.log(`  ground layer ${groundFile}: opaque (alpha>=128) x ${b.x0}..${b.x1}, y ${b.y0}..${b.y1}`);
  console.log(`  footprint ${f0}x${f1} from anchor ${ax},${ay}: top ${V.top}  left ${V.left}  right ${V.right}  bottom ${V.bottom}`);
  console.log(`  inset of ground edge from each footprint vertex (px): top ${gaps.top}, left ${gaps.left}, right ${gaps.right}, bottom ${gaps.bottom}`);
  report(Object.values(gaps).every(g => g >= -1 && g <= 6), 'ground reaches every footprint vertex within 6 px and never spills more than 1 px');
  let outside = 0, worst = 0;
  for (let y = 0; y < ground.height; y++) for (let x = 0; x < ground.width; x++) {
    if (alphaAt(ground, x, y) < 128) continue;
    const [u, v] = toTile(x + 0.5, y + 0.5);
    const over = Math.max(-u, u - f0, -v, v - f1, 0) * 35.78; // tile units to px along an axis edge
    if (over > 0) { outside++; worst = Math.max(worst, over); }
  }
  report(worst <= 1.5, `ground pixels outside the footprint: ${outside}, worst ${worst.toFixed(2)} px`);
}

// 2. Worker scale figure.
const w = m.workerScaleCheck;
if (w) {
  const figFile = (w.optionalLayers || []).find(f => !/shadow/.test(f)) || m.layers.find(f => roleOf(f) === 'figure');
  const fig = figFile && load(figFile);
  if (fig) {
    const b = opaqueBounds(fig, 128);
    const height = w.footPx[1] - b.y0;
    const cx = (b.x0 + b.x1 + 1) / 2;
    console.log(`  worker ${figFile}: opaque x ${b.x0}..${b.x1}, y ${b.y0}..${b.y1}; foot row ${b.y1 + 1}, center x ${cx}`);
    report(b.y1 + 1 === w.footPx[1], `feet rest on footPx.y ${w.footPx[1]} (lowest opaque row ${b.y1})`);
    report(Math.abs(cx - w.footPx[0]) <= 1, `foot x ${w.footPx[0]} within 1 px of figure center ${cx}`);
    report(height === w.heightPx && height >= 22 && height <= 24, `worker height ${height} px (manifest ${w.heightPx}, ruler 22-24, reference 23)`);
    const [u, v] = toTile(w.footPx[0], w.footPx[1]);
    console.log(`  worker foot in lot tiles: u ${u.toFixed(2)} of ${f0}, v ${v.toFixed(2)} of ${f1} (${(f1 - v).toFixed(2)} tiles behind the front edge)`);
  }
}

// 3. Door run on one column. Door family = pixels with the same channel order (max and min channel) as the run's commonest color.
const door = m.doorPx || doorArg;
const body = load(m.layers.find(f => roleOf(f) === 'body') || m.layers.find(f => !/earth|ground|shadow|worker/.test(f)) || m.layers[0]);
if (door && body && m.doorHeightPx) {
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const order = h => { const c = rgb(h); return `${c.indexOf(Math.max(...c))}${c.indexOf(Math.min(...c))}`; };
  const run = [];
  for (let y = door.topY; y < door.thresholdY; y++) run.push(hexAt(body, door.x, y));
  const counts = run.reduce((m2, h) => m2.set(h, (m2.get(h) || 0) + 1), new Map());
  const mode = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const fam = h => order(h) === order(mode);
  const share = run.filter(fam).length / run.length;
  const above = hexAt(body, door.x, door.topY - 1), below = hexAt(body, door.x, door.thresholdY);
  console.log(`  door column x ${door.x}${m.doorPx ? '' : ' (from --door, the manifest has no doorPx)'}: leaf color ${mode}; row ${door.topY - 1} ${above}, rows ${door.topY}..${door.thresholdY - 1} door, row ${door.thresholdY} ${below}`);
  report(share >= 0.8, `door rows in the leaf color family: ${(share * 100).toFixed(0)}%`);
  report(!fam(above) && !fam(below), 'the rows just above the soffit and at the threshold are not door paint');
  report(door.thresholdY - door.topY === m.doorHeightPx, `door opening ${door.thresholdY - door.topY} px, doorHeightPx ${m.doorHeightPx}, ruler 27`);
}

// 4. Smoke emitter sits on the chimney mouth.
if (m.smokeEmitterPx && body) {
  const [sx, sy] = m.smokeEmitterPx;
  let best = Infinity;
  for (let y = 0; y < body.height; y++) for (let x = 0; x < body.width; x++) if (alphaAt(body, x, y) >= 128) best = Math.min(best, Math.hypot(x - sx, y - sy));
  let topInColumn = -1;
  for (let y = 0; y < body.height; y++) if (alphaAt(body, sx, y) >= 128) { topInColumn = y; break; }
  report(best <= 3, `smoke emitter ${sx},${sy}: nearest opaque body pixel ${best.toFixed(1)} px; top of body in that column y ${topInColumn}`);
}

// 5. Palette use per layer, and where the exclusive state-cue swatches appear.
if (palette) {
  const set = new Set(palette.map(c => c.toLowerCase()));
  const cue = new Set((roles?.['state cue'] || []).map(c => c.toLowerCase()));
  for (const f of m.layers) {
    const img = load(f); if (!img) continue;
    let opaque = 0, off = 0, cues = 0; const offColors = new Map();
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      if (alphaAt(img, x, y) === 0) continue; opaque++;
      const h = hexAt(img, x, y);
      if (!set.has(h)) { off++; offColors.set(h, (offColors.get(h) || 0) + 1); }
      if (cue.has(h)) cues++;
    }
    const top = [...offColors].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([h, n]) => `${h}x${n}`).join(' ');
    console.log(`  palette ${f}: ${opaque} visible px, ${off} off-palette${top ? ' (' + top + ')' : ''}, ${cues} state-cue px`);
    if (!/shadow/.test(f)) report(off === 0, `${f} uses only master palette colors`);
  }
}
console.log(`  ${fails} failure(s)`);
process.exit(fails ? 1 : 0);
