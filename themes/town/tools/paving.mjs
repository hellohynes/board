// The pack's brick paving helper (brickFrontage, brickEnd, brickGap, roadMaps, streetUV, street wear) ships inside the model package as paving.mjs. The frontier
// plan and ground import a committed copy, town/engine/frontier/paving.js, so the engine runs in node and the browser without the cache.
// The committed boardwalk copy is boardwalk.js, so the one import of the pack's boardwalk.mjs (the makeBrickFill re-export) is rewritten
// to ./boardwalk.js; --check compares against that rewritten text. Use the two helpers together (PAVING.md).
// Usage: node paving.mjs [--check]   (copies the active pack's file over the committed one; --check only compares, exit 1 if stale)
import fs from 'node:fs';
const root = new URL('../../../town/', import.meta.url), active = JSON.parse(fs.readFileSync(new URL('assets/packs/active.json', root), 'utf8'));
const src = Buffer.from(fs.readFileSync(new URL(`assets/packs/${active.version}/paving.mjs`, root), 'utf8').replace("from './boardwalk.mjs'", "from './boardwalk.js'")), out = new URL('engine/frontier/paving.js', root);
if (process.argv.includes('--check')) {
  const old = fs.existsSync(out) ? fs.readFileSync(out) : null;
  if (!old || !old.equals(src)) { console.log(`engine/frontier/paving.js differs from pack ${active.version}: run node themes/town/tools/paving.mjs`); process.exit(1); }
  console.log(`engine/frontier/paving.js matches pack ${active.version}`);
} else { fs.writeFileSync(out, src); console.log(`copied paving.mjs from pack ${active.version}`); }
