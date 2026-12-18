<script setup>
// One column: a header button (always reachable by Tab; Enter or Space opens or closes it), a sort control, the cards, and a resize handle on its right edge.
// A closed column is a narrow strip with its count, and a dot when cards are inside; it renders no cards, so Tab cannot reach into it. A stage of kind done folds cards older than 24 hours into "Done, earlier".
// The stage's id keys the cards, the saved open/closed state, the widths and the saved sort; its kind drives the behavior (done folds).
// Order is the lane's own sort (lib/lanesort.js), newest first by default.
import { computed } from 'vue';
import { DtCollapsible, DtSelectMenu } from '@dialpad/dialtone-vue';
import { DtIconChevronDown } from '@dialpad/dialtone-icons/vue';
import { laneCards, ageMs, colOpen, colWidth, columnOf, filtering, server, stageChipOf, streamById, toggleCol, ui, visible } from '../store.js';
import { SORTS, enteredAt, sortLane } from '../lib/lanesort.js';
import { setSort, sortOf } from '../lib/lanes.js';
import { laneShowsType } from '../lib/effortcards.js';
import { orderByStage } from '../lib/areaview.js';
import { isWaitingOnYou } from '../lib/stages.js';
import LaneCards from './LaneCards.vue';
import Hl from './Hl.vue';
import ColumnHandle from './ColumnHandle.vue';

const props = defineProps({ col: { type: Object, required: true } });
const emit = defineEmits(['open']);

const open = computed(() => colOpen(props.col));
const mode = computed(() => sortOf(props.col.id));
const byArea = computed(() => props.col.kind === 'area'); // the Area view: tasks run by stage, then newest first, and each card says its stage
const list = computed(() => laneCards.value.filter(c => columnOf(c) === props.col.id && visible(c)));
// Cards that need you: the card queue's rows, plus any card whose own state says it needs a decision.
const mine = computed(() => new Set((server.value.cardQueue || []).map(r => r.cardId)));
const needsMe = c => mine.value.has(c.id) || isWaitingOnYou(c);
// The sorts use the time the card shows, so the order always matches the age labels.
const shownAt = c => { const t = ageMs(c); return Number.isFinite(t) ? t : enteredAt(c, null); };
const sorted = ls => sortLane(ls, mode.value, { at: shownAt, needsMe, streamName: id => (streamById.value[id] || {}).name });
const groups = computed(() => (byArea.value ? [{ key: '', title: null, cards: orderByStage(list.value, c => stageChipOf(c).kind, shownAt) }] : sorted(list.value)));
// Blocked holds Decide and Do cards (the ones that need a decision); a lane that holds only one of them does not repeat it on every card.
const showType = computed(() => laneShowsType(list.value));
const split = computed(() => {
  if (props.col.kind !== 'done') return null;
  const cutoff = Date.now() - 864e5, recent = list.value.filter(c => { const t = ageMs(c); return isNaN(t) || !t || t >= cutoff; });
  return { recent: sorted(recent), older: sorted(list.value.filter(c => !recent.includes(c))), nOlder: list.value.length - recent.length, nRecent: recent.length };
});
const empty = computed(() => (filtering.value ? 'No matches' : 'Nothing here.'));
const label = computed(() => `${props.col.title}, ${list.value.length} ${list.value.length === 1 ? 'card' : 'cards'}`);
</script>

<template>
  <section class="col" :class="{ 'is-collapsed': !open }" :id="`col-${col.id}`" :data-col="col.id" :style="open ? { '--w': colWidth(col.id) + 'px' } : null" :aria-label="col.title">
    <h2 class="col__h">
      <button class="col__head" type="button" :data-col-toggle="col.id" :aria-expanded="open" :aria-controls="open ? `col-${col.id}-cards` : undefined" :aria-label="label" @click="toggleCol(col)">
        <span class="col__mark" :style="{ background: col.color }" aria-hidden="true" />
        <span class="col__title">{{ col.title }}</span>
        <span class="count" aria-hidden="true">{{ list.length }}</span>
        <span v-if="!open && list.length" class="dot" aria-hidden="true" />
        <span class="chev" aria-hidden="true"><dt-icon-chevron-down size="200" /></span>
      </button>
    </h2>
    <template v-if="open">
      <div v-if="!byArea" class="col__tools">
        <dt-select-menu class="col__sort" :model-value="mode" :options="SORTS" :label="`Sort ${col.title}`" :show-label="false" size="100" :data-sort="col.id" @update:model-value="v => setSort(col.id, v)" />
      </div>
      <ul v-if="!split" :id="`col-${col.id}-cards`" class="col__cards">
        <lane-cards :groups="groups" :mode="byArea ? 'newest' : mode" :show-type="showType" @open="emit('open', $event)" />
        <li v-if="!list.length" class="empty"><hl :text="empty" /></li>
      </ul>
      <ul v-else :id="`col-${col.id}-cards`" class="col__cards">
        <lane-cards :groups="split.recent" :mode="mode" @open="emit('open', $event)" />
        <li v-if="!split.nRecent && !split.nOlder" class="empty"><hl :text="empty" /></li>
        <li v-if="split.nOlder" class="earlier">
          <dt-collapsible :open="ui.earlierOpen" :anchor-text="`Done, earlier ${split.nOlder}`" @update:open="ui.earlierOpen = $event">
            <template #content>
              <ul class="earlier__list"><lane-cards :groups="split.older" :mode="mode" @open="emit('open', $event)" /></ul>
            </template>
          </dt-collapsible>
        </li>
      </ul>
      <column-handle :col="col" />
    </template>
  </section>
</template>
