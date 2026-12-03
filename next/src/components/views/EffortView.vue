<script setup>
// New effort drawer: start something new with a chief of staff. Pick the Dialpad (default) or the Ada chief from the dropdown in the title bar, write the first message, send.
// No history and no list of chats: the view is empty each time it opens. A send that is delivered closes the panel and opens the card the server made for it
// (the chief's replies land on that card). A send that is still going out or failed stays here with its state and Retry; the draft is held as in chat.
// Sends go through the shared send path (lib/forms.js: queue): POST /api/chat { clientId, text, uploads, to, effort: true }.
import { computed, ref, watch } from 'vue';
import { DtButton, DtInput, DtSelectMenu } from '@dialpad/dialtone-vue';
import { cardById, inboxAll, reloadState } from '../../store.js';
import { stamp } from '../../lib/clock.js';
import { queue, uid } from '../../lib/forms.js';
import { chatDrafts, draftLine, flushDrafts } from '../../lib/draftsSync.js';
import { attList, dropKey, takeAtt } from '../../lib/attachments.js';
import { DEFAULT_EFFORT_TO, EFFORT_TARGETS, deliveredEffort, sentSinceOpen, undelivered } from '../../lib/effort.js';
import { closeDrawer, openCard, toast } from '../../lib/drawer.js';
import AttachExtras from '../drawer/AttachExtras.vue';
import DrawerHead from '../drawer/DrawerHead.vue';
import SendLine from '../drawer/SendLine.vue';
import ChatMessage from './ChatMessage.vue';

const to = ref(DEFAULT_EFFORT_TO);
const options = EFFORT_TARGETS.map(t => ({ value: t.id, label: t.label }));
const label = id => EFFORT_TARGETS.find(t => t.id === id)?.label || id;

// same draft rule as chat: the text is the draft of the chosen recipient (key board.draft.@chat.<recipient>), so switching swaps the text and a refresh keeps it
const text = computed({ get: () => chatDrafts[to.value] || '', set: v => { chatDrafts[to.value] = v; } });
const status = ref(''), warn = ref(false);
const line = draftLine(computed(() => !!text.value.trim()), status, warn);
watch(text, () => { status.value = ''; warn.value = false; });
const area = ref(null);
const zone = 'effort';

const sentIds = ref([]);
const mine = computed(() => sentSinceOpen(inboxAll('chat'), sentIds.value));
const pending = computed(() => undelivered(mine.value));
// Delivered: this panel goes away and the new card opens. The card arrives with the next state push; ask for the state once if it has not yet.
let finished = false;
watch(() => deliveredEffort(mine.value), async m => {
  if (!m || finished) return;
  finished = true; sentIds.value = [];
  if (m.cardId && !cardById.value[m.cardId]) { try { await reloadState(); } catch { /* the push will bring it */ } }
  if (m.cardId && cardById.value[m.cardId]) openCard(m.cardId);
  else { await closeDrawer(); toast(m.cardId ? 'Sent. The new card will show on the board in a moment.' : 'Sent. The board server is older than this page, so no card was made.'); }
});

function submit() {
  const t = text.value.trim();
  if (!t && !attList(zone).length) { warn.value = true; status.value = 'Write a message first.'; return; }
  const clientId = uid();
  flushDrafts();
  text.value = ''; status.value = ''; warn.value = false;
  area.value?.focus();
  sentIds.value.push(clientId);
  queue({ clientId, kind: 'chat', effort: true, to: { id: to.value, label: label(to.value) }, text: t, files: takeAtt(zone), at: new Date().toISOString(), status: 'sending' });
}
// Enter sends, Shift+Enter adds a line
function key(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
}
</script>

<template>
  <drawer-head title="New effort" sub="Start something new with a chief of staff." close-label="Close new effort">
    <template #tools>
      <dt-select-menu id="effort-to" v-model="to" class="effort__to" label="Send to" :show-label="false" size="200" :options="options" />
    </template>
  </drawer-head>
  <div id="effort-view" class="effort">
    <form id="effort-form" class="chat__composer effort__composer" :class="{ 'is-drop': dropKey === zone }" :data-att-zone="zone" novalidate @submit.prevent="submit">
      <dt-input id="effort-text" ref="area" v-model="text" type="textarea" rows="6" label="What is the effort?" :show-label="false" placeholder="What do you want to start? (Enter sends, Shift+Enter for a new line)" @keydown="key" />
      <attach-extras :zone-key="zone" />
      <div class="send-row"><dt-button type="submit">Send</dt-button><send-line id="effort-status" :text="line.text" :warn="line.warn" /></div>
    </form>
    <ul v-if="pending.length" id="effort-sent" class="chat__thread effort__sent" aria-live="polite" aria-label="Sending">
      <chat-message v-for="m in pending" :key="m.clientId" :m="m" :at="stamp(m.at)" />
    </ul>
  </div>
</template>
