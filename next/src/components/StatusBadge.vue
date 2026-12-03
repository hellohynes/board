<script setup>
// The card's one badge: its state. Meaning is always in the label text; the color only repeats it.
import { computed } from 'vue';
import { DtBadge } from '@dialpad/dialtone-vue';
import { badgeFor } from '../lib/columns.js';
import Hl from './Hl.vue';

const props = defineProps({ status: { type: String, required: true } });
const spec = computed(() => badgeFor(props.status));
</script>

<template>
  <dt-badge :type="spec.type" :decoration="spec.decoration"><hl :text="status" /></dt-badge>
</template>
