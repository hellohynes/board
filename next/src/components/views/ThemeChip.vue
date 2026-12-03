<script setup>
// One color theme as a radio card: a swatch (the theme's surface and accent for the current mode), its name, and a check when it is the one in use.
// Dialtone has no swatch card, so this is custom: a button with role radio, built from Dialtone tokens. The swatch colors are the theme's own data.
import { computed } from 'vue';
import { DtIconCheckCircleFilled } from '@dialpad/dialtone-icons/vue';

const props = defineProps({ theme: { type: Object, required: true }, on: { type: Boolean, default: false }, mode: { type: String, default: 'light' } });
defineEmits(['pick']);
const sw = computed(() => ({ '--sf': props.theme[props.mode].surface, '--ac': props.theme[props.mode].accent }));
</script>

<template>
  <button type="button" role="radio" class="tchip" :class="{ 'tchip--on': on }" :aria-checked="String(on)" :tabindex="on ? 0 : -1" :data-theme="theme.name" :title="theme.displayName" @click="$emit('pick', theme.name)">
    <span class="tchip__sw" :style="sw"><span class="tchip__ac" /></span>
    <span class="tchip__row"><span class="tchip__name">{{ theme.displayName }}</span><span v-if="on" class="tchip__check"><dt-icon-check-circle-filled size="200" /></span></span>
  </button>
</template>
