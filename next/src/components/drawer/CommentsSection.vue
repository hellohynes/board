<script setup>
// The card's conversation, then the comment form. The draft lives in lib/draftsSync.js (and in localStorage), so a state push never empties the box.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { DtButton, DtInput } from '@dialpad/dialtone-vue';
import { thread, ui } from '../../store.js';
import { span } from '../../lib/clock.js';
import { draftOf, leadName, routeLabel, sendComment, waitingSince } from '../../lib/forms.js';
import { draftLine } from '../../lib/draftsSync.js';
import { dropKey } from '../../lib/attachments.js';
import { followsNewest, revealDelta } from '../../lib/threadscroll.js';
import CommentItem from './CommentItem.vue';
import AttachExtras from './AttachExtras.vue';
import SendLine from './SendLine.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const th = computed(() => thread(props.card.id));
const since = computed(() => waitingSince(props.card));
const waited = computed(() => { void ui.now; return since.value ? span(Date.now() - since.value) : ''; });
const draft = computed(() => draftOf(props.card.id));
const zone = computed(() => `comment:${props.card.id}`);
const status = ref(''), warn = ref(false);
watch(() => draft.value.comment, () => { status.value = ''; warn.value = false; });
const line = draftLine(computed(() => !!draft.value.comment.trim()), status, warn);

// The thread reads like a conversation: opening a card lands on its newest message, and a new one is brought into view while you are
// following the thread. If you scrolled up to read older text you stay put and "New reply" offers the jump.
const root = ref(null), newBelow = ref(false), pillBottom = ref(16);
const bodyEl = () => root.value && root.value.closest('.drawer__body');
const lastEl = () => root.value && root.value.querySelector('.thread > li:last-child');
function view(body) {
  const r = body.getBoundingClientRect(), cs = getComputedStyle(body);
  return { viewTop: r.top + (parseFloat(cs.getPropertyValue('--drawer-head-h')) || 0), viewBottom: r.bottom - (parseFloat(cs.getPropertyValue('--drawer-foot-h')) || 0) };
}
function toNewest(smooth) {
  const body = bodyEl(), el = lastEl(); if (!body || !el) return;
  const r = el.getBoundingClientRect(), d = revealDelta({ top: r.top, bottom: r.bottom, ...view(body) });
  if (d) body.scrollBy({ top: d, behavior: smooth ? 'smooth' : 'auto' });
  newBelow.value = false;
}
// The messages keep growing for a moment after they appear (markdown renders late), so opening keeps the newest in view until that settles or you touch the drawer.
let stopSettle = () => {};
onMounted(() => {
  const body = bodyEl(); if (!th.value.length || !body) return;
  const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
  const timer = setInterval(() => toNewest(false), 100), end = setTimeout(() => stopSettle(), 1500);
  stopSettle = () => { clearInterval(timer); clearTimeout(end); events.forEach(e => body.removeEventListener(e, stopSettle)); stopSettle = () => {}; };
  events.forEach(e => body.addEventListener(e, stopSettle, { passive: true }));
  nextTick(() => toNewest(false));
});
onBeforeUnmount(() => stopSettle());
// Runs before the page updates, so the newest message measured here is still the one you saw.
watch(() => th.value.length, (n, o) => {
  if (n <= o) return;
  const body = bodyEl(), el = lastEl();
  const follow = !!body && !!el && followsNewest({ bottom: el.getBoundingClientRect().bottom, ...view(body) });
  if (follow) nextTick(() => toNewest(true));
  else if (th.value[n - 1] && th.value[n - 1].reply) { pillBottom.value = (body ? parseFloat(getComputedStyle(body).getPropertyValue('--drawer-foot-h')) || 0 : 0) + 16; newBelow.value = true; }
}, { flush: 'pre' });
function submit() {
  const w = sendComment(props.card, draft.value.comment);
  warn.value = !!w; status.value = w || '';
}
</script>

<template>
  <section ref="root" class="drawer__comments" aria-labelledby="cmt-h">
    <h3 id="cmt-h"><hl text="Comments" /></h3>
    <ul class="thread">
      <comment-item v-for="(m, i) in th" :key="m.clientId || `seed-${i}`" :m="m" />
      <li v-if="since" id="wait-line" class="cmt cmt--wait" title="Replies appear here the moment the chief writes one."><span class="wait__dot" aria-hidden="true" /><span>Sent, waiting for a reply</span><span class="wait__t">· {{ waited }}</span></li>
    </ul>
    <teleport v-if="newBelow" to="#drawer">
      <dt-button class="thread-new" importance="outlined" size="300" :style="{ insetBlockEnd: pillBottom + 'px' }" data-new-reply @click="toNewest(true)">New reply</dt-button>
    </teleport>
    <p v-if="!th.length" class="no-comments">No comments yet.</p>
    <form id="comment-form" :data-att-zone="zone" :class="{ 'is-drop': dropKey === zone }" novalidate @submit.prevent="submit">
      <dt-input v-model="draft.comment" type="textarea" rows="3" :label="`Comment for ${routeLabel(card)} (about ${leadName(card)})`" placeholder="Feedback, a question, or a change request. Markdown works." />
      <attach-extras :zone-key="zone" />
      <p v-if="card.route" class="muted route-note">{{ card.route.note }}</p>
      <div class="send-row"><dt-button importance="outlined" type="submit">Send comment</dt-button><send-line :text="line.text" :warn="line.warn" /></div>
    </form>
  </section>
</template>
