// Writes town/data/sample.json: three regions of small towns, sample data only (no live board facts).
// node town/data/make-sample.mjs
import { writeFileSync } from 'node:fs';
const T0 = Date.UTC(2026, 8, 1, 9);
const at = days => new Date(T0 + days * 86400000).toISOString();
const efforts = [], agents = [], runs = [];
let card = 100;
function effort(region, id, name, days, o = {}) {
  const e = { id, region: o.parentId ? undefined : region, name, state: 'active', everShipped: false, mergedPrs: 0, createdAt: at(days), parentId: null, closedAt: null, supports: [], questions: 0, cardId: `card-${card++}`, ...o };
  if (e.state === 'closed' && !e.closedAt) e.closedAt = at(days + 6);
  if (!e.region) delete e.region;
  efforts.push(e); return e;
}
// A town with n finished sub-efforts closed soon after they started, then some open ones.
function subs(parent, prefix, list) {
  list.forEach(([name, days, o = {}], k) => effort(null, `${prefix}-${k + 1}`, name, days, { parentId: parent.id, ...o }));
}
const done = (prs, d) => ({ state: 'closed', everShipped: true, mergedPrs: prs, closedAt: d !== undefined ? at(d) : undefined });

// ---- Ada: a city (Byron), a railroad town (config agent, 42 merged), a camp, a ghost, a closed town, cabins
const byron = effort('ada', 'ada-byron', 'Byron design system', 0, { mergedPrs: 14, supports: [] });
subs(byron, 'byron', [
  ['Tokens', 1, done(6, 4)], ['Button', 1, done(4, 5)], ['Text', 2, done(3, 6)], ['Stack', 2, done(2, 6)], ['Popover', 3, done(5, 9)],
  ['Tooltip', 3, done(4, 9)], ['Dialog', 4, done(6, 11)], ['Resizable', 5, done(3, 12)], ['Badge', 6, done(2, 13)], ['Chip', 6, done(2, 14)],
  ['Combobox', 8, done(7, 20)], ['Toast', 9, done(3, 18)], ['Tabs', 10, { mergedPrs: 2 }], ['Table', 12, { mergedPrs: 1, state: 'paused' }],
  ['Date picker', 14, { state: 'proposed' }], ['Menu', 22, { mergedPrs: 1 }], ['Page shell', 30, { state: 'needs-you', questions: 2 }],
]);
const config = effort('ada', 'ada-config-agent', 'In-dashboard config agent', 2, { mergedPrs: 42, state: 'needs-you', questions: 3 });
subs(config, 'config', [['Usage API', 10, done(5)], ['Ask Ada surface', 12, { mergedPrs: 3 }]]);
const react19 = effort('ada', 'ada-react19', 'React 19 upgrade', 4, { mergedPrs: 9, supports: ['ada-byron'] });
subs(react19, 'react19', [['Cleanup PRs', 5, done(6)], ['Experiment', 20, { state: 'proposed' }]]);
effort('ada', 'ada-harbourline', 'Harbourline workshop agent', 6, { state: 'stale', mergedPrs: 3 });
const review = effort('ada', 'ada-byron-review', 'Byron review', 7, { mergedPrs: 6, supports: ['ada-byron'] });
subs(review, 'review', [['Styled wrapper audit', 8, done(1)], ['Page vs shell', 9, { state: 'stale' }]]);
effort('ada', 'ada-teardown', 'Byron and Dialtone teardown', 8, { state: 'closed', everShipped: true, mergedPrs: 2 });
effort('ada', 'ada-latency', 'API latency check', 11, { mergedPrs: 1 });
effort('ada', 'ada-onboarding', 'Config onboarding', 15, { state: 'proposed', supports: ['ada-config-agent'] });
effort('ada', 'ada-mcp', 'MCP tools', 16, { mergedPrs: 6, supports: ['ada-config-agent'] });
effort('ada', 'ada-adacli', 'adacli', 18, { mergedPrs: 2, state: 'paused' });
effort('ada', 'ada-optimize', 'Optimize loop', 19, { mergedPrs: 4, supports: ['ada-config-agent'] });
effort('ada', 'ada-docs', 'Docs sweep', 24, { state: 'proposed' });

