// Prints a SHA-256 of the generated terrain for each /town sample region and for the frontier layout.
// It is the proof that a generator change leaves today's layouts byte for byte the same: run
// it before and after, and compare the hashes (the version string is printed apart, since it is meant to differ).
// The buffer list is the one check-frontier.mjs hashes (hashT).
// Usage: node terrain-hash.mjs [--json]
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const W = new URL('../../../town/', import.meta.url);
const TG = await import(new URL('engine/terrain-gen.js', W));
const { layoutBoard } = await import(new URL('engine/region.js', W));
const { planFrontier, frontierLayout } = await import(new URL('engine/frontier/plan.js', W));
const snap = JSON.parse(readFileSync(new URL('data/sample.json', W), 'utf8'));
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', W), 'utf8'));
const caps = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, W), 'utf8')).assets;
export const hashT = t => { const h = createHash('sha256'); for (const k of ['data', 'fields', 'flow', 'landA', 'landB', 'landC']) h.update(Buffer.from(t[k].buffer, t[k].byteOffset, t[k].byteLength)); h.update(JSON.stringify([t.routes, t.levels])); return h.digest('hex'); };
const hashes = {};
for (const L of layoutBoard(snap).regions) hashes[`town:${L.region}`] = hashT(TG.generateTerrain(L));
hashes.frontier = hashT(TG.generateTerrain(frontierLayout(planFrontier({ snap, caps }))));
if (process.argv.includes('--json')) console.log(JSON.stringify({ genVersion: TG.GEN_VERSION, hashes }, null, 1));
else { console.log(`GEN_VERSION ${TG.GEN_VERSION}`); for (const [k, v] of Object.entries(hashes)) console.log(`${k.padEnd(16)} ${v}`); }
