<script setup>
// Any other card: the facts the board knows about it (status, column rule, Jira, agent, terminal, status line, PRs, next step).
import { computed } from 'vue';
import { DtLink } from '@dialpad/dialtone-vue';
import { ageMs, agentOf, jiraOf, prsOf, rel } from '../../store.js';
import StatusBadge from '../StatusBadge.vue';
import PrChip from '../PrChip.vue';
import AgentChip from '../AgentChip.vue';
import Markdown from './Markdown.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const d = computed(() => props.card.drawer || {});
const prs = computed(() => prsOf(props.card));
const ji = computed(() => jiraOf(props.card));
const ag = computed(() => agentOf(props.card));
const t = computed(() => ageMs(props.card));
const hand = computed(() => props.card.colHand && props.card.colHand !== props.card.col && !props.card.respond);
const handText = computed(() => `(hand-set: ${props.card.colHand}; add "pin": true to keep it)`);
</script>

<template>
  <dl class="facts">
    <dt><hl text="Status" /></dt>
    <dd>
      <status-badge :status="card.status" />
      <span v-if="card.blockedBy" class="blocked-by"><hl :text="card.blockedBy" /></span>
      <span v-if="card.stale" class="stale-mark"><hl text="Stale" /></span>
      {{ t ? rel(t) : '' }}
    </dd>
    <template v-if="card.colFrom">
      <dt><hl text="Column" /></dt>
      <dd>
        <span class="auto-mark">auto</span> <hl :text="`Column set from: ${card.colFrom}`" />
        <span v-if="card.was && card.was.from" class="muted"> <hl :text="`(otherwise: ${card.was.from})`" /></span>
        <span v-if="hand" class="muted"> <hl :text="handText" /></span>
      </dd>
    </template>
    <template v-if="ji">
      <dt><hl text="Jira" /></dt>
      <dd><dt-link :href="ji.url" target="_blank" rel="noopener noreferrer"><hl :text="card.ref" /></dt-link> <hl :text="ji.status" /> <hl :text="ji.assignee ? ' · ' + ji.assignee : ' · unassigned'" /></dd>
    </template>
    <template v-if="ag">
      <dt><hl text="Agent" /></dt>
      <dd><agent-chip :card="card" :agent="ag" /><span v-if="ag.since" class="muted"> <hl :text="`changed ${rel(Date.parse(ag.since))}`" /></span></dd>
    </template>
    <template v-if="card.auto === 'agent'">
      <dt><hl text="Terminal" /></dt><dd><code class="d-code-small"><hl :text="card.terminal" /></code></dd>
      <template v-if="d.cwd"><dt><hl text="Folder" /></dt><dd><code class="d-code-small"><hl :text="d.cwd" /></code></dd></template>
    </template>
    <template v-if="d.changed"><dt><hl :text="card.auto === 'agent' ? 'Status line' : 'Changed last'" /></dt><dd><markdown :text="d.changed" /></dd></template>
    <template v-if="d.waitingOn"><dt><hl text="Waiting on" /></dt><dd><markdown :text="d.waitingOn" /></dd></template>
    <template v-if="prs.length"><dt><hl text="PRs" /></dt><dd><div class="prs"><pr-chip v-for="p in prs" :key="`${p.repo}#${p.n}`" :pr="p" long /></div></dd></template>
    <template v-if="d.next"><dt><hl text="Next step" /></dt><dd><markdown :text="d.next" /></dd></template>
  </dl>
</template>
