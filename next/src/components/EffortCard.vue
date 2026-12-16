<script setup>
// One effort as a card: its title, area and short code, the count of its items by state (the badge), and the item that put it in this column.
// The items themselves are in the drawer. The menu has what a person can do to the effort (park, close, archive, merge, tag, History).
import { computed } from 'vue';
import { DtBox } from '@dialpad/dialtone-vue';
import { cardById, rel, ageMs, ui } from '../store.js';
import { drag, dragEnd, dragLeave, dragOver, dragStart, drop } from '../lib/dragmerge.js';
import Hl from './Hl.vue';
import StatusBadge from './StatusBadge.vue';
import CardMenu from './drawer/CardMenu.vue';

const props = defineProps({ card: { type: Object, required: true }, waiting: { type: String, default: '' }, isNew: { type: Boolean, default: false } });
const emit = defineEmits(['open']);
const driver = computed(() => (props.card.driverItemId ? cardById.value[props.card.driverItemId] : null));
const t = computed(() => ageMs(props.card));
</script>

<template>
  <li>
    <dt-box as="article" class="card card--effort" :data-id="card.id" :data-effort="card.effortId" position="relative" surface="primary-opaque" border-color="default" border-width="100"
      draggable="true" @dragstart="dragStart(card, $event)" @dragend="dragEnd" @dragover="dragOver(card, $event)" @dragleave="dragLeave(card)" @drop="drop(card, $event)"
      :class="{ 'card--drop': drag.over === card.id, 'card--dragging': drag.id === card.id, 'card--selected': ui.sel === card.id }">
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
        <p v-if="driver && card.col !== 'idle'" class="card__line effort__driver" :title="driver.title"><hl :text="driver.title" /></p>
        <div class="card__row">
          <span v-if="isNew" class="new-mark">New</span>
          <span class="age" :data-ts="t || ''"><hl :text="waiting || (t ? rel(t) : '')" /></span>
          <div class="card__row-right"><status-badge :status="card.status" /></div>
        </div>
      </div>
    </dt-box>
  </li>
</template>
