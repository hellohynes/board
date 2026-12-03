<script setup>
// The image preview: one DtModal (it traps Tab inside, closes on Esc or a click outside, and starts on its Close button).
// Opening is ui.lightbox = { url, name, from }; closing puts focus back on the thumbnail (closeZoom in lib/drawer.js).
import { DtModal } from '@dialpad/dialtone-vue';
import { closeZoom } from '../../lib/drawer.js';
import { ui } from '../../store.js';
</script>

<template>
  <dt-modal v-if="ui.lightbox" id="lightbox" open modal :header-text="ui.lightbox.name" modal-class="lightbox" @update:open="v => { if (!v) closeZoom(); }">
    <img id="lightbox-img" class="lightbox__img" :src="ui.lightbox.url" :alt="ui.lightbox.name">
  </dt-modal>
</template>
