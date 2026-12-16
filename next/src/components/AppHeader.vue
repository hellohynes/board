<script setup>
// The header: brand, view tabs, search, stream filter, then (right) card count, freshness indicator, waiting count, Settings, New effort.
import { computed, nextTick, ref, watch } from 'vue';
import { DtBadge, DtButton, DtInput, DtKeyboardShortcut, DtTab, DtTabGroup, DtTooltip } from '@dialpad/dialtone-vue';
import { DtIconAlertCircle, DtIconCheckCircleFilled, DtIconEdit, DtIconInbox, DtIconRefresh, DtIconSearch, DtIconSettings, DtIconWifiOff } from '@dialpad/dialtone-icons/vue';
import { laneCards, filtering, nowQueueCount, reconnectNow, shownCount, toggleNow, ui } from '../store.js';
import { refresh } from '../lib/refresh.js';
import { fresh, onRefreshIntent, sayKey, sayText } from '../lib/fresh.js';
import StreamFilter from './StreamFilter.vue';
import SearchResults from './SearchResults.vue';
import '../styles/header.css';

defineProps({ settingsReady: { type: Boolean, default: false }, effortReady: { type: Boolean, default: false } });
const emit = defineEmits(['page', 'settings', 'effort', 'command']);
const raw = ref('');
const onSearch = v => { raw.value = v; ui.q = String(v).trim().toLowerCase(); };

const shown = computed(() => {
  const all = laneCards.value.length;
  return filtering.value ? `Showing ${shownCount.value} of ${all} cards` : `${all} cards`;
});

const PAGES = [['board', 'Board'], ['efforts', 'Efforts'], ['organize', 'Organize'], ['streams', 'Streams'], ['archived', 'Archived']];
// DtTabGroup: manual activation (arrows move focus and wrap, Home/End, Enter or Space open the focused tab), roving tabindex.
const onTabs = e => { if (e.selected && e.selected !== ui.page) emit('page', e.selected); };

const ICONS = { connecting: DtIconRefresh, live: DtIconCheckCircleFilled, stale: DtIconAlertCircle, offline: DtIconWifiOff };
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
    <span class="top__spacer" />
    <span id="shown" class="shown" aria-live="polite" :data-active="filtering ? '' : null">{{ shown }}</span>
    <div id="fresh" class="fresh" :class="{ 'fresh--warn': fresh.warn }" :data-state="fresh.state">
      <span id="fresh-status" class="fresh__status" :title="fresh.detail">
        <component :is="ICONS[fresh.state]" class="fresh__ico" size="200" aria-hidden="true" />
        <span id="fresh-text" class="fresh__text">{{ fresh.flash ? fresh.flash.text : fresh.label }}<span v-if="!fresh.flash" class="fresh__when">{{ fresh.when }}</span></span>
      </span>
      <span id="fresh-say" class="sr-only" role="status" aria-live="polite">{{ said }}</span>
      <!-- aria-disabled, not disabled: a disabled button drops keyboard focus mid-refresh -->
      <dt-button v-if="fresh.needButton" id="refresh-btn" ref="refreshEl" importance="outlined" size="100" class="refresh" :aria-disabled="ui.refreshing ? 'true' : null" @click="onRefresh">
        <template #startIcon><dt-icon-refresh size="200" /></template><span class="refresh__text">{{ fresh.state === 'offline' ? 'Retry' : 'Refresh' }}</span>
      </dt-button>
    </div>
    <span class="waiting-count"><dt-badge type="warning" aria-live="polite"><span id="waiting-count">{{ nowQueueCount }}</span><span class="wc-word">&nbsp;waiting</span></dt-badge></span>
    <dt-button id="command-btn" kind="muted" importance="clear" size="200" aria-label="Command box" :aria-expanded="String(ui.cmdOpen)" aria-controls="command-bar" title="Command box (press :)" @click="emit('command')">Command</dt-button>
    <dt-button id="settings-btn" kind="muted" importance="clear" size="200" aria-label="Settings" aria-controls="drawer" :aria-expanded="String(ui.view?.type === 'settings')" :disabled="!settingsReady" :title="settingsReady ? undefined : 'Settings are not ported yet'" @click="emit('settings', $event.currentTarget)"><template #startIcon><dt-icon-settings size="200" /></template></dt-button>
    <dt-tooltip placement="bottom-end">
      <template #anchor>
        <dt-button id="chat-btn" size="200" aria-controls="drawer" :aria-expanded="String(ui.view?.type === 'effort')" :disabled="!effortReady" :title="effortReady ? undefined : 'New effort is not ported yet'" @click="emit('effort', $event.currentTarget)"><template #startIcon><dt-icon-edit size="200" /></template><span class="task-label">New effort</span></dt-button>
      </template>
      <span class="effort-tip">New effort <dt-keyboard-shortcut shortcut="{cmd} + shift + K" inverted /></span>
    </dt-tooltip>
  </header>
</template>
