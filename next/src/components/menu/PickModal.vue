<script setup>
// A step that needs input, as Dialtone documents it: a modal (it traps focus, closes on Escape or the backdrop) with a search box and a list of rows to pick from.
// The caller owns the list and what a pick does; this only shows it. Used by the card menu (move), the efforts table (merge target) and the drop-merge question.
import { computed, ref, watch } from 'vue';
import { DtButton, DtInput, DtListItem, DtModal, DtText } from '@dialpad/dialtone-vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
  label: { type: String, default: 'Search' },
  options: { type: Array, required: true }, // [{ id, label, sub? }]
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
  newLabel: { type: String, default: '' }, // when set, a first row that is always shown (a search never hides it) and emits `new` instead of a pick
});
const emit = defineEmits(['pick', 'new', 'close']);
const q = ref('');
watch(() => props.open, o => { if (o) q.value = ''; });
const shown = computed(() => {
  const ts = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  return props.options.filter(o => ts.every(t => `${o.label} ${o.sub || ''} ${o.id}`.toLowerCase().includes(t))).slice(0, 40);
});
</script>

<template>
  <dt-modal :open="open" :header-text="title" modal-class="pick-modal" @update:open="o => { if (!o) emit('close'); }">
    <dt-input v-model="q" :label="label" placeholder="Type to search" />
    <ul class="pick-modal__list" :aria-label="title">
      <dt-list-item v-if="newLabel" data-pick-new :disabled="busy" @click="!busy && emit('new')">
        <span class="pick-modal__label">{{ newLabel }}</span>
      </dt-list-item>
      <dt-list-item v-for="o in shown" :key="o.id" :data-pick="o.id" :disabled="busy" @click="!busy && emit('pick', o)">
        <span class="pick-modal__label">{{ o.label }}</span>
        <dt-text v-if="o.sub" as="span" variant="body-sm" tone="secondary" class="pick-modal__sub">{{ o.sub }}</dt-text>
      </dt-list-item>
      <li v-if="!shown.length && !newLabel" class="pick-modal__none">Nothing matches.</li>
    </ul>
    <p v-if="error" class="pick-modal__error" role="alert">{{ error }}</p>
    <template #footer><dt-button importance="clear" kind="muted" @click="emit('close')">Cancel</dt-button></template>
  </dt-modal>
</template>
