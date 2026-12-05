<script setup>
// The board's columns come from the server's stages (editable in Settings), ordered by sort; COLS is the fallback when it sends none.
// Paused is not a stage: it appears after them only while something is paused, closed by default, and Resume lives in the drawer.
import { PAUSED_COL, pausedCount, stages } from '../store.js';
import BoardColumn from './BoardColumn.vue';

const emit = defineEmits(['open']);
</script>

<template>
  <main id="board" class="board" aria-label="Board">
    <board-column v-for="col in stages" :key="col.id" :col="col" @open="emit('open', $event)" />
    <board-column v-if="pausedCount" :key="PAUSED_COL.id" :col="PAUSED_COL" @open="emit('open', $event)" />
  </main>
</template>
