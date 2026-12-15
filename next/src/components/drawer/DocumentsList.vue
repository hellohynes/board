<script setup>
// The documents attached to a card (written with bin/doc.mjs --card, or doc_put): title, kind and day, and the body when one is opened.
// The list is read when the drawer opens and when the window gets focus again (a document written from a terminal has no push); bodies are read on open.
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { DtBadge } from '@dialpad/dialtone-vue';
import Markdown from './Markdown.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const docs = ref([]), bodies = ref({});
const load = () => fetch(`/api/documents?card=${encodeURIComponent(props.card.id)}`).then(r => r.json()).then(j => { docs.value = j.documents || []; }).catch(() => {});
function opened(d, e) {
  if (!e.target.open || bodies.value[d.id] !== undefined) return;
  bodies.value = { ...bodies.value, [d.id]: '' };
  fetch(`/api/documents/${d.id}`).then(r => r.json()).then(j => { bodies.value = { ...bodies.value, [d.id]: j.document ? j.document.body : 'Could not read this document.' }; })
    .catch(() => { bodies.value = { ...bodies.value, [d.id]: 'Could not read this document.' }; });
}
onMounted(() => { load(); window.addEventListener('focus', load); });
onBeforeUnmount(() => window.removeEventListener('focus', load));
</script>

<template>
  <section v-if="docs.length" class="drawer__docs" aria-labelledby="docs-h" data-documents>
    <h3 id="docs-h"><hl text="Documents" /></h3>
    <ul class="docs">
      <li v-for="d in docs" :key="d.id" class="docs__item">
        <details :data-doc="d.id" @toggle="opened(d, $event)">
          <summary class="docs__sum"><span class="docs__title"><hl :text="d.title" /></span><span class="docs__kind"><dt-badge :text="d.kind" /></span><span class="muted docs__day">{{ d.day }}</span></summary>
          <div class="docs__body"><markdown v-if="bodies[d.id]" :text="bodies[d.id]" /><p v-else class="muted">Loading…</p></div>
        </details>
      </li>
    </ul>
  </section>
</template>
