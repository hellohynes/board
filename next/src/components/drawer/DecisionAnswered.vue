<script setup>
// The delivery status of the answers sent for this decision: Answered, Partly answered, not delivered, or from an earlier version of the card, and the sends still in flight.
// The answers themselves, their notes and files are in History (DecisionHistory).
import { computed } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { inboxAll } from '../../store.js';
import { retry } from '../../lib/forms.js';
import { stamp } from '../../lib/clock.js';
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
  if (left.value.length) return sent.value + 'Still open: ' + left.value.join('; ') + '. The card stays in Needs decision until every question has an answer.';
  return sent.value + 'The chief has it. This card goes away when the chief closes it.';
});
const open = computed(() => last.value && (failed.value || stale.value || left.value.length));
</script>

<template>
  <section v-if="show" id="dec-answered" class="dec-answered" :class="{ 'dec-answered--open': open }" aria-labelledby="dec-answered-h">
    <h3 id="dec-answered-h"><hl :text="head" /></h3>
    <p v-if="last" class="muted"><hl :text="note" /></p>
    <div v-for="r in pending" :key="r.clientId" class="send-row">
      <span class="send-status" :class="{ 'send-status--warn': r.status === 'failed' }">{{ r.status === 'failed' ? `Failed to send. ${r.error || ''} Saved in the inbox.` : r.status === 'held' ? 'Held: no chief of staff is live yet. Saved; it goes out when one registers.' : 'Sending…' }}</span>
      <dt-button v-if="r.status === 'failed'" importance="outlined" size="100" type="button" :data-retry="r.clientId" @click="retry(r.clientId)">Retry</dt-button>
    </div>
  </section>
</template>
