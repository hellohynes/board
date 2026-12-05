<script setup>
// One column: a header button (always reachable by Tab; Enter or Space opens or closes it), the cards, and a resize handle on its right edge.
// A closed column renders no cards, so Tab cannot reach into it. A stage of kind done folds cards older than 24 hours into "Done, earlier".
// The stage's id keys the cards, the saved open/closed state and the widths; its kind drives the behavior (waiting sorts oldest first, done folds).
import { computed } from 'vue';
import { DtCollapsible } from '@dialpad/dialtone-vue';
import { DtIconChevronDown } from '@dialpad/dialtone-icons/vue';
import { activeCards, ageMs, colOpen, colWidth, filtering, toggleCol, ui, visible } from '../store.js';
import BoardCard from './BoardCard.vue';
import Hl from './Hl.vue';
import ColumnHandle from './ColumnHandle.vue';

const props = defineProps({ col: { type: Object, required: true } });
const emit = defineEmits(['open']);

const open = computed(() => colOpen(props.col));
// Same order on every push when the cards did not change: ties break by id, and live agent cards follow the hand cards in id order
// (the server lists them in terminal order, which shifts). A DOM move of a focused card would drop keyboard focus.
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const cards = computed(() => {
  const list = activeCards.value.filter(c => c.col === props.col.id && visible(c));
  if (props.col.kind !== 'waiting') return list.filter(c => c.auto !== 'agent').concat(list.filter(c => c.auto === 'agent').sort(byId));
  const big = c => { const t = ageMs(c); return isNaN(t) || !t ? Infinity : t; };
  // oldest first: the one waiting longest is on top; compared, not subtracted, because Infinity - Infinity is NaN
  return list.slice().sort((a, b) => { const x = big(a), y = big(b); return x === y ? byId(a, b) : x < y ? -1 : 1; });
});
const split = computed(() => {
  if (props.col.kind !== 'done') return null;
  const cutoff = Date.now() - 864e5, newest = cards.value.slice().sort((a, b) => (ageMs(b) || 0) - (ageMs(a) || 0));
  const recent = newest.filter(c => { const t = ageMs(c); return isNaN(t) || !t || t >= cutoff; });
  return { recent, older: newest.filter(c => !recent.includes(c)) };
});
const empty = computed(() => (filtering.value ? 'No matches' : 'Nothing here.'));
const label = computed(() => `${props.col.title}, ${cards.value.length} ${cards.value.length === 1 ? 'card' : 'cards'}`);
</script>

<template>
  <section class="col" :class="{ 'is-collapsed': !open }" :id="`col-${col.id}`" :data-col="col.id" :style="open ? { '--w': colWidth(col.id) + 'px' } : null" :aria-label="col.title">
    <h2 class="col__h">
      <button class="col__head" type="button" :data-col-toggle="col.id" :aria-expanded="open" :aria-controls="open ? `col-${col.id}-cards` : undefined" :aria-label="label" @click="toggleCol(col)">
        <span class="col__mark" :style="{ background: col.color }" aria-hidden="true" />
        <span class="col__title">{{ col.title }}</span>
        <span class="count" aria-hidden="true">{{ cards.length }}</span>
        <span class="chev" aria-hidden="true"><dt-icon-chevron-down size="200" /></span>
      </button>
    </h2>
    <template v-if="open">
      <ul v-if="!split" :id="`col-${col.id}-cards`" class="col__cards">
        <board-card v-for="c in cards" :key="c.id" :card="c" @open="emit('open', $event)" />
        <li v-if="!cards.length" class="empty"><hl :text="empty" /></li>
      </ul>
      <ul v-else :id="`col-${col.id}-cards`" class="col__cards">
        <board-card v-for="c in split.recent" :key="c.id" :card="c" @open="emit('open', $event)" />
        <li v-if="!split.recent.length && !split.older.length" class="empty"><hl :text="empty" /></li>
        <li v-if="split.older.length" class="earlier">
          <dt-collapsible :open="ui.earlierOpen" :anchor-text="`Done, earlier ${split.older.length}`" @update:open="ui.earlierOpen = $event">
            <template #content>
              <ul class="earlier__list"><board-card v-for="c in split.older" :key="c.id" :card="c" @open="emit('open', $event)" /></ul>
            </template>
          </dt-collapsible>
        </li>
      </ul>
      <column-handle :col="col" />
    </template>
  </section>
</template>
