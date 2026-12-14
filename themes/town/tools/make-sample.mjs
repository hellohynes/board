// Builds the town view's sample data: ~26 efforts in 3 areas, all 8 lifecycle states, every agent role,
// and a timed script of changes. Deterministic: same output every run.
import { writeFileSync } from 'node:fs';
const out = process.argv[2];
const day = (d, h = 9) => `2026-${String(10 + Math.floor((d - 1) / 30)).padStart(2, '0')}-${String(((d - 1) % 30) + 1).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;
const towns = [
  { id: 'dialpad', name: 'Dialpad', area: 'dialpad' },
  { id: 'tools', name: 'My tools', area: 'tools' },
  { id: 'ada', name: 'Ada', area: 'ada' },
];
// [id, town, name, state, everShipped, mergedPrs, createdDay, parent]
const rows = [
  ['dp-callbar', 'dialpad', 'Call bar kit 3.0', 'closed', true, 12, 1],
  ['dp-badge', 'dialpad', 'Badge and chip redesign', 'closed', true, 6, 2],
  ['dp-resizable', 'dialpad', 'Resizable hardening', 'closed', true, 8, 5],
  ['dp-casing', 'dialpad', 'Sentence case in guides', 'closed', true, 7, 7],
  ['dp-kpis', 'dialpad', 'KPI dashboard', 'closed', true, 2, 9],
  ['dp-hours', 'dialpad', 'Edit hours popover', 'closed', false, 0, 11],
  ['dp-combobox', 'dialpad', 'Combobox refresh', 'needs-you', false, 4, 14],
  ['dp-lint', 'dialpad', 'Lint burndown', 'active', false, 5, 16],
  ['dp-lint-icons', 'dialpad', 'Icon props cleanup', 'with-agents', false, 1, 18, 'dp-lint'],
  ['dp-lint-spacing', 'dialpad', 'Spacing classes', 'shipped', true, 3, 19, 'dp-lint'],
  ['dp-notify', 'dialpad', 'Notification kit', 'paused', false, 1, 21],
  ['dp-messaging', 'dialpad', 'Channel drafts', 'stale', false, 2, 23],
  ['tl-board', 'tools', 'Board store', 'closed', true, 14, 3],
  ['tl-memory', 'tools', 'Shared memory', 'closed', true, 5, 6],
  ['tl-skills', 'tools', 'Shared skills', 'closed', true, 9, 8],
  ['tl-streams', 'tools', 'Streams', 'closed', true, 4, 12],
  ['tl-town', 'tools', 'Town view', 'active', false, 0, 30],
  ['tl-town-art', 'tools', 'Town art batch 1', 'proposed', false, 0, 31, 'tl-town'],
  ['tl-sweeper', 'tools', 'Board sweeper', 'shipped', true, 6, 24],
  ['ad-config', 'ada', 'Config agent', 'with-agents', false, 3, 13],
  ['ad-react', 'ada', 'React 19 prep', 'closed', true, 4, 15],
  ['ad-guides', 'ada', 'Writing guides', 'closed', true, 2, 4],
  ['ad-search', 'ada', 'Help search', 'closed', true, 3, 10],
  ['ad-intake', 'ada', 'Brand intake', 'closed', true, 1, 16],
  ['ad-byron', 'ada', 'Byron review', 'needs-you', false, 1, 17],
  ['ad-tokens', 'ada', 'Token sizes', 'active', false, 2, 20, 'ad-byron'],
  ['ad-ask', 'ada', 'Ask Ada launch', 'shipped', true, 5, 22],
];
const efforts = rows.map(([id, town, name, state, everShipped, mergedPrs, d, parentId]) => ({ id, town, name, state, everShipped, mergedPrs, createdAt: day(d), parentId: parentId || null }));
const agents = [
  { id: 'chief-dialpad', role: 'chief', town: 'dialpad', name: 'Dialpad chief' },
  { id: 'chief-tools', role: 'chief', town: 'tools', name: 'Tools chief' },
  { id: 'chief-ada', role: 'chief', town: 'ada', name: 'Ada chief' },
  { id: 'lead-combobox', role: 'lead', town: 'dialpad', effortId: 'dp-combobox', name: 'Combobox lead' },
  { id: 'lead-lint', role: 'lead', town: 'dialpad', effortId: 'dp-lint', name: 'Lint lead' },
  { id: 'lead-icons', role: 'lead', town: 'dialpad', effortId: 'dp-lint-icons', name: 'Icons lead' },
  { id: 'lead-spare', role: 'lead', town: 'dialpad', effortId: null, name: 'Spare lead' },
  { id: 'lead-town', role: 'lead', town: 'tools', effortId: 'tl-town', name: 'Town lead' },
  { id: 'lead-config', role: 'lead', town: 'ada', effortId: 'ad-config', name: 'Config lead' },
  { id: 'lead-byron', role: 'lead', town: 'ada', effortId: 'ad-byron', name: 'Byron lead' },
  { id: 'lead-tokens', role: 'lead', town: 'ada', effortId: 'ad-tokens', name: 'Tokens lead' },
  { id: 'wk-lint-1', role: 'worker', town: 'dialpad', name: 'Lint worker 1' },
  { id: 'wk-lint-2', role: 'worker', town: 'dialpad', name: 'Lint worker 2' },
  { id: 'wk-icons', role: 'worker', town: 'dialpad', name: 'Icons worker' },
  { id: 'wk-town', role: 'worker', town: 'tools', name: 'Town worker' },
  { id: 'wk-config', role: 'worker', town: 'ada', name: 'Config worker' },
  { id: 'wk-tokens', role: 'worker', town: 'ada', name: 'Tokens worker' },
  { id: 'wk-art', role: 'worker', town: 'tools', name: 'Art worker' },
];
const runs = [
  { id: 'run-1', agentId: 'wk-lint-1', effortId: 'dp-lint', status: 'running' },
  { id: 'run-2', agentId: 'wk-lint-2', effortId: 'dp-lint', status: 'running' },
  { id: 'run-3', agentId: 'wk-icons', effortId: 'dp-lint-icons', status: 'running' },
  { id: 'run-4', agentId: 'wk-town', effortId: 'tl-town', status: 'running' },
  { id: 'run-5', agentId: 'wk-config', effortId: 'ad-config', status: 'blocked' },
  { id: 'run-6', agentId: 'wk-tokens', effortId: 'ad-tokens', status: 'running' },
];
const inbox = [{ id: 'msg-1', toAgentId: 'lead-lint', deliveredAt: day(30, 8) }];
// Script: seconds after start, then the changes. Each step is applied to the snapshot as it stands.
const script = [
  { at: 4, note: 'Lint lead asks Joshua a question', set: [['effort', 'dp-lint', { state: 'needs-you' }]] },
  { at: 9, note: 'A worker starts on the town view', add: [['run', { id: 'run-7', agentId: 'wk-art', effortId: 'tl-town', status: 'running' }]] },
  { at: 14, note: 'Board refresh: a PR merged on the combobox', set: [['effort', 'dp-combobox', { mergedPrs: 5 }], ['refresh']] },
  { at: 19, note: 'A message is delivered to the config lead', add: [['inbox', { id: 'msg-2', toAgentId: 'lead-config', deliveredAt: 'now' }]] },
  { at: 26, note: 'Joshua answers the lint lead', set: [['effort', 'dp-lint', { state: 'with-agents' }]] },
  { at: 32, note: 'The tokens worker is stuck', set: [['run', 'run-6', { status: 'blocked' }]] },
  { at: 40, note: 'The agents reply; lint is active again', set: [['effort', 'dp-lint', { state: 'active' }]] },
  { at: 46, note: 'Byron review ships', set: [['effort', 'ad-byron', { state: 'shipped', everShipped: true }]] },
  { at: 54, note: 'A lint worker finishes and leaves', set: [['run', 'run-1', { status: 'finished' }]] },
  { at: 60, note: 'A new effort is proposed', add: [['effort', { id: 'tl-town-sound', town: 'tools', name: 'Town sound', state: 'proposed', everShipped: false, mergedPrs: 0, createdAt: day(32), parentId: 'tl-town' }]] },
  { at: 66, note: 'Channel drafts was stale; now paused', set: [['effort', 'dp-messaging', { state: 'paused' }]] },
  { at: 72, note: 'Ask Ada closes after shipping: Ada reaches 5 and becomes a railroad town', set: [['effort', 'ad-ask', { state: 'closed' }]] },
  { at: 80, note: 'Config agent ships', set: [['effort', 'ad-config', { state: 'shipped', everShipped: true }]] },
  { at: 88, note: 'Town view starts building', set: [['effort', 'tl-town-art', { state: 'active' }]] },
  { at: 100, note: 'Board refresh: two PRs merged on lint', set: [['effort', 'dp-lint', { mergedPrs: 7 }], ['refresh']] },
  { at: 108, note: 'Board sweeper closes: my tools reach 5 and become a railroad town', set: [['effort', 'tl-sweeper', { state: 'closed' }]] },
];
const sample = { version: 1, generatedFrom: 'tools/make-sample.mjs', towns, efforts, agents, runs, inbox, refreshes: 0, script };
writeFileSync(out, JSON.stringify(sample, null, 1) + '\n');
const states = new Set(efforts.map(e => e.state));
const count = t => efforts.filter(e => e.town === t && e.state === 'closed' && e.everShipped).length;
console.log(`efforts ${efforts.length}, states ${states.size} (${[...states].sort().join(', ')}), closed-shipped dialpad ${count('dialpad')} tools ${count('tools')} ada ${count('ada')}, agents ${agents.length} (chief ${agents.filter(a => a.role === 'chief').length}, lead ${agents.filter(a => a.role === 'lead').length}, worker ${agents.filter(a => a.role === 'worker').length}), script steps ${script.length}`);
