<script setup>
// The pinned answered row of a decision card, in the sticky drawer head: "n of m answered" (a polite live region, so it speaks when the number changes, not on every keystroke)
// and a jump link per question. A jump scrolls the question below the head and moves focus to its first control. It leaves with the form while "Answer again" is closed.
import { computed } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { decCount, formFolded } from '../../lib/forms.js';

const props = defineProps({ card: { type: Object, required: true } });
const dec = computed(() => props.card.decision);
const cnt = computed(() => decCount(props.card));
const show = computed(() => cnt.value.m > 0 && !formFolded(props.card));
const jumps = computed(() => {
  let num = 0;
  return dec.value.items.length < 2 ? [] : dec.value.items.map(it => {
    const optional = (dec.value.optionalIds || []).includes(it.id);
    const label = optional ? 'Notes' : String(++num);
    return { id: it.id, label, full: (optional ? 'Optional notes: ' : `Question ${num}: `) + it.title };
  });
});

// Scroll the question below the pinned head, then focus its first control (the picked option if there is one).
function jump(id) {
  const fs = document.querySelector(`#decision-form fieldset[data-dec="${CSS.escape(id)}"]`), body = document.getElementById('drawer-body');
  if (!fs || !body) return;
  const head = body.querySelector('.drawer__head');
  body.scrollTop += fs.getBoundingClientRect().top - body.getBoundingClientRect().top - (head ? head.offsetHeight : 0) - 8;
  let f = fs.querySelector('input:checked') || fs.querySelector('input, textarea');
  if (!f) { fs.tabIndex = -1; f = fs; }
  f.focus({ preventScroll: true });
}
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
