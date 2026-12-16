<script setup>
// One row of the ranked list under the pinned top. The whole row is a button: picking it makes
// that item the top (the top is pinned, so it never moves by itself).
import { computed } from 'vue';
import { prsOf, ui } from '../store.js';
import { waited, windowLabel } from '../lib/brief.js';
import { clock } from '../lib/clock.js';
import { rowPrLabel } from '../lib/effortcards.js';

const props = defineProps({ row: { type: Object, required: true } });
defineEmits(['pick']);

const title = computed(() => (props.row.card && props.row.card.title) || props.row.title || 'Untitled');
const effort = computed(() => (props.row.effort && props.row.effort.name) || 'Other');
// A branch item the live PR check could not verify says when the ledger last knew it.
const asOf = computed(() => (props.row.asOf ? 'as of ' + clock(props.row.asOf) : ''));
// The PR number, when the row stands for a card with an open PR and its title does not already say it.
const pr = computed(() => rowPrLabel(props.row, prsOf));
const wait = computed(() => {
  const t = Date.parse(props.row.waitingSince || '');
  return Number.isNaN(t) ? '' : waited(Math.max(0, ui.now - t));
});
</script>

<template>
  <li class="now__rank">
    <button type="button" class="now__rank-b" @click="$emit('pick', row.id)">
      <span class="now__rank-title">{{ title }}</span>
      <span class="now__rank-meta">
        <span class="now__chip now__chip--window" :data-window="row.effectiveWindow">{{ windowLabel(row.effectiveWindow, row.carriedOver) }}</span>
        <span v-if="row.review" class="now__chip now__chip--review">Review</span>
        <span class="now__rank-effort">{{ effort }}</span>
        <span v-if="pr" class="now__rank-pr" data-rank-pr>{{ pr }}</span>
        <span v-if="wait" class="now__rank-wait">{{ wait }}</span>
        <span v-if="asOf" class="now__rank-wait">{{ asOf }}</span>
      </span>
    </button>
  </li>
</template>