// ---- Dialpad: lint (23 merged) is a railroad town; a camp (messaging), a closed town, a ghost, cabins
const lint = effort('dialpad', 'dp-lint', 'Lint burndown', 0, { mergedPrs: 23, state: 'needs-you', questions: 1 });
subs(lint, 'lint', [['Edit hours popover', 20, { mergedPrs: 0, state: 'paused' }]]);
const msg = effort('dialpad', 'dp-messaging', 'Beacon messaging', 1, { mergedPrs: 11 });
subs(msg, 'msg', [['Channel archive', 2, done(4)], ['Drafts', 9, { mergedPrs: 2 }], ['Invitations', 14, { state: 'proposed' }]]);
effort('dialpad', 'dp-callbar', 'Call bar kit 3.0', 2, { state: 'closed', everShipped: true, mergedPrs: 12 });
const tooltip = effort('dialpad', 'dp-tooltip', 'Dialtone tooltip', 3, { mergedPrs: 7, supports: ['dp-combobox'] });
effort('dialpad', 'dp-combobox', 'Combobox refresh', 4, { mergedPrs: 5, state: 'needs-you', questions: 2 });
effort('dialpad', 'dp-resizable', 'DtResizable hardening', 5, { mergedPrs: 8, supports: ['dp-combobox'] });
effort('dialpad', 'dp-notify', 'NotifyKit', 6, { state: 'stale', mergedPrs: 2 });
effort('dialpad', 'dp-kpis', 'Dialtone KPIs', 8, { mergedPrs: 4, supports: ['dp-lint'] });
effort('dialpad', 'dp-casing', 'Sentence case docs', 10, { mergedPrs: 9 });
effort('dialpad', 'dp-live-data', 'Beacon live data', 12, { state: 'stale', mergedPrs: 1 });
effort('dialpad', 'dp-data-model', 'Prototype data model', 13, { mergedPrs: 3, supports: ['dp-messaging'] });
effort('dialpad', 'dp-studio', 'Studio templates', 17, { state: 'paused' });
effort('dialpad', 'dp-edit-hours', 'Edit hours rebuild', 21, { state: 'proposed', supports: ['dp-lint'] });
effort('dialpad', 'dp-tests', 'Beacon test slimdown', 23, { mergedPrs: 3 });
void tooltip;

// ---- My tools: the board (camp with buildings), the town skin, skills, cabins
const board = effort('tools', 'tl-board', 'The board', 0, { mergedPrs: 16 });
subs(board, 'board', [['Store', 1, done(5)], ['MCP server', 2, done(4)], ['Sweeper', 7, { mergedPrs: 3 }], ['Town skin', 12, { mergedPrs: 2 }]]);
effort('tools', 'tl-cos', 'Chief of staff skills', 3, { mergedPrs: 5, supports: ['tl-board'] });
effort('tools', 'tl-skills', 'Shared skills', 4, { mergedPrs: 8 });
effort('tools', 'tl-ryte', 'Ryte notes app', 5, { state: 'stale', mergedPrs: 6 });
effort('tools', 'tl-character', 'Character studio', 6, { state: 'paused', mergedPrs: 1 });
effort('tools', 'tl-setup', 'Local setup guide', 8, { state: 'closed', everShipped: true, mergedPrs: 2 });
effort('tools', 'tl-callout', 'Callout threads', 9, { state: 'paused', mergedPrs: 3 });
effort('tools', 'tl-memory', 'Shared memory', 11, { mergedPrs: 4, supports: ['tl-cos'] });
effort('tools', 'tl-plugins', 'Plugin repo', 14, { mergedPrs: 2, supports: ['tl-skills'] });
effort('tools', 'tl-hc', 'Herdr launcher', 16, { state: 'proposed' });

