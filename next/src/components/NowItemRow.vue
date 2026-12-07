<script setup>
// One item row in the Now panel, shared by the sections and by an expanded topic group.
// A row with a task opens that card's drawer; the row actions set the item's own state.
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconArrowUpRight, DtIconBell, DtIconCheck, DtIconClose, DtIconEye, DtIconInbox, DtIconPause, DtIconSparkle } from '@dialpad/dialtone-icons/vue';
import { rel } from '../store.js';
import { SOURCE_LABEL } from '../lib/items.js';
import { openCard, releaseItems, setItemState } from '../lib/drawer.js';

defineProps({ item: { type: Object, required: true } });

const MARKS = { decision: DtIconBell, inbox: DtIconInbox, event: DtIconSparkle };
const mark = source => MARKS[source] || DtIconSparkle;
const when = at => { const t = Date.parse(at || ''); return isNaN(t) ? '' : rel(t); };
</script>

<template>
  <li class="now__row" :data-state="item.state" :data-priority="item.priority">
    <span class="now__mark" :title="SOURCE_LABEL[item.source] || item.source" aria-hidden="true"><component :is="mark(item.source)" size="200" /></span>
    <div class="now__main">
      <button v-if="item.taskId" type="button" class="now__brief" @click="openCard(item.taskId)">{{ item.brief || item.title }}</button>
      <span v-else class="now__brief">{{ item.brief || item.title }}</span>
      <p class="now__why" :data-kind="item.topic && item.topic.kind">{{ item.why }}</p>
      <div class="now__foot">
        <p class="now__meta">
          <time v-if="when(item.at)" :datetime="item.at">{{ when(item.at) }}</time>
          <span class="now__source">{{ SOURCE_LABEL[item.source] || item.source }}</span>
        </p>
        <div class="now__actions">
          <dt-button v-if="item.taskId" importance="clear" kind="muted" size="100" :aria-label="'Open: ' + item.title" title="Open the card" @click="openCard(item.taskId)">
            <template #startIcon><dt-icon-arrow-up-right size="200" /></template>
          </dt-button>
          <dt-button v-if="item.state === 'new'" importance="clear" kind="muted" size="100" :aria-label="'Release: ' + item.title" title="Release from the queue" @click="releaseItems([item.id])">
            <template #startIcon><dt-icon-check size="200" /></template>
          </dt-button>
          <dt-button v-if="item.state !== 'parked' && item.state !== 'paused'" importance="clear" kind="muted" size="100" :aria-label="'Park: ' + item.title" title="Park" @click="setItemState(item.id, 'parked')">
            <template #startIcon><dt-icon-pause size="200" /></template>
          </dt-button>
          <dt-button v-else importance="clear" kind="muted" size="100" :aria-label="'Unpark: ' + item.title" title="Unpark" @click="setItemState(item.id, 'new')">
            <template #startIcon><dt-icon-eye size="200" /></template>
          </dt-button>
          <dt-button importance="clear" kind="muted" size="100" :aria-label="'Dismiss: ' + item.title" title="Dismiss" @click="setItemState(item.id, 'dismissed')">
            <template #startIcon><dt-icon-close size="200" /></template>
          </dt-button>
        </div>
      </div>
    </div>
  </li>
</template>
