<script setup>
// Settings drawer: Mode (System, Light, Dark), Panel (Beside, Over), Board, Stages and the color theme list. Same keys, names and swatches as Beacon and the current page ("theme", "colorTheme").
// Stages are the board's columns: each change saves through /api/stages and the board updates from the server's next push.
// Fills the drawer's default slot, like the card view.
import { onMounted, reactive, ref, watch } from 'vue';
import { DtButton, DtButtonGroup, DtCheckbox, DtInput, DtSelectMenu } from '@dialpad/dialtone-vue';
import { DtIconCheckCircleFilled, DtIconMonitor, DtIconMoon, DtIconSun } from '@dialpad/dialtone-icons/vue';
import { HDR, persist, server, setColAsk, stages, ui } from '../../store.js';
import { KIND_LABELS, STAGE_KINDS } from '../../lib/columns.js';
import { setColor, setMode, themeList } from '../../lib/theme.js';
import { hasCustomSort, resetSorts } from '../../lib/lanes.js';
import { themeNow } from '../../lib/views/theme-state.js';
import DrawerHead from '../drawer/DrawerHead.vue';
import ThemeChip from './ThemeChip.vue';

const PANELS = [['push', 'Beside'], ['overlay', 'Over']];
const setPanel = m => { ui.mode = m; persist(); }; // same saved key as before (board.layout, mode)
const MODES = [['system', 'System', DtIconMonitor], ['light', 'Light', DtIconSun], ['dark', 'Dark', DtIconMoon]];

