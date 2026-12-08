<script setup>
// The drawer for one card: title bar (with Archive or Restore), the archived and Responding banners, the card's own body (decision, waiting, or facts),
// then the conversation and comment form. The caller keys it by card id, so opening another card starts clean (drafts are in the store).
import { computed, onMounted } from 'vue';
import { DtBadge, DtButton } from '@dialpad/dialtone-vue';
import { DtIconArchive, DtIconPause, DtIconPlay } from '@dialpad/dialtone-icons/vue';
import { postJson, streamById } from '../../store.js';
import { stamp } from '../../lib/clock.js';
import { setArchived, setLater, setPaused } from '../../lib/drawer.js';
import { colTitle } from '../../lib/forms.js';
import DrawerHead from './DrawerHead.vue';
import DecisionBody from './DecisionBody.vue';
import DecisionQuick from './DecisionQuick.vue';
import WaitingBody from './WaitingBody.vue';
import OtherBody from './OtherBody.vue';
import CommentsSection from './CommentsSection.vue';
import Markdown from './Markdown.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const c = computed(() => props.card);
const stream = computed(() => streamById.value[c.value.stream] || { name: c.value.stream });
const sub = computed(() => [stream.value.name, c.value.ref, c.value.branch, c.value.decision ? 'Decision ' + c.value.decision.date : ''].filter(Boolean).join(' · '));
const body = computed(() => {
  if (c.value.decision) return DecisionBody;
  return (c.value.was ? c.value.was.col : c.value.col) === 'waiting' && c.value.drawer && c.value.drawer.options && c.value.drawer.options.length ? WaitingBody : OtherBody;
});
const where = computed(() => (c.value.pin ? `This card is pinned, so it stays in ${colTitle(c.value.col)}.` : c.value.was ? `It goes back to ${colTitle(c.value.was.col)} when the chief replies.` : ''));
// Opening a decision card is one card_opened event; the server ignores a second post for the same open.
onMounted(() => {
  if (!c.value.decision) return;
  postJson('/api/card-event', { cardId: c.value.id, kind: 'card_opened' }).catch(() => {});
});
</script>

<template>
  <drawer-head :title="c.title" :sub="sub" close-label="Close details" highlight>
    <template #tools>
      <dt-button v-if="c.archived" importance="outlined" size="100" :data-restore="c.id" @click="setArchived(c.id, false)">Restore</dt-button>
      <template v-else>
        <dt-button v-if="c.paused" importance="outlined" size="100" :data-resume="c.id" @click="setPaused(c.id, false)"><template #startIcon><dt-icon-play size="200" /></template>Resume</dt-button>
        <dt-button v-else importance="clear" kind="muted" size="200" :data-pause="c.id" aria-label="Pause" title="Pause: hold this card out of its column without archiving it" @click="setPaused(c.id, true)"><template #startIcon><dt-icon-pause size="200" /></template></dt-button>
        <dt-button v-if="c.review && !c.laterAt" importance="clear" kind="muted" size="200" :data-later="c.id" aria-label="Later" title="Later: set this review card aside for the next review sitting" @click="setLater(c.id, true)">Later</dt-button>
        <dt-button v-else-if="c.review && c.laterAt" importance="outlined" size="100" :data-unlater="c.id" title="Bring this card back into the review session now" @click="setLater(c.id, false)">Bring back</dt-button>
        <dt-button importance="clear" kind="muted" size="200" :data-archive="c.id" aria-label="Archive" title="Archive: hide this card. It is not Done, and you can restore it from Archived." @click="setArchived(c.id, true)"><template #startIcon><dt-icon-archive size="200" /></template></dt-button>
      </template>
    </template>
    <template v-if="c.decision" #quick><decision-quick :card="c" /></template>
  </drawer-head>
  <section v-if="c.archived" class="arch-banner" role="status" aria-label="Archived">
    <p><dt-badge><hl text="Archived" /></dt-badge> <span class="muted"><hl :text="stamp(c.archived.at)" /></span><template v-if="c.archived.newActivity"> <span class="newact"><hl text="New activity" /></span></template></p>
    <p class="muted"><hl :text="'Hidden from the board and not counted as Waiting or Done. ' + (c.archived.newActivity ? 'A reply or update arrived after you archived it; it stays archived until you restore it.' : 'Restore it to put it back on the board.')" /></p>
  </section>
  <section v-if="c.paused" class="arch-banner" role="status" aria-label="Paused">
    <p><dt-badge><hl text="Paused" /></dt-badge> <span class="muted"><hl :text="stamp(c.paused.at)" /></span></p>
    <p class="muted"><hl :text="(c.paused.reason ? c.paused.reason + ' ' : '') + 'It is out of its column and not counted as waiting until you resume it.'" /></p>
  </section>
  <section v-if="c.respond" class="resp-banner" role="status" aria-label="Responding">
    <p class="resp-banner__head"><dt-badge type="ai"><hl :text="`Responding to your ${c.respond.kind === 'answer' ? 'answers' : 'comment'}`" /></dt-badge><span class="auto-mark">auto</span><span class="muted"><hl :text="stamp(c.respond.at)" /></span></p>
    <blockquote v-if="c.respond.kind === 'comment' && c.respond.text" class="resp-banner__q"><markdown :text="c.respond.text" /></blockquote>
    <p class="muted"><hl :text="`${where} No reply from the chief yet.`.trim()" /></p>
  </section>
  <p v-if="c.scribed" class="muted scribe-note"><hl :text="`Card text written automatically ${stamp(c.scribed.at)} from the recorded facts.`" /></p>
  <component :is="body" :card="c" />
  <comments-section :card="c" />
</template>
