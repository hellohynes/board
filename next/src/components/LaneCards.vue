<script setup>
// The cards of one lane in the lane's sort order, as list items. By stream, each group gets a heading row and the cards stop repeating their stream.
// Oldest first says how long each card has waited; the New marker shows until the card is opened.
import { ageMs, ui } from '../store.js';
import { enteredAt, isNewInLane, waitingText } from '../lib/lanesort.js';
import { laneSeen, newBaseline } from '../lib/lanes.js';
import BoardCard from './BoardCard.vue';
import EffortCard from './EffortCard.vue';

defineProps({ groups: { type: Array, required: true }, mode: { type: String, required: true }, showType: { type: Boolean, default: false } });
const emit = defineEmits(['open']);
const entered = c => enteredAt(c, ageMs(c)); // the New marker: when the card got into the lane
const shown = c => { const t = ageMs(c); return Number.isFinite(t) ? t : entered(c); }; // the time on the card, which the sorts also use
</script>

<template>
  <template v-for="g in groups" :key="g.key">
    <li v-if="g.title !== null" class="lane-group"><span role="heading" aria-level="3">{{ g.title }}</span><span class="lane-group__n">{{ g.cards.length }}</span></li>
    <template v-for="c in g.cards" :key="c.id">
      <effort-card v-if="c.isEffort" :card="c" :waiting="mode === 'oldest' ? waitingText(shown(c), ui.now) : ''" :is-new="isNewInLane(c, entered(c), laneSeen, newBaseline())" @open="emit('open', $event)" />
      <board-card
        v-else :card="c" :show-stream="mode !== 'stream'" :show-type="showType"
        :waiting="mode === 'oldest' ? waitingText(shown(c), ui.now) : ''" :is-new="isNewInLane(c, entered(c), laneSeen, newBaseline())"
        @open="emit('open', $event)"
      />
    </template>
  </template>
</template>
