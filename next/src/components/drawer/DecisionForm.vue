<script setup>
// The open questions of a decision card, always the main form, newest first. Answered questions are not here: they sit read-only in History below (DecisionHistory),
// where "Change this answer" moves one back. With nothing open the section says so calmly. Drafts live in lib/draftsSync.js (see DecisionItem), so a push or reload keeps what you typed.
import { computed } from 'vue';
import { decItems } from '../../lib/forms.js';
import DecisionFormFields from './DecisionFormFields.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const items = computed(() => decItems(props.card));
const sent = computed(() => !!(props.card.decision.rounds && props.card.decision.rounds.history.length));
</script>

<template>
  <section v-if="items.length">
    <h3><hl :text="items.length > 1 ? 'Your answers' : 'Your answer'" /></h3>
    <decision-form-fields :card="card" />
  </section>
  <section v-else class="dec-done">
    <h3><hl :text="sent ? 'All answered' : 'Nothing is open'" /></h3>
    <p class="muted">{{ sent ? 'Everything you sent is in History below. If the agent asks something new, it shows up here.' : 'There is no open question on this card.' }}</p>
  </section>
</template>
