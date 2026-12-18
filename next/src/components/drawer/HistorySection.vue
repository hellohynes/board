<script setup>
// The card's History: every operation on it and on its effort (who, what, why), newest first, with Undo while it still applies.
// Re-read whenever an operation runs from a menu (ui.opsRev) and when the card changes.
import { computed, ref, watch } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { ui } from '../../store.js';
import { stamp } from '../../lib/clock.js';
import { fetchOps, runOp } from '../../lib/model.js';

const props = defineProps({ card: { type: Object, required: true } });
const ops = ref([]), error = ref(''), busy = ref(false);
async function load() {
  const [mine, theirs] = await Promise.all([fetchOps({ item: props.card.id }), props.card.effortId ? fetchOps({ effort: props.card.effortId }) : []]);
  const bySeq = new Map([...mine, ...theirs].map(o => [o.seq, o]));
  ops.value = [...bySeq.values()].sort((a, b) => b.seq - a.seq).slice(0, 30);
}
watch(() => [props.card.id, props.card.effortId, ui.opsRev], load, { immediate: true });
const who = o => (o.actorKind === 'human' ? 'You' : o.actor || o.actorKind);
async function undo(o) {
  busy.value = true; error.value = '';
  const r = await runOp('undo', { seq: o.seq });
  busy.value = false;
  if (!r.ok) error.value = r.error;
}
const shown = computed(() => ops.value);

</script>

<template>
  <section id="card-history" class="card-history" aria-label="History">
    <details class="card-history__acc">
      <summary class="card-history__sum"><h3 class="card-history__title">History <span class="card-history__n">{{ shown.length }}</span></h3></summary>
    <p v-if="!shown.length" class="muted">Nothing has been merged, moved, parked or tagged here yet.</p>
    <ul v-else class="card-history__list">
      <li v-for="o in shown" :key="o.seq" class="card-history__row" :class="{ 'card-history__row--undone': o.undone }" :data-op="o.op" :data-seq="o.seq">
        <div class="card-history__what">{{ o.facts }}</div>
        <div class="card-history__meta muted">{{ who(o) }} · {{ stamp(o.at) }}<template v-if="o.reason"> · {{ o.reason }}</template><template v-if="o.undone"> · undone</template></div>
        <dt-button v-if="o.undoable && o.actorKind === 'human'" size="100" importance="outlined" kind="muted" :disabled="busy" :data-undo="o.seq" @click="undo(o)">Undo</dt-button>
      </li>
    </ul>
    <p v-if="error" class="card-menu__error" role="alert">{{ error }}</p>
    </details>
  </section>
</template>
