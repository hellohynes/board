<script setup>
// The card-level blocks of a decision (links, evidence, markdown, code) fold into one Dialtone collapsible each, closed by default, so the questions come first.
// "What is waiting on you" stays open above them. The open state is kept for the session (decUi), so a state push never closes one.
import { DtCollapsible } from '@dialpad/dialtone-vue';
import { decUi } from '../../lib/forms.js';
import CollapseAnchor from './CollapseAnchor.vue';
import DecisionBlock from './DecisionBlock.vue';

const props = defineProps({ card: { type: Object, required: true } });
const label = b => b.title || b.label || b.filename || (b.type === 'evidence' ? 'Evidence' : 'Details');
const key = (b, i) => `${props.card.id}|${i}|${label(b)}`;
const toggle = k => { decUi.ctx[k] = !decUi.ctx[k]; };
</script>

<template>
  <section class="dec-ctxs" aria-label="Background">
    <dt-collapsible v-for="(b, i) in card.decision.blocks" :key="key(b, i)" class="dec-ctx" :open="!!decUi.ctx[key(b, i)]" :anchor-text="label(b)" anchor-class="dec-ctx__anchor" content-class="dec-ctx__body">
      <template #anchor="{ attrs }"><collapse-anchor :attrs="attrs" :open="!!decUi.ctx[key(b, i)]" :label="label(b)" @toggle="toggle(key(b, i))" /></template>
      <template #content><decision-block :block="b" bare /></template>
    </dt-collapsible>
  </section>
</template>
