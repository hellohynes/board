<script setup>
// Streams: one table row per stream (from the memory stream files, merged by the server). Streams with cards waiting on you come first,
// then the most stale file. Paused and Done are collapsed groups; their open state is kept while the page is open.
import { computed } from 'vue';
import { DtButton, DtCollapsible } from '@dialpad/dialtone-vue';
import { activeCards, server, ui } from '../../store.js';
import { sGroups, sOpen } from '../../lib/views/state.js';
import { isWaitingOnYou } from '../../lib/stages.js';
import StreamsTable from './StreamsTable.vue';
import './streams.css';

const emit = defineEmits(['chat']);

const waiting = computed(() => { const n = {}; activeCards.value.forEach(c => { if (isWaitingOnYou(c)) n[c.stream] = (n[c.stream] || 0) + 1; }); return n; });
const order = (a, b) => ((waiting.value[b.id] > 0) - (waiting.value[a.id] > 0)) || ((b.staleDays || 0) - (a.staleDays || 0)) || a.name.localeCompare(b.name);
const list = computed(() => server.value.board.streams.slice().sort(order));
const groups = computed(() => ({
  live: list.value.filter(s => s.status !== 'paused' && s.status !== 'done'),
  paused: list.value.filter(s => s.status === 'paused'),
  done: list.value.filter(s => s.status === 'done'),
}));
const allOpen = computed(() => list.value.length > 0 && list.value.every(s => sOpen[s.id]));
const toggleAll = () => { const on = !allOpen.value; list.value.forEach(s => { sOpen[s.id] = on; }); };
// "Show on board": filter to this one stream and go back to the board
const show = id => { ui.streams = { [id]: true }; ui.page = 'board'; };
const GROUPS = [['paused', 'Paused'], ['done', 'Done']];
</script>

<template>
  <main id="streams" class="streams" aria-label="Streams">
    <div v-if="list.length" class="sbar">
      <dt-button importance="clear" kind="muted" size="100" data-sall @click="toggleAll">{{ allOpen ? 'Collapse all' : 'Expand all' }}</dt-button>
    </div>
    <div class="sgroup sgroup--live">
      <h2 class="sgroup__head">Active and blocked <span class="count">{{ groups.live.length }}</span></h2>
      <streams-table v-if="groups.live.length" label="Active and blocked streams" :streams="groups.live" @show="show" @chat="(id, el) => emit('chat', id, el)" />
      <p v-else class="empty">No active streams.</p>
    </div>
    <template v-for="[key, title] in GROUPS" :key="key">
      <dt-collapsible v-if="groups[key].length" class="sgroup" :data-sgroup="key" :open="sGroups[key]" :anchor-text="`${title} ${groups[key].length}`" @update:open="sGroups[key] = $event">
        <template #content>
          <streams-table :label="`${title} streams`" :streams="groups[key]" @show="show" @chat="(id, el) => emit('chat', id, el)" />
        </template>
      </dt-collapsible>
    </template>
  </main>
</template>
