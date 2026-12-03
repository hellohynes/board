<script setup>
// The sticky title bar of every drawer view: the title (the first focus target when the drawer opens), a line under it, the view's tools, and Close.
// Slots: tools (extra buttons before Close), quick (a full-width row under the title, pinned with it).
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconClose } from '@dialpad/dialtone-icons/vue';
import { closeDrawer } from '../../lib/drawer.js';
import Hl from '../Hl.vue';

defineProps({ title: { type: String, required: true }, sub: { type: String, default: '' }, closeLabel: { type: String, default: 'Close details' }, highlight: { type: Boolean, default: false } });
</script>

<template>
  <div class="drawer__head">
    <div>
      <h2 id="drawer-title" class="drawer__title" tabindex="-1"><hl v-if="highlight" :text="title" /><template v-else>{{ title }}</template></h2>
      <p v-if="sub" class="drawer__sub"><hl v-if="highlight" :text="sub" /><template v-else>{{ sub }}</template></p>
    </div>
    <div class="drawer__tools">
      <slot name="tools" />
      <dt-button id="drawer-close" importance="clear" kind="muted" size="200" :aria-label="closeLabel" @click="closeDrawer"><template #startIcon><dt-icon-close size="200" /></template></dt-button>
    </div>
    <slot name="quick" />
  </div>
</template>
