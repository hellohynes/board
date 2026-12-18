<script setup>
// One card face, concise: the title area (title, stream and ticket), the content area (up to two PRs and a count,
// the ask, then a row with the decision progress, age and the one state badge), and nothing else: the drawer holds the rest.
import { computed, ref } from 'vue';
import { DtBadge, DtBox, DtButton, DtLink, DtProgressBar, DtText } from '@dialpad/dialtone-vue';
import { DtIconArchive, DtIconBranch } from '@dialpad/dialtone-icons/vue';
import { ageMs, atId, chipsOf, decProgress, effortCards, hasNewReply, isAnswered, jiraOf, live, matchKind, prsOf, rel, setChipFilter, stageChipOf, streamById, ui } from '../store.js';
import { setArchived, toast } from '../lib/drawer.js';
import { sendComment } from '../lib/forms.js';
import { decisionKind } from '../lib/openask.js';
import { drag, dragEnd, dragLeave, dragOver, dragStart, drop } from '../lib/dragmerge.js';
import Hl from './Hl.vue';
import { COL_STATUS } from '../lib/columns.js';
import { ACTIVITY_WORD } from '../lib/stages.js';
import { TYPE_LABEL, waitType } from '../lib/effortcards.js';
import { openAsk } from '../lib/openask.js';
import StatusBadge from './StatusBadge.vue';
import CardMenu from './drawer/CardMenu.vue';
import PrChip from './PrChip.vue';

const props = defineProps({
  card: { type: Object, required: true },
  showStream: { type: Boolean, default: true }, // off when the lane is grouped by stream: the group heading says it
  waiting: { type: String, default: '' }, // "waiting 3d", set when the lane is sorted oldest first
  isNew: { type: Boolean, default: false }, // arrived in this lane since it was last opened
  showType: { type: Boolean, default: false }, // the lane holds both Decide and Do cards, so each says which it is
});
const emit = defineEmits(['open']);

const stream = computed(() => streamById.value[props.card.stream] || { name: props.card.stream });
const ji = computed(() => jiraOf(props.card));
const sub = computed(() => props.card.ref || props.card.branch);
const prs = computed(() => prsOf(props.card));
const t = computed(() => ageMs(props.card));
const answered = computed(() => isAnswered(props.card));
const type = computed(() => (props.showType ? waitType(props.card) : null));
const newReply = computed(() => hasNewReply(props.card));
const detail = computed(() => matchKind(props.card) === 'detail');
const progress = computed(() => (props.card.decision ? decProgress(props.card) : null));
const progressPct = computed(() => (progress.value && progress.value.total ? Math.round((progress.value.n / progress.value.total) * 100) : 0));
const jiraMissing = computed(() => (live.value.sources && live.value.sources.jira && live.value.sources.jira.ok === false ? 'Jira not available' : 'Not a Jira ticket'));
const refTitle = computed(() => (ji.value ? ji.value.status + (ji.value.assignee ? ' · ' + ji.value.assignee : '') : jiraMissing.value));
// What an agent or the chief is doing on the card right now: a live dot and the word. The label badge stays for the card's state; it is left out when it would only say the same word.
const activityWord = computed(() => ACTIVITY_WORD[props.card.activity] || '');
const showBadge = computed(() => !!props.card.status && props.card.status !== COL_STATUS[props.card.col] && props.card.status !== activityWord.value);
// The effort this task belongs to and that effort's area: two chips that filter the board in place.
const chips = computed(() => chipsOf(props.card));
// In the Area view the column already says the area, so its chip is left out; the card says its stage instead.
const byArea = computed(() => ui.groupBy === 'area');
const stageChip = computed(() => (byArea.value ? stageChipOf(props.card) : null));
// What the card says under its PRs: the writer's one-line summary, else the decision page's summary (without its "TL;DR" label).
const summary = computed(() => {
  const s = props.card.line || String((props.card.drawer && props.card.drawer.summary) || '').replace(/^TL;?DR:?\s*/i, '');
  return /^[a-z]/.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s;
});
// A decision card says the question it is waiting on, so the face shows what to answer; the summary is only the fallback.
const ask = computed(() => openAsk(props.card));
// A To Do card nobody has asked a question on still needs your word: Go sends the chief a comment to start it, Archive drops it.
const decide = computed(() => decisionKind(props.card));
const sentGo = ref(''); // the word of the decision already sent from this face
const WORDS = { Go: 'Go: start this.', Proceed: 'Go: carry on with this.', Research: 'Research this first and report back on the card.' };
function send(word) {
  const warn = sendComment(props.card, WORDS[word]);
  if (warn) { toast(warn); return; }
  sentGo.value = word;
  toast(`Sent to the chief: ${word}.`);
}
// The two PRs that matter most: open ones before merged or closed ones, in their own order.
const shownPrs = computed(() => [...prs.value].sort((a, b) => rank(a) - rank(b)).slice(0, 2));
const morePrs = computed(() => prs.value.length - shownPrs.value.length);
// A card no effort holds is drawn on its own in its column; it says so, and its drawer places it (once the board has efforts at all).
const noEffort = computed(() => !props.card.effortId && effortCards.value.length > 0);
const rank = p => (['merged', 'closed'].includes(p.state) ? 1 : 0);
// The stream name filters the board to that stream, like the stream filter in the header.
function filterStream() {
  Object.keys(ui.streams).forEach(k => delete ui.streams[k]);
  ui.streams[props.card.stream] = true;
}
</script>

