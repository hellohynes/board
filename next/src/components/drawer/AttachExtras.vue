<script setup>
// What every composer carries under its text field: the tray of attached files, the Attach button with its hidden file picker, the hint,
// and the "Not attached" line. The zone key is also the form's data-att-zone, which paste and drop use to find the tray.
import { ref } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconPaperclip } from '@dialpad/dialtone-icons/vue';
import { ATT_ACCEPT, ATT_HINT, addFiles, attList, messages } from '../../lib/attachments.js';
import AttItems from './AttItems.vue';

const props = defineProps({ zoneKey: { type: String, required: true } });
const picker = ref(null);
const onPick = e => { addFiles(props.zoneKey, e.target.files, false); e.target.value = ''; };
</script>

<template>
  <div v-if="attList(zoneKey).length" class="att-tray" :data-att-tray="zoneKey"><att-items :files="attList(zoneKey)" removable :zone-key="zoneKey" /></div>
  <div class="att-row">
    <dt-button importance="clear" kind="muted" size="100" type="button" :data-attach="zoneKey" @click="picker.click()">
      <template #startIcon><dt-icon-paperclip size="200" /></template>Attach
    </dt-button>
    <input ref="picker" type="file" class="sr-only" tabindex="-1" multiple :accept="ATT_ACCEPT" :data-file="zoneKey" aria-label="Attach files" @change="onPick">
    <span class="att-hint">{{ ATT_HINT }}</span>
  </div>
  <p class="att-msg" role="alert" :data-att-msg="zoneKey">{{ messages[zoneKey] || '' }}</p>
</template>
