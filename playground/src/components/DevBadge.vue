<script setup>
// The board's one-badge idea: the state label, or the five-tone version. Same Dialtone classes as StatusBadge.
import { computed } from 'vue';
import { BADGE } from '../presets.js';

const props = defineProps({ label: { type: String, required: true }, tone: { type: String, default: '' } });
const kind = computed(() => BADGE[props.label] || '');
const TONE_KIND = { 'Needs you': 'warning', Moving: 'info', Risk: 'critical', Ready: 'positive', Rest: '' };
const shown = computed(() => (props.tone ? props.tone : props.label));
const cls = computed(() => {
  const k = props.tone ? TONE_KIND[props.tone] : kind.value;
  return k === 'magenta' ? 'd-badge' : k ? `d-badge d-badge--${k}` : 'd-badge';
});
</script>

<template>
  <span :class="cls" data-qa="dt-badge"><span class="d-badge__label">{{ shown }}</span></span>
</template>
