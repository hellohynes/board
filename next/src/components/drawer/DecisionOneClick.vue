<script setup>
// A one-click plan card ("Here is a plan, should I go ahead?"): the single question's options are real buttons, the agent's recommendation first and primary,
// plus "Change it…" which opens a note box. A click sends at once through the normal send path (lib/oneclickSend.js); there is no Send answers step and no confirm dialog.
// For 8 seconds after a click a "Sent" line offers "Change this answer" (the server has already delivered it, so there is nothing to retract).
import { computed, ref } from 'vue';
import { DtButton, DtInput } from '@dialpad/dialtone-vue';
import { decItems, decUi } from '../../lib/forms.js';
import { CHANGE_LABEL, changeAnswer, oneClickAnswer, oneClickOf } from '../../lib/oneclick.js';
import { changeSentAnswer, oneClickUi, sendOneClick } from '../../lib/oneclickSend.js';
import Markdown from './Markdown.vue';
import DecisionBlock from './DecisionBlock.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const view = computed(() => oneClickOf(decItems(props.card)));
const item = computed(() => (view.value ? view.value.item : null));
const sent = computed(() => oneClickUi.sent[props.card.id] || null);
const earlier = computed(() => (item.value && decUi.reopen[`${props.card.id}/${item.value.id}`] ? ((props.card.decision.rounds || {}).current || {})[item.value.id] || null : null));
const changing = ref(false), note = ref(''), warn = ref('');
function choose(b) {
  const a = oneClickAnswer(item.value, b.id);
  if (a) sendOneClick(props.card, item.value, a, b.label);
}
function sendChange() {
  const a = changeAnswer(item.value, note.value);
  if (!a) { warn.value = 'Write what should change first.'; return; }
  sendOneClick(props.card, item.value, a, 'Change it');
  changing.value = false; note.value = ''; warn.value = '';
}
</script>

<template>
  <section class="dec-oneclick" aria-labelledby="dec-oneclick-h">
    <h3 id="dec-oneclick-h"><hl text="Your answer" /></h3>
    <p v-if="sent" class="dec-oneclick__sent" role="status">
      <span>Sent: <strong><hl :text="sent.label" /></strong>.</span>
      <dt-button link type="button" @click="changeSentAnswer(card)">Change this answer</dt-button>
    </p>
    <template v-else-if="item">
      <p class="dec-oneclick__q"><strong><hl :text="item.title" /></strong></p>
      <markdown :text="item.question" />
      <decision-block v-for="(b, k) in item.blocks" :key="k" :block="b" />
      <p v-if="earlier" class="dec-earlier"><span>Your earlier answer: <strong><hl :text="earlier.text" /></strong><template v-if="earlier.note"> (note: <hl :text="earlier.note" />)</template>.</span></p>
      <div class="dec-oneclick__btns" role="group" :aria-label="item.title">
        <dt-button v-for="b in view.buttons" :key="b.id" type="button" :importance="b.primary ? 'primary' : 'outlined'" :data-oneclick="b.id" @click="choose(b)"><hl :text="b.label" /></dt-button>
        <dt-button type="button" importance="outlined" :aria-expanded="String(changing)" aria-controls="dec-oneclick-change" data-oneclick-change @click="changing = !changing">{{ CHANGE_LABEL }}</dt-button>
      </div>
      <div v-if="changing" id="dec-oneclick-change" class="dec-oneclick__change">
        <dt-input v-model="note" type="textarea" rows="3" maxlength="4000" label="What should change?" placeholder="Tell the agent what you want instead" @input="warn = ''" />
        <p v-if="warn" class="send-status send-status--warn" role="status">{{ warn }}</p>
        <dt-button type="button" data-oneclick-send-note @click="sendChange">Send</dt-button>
      </div>
    </template>
  </section>
</template>
