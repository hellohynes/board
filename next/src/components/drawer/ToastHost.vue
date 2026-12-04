<script setup>
// The notice at the bottom right ("Archived "title"" with Undo, "Restored ...", "No card with this id"),
// and the column-width question after a resize ("Update all columns with this width?", Update / Close, with a don't-ask option).
import { ref } from 'vue';
import { DtButton, DtCheckbox, DtToast } from '@dialpad/dialtone-vue';
import { hideToast, setArchived } from '../../lib/drawer.js';
import { setColAsk, setColumnDefault, ui } from '../../store.js';

function undo(id) { setArchived(id, false); hideToast(); }
const dontAsk = ref(false);
function save() { setColumnDefault(ui.colPrompt.width); if (dontAsk.value) setColAsk(false); ui.colPrompt = null; dontAsk.value = false; }
function cancel() { if (dontAsk.value) setColAsk(false); ui.colPrompt = null; dontAsk.value = false; }
</script>

<template>
  <div v-if="ui.toast || ui.colPrompt" class="toast-host">
    <div class="toast-stack">
      <div v-if="ui.toast" id="toast">
        <dt-toast open :show-close="false" :show-icon="false" role="status" important :message="ui.toast.text">
          <template v-if="ui.toast.undoId" #action><dt-button importance="clear" size="100" :data-restore="ui.toast.undoId" @click="undo(ui.toast.undoId)">Undo</dt-button></template>
          <template v-else-if="ui.toast.action" #action><dt-button importance="clear" size="100" data-toast-action @click="ui.toast.action.run()">{{ ui.toast.action.label }}</dt-button></template>
        </dt-toast>
      </div>
      <div v-if="ui.colPrompt" id="col-prompt" class="col-prompt" role="dialog" aria-labelledby="col-prompt-h">
        <h2 id="col-prompt-h" class="col-prompt__h">Update all columns with this width?</h2>
        <dt-checkbox :model-value="dontAsk" label="Don't ask me again" @update:model-value="dontAsk = $event" />
        <div class="col-prompt__btns">
          <dt-button size="200" importance="clear" kind="inverted" @click="cancel">Close</dt-button>
          <dt-button size="200" kind="inverted" @click="save">Update</dt-button>
        </div>
      </div>
    </div>
  </div>
</template>
