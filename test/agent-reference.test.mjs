import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildReferencePage } from '../bin/agent-reference.mjs';
import { TOOLS } from '../lib/mcp.mjs';

const root = new URL('..', import.meta.url);
const html = buildReferencePage();

// The check that stops the page drifting: it lists every spec route, every MCP tool and every file in bin/.
test('the agent reference page lists every openapi route, MCP tool and bin script', () => {
  const specPaths = readFileSync(new URL('openapi.yaml', root), 'utf8').split('\n').map(l => /^ {2}(\/\S*):\s*$/.exec(l)).filter(Boolean).map(m => m[1]);
  assert.ok(specPaths.length > 0);
  for (const p of specPaths) assert.ok(html.includes(`<code>${p}</code>`), `route ${p} missing`);
  for (const t of TOOLS) assert.ok(html.includes(`<code>${t.name}</code>`), `tool ${t.name} missing`);
  const files = (dir, base = '') => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(new URL(e.name + '/', dir), base + e.name + '/') : [base + e.name]));
  for (const f of files(new URL('bin/', root))) assert.ok(html.includes(`<code>bin/${f}</code>`), `script ${f} missing`);
});