<template>
  <li>
    <dt-box
      as="article" class="card" :data-id="card.id" position="relative" surface="primary-opaque" border-color="default" border-width="100"
      draggable="true" @dragstart="dragStart(card, $event)" @dragend="dragEnd" @dragover="dragOver(card, $event)" @dragleave="dragLeave(card)" @drop="drop(card, $event)"
      :class="{ 'card--drop': drag.over === card.id, 'card--dragging': drag.id === card.id, 'card--selected': atId === card.id, 'card--answered': answered, 'card--responding': card.activity === 'chief-replying', 'card--newreply': newReply }"
    >
      <dt-button class="card__archive" importance="clear" kind="muted" size="100" :data-archive="card.id" :aria-label="`Archive: ${card.title}`" title="Archive (not moving forward with this). Key: Delete" @click.stop="setArchived(card.id, true)"><template #startIcon><dt-icon-archive size="200" /></template></dt-button>
      <span class="card__menu"><card-menu :card="card" @history="emit('open', card.id)" /></span>
      <div class="card__head">
        <h3 class="card__title">
          <button class="card__open" type="button" :data-open="card.id" @click="emit('open', card.id)"><span class="clamp"><hl :text="card.title" /></span></button>
        </h3>
        <div v-if="showStream || sub" class="card__meta">
          <button v-if="showStream" type="button" class="card__stream" :title="`Show only the ${stream.name} stream`" @click.stop="filterStream"><hl :text="stream.name" /></button>
          <template v-if="sub">
            <span v-if="showStream" aria-hidden="true">·</span>
            <template v-if="card.ref">
              <dt-link v-if="ji && ji.url" class="ref ref-link" tone="muted" :href="ji.url" target="_blank" rel="noopener noreferrer" :title="refTitle"><hl :text="card.ref" /></dt-link>
              <span v-else class="ref" :title="refTitle"><hl :text="card.ref" /></span>
            </template>
            <span v-else class="branch" :title="card.branch"><dt-icon-branch size="200" /> <hl :text="card.branch" /></span>
          </template>
        </div>
        <div v-if="chips.effort || (chips.area && !byArea) || noEffort" class="card__chips">
          <button v-if="chips.effort" type="button" class="chip chip--effort" data-chip="effort" :data-chip-id="chips.effort.id" :aria-pressed="String(ui.fEffort === chips.effort.id)" :title="`Show only the ${chips.effort.title} effort`" @click.stop="setChipFilter('effort', chips.effort.id)"><hl :text="chips.effort.title" /></button>
          <span v-else-if="noEffort" class="card__noeffort" data-no-effort title="No effort holds this card yet. Open it to place it on one.">No effort yet</span>
          <button v-if="chips.area && !byArea" type="button" class="chip chip--area" data-chip="area" :data-chip-id="chips.area.id" :aria-pressed="String(ui.fArea === chips.area.id)" :title="`Show only the ${chips.area.name} area`" @click.stop="setChipFilter('area', chips.area.id)">{{ chips.area.name }}</button>
        </div>
        <ul v-if="card.effortTags && card.effortTags.length" class="card__tags" aria-label="Tags"><li v-for="t in card.effortTags" :key="t" class="card__tag" :data-tag="t">{{ t }}</li></ul>
        <div v-if="card.ref && card.branch" class="card__meta"><dt-icon-branch size="200" /><span class="branch"><hl :text="card.branch" /></span></div>
      </div>
      <div class="card__body">
        <div v-if="prs.length" class="prs">
          <pr-chip v-for="p in shownPrs" :key="`${p.repo}#${p.n}`" :pr="p" />
          <span v-if="morePrs > 0" class="prs__more" :title="`${morePrs} more in the drawer`">+{{ morePrs }}</span>
        </div>
        <div v-if="ask" class="card__ask" data-ask>
          <dt-text as="p" variant="body-sm" size="100" :max-lines="3" class="card__line" :title="ask.text"><strong class="card__ask-label">Your question</strong> <hl :text="ask.text" /></dt-text>
          <span v-if="ask.more > 0" class="card__ask-more" :title="`${ask.more} more in the drawer`">+{{ ask.more }} more {{ ask.more === 1 ? 'question' : 'questions' }}</span>
        </div>
        <dt-text v-else-if="summary" as="p" variant="body-sm" size="100" tone="secondary" :max-lines="2" class="card__line" :title="summary"><hl :text="summary" /></dt-text>
        <div v-if="decide" class="card__decide" data-decide>
          <dt-button v-for="w in (decide === 'todo' ? ['Go'] : ['Proceed', 'Research'])" :key="w" size="200" importance="outlined" kind="muted" :data-decide-go="w" :disabled="!!sentGo" @click.stop="send(w)">{{ sentGo === w ? `${w} sent` : w }}</dt-button>
          <dt-button size="200" importance="outlined" kind="muted" data-decide-archive @click.stop="setArchived(card.id, true)">Archive</dt-button>
        </div>
        <div class="card__row">
          <span v-if="isNew" class="new-mark">New</span>
          <span class="age" :data-ts="t || ''"><hl :text="waiting || (t ? rel(t) : '')" /></span>
          <span v-if="progress" class="card__progress">
            <dt-progress-bar size="400" kind="brand" :value="progressPct" :aria-label="`${progress.n} of ${progress.total} questions answered`" />
          </span>
          <div class="card__row-right">
            <span v-if="detail" class="detail-hit"><hl text="Match in details" /></span>
            <span v-if="card.prUnknown" class="stale-mark" title="GitHub did not answer for one of its PRs"><hl text="PR state unknown" /></span>
            <span v-if="card.stale" class="stale-mark"><hl text="Stale" /></span>
            <span v-if="newReply" class="reply-dot" title="New reply from the chief"><span class="reply-dot__dot" aria-hidden="true" /><span class="reply-dot__t"><hl text="New reply" /></span></span>
            <dt-badge v-if="type" :type="type === 'decide' ? 'bulletin' : undefined" :data-type="type" :text="TYPE_LABEL[type]" />
            <span v-if="stageChip" class="stagechip" data-stage-chip :data-stage="stageChip.id"><span class="stagechip__dot" :style="{ background: stageChip.color }" aria-hidden="true" />{{ stageChip.title }}</span>
            <span v-if="activityWord" class="live" :data-activity="card.activity"><span class="live__dot" aria-hidden="true" /><span class="live__t">{{ activityWord }}</span></span>
            <status-badge v-if="showBadge" :status="card.status" />
          </div>
        </div>
      </div>
    </dt-box>
  </li>
</template>
