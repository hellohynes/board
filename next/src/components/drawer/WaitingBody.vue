<script setup>
// A plain card that waits on you: what is waiting, an optional live link, click steps, then the option form.
import { DtLink } from '@dialpad/dialtone-vue';
import { DtIconExternalLink } from '@dialpad/dialtone-icons/vue';
import Markdown from './Markdown.vue';
import OptionForm from './OptionForm.vue';
import Hl from '../Hl.vue';

defineProps({ card: { type: Object, required: true } });
</script>

<template>
  <section><h3><hl text="What is waiting on you" /></h3><markdown :text="card.drawer.summary" /></section>
  <section v-if="card.drawer.link">
    <h3><hl text="Live link" /></h3>
    <p><dt-link :href="card.drawer.link.url" target="_blank" rel="noopener noreferrer"><hl :text="card.drawer.link.label" /> <dt-icon-external-link size="200" /></dt-link></p>
  </section>
  <section v-if="card.drawer.steps && card.drawer.steps.length">
    <h3><hl text="Click steps" /></h3>
    <ol class="steps"><li v-for="(s, i) in card.drawer.steps" :key="i"><markdown :text="s" /></li></ol>
  </section>
  <option-form :card="card" />
</template>
