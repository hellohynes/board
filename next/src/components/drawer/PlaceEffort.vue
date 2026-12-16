<script setup>
// A live card that no effort holds is drawn in its own column, marked No effort yet. This row in its drawer places it: the same effort select and
// Assign as the Unassigned list on the Efforts tab (POST /api/effort-assign, a person only; agents never place a card). The board's suggestion is picked first.
import { computed, ref, watch } from 'vue';
import { DtButton, DtSelectMenu } from '@dialpad/dialtone-vue';
import { server } from '../../store.js';
import { assignOptions } from '../../lib/efforts.js';
import { assignEffort, toast } from '../../lib/drawer.js';

const props = defineProps({ card: { type: Object, required: true } });
const choices = computed(() => assignOptions(server.value.effortOptions || []));
const row = computed(() => (server.value.unassigned || []).find(r => r.cardId === props.card.id) || null);
const pick = ref('');
watch(row, r => { if (!pick.value && r && r.suggestion) pick.value = r.suggestion.effortId; }, { immediate: true });
const busy = ref(false);
async function place() {
  const to = choices.value.find(o => o.value === pick.value);
  busy.value = true;
  const ok = await assignEffort(props.card.id, pick.value);
  busy.value = false;
  if (ok) toast(`Placed on ${to ? to.label : pick.value}.`);
}
</script>

<template>
  <section class="place-effort" aria-label="No effort yet" :data-place-effort="card.id">
    <p class="place-effort__head"><span class="card__noeffort">No effort yet</span> <span class="muted">Place it on an effort; it then shows inside that effort's card.</span></p>
    <p v-if="row && row.suggestion" class="muted place-effort__hint">Suggested: {{ (choices.find(o => o.value === row.suggestion.effortId) || {}).label || row.suggestion.effortId }}{{ row.suggestion.reason ? ` (${row.suggestion.reason})` : '' }}</p>
    <div class="place-effort__row">
      <dt-select-menu v-model="pick" class="place-effort__pick" :label="`Effort for ${card.title}`" :show-label="false" size="200" :options="[{ value: '', label: 'Choose an effort' }, ...choices]" />
      <dt-button size="200" importance="outlined" :disabled="!pick || busy" data-place-effort-go @click="place">Place on effort</dt-button>
    </div>
  </section>
</template>
