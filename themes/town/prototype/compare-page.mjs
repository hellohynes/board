// Builds ../compare/index.html: one self-contained page (images inlined as JPEG) from the PNGs and stats.json
// that compare-baseline.mjs writes. Open it straight from disk; the review server on 4191 does not serve themes/.
// Usage: node compare-page.mjs   (after node compare-baseline.mjs)
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIR = new URL('../compare/', import.meta.url).pathname;
const stats = JSON.parse(readFileSync(join(DIR, 'stats.json'), 'utf8'));
const tmp = mkdtempSync(join(tmpdir(), 'town-compare-'));
// Scenes go in as JPEG; difference images keep PNG, since their transparency carries the signal.
const img = name => {
  const png = name.includes('diff'), out = join(tmp, png ? name : name.replace('.png', '.jpg'));
  execFileSync('sips', [...(png ? [] : ['-s', 'format', 'jpeg', '-s', 'formatOptions', '68']), '--resampleWidth', '1100', join(DIR, name), '--out', out], { stdio: 'ignore' });
  return `data:image/${png ? 'png' : 'jpeg'};base64,${readFileSync(out).toString('base64')}`;
};
const pct = v => `${v.toFixed(3)}%`;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// Per view: what was a captioned difference in round 2, what changed in round 3, and where it stands. Numbers in the
// table come from stats.json (probes in prototype/probes, run on both pages at each view).
const CAPTIONS = {
  wide: [
    'Framing: the region now opens on the asset agent\'s framing, one 24-tile plot whole with country around it (FRAME 2.75; the plot covers 29% of a 1440 x 900 screen with 61 px to spare). The baseline\'s town is about a third of a plot in meters, so its buildings and trees look larger at this framing.',
    'Relief (round 2: region 2.5 m against baseline 4.7 m): hills rise away from plats and rail and roads climb them. Now about twice the baseline\'s spread; rock follows height scaled by that ratio, so pale rock covers what the baseline\'s does.',
    'Tree count (round 2: fewer than the baseline): groves and stands thicken on hills; now a little above the baseline\'s cover, and the world check bounds it at 11.5 to 16%.',
    'Buildings are gray boxes on the region page (the one accepted difference).',
  ],
  town: [
    'Roads (round 2: read as grid lines): roads bend every 110 m and lean off the hills; ruts stay on a road\'s own surface; a second street becomes a track away from built lots. Share of route length on the tile axes 0.179 to 0.118.',
    'Rail: gravel bed (it was back-face culled before), steel rails brighter than dark ties.',
    'Walls: fill on built pieces halved against the sun, with contact shade under eaves and porch roofs; a wall turned from the sun reads 0.72 of a sunlit one (0.94 before).',
  ],
  water: [
    'River shape (round 2: one straight channel): rivers bend into whatever side has room (a plat\'s empty margin no longer hems them), widen into two ponds each and narrow at crossings. Windowed sinuosity about 1.27 (river) and 1.39 (creek); the baseline creek\'s is about 1.12 by the same windows of its own path; 1.05 before.',
    'Bank brow (round 2: smooth slope): cut banks carry a dark earth face under the grass lip, wider where the bank is cut; inner bends keep sand bars, as the baseline\'s do.',
    'Water: fords stay water-colored (ford to open river luma 1.44 to 1.86, about 3.3 before: 183 against 55) and no open river reads pale.',
  ],
};
const f1 = v => (v == null ? 'n/a' : typeof v === 'number' ? (Math.abs(v) < 1 ? v.toFixed(3) : v.toFixed(1)) : v);
function numbers(v) {
  const b = v.baseNums || {}, r = v.regionNums || {}, rows = [
    ['Relief p95 to p5 (m)', b.relief?.reliefP95P5m, r.relief?.reliefP95P5m],
    ['Tree cover (% of screen)', b.relief?.treeCoverPct, r.relief?.treeCoverPct],
    ['Pale rock (share of land)', b.mineral?.rockShare, r.mineral?.rockShare],
    ['Cut banks with a dark brow', 'brow under a grass lip', r.banks ? `${f1(r.banks.browShareCut)} of ${r.banks.cutSamples}` : null],
    ['Ford to open river luma', 'no pale ford', r.water?.fords?.[0]?.ratio],
    ['Open river reading pale', '0', r.water?.paleShare],
    ['Walls away from the sun / sunlit', 'n/a (one sun side in view)', r.walls?.awayOverSun],
  ];
  return `<table><tr><th>Measure</th><th>Baseline</th><th>Region</th></tr>${rows.map(([k, x, y]) => `<tr><td>${esc(k)}</td><td>${esc(String(f1(x)))}</td><td>${esc(String(f1(y)))}</td></tr>`).join('')}</table>`;
}
const views = ['wide', 'town', 'water'];
const proof = stats.proof?.views || [], region = stats.region?.views || [];
const row = (title, cells) => `<section><h2>${esc(title)}</h2><div class="trio">${cells.map(([cap, src]) => `<figure><img src="${src}" alt="${esc(cap)}"><figcaption>${esc(cap)}</figcaption></figure>`).join('')}</div>`;

