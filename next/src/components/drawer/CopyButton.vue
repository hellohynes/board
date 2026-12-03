<script setup>
// "Copy" / "Copy path": puts the text on the clipboard and says "Copied" for a moment.
import { ref } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { copyToClipboard } from '../../lib/copy.js';

const props = defineProps({ text: { type: String, default: '' }, label: { type: String, default: 'Copy' } });
const done = ref(false);
function copy() { copyToClipboard(props.text).then(() => { done.value = true; setTimeout(() => { done.value = false; }, 1600); }); }
</script>

<template>
  <dt-button class="copy" :class="{ done }" importance="clear" kind="muted" size="100" type="button" @click="copy">{{ done ? 'Copied' : label }}</dt-button>
</template>
