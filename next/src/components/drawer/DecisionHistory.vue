<script setup>
// Everything already sent on a decision card, read-only and folded by default: one group per send, newest first, each answer with its question, note and time.
// "Change this answer" moves a question back into the open form above; the old answer stays here until a new one is sent. Source: card.decision.rounds.history (lib/rounds.mjs).
import { computed, nextTick } from 'vue';
import { DtButton, DtCollapsible } from '@dialpad/dialtone-vue';
import { decItems, decUi, jumpToQuestion, reopenQuestion } from '../../lib/forms.js';
import { stamp } from '../../lib/clock.js';
import CollapseAnchor from './CollapseAnchor.vue';
import Markdown from './Markdown.vue';
import AttItems from './AttItems.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const groups = computed(() => (props.card.decision.rounds && props.card.decision.rounds.history) || []);
const total = computed(() => groups.value.reduce((n, g) => n + g.answers.length, 0));
const isOpen = computed(() => !!decUi.hist[props.card.id]);
const inForm = computed(() => new Set(decItems(props.card).map(it => it.id)));
function change(a) { reopenQuestion(props.card, a.id); nextTick(() => jumpToQuestion(a.id)); }
</script>

<template>
  <section v-if="groups.length" id="dec-history" class="dec-history">
    <dt-collapsible :open="isOpen" anchor-text="History">
      <template #anchor="{ attrs }"><collapse-anchor :attrs="attrs" :open="isOpen" :label="`History (${total})`" size="300" @toggle="decUi.hist[card.id] = !isOpen" /></template>
      <template #content>
        <div v-for="g in groups" :key="g.id" class="dec-round" :data-round="g.id">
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
              <span v-if="a.current && inForm.has(a.id)" class="muted">Open above for a new answer.</span>
              <dt-button v-else-if="a.current && a.askable" link type="button" :data-change="a.id" @click="change(a)">Change this answer</dt-button>
            </li>
          </ul>
          <att-items v-if="g.files && g.files.length" :files="g.files" />
        </div>
      </template>
    </dt-collapsible>
  </section>
</template>
