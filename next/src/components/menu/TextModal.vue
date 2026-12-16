<script setup>
// A step that needs one line of text (a tag, a new title): a modal with a labeled input and one action. Enter submits, Escape or Cancel closes.
import { ref, watch } from 'vue';
import { DtButton, DtInput, DtModal } from '@dialpad/dialtone-vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
  label: { type: String, required: true },
  description: { type: String, default: '' },
  action: { type: String, default: 'Save' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
});
const emit = defineEmits(['submit', 'close']);
const text = ref('');
watch(() => props.open, o => { if (o) text.value = ''; });
const submit = () => { if (text.value.trim() && !props.busy) emit('submit', text.value.trim()); };
</script>

<template>
  <dt-modal :open="open" :header-text="title" @update:open="o => { if (!o) emit('close'); }">
    <form class="text-modal" @submit.prevent="submit">
      <dt-input v-model="text" :label="label" :description="description" />
      <p v-if="error" class="pick-modal__error" role="alert">{{ error }}</p>
    </form>
    <slot />
    <template #footer>
      <dt-button importance="clear" kind="muted" @click="emit('close')">Cancel</dt-button>
      <dt-button :disabled="busy || !text.trim()" data-submit="text" @click="submit">{{ action }}</dt-button>
    </template>
  </dt-modal>
</template>
