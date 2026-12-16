<script setup>
// The question after a card is dropped on another: always for two efforts (a whole effort moves), and for two items when the server asks (they sit on different efforts).
import { cancelAsk, drag, merge } from '../../lib/dragmerge.js';
import ConfirmModal from './ConfirmModal.vue';
</script>

<template>
  <confirm-modal v-if="drag.ask" open :title="drag.ask && drag.ask.kind === 'effort' ? 'Merge these efforts?' : 'Merge these cards?'" :message="drag.ask ? drag.ask.message : ''" action="Merge" :busy="drag.busy" :error="drag.error" @confirm="merge(drag.ask, true)" @close="cancelAsk" />
</template>
