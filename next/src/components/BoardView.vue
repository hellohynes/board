<script setup>
// The board's columns come from the server's stages (editable in Settings), ordered by sort; COLS is the fallback when it sends none. A column you hid in the Columns menu is not drawn.
// Paused and On hold are not stages: they appear after them only while something is in them, closed by default, and Resume or Bring back lives in the drawer's Status menu.
import { HOLD_COL, PAUSED_COL, holdCount, pausedCount, shownStages } from '../store.js';
import BoardColumn from './BoardColumn.vue';

const emit = defineEmits(['open']);
</script>

<template>
  <main id="board" class="board" aria-label="Board">
    <board-column v-for="col in shownStages" :key="col.id" :col="col" @open="emit('open', $event)" />
    <board-column v-if="pausedCount" :key="PAUSED_COL.id" :col="PAUSED_COL" @open="emit('open', $event)" />
    <board-column v-if="holdCount" :key="HOLD_COL.id" :col="HOLD_COL" @open="emit('open', $event)" />
  </main>
</template>
