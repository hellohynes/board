<script setup>
// Everything already sent on a decision card, read-only and folded by default: one group per send, newest first, each answer with its question, note and time.
// "Change this answer" moves a question back into the open form above; the old answer stays here until a new one is sent. Source: card.decision.rounds.history (lib/rounds.mjs).
// An effort that asked in several rounds keeps one card: the older rounds follow as read-only groups titled "Round N" (card.decision.rounds.earlier, lib/collapse.mjs).
// Opening an older round's id or code opens this card with that round's group shown.
import { computed, nextTick, onMounted } from 'vue';
import { DtButton, DtCollapsible } from '@dialpad/dialtone-vue';
import { ui } from '../../store.js';
import { decItems, decUi, jumpToQuestion, reopenQuestion } from '../../lib/forms.js';
import { stamp } from '../../lib/clock.js';
import CollapseAnchor from './CollapseAnchor.vue';
import Markdown from './Markdown.vue';
import AttItems from './AttItems.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const own = computed(() => (props.card.decision.rounds && props.card.decision.rounds.history) || []);
const earlier = computed(() => (props.card.decision.rounds && props.card.decision.rounds.earlier) || []);
// One section per round: this card's own sends first (no title), then each older round, newest first.
const sections = computed(() => [{ key: 'own', title: '', groups: own.value, unanswered: [] }, ...earlier.value.map(e => ({ key: e.id, title: `Round ${e.round}`, groups: e.history, unanswered: e.unanswered || [] }))]
  .filter(sec => sec.groups.length || sec.unanswered.length));
const total = computed(() => sections.value.reduce((n, sec) => n + sec.groups.reduce((m, g) => m + g.answers.length, 0), 0));
const isOpen = computed(() => !!decUi.hist[props.card.id]);
const inForm = computed(() => new Set(decItems(props.card).map(it => it.id)));
function change(a) { reopenQuestion(props.card, a.id); nextTick(() => jumpToQuestion(a.id)); }
// An older round's link opened this card: unfold History and bring that round into view.
onMounted(() => {
  const want = ui.view && ui.view.type === 'card' ? ui.view.round : null;
  if (!want || !earlier.value.some(e => e.id === want)) return;
  decUi.hist[props.card.id] = true;
  nextTick(() => { const el = document.querySelector(`[data-earlier-round="${CSS.escape(want)}"]`); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' }); });
});
</script>

<template>
  <section v-if="sections.length" id="dec-history" class="dec-history">
    <dt-collapsible :open="isOpen" anchor-text="History">
      <template #anchor="{ attrs }"><collapse-anchor :attrs="attrs" :open="isOpen" :label="`History (${total})`" size="300" @toggle="decUi.hist[card.id] = !isOpen" /></template>
      <template #content>
        <div v-for="sec in sections" :key="sec.key" :data-earlier-round="sec.title ? sec.key : null">
          <h3 v-if="sec.title" class="dec-round__h dec-round__h--round"><hl :text="sec.title" /></h3>
          <p v-if="sec.unanswered.length" class="muted">Not answered: <hl :text="sec.unanswered.map(u => u.title).join(', ')" /></p>
          <div v-for="g in sec.groups" :key="g.id" class="dec-round" :data-round="g.id">
            <h4 class="dec-round__h"><hl :text="g.page ? 'Decided on the decision page' : 'Sent ' + stamp(g.at)" /></h4>
            <ul class="dec-round__list">
              <li v-for="a in g.answers" :key="a.id" class="dec-hist" :data-hist="a.id">
                <span class="dec-hist__q"><hl :text="a.title" /></span>
                <span v-if="a.noteOnly" class="muted">Left open, with a note.</span>
                <markdown v-else-if="a.type === 'text' && a.text" :text="a.text" />
                <strong v-else class="dec-hist__a"><hl :text="a.text" /></strong>
                <markdown v-if="a.note" :text="'Note: ' + a.note" />
                <span v-if="a.replaced" class="muted">Replaced by a newer answer.</span>
                <span v-else-if="a.escape === 'none'" class="muted">You asked for a clearer question.</span>
                <template v-if="!sec.title">
                  <span v-if="a.current && inForm.has(a.id)" class="muted">Open above for a new answer.</span>
                  <dt-button v-else-if="a.current && a.askable" link type="button" :data-change="a.id" @click="change(a)">Change this answer</dt-button>
                </template>
              </li>
            </ul>
            <att-items v-if="g.files && g.files.length" :files="g.files" />
          </div>
        </div>
      </template>
    </dt-collapsible>
  </section>
</template>
