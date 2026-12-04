<script setup>
// The notice at the bottom of the window ("Archived "title"" with Undo, "Restored ...", "No card with this id").
import { DtButton, DtToast } from '@dialpad/dialtone-vue';
import { hideToast, setArchived } from '../../lib/drawer.js';
import { ui } from '../../store.js';

function undo(id) { setArchived(id, false); hideToast(); }
</script>

<template>
  <div v-if="ui.toast" id="toast" class="toast-host">
    <dt-toast open :show-close="false" :show-icon="false" role="status" important :message="ui.toast.text">
      <template v-if="ui.toast.undoId" #action><dt-button importance="clear" size="100" :data-restore="ui.toast.undoId" @click="undo(ui.toast.undoId)">Undo</dt-button></template>
      <template v-else-if="ui.toast.action" #action><dt-button importance="clear" size="100" data-toast-action @click="ui.toast.action.run()">{{ ui.toast.action.label }}</dt-button></template>
    </dt-toast>
  </div>
</template>
