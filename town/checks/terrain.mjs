// Terrain check: paints each town's shapes headless and counts pixels by ramp, off-palette pixels (must be 0),
// pixels that land on a lot, street or the track (must be 0), and the width of the outside shore band.
import { readFileSync } from 'node:fs';
import { townShapes, paintTerrain, makeSnapper, snapRamps, GRAY_RAMPS } from '../engine/terrain.js';
import { townLayout } from '../engine/sim.js';
import { toGround } from '../engine/iso.js';
const sample = JSON.parse(readFileSync(new URL('../data/sample.json', import.meta.url), 'utf8'));
const pal = JSON.parse(readFileSync(new URL('../assets/foundry/palette.json', import.meta.url), 'utf8'));
const colors = new Set((pal.colors || pal).map(c => c.toLowerCase()));
const file = JSON.parse(readFileSync(new URL('../assets/terrain/ramps.json', import.meta.url), 'utf8'));
const ramps = snapRamps(file.ramps, makeSnapper([...colors]));
let fails = 0; const report = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
report(JSON.stringify(file.ramps) === JSON.stringify(GRAY_RAMPS), 'assets/terrain/ramps.json matches the engine fallback ramps');
const hex = (d, i) => '#' + [d[i], d[i + 1], d[i + 2]].map(x => x.toString(16).padStart(2, '0')).join('');
for (const t of sample.towns) {
  const L = townLayout(sample, t.id);
  const x0 = 32 * (-6 - 31), x1 = 32 * (L.uEnd + 6 + 4), y0 = 16 * (-6 - 4), y1 = 16 * (L.uEnd + 6 + 31);
  const img = { width: x1 - x0, height: y1 - y0, data: new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4) };
  const t0 = performance.now();
  const st = paintTerrain(img, x0, y0, townShapes(L, t.id), ramps);
  const ms = performance.now() - t0;
  let off = 0, intrude = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const i = (y * img.width + x) * 4; if (!img.data[i + 3]) continue;
    if (!colors.has(hex(img.data, i))) off++;
    const [u, v] = toGround(x + x0 + 0.5, y + y0 + 0.5);
    if (u >= 8 && u < L.uEnd && v >= 2 && v < 24) intrude++; // lots, streets, platform and track of the plat
  }
  console.log(`${t.id}: painted ${st.painted} px in ${ms.toFixed(0)} ms; ${Object.entries(st.byRamp).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  report(off === 0, `${t.id}: off-palette terrain pixels ${off}`);
  report(intrude === 0, `${t.id}: terrain pixels on lots, streets or track ${intrude}`);
}
console.log('ramps after snapping: ' + Object.entries(ramps).map(([k, r]) => `${k}(${r.side}) ${r.stops.map(s => `${s.toPx}:${s.color}`).join(' ')}`).join('; '));
process.exit(fails ? 1 : 0);
