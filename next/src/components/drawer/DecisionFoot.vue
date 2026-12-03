<script setup>
// The sticky footer of a decision card: Send answers, the answered count, and the send or draft status line.
// It is a sibling right after the form's section (a sticky element cannot pin before its container's top is on screen), tied to the form by id.
import { computed } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { draftLine, hasDecDraft } from '../../lib/draftsSync.js';
import { decCount, decUi, formFolded } from '../../lib/forms.js';
import SendLine from './SendLine.vue';

const props = defineProps({ card: { type: Object, required: true } });
const cnt = computed(() => decCount(props.card));
const send = computed(() => decUi.send[props.card.id] || { text: '', warn: false });
const line = draftLine(computed(() => hasDecDraft(props.card.id)), computed(() => send.value.text), computed(() => send.value.warn));
</script>

<template>
  <div v-if="!formFolded(card)" id="dec-foot" class="dec-foot">
    <div class="send-row">
      <dt-button type="submit" form="decision-form">Send answers</dt-button>
      <span v-if="cnt.m" id="dec-foot-count" class="dec-count">{{ cnt.n }} of {{ cnt.m }} answered</span>
      <send-line :text="line.text" :warn="line.warn" />
    </div>
  </div>
</template>
