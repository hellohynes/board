<script setup>
// Card text is markdown: marked turns it into an HTML string (raw HTML escaped, links limited to http(s)/mailto, images dropped; see lib/views/md.js).
// Dialtone has no component that renders markdown, so the string goes in through v-html. Search matches are marked in the string.
// The Copy button inside a code block is handled here (one click handler for the whole block of text).
import { computed } from 'vue';
import { md } from '../../lib/views/md.js';
import { highlightHtml } from '../../lib/highlight.js';
import { copyText } from '../../lib/copy.js';

const props = defineProps({ text: { type: String, default: '' }, headings: { type: Boolean, default: false } });
const html = computed(() => highlightHtml(md(props.text, props.headings)));

function click(e) {
  const btn = e.target.closest && e.target.closest('[data-copy]'); if (!btn) return;
  const code = btn.closest('.codeblock')?.querySelector('code');
  if (code) copyText(btn, code.textContent);
}
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -->
  <div class="md-host" @click="click" v-html="html" />
</template>
