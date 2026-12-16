// The boardwalk planner helper (planWalkRun, makeWalkFill) ships inside the model package as boardwalk.mjs. The frontier plan
// imports a committed copy, town/engine/frontier/boardwalk.js, so the engine runs in node and the browser without the cache.
// Usage: node boardwalk.mjs [--check]   (copies the active pack's file over the committed one; --check only compares, exit 1 if stale)
import fs from 'node:fs';
const root = new URL('../../../town/', import.meta.url), active = JSON.parse(fs.readFileSync(new URL('assets/packs/active.json', root), 'utf8'));
const src = fs.readFileSync(new URL(`assets/packs/${active.version}/boardwalk.mjs`, root)), out = new URL('engine/frontier/boardwalk.js', root);
if (process.argv.includes('--check')) {
  const old = fs.existsSync(out) ? fs.readFileSync(out) : null;
  if (!old || !old.equals(src)) { console.log(`engine/frontier/boardwalk.js differs from pack ${active.version}: run node themes/town/tools/boardwalk.mjs`); process.exit(1); }
  console.log(`engine/frontier/boardwalk.js matches pack ${active.version}`);
} else { fs.writeFileSync(out, src); console.log(`copied boardwalk.mjs from pack ${active.version}`); }
