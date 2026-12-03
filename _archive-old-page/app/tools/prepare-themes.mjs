// Vendors a pinned @dialpad/dialtone release into app/vendor and regenerates src/themes.json.
// Run: node app/tools/prepare-themes.mjs 10.15.0   (a version is required; Dialtone is a company package, so the 7-day release-age rule does not apply)
// Pulls the npm tarball into a temp folder, so no other checkout is needed for the CSS, tokens or fonts.
// Theme order and display names still come from Beacon's themeConfig.ts in ~/Projects/design (read-only).
// Writes: vendor/dialtone.min.css, vendor/fonts/*, vendor/tokens/** (core, base, dp, themes, material), vendor/VERSION, src/themes.json.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || '')) { console.error('usage: node app/tools/prepare-themes.mjs <dialtone version, e.g. 10.15.0>'); process.exit(1); }
const npm = (...a) => execFileSync('npm', a, { encoding: 'utf8', cwd: tmpdir() }).trim();
const published = JSON.parse(npm('view', `@dialpad/dialtone@${version}`, 'time', '--json'))[version] || JSON.parse(npm('view', '@dialpad/dialtone', 'time', '--json'))[version];

const here = new URL('..', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'board-dialtone-'));
try {
  const tgz = npm('pack', `@dialpad/dialtone@${version}`, '--pack-destination', tmp, '--silent').split('\n').pop();
  execFileSync('tar', ['xzf', join(tmp, tgz), '-C', tmp]);
  const dt = join(tmp, 'package/dist');
  const layered = join(dt, 'tokens/css/layered');

  const beacon = join(process.env.HOME, 'Projects/design/apps/beacon/src');
  const cfg = readFileSync(join(beacon, 'utils/themeConfig.ts'), 'utf8');
  const order = [...cfg.match(/THEME_DISPLAY_ORDER = \[([\s\S]*?)\] as const/)[1].matchAll(/'([\w-]+)'/g)].map(m => m[1]);
  const names = Object.fromEntries([...cfg.match(/THEME_DISPLAY_NAMES[^{]*\{([\s\S]*?)\n\};/)[1].matchAll(/'([\w-]+)':\s*'([^']+)'/g)].map(m => [m[1], m[2]]));

  const vendor = join(here, 'vendor');
  mkdirSync(join(vendor, 'tokens/themes'), { recursive: true }); mkdirSync(join(vendor, 'tokens/material'), { recursive: true }); mkdirSync(join(vendor, 'fonts'), { recursive: true });
  copyFileSync(join(dt, 'css/dialtone.min.css'), join(vendor, 'dialtone.min.css'));
  for (const f of readdirSync(join(dt, 'css/fonts'))) copyFileSync(join(dt, 'css/fonts', f), join(vendor, 'fonts', f));
  for (const f of ['tokens-core.css', 'tokens-base-colors.css', 'tokens-dp-colors.css']) copyFileSync(join(layered, f), join(vendor, 'tokens', f));
  for (const f of readdirSync(join(layered, 'material'))) copyFileSync(join(layered, 'material', f), join(vendor, 'tokens/material', f));

  const out = [];
  for (const name of order) {
    const t = { name, displayName: names[name] || name, material: 'sandstone' };
    for (const mode of ['light', 'dark']) {
      const j = JSON.parse(readFileSync(join(dt, 'tokens', `tokens-${name}-${mode}.json`), 'utf8'));
      const tok = j.dtShellBaseColorAccent ? j : (j.tokens || j);
      t[mode] = { surface: tok.dtShellBaseColorSurface, accent: tok.dtShellBaseColorAccent };
    }
    try { const js = readFileSync(join(dt, 'tokens/themes', name + '.js'), 'utf8'); const m = js.match(/material:\s*\{\s*name:\s*"([^"]+)"/); if (m) t.material = m[1]; } catch (e) { /* no module */ }
    if (name !== 'dp') copyFileSync(join(layered, 'themes', `tokens-${name}-colors.css`), join(vendor, 'tokens/themes', `tokens-${name}-colors.css`));
    out.push(t);
  }
  writeFileSync(join(here, 'src/themes.json'), JSON.stringify(out));
  writeFileSync(join(vendor, 'VERSION'), `@dialpad/dialtone ${version}\npublished ${published}\nvendored ${new Date().toISOString().slice(0, 10)} by app/tools/prepare-themes.mjs\n`);
  console.log(`dialtone ${version} (published ${published}); ${out.length} themes;`, out.filter(t => !t.light.surface || !t.dark.accent).map(t => t.name + ' (no swatch)').join(', '));
} finally { rmSync(tmp, { recursive: true, force: true }); }
