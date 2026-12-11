<script setup>
// Under a card's title: its short code (C-4F2A) with Copy, Copy link, and "Ask the chief about this card". Asking does not comment on the card:
// the board types one line into the chief's terminal and this shows where it went.
import { computed, ref } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { postJson } from '../../store.js';
import { askChiefLine, cardLink } from '../../lib/askchief.js';
import CopyButton from './CopyButton.vue';
import '../../styles/cardcode.css';

const props = defineProps({ card: { type: Object, required: true } });
const link = computed(() => cardLink(location.origin + location.pathname, props.card.id));
const sending = ref(false), result = ref('');
async function ask() {
  sending.value = true; result.value = '';
  try { result.value = askChiefLine(await postJson('/api/ask-chief', { cardId: props.card.id })); }
  catch { result.value = askChiefLine(null); }
  finally { sending.value = false; }
}
</script>

<template>
  <div v-if="card.code" class="card-code">
    <span class="card-code__chip" :title="`Short code: quote it to an agent as re: ${card.code}`">{{ card.code }}</span>
    <copy-button :text="card.code" label="Copy" />
    <copy-button :text="link" label="Copy link" />
    <dt-button importance="clear" kind="muted" size="100" type="button" :disabled="sending" :data-ask-chief="card.id" title="Send the chief a message about this card (it is not added to the card's comments)" @click="ask">Ask the chief</dt-button>
    <span v-if="result" class="card-code__result" role="status">{{ result }}</span>
  </div>
</template>
