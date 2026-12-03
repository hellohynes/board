<script setup>
// The anchor of a controlled DtCollapsible. DtCollapsible turns its own trigger off while `open` is controlled, and it emits update:open(true) at mount,
// so the open state is flipped here, by the button (Enter and Space are the button's own), and the collapsible only follows its `open` prop.
// Props: attrs (the anchor slot's aria-controls and aria-expanded), open, label, size. Emits: toggle.
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconChevronDown, DtIconChevronRight } from '@dialpad/dialtone-icons/vue';

defineProps({ attrs: { type: Object, required: true }, open: { type: Boolean, default: false }, label: { type: String, required: true }, size: { type: String, default: '200' } });
defineEmits(['toggle']);
</script>

<template>
  <dt-button importance="clear" kind="muted" :size="size" :aria-controls="attrs['aria-controls']" :aria-expanded="attrs['aria-expanded']" @click="$emit('toggle')">
    <template #startIcon><component :is="open ? DtIconChevronDown : DtIconChevronRight" class="d-collapsible__icon" size="300" /></template>
    <span class="d-collapsible__anchor-text" :title="label">{{ label }}</span>
  </dt-button>
</template>
