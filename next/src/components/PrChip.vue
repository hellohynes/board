<script setup>
// A pull request chip: number, a dot colored by state, and the checks result. No Dialtone component is a link-shaped state chip
// (DtBadge is reserved for the card's one state badge), so this is custom and built from Dialtone tokens.
import { computed } from 'vue';
import { DtLink } from '@dialpad/dialtone-vue';
import Hl from './Hl.vue';

const props = defineProps({ pr: { type: Object, required: true }, long: { type: Boolean, default: false } });
const checks = computed(() => {
  const k = props.pr.checks;
  if (!k) return null;
  const t = k.fail ? ['fail', '✕', `${k.fail} failing`] : k.pending ? ['pending', '…', `${k.pending} running`] : k.pass ? ['pass', '✓', `${k.pass} passing`] : null;
  if (!t) return null;
  return { kind: t[0], glyph: t[1], text: t[2], title: `Checks: ${t[2]}${k.pass && t[0] !== 'pass' ? `, ${k.pass} passing` : ''}` };
});
const title = computed(() => (props.pr.url ? `${props.pr.repo || ''} #${props.pr.n} · ${props.pr.state}` : props.pr.state));
</script>

<template>
  <dt-link v-if="pr.url" tone="unstyled" :underline="false" class="pr" :class="`pr--${pr.state}`" :href="pr.url" target="_blank" rel="noopener noreferrer" :title="title">
    <hl :text="`#${pr.n}${long ? ' ' + pr.state : ''}`" /><span v-if="checks" class="pr__checks" :class="`pr__checks--${checks.kind}`" :title="checks.title" :aria-label="`checks ${checks.text}`">{{ checks.glyph }}</span><span class="sr-only"><hl :text="' ' + pr.state" /></span>
  </dt-link>
  <span v-else class="pr" :class="`pr--${pr.state}`" :title="title">
    <hl :text="`#${pr.n}${long ? ' ' + pr.state : ''}`" /><span v-if="checks" class="pr__checks" :class="`pr__checks--${checks.kind}`" :title="checks.title" :aria-label="`checks ${checks.text}`">{{ checks.glyph }}</span><span class="sr-only"><hl :text="' ' + pr.state" /></span>
  </span>
</template>
