<script setup>
// The files of one tray (removable) or of a sent message (not removable). An image is a thumbnail button that opens the lightbox; any other file is a chip.
import { DtButton, DtLink } from '@dialpad/dialtone-vue';
import { DtIconClose, DtIconFile, DtIconFilePdf, DtIconFileText } from '@dialpad/dialtone-icons/vue';
import { fileIcon, fmtSize, removeAtt } from '../../lib/attachments.js';
import { ui } from '../../store.js';

const props = defineProps({ files: { type: Array, default: () => [] }, removable: { type: Boolean, default: false }, zoneKey: { type: String, default: '' } });
const isImg = f => f.url && /^image\//.test(f.type || 'image/');
const icons = { pdf: DtIconFilePdf, text: DtIconFileText, file: DtIconFile };
const zoom = (f, e) => { ui.lightbox = { url: f.url, name: f.name, from: e.currentTarget }; };
function remove(f, e) {
  const zone = e.currentTarget.closest('[data-att-zone]');
  removeAtt(props.zoneKey, f.id);
  const ta = zone && zone.querySelector('textarea'); if (ta) ta.focus();
}
</script>

<template>
  <template v-for="f in files" :key="f.id || f.url || f.name">
    <span v-if="isImg(f)" class="att att--img">
      <button type="button" class="att__open" :data-zoom="f.url" :data-name="f.name" :aria-label="`Enlarge ${f.name}`" @click="zoom(f, $event)"><img :src="f.url" :alt="f.name"></button>
      <dt-button v-if="removable" class="att__x" circle importance="outlined" size="100" :aria-label="`Remove ${f.name}`" @click="remove(f, $event)"><template #startIcon><dt-icon-close size="100" /></template></dt-button>
    </span>
    <span v-else class="att att--file">
      <component :is="icons[fileIcon(f)]" size="200" />
      <dt-link v-if="f.url" class="att__name" tone="unstyled" :href="f.url" target="_blank" rel="noopener" :title="f.name">{{ f.name }}</dt-link>
      <span v-else class="att__name" :title="f.name">{{ f.name }}</span>
      <span class="att__size">{{ fmtSize(f.size) }}</span>
      <dt-button v-if="removable" class="att__x" circle importance="outlined" size="100" :aria-label="`Remove ${f.name}`" @click="remove(f, $event)"><template #startIcon><dt-icon-close size="100" /></template></dt-button>
    </span>
  </template>
</template>
