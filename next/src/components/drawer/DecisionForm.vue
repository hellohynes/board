<script setup>
// The decision form. Once every question has an answer it folds into "Answer again"; the fold opens by itself while an unsent draft waits in it.
// Drafts live in lib/draftsSync.js (see DecisionItem), so the form keeps what you typed through every state push and reload.
import { computed, watch } from 'vue';
import { DtCollapsible } from '@dialpad/dialtone-vue';
import { hasDecDraft } from '../../lib/draftsSync.js';
import { decAnswered, decUi } from '../../lib/forms.js';
import CollapseAnchor from './CollapseAnchor.vue';
import DecisionFormFields from './DecisionFormFields.vue';

const props = defineProps({ card: { type: Object, required: true } });
const answered = computed(() => decAnswered(props.card)); // fold the form away only once every question has an answer
const waiting = computed(() => hasDecDraft(props.card.id));
// The fold state lives in decUi so the pinned count and the footer follow it.
decUi.fold[props.card.id] = waiting.value;
watch(waiting, v => { decUi.fold[props.card.id] = v; }); // a send empties the draft and folds the form again
const foldOpen = computed(() => !!decUi.fold[props.card.id]);
</script>

<template>
  <dt-collapsible v-if="answered" class="dec-again" :open="foldOpen" anchor-text="Answer again">
    <template #anchor="{ attrs }"><collapse-anchor :attrs="attrs" :open="foldOpen" label="Answer again" size="300" @toggle="decUi.fold[card.id] = !foldOpen" /></template>
    <template #content>
      <p class="muted">A second send is saved next to the first and the chief receives both.</p>
      <decision-form-fields :card="card" />
    </template>
  </dt-collapsible>
  <decision-form-fields v-else :card="card" />
</template>
