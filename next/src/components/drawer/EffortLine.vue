<script setup>
// The line under a card's title that says where the card lives and where it stands: "In effort: <name>" (a link back to the effort's drawer)
// and the card's own column ("Waiting on you", "Needs changes", ...). A card on no effort shows only its column; the No effort yet row places it.
import { computed } from 'vue';
import { effortCardById, stages } from '../../store.js';
import { openEffort } from '../../lib/drawer.js';

const props = defineProps({ card: { type: Object, required: true } });
const effort = computed(() => (props.card.effortId ? effortCardById.value[props.card.effortId] || null : null));
const col = computed(() => props.card.ownCol || props.card.col);
const where = computed(() => (props.card.archived ? 'Archived' : col.value === 'paused' ? 'Paused' : col.value === 'hold' ? 'On hold' : (stages.value.find(s => s.id === col.value) || {}).title || col.value));
</script>

<template>
  <p class="effort-line" data-effort-line>
    <span v-if="effort" class="effort-line__in">In effort: <button type="button" class="effort-line__back" :data-back-effort="effort.id" :title="`Back to ${effort.title}: every item in it, with its status`" @click="openEffort(effort.id)">{{ effort.title }}</button></span>
    <span v-if="effort" class="effort-line__sep" aria-hidden="true">·</span>
    <span class="effort-line__col" data-item-col>This item: <strong>{{ where }}</strong></span>
  </p>
</template>
