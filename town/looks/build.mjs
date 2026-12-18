#!/usr/bin/env node
// Builds parchment-looks.html: template.html with one real effort from the live board inlined as JSON, plus Look 4's SVG textures from look4/*.svg.
// Read-only: two GETs (/api/state, /api/ops) against the running board; nothing is written to the board.
// usage: node build.mjs [board-url]   (default http://127.0.0.1:4177)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const base = process.argv[2] || 'http://127.0.0.1:4177';
const EFFORT = 'ada-config-agent', EMPTY = 'ada-byron-dialtone', DECISION = 'decision:2026-12-18/loop-5320-coa-panel-review-the-real-app', WORKERS = 'pr-adasupport-monorepo-17915';

const get = async p => { const r = await fetch(base + p, { method: 'GET' }); if (!r.ok) throw new Error(`${p} ${r.status}`); return r.json(); };
const state = await get('/api/state');
const ops = (await get('/api/ops?effort=' + EFFORT)).ops || [];

// The board prints a local test sign-in inside one summary; never copy a password into a page.
const scrub = v => typeof v === 'string' ? v.replace(/\S+@\S+\s*\/\s*\S+/g, 'the local test sign-in') : Array.isArray(v) ? v.map(scrub) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)])) : v;

const by = Object.fromEntries(state.board.cards.map(c => [c.id, c]));
const ec = id => state.effortCards.find(e => e.id === id);
const pick = (o, ks) => Object.fromEntries(ks.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const effortOut = e => ({ ...pick(e, ['id', 'title', 'area', 'state', 'status', 'badge', 'badges', 'code', 'since', 'counts', 'hiddenItems']), route: e.route && e.route.label, comments: (e.comments || []).map(c => pick(c, ['who', 'at', 'text'])) });
const itemOut = c => ({ ...pick(c, ['id', 'title', 'col', 'ownCol', 'status', 'ownStatus', 'code']), prs: (c.prs || []).map(p => pick(p, ['n', 'repo', 'state', 'draft', 'url'])) });

const e = ec(EFFORT);
const decCard = by[DECISION];
const items = e.itemIds.map(i => by[i]).filter(Boolean).map(itemOut);
const longest = state.board.cards.reduce((m, c) => (c.title || '').length > m.length ? c.title : m, '');

const prIcons = {};
const chip = readFileSync(join(here, '../../next/src/components/PrChip.vue'), 'utf8');
for (const m of chip.matchAll(/^\s*(open|merged|closed|draft):\s*'([^']+)'/gm)) prIcons[m[1]] = m[2];

const data = scrub({
  builtAt: new Date().toISOString(),
  source: `GET ${base}/api/state and /api/ops?effort=${EFFORT}`,
  stages: Object.fromEntries(state.stages.map(s => [s.id, s.name])),
  effort: effortOut(e),
  items,
  workers: state.workerStatus[WORKERS] || null,
  decision: {
    id: decCard.id, title: decCard.title, code: decCard.code, summary: decCard.decision.summary,
    questions: decCard.decision.items.map(q => ({ id: q.id, title: q.title, question: q.question, recommended: q.recommended, options: q.options.map(o => ({ id: o.id, label: o.label })) })),
    comments: (decCard.comments || []).map(c => pick(c, ['who', 'at', 'text'])),
  },
  ops: ops.map(o => pick(o, ['seq', 'at', 'actor', 'actorKind', 'op', 'facts', 'reason', 'undone'])),
  empty: effortOut(ec(EMPTY)),
  longTitle: longest,
  prIcons,
});

// Look 4's textures live as plain SVG files in look4/. Each becomes a CSS data URL, one per placeholder in template.html.
const ART = { __SVG_PAPER_SHEET__: 'paper-sheet', __SVG_PAPER_TILE__: 'paper-tile', __SVG_EDGE_TORN__: 'edge-torn' };
const dataUrl = svg => 'data:image/svg+xml;utf8,' + svg.replace(/\s*\n\s*/g, ' ').replace(/<!--[\s\S]*?-->/g, '').replace(/%/g, '%25').replace(/#/g, '%23').replace(/"/g, "'").trim();
const assets = [];
let tpl = readFileSync(join(here, 'template.html'), 'utf8');
for (const [ph, file] of Object.entries(ART)) {
  const url = dataUrl(readFileSync(join(here, 'look4', file + '.svg'), 'utf8'));
  assets.push({ name: file + '.svg', raw: Buffer.byteLength(url), gz: gzipSync(url).length });
  tpl = tpl.replace(ph, () => url);
}
// CSS cost per look: the text between its /*[look-n]*/ markers (tokens plus rules); shared is the rest of the stylesheet.
const css = tpl.slice(tpl.indexOf('<style>') + 7, tpl.indexOf('</style>'));
const size = t => ({ raw: Buffer.byteLength(t), gz: gzipSync(t).length });
const SIZES = {};
for (const n of [1, 2, 3, 4]) SIZES[n] = size([...css.matchAll(new RegExp(`/\\*\\[look-${n}\\]\\*/([\\s\\S]*?)/\\*\\[/look-${n}\\]\\*/`, 'g'))].map(m => m[1]).join(''));
SIZES.l4 = { assets };
SIZES.hb = size((tpl.match(/\/\*\[hb\]\*\/([\s\S]*?)\/\*\[\/hb\]\*\//) || [, ''])[1]);
SIZES.shared = size(css.replace(/\/\*\[look-(\d)\]\*\/[\s\S]*?\/\*\[\/look-\1\]\*\//g, ''));
const out = tpl.replace('__DATA__', () => JSON.stringify(data).replace(/</g, '\\u003c')).replace('__SIZES__', JSON.stringify(SIZES));
writeFileSync(join(here, 'parchment-looks.html'), out);
console.log(`wrote parchment-looks.html (${out.length} bytes): ${items.length} items, ${data.ops.length} history rows, ${data.effort.comments.length} comments, ${data.decision.questions.length} questions, longest title ${longest.length} chars`);
