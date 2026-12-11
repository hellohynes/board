<script setup>
// The card-level blocks of a decision, as two parts below the questions. "background" is what the plan proposes (evidence, markdown, code, a link whose file could not be copied):
// each is a Dialtone collapsible that starts open, because it is what the questions are about. "plan" is a link whose file the server copied into the card: the full text,
// one collapsible each, closed until opened. The open state is kept for the session (decUi), so a state push never flips one.
import { computed } from 'vue';
import { DtCollapsible } from '@dialpad/dialtone-vue';
import { decUi } from '../../lib/forms.js';
import CollapseAnchor from './CollapseAnchor.vue';
import DecisionBlock from './DecisionBlock.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true }, part: { type: String, required: true } });
const isPlan = b => b.type === 'link' && !!b.snapshot;
// Keep each block's position in the card's list so its key never changes when the other part gains or loses one.
const shown = computed(() => props.card.decision.blocks.map((b, i) => ({ b, i })).filter(x => isPlan(x.b) === (props.part === 'plan')));
const label = b => b.title || b.label || b.filename || (b.type === 'evidence' ? 'Evidence' : 'Details');
const key = (b, i) => `${props.card.id}|${i}|${label(b)}`;
const isOpen = (b, i) => decUi.ctx[key(b, i)] ?? props.part !== 'plan';
const toggle = (b, i) => { decUi.ctx[key(b, i)] = !isOpen(b, i); };
</script>

<template>
  <section v-if="shown.length" :class="['dec-ctxs', `dec-ctxs--${part}`]" :aria-label="part === 'plan' ? 'Plan' : 'Background'">
    <h3 v-if="part === 'plan'"><hl text="Plan" /></h3>
    <dt-collapsible v-for="x in shown" :key="key(x.b, x.i)" class="dec-ctx" :open="isOpen(x.b, x.i)" :anchor-text="label(x.b)" anchor-class="dec-ctx__anchor" content-class="dec-ctx__body">
      <template #anchor="{ attrs }"><collapse-anchor :attrs="attrs" :open="isOpen(x.b, x.i)" :label="label(x.b)" @toggle="toggle(x.b, x.i)" /></template>
      <template #content><decision-block :block="x.b" bare /></template>
    </dt-collapsible>
  </section>
</template>
