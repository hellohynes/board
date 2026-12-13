// Foundry sizes: the sample's own measurements (measure.mjs: footprint, worker 23 px, door 27 px, palette),
// then where the engine puts it: the footprint drawn from the anchor must land on the foundry lot's diamond.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { toScreen } from '../engine/iso.js';
import { INSTITUTIONS } from '../engine/plat.js';
const dir = new URL('../assets/foundry/', import.meta.url).pathname;
let fails = 0; const report = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
try { process.stdout.write(execFileSync('node', [new URL('./measure.mjs', import.meta.url).pathname, '--palette', dir + 'palette.json', '--door', '68,80,107', dir + 'placement.json'], { encoding: 'utf8' })); }
catch (e) { process.stdout.write(e.stdout || ''); fails++; }
const m = JSON.parse(readFileSync(dir + 'placement.json', 'utf8'));
const lot = INSTITUTIONS.find(i => i.id === 'foundry');
const [fu, fv] = m.footprintTiles;
report(lot.u[1] - lot.u[0] === fu && lot.v[1] - lot.v[0] === fv, `lot ${lot.u[1] - lot.u[0]}x${lot.v[1] - lot.v[0]} tiles matches footprint ${fu}x${fv}`);
const B = toScreen(lot.u[1], lot.v[1]), origin = [B[0] - m.anchorPx[0], B[1] - m.anchorPx[1]];
const want = { top: toScreen(lot.u[0], lot.v[0]), left: toScreen(lot.u[0], lot.v[1]), right: toScreen(lot.u[1], lot.v[0]), bottom: B };
const fromArt = { top: [m.anchorPx[0] - 32 * (fu - fv), m.anchorPx[1] - 16 * (fu + fv)], left: [m.anchorPx[0] - 32 * fu, m.anchorPx[1] - 16 * fu], right: [m.anchorPx[0] + 32 * fv, m.anchorPx[1] - 16 * fv], bottom: m.anchorPx };
let worst = 0;
for (const k of Object.keys(want)) { const d = Math.hypot(origin[0] + fromArt[k][0] - want[k][0], origin[1] + fromArt[k][1] - want[k][1]); worst = Math.max(worst, d); console.log(`  ${k}: art ${fromArt[k]} -> world ${origin[0] + fromArt[k][0]},${origin[1] + fromArt[k][1]}; lot vertex ${want[k]}`); }
report(worst === 0, `footprint vertices on the lot diamond: worst offset ${worst} px`);
report(m.canvasPx[0] === 216 && m.canvasPx[1] === 168, `canvas ${m.canvasPx.join('x')} px`);
process.exit(fails ? 1 : 0);
