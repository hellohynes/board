<script setup>
// A person's avatar: the picture when it loads, their initials when there is none or the page may not load it
// (the board's content policy only allows its own images and data URLs).
import { ref, watch } from 'vue';
import { DtAvatar } from '@dialpad/dialtone-vue';

const props = defineProps({ name: { type: String, default: '' }, src: { type: String, default: null } });
const loaded = ref(false);
watch(() => props.src, src => {
  loaded.value = false;
  if (!src) return;
  const img = new Image();
  img.onload = () => { if (props.src === src) loaded.value = true; };
  img.src = src;
}, { immediate: true });
</script>

<template>
  <dt-avatar :full-name="name" :seed="name" size="200" :image-src="loaded ? src : ''" :image-alt="loaded ? '' : undefined" />
</template>
