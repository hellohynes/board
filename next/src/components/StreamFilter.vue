<script setup>
// Stream filter: a split button that opens a list of checkboxes. Arrow keys move through Clear and the checkboxes, Space toggles
// (native), Tab or a click outside closes (DtPopover), Escape closes and returns focus to the button.
import { computed, ref } from 'vue';
import { DtButton, DtCheckbox, DtPopover, DtSplitButton } from '@dialpad/dialtone-vue';
import { DtIconChevronUp, DtIconChevronDown } from '@dialpad/dialtone-icons/vue';
import { activeCards, sameStream, server, streamById, ui } from '../store.js';
import { allTags } from '../lib/model.js';
import { isWaitingOnYou } from '../lib/stages.js';

const open = ref(false);
const list = ref(null);
const selected = computed(() => Object.keys(ui.streams));
const tagsOn = computed(() => Object.keys(ui.tags));
const toggleTag = (t, on) => { if (on) ui.tags[t] = true; else delete ui.tags[t]; };
const label = computed(() => (tagsOn.value.length && selected.value.length === 0 ? `Tag: ${tagsOn.value.join(', ')}` : selected.value.length === 0 ? 'All streams' : selected.value.length === 1 ? (streamById.value[selected.value[0]] || { name: selected.value[0] }).name : `${selected.value.length} streams`));
const labelTitle = computed(() => (selected.value.length > 1 ? selected.value.map(id => (streamById.value[id] || { name: id }).name).join(', ') : undefined));
// paused or done streams with no cards would only add noise to the filter; a selected one always stays
const streams = computed(() => server.value.board.streams
  .filter(s => ui.streams[s.id] || !/^(paused|done)$/.test(s.status || '') || activeCards.value.some(c => sameStream(c.stream, s.id)))
  .sort((x, y) => x.name.localeCompare(y.name))
  .map(s => {
    const mine = activeCards.value.filter(c => sameStream(c.stream, s.id));
    return { id: s.id, name: s.name, open: mine.filter(c => c.col !== 'done').length, waits: mine.some(isWaitingOnYou) };
  }));

const toggle = (id, on) => { if (on) ui.streams[id] = true; else delete ui.streams[id]; };
const clear = () => { Object.keys(ui.streams).forEach(k => delete ui.streams[k]); Object.keys(ui.tags).forEach(k => delete ui.tags[k]); list.value?.querySelector('input')?.focus(); };
function arrows(e) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const items = [...list.value.querySelectorAll('input[type="checkbox"]')];
  const i = items.indexOf(document.activeElement);
  let n;
  if (e.key === 'Home') n = 0; else if (e.key === 'End') n = items.length - 1;
  else if (e.key === 'ArrowDown') n = i < 0 ? 0 : Math.min(items.length - 1, i + 1); else n = i < 0 ? items.length - 1 : Math.max(0, i - 1);
  e.preventDefault(); items[n]?.focus();
}
</script>

<template>
  <div class="sfilter">
    <dt-popover :open="open" placement="bottom-start" padding="none" :modal="false" initial-focus-element="first" content-class="sfilter-pop" aria-label="Streams" @update:open="open = $event">
      <template #anchor>
        <dt-split-button importance="outlined" kind="muted" size="200" end-aria-label="Choose streams" end-tooltip-text="Choose streams" @start-clicked="open = !open" @end-clicked="open = !open">
          <span class="sfilter__label" :title="labelTitle">{{ label }}</span>
          <template #endIcon><dt-icon-chevron-up v-if="open" size="200" /><dt-icon-chevron-down v-else size="200" /></template>
        </dt-split-button>
      </template>
      <template #content>
        <div ref="list" @keydown="arrows">
          <div class="sfilter-pop__head"><span>Streams</span><dt-button importance="clear" kind="muted" size="100" :disabled="!selected.length && !tagsOn.length" @click="clear">Clear</dt-button></div>
          <div class="sfilter-list">
            <dt-checkbox v-for="s in streams" :key="s.id" class="sfilter-row" :model-value="!!ui.streams[s.id]" :value="s.id" @update:model-value="toggle(s.id, $event)">
              <span class="sfilter-row__name">{{ s.name }}</span><span class="sr-only">, {{ s.open }} open{{ s.waits ? ', waiting on you' : '' }}</span>
              <span class="dot" :class="{ on: s.waits }" aria-hidden="true" /><span class="sfilter-row__n" aria-hidden="true">{{ s.open }}</span>
            </dt-checkbox>
          </div>
          <template v-if="allTags.length">
            <div class="sfilter-pop__head"><span>Tags</span></div>
            <div class="sfilter-list" data-tag-filter>
              <dt-checkbox v-for="t in allTags" :key="t" class="sfilter-row" :model-value="!!ui.tags[t]" :value="t" @update:model-value="toggleTag(t, $event)"><span class="sfilter-row__name">{{ t }}</span></dt-checkbox>
            </div>
          </template>
        </div>
      </template>
    </dt-popover>
  </div>
</template>
