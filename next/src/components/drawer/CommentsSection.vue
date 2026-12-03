<script setup>
// The card's conversation, then the comment form. The draft lives in lib/draftsSync.js (and in localStorage), so a state push never empties the box.
import { computed, ref, watch } from 'vue';
import { DtButton, DtInput } from '@dialpad/dialtone-vue';
import { thread, ui } from '../../store.js';
import { span } from '../../lib/clock.js';
import { draftOf, leadName, routeLabel, sendComment, waitingSince } from '../../lib/forms.js';
import { draftLine } from '../../lib/draftsSync.js';
import { dropKey } from '../../lib/attachments.js';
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
function submit() {
  const w = sendComment(props.card, draft.value.comment);
  warn.value = !!w; status.value = w || '';
}
</script>

<template>
  <section class="drawer__comments" aria-labelledby="cmt-h">
    <h3 id="cmt-h"><hl text="Comments" /></h3>
    <ul class="thread">
      <comment-item v-for="(m, i) in th" :key="m.clientId || `seed-${i}`" :m="m" />
      <li v-if="since" id="wait-line" class="cmt cmt--wait" title="Replies appear here the moment the chief writes one."><span class="wait__dot" aria-hidden="true" /><span>Sent, waiting for a reply</span><span class="wait__t">· {{ waited }}</span></li>
    </ul>
    <p v-if="!th.length" class="no-comments">No comments yet.</p>
    <form id="comment-form" :data-att-zone="zone" :class="{ 'is-drop': dropKey === zone }" novalidate @submit.prevent="submit">
      <dt-input v-model="draft.comment" type="textarea" rows="3" :label="`Comment for ${routeLabel(card)} (about ${leadName(card)})`" placeholder="Feedback, a question, or a change request. Markdown works." />
      <attach-extras :zone-key="zone" />
      <p v-if="card.route" class="muted route-note">{{ card.route.note }}</p>
      <div class="send-row"><dt-button importance="outlined" type="submit">Send comment</dt-button><send-line :text="line.text" :warn="line.warn" /></div>
    </form>
  </section>
</template>
