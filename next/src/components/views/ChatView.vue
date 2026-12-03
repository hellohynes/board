<script setup>
// Chat drawer (opened from a stream's "Message the lead"; the header's New effort is EffortView): pick who to talk to (the chief of staff, the Ada chief, or a stream's lead), the thread of what you sent and what came back, and the composer.
// Fills the drawer's default slot. Sends go through the shared send path (lib/forms.js: queue), so the payload is exactly what the current page posts:
// POST /api/chat { clientId, text, uploads, to }.
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { DtButton, DtInput, DtSelectMenu } from '@dialpad/dialtone-vue';
import { inboxAll, saveChatTo, server, ui } from '../../store.js';
import { span, stamp } from '../../lib/clock.js';
import { queue, uid } from '../../lib/forms.js';
import { chatDrafts, draftLine, flushDrafts } from '../../lib/draftsSync.js';
import { attList, dropKey, takeAtt } from '../../lib/attachments.js';
import AttachExtras from '../drawer/AttachExtras.vue';
import DrawerHead from '../drawer/DrawerHead.vue';
import SendLine from '../drawer/SendLine.vue';
import ChatMessage from './ChatMessage.vue';

const targets = computed(() => [{ id: 'chief', label: 'Chief of staff' }, { id: 'ada-chief', label: 'Ada chief of staff' }]
  .concat(server.value.board.streams.slice().sort((a, b) => a.name.localeCompare(b.name)).map(s => ({ id: s.id, label: s.lead ? s.lead.name : s.name + ' lead' }))));
const label = id => { const t = targets.value.find(x => x.id === id); return t ? t.label : id; };
const options = computed(() => targets.value.map(t => ({ value: t.id, label: t.label })));

// what was sent (answers from the server's inbox and sends still in flight) and what the chiefs wrote back, in time order
const items = computed(() => {
  const out = inboxAll('chat').filter(m => !m.cardId && !m.effort).map(m => ({ ...m, t: Date.parse(m.at) || 0 })); // a New effort message lives on its own card, not in this thread
  const replies = server.value.chatReplies || {};
  Object.keys(replies).forEach(k => (replies[k] || []).forEach(r => out.push({ reply: true, to: { id: k.slice(5) }, who: r.who, at: r.at, t: Date.parse(r.at) || 0, text: r.text, files: [], key: k + r.at })));
  return out.sort((a, b) => a.t - b.t);
});
// one waiting line per recipient whose newest sent message has no reply after it
const waiting = computed(() => {
  const sent = {}, replied = {};
  items.value.forEach(m => {
    const id = m.to && m.to.id; if (!id) return;
    if (m.reply) replied[id] = Math.max(replied[id] || 0, m.t); else if (m.status === 'sent') sent[id] = Math.max(sent[id] || 0, m.t);
  });
  return Object.keys(sent).filter(id => sent[id] > (replied[id] || 0)).map(id => ({ id, since: sent[id] }));
});
const waited = since => { void ui.now; return span(Date.now() - since); };

// the composer text is the draft of the chosen recipient: switching recipient swaps the text, it never carries over
const text = computed({ get: () => chatDrafts[ui.chatTo] || '', set: v => { chatDrafts[ui.chatTo] = v; } });
const status = ref(''), warn = ref(false);
const line = draftLine(computed(() => !!text.value.trim()), status, warn);
// a saved recipient whose stream is gone falls back to the chief
watch([targets, () => ui.loaded], () => { if (ui.loaded && !targets.value.some(t => t.id === ui.chatTo)) saveChatTo('chief'); }, { immediate: true });
const area = ref(null), list = ref(null);
watch(text, () => { status.value = ''; warn.value = false; });
const zone = 'chat';

function submit() {
  const t = text.value.trim();
  if (!t && !attList(zone).length) { warn.value = true; status.value = 'Write a message first.'; return; }
  const to = { id: ui.chatTo, label: label(ui.chatTo) };
  flushDrafts();
  text.value = ''; status.value = ''; warn.value = false;
  area.value?.focus();
  queue({ clientId: uid(), kind: 'chat', to, text: t, files: takeAtt(zone), at: new Date().toISOString(), status: 'sending' });
}
// Enter sends, Shift+Enter adds a line
function key(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
}
// the thread stays at the newest message unless you scrolled up
const scrollDown = () => { if (list.value) list.value.scrollTop = list.value.scrollHeight; };
watch(() => [items.value.length, waiting.value.length], async () => {
  const th = list.value; if (!th) return;
  const pin = th.scrollTop + th.clientHeight >= th.scrollHeight - 40;
  await nextTick(); if (pin) scrollDown();
});
onMounted(scrollDown);
const fmt = stamp;
</script>

<template>
  <drawer-head title="Chat" close-label="Close chat" />
  <div class="chat__to">
    <dt-select-menu id="chat-to" :model-value="ui.chatTo" label="Talk to" :options="options" @update:model-value="saveChatTo" />
  </div>
  <ul id="chat-thread" ref="list" class="chat__thread" aria-live="polite" aria-label="Messages">
    <chat-message v-for="(m, i) in items" :key="m.clientId || m.key || i" :m="m" :at="fmt(m.at)" />
    <li v-for="w in waiting" :key="'w' + w.id" class="msg msg--wait"><span class="wait__dot" aria-hidden="true" /><span>Sent to {{ label(w.id) }}, waiting for a reply</span><span class="wait__t">· {{ waited(w.since) }}</span></li>
  </ul>
  <form id="chat-form" class="chat__composer" :class="{ 'is-drop': dropKey === zone }" :data-att-zone="zone" novalidate @submit.prevent="submit">
    <dt-input id="chat-text" ref="area" v-model="text" type="textarea" rows="3" label="Message" :show-label="false" placeholder="Message… (Enter sends, Shift+Enter for a new line)" @keydown="key" />
    <attach-extras :zone-key="zone" />
    <div class="send-row"><dt-button type="submit">Send</dt-button><send-line id="chat-status" :text="line.text" :warn="line.warn" /></div>
  </form>
</template>
