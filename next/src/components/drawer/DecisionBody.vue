<script setup>
// A decision card: the short summary, the delivery status of what was sent, the open questions, then the background and the plan, the sticky footer, and History (every answer sent, read-only).
// The pinned answered row is in the drawer head (CardDrawer).
import { computed } from 'vue';
import { DtProgressBar } from '@dialpad/dialtone-vue';
import { decProgress } from '../../store.js';
import { decCount, decItems } from '../../lib/forms.js';
import { oneClickOf } from '../../lib/oneclick.js';
import { oneClickUi } from '../../lib/oneclickSend.js';
import DecisionOneClick from './DecisionOneClick.vue';
import Markdown from './Markdown.vue';
import DecisionContext from './DecisionContext.vue';
import DecisionFoot from './DecisionFoot.vue';
import DecisionAnswered from './DecisionAnswered.vue';
import DecisionForm from './DecisionForm.vue';
import DecisionHistory from './DecisionHistory.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const dec = computed(() => props.card.decision);
const p = computed(() => decProgress(props.card));
// The pinned count in the head says the same thing while questions are open, so the sent-progress bar appears only when none is.
const pinned = computed(() => decCount(props.card).m > 0);
// A plan card with one flagged question shows buttons instead of the form; the "Sent" notice keeps the view for a few seconds after the click.
const oneClick = computed(() => !!oneClickOf(decItems(props.card)) || !!oneClickUi.sent[props.card.id]);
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
  <decision-one-click v-if="oneClick" :card="card" />
  <section v-else><h3><hl :text="dec.items.length > 1 ? 'Your answers' : 'Your answer'" /></h3><decision-form :card="card" /></section>
  <decision-context :card="card" part="background" />
  <decision-context :card="card" part="plan" />
  <decision-foot :card="card" />
  <decision-history :card="card" />
</template>
