<script setup>
// What the board knows about the answers sent for this decision: Answered, Partly answered, not delivered, or from an earlier version of the card,
// with each answer, any files, a note when it was sent more than once, and the sends still in flight.
import { computed } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { inboxAll } from '../../store.js';
import { retry } from '../../lib/forms.js';
import { stamp } from '../../lib/clock.js';
import Markdown from './Markdown.vue';
import AttItems from './AttItems.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const dec = computed(() => props.card.decision);
const sends = computed(() => (dec.value.answered && dec.value.answered.sends) || []);
const last = computed(() => sends.value[sends.value.length - 1]);
// sends that went out from this page and have not come back as delivered
const pending = computed(() => inboxAll('answer').filter(r => r.cardId === props.card.id && r.answers && r.status !== 'sent'));
// Titles of the questions that still have no answer for this version of the page (the server lists them in decision.open).
const left = computed(() => (dec.value.open || []).map(id => { const it = dec.value.items.find(x => x.id === id); return it ? it.title : id; }));
const failed = computed(() => last.value && last.value.delivery && last.value.delivery.status === 'failed');
const stale = computed(() => last.value && last.value.counts === false && !failed.value);
const show = computed(() => !!last.value || pending.value.length > 0);
const sent = computed(() => (last.value ? 'Sent ' + stamp(last.value.at) + '. ' : ''));
const head = computed(() => (!last.value ? 'Sending your answer' : failed.value ? 'Your answer was not delivered' : stale.value ? 'Earlier answers, before this card was asked again' : left.value.length ? 'Partly answered' : 'Answered, with the chief'));
const note = computed(() => {
  if (!last.value) return '';
  if (failed.value) return sent.value + 'Delivery failed and it is saved in the inbox. Send it again below.';
  if (stale.value) return sent.value + 'They were for an earlier version of this card, so they do not count for it. Answer below.';
  if (left.value.length) return sent.value + 'Still open: ' + left.value.join('; ') + '. The card stays in Waiting on you until every question has an answer.';
  return sent.value + 'The chief has it. This card goes away when the chief closes it.';
});
const open = computed(() => last.value && (failed.value || stale.value || left.value.length));
const itemOf = a => dec.value.items.find(x => x.id === a.id) || { title: a.id, options: [] };
function answerText(it, a) {
  const lab = id => { const o = (it.options || []).find(x => x.id === id); return o ? o.label : id; };
  return a.option != null ? lab(a.option) : a.options ? a.options.map(lab).join(', ') : a.value != null ? (a.value ? 'Yes' : 'No') : a.text || '';
}
</script>

<template>
  <section v-if="show" id="dec-answered" class="dec-answered" :class="{ 'dec-answered--open': open }" aria-labelledby="dec-answered-h">
    <h3 id="dec-answered-h"><hl :text="head" /></h3>
    <template v-if="last">
      <p class="muted"><hl :text="note" /></p>
      <dl class="facts dec-answers">
        <template v-for="a in last.answers" :key="a.id">
          <dt><hl :text="itemOf(a).title" /></dt>
          <dd><markdown v-if="a.text" :text="a.text" /><strong v-else><hl :text="answerText(itemOf(a), a)" /></strong><markdown v-if="a.note" :text="a.note" /></dd>
        </template>
      </dl>
      <att-items v-if="last.files && last.files.length" :files="last.files" />
      <p v-if="sends.length > 1" class="send-status send-status--warn">You have sent this card {{ sends.length }} times. Every send is in the inbox; the chief sees all of them. The newest is shown.</p>
    </template>
    <div v-for="r in pending" :key="r.clientId" class="send-row">
      <span class="send-status" :class="{ 'send-status--warn': r.status === 'failed' }">{{ r.status === 'failed' ? `Failed to send. ${r.error || ''} Saved in the inbox.` : r.status === 'held' ? 'Held: no chief of staff is live yet. Saved; it goes out when one registers.' : 'Sending…' }}</span>
      <dt-button v-if="r.status === 'failed'" importance="outlined" size="100" type="button" :data-retry="r.clientId" @click="retry(r.clientId)">Retry</dt-button>
    </div>
  </section>
</template>
