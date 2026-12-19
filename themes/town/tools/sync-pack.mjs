#!/usr/bin/env node
// Sync the frontier sample's model package into a local cache that stays out of git (Joshua's f10).
//   1. Read the lock (themes/town/frontier-pack.lock.json): package version and the zip's full SHA-256.
//   2. Hash the zip. A different hash: stop, nothing changes.
//   3. Unpack into a staging folder. Check every manifest with the 2.0.0 validator, that every manifest's model
//      file exists, and that every GLB matches its SHA-256 in the package's asset-capabilities.json.
//   4. Only then move the staging folder to town/assets/packs/<version> and point active.json at it. The previous
//      verified version stays for offline use; older ones are removed.
// Where the zip comes from, in order: --from <zip>; the lock's `source` when that file exists; a cached copy of the locked
// version that verified before (offline); else the private Cloudflare R2 bucket `town-art` (below).
// Package version and manifest schema version are separate fields in the lock.
// Usage: node themes/town/tools/sync-pack.mjs [--from <zip>] [--r2] [--check] [--r2-check]
//   --check     verifies the active cache only
//   --r2        takes the zip from R2 even when the lock's source is on disk
//   --r2-check  downloads the zip from R2 into a temp folder, checks its SHA-256 against the lock, lists its contents and deletes it;
//               it never touches the cache
//
// Art from R2. The art zip lives in the private bucket `town-art` (object town-models-<version>.zip) in Joshua's personal Cloudflare
// account. On a machine without the Documents copy, this is the one line that fetches it (wrangler 4, already logged in; never run
// `wrangler login` from here; the bucket stays private and there is no public URL):
//   npx --yes wrangler r2 object get town-art/town-models-2.0.7.zip --file <zip> --remote
// The script runs that itself, hashes the file against the lock's SHA-256 and extracts nothing on a mismatch. All wrangler output
// is printed with any 32+ character token blanked. A fresh checkout also needs `npm ci` in themes/town/tools (the validator's ajv).
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const LOCK = resolve(here, '../frontier-pack.lock.json'), CACHE = resolve(here, '../../../town/assets/packs');
const lock = JSON.parse(readFileSync(LOCK, 'utf8'));
const args = process.argv.slice(2), opt = n => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const zip = opt('--from') || lock.source, R2_BUCKET = 'town-art', R2_OBJECT = `${lock.package}-${lock.version}.zip`;
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
const ACTIVE = join(CACHE, 'active.json'), dir = v => join(CACHE, v);

// wrangler's output, with anything token-shaped (32 or more letters, digits, - or _) blanked, so an account id or key never reaches a log
const redact = text => String(text || '').replace(/[A-Za-z0-9_-]{32,}/g, '<redacted>');
// Download the locked zip from the private bucket into `folder`; returns its path. Never logs in, never prints config or tokens.
function fetchFromR2(folder) {
  const file = join(folder, R2_OBJECT), key = `${R2_BUCKET}/${R2_OBJECT}`;
  console.log(`downloading ${key} from R2 (wrangler, already logged in)`);
  const r = spawnSync('npx', ['--yes', 'wrangler', 'r2', 'object', 'get', key, '--file', file, '--remote'], { encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
  const said = redact(`${r.stdout || ''}${r.stderr || ''}`).trim().split('\n').slice(-6).join('\n');
  if (r.status !== 0 || !existsSync(file)) throw Error(`could not download ${key} from R2${said ? `:\n${said}` : ''}\nWrangler must already be logged in to the account that owns the bucket; this script never logs in.`);
  return file;
}
const mismatch = (what, got) => Error(`${what} has SHA-256 ${got}; the lock expects ${lock.sha256}. Nothing was extracted and the cache is unchanged.`);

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
  if (check.status !== 0) throw Error(`validator ${lock.manifestSchema} failed: ${tail || (check.stderr || '').trim().split('\n')[0] || 'no output'}${/Cannot find package/.test(check.stderr || '') ? ' (run npm ci in themes/town/tools)' : ''}`);
  return { manifests: manifests.length, validator: tail };
}
const stamped = v => { try { return JSON.parse(readFileSync(join(dir(v), 'VERIFIED'), 'utf8')).sha256 === lock.sha256; } catch { return false; } };

let fromTmp = null;                                   // a temp folder holding a zip fetched from R2, removed at the end
try {
  mkdirSync(CACHE, { recursive: true });
  if (args.includes('--check')) { const a = JSON.parse(readFileSync(ACTIVE, 'utf8')); console.log(a.version, JSON.stringify(verify(dir(a.version)))); process.exit(0); }
  if (args.includes('--r2-check')) {
    const tmp = mkdtempSync(join(tmpdir(), 'town-r2-'));
    try {
      const file = fetchFromR2(tmp), bytes = statSync(file).size, got = sha(file);
      if (got !== lock.sha256) throw mismatch(`the downloaded ${R2_OBJECT} (${bytes} bytes)`, got);
      const listing = execFileSync('unzip', ['-l', file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim().split('\n');
      console.log(`R2 download ok: ${bytes} bytes, SHA-256 matches the lock (${got}); ${listing.at(-1).trim()}`);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
    process.exit(0);
  }
  let zipFile = zip;
  if (args.includes('--r2') || (!opt('--from') && !existsSync(zip) && !stamped(lock.version))) fromTmp = mkdtempSync(join(tmpdir(), 'town-r2-'));
  if (fromTmp) zipFile = fetchFromR2(fromTmp);
  if (!existsSync(zipFile)) {
    if (stamped(lock.version)) { verify(dir(lock.version)); const was = existsSync(ACTIVE) ? JSON.parse(readFileSync(ACTIVE, 'utf8')) : {}; writeFileSync(ACTIVE, JSON.stringify({ version: lock.version, sha256: lock.sha256, previous: was.version !== lock.version ? was.version ?? null : was.previous ?? null, offline: true }, null, 1) + '\n'); console.log(`no zip at ${zip}; using the verified cache of ${lock.version}`); process.exit(0); }
    throw Error(`no zip at ${zip} and no verified cache of ${lock.version}`);
  }
  const got = sha(zipFile);
  if (got !== lock.sha256) throw mismatch(basename(zipFile), got);
  if (stamped(lock.version)) { const r = verify(dir(lock.version)); console.log(`${lock.version} already cached and verified (${r.manifests} models)`); }
  else {
    const stage = join(CACHE, `.staging-${lock.version}`);
    rmSync(stage, { recursive: true, force: true }); mkdirSync(stage);
    try {
      execFileSync('unzip', ['-q', '-o', zipFile, '-d', stage]);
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
finally { if (fromTmp) rmSync(fromTmp, { recursive: true, force: true }); }