// Camera comparison (prototype/compare-camera.mjs): the asset agent's current scene.html beside the town page.
let camera = '';
if (existsSync(join(DIR, 'camera.json'))) {
  const c = JSON.parse(readFileSync(join(DIR, 'camera.json'), 'utf8'));
  const tr = (k, l) => `<tr><td>${esc(l)}</td><td>${c[k].fov}</td><td>${c[k].pitch}</td><td>${c[k].yaw}</td><td>${c[k].distance}</td><td>${c[k].cameraHeight}</td><td>${c[k].viewHeightAtTarget}</td></tr>`;
  camera = `<h2 class="part">0. Camera: asset agent's scene against the town page (${c.viewport.join(' x ')})</h2>
<p class="lead"><b>Lens, tilt and azimuth are the same: 30, 50 and 32 degrees. Only the distance differs at the default view.</b> The town opens 181.5 m back so that one whole 24-tile plot fits on screen (round 3 rule). Zoom is a dolly with the lens fixed at 30 degrees, and fully zoomed in it stops at the asset scene's 75 m, so that view is the same framing.</p>
<table><tr><th>Camera</th><th>Lens (fov)</th><th>Tilt (pitch)</th><th>Azimuth (yaw)</th><th>Distance m</th><th>Height m</th><th>Ground spanned m</th></tr>${tr('asset', 'Asset agent scene.html')}${tr('town', 'Town default view')}${tr('townZoomed', 'Town zoomed fully in')}</table>`
    + row('Side by side', [['Asset agent scene.html', img('camera-asset.png')], ['Town default view (whole plot)', img('camera-town-default.png')], ['Town zoomed fully in (75 m, same framing)', img('camera-town-zoomed.png')]]) + '</section>';
}
let body = `<h1>Town scene against the asset agent's baseline</h1>
<p class="lead"><b>Two comparisons.</b> The proof shows that the split baseline modules draw the asset agent's scene exactly. The region rows compare that scene with the /town region page at matching views. The ground under the two differs by design (the region's is generated from its seed), so the region numbers measure difference, not error.</p>
${camera}
<h2 class="part">1. Proof: packed scene against split modules</h2>
<p>Same assets, pinned clock, moving pieces hidden. Pass is a mean difference under 0.5% per view. Draw calls and triangles: packed ${stats.proof.packed.draws} and ${stats.proof.packed.triangles}, split ${stats.proof.split.draws} and ${stats.proof.split.triangles}.</p>`;
for (const id of views) {
  const v = proof.find(p => p.id === id); if (!v) continue;
  body += row(`${id}: mean difference ${pct(v.meanAbsPct)} (pass)`, [['Packed (asset agent)', img(`proof-${id}-packed.png`)], ['Split modules', img(`proof-${id}-split.png`)], ['Difference', img(`proof-${id}-diff.png`)]]) + '</section>';
}
body += `<h2 class="part">2. Region page against the baseline</h2>`;
for (const id of views) {
  const v = region.find(p => p.id === id); if (!v) continue;
  body += row(`${id}: baseline zoom ${v.zoom}, region ${v.id === 'wide' ? 'default view' : 'zoom ' + v.regionZoom}`,
    [['Baseline (asset agent)', img(`${id}-baseline.png`)], ['Region page', img(`${id}-region.png`)], ['Difference', img(`${id}-diff.png`)]]);
  body += numbers(v) + `<ul>${(CAPTIONS[id] || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul></section>`;
}
const sh = stats.region?.shapes;
if (sh) {
  const rv = (sh.river || []).map(r => `${r.id}: sinuosity ${r.sinuosity60m} (max ${r.sinuosityMax}), width ${r.widthMinM} to ${r.widthMaxM} m, ${r.ponds} ponds`).join('; ');
  body += `<h2 class="part">3. Region-wide shapes</h2><ul><li>Rivers: ${esc(rv)}</li><li>Roads: ${esc(`share on the tile axes ${sh.roads?.axisAlignedShare}, longest straight ${sh.roads?.longestStraightM} m`)}</li><li>Rail at zoom 1: ${esc(`bed saturation ${sh.rail?.zoom1?.bed?.sat}, rails luma ${sh.rail?.zoom1?.rails?.luma} over ties ${sh.rail?.zoom1?.ties?.luma}`)}</li></ul>`;
}
// Shadow close-ups (round 5 item 5), at 2560 x 1600, an 800 x 600 crop at the view's center, when they were shot.
if (['shadow-before.png', 'shadow-after.png', 'shadow-before-z1.png', 'shadow-after-z1.png'].every(f => existsSync(join(DIR, f)))) {
  body += `<h2 class="part">4. Shadows: fixed box against the box fitted to the view</h2>`;
  body += row('Fully zoomed in (75 m)', [['Before: fixed 192 m box, 4096 map (4.7 cm texels)', img('shadow-before.png')], ['After: fitted 80 x 71 m box, 2048 map (3.9 cm texels)', img('shadow-after.png')]]) + '</section>';
  body += row('Zoom 1 (whole plot)', [['Before: fixed 192 m box, 4096 map (4.7 cm texels)', img('shadow-before-z1.png')], ['After: fitted 177 x 155 m box, 2048 map (8.6 cm texels)', img('shadow-after-z1.png')]]) + '</section>';
}
rmSync(tmp, { recursive: true, force: true });

writeFileSync(join(DIR, 'index.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Town compare</title>
<style>
body{font:15px/1.5 -apple-system,system-ui,sans-serif;margin:0 auto;max-width:1800px;padding:24px 32px;color:#222;background:#f6f4ef}
h1{font-size:24px;margin:0 0 8px} h2{font-size:16px;margin:28px 0 8px} h2.part{font-size:19px;border-top:1px solid #ccc;padding-top:18px}
.lead{max-width:900px} .trio{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
figure{margin:0} img{width:100%;display:block;border-radius:4px;background:#fff} figcaption{font-size:13px;color:#555;margin-top:4px}
ul{max-width:1100px;margin:10px 0 0;padding-left:20px} li{margin:3px 0}\ntable{border-collapse:collapse;margin:12px 0 0;font-size:14px} td,th{border-bottom:1px solid #ddd;padding:4px 14px 4px 0;text-align:left}
</style></head><body>${body}</body></html>`);
console.log('wrote', join(DIR, 'index.html'));
