<script setup>
// What to do with a card nothing is happening on: no open question, no worker running, no chief reply pending.
// These buttons live only here, never on the card face. Go and Proceed send the chief a comment to start the next effort; Research asks it to look first; Archive drops the card.
import { computed, ref } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { workerStatus, ui } from '../../store.js';
import { setArchived, toast } from '../../lib/drawer.js';
import { sendComment } from '../../lib/forms.js';
import { decisionKind } from '../../lib/openask.js';
import { workerStrip } from '../../lib/workerstatus.js';

const props = defineProps({ card: { type: Object, required: true } });
const kind = computed(() => decisionKind(props.card));
const working = computed(() => { const s = workerStrip(workerStatus.value[props.card.id], ui.now); return !!s && s.rows.some(r => r.state === 'working'); });
const show = computed(() => !!kind.value && !working.value);
const WORDS = { Go: 'Go: start this.', Proceed: 'Go: carry on with this.', Research: 'Research this first and report back on the card.' };
const sent = ref('');
function send(word) {
  const warn = sendComment(props.card, WORDS[word]);
  if (warn) { toast(warn); return; }
  sent.value = word;
  toast(`Sent to the chief: ${word}.`);
}
</script>

<template>
  <section v-if="show" class="idle-actions" aria-label="Nothing is happening on this card" data-idle-actions>
    <p class="idle-actions__text"><strong>Nothing is happening on this card.</strong> Start the next effort, research it first, or archive it.</p>
    <p class="idle-actions__row">
      <dt-button v-for="w in (kind === 'todo' ? ['Go'] : ['Proceed', 'Research'])" :key="w" size="200" importance="outlined" kind="muted" :data-decide-go="w" :disabled="!!sent" @click="send(w)">{{ sent === w ? `${w} sent` : w }}</dt-button>
      <dt-button size="200" importance="outlined" kind="muted" data-decide-archive @click="setArchived(card.id, true)">Archive</dt-button>
    </p>
  </section>
</template>
