<script setup>
// One dev card, rendered from a preset's slot choices, with the board's own card chrome and classes (next/src/styles/board.css).
// Fake data only (presets.js).
import { computed } from 'vue';
import { CARD, PRESETS } from '../presets.js';
import DevPrChip from './DevPrChip.vue';
import DevBadge from './DevBadge.vue';

const props = defineProps({ preset: { type: Object, required: true }, card: { type: Object, default: () => CARD } });
const p = computed(() => props.preset), c = computed(() => props.card);

const counts = computed(() => {
  const out = { merged: 0, open: 0, closed: 0 };
  c.value.prs.forEach(pr => { if (pr.state === 'merged') out.merged += 1; else if (pr.state === 'closed') out.closed += 1; else out.open += 1; });
  return out;
});
const chips = computed(() => {
  if (p.value.chips === 'all') return c.value.prs;
  if (p.value.chips === 'rollup') return [];
  const deciding = c.value.prs.find(pr => pr.n === c.value.deciding);
  return deciding ? [deciding] : c.value.prs.slice(0, 1);
});
const more = computed(() => c.value.prs.length - chips.value.length);
const title = computed(() => (p.value.title === 'ask' ? c.value.question : c.value.title));
const ask = computed(() => (p.value.ask === 'need' ? c.value.need : p.value.ask === 'count' ? `${c.value.progress.n} of ${c.value.progress.m} answered` : ''));
const showAgent = computed(() => p.value.footer === 'all');
</script>

<template>
  <article class="card dcard" :class="{ 'dcard--compact': p.compact }" :data-preset="p.id">
    <span v-if="p.marks === 'corner' && c.marks.length" class="dcard__corner" :title="c.marks.join(', ')">!</span>
    <h4 class="card__title"><span class="clamp">{{ title }}</span></h4>
    <div class="card__meta"><span class="stream-tag">{{ c.stream }}</span><span aria-hidden="true">·</span><span class="ref">{{ c.ref }}</span></div>

    <div v-if="p.chips !== 'rollup' && chips.length" class="prs">
      <dev-pr-chip v-for="pr in chips" :key="pr.n" :pr="pr" />
      <span v-if="more > 0" class="dcard__more">+{{ more }}</span>
    </div>
    <p v-else-if="p.chips === 'rollup'" class="dcard__rollup">
      <span v-if="counts.merged">{{ counts.merged }} merged</span>
      <span v-if="counts.open">{{ counts.open }} open</span>
      <span v-if="counts.closed">{{ counts.closed }} closed</span>
    </p>

    <p v-if="ask" class="need">{{ ask }}</p>

    <div class="card__foot">
      <dev-badge :label="c.badge" :tone="p.badge === 'tone' ? c.tone : ''" />
      <span v-if="p.marks === 'all' || p.marks === 'one'" class="stale-mark">{{ c.marks[0] }}</span>
      <span v-if="showAgent" class="agent agent--gone"><span class="agent__dot" aria-hidden="true" />{{ c.agent }}</span>
      <span v-if="p.marks === 'meter'" class="dcard__meter" :title="`${c.progress.n} of ${c.progress.m} answered`">
        <span v-for="i in c.progress.m" :key="i" class="dcard__tick" :class="{ 'dcard__tick--on': i <= c.progress.n }" />
      </span>
      <span v-else-if="p.marks === 'all' || p.marks === 'one'" class="dec-count">{{ c.progress.n }}/{{ c.progress.m }} answered</span>
      <span v-if="p.marks === 'all' || p.marks === 'one'" class="cmt-count" :title="`${c.comments} comments`">▢ <span>{{ c.comments }}</span><span class="sr-only"> comments</span></span>
      <span class="age">{{ c.age }}</span>
    </div>
  </article>
</template>
