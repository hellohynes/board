<script setup>
// One effort as a card: its title, area and short code, the count of its items by state (the badge), and the item that put it in this column.
// Under the counts sit the PR chips of its open items (same chip as an item card). The items themselves are in the drawer. The menu has what a person can do to the effort (park, close, archive, merge, tag, History).
import { computed } from 'vue';
import { DtBox } from '@dialpad/dialtone-vue';
import { cardById, rel, ageMs, prsOf, ui } from '../store.js';
import { canMove, drag, dragEnd, dragLeave, dragOver, dragStart, drop } from '../lib/dragmerge.js';
import { MAX_EFFORT_PRS, effortPrs } from '../lib/effortcards.js';
import Hl from './Hl.vue';
import PrChip from './PrChip.vue';
import StatusBadge from './StatusBadge.vue';
import CardMenu from './drawer/CardMenu.vue';

const props = defineProps({ card: { type: Object, required: true }, waiting: { type: String, default: '' }, isNew: { type: Boolean, default: false } });
const emit = defineEmits(['open']);
const driver = computed(() => (props.card.driverItemId ? cardById.value[props.card.driverItemId] : null));
const t = computed(() => ageMs(props.card));
// The open PRs among its items, so a person can tell which PR the card is about: three at most, the rest behind +N (the drawer lists them).
const prs = computed(() => effortPrs(props.card, cardById.value, prsOf));
const shownPrs = computed(() => prs.value.slice(0, MAX_EFFORT_PRS));
const morePrs = computed(() => prs.value.length - shownPrs.value.length);
// In the Waiting column the card is already waiting on the person, so the 'Awaiting you' badge says nothing new: show which items wait instead (titles, three at most; the drawer has the rest).
const inWaiting = computed(() => props.card.col === 'waiting');
const MAX_WAITING_ITEMS = 4;
const waitingItems = computed(() => (inWaiting.value ? [...(props.card.itemIds || []), ...(props.card.sections || []).flatMap((x) => x.itemIds || [])].map((id) => cardById.value[id]).filter((c) => c && (c.col === 'waiting' || c.status === 'Awaiting you')) : []));
const shownWaiting = computed(() => waitingItems.value.slice(0, MAX_WAITING_ITEMS));
const moreWaiting = computed(() => waitingItems.value.length - shownWaiting.value.length);
const showBadge = computed(() => !(inWaiting.value && props.card.status === 'Awaiting you'));
</script>

<template>
  <li>
    <dt-box as="article" class="card card--effort" :data-id="card.id" :data-effort="card.effortId" position="relative" surface="primary-opaque" border-color="default" border-width="100"
      draggable="true" @dragstart="dragStart(card, $event)" @dragend="dragEnd" @dragover="dragOver(card, $event)" @dragleave="dragLeave(card)" @drop="drop(card, $event)"
      :class="{ 'card--drop': drag.over === card.id, 'card--target': canMove(card.id), 'card--dragging': drag.id === card.id, 'card--selected': ui.sel === card.id }">
      <span class="card__menu"><card-menu :card="card.menuCard" effort-only @history="emit('open', card.id)" /></span>
      <div class="card__head">
        <h3 class="card__title">
          <button class="card__open" type="button" :data-open="card.id" @click="emit('open', card.id)"><span class="clamp"><hl :text="card.title" /></span></button>
        </h3>
        <div class="card__meta">
          <span v-if="card.area" class="effort__area" :title="`Area: ${card.area}`"><hl :text="card.area" /></span>
          <span v-if="card.area && card.code" aria-hidden="true">·</span>
          <span v-if="card.code" class="effort__code" :title="`Short code: quote it to an agent as re: ${card.code}`"><hl :text="card.code" /></span>
        </div>
        <ul v-if="card.tags && card.tags.length" class="card__tags" aria-label="Tags"><li v-for="g in card.tags" :key="g" class="card__tag" :data-tag="g">{{ g }}</li></ul>
      </div>
      <div class="card__body">
        <ul class="effort__counts" :aria-label="`Items: ${card.badge || 'none'}`">
          <li v-for="b in card.badges" :key="b.key" class="effort__count" :data-count="b.key"><strong>{{ b.n }}</strong> {{ b.label }}</li>
          <li v-if="!(card.badges || []).length" class="effort__count effort__count--none">No open items</li>
        </ul>
        <div v-if="prs.length" class="prs" data-effort-prs>
          <pr-chip v-for="p in shownPrs" :key="`${p.repo}#${p.n}`" :pr="p" />
          <button v-if="morePrs > 0" type="button" class="prs__more" :title="`${morePrs} more in the drawer`" @click="emit('open', card.id)">+{{ morePrs }}</button>
        </div>
        <p v-if="driver && card.col !== 'idle'" class="card__line effort__driver" :title="driver.title"><hl :text="driver.title" /></p>
        <ul v-if="shownWaiting.length" class="effort__waiting" data-effort-waiting aria-label="Waiting on you">
          <li v-for="w in shownWaiting" :key="w.id" class="effort__waiting-item" :title="w.title"><span class="clamp"><hl :text="w.title" /></span></li>
          <li v-if="moreWaiting > 0" class="effort__waiting-more">+{{ moreWaiting }} more in the drawer</li>
        </ul>
        <div class="card__row">
          <span v-if="isNew" class="new-mark">New</span>
          <span class="age" :data-ts="t || ''"><hl :text="waiting || (t ? rel(t) : '')" /></span>
          <div v-if="showBadge" class="card__row-right"><status-badge :status="card.status" /></div>
        </div>
      </div>
    </dt-box>
  </li>
</template>
