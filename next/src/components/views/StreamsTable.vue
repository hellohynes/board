<script setup>
// One semantic table per group. Dialtone Vue has no table component, so this uses Dialtone's d-table class.
// The scroller is a focusable named region so a keyboard user can scroll it when the window is narrow.
import StreamRow from './StreamRow.vue';

defineProps({ label: { type: String, required: true }, streams: { type: Array, required: true } });
const emit = defineEmits(['show', 'chat']);
const HEAD = ['Stream', 'Waiting on', 'Status', 'Now', 'Next', 'Upcoming', 'Updated'];
const COLS = ['stream', 'wait', 'status', 'now', 'next', 'up', 'date'];
</script>

<template>
  <div class="stbl-wrap" role="region" tabindex="0" :aria-label="`${label} table`">
    <table class="d-table stbl">
      <caption class="sr-only">{{ label }}</caption>
      <colgroup><col v-for="c in COLS" :key="c" :class="`scol scol--${c}`"></colgroup>
      <thead><tr><th v-for="h in HEAD" :key="h" scope="col">{{ h }}</th></tr></thead>
      <tbody>
        <stream-row v-for="s in streams" :key="s.id" :stream="s" @show="id => emit('show', id)" @chat="(id, el) => emit('chat', id, el)" />
      </tbody>
    </table>
  </div>
</template>
