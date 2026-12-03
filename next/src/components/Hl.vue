<script setup>
// Text with the search terms marked. Same <mark class="hit"> the current page uses.
import { computed } from 'vue';
import { highlightParts } from '../store.js';

const props = defineProps({ text: { type: String, default: '' } });
const parts = computed(() => highlightParts(props.text));
</script>

<template>
  <template v-for="(p, i) in parts" :key="i"><mark v-if="p.hit" class="hit">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template>
</template>
