<script setup>
// "Upcoming ideas" in an effort's drawer, kept small: a header line, at most three one-line rows, and the add form behind a button.
// An idea is not an item: it has no column and never counts toward a next step. A person adds one here ("Send to chief to evaluate" stores the idea and
// one message for the chief); the chief writes how it could be done (evaluate_idea), and the person then accepts or drops it. Every button runs an
// operation as a person and the toast carries an Undo. The section is folded unless an idea waits on a decision (an evaluated one).
import { computed, ref } from 'vue';
import { DtButton, DtInput } from '@dialpad/dialtone-vue';
import { DtIconChevronDown, DtIconChevronRight } from '@dialpad/dialtone-icons/vue';
import { postJson, reloadState, ui } from '../../store.js';
import { runWithUndo } from '../../lib/model.js';
import { toast } from '../../lib/drawer.js';
import { MAX_IDEA_ROWS, ideaRows, needsDecision, upcomingIdeas } from '../../lib/effortcard.js';
import IdeaLine from './IdeaLine.vue';

const props = defineProps({ effort: { type: Object, required: true } });
// Accepted ideas (and the ones being started or researched) are rows in In Progress, not here; archived ones are gone.
const ideas = computed(() => upcomingIdeas(props.effort.ideas));
const toDecide = computed(() => ideas.value.filter(needsDecision).length);
const open = i => i.status !== 'dropped';

// Folded by default; opened by default only when an idea needs a decision. The person's own click wins from then on.
const picked = ref(null);
const unfolded = computed(() => (picked.value === null ? toDecide.value > 0 : picked.value));
const showAll = ref(false);
const rows = computed(() => ideaRows(ideas.value, showAll.value));
const hiddenN = computed(() => ideas.value.length - rows.value.length);

// The status word says what is going on; the badge color only repeats it.
const STATUS = {
  potential: { label: 'New', props: {} },
  evaluating: { label: 'Chief is looking', props: { type: 'info' } },
  evaluated: { label: 'Evaluated', props: { type: 'warning' } },
  dropped: { label: 'Dropped', props: {} },
};
const statusOf = i => STATUS[i.status] || STATUS.potential;
const delivery = i => (i.delivery === 'sent' ? 'Delivered to the chief' : i.delivery === 'held' ? 'Saved; the chief gets it when they next check in' : '');

const adding = ref(false), title = ref(''), note = ref(''), busy = ref(false), error = ref('');
async function send() {
  const t = title.value.trim();
  if (!t) { error.value = 'Give the idea a title.'; return; }
  busy.value = true; error.value = '';
  const r = await postJson('/api/idea', { effort: props.effort.id, title: t, note: note.value.trim() });
  busy.value = false;
  if (!r.ok) { error.value = r.error || 'That did not work.'; return; }
  title.value = ''; note.value = ''; adding.value = false;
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
    <div class="ideas__head">
      <h3 id="ideas-h" class="effort-drawer__h ideas__h">
        <button type="button" class="effort-drawer__fold" :aria-expanded="unfolded" data-ideas-fold @click="picked = !unfolded">
          <dt-icon-chevron-down v-if="unfolded" size="200" /><dt-icon-chevron-right v-else size="200" />
          Upcoming ideas <span v-if="ideas.length" class="effort-drawer__n">{{ ideas.length }}</span><span v-if="toDecide" class="effort-drawer__n" data-ideas-to-decide>· {{ toDecide }} to decide</span>
        </button>
      </h3>
      <dt-button v-if="!adding" size="100" importance="clear" kind="muted" data-idea-add @click="adding = true">Add an idea</dt-button>
    </div>
    <form v-if="adding" class="ideas__form" data-idea-form novalidate @submit.prevent="send">
      <dt-input v-model="title" label="Add an idea" placeholder="A few words on the idea" :disabled="busy" />
      <dt-input v-model="note" type="textarea" rows="2" label="Note (optional)" placeholder="Anything the chief should know" :disabled="busy" />
      <div class="send-row">
        <dt-button importance="outlined" type="submit" :disabled="busy" data-idea-send>Send to chief to evaluate</dt-button>
        <dt-button importance="clear" kind="muted" :disabled="busy" data-idea-cancel @click="adding = false; error = ''">Cancel</dt-button>
        <span v-if="error" class="send-status send-status--warn" role="status">{{ error }}</span>
      </div>
    </form>
    <template v-if="unfolded">
      <p v-if="!ideas.length" class="muted ideas__hint" data-ideas-empty>No ideas yet.</p>
      <ul v-else class="ideas__list">
        <idea-line v-for="i in rows" :key="i.id" :idea="i" :badge="statusOf(i)" :delivery="delivery(i)" :data-idea="i.id" :data-status="i.status">
          <template v-if="open(i)" #actions>
            <dt-button size="100" importance="outlined" kind="muted" data-idea-action="accepted" @click="decide(i, 'accepted')">Accept</dt-button>
            <dt-button size="100" importance="outlined" kind="muted" data-idea-action="dropped" @click="decide(i, 'dropped')">Drop</dt-button>
          </template>
        </idea-line>
      </ul>
      <button v-if="hiddenN > 0" type="button" class="ideas__more" data-ideas-more @click="showAll = true">Show {{ hiddenN }} more</button>
      <button v-else-if="showAll && ideas.length > MAX_IDEA_ROWS" type="button" class="ideas__more" data-ideas-less @click="showAll = false">Show fewer</button>
    </template>
  </section>
</template>
