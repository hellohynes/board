#!/usr/bin/env node
// Sync the town's models from a named version of the asset agent's model pack, in place of copying by hand.
//   1. Unpack town-models-<version>.zip (from the asset agent's output folder, read only, or --from <zip>) to a temp folder.
//   2. Run the 2.0.0 validator (tools/validate-model.mjs) on every manifest the town uses. Any failure: nothing is copied.
//   3. Copy those manifests and their GLBs into town/assets/models and write town/assets/models/VERSION.
// The town uses the models already in town/assets/models; --add <name> brings in another from the pack.
// Prints the folder's size; past about 50 MB it prints the Git LFS proposal (it never moves anything to LFS).
// Usage: node tools/sync-models.mjs <version> [--from <zip>] [--add <name> ...] [--dry-run]
import { readFileSync, writeFileSync, readdirSync, copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DEST = resolve(here, '../../../town/assets/models');
const PACKS = '/Users/hynes/Documents/Codex/2026-12-12/figma-plugin-figma-openai-curated-remote/outputs/frontier-3d';
const LFS_MB = 50;

const args = process.argv.slice(2), opt = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const version = args[0];
if (!version || version.startsWith('--')) { console.error('usage: node tools/sync-models.mjs <version> [--from <zip>] [--add <name> ...] [--dry-run]'); process.exit(2); }
const zip = opt('--from') || join(PACKS, `town-models-${version}.zip`), dry = args.includes('--dry-run');
const adds = args.flatMap((a, i) => (a === '--add' ? [args[i + 1]] : []));
if (!existsSync(zip)) { console.error(`no pack at ${zip}`); process.exit(2); }

const used = [...new Set([...readdirSync(DEST).filter(f => f.endsWith('.model.json')).map(f => f.slice(0, -11)), ...adds])].sort();
const tmp = mkdtempSync(join(tmpdir(), 'town-models-'));
try {
  execFileSync('unzip', ['-q', '-o', zip, '-d', tmp]);
  const missing = used.filter(n => !existsSync(join(tmp, `${n}.model.json`)));
  if (missing.length) throw Error(`pack ${version} has no ${missing.join(', ')}`);
  // Each manifest names its GLB relative to itself.
  const files = used.flatMap(n => { const m = JSON.parse(readFileSync(join(tmp, `${n}.model.json`), 'utf8')); return [`${n}.model.json`, basename(typeof m.model === "string" ? m.model : `${n}.glb`)]; });
  const check = spawnSync(process.execPath, [join(here, 'validate-model.mjs'), ...used.map(n => join(tmp, `${n}.model.json`))], { encoding: 'utf8' });
  const tail = (check.stdout || '').trim().split('\n').pop();
  if (check.status !== 0) { console.error(check.stdout + check.stderr); throw Error(`validator 2.0.0 failed on pack ${version}: nothing copied`); }
  console.log(`validator 2.0.0: ${tail}`);
  const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
  const changed = files.filter(f => !existsSync(join(DEST, f)) || sha(join(DEST, f)) !== sha(join(tmp, f)));
  console.log(`${files.length} files from pack ${version}; ${changed.length} differ from the committed copies${changed.length ? ': ' + changed.join(', ') : ''}`);
  if (!dry) {
    for (const f of files) copyFileSync(join(tmp, f), join(DEST, f));
    writeFileSync(join(DEST, 'VERSION'), [
      `pack ${version}`,
      `source ${basename(zip)} sha256 ${sha(zip)}`,
      `validator 2.0.0 (themes/town/tools/validate-model.mjs): ${tail}`,
      `synced ${new Date().toISOString().slice(0, 10)} by themes/town/tools/sync-models.mjs`,
      ...files.map(f => `${f} ${sha(join(DEST, f)).slice(0, 16)}`),
    ].join('\n') + '\n');
  }
  const mb = readdirSync(DEST).reduce((s, f) => s + statSync(join(DEST, f)).size, 0) / 1048576;
  console.log(`town/assets/models: ${mb.toFixed(1)} MB${dry ? ' (dry run: nothing copied)' : ''}`);
  if (mb > LFS_MB) console.log(`Over ${LFS_MB} MB: propose moving town/assets/models/*.glb to Git LFS (a proposal only; this script does not move them).`);
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { rmSync(tmp, { recursive: true, force: true }); }
