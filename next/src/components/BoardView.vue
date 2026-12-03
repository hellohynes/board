<script setup>
import { COLS } from '../lib/columns.js';
import BoardColumn from './BoardColumn.vue';

const emit = defineEmits(['open']);
</script>

<template>
  <main id="board" class="board" aria-label="Board">
    <board-column v-for="col in COLS" :key="col.id" :col="col" @open="emit('open', $event)" />
  </main>
</template>
