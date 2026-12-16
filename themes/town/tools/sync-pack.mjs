#!/usr/bin/env node
// Sync the frontier sample's model package into a local cache that stays out of git (Joshua's f10).
//   1. Read the lock (themes/town/frontier-pack.lock.json): package version and the zip's full SHA-256.
//   2. Hash the zip. A different hash: stop, nothing changes.
//   3. Unpack into a staging folder. Check every manifest with the 2.0.0 validator, that every manifest's model
//      file exists, and that every GLB matches its SHA-256 in the package's asset-capabilities.json.
//   4. Only then move the staging folder to town/assets/packs/<version> and point active.json at it. The previous
//      verified version stays for offline use; older ones are removed.
// Offline: with no zip at the source, a cached copy of the locked version that verified before stays active.
// Package version and manifest schema version are separate fields in the lock.
// Usage: node themes/town/tools/sync-pack.mjs [--from <zip>] [--check]   (--check verifies the active cache only)
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const LOCK = resolve(here, '../frontier-pack.lock.json'), CACHE = resolve(here, '../../../town/assets/packs');
const lock = JSON.parse(readFileSync(LOCK, 'utf8'));
const args = process.argv.slice(2), opt = n => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const zip = opt('--from') || lock.source;
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
const ACTIVE = join(CACHE, 'active.json'), dir = v => join(CACHE, v);

// A cached version is good when its VERIFIED stamp names the locked hash and every file still matches.
function verify(folder) {
  const caps = JSON.parse(readFileSync(join(folder, 'asset-capabilities.json'), 'utf8'));
  if (caps.release !== lock.version) throw Error(`capability file is release ${caps.release}, lock says ${lock.version}`);
  if (caps.manifestSchema !== lock.manifestSchema) throw Error(`capability file is schema ${caps.manifestSchema}, lock says ${lock.manifestSchema}`);
  const manifests = readdirSync(folder).filter(f => f.endsWith('.model.json'));
  if (manifests.length !== lock.models) throw Error(`${manifests.length} manifests, lock says ${lock.models}`);
  // Capability entries are keyed by asset id and name their manifest file (foundry.model.json is foundry-railroad-town).
  const byFile = new Map(Object.values(caps.assets).map(a => [a.manifest, a])), bad = [];
  for (const m of manifests) {
    const id = m.slice(0, -11), man = JSON.parse(readFileSync(join(folder, m), 'utf8')), glb = typeof man.model === 'string' ? man.model : `${id}.glb`;
    if (!existsSync(join(folder, glb))) { bad.push(`${id}: no ${glb}`); continue; }
    const want = byFile.get(m)?.sha256;
    if (!want) bad.push(`${id}: not in the capability file`); else if (sha(join(folder, glb)) !== want) bad.push(`${id}: ${glb} hash differs`);
  }
  if (bad.length) throw Error(`${bad.length} problems: ${bad.slice(0, 5).join('; ')}`);
  const check = spawnSync(process.execPath, [join(here, 'validate-model.mjs'), ...manifests.map(m => join(folder, m))], { encoding: 'utf8' });
  const tail = (check.stdout || '').trim().split('\n').pop();
  if (check.status !== 0) throw Error(`validator ${lock.manifestSchema} failed: ${tail}`);
  return { manifests: manifests.length, validator: tail };
}
const stamped = v => { try { return JSON.parse(readFileSync(join(dir(v), 'VERIFIED'), 'utf8')).sha256 === lock.sha256; } catch { return false; } };

try {
  mkdirSync(CACHE, { recursive: true });
  if (args.includes('--check')) { const a = JSON.parse(readFileSync(ACTIVE, 'utf8')); console.log(a.version, JSON.stringify(verify(dir(a.version)))); process.exit(0); }
  if (!existsSync(zip)) {
    if (stamped(lock.version)) { verify(dir(lock.version)); const was = existsSync(ACTIVE) ? JSON.parse(readFileSync(ACTIVE, 'utf8')) : {}; writeFileSync(ACTIVE, JSON.stringify({ version: lock.version, sha256: lock.sha256, previous: was.version !== lock.version ? was.version ?? null : was.previous ?? null, offline: true }, null, 1) + '\n'); console.log(`no zip at ${zip}; using the verified cache of ${lock.version}`); process.exit(0); }
    throw Error(`no zip at ${zip} and no verified cache of ${lock.version}`);
  }
  const got = sha(zip);
  if (got !== lock.sha256) throw Error(`${basename(zip)} SHA-256 ${got} does not match the lock (${lock.sha256}); nothing changed`);
  if (stamped(lock.version)) { const r = verify(dir(lock.version)); console.log(`${lock.version} already cached and verified (${r.manifests} models)`); }
  else {
    const stage = join(CACHE, `.staging-${lock.version}`);
    rmSync(stage, { recursive: true, force: true }); mkdirSync(stage);
    try {
      execFileSync('unzip', ['-q', '-o', zip, '-d', stage]);
      const r = verify(stage);
      writeFileSync(join(stage, 'VERIFIED'), JSON.stringify({ version: lock.version, sha256: lock.sha256, manifestSchema: lock.manifestSchema, ...r, at: new Date().toISOString() }, null, 1) + '\n');
      rmSync(dir(lock.version), { recursive: true, force: true }); renameSync(stage, dir(lock.version));
      console.log(`${lock.version}: ${r.manifests} models verified; validator: ${r.validator}`);
    } finally { rmSync(stage, { recursive: true, force: true }); }
  }
  // Switch, keep the previous verified version, drop the rest.
  const prev = existsSync(ACTIVE) ? JSON.parse(readFileSync(ACTIVE, 'utf8')).version : null;
  writeFileSync(ACTIVE, JSON.stringify({ version: lock.version, sha256: lock.sha256, previous: prev !== lock.version ? prev : null }, null, 1) + '\n');
  for (const v of readdirSync(CACHE)) if (statSync(dir(v)).isDirectory() && v !== lock.version && v !== prev) rmSync(dir(v), { recursive: true, force: true });
  const mb = readdirSync(dir(lock.version)).reduce((s, f) => s + statSync(join(dir(lock.version), f)).size, 0) / 1048576;
  console.log(`active ${lock.version} (${mb.toFixed(1)} MB, not in git)${prev && prev !== lock.version ? `; kept ${prev}` : ''}`);
} catch (e) { console.error(e.message); process.exitCode = 1; }