for (const [region, name] of [['ada', 'Ada'], ['dialpad', 'Dialpad'], ['tools', 'My tools']]) agents.push({ id: `chief-${region}`, role: 'chief', region, name: `${name} chief` });
for (const e of efforts) if (!e.parentId && ['active', 'needs-you'].includes(e.state)) agents.push({ id: `lead-${e.id}`, role: 'lead', effortId: e.id, name: `${e.name} lead` });
const worker = (id, effortId, status) => { agents.push({ id, role: 'worker', effortId, name: id }); runs.push({ id: `run-${id}`, agentId: id, effortId, status }); };
worker('wk-config-1', 'config-2', 'running'); worker('wk-config-2', 'ada-config-agent', 'running'); worker('wk-byron-1', 'byron-13', 'running');
worker('wk-lint-1', 'dp-lint', 'running'); worker('wk-msg-1', 'msg-2', 'running'); worker('wk-combo-1', 'dp-combobox', 'blocked');
worker('wk-board-1', 'board-4', 'running'); worker('wk-skills-1', 'tl-skills', 'running');

const regions = [
  { id: 'ada', name: 'Ada', seed: 4113 },
  { id: 'dialpad', name: 'Dialpad', seed: 2087 },
  { id: 'tools', name: 'My tools', seed: 919 },
];
const deadLetters = [
  { id: 'dl-1', region: 'dialpad', title: 'Percy snapshot question' }, { id: 'dl-2', region: 'dialpad', title: 'Old triage card' },
  { id: 'dl-3', region: 'ada', title: 'Workshop follow-up' }, { id: 'dl-4', region: 'tools', title: 'Settings diff' },
];
const branches = [
  { id: 'br-1', region: 'dialpad', name: 'spike/tooltip-radix' }, { id: 'br-2', region: 'dialpad', name: 'wip/combobox-chips' },
  { id: 'br-3', region: 'ada', name: 'try/react19-compiler' }, { id: 'br-4', region: 'tools', name: 'old/town-2d' }, { id: 'br-5', region: 'tools', name: 'spike/sqlite-wal' },
];
// Messages between agents on different efforts (from effort -> to effort), and answers from the seat.
const messages = [];
const script = [
  { at: 3, note: 'Optimize loop asks the config agent for its usage numbers', add: [['message', { id: 'm-1', from: 'ada-optimize', to: 'ada-config-agent' }]] },
  { at: 5, note: 'Joshua answers the lint question', set: [['effort', 'dp-lint', { state: 'active', questions: 0 }]], add: [['message', { id: 'm-2', from: 'seat', to: 'dp-lint' }]] },
  { at: 8, note: 'Tooltip asks combobox about chip props', add: [['message', { id: 'm-3', from: 'dp-tooltip', to: 'dp-combobox' }]] },
  { at: 10, note: 'Combobox gets a second question', set: [['effort', 'dp-combobox', { questions: 3 }]] },
  { at: 12, note: 'Herdr launcher gets its first sub-effort: the cabin becomes a town', add: [['effort', { id: 'hc-1', name: 'Template fixes', parentId: 'tl-hc', state: 'active', everShipped: false, mergedPrs: 0, createdAt: at(40), closedAt: null, supports: [], questions: 0, cardId: 'card-900' }]] },
  { at: 14, note: 'A worker on the board finishes', set: [['run', 'run-wk-board-1', { status: 'finished' }]] },
  { at: 16, note: 'Beacon messaging goes stale (ghost town)', set: [['effort', 'dp-messaging', { state: 'stale' }]] },
  { at: 22, note: 'Beacon messaging is picked up again', set: [['effort', 'dp-messaging', { state: 'active' }]] },
  { at: 24, note: 'MCP tools messages the config agent', add: [['message', { id: 'm-4', from: 'ada-mcp', to: 'ada-config-agent' }]] },
  { at: 26, note: 'Board refresh: the scheduled train runs', set: [['refresh']] },
];
const sample = { version: 2, generatedFrom: 'town/data/make-sample.mjs', regions, efforts, agents, runs, messages, deadLetters, branches, refreshes: 0, script };
writeFileSync(new URL('./sample.json', import.meta.url), JSON.stringify(sample, null, 1) + '\n');
console.log(`efforts ${efforts.length} (${efforts.filter(e => !e.parentId).length} top-level), agents ${agents.length}, runs ${runs.length}, script steps ${script.length}`);
