<script setup>
// An accepted idea as a row in the effort drawer's In Progress group. Proceed starts it, Research asks the chief, Archive closes it. Each runs
// set_idea_status as a person, so the toast carries an Undo. Proceed and Research also send the effort's route (the chief) a comment, as the To Do
// card's Go button does; Undo puts the status back but cannot recall a comment that was already sent.
import { DtBadge, DtButton } from '@dialpad/dialtone-vue';
import { runWithUndo } from '../../lib/model.js';
import { sendComment } from '../../lib/forms.js';
import { toast } from '../../lib/drawer.js';

const props = defineProps({ idea: { type: Object, required: true }, card: { type: Object, required: true } });

const STATUS = {
  accepted: { label: 'Accepted', badge: { type: 'positive' } },
  proceeding: { label: 'Proceeding', badge: { type: 'info' } },
  researching: { label: 'Researching', badge: { type: 'warning' } },
};
const statusOf = i => STATUS[i.status] || STATUS.accepted;

// The comment each action sends to the chief.
const goText = i => `Go: start idea ${i.title}`;
const researchText = i => `Research idea "${i.title}" (idea id ${i.id}): how it could be done, the risks and what it would take. Report back on this card with post_update.`;

async function act(status, toastText, comment) {
  const i = props.idea;
  const r = await runWithUndo('set_idea_status', { item: i.id, status }, toastText);
  if (!r.ok) { toast(r.error || 'That did not work.'); return; }
  if (!comment) return;
  const warn = sendComment(props.card, comment(i));
  if (warn) toast(warn);
}
const proceed = () => act('proceeding', `Proceeding: ${props.idea.title}`, goText);
const research = () => act('researching', `Researching: ${props.idea.title}`, researchText);
const archive = () => act('archived', `Idea archived: ${props.idea.title}`, null);
</script>

<template>
  <li class="effort-drawer__item effort-drawer__idea" :data-idea-row="idea.id" :data-status="idea.status">
    <span class="effort-drawer__what"><span class="effort-drawer__idea-title">{{ idea.title }}</span></span>
    <dt-badge v-bind="statusOf(idea).badge" data-idea-status>{{ statusOf(idea).label }}</dt-badge>
    <div class="effort-drawer__idea-actions" role="group" :aria-label="`Actions for ${idea.title}`">
      <dt-button size="200" importance="outlined" kind="muted" data-idea-action="proceeding" :disabled="idea.status === 'proceeding'" @click="proceed">Proceed</dt-button>
      <dt-button size="200" importance="outlined" kind="muted" data-idea-action="researching" :disabled="idea.status === 'researching'" @click="research">Research</dt-button>
      <dt-button size="200" importance="outlined" kind="muted" data-idea-action="archived" @click="archive">Archive</dt-button>
    </div>
  </li>
</template>
