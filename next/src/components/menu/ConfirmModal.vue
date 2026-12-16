<script setup>
// A question the server asked before it will go on ("These two sit on different efforts. Merge anyway?"): a small modal that names what is affected.
import { DtButton, DtModal } from '@dialpad/dialtone-vue';

defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
  message: { type: String, required: true },
  action: { type: String, default: 'Go on' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
});
const emit = defineEmits(['confirm', 'close']);
</script>

<template>
  <dt-modal :open="open" :header-text="title" @update:open="o => { if (!o) emit('close'); }">
    <p class="confirm-modal__text">{{ message }}</p>
    <slot />
    <p v-if="error" class="pick-modal__error" role="alert">{{ error }}</p>
    <template #footer>
      <dt-button importance="clear" kind="muted" @click="emit('close')">Cancel</dt-button>
      <dt-button :disabled="busy" data-submit="confirm" @click="emit('confirm')">{{ action }}</dt-button>
    </template>
  </dt-modal>
</template>
