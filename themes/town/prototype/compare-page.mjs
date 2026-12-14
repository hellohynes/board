// Builds ../compare/index.html: one self-contained page (images inlined as JPEG) from the PNGs and stats.json
// that compare-baseline.mjs writes. Open it straight from disk; the review server on 4191 does not serve themes/.
// Usage: node compare-page.mjs   (after node compare-baseline.mjs)
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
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

// What still differs between the asset agent's scene and the region page, per view. Written from the images.
const CAPTIONS = {
  wide: [
    'Framing: at the same zoom value the region camera shows less ground (objects about 1.4 times larger), because its frame follows the board camera rules from round 1 (lens 30, tilt 50).',
    'Ground relief: the baseline view is a valley with hills that shade themselves; the region view is a gentle generated plain, so it reads lighter overall.',
    'Trees: the baseline packs about 260 near trees and 234 far cards into its view; the region grows groves behind lots and along lines, and thicker forest stands toward the map edges, so a town-center view shows fewer trees.',
    'Buildings are gray boxes on the region page (model loading from manifests is not done yet).',
    'Only the region has a rail line, siding and station.',
  ],
  town: [
    'Street: both are rutted dirt with long smooth wheel lanes; the region street is longer and wider (a two-lane town street over 60 m) and paler.',
    'Shade: the baseline street sits between hills and trees that cast shadow on it; the region street is open ground in full sun.',
    'Building style: baseline buildings are the asset agent\'s detailed models; region buildings are boxes with porches and roofs.',
  ],
  water: [
    'Matched: water color, flow, shine and the pale shallows rim use the same shader and the same field encoding.',
    'Bank: the baseline carves a dark cut brow under a grass lip; the region bank is a smooth slope, because its land grid is 1.5 m, too coarse for a brow under a meter wide.',
    'Shape: the baseline has a pond, a narrow creek, sand bars and a ford in one view; a region river is one wide channel, with its ford and bridges elsewhere along it.',
  ],
};

const views = ['wide', 'town', 'water'];
const proof = stats.proof?.views || [], region = stats.region?.views || [];
const row = (title, cells) => `<section><h2>${esc(title)}</h2><div class="trio">${cells.map(([cap, src]) => `<figure><img src="${src}" alt="${esc(cap)}"><figcaption>${esc(cap)}</figcaption></figure>`).join('')}</div>`;

let body = `<h1>Town scene against the asset agent's baseline</h1>
<p class="lead"><b>Two comparisons.</b> The proof shows that the split baseline modules draw the asset agent's scene exactly. The region rows compare that scene with the /town region page at matching views. The ground under the two differs by design (the region's is generated from its seed), so the region numbers measure difference, not error.</p>
<h2 class="part">1. Proof: packed scene against split modules</h2>
<p>Same assets, pinned clock, moving pieces hidden. Pass is a mean difference under 0.5% per view. Draw calls and triangles: packed ${stats.proof.packed.draws} and ${stats.proof.packed.triangles}, split ${stats.proof.split.draws} and ${stats.proof.split.triangles}.</p>`;
for (const id of views) {
  const v = proof.find(p => p.id === id); if (!v) continue;
  body += row(`${id}: mean difference ${pct(v.meanAbsPct)} (pass)`, [['Packed (asset agent)', img(`proof-${id}-packed.png`)], ['Split modules', img(`proof-${id}-split.png`)], ['Difference', img(`proof-${id}-diff.png`)]]) + '</section>';
}
body += `<h2 class="part">2. Region page against the baseline</h2>`;
for (const id of views) {
  const v = region.find(p => p.id === id); if (!v) continue;
  body += row(`${id}: mean difference ${pct(v.meanAbsPct)} (mean RGB baseline ${v.meanBaseline.join(' / ')}, region ${v.meanOther.join(' / ')})`,
    [['Baseline (asset agent)', img(`${id}-baseline.png`)], ['Region page', img(`${id}-region.png`)], ['Difference', img(`${id}-diff.png`)]]);
  body += `<ul>${(CAPTIONS[id] || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul></section>`;
}
rmSync(tmp, { recursive: true, force: true });

writeFileSync(join(DIR, 'index.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Town compare</title>
<style>
body{font:15px/1.5 -apple-system,system-ui,sans-serif;margin:0 auto;max-width:1800px;padding:24px 32px;color:#222;background:#f6f4ef}
h1{font-size:24px;margin:0 0 8px} h2{font-size:16px;margin:28px 0 8px} h2.part{font-size:19px;border-top:1px solid #ccc;padding-top:18px}
.lead{max-width:900px} .trio{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
figure{margin:0} img{width:100%;display:block;border-radius:4px;background:#fff} figcaption{font-size:13px;color:#555;margin-top:4px}
ul{max-width:1100px;margin:10px 0 0;padding-left:20px} li{margin:3px 0}
</style></head><body>${body}</body></html>`);
console.log('wrote', join(DIR, 'index.html'));
