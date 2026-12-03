<script setup>
// One entry in the chat thread: a reply from a chief (left) or a message you sent (right) with its files and delivery state.
// Text is markdown (lib/views/md.js); a Copy button in a code block copies that block.
import { computed } from 'vue';
import { md } from '../../lib/views/md.js';
import { copyText } from '../../lib/copy.js';
import AttItems from '../drawer/AttItems.vue';
import SendState from '../drawer/SendState.vue';

const props = defineProps({ m: { type: Object, required: true }, at: { type: String, default: '' } });
const html = computed(() => (props.m.text ? md(props.m.text) : ''));
function click(e) {
  const btn = e.target.closest && e.target.closest('[data-copy]'); if (!btn) return;
  const code = btn.closest('.codeblock')?.querySelector('code');
  if (code) copyText(btn, code.textContent);
}
</script>

<template>
  <li v-if="m.reply" class="msg msg--reply">
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div class="msg__bubble" @click="click" v-html="html" />
    <div class="msg__meta"><span class="cmt__who">{{ m.who }}</span> · {{ at }}</div>
  </li>
  <li v-else class="msg">
    <div class="msg__bubble">
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div v-if="html" class="md-host" @click="click" v-html="html" />
      <att-items v-if="m.files && m.files.length" :files="m.files" />
    </div>
    <div class="msg__meta">{{ at }} · <send-state :m="{ status: m.status, error: m.error, clientId: m.clientId, kind: 'chat', to: m.to, deliveredTo: m.deliveredTo }" /></div>
  </li>
</template>
