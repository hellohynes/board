<script setup>
// A pull request chip: GitHub's state icon (open, merged, closed or draft), the number, and the checks result.
// No Dialtone component is a link-shaped state chip (DtBadge is reserved for the card's one state badge), so this is custom and built from Dialtone tokens.
// The icons are GitHub's octicons (MIT), inlined so the chip does not depend on another icon package.
import { computed } from 'vue';
import { DtLink } from '@dialpad/dialtone-vue';
import Hl from './Hl.vue';

const props = defineProps({ pr: { type: Object, required: true }, long: { type: Boolean, default: false } });
const ICONS = {
  open: 'M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z',
  merged: 'M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0 0 .005V3.25Z',
  closed: 'M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 5.5a.75.75 0 0 1 .75.75v3.378a2.251 2.251 0 1 1-1.5 0V7.25a.75.75 0 0 1 .75-.75Zm-2.03-5.273a.75.75 0 0 1 1.06 0l.97.97.97-.97a.748.748 0 0 1 1.265.332.75.75 0 0 1-.205.729l-.97.97.97.97a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018l-.97-.97-.97.97a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734l.97-.97-.97-.97a.75.75 0 0 1 0-1.06ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z',
  draft: 'M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 14a2.25 2.25 0 1 1 0-4.5 2.25 2.25 0 0 1 0 4.5ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM14 7.5a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Zm0-4.25a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Z',
};
const stateIcon = computed(() => (props.pr.draft ? 'draft' : ['merged', 'closed'].includes(props.pr.state) ? props.pr.state : 'open'));
const checks = computed(() => {
  const k = props.pr.checks;
  if (!k) return null;
  const t = k.fail ? ['fail', '✕', `${k.fail} failing`] : k.pending ? ['pending', '…', `${k.pending} running`] : k.pass ? ['pass', '✓', `${k.pass} passing`] : null;
  if (!t) return null;
  return { kind: t[0], glyph: t[1], text: t[2], title: `Checks: ${t[2]}${k.pass && t[0] !== 'pass' ? `, ${k.pass} passing` : ''}` };
});
const title = computed(() => (props.pr.url ? `${props.pr.repo || ''} #${props.pr.n} · ${props.pr.draft ? 'draft' : props.pr.state}` : (props.pr.draft ? 'draft' : props.pr.state)));
</script>

<template>
  <dt-link v-if="pr.url" tone="unstyled" :underline="false" class="pr" :class="[`pr--${pr.state}`, { 'pr--draft': pr.draft }]" :href="pr.url" target="_blank" rel="noopener noreferrer" :title="title">
    <svg class="pr__state" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path :d="ICONS[stateIcon]" fill="currentColor" /></svg><hl :text="`#${pr.n}${long ? ' ' + pr.state : ''}`" /><span v-if="checks" class="pr__checks" :class="`pr__checks--${checks.kind}`" :title="checks.title" :aria-label="`checks ${checks.text}`">{{ checks.glyph }}</span><span class="sr-only"><hl :text="' ' + pr.state" /></span>
  </dt-link>
  <span v-else class="pr" :class="[`pr--${pr.state}`, { 'pr--draft': pr.draft }]" :title="title">
    <svg class="pr__state" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path :d="ICONS[stateIcon]" fill="currentColor" /></svg><hl :text="`#${pr.n}${long ? ' ' + pr.state : ''}`" /><span v-if="checks" class="pr__checks" :class="`pr__checks--${checks.kind}`" :title="checks.title" :aria-label="`checks ${checks.text}`">{{ checks.glyph }}</span><span class="sr-only"><hl :text="' ' + pr.state" /></span>
  </span>
</template>
