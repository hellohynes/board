<script setup>
// Matches from the event log under the search box. The columns narrow to matching cards as you type; this adds the log,
// which the cards cannot show (an event on a card that has since gone, a stream's history, a decision made weeks ago).
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { cardById, ui } from '../store.js';
import { openCard } from '../lib/drawer.js';
import { clock } from '../lib/clock.js';
import Hl from './Hl.vue';

const events = ref([]), open = ref(false), busy = ref(false), box = ref(null);
let timer = 0, seq = 0;
watch(() => ui.q, q => {
  clearTimeout(timer);
  const text = String(q || '').trim();
  if (text.length < 2) { events.value = []; open.value = false; return; }
  timer = setTimeout(async () => {
    const mine = ++seq; busy.value = true;
    try {
      const r = await fetch('/api/search?q=' + encodeURIComponent(text) + '&limit=8'), j = await r.json();
      if (mine === seq) { events.value = (j.events || []).map(e => ({ ...e, snippet: String(e.snippet || '').replace(/\[([^\]]*)\]/g, '$1') })); open.value = true; }
    } catch { if (mine === seq) events.value = []; }
    finally { if (mine === seq) busy.value = false; }
  }, 250);
}, { immediate: true });
const title = e => (cardById.value[e.taskId] || {}).title || e.taskId || e.streamId || '';
const count = computed(() => events.value.length);
function pick(e) { if (e.taskId && cardById.value[e.taskId]) openCard(e.taskId); open.value = false; }
function onKey(e) { if (e.key === 'Escape') open.value = false; }
function onDown(e) { if (box.value && !box.value.contains(e.target) && !document.querySelector('.search')?.contains(e.target)) open.value = false; }
onMounted(() => { document.addEventListener('keydown', onKey); document.addEventListener('pointerdown', onDown); });
onBeforeUnmount(() => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); clearTimeout(timer); });
</script>

<template>
  <div v-if="open" ref="box" class="search-results" aria-label="Log matches">
    <p class="search-results__h"><span>Log</span><span>{{ busy ? '…' : count }}</span></p>
    <ul v-if="events.length" class="search-results__list">
      <li v-for="(e, i) in events" :key="e.seq || i">
        <button type="button" class="search-results__item" :disabled="!e.taskId || !cardById[e.taskId]" @click="pick(e)">
          <span class="search-results__meta"><span>{{ clock(e.at) }}</span><span v-if="title(e)" class="search-results__title">{{ title(e) }}</span></span>
          <span class="search-results__text"><hl :text="e.snippet" /></span>
        </button>
      </li>
    </ul>
    <p v-else-if="!busy" class="search-results__none">No log matches.</p>
  </div>
</template>
