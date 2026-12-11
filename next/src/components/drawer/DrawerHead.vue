<script setup>
// The sticky title bar of every drawer view: the title (plain text: the drawer itself takes focus on open), a line under it, the view's tools, and Close.
// Slots: tools (extra buttons before Close), meta (a row under the line below the title, e.g. a card's short code), quick (a full-width row under the title, pinned with it).
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconClose } from '@dialpad/dialtone-icons/vue';
import { closeDrawer } from '../../lib/drawer.js';
import Hl from '../Hl.vue';

defineProps({ title: { type: String, required: true }, sub: { type: String, default: '' }, closeLabel: { type: String, default: 'Close details' }, highlight: { type: Boolean, default: false } });
</script>

<template>
  <div class="drawer__head">
    <div>
      <h2 id="drawer-title" class="drawer__title"><hl v-if="highlight" :text="title" /><template v-else>{{ title }}</template></h2>
      <p v-if="sub" class="drawer__sub"><hl v-if="highlight" :text="sub" /><template v-else>{{ sub }}</template></p>
      <slot name="meta" />
    </div>
    <div class="drawer__tools">
      <slot name="tools" />
      <dt-button id="drawer-close" importance="clear" kind="muted" size="400" :aria-label="closeLabel" @click="closeDrawer"><template #startIcon><dt-icon-close size="400" /></template></dt-button>
    </div>
    <slot name="quick" />
  </div>
</template>
