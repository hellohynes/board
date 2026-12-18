<script setup>
// "Upcoming ideas" at the top of an effort's drawer. An idea is not an item: it has no column and never counts toward a next step.
// A person adds one here ("Send to chief to evaluate" stores the idea and one message for the chief); the chief writes how it could be done
// (evaluate_idea), and the person then accepts or drops it. Every button runs an operation as a person and the toast carries an Undo.
import { computed, ref } from 'vue';
import { DtBadge, DtButton, DtInput } from '@dialpad/dialtone-vue';
import { postJson, reloadState, ui } from '../../store.js';
import { runWithUndo } from '../../lib/model.js';
import { toast } from '../../lib/drawer.js';
import { upcomingIdeas } from '../../lib/effortcard.js';
import Markdown from './Markdown.vue';

const props = defineProps({ effort: { type: Object, required: true } });
// Accepted ideas (and the ones being started or researched) are rows in In Progress, not here; archived ones are gone.
const ideas = computed(() => upcomingIdeas(props.effort.ideas));
const open = i => i.status !== 'dropped';

// The status word says what is going on; the badge color only repeats it.
const STATUS = {
  potential: { label: 'New', badge: {} },
  evaluating: { label: 'Chief is looking', badge: { type: 'info' } },
  evaluated: { label: 'Evaluated', badge: { type: 'warning' } },
  dropped: { label: 'Dropped', badge: {} },
};
const statusOf = i => STATUS[i.status] || STATUS.potential;
const delivery = i => (i.delivery === 'sent' ? 'Delivered to the chief' : i.delivery === 'held' ? 'Saved; the chief gets it when they next check in' : '');

const title = ref(''), note = ref(''), busy = ref(false), error = ref('');
async function send() {
  const t = title.value.trim();
  if (!t) { error.value = 'Give the idea a title.'; return; }
  busy.value = true; error.value = '';
  const r = await postJson('/api/idea', { effort: props.effort.id, title: t, note: note.value.trim() });
  busy.value = false;
  if (!r.ok) { error.value = r.error || 'That did not work.'; return; }
  title.value = ''; note.value = '';
  ui.opsRev += 1;
  await reloadState();
  toast('Idea sent to the chief.');
}
async function decide(i, status) {
  const r = await runWithUndo('set_idea_status', { item: i.id, status }, `Idea ${status}: ${i.title}`);
  if (!r.ok) toast(r.error || 'That did not work.');
}
</script>

<template>
  <section class="ideas" data-ideas aria-labelledby="ideas-h">
    <h3 id="ideas-h" class="effort-drawer__h">Upcoming ideas <span v-if="ideas.length" class="effort-drawer__n">{{ ideas.length }}</span></h3>
    <p v-if="!ideas.length" class="muted ideas__hint" data-ideas-empty>No ideas yet. Add one below and the chief will say how it could be done.</p>
    <ul v-else class="ideas__list">
      <li v-for="i in ideas" :key="i.id" class="ideas__item" :data-idea="i.id" :data-status="i.status">
        <div class="ideas__top">
          <span class="ideas__title">{{ i.title }}</span>
          <dt-badge v-bind="statusOf(i).badge" data-idea-status>{{ statusOf(i).label }}</dt-badge>
        </div>
        <p v-if="i.note" class="ideas__note">{{ i.note }}</p>
        <div v-if="i.evaluation" class="ideas__eval" data-idea-evaluation>
          <p class="ideas__eval-h muted">The chief's evaluation</p>
          <markdown :text="i.evaluation" />
        </div>
        <p v-if="delivery(i)" class="muted ideas__meta" data-idea-delivery>{{ delivery(i) }}</p>
        <div v-if="open(i)" class="ideas__actions" role="group" :aria-label="`Decide on ${i.title}`">
          <dt-button size="200" importance="outlined" kind="muted" data-idea-action="accepted" @click="decide(i, 'accepted')">Accept</dt-button>
          <dt-button size="200" importance="outlined" kind="muted" data-idea-action="dropped" @click="decide(i, 'dropped')">Drop</dt-button>
        </div>
      </li>
    </ul>
    <form class="ideas__form" data-idea-form novalidate @submit.prevent="send">
      <dt-input v-model="title" label="Add an idea" placeholder="A few words on the idea" :disabled="busy" />
      <dt-input v-model="note" type="textarea" rows="2" label="Note (optional)" placeholder="Anything the chief should know" :disabled="busy" />
      <div class="send-row">
        <dt-button importance="outlined" type="submit" :disabled="busy" data-idea-send>Send to chief to evaluate</dt-button>
        <span v-if="error" class="send-status send-status--warn" role="status">{{ error }}</span>
      </div>
    </form>
  </section>
</template>
