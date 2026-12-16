<script setup>
// The top of the Now panel: the headline and one sentence of summary, written by the server (lib/briefing/writer.mjs) from the cards that wait on
// you. The sentence carries numbered citations, in order of appearance; each links to its card. While the server writes, both lines scramble
// (ScrambleText) and the citation numbers stay put (hidden, their room kept) until the text settles. Without a written note the template headline
// shows and the panel is never blank.
import { computed, reactive, ref } from 'vue';
import { citationNumbers } from '../../lib/scramble.js';
import ScrambleText from './ScrambleText.vue';

const props = defineProps({
  headline: { type: String, default: '' }, // the written headline, else the template one
  segments: { type: Array, default: () => [] }, // [{ t, cites }]: empty when nothing is written
  titles: { type: Object, default: () => ({}) }, // card id -> title, for the citation's tooltip
  writing: { type: Boolean, default: false }, // a run is going now (not merely queued)
});
const emit = defineEmits(['open']);
const numbers = computed(() => citationNumbers(props.segments));
const total = computed(() => props.segments.reduce((n, s) => n + s.t.length, 0));
const offsets = computed(() => props.segments.map((_, i) => props.segments.slice(0, i).reduce((n, s) => n + s.t.length, 0)));

// While any piece is cycling or resolving each line keeps its height exactly (a fixed height, clipped), so nothing below it moves; citations stay hidden until all settle.
const phases = reactive({});
const busy = computed(() => Object.values(phases).some(p => p !== 'still'));
const head = ref(null), sum = ref(null);
const locked = reactive({ head: 0, sum: 0 });
function onPhase(key, p) {
  const was = busy.value;
  phases[key] = p;
  if (!was && busy.value) { locked.head = head.value ? head.value.getBoundingClientRect().height : 0; locked.sum = sum.value ? sum.value.getBoundingClientRect().height : 0; }
  if (was && !busy.value) { locked.head = 0; locked.sum = 0; }
}
const href = id => `#card=${encodeURIComponent(id)}`;
</script>

<template>
  <div class="briefing__written" :aria-busy="writing ? 'true' : null">
    <p ref="head" class="briefing__headline" :style="locked.head ? { height: `${locked.head}px`, overflow: 'hidden' } : null"><scramble-text :text="headline" :writing="writing" :total="headline.length" @phase="p => onPhase('h', p)" /></p>
    <p v-if="segments.length" ref="sum" class="briefing__summary" :style="locked.sum ? { height: `${locked.sum}px`, overflow: 'hidden' } : null">
      <template v-for="(s, i) in segments" :key="i">
        <scramble-text :text="s.t" :writing="writing" :offset="offsets[i]" :total="total" @phase="p => onPhase(`s${i}`, p)" /><template v-for="id in s.cites" :key="id"><a class="briefing__cite" :class="{ 'briefing__cite--wait': busy }" :href="href(id)" :title="titles[id] || null" :aria-hidden="busy ? 'true' : null" :tabindex="busy ? -1 : null" @click.prevent="emit('open', id)">{{ numbers.get(id) }}</a></template>
      </template>
    </p>
  </div>
</template>
