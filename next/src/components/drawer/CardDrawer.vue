<script setup>
// The drawer for one card: title bar (with the Status menu, or Restore), the archived and Chief replying banners, the card's own body (decision, waiting, or facts),
// then the conversation and comment form. The caller keys it by card id, so opening another card starts clean (drafts are in the store).
import { computed, onMounted } from 'vue';
import { DtBadge, DtButton } from '@dialpad/dialtone-vue';
import { effortCards, postJson, streamById, ui, workerStatus } from '../../store.js';
import { stamp } from '../../lib/clock.js';
import { setArchived, setHold, setLater } from '../../lib/drawer.js';
import { cardSub } from '../../lib/cardstatus.js';
import { TYPE_LABEL, waitType } from '../../lib/effortcards.js';
import { dateTime } from '../../lib/clock.js';
import { colTitle } from '../../lib/forms.js';
import DrawerHead from './DrawerHead.vue';
import StatusMenu from './StatusMenu.vue';
import DecisionBody from './DecisionBody.vue';
import DecisionQuick from './DecisionQuick.vue';
import WaitingBody from './WaitingBody.vue';
import { isWaitingOnYou } from '../../lib/stages.js';
import OtherBody from './OtherBody.vue';
import CommentsSection from './CommentsSection.vue';
import PlaceEffort from './PlaceEffort.vue';
import EffortLine from './EffortLine.vue';
import DocumentsList from './DocumentsList.vue';
import CardCode from './CardCode.vue';
import CardMenu from './CardMenu.vue';
import HistorySection from './HistorySection.vue';
import RuleNotes from './RuleNotes.vue';
import WorkerStrip from './WorkerStrip.vue';
import IdleActions from './IdleActions.vue';
import Markdown from './Markdown.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const c = computed(() => props.card);
const stream = computed(() => streamById.value[c.value.stream] || { name: c.value.stream });
const sub = computed(() => cardSub(c.value, stream.value.name));
const type = computed(() => waitType(c.value)); // Decide or Do: the drawer always says it
const body = computed(() => {
  if (c.value.decision) return DecisionBody;
  return isWaitingOnYou(c.value.was || c.value) && c.value.drawer && c.value.drawer.options && c.value.drawer.options.length ? WaitingBody : OtherBody;
});
const where = computed(() => (c.value.pin ? `This card is pinned, so it stays in ${colTitle(c.value.col)}.` : c.value.was ? `It goes back to ${colTitle(c.value.was.col)} when the chief replies.` : ''));
// A live card no effort holds is drawn on its own (marked No effort yet); its drawer places it. Only once the board has efforts at all.
const unplaced = computed(() => !c.value.effortId && !c.value.archived && !c.value.collapsedInto && c.value.col !== 'done' && effortCards.value.length > 0);
const toHistory = () => { const el = document.getElementById('card-history'); const acc = el && el.querySelector('details'); if (acc) acc.open = true; el?.scrollIntoView({ block: 'start' }); };
// Opening a decision card is one card_opened event; the server ignores a second post for the same open.
onMounted(() => {
  if (!c.value.decision) return;
  postJson('/api/card-event', { cardId: c.value.id, kind: 'card_opened' }).catch(() => {});
});
</script>

<template>
  <drawer-head :title="c.title" :sub="sub" close-label="Close details" highlight>
    <template #tools>
      <dt-button v-if="c.archived" importance="outlined" size="400" :data-restore="c.id" @click="setArchived(c.id, false)">Restore</dt-button>
      <template v-else>
        <dt-button v-if="c.review && !c.laterAt" importance="clear" kind="muted" size="400" :data-later="c.id" aria-label="Later" title="Later: set this review card aside for the next review sitting" @click="setLater(c.id, true)">Later</dt-button>
        <dt-button v-else-if="c.review && c.laterAt" importance="outlined" size="400" :data-unlater="c.id" title="Bring this card back into the review session now" @click="setLater(c.id, false)">Bring back</dt-button>
        <card-menu :card="c" @history="toHistory" />
        <status-menu :card="c" />
      </template>
    </template>
    <template #meta>
      <effort-line :card="c" />
      <p v-if="type" class="drawer__type"><dt-badge :type="type === 'decide' ? 'bulletin' : undefined" :data-type="type" :text="TYPE_LABEL[type]" /></p>
      <card-code :card="c" />
    </template>
    <template v-if="c.decision" #quick><decision-quick :card="c" /></template>
  </drawer-head>
  <section v-if="c.archived" class="arch-banner" role="status" aria-label="Archived">
    <p><dt-badge><hl text="Archived" /></dt-badge> <span class="muted"><hl :text="stamp(c.archived.at)" /></span><template v-if="c.archived.newActivity"> <span class="newact"><hl text="New activity" /></span></template></p>
    <p class="muted"><hl :text="'Hidden from the board and not counted as Blocked or Done. ' + (c.archived.newActivity ? 'A reply or update arrived after you archived it; it stays archived until you restore it.' : 'Restore it to put it back on the board.')" /></p>
  </section>
  <section v-if="c.paused" class="arch-banner" role="status" aria-label="Paused">
    <p><dt-badge><hl text="Paused" /></dt-badge> <span class="muted"><hl :text="stamp(c.paused.at)" /></span></p>
    <p class="muted"><hl :text="(c.paused.reason ? c.paused.reason + ' ' : '') + 'It is out of its column and not counted as waiting until you resume it.'" /></p>
  </section>
  <section v-if="c.hold" class="arch-banner" role="status" aria-label="On hold">
    <p><dt-badge><hl text="On hold" /></dt-badge> <span class="muted"><hl :text="'until ' + dateTime(c.hold.until)" /></span></p>
    <p class="muted"><hl :text="(c.hold.reason ? c.hold.reason + ' ' : '') + 'It is out of its column and not counted as waiting. It comes back by itself when the time passes.'" /></p>
    <p><dt-button importance="outlined" size="100" :data-unhold="c.id" @click="setHold(c.id, null)">Bring back now</dt-button></p>
  </section>
  <section v-if="c.respond" class="resp-banner" role="status" aria-label="Chief replying">
    <p class="resp-banner__head"><dt-badge type="ai"><hl :text="`Chief replying to your ${c.respond.kind === 'answer' ? 'answers' : 'comment'}`" /></dt-badge><span class="auto-mark">auto</span><span class="muted"><hl :text="stamp(c.respond.at)" /></span></p>
    <blockquote v-if="c.respond.kind === 'comment' && c.respond.text" class="resp-banner__q"><markdown :text="c.respond.text" /></blockquote>
    <p class="muted"><hl :text="`${where} No reply from the chief yet.`.trim()" /></p>
  </section>
  <place-effort v-if="unplaced" :card="c" />
  <worker-strip :entry="workerStatus[c.id]" :now="ui.now" />
  <idle-actions :card="c" />
  <rule-notes :card="c" />
  <p v-if="c.scribed" class="muted scribe-note"><hl :text="`Card text written automatically ${stamp(c.scribed.at)} from the recorded facts.`" /></p>
  <component :is="body" :card="c" />
  <documents-list :card="c" />
  <comments-section :card="c" />
  <history-section :card="c" />
</template>