// arrow keys move focus between the cards (a row is 3 wide); Enter or Space picks the focused one
function keys(e) {
  const chip = e.target.closest && e.target.closest('.tchip');
  if (!chip || !['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const all = [...e.currentTarget.querySelectorAll('.tchip')], i = all.indexOf(chip);
  let n = i;
  if (e.key === 'ArrowRight') n = i + 1; else if (e.key === 'ArrowLeft') n = i - 1; else if (e.key === 'ArrowDown') n = i + 3; else if (e.key === 'ArrowUp') n = i - 3; else if (e.key === 'Home') n = 0; else n = all.length - 1;
  n = Math.max(0, Math.min(all.length - 1, n));
  e.preventDefault(); all[n].focus();
}

// ---------- rules ----------
// Switches for the rules that move cards by themselves (lib/rules.mjs). They live on the server (the meta table), so a change saves at once.
const RULE_SWITCHES = [
  ['archive_on_merge', 'Archive a card when its PRs have merged'],
  ['cleanup_after_archive', 'Then remove its worktree, delete its branch and stop its review server'],
  ['stream_line_on_archive', 'Add a "Done" line to the stream summary when a card is archived'],
  ['archive_ended_terminals', 'Archive an agent card whose terminal stopped, with no PR, after 3 quiet days'],
];
const ruleSettings = ref(null), ruleError = ref('');
const answeredDays = ref('0'); // archive_answered_after_days as typed; saved on blur or Enter
async function loadRules() {
  try { const j = await (await fetch('/api/rules/settings')).json(); if (j.ok) { ruleSettings.value = j.settings; answeredDays.value = String(j.settings.archive_answered_after_days); } else ruleError.value = j.error || ''; } catch { ruleError.value = 'The board server is not reachable.'; }
}
async function saveRule(patch) {
  ruleError.value = '';
  try {
    const r = await fetch('/api/rules/settings', { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify(patch) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) ruleError.value = j.error || 'The setting could not be saved.'; else { ruleSettings.value = j.settings; answeredDays.value = String(j.settings.archive_answered_after_days); }
  } catch { ruleError.value = 'The board server is not reachable.'; }
}
const setRule = (key, on) => saveRule({ [key]: !!on });
function saveDays() {
  const n = Number(answeredDays.value);
  if (answeredDays.value.trim() === '' || !Number.isInteger(n) || n < 0 || n > 365) { ruleError.value = 'Days must be a whole number from 0 (off) to 365.'; return; }
  if (n !== ruleSettings.value.archive_answered_after_days) saveRule({ archive_answered_after_days: n });
}
onMounted(loadRules);

// ---------- stages ----------
const kindOptions = STAGE_KINDS.map(value => ({ value, label: KIND_LABELS[value] }));
const kindLabel = kind => KIND_LABELS[kind] || kind;
const names = reactive({}); // what you typed, until it is saved; the server's name wins after that
watch(stages, list => {
  for (const s of list) if (names[s.id] === undefined) names[s.id] = s.name;
  for (const id of Object.keys(names)) if (!list.some(s => s.id === id)) delete names[id];
}, { immediate: true });
const stageError = ref('');
const newName = ref(''), newKind = ref('building');

async function saveStage(body) {
  stageError.value = '';
  try {
    const r = await fetch('/api/stages', { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) { stageError.value = j.error || 'The stage could not be saved.'; return null; }
    return j.stage;
  } catch { stageError.value = 'The board server is not reachable.'; return null; }
}
// Rename keeps the id (the saved layout and every card's column keep working); Enter or leaving the field saves.
async function renameStage(s) {
  const name = String(names[s.id] ?? s.name).trim();
  if (!name || name === s.name) { delete names[s.id]; return; }
  const saved = await saveStage({ id: s.id, name, kind: s.kind, sort: s.sort });
  if (saved) names[s.id] = saved.name;
}
async function setKind(s, kind) {
  if (!kind || kind === s.kind) return;
  await saveStage({ id: s.id, name: names[s.id] ?? s.name, kind, sort: s.sort });
}
// Up/down rewrite the order as sort 10, 20, ... and save only the stages whose sort changed.
async function move(s, dir) {
  const list = stages.value.slice(), i = list.findIndex(x => x.id === s.id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  for (const [idx, x] of list.entries()) {
    const sort = (idx + 1) * 10;
    if (x.sort === sort) continue;
    if (!await saveStage({ id: x.id, name: names[x.id] ?? x.name, kind: x.kind, sort })) return;
  }
}
const cardsIn = id => (server.value.board.cards || []).filter(c => c.col === id).length;
const sameKind = kind => stages.value.filter(s => s.kind === kind).length;
const removeReason = s => {
  const n = cardsIn(s.id);
  if (n) return `${n} card${n === 1 ? '' : 's'} still use this stage`;
  if (sameKind(s.kind) === 1) return `the last stage of kind ${kindLabel(s.kind)}`;
  return '';
};
async function removeStage(s) {
  if (removeReason(s)) return;
  stageError.value = '';
  try {
    const r = await fetch(`/api/stages/${encodeURIComponent(s.id)}`, { method: 'DELETE', headers: { ...HDR } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) stageError.value = j.error || 'The stage could not be removed.';
  } catch { stageError.value = 'The board server is not reachable.'; }
}
async function addStage() {
  const name = newName.value.trim();
  if (!name) return;
  const saved = await saveStage({ name, kind: newKind.value });
  if (saved) newName.value = '';
}
</script>

<template>
  <drawer-head title="Settings" sub="Look and feel for this board" close-label="Close settings" />
  <section>
    <h3>Mode</h3>
    <dt-button-group role="group" aria-label="Color mode">
      <dt-button v-for="[id, name, icon] in MODES" :key="id" importance="outlined" size="200" :data-theme-mode="id" :aria-pressed="String(themeNow.mode === id)" :active="themeNow.mode === id" @click="setMode(id)">
        <template #startIcon><component :is="icon" size="200" /><dt-icon-check-circle-filled v-if="themeNow.mode === id" size="200" class="panel-mode__check" /></template>{{ name }}
      </dt-button>
    </dt-button-group>
    <p class="settings-note">System follows your device. Showing {{ themeNow.shown }} now.</p>
  </section>
  <section class="panel-mode">
    <h3>Panel</h3>
    <dt-button-group role="group" aria-label="Panel: Beside / Over">
      <dt-button v-for="[id, name] in PANELS" :key="id" importance="outlined" size="200" :data-mode="id" :aria-pressed="String(ui.mode === id)" :active="ui.mode === id" @click="setPanel(id)">
        <!-- the check says "on" along with the fill: never color alone -->
        <template #startIcon><dt-icon-check-circle-filled v-if="ui.mode === id" size="200" class="panel-mode__check" /></template>{{ name }}
      </dt-button>
    </dt-button-group>
    <p class="settings-note">Beside opens cards next to the board. Over opens them over the board.</p>
  </section>
  <section>
    <h3>Board</h3>
    <dt-checkbox :model-value="ui.colAsk" label="Ask before applying a column width to every column" @update:model-value="setColAsk" />
    <p class="settings-note">The question shown after you resize a column. Turn it back on here if you chose "Don't ask me again".</p>
    <dt-button importance="outlined" size="200" class="reset-sorts" :disabled="!hasCustomSort()" @click="resetSorts">Reset sorts</dt-button>
    <p class="settings-note">Every column goes back to newest first. Each column's sort is kept in this browser.</p>
  </section>
  <section v-if="ruleSettings || ruleError">
    <h3>Rules</h3>
    <template v-if="ruleSettings">
      <dt-checkbox v-for="[key, label] in RULE_SWITCHES" :key="key" :model-value="ruleSettings[key]" :label="label" :data-rule="key" @update:model-value="v => setRule(key, v)" />
      <dt-input v-model="answeredDays" type="number" min="0" max="365" size="200" label="Archive an answered decision after this many quiet days (0 = off)" data-rule="archive_answered_after_days" @blur="saveDays" @keydown.enter.prevent="saveDays" />
      <p class="settings-note">A merged PR moves its card by itself; an answered decision card or a stopped agent card is archived after quiet days, with a stream line. The worktree is removed only through the guard, which refuses a dirty tree or unpushed commits; a refusal brings the card back to Needs you.<template v-if="ruleSettings.dryRun"> Dry run is on: the rules only log what they would do.</template></p>
    </template>
    <p v-if="ruleError" class="settings-note settings-note--error" role="alert">{{ ruleError }}</p>
  </section>
  <section>
    <h3>Stages</h3>
    <p class="settings-note">The board's columns, left to right. A stage's kind is what automation lands in; the name is yours.</p>
    <ul class="stage-list" aria-label="Stages">
      <li v-for="(s, i) in stages" :key="s.id" class="stage-row">
        <dt-input class="stage-row__name" :model-value="names[s.id]" :label="`Name for ${s.name}`" :show-label="false" size="200" @update:model-value="v => (names[s.id] = v)" @keydown.enter.prevent="renameStage(s)" @blur="renameStage(s)" />
        <dt-select-menu class="stage-row__kind" :model-value="s.kind" :options="kindOptions" :label="`Kind for ${s.name}`" :show-label="false" size="200" @update:model-value="k => setKind(s, k)" />
        <dt-button class="stage-row__move" importance="outlined" size="200" :disabled="i === 0" :aria-label="`Move ${s.name} up`" title="Move up" @click="move(s, -1)">↑</dt-button>
        <dt-button class="stage-row__move" importance="outlined" size="200" :disabled="i === stages.length - 1" :aria-label="`Move ${s.name} down`" title="Move down" @click="move(s, 1)">↓</dt-button>
        <dt-button class="stage-row__remove" importance="outlined" size="200" :disabled="!!removeReason(s)" :title="removeReason(s) || `Remove ${s.name}`" :aria-label="`Remove ${s.name}`" @click="removeStage(s)">Remove</dt-button>
      </li>
    </ul>
    <form class="stage-add" @submit.prevent="addStage">
      <dt-input v-model="newName" class="stage-add__name" label="New stage name" :show-label="false" placeholder="New stage name" size="200" />
      <dt-select-menu v-model="newKind" class="stage-add__kind" :options="kindOptions" label="New stage kind" :show-label="false" size="200" />
      <dt-button type="submit" importance="outlined" size="200" :disabled="!newName.trim()">Add stage</dt-button>
    </form>
    <p v-if="stageError" class="settings-note settings-note--error" role="alert">{{ stageError }}</p>
  </section>
  <section>
    <h3>Color theme</h3>
    <div class="themes" role="radiogroup" aria-label="Color theme" @keydown="keys">
      <theme-chip v-for="t in themeList" :key="t.name" :theme="t" :on="themeNow.color === t.name" :mode="themeNow.shown" @pick="setColor" />
    </div>
  </section>
  <p class="settings-note">Saved in this browser.</p>
</template>
