<script setup>
// A live card that sits in no effort, with the picker that puts it in one ("Put in effort"). The picker starts on `initial` (the effort whose id is the
// card's stream, when there is one). One operation per move (move_item), so each has its own Undo.
import { computed, ref } from 'vue';
import { DtButton, DtSelectMenu } from '@dialpad/dialtone-vue';
import { placeCard } from '../../lib/organizeApi.js';

const props = defineProps({
  card: { type: Object, required: true },
  targets: { type: Array, required: true }, // [{ value, label }]
  initial: { type: String, default: '' },
  note: { type: String, default: '' }, // shown after the kind, e.g. the stream a card names that has no effort
});
const pick = ref(props.initial);
const busy = ref(false);
const options = computed(() => [{ value: '', label: 'Choose an effort' }, ...props.targets]);
async function place() {
  const target = props.targets.find(t => t.value === pick.value);
  if (!target) return;
  busy.value = true;
  try { await placeCard(props.card, target); } finally { busy.value = false; }
}
</script>

<template>
  <li class="ocard" :data-ocard="card.id">
    <span class="ocard__title">{{ card.title }}</span>
    <span class="orow__id">{{ note ? `${note} · ` : '' }}{{ card.kind }}</span>
    <dt-select-menu v-model="pick" class="ocard__pick" :options="options" :label="`Effort for ${card.title}`" :show-label="false" size="100" />
    <dt-button size="100" importance="outlined" kind="muted" type="button" :disabled="busy || !pick" data-act="place" @click="place">Put in effort</dt-button>
  </li>
</template>
