#!/usr/bin/env node
// The agent reference page: every HTTP route, MCP tool and bin script the board offers agents, built from the sources so it cannot go stale.
//   node bin/agent-reference.mjs            prints the page as HTML (the server serves the same page at GET /agents)
// Sources: openapi.yaml, the route checks in server.mjs and lib/agentroutes.mjs, TOOLS in lib/mcp.mjs, the header comment of each file in bin/,
// and the contract and rules text in SPEC.md and AGENTS.md. Nothing is written and no script is run.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS } from '../lib/mcp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (root, rel) => readFileSync(join(root, rel), 'utf8');

// ---- HTTP routes

// The spec's paths, methods and summaries. A line-level read of the file's own layout (paths at 2 spaces, methods at 4, summary at 6).
export function specRoutes(yaml) {
  const out = [];
  let path = null, route = null;
  for (const line of yaml.split('\n')) {
    let m;
    if ((m = /^ {2}(\/\S*):\s*$/.exec(line))) { path = m[1]; route = null; continue; }
    if (/^\S/.test(line)) { path = null; route = null; continue; } // left the paths block
    if (path && (m = /^ {4}(get|post|put|delete|patch):\s*$/.exec(line))) { route = { method: m[1].toUpperCase(), path, summary: '' }; out.push(route); continue; }
    if (route && (m = /^ {6}summary:\s*(.*)$/.exec(line))) route.summary = m[1].replace(/^['"]|['"]$/g, '').trim();
  }
  return out;
}

// A regex literal from the server's route checks, as a plain path: /^\/api\/agents\/(register|release)$/ becomes /api/agents/register and /api/agents/release.
function expandRegex(src) {
  let s = src.replace(/^\^/, '').replace(/\$$/, '').replace(/\\\//g, '/');
  const alt = /\(([\w|-]+)\)/.exec(s);
  if (alt && alt[1].includes('|')) return alt[1].split('|').flatMap(a => expandRegex(s.replace(alt[0], a)));
  s = s.replace(/\((?:\[\^\/\]\+|\\d\+)\)/g, '{id}').replace(/\[\^\/\]\+/g, '{id}');
  return [s];
}

// Routes the code checks for, in server.mjs and lib/agentroutes.mjs: `url.pathname === '/x'`, `path === '/x'`, startsWith('/x/') and regex literals tested against the path.
// The method is the one named on the same line, else '*' (a handler that checks it inside).
export function codeRoutes(source) {
  const out = [];
  for (const line of source.split('\n')) {
    if (/^\s*\/\//.test(line)) continue;
    const methods = [...line.matchAll(/req\.method\s*===\s*'([A-Z]+)'/g)].map(m => m[1]);
    const method = methods.length ? methods[0] : '*';
    const add = p => { if (p.startsWith('/')) out.push({ method, path: p }); };
    for (const m of line.matchAll(/(?:url\.pathname|\bpath)\s*===\s*'([^']+)'/g)) add(m[1]);
    for (const m of line.matchAll(/(?:url\.pathname|\bpath)\.startsWith\('([^']+)'\)/g)) add(m[1] + '*');
    for (const m of line.matchAll(/(\/\^\\\/[^/\n]*(?:\\\/[^/\n]*)*\$\/)\s*\.(?:exec|test)\(\s*(?:url\.pathname|path)\s*\)/g)) for (const p of expandRegex(m[1].slice(1, -1))) add(p);
    // The same regex form with the path first: /^...$/.test(url.pathname) is covered above; `.exec(url.pathname)` with a leading `m =` is too.
  }
  return out;
}

// A path with every parameter and wildcard reduced to `*`, so /api/jobs/{id}/retry and /api/jobs/<regex>/retry compare equal.
const shape = p => p.replace(/\{[^}]*\}/g, '*').replace(/\*+/g, '*').replace(/\/$/, '');

export function routeTables(root = ROOT) {
  const spec = specRoutes(read(root, 'openapi.yaml'));
  const specShapes = new Set(spec.map(r => shape(r.path)));
  const seen = new Set(), missing = [];
  for (const r of [...codeRoutes(read(root, 'server.mjs')), ...codeRoutes(read(root, 'lib/agentroutes.mjs'))]) {
    const k = shape(r.path);
    const prefix = r.path.endsWith('*') && !r.path.endsWith('/*') ? shape(r.path.slice(0, -1)) : null; // startsWith('/api/agents') covers the spec's /api/agents routes
    if (specShapes.has(k) || (prefix && [...specShapes].some(x => x.startsWith(prefix))) || seen.has(k + ' ' + r.method) || k === '*' || k === '') continue;
    seen.add(k + ' ' + r.method);
    missing.push({ method: r.method, path: r.path.replace(/\{id\}/g, '{id}') });
  }
  // One row per path in the "not in the spec" list; methods merged.
  const byPath = new Map();
  for (const r of missing) byPath.set(r.path, [...new Set([...(byPath.get(r.path) || []), r.method])]);
  return { spec, notInSpec: [...byPath].map(([path, methods]) => ({ path, method: methods.includes('*') || methods.length > 1 ? methods.filter(m => m !== '*').join(', ') || 'any' : methods[0] })).sort((a, b) => a.path.localeCompare(b.path)) };
}

// ---- MCP tools

const firstSentence = d => { const s = String(d || '').replace(/\s+/g, ' ').trim(); const m = /^(.+?[.!?])(?:\s|$)/.exec(s); return m ? m[1] : s; };
const isOptional = schema => { try { return schema.safeParse(undefined).success; } catch { return false; } };

export function mcpTools(tools = TOOLS) {
  return tools.map(t => {
    const shapeOf = (t.inputSchema && t.inputSchema.shape) || {};
    return { name: t.name, purpose: firstSentence(t.description), args: Object.entries(shapeOf).map(([name, s]) => ({ name, optional: isOptional(s) })) };
  });
}

// ---- bin scripts

function listFiles(dir) {
  return readdirSync(dir).sort().flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}

// The leading comment block of a script: the usage line is the first `node ...` line (or the first indented line), the purpose the first other line.
export function scriptInfo(text) {
  const lines = text.split('\n').filter(l => !l.startsWith('#!'));
  const head = [];
  for (const l of lines) {
    const m = /^\s*(?:\/\/|#)(.*)$/.exec(l);
    if (!m) { if (head.length) break; if (l.trim() === '') continue; break; }
    head.push(m[1].replace(/^ /, ''));
  }
  const clean = head.map(h => h.trimEnd());
  const isUsage = h => /\bnode (bin\/|~\/|\S+\.mjs)|^\s*(BOARD_\w+=|rmwt\b)/.test(h);
  const usageAt = clean.findIndex(isUsage);
  let usage = '', before = '';
  if (usageAt >= 0) {
    const h = clean[usageAt], i = h.search(/\bnode (bin\/|~\/|\S+\.mjs)/);
    usage = (i >= 0 ? h.slice(i) : h).replace(/`.*$/, '').trim();
    before = i > 0 ? h.slice(0, i).replace(/^\s*(usage|run):?\s*/i, '').replace(/[:\s]+$/, '') : '';
  }
  const purpose = clean.find((h, i) => i !== usageAt && h.trim() && !/^[-=]+$/.test(h.trim()) && !isUsage(h)) || before;
  return { purpose: purpose.trim(), usage };
}

export function binScripts(root = ROOT) {
  const bin = join(root, 'bin');
  return listFiles(bin).map(p => ({ name: relative(bin, p), ...scriptInfo(readFileSync(p, 'utf8')) }));
}

// ---- contract and rules, quoted from the source text

// The text after a heading line up to the next blank line, or a markdown bullet that starts with the given bold label (continuation lines included).
const sectionLead = (md, heading) => {
  const i = md.split('\n').findIndex(l => l.trim() === heading);
  if (i < 0) return '';
  const rest = md.split('\n').slice(i + 1);
  const start = rest.findIndex(l => l.trim());
  const out = [];
  for (const l of rest.slice(start)) { if (!l.trim()) break; out.push(l.trim()); }
  return out.join(' ');
};
const briefingLead = md => { const l = md.split('\n').slice(1).find(x => x.trim()); return l ? l.trim() : ''; };
const bullet = (md, label) => {
  const line = md.split('\n').find(l => l.startsWith('- **' + label));
  return line ? line.replace(/^- /, '').trim() : '';
};

export function contractTexts(root = ROOT) {
  const agents = read(root, 'AGENTS.md'), spec = read(root, 'SPEC.md');
  return [
    { title: 'Briefing data contract', link: 'briefing/CONTRACT.md', text: briefingLead(read(root, 'briefing/CONTRACT.md')) },
    { title: 'Contract', link: 'SPEC.md (Agent contract) and briefing/CONTRACT.md', text: sectionLead(spec, '## Agent contract') },
    { title: 'Agent contract in practice', link: 'AGENTS.md', text: bullet(agents, 'Agent contract (MCP).') },
    { title: 'Who may add, move, archive or mark done', link: 'SPEC.md (Chief archive) and AGENTS.md', text: bullet(spec, 'Chief archive.') || bullet(agents, 'Cards belong to an effort') },
    { title: 'Cards belong to an effort', link: 'AGENTS.md', text: bullet(agents, 'Cards belong to an effort') },
    { title: 'Asking the user', link: 'AGENTS.md', text: bullet(agents, 'Asking the user is one call.') },
    { title: 'Worktrees', link: 'AGENTS.md', text: bullet(agents, 'Worktrees are removed only through the guard') },
  ].filter(t => t.text);
}

export function buildReference(root = ROOT) {
  return { routes: routeTables(root), tools: mcpTools(), scripts: binScripts(root), contract: contractTexts(root) };
}

// ---- the page

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Inline markdown the sources use: **bold** and `code`.
const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

const CSS = `
:root { color-scheme: light dark; --bg: #fff; --ink: #1c1c1e; --muted: #6b6b70; --line: #e3e3e6; --chip: #f2f2f4; }
@media (prefers-color-scheme: dark) { :root { --bg: #17171a; --ink: #ececf0; --muted: #9a9aa2; --line: #2b2b31; --chip: #24242a; } }
body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
main { max-width: 1040px; margin: 0 auto; padding: 32px 24px 64px; }
h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 36px 0 8px; padding-top: 12px; border-top: 1px solid var(--line); }
p, li { max-width: 80ch; } .lead { color: var(--muted); margin: 0 0 16px; }
nav { display: flex; gap: 14px; flex-wrap: wrap; margin: 12px 0 0; } a { color: inherit; }
table { width: 100%; border-collapse: collapse; } td, th { text-align: left; vertical-align: top; padding: 6px 12px 6px 0; border-bottom: 1px solid var(--line); }
th { font-weight: 600; color: var(--muted); font-size: 12px; }
code { font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--chip); padding: 1px 5px; border-radius: 4px; overflow-wrap: anywhere; }
.m { font: 600 11px ui-monospace, Menlo, monospace; color: var(--muted); white-space: nowrap; } .opt { color: var(--muted); }
.rule { margin: 0 0 14px; } .rule h3 { font-size: 13px; margin: 0 0 2px; } .rule small { color: var(--muted); }
`;

export function renderPage(ref) {
  const n = { routes: ref.routes.spec.length, extra: ref.routes.notInSpec.length, tools: ref.tools.length, scripts: ref.scripts.length };
  const routeRows = ref.routes.spec.map(r => `<tr><td class="m">${esc(r.method)}</td><td><code>${esc(r.path)}</code></td><td>${inline(r.summary)}</td></tr>`).join('\n');
  const extraRows = ref.routes.notInSpec.map(r => `<tr><td class="m">${esc(r.method)}</td><td><code>${esc(r.path)}</code></td></tr>`).join('\n');
  const toolRows = ref.tools.map(t => `<tr><td><code>${esc(t.name)}</code></td><td>${inline(clip(t.purpose, 220))}</td><td>${t.args.map(a => `<code>${esc(a.name)}</code>${a.optional ? '<span class="opt">?</span>' : ''}`).join(' ') || '<span class="opt">none</span>'}</td></tr>`).join('\n');
  const scriptRows = ref.scripts.map(s => `<tr><td><code>bin/${esc(s.name)}</code></td><td>${inline(clip(s.purpose, 200))}</td><td>${s.usage ? `<code>${esc(clip(s.usage, 220))}</code>` : ''}</td></tr>`).join('\n');
  const rules = ref.contract.map(c => `<div class="rule"><h3>${esc(c.title)}</h3><p>${inline(clip(c.text, 900))}</p><small>Source: ${esc(c.link)}</small></div>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Board agent reference</title><style>${CSS}</style></head>
<body><main>
<h1>Board agent reference</h1>
<p class="lead">Every route, tool and script the board offers agents, built from the code and the spec when this page is opened. Nothing here is typed by hand.</p>
<nav><a href="#routes">HTTP routes (${n.routes})</a><a href="#extra">Not in the spec (${n.extra})</a><a href="#tools">MCP tools (${n.tools})</a><a href="#scripts">bin scripts (${n.scripts})</a><a href="#rules">Contract and rules</a></nav>
<h2 id="routes">HTTP routes <small class="opt">from openapi.yaml</small></h2>
<table><tr><th>Method</th><th>Path</th><th>Summary</th></tr>
${routeRows}
</table>
<h2 id="extra">Routes not in the spec <small class="opt">found in server.mjs and lib/agentroutes.mjs</small></h2>
<table><tr><th>Method</th><th>Path</th></tr>
${extraRows}
</table>
<h2 id="tools">MCP tools <small class="opt">from lib/mcp.mjs; <span>?</span> marks an optional argument</small></h2>
<table><tr><th>Tool</th><th>Purpose</th><th>Arguments</th></tr>
${toolRows}
</table>
<h2 id="scripts">bin scripts <small class="opt">usage read from each file's header comment; none are run</small></h2>
<table><tr><th>Script</th><th>Purpose</th><th>Usage</th></tr>
${scriptRows}
</table>
<h2 id="rules">Contract and rules <small class="opt">quoted from SPEC.md and AGENTS.md</small></h2>
${rules}
</main></body></html>
`;
}

export const buildReferencePage = (root = ROOT) => renderPage(buildReference(root));

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(buildReferencePage());
