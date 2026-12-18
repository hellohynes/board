<script setup>
// An accepted idea as a one-line row of the effort drawer's In Progress group. Proceed starts it, Research asks the chief, Archive closes it. Each runs
// set_idea_status as a person, so the toast carries an Undo. Proceed and Research also send the effort's route (the chief) a comment, as the To Do
// card's Go button does; Undo puts the status back but cannot recall a comment that was already sent.
import { DtButton } from '@dialpad/dialtone-vue';
import { runWithUndo } from '../../lib/model.js';
import { sendComment } from '../../lib/forms.js';
import { toast } from '../../lib/drawer.js';
import IdeaLine from './IdeaLine.vue';

const props = defineProps({ idea: { type: Object, required: true }, card: { type: Object, required: true } });

const STATUS = {
  accepted: { label: 'Accepted', props: { type: 'positive' } },
  proceeding: { label: 'Proceeding', props: { type: 'info' } },
  researching: { label: 'Researching', props: { type: 'warning' } },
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
  <idea-line :idea="idea" :badge="statusOf(idea)" :data-idea-row="idea.id" :data-status="idea.status">
    <template #actions>
      <dt-button size="100" importance="outlined" kind="muted" data-idea-action="proceeding" :disabled="idea.status === 'proceeding'" @click="proceed">Proceed</dt-button>
      <dt-button size="100" importance="outlined" kind="muted" data-idea-action="researching" :disabled="idea.status === 'researching'" @click="research">Research</dt-button>
      <dt-button size="100" importance="outlined" kind="muted" data-idea-action="archived" @click="archive">Archive</dt-button>
    </template>
  </idea-line>
</template>
