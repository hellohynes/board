<script setup>
// The delivery line of one send: Sent to X / Sending… / Failed to send with the error and a Retry button.
// kind "comment" says "Delivered to" and "Not delivered"; answers and chat say "Sent to" and "Failed to send" (statusHtml in app/src/board.js).
import { DtButton } from '@dialpad/dialtone-vue';
import { retry, targetLabel } from '../../lib/forms.js';

const props = defineProps({ m: { type: Object, required: true } });
const cm = props.m.kind === 'comment';
</script>

<template>
  <span v-if="m.status === 'sent'" class="cmt__sent">{{ cm ? 'Delivered to ' + (targetLabel(m) === 'the chief of staff' ? 'the chief' : targetLabel(m)) : 'Sent to ' + targetLabel(m) }}</span>
  <span v-else-if="m.status === 'sending'" class="cmt__pending">Sending…</span>
  <template v-else-if="m.status === 'failed'">
    <span class="cmt__failed">{{ cm ? 'Not delivered' : 'Failed to send' }}</span><span class="cmt__err">{{ m.error || '' }}</span>
    <dt-button importance="outlined" size="100" type="button" :data-retry="m.clientId" @click="retry(m.clientId)">Retry</dt-button>
  </template>
</template>
