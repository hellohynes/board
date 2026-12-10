#!/usr/bin/env node
// node bin/briefing-fetch.mjs --out <dir> [--only github,linear,jira]
// Read-only fetch of the developer-system inputs for the briefing. Exits 0 even when a source fails:
// the status and errors are inside each written file, and the summary on stdout carries no credentials.
import { runAll, SOURCES } from '../lib/briefing/fetch/index.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const out = opt('--out'), only = opt('--only');
if (!out) { console.error('usage: node bin/briefing-fetch.mjs --out <dir> [--only ' + SOURCES.join(',') + ']'); process.exit(2); }

const results = await runAll({ out, only: only || undefined });
for (const [source, r] of Object.entries(results)) {
  console.log(`${source}: ${r.status}${r.summary ? ' - ' + r.summary : ''}`);
  for (const e of r.errors || []) console.log(`  error: ${e}`);
}
process.exit(0);
