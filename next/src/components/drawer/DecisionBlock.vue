<script setup>
// One block inside a decision (built by the server from the session decision folders): link, evidence, markdown, code, matrix. Any other type says so.
import { computed } from 'vue';
import { DtButton, DtCollapsible } from '@dialpad/dialtone-vue';
import { DtIconExternalLink } from '@dialpad/dialtone-icons/vue';
import Markdown from './Markdown.vue';
import CopyButton from './CopyButton.vue';
import Hl from '../Hl.vue';

// bare: inside a card-level collapsible (DecisionContext), which already carries the title, so no title or evidence fold of its own.
const props = defineProps({ block: { type: Object, required: true }, bare: { type: Boolean, default: false } });
const b = computed(() => props.block);
const isUrl = computed(() => /^https?:\/\//i.test(b.value.path || ''));
const items = computed(() => b.value.items || []);
const numbered = computed(() => items.value.length && items.value.every(i => /^\d+\.\s/.test(i)));
const MARK = { yes: '✓', no: '✗', unknown: '?' };
// a fence long enough that backticks inside the code cannot close it
function fence(text, lang) { let n = 3; (String(text).match(/`+/g) || []).forEach(x => { if (x.length >= n) n = x.length + 1; }); const f = '`'.repeat(n); return f + (lang || '') + '\n' + text + '\n' + f; }
const cell = (r, x) => ((b.value.cells || {})[r.id] || {})[x.id];
</script>

<template>
  <template v-if="bare && b.type === 'evidence'">
    <ol v-if="numbered" class="steps"><li v-for="(i, k) in items" :key="k"><markdown :text="i.replace(/^\d+\.\s/, '')" /></li></ol>
    <ul v-else class="dec-list"><li v-for="(i, k) in items" :key="k"><markdown :text="i" /></li></ul>
  </template>
  <dt-collapsible v-else-if="b.type === 'evidence'" class="dec-block dec-evidence" :open="b.open !== false" :anchor-text="b.title || 'Evidence'">
    <template #content>
      <ol v-if="numbered" class="steps"><li v-for="(i, k) in items" :key="k"><markdown :text="i.replace(/^\d+\.\s/, '')" /></li></ol>
      <ul v-else class="dec-list"><li v-for="(i, k) in items" :key="k"><markdown :text="i" /></li></ul>
    </template>
  </dt-collapsible>
  <section v-else class="dec-block">
    <h4 v-if="(b.title || (b.snapshot && b.label)) && !bare" class="dec-block__title"><hl :text="b.title || b.label" /></h4>
    <template v-if="b.type === 'link' && b.snapshot">
      <markdown :text="b.snapshot.text" headings />
      <p v-if="b.snapshot.truncated" class="muted dec-note-line">This file is over 200 KB; only the first 200 KB is shown here.</p>
    </template>
    <div v-else-if="b.type === 'link'" class="dec-box">
      <div class="dec-box__bar"><span class="dec-box__name"><hl :text="b.label || ''" /></span><copy-button :text="b.path || ''" label="Copy path" /></div>
      <div class="dec-box__body">
        <p v-if="isUrl"><dt-button :href="b.path" target="_blank" rel="noopener noreferrer" importance="outlined" size="200"><hl :text="b.label || b.path" /> <dt-icon-external-link size="200" /></dt-button></p>
        <p class="dec-path"><hl :text="b.path || ''" /></p>
        <p v-if="b.snapshotNote" class="muted dec-note-line">The text could not be copied onto the card ({{ b.snapshotNote }}), so only the path is shown.</p>
      </div>
    </div>
    <div v-else-if="b.type === 'markdown'" class="dec-box">
      <div class="dec-box__bar"><span class="dec-box__name"><hl :text="b.filename || ''" /></span><copy-button :text="b.text || ''" /></div>
      <div class="dec-box__body"><markdown :text="b.text" headings /></div>
    </div>
    <template v-else-if="b.type === 'code'">
      <p v-if="b.filename" class="muted"><hl :text="b.filename" /></p>
      <markdown :text="fence(b.text || '', b.language || '')" />
    </template>
    <div v-else-if="b.type === 'matrix'" class="dec-matrix">
      <table>
        <thead><tr><th /><th v-for="x in b.shapes || []" :key="x.id"><hl :text="x.label" /></th></tr></thead>
        <tbody>
          <tr v-for="r in b.requirements || []" :key="r.id">
            <th scope="row"><hl :text="r.label" /></th>
            <td v-for="x in b.shapes || []" :key="x.id">{{ MARK[cell(r, x)] || '?' }}<span class="sr-only"> {{ cell(r, x) || 'unknown' }}</span></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="muted">A "{{ b.type }}" block is not shown on the board. Open the decision page for it.</p>
  </section>
</template>
