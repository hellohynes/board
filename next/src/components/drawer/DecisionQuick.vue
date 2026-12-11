<script setup>
// The pinned answered row of a decision card, in the sticky drawer head: "n of m answered" (a polite live region, so it speaks when the number changes, not on every keystroke)
// and a jump link per open question. A jump scrolls the question below the head and moves focus to its first control. It counts only the open questions and leaves when none is open.
import { computed } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { decCount, decItems, jumpToQuestion as jump } from '../../lib/forms.js';
import { oneClickOf } from '../../lib/oneclick.js';

const props = defineProps({ card: { type: Object, required: true } });
const dec = computed(() => props.card.decision);
const items = computed(() => decItems(props.card));
const cnt = computed(() => decCount(props.card));
const show = computed(() => cnt.value.m > 0 && !oneClickOf(items.value)); // a one-click plan card has no count to keep
const jumps = computed(() => {
  let num = 0;
  return items.value.length < 2 ? [] : items.value.map(it => {
    const optional = (dec.value.optionalIds || []).includes(it.id);
    const own = /^\s*(\d+)[.)]/.exec(it.title); // keep the number the question carries, so a jump link matches its heading after others left for History
    const label = optional ? 'Notes' : own ? own[1] : String(++num);
    return { id: it.id, label, full: (optional ? 'Optional notes: ' : `Question ${label}: `) + it.title };
  });
});
</script>

<template>
  <div v-if="show" id="dec-quick" class="drawer__quick">
    <span id="dec-quick-count" class="dec-count" role="status" aria-live="polite">{{ cnt.n }} of {{ cnt.m }} answered</span>
    <div v-if="jumps.length" class="dec-jump" role="group" aria-label="Jump to a question">
      <dt-button v-for="j in jumps" :id="'jump-' + j.id" :key="j.id" :href="'#q-' + j.id" importance="clear" kind="muted" size="100" :aria-label="j.full + (cnt.done[j.id] ? ', answered' : '')" @click.prevent="jump(j.id)">
        {{ j.label }}<span v-if="cnt.done[j.id]" class="dec-jump__done" aria-hidden="true">✓</span>
      </dt-button>
    </div>
  </div>
</template>
