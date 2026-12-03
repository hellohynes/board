<script setup>
// "Agent working / idle / blocked / done": a dot plus text, so a terminal that finished never reads as the card being Done, Idle or Blocked.
// Custom: Dialtone's presence dot is for people, and this is plain text next to the card's one badge.
import { computed } from 'vue';
import { rel } from '../store.js';
import Hl from './Hl.vue';

const props = defineProps({ card: { type: Object, required: true }, agent: { type: Object, required: true } });
const LABEL = { working: 'Agent working', idle: 'Agent idle', blocked: 'Agent blocked', done: 'Agent done', gone: 'Terminal gone' };
const title = computed(() => props.card.terminal + (props.agent.name ? ' · ' + props.agent.name : '') + (props.agent.since ? ' · changed ' + rel(Date.parse(props.agent.since)) : ''));
</script>

<template>
  <span class="agent" :class="`agent--${agent.state}`" :title="title"><span class="agent__dot" aria-hidden="true" /><hl :text="LABEL[agent.state]" /><span class="sr-only"><hl text=" (agent)" /></span></span>
</template>
