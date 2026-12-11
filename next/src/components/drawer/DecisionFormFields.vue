<script setup>
// The form element of a decision card: the open questions (newest first), files and the route note. Send answers is in the sticky footer (DecisionFoot).
import { computed, watch } from 'vue';
import { drafts } from '../../lib/draftsSync.js';
import { decItems, decUi, sendDecision } from '../../lib/forms.js';
import { dropKey } from '../../lib/attachments.js';
import DecisionItem from './DecisionItem.vue';
import AttachExtras from './AttachExtras.vue';

const props = defineProps({ card: { type: Object, required: true } });
const zone = computed(() => `answer:${props.card.id}`);
const items = computed(() => decItems(props.card));
const sig = computed(() => JSON.stringify(drafts[props.card.id] ? drafts[props.card.id].dec : {}));
watch(sig, () => { delete decUi.send[props.card.id]; }); // typing again clears the last warning
function submit() { const w = sendDecision(props.card); if (w) decUi.send[props.card.id] = { text: w, warn: true }; else delete decUi.send[props.card.id]; }
</script>

<template>
  <form id="decision-form" :data-att-zone="zone" :class="{ 'is-drop': dropKey === zone }" novalidate @submit.prevent="submit">
    <decision-item v-for="it in items" :key="it.id" :card="card" :item="it" />
    <attach-extras :zone-key="zone" />
    <p v-if="card.route" class="muted route-note">{{ card.route.note }}</p>
  </form>
</template>
