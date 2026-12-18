<script setup>
// The header: brand, view tabs, Now (with its one waiting count), search, stream filter, then (right) card count, freshness indicator, a menu (Command box, Settings) and New effort. One row, each fact once.
import { computed, nextTick, ref, watch } from 'vue';
import { DtBadge, DtButton, DtButtonGroup, DtDropdown, DtInput, DtKeyboardShortcut, DtListItem, DtTab, DtTabGroup, DtTooltip } from '@dialpad/dialtone-vue';
import { DtIconAlertCircle, DtIconArrowLeft, DtIconArrowRight, DtIconCheckCircleFilled, DtIconEdit, DtIconInbox, DtIconMoreHorizontal, DtIconRefresh, DtIconSearch, DtIconSettings, DtIconCommand, DtIconWifiOff } from '@dialpad/dialtone-icons/vue';
import { drawnCount, filtering, nowQueueCount, reconnectNow, setGroupBy, shownCount, toggleNow, ui } from '../store.js';
import { refresh } from '../lib/refresh.js';
import { fresh, onRefreshIntent, sayKey, sayText } from '../lib/fresh.js';
import { nav } from '../lib/history.js';
import ChipFilters from './ChipFilters.vue';
import StreamFilter from './StreamFilter.vue';
import ColumnsMenu from './ColumnsMenu.vue';
import SearchResults from './SearchResults.vue';
import '../styles/header.css';

defineProps({ settingsReady: { type: Boolean, default: false }, effortReady: { type: Boolean, default: false } });
const emit = defineEmits(['page', 'settings', 'effort', 'command']);
const raw = ref('');
const onSearch = v => { raw.value = v; ui.q = String(v).trim().toLowerCase(); };

const shown = computed(() => {
  const all = drawnCount.value;
  return filtering.value ? `Showing ${shownCount.value} of ${all} cards` : `${all} cards`;
});

const GROUPS = [['stage', 'Stage'], ['area', 'Area']]; // "Columns:" is in the group's label; each button says what the columns are
const PAGES = [['board', 'Board'], ['efforts', 'Efforts'], ['organize', 'Organize'], ['streams', 'Streams'], ['archived', 'Archived']];
// DtTabGroup: manual activation (arrows move focus and wrap, Home/End, Enter or Space open the focused tab), roving tabindex.
const onTabs = e => { if (e.selected && e.selected !== ui.page) emit('page', e.selected); };

const ICONS = { connecting: DtIconRefresh, live: DtIconCheckCircleFilled, stale: DtIconAlertCircle, offline: DtIconWifiOff };
const menuEl = ref(null); // the menu button: Settings returns focus to it when it closes
const onMenuSettings = close => { close(); emit('settings', menuEl.value && (menuEl.value.$el || menuEl.value)); };
const onMenuCommand = close => { close(); emit('command'); };
const onRefresh = () => { if (onRefreshIntent() === 'reconnect') reconnectNow(); else refresh(); };

// Polite line for screen readers: set only when the state or the note changes, never on the 30 s age tick.
const said = ref(''), refreshEl = ref(null);
let prevState = 'connecting';
watch(sayKey, () => { said.value = sayText(prevState); prevState = fresh.value.state; }, { immediate: true });
// When the button goes away while it has focus, focus moves to the open tab instead of the page.
watch(() => fresh.value.needButton, (now, was) => {
  const el = refreshEl.value && (refreshEl.value.$el || refreshEl.value);
  if (was && !now && el && el.contains(document.activeElement)) nextTick(() => document.getElementById(`dt-tab-${ui.page}`)?.focus({ preventScroll: true }));
}, { flush: 'pre' });
</script>

