<script setup>
// The notice at the bottom of the window ("Archived "title"" with Undo, "Restored ...", "No card with this id"),
// and the column-width question after a resize ("Do you want to update this for all columns?", Save / Cancel, with a don't-ask option).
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
      <div v-if="ui.colPrompt" id="col-prompt">
        <dt-toast open role="status" :show-icon="false" message="Do you want to update this for all columns?" @close="cancel">
          <template #action>
            <div class="col-prompt">
              <dt-checkbox :model-value="dontAsk" label="Save my preference. Don't ask me again." @update:model-value="dontAsk = $event" />
              <div class="col-prompt__btns">
                <dt-button size="100" @click="save">Save</dt-button>
                <dt-button size="100" importance="outlined" @click="cancel">Cancel</dt-button>
              </div>
            </div>
          </template>
        </dt-toast>
      </div>
    </div>
  </div>
</template>
