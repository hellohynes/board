<script setup>
// One card face: title, stream and ticket, PR chips, the need line, the one-line summary, the Responding line, then the foot
// (state badge, agent, new reply, answered mark, comment count, match note, age).
import { computed } from 'vue';
import { DtBox, DtButton, DtLink, DtText } from '@dialpad/dialtone-vue';
import { DtIconArchive, DtIconBranch, DtIconMessage, DtIconCheckCircleFilled } from '@dialpad/dialtone-icons/vue';
import { ageMs, agentOf, decProgress, hasNewReply, isAnswered, jiraOf, live, matchKind, prsOf, rel, streamById, thread, ui } from '../store.js';
import { clock } from '../lib/clock.js';
import { setArchived } from '../lib/drawer.js';
import Hl from './Hl.vue';
import StatusBadge from './StatusBadge.vue';
import PrChip from './PrChip.vue';
import AgentChip from './AgentChip.vue';

const props = defineProps({ card: { type: Object, required: true } });
const emit = defineEmits(['open']);

const stream = computed(() => streamById.value[props.card.stream] || { name: props.card.stream });
const ji = computed(() => jiraOf(props.card));
const sub = computed(() => props.card.ref || props.card.branch);
const prs = computed(() => prsOf(props.card));
const agent = computed(() => agentOf(props.card));
const t = computed(() => ageMs(props.card));
const nComments = computed(() => thread(props.card.id).length);
const answered = computed(() => isAnswered(props.card));
const newReply = computed(() => hasNewReply(props.card));
const detail = computed(() => matchKind(props.card) === 'detail');
const progress = computed(() => (props.card.decision ? decProgress(props.card) : null));
const jiraMissing = computed(() => (live.value.sources && live.value.sources.jira && live.value.sources.jira.ok === false ? 'Jira not available' : 'Not a Jira ticket'));
const refTitle = computed(() => (ji.value ? ji.value.status + (ji.value.assignee ? ' · ' + ji.value.assignee : '') : jiraMissing.value));
const respText = computed(() => (props.card.respond.kind === 'answer' ? 'Responding to your answers' : 'Responding to your comment'));
</script>

<template>
  <li>
    <dt-box
      as="article" class="card" :data-id="card.id" position="relative" surface="primary-opaque" border-color="subtle" border-width="100" border-radius="300"
      :class="{ 'card--selected': ui.sel === card.id, 'card--answered': answered, 'card--responding': card.respond, 'card--newreply': newReply }"
    >
      <dt-button class="card__archive" importance="clear" kind="muted" size="100" :data-archive="card.id" :aria-label="`Archive: ${card.title}`" title="Archive (not moving forward with this)" @click.stop="setArchived(card.id, true)"><template #startIcon><dt-icon-archive size="200" /></template></dt-button>
      <dt-text as="h3" variant="body-md" strength="medium" class="card__title">
        <button class="card__open" type="button" :data-open="card.id" @click="emit('open', card.id)"><span class="clamp"><hl :text="card.title" /></span></button>
      </dt-text>
      <div class="card__meta">
        <span class="stream-tag"><hl :text="stream.name" /></span>
        <template v-if="sub">
          <span aria-hidden="true">·</span>
          <template v-if="card.ref">
            <dt-link v-if="ji && ji.url" class="ref ref-link" tone="muted" :href="ji.url" target="_blank" rel="noopener noreferrer" :title="refTitle"><hl :text="card.ref" /></dt-link>
            <span v-else class="ref" :title="refTitle"><hl :text="card.ref" /></span>
          </template>
          <span v-else :title="card.branch"><dt-icon-branch size="200" /> <hl :text="card.branch" /></span>
        </template>
      </div>
      <div v-if="card.ref && card.branch" class="card__meta"><dt-icon-branch size="200" /><span><hl :text="card.branch" /></span></div>
      <div v-if="prs.length" class="prs"><pr-chip v-for="p in prs" :key="`${p.repo}#${p.n}`" :pr="p" /></div>
      <dt-text v-if="card.need" as="p" variant="body-sm" size="100" tone="secondary" class="need"><span class="sr-only"><hl text="Needed: " /></span><hl :text="card.need" /></dt-text>
      <dt-text v-if="card.line" as="p" variant="body-sm" size="100" tone="secondary" :max-lines="2" class="card__line" :title="card.line"><hl :text="card.line" /></dt-text>
      <p v-if="card.respond" class="resp-line">
        <span class="resp-chip"><dt-icon-message size="200" /><hl :text="respText" /></span><span class="resp-at"><hl :text="clock(card.respond.at)" /></span>
        <span v-if="card.respond.kind === 'comment' && card.respond.text" class="resp-text" :title="card.respond.text"><hl :text="card.respond.text" /></span>
      </p>
      <div class="card__foot">
        <status-badge :status="card.status" />
        <span v-if="card.blockedBy" class="blocked-by"><hl :text="card.blockedBy" /></span>
        <span v-if="card.stale" class="stale-mark"><hl text="Stale" /></span>
        <agent-chip v-if="agent" :card="card" :agent="agent" />
        <span v-if="newReply" class="reply-dot" title="New reply from the chief"><span class="reply-dot__dot" aria-hidden="true" /><span class="reply-dot__t"><hl text="New reply" /></span></span>
        <span v-if="answered" class="answered-mark"><dt-icon-check-circle-filled size="200" /><hl text="Answered" /></span>
        <span v-if="progress" class="dec-count" title="Decisions answered"><hl :text="`${progress.n}/${progress.total} answered`" /></span>
        <span v-if="nComments" class="cmt-count" title="Comments"><dt-icon-message size="200" /><span class="cmt-n"><hl :text="String(nComments)" /></span><span class="sr-only"><hl text=" comments" /></span></span>
        <span v-if="detail" class="detail-hit"><hl text="Match in details" /></span>
        <span class="age" :data-ts="t || ''"><hl :text="t ? rel(t) : ''" /></span>
      </div>
    </dt-box>
  </li>
</template>