<template>
  <header class="top">
    <h1 class="brand"><span class="brand__mark" aria-hidden="true" /><span class="brand__name">Agents Board</span></h1>
    <div class="navbtns" role="group" aria-label="History">
      <dt-button id="nav-back" kind="muted" importance="clear" size="200" aria-label="Back" title="Back to what you had open" :disabled="!nav.canBack" @click="nav.back()"><template #startIcon><dt-icon-arrow-left size="200" /></template></dt-button>
      <dt-button id="nav-forward" kind="muted" importance="clear" size="200" aria-label="Forward" title="Forward" :disabled="!nav.canForward" @click="nav.forward()"><template #startIcon><dt-icon-arrow-right size="200" /></template></dt-button>
    </div>
    <dt-tab-group class="view-tabs" label="View" size="100" borderless :selected="ui.page" @change="onTabs">
      <template #tabs>
        <dt-tab v-for="[id, name] in PAGES" :key="id" :id="id" :panel-id="id" :title="id === 'archived' ? 'Cards you chose not to move forward with' : undefined">
          {{ name }}
        </dt-tab>
      </template>
    </dt-tab-group>
    <dt-button id="now-btn" kind="muted" importance="clear" size="200" aria-controls="now-panel" :aria-expanded="String(ui.nowOpen)" title="Now: what needs you, what changed" @click="toggleNow">
      <template #startIcon><dt-icon-inbox size="200" /></template><span class="task-label">Now</span>
      <dt-badge v-if="nowQueueCount" type="warning" class="now-count">{{ nowQueueCount }}</dt-badge>
    </dt-button>
    <div class="search">
      <dt-input id="search" :model-value="raw" type="search" size="200" label="Search cards and the log" :show-label="false" placeholder="Search cards and the log ( / )" autocomplete="off" @update:model-value="onSearch">
        <template #startIcon><dt-icon-search size="200" /></template>
      </dt-input>
      <search-results />
    </div>
    <stream-filter />
    <chip-filters />
    <span v-if="ui.page === 'board'" class="groupby__l" aria-hidden="true">Columns</span>
    <dt-button-group v-if="ui.page === 'board'" class="groupby" role="group" aria-label="Columns: Stage or Area">
      <dt-button v-for="[id, name] in GROUPS" :key="id" importance="outlined" size="200" :data-group-by="id" :aria-pressed="String(ui.groupBy === id)" :active="ui.groupBy === id" :title="`Columns: ${name}`" @click="setGroupBy(id)">{{ name }}</dt-button>
    </dt-button-group>
    <columns-menu />
    <span class="top__spacer" />
    <span id="shown" class="shown" aria-live="polite" :data-active="filtering ? '' : null">{{ shown }}</span>
    <div id="fresh" class="fresh" :class="{ 'fresh--warn': fresh.warn }" :data-state="fresh.state">
      <!-- icon plus tooltip: the words show only when something needs you (stale, offline, connecting, a refresh note); the detail lives in the tooltip and the footer -->
      <span id="fresh-status" class="fresh__status" :title="fresh.when ? `${fresh.label}${fresh.when}${fresh.detail ? '\n' + fresh.detail : ''}` : fresh.detail">
        <component :is="ICONS[fresh.state]" class="fresh__ico" size="200" aria-hidden="true" />
        <span id="fresh-text" class="fresh__text" :class="{ 'sr-only': fresh.state === 'live' && !fresh.flash }">{{ fresh.flash ? fresh.flash.text : fresh.label }}</span>
      </span>
      <span id="fresh-say" class="sr-only" role="status" aria-live="polite">{{ said }}</span>
      <!-- aria-disabled, not disabled: a disabled button drops keyboard focus mid-refresh -->
      <dt-button v-if="fresh.needButton" id="refresh-btn" ref="refreshEl" importance="outlined" size="100" class="refresh" :aria-disabled="ui.refreshing ? 'true' : null" @click="onRefresh">
        <template #startIcon><dt-icon-refresh size="200" /></template><span class="refresh__text">{{ fresh.state === 'offline' ? 'Retry' : 'Refresh' }}</span>
      </dt-button>
    </div>
    <dt-dropdown navigation-type="arrow-keys" placement="bottom-end">
      <template #anchor="a">
        <dt-button id="menu-btn" ref="menuEl" kind="muted" importance="clear" size="200" aria-label="Command box and Settings" title="Command box and Settings" :aria-expanded="a['aria-expanded']" :aria-controls="a['aria-controls']" :aria-haspopup="a['aria-haspopup']">
          <template #startIcon><dt-icon-more-horizontal size="200" /></template>
        </dt-button>
      </template>
      <template #list="{ close }">
        <dt-list-item id="command-btn" role="menuitem" navigation-type="arrow-keys" :aria-expanded="String(ui.cmdOpen)" aria-controls="command-bar" @click="onMenuCommand(close)">
          <template #left><dt-icon-terminal size="200" /></template>Command box<template #right><dt-keyboard-shortcut shortcut=":" /></template>
        </dt-list-item>
        <dt-list-item id="settings-btn" role="menuitem" navigation-type="arrow-keys" aria-controls="drawer" :aria-expanded="String(ui.view?.type === 'settings')" :disabled="!settingsReady" @click="onMenuSettings(close)">
          <template #left><dt-icon-settings size="200" /></template>Settings
        </dt-list-item>
      </template>
    </dt-dropdown>
    <dt-tooltip placement="bottom-end">
      <template #anchor>
        <dt-button id="chat-btn" size="200" aria-controls="drawer" :aria-expanded="String(ui.view?.type === 'effort')" :disabled="!effortReady" :title="effortReady ? undefined : 'New effort is not ported yet'" @click="emit('effort', $event.currentTarget)"><template #startIcon><dt-icon-edit size="200" /></template><span class="task-label">New effort</span></dt-button>
      </template>
      <span class="effort-tip">New effort <dt-keyboard-shortcut shortcut="{cmd} + shift + K" inverted /></span>
    </dt-tooltip>
  </header>
</template>
