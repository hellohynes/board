<script setup>
// A decision card: the short summary, what was already sent, the questions, then the background and the plan, and the sticky footer. The pinned answered row is in the drawer head (CardDrawer).
import { computed } from 'vue';
import { DtProgressBar } from '@dialpad/dialtone-vue';
import { decProgress } from '../../store.js';
import { decCount, formFolded } from '../../lib/forms.js';
import Markdown from './Markdown.vue';
import DecisionContext from './DecisionContext.vue';
import DecisionFoot from './DecisionFoot.vue';
import DecisionAnswered from './DecisionAnswered.vue';
import DecisionForm from './DecisionForm.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const dec = computed(() => props.card.decision);
const p = computed(() => decProgress(props.card));
// The pinned count in the head says the same thing while the form shows, so the sent-progress bar appears only when it does not (folded).
const pinned = computed(() => decCount(props.card).m > 0 && !formFolded(props.card));
const pct = computed(() => (p.value.total ? Math.round(p.value.n / p.value.total * 100) : 0));
</script>

<template>
  <p v-if="card.colFrom && !card.respond" class="muted col-from"><span class="auto-mark">auto</span> <hl :text="`Column set from: ${card.colFrom}`" /></p>
  <div v-if="!pinned" class="dec-meter">
    <dt-progress-bar :value="pct" size="300" kind="positive" aria-label="Answered" :aria-valuetext="`${p.n} of ${p.total} answered`" />
    <span class="dec-meter__t"><hl :text="`${p.n}/${p.total} answered`" /></span>
  </div>
  <section v-if="dec.summary"><h3><hl text="In short" /></h3><markdown :text="dec.summary" headings /></section>
  <decision-answered :card="card" />
  <section><h3><hl :text="dec.items.length > 1 ? 'Your answers' : 'Your answer'" /></h3><decision-form :card="card" /></section>
  <decision-context :card="card" part="background" />
  <decision-context :card="card" part="plan" />
  <decision-foot :card="card" />
</template>
