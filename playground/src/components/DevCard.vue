<script setup>
// One dev card, rendered from a preset's slot choices. Fake data only (presets.js).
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
const showMarks = mark => p.value.marks === 'all' || (p.value.marks === 'one' && mark === 'one');
</script>

<template>
  <article class="dcard" :class="{ 'dcard--compact': p.compact }" :data-preset="p.id">
    <span v-if="p.marks === 'corner' && c.marks.length" class="dcard__corner" :title="c.marks.join(', ')">!</span>
    <h4 class="dcard__title">{{ title }}</h4>
    <p class="dcard__meta"><span>{{ c.stream }}</span><span aria-hidden="true">·</span><span class="dcard__ref">{{ c.ref }}</span></p>

    <div v-if="p.chips !== 'rollup' && chips.length" class="dcard__prs">
      <dev-pr-chip v-for="pr in chips" :key="pr.n" :pr="pr" />
      <span v-if="more > 0" class="dcard__more">+{{ more }}</span>
    </div>
    <p v-else-if="p.chips === 'rollup'" class="dcard__rollup">
      <span v-if="counts.merged">{{ counts.merged }} merged</span>
      <span v-if="counts.open">{{ counts.open }} open</span>
      <span v-if="counts.closed">{{ counts.closed }} closed</span>
    </p>

    <p v-if="ask" class="dcard__ask">{{ ask }}</p>

    <div class="dcard__foot">
      <dev-badge :label="c.badge" :tone="p.badge === 'tone' ? c.tone : ''" />
      <span v-if="showMarks('one') && p.marks !== 'corner'" class="dcard__mark">{{ c.marks[0] }}</span>
      <span v-if="showAgent" class="dcard__agent"><span class="dcard__dot" aria-hidden="true" />{{ c.agent }}</span>
      <span v-if="p.marks === 'meter'" class="dcard__meter" :title="`${c.progress.n} of ${c.progress.m} answered`">
        <span v-for="i in c.progress.m" :key="i" class="dcard__tick" :class="{ 'dcard__tick--on': i <= c.progress.n }" />
      </span>
      <span v-if="p.marks === 'all' || p.marks === 'one'" class="dcard__count" :title="`${c.comments} comments`">▢ {{ c.comments }}</span>
      <span class="dcard__age">{{ c.age }}</span>
    </div>
  </article>
</template>
