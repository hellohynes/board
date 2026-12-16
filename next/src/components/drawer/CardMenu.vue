<script setup>
// The menu on a card (the ⋯ on the card face and in its drawer): a plain Dialtone menu (DtDropdown, DtListItemGroup, DtListItem rows, separators) of actions.
// A row either acts at once (park, unpark, close, archive: the toast carries an Undo) or opens a modal for a step that needs input (move to an effort, tags).
// Every action runs an operation through the server as a person (lib/model.js); the server may still answer "confirm", which shows as a small modal.
import { computed, ref } from 'vue';
import { DtButton, DtChip, DtDropdown, DtDropdownSeparator, DtListItem, DtListItemGroup } from '@dialpad/dialtone-vue';
import { DtIconMoreHorizontal } from '@dialpad/dialtone-icons/vue';
import { allTags, effortOfCard, moveTargets, runOp, runWithUndo } from '../../lib/model.js';
import { toast } from '../../lib/drawer.js';
import PickModal from '../menu/PickModal.vue';
import TextModal from '../menu/TextModal.vue';
import ConfirmModal from '../menu/ConfirmModal.vue';

// effortOnly: the menu of an effort card, which has no item of its own (so no move of an item).
const props = defineProps({ card: { type: Object, required: true }, effortOnly: { type: Boolean, default: false } });
const emit = defineEmits(['history']);
const effort = computed(() => effortOfCard(props.card));
const modal = ref(''); // '' | move | tags | confirm
const busy = ref(false), error = ref(''), confirmOp = ref(null);
const id = () => props.card.id, eid = () => props.card.effortId;

const targets = computed(() => (modal.value === 'move' ? moveTargets(props.card).map(e => ({ id: e.id, label: e.title, sub: e.state === 'open' ? (e.tags || []).join(', ') : e.state })) : []));
const tagChoices = computed(() => allTags.value.filter(t => !(effort.value?.tags || []).includes(t)).slice(0, 8));

const closeModal = () => { modal.value = ''; error.value = ''; confirmOp.value = null; };
const open = (which, close) => { close(); error.value = ''; modal.value = which; };

// An action with no further question: run it, then the toast offers one Undo. A "confirm" from the server becomes a modal that names what is affected.
async function act(op, args, text, close) {
  if (close) close();
  busy.value = true;
  const r = await runWithUndo(op, args, text);
  busy.value = false;
  if (r.ok) { closeModal(); return r; }
  if (r.code === 'confirm') { confirmOp.value = { op, args, text, message: r.error }; modal.value = 'confirm'; return r; }
  if (modal.value) error.value = r.error || 'That did not work.'; else toast(r.error || 'That did not work.');
  return r;
}
const move = o => act('move_item', { item: id(), to: o.id }, `Moved to ${o.label}.`);
const addTag = async tag => { busy.value = true; const r = await runOp('add_tag', { effort: eid(), tag }); busy.value = false; if (!r.ok) error.value = r.error || 'That did not work.'; else error.value = ''; };
const removeTag = async tag => { busy.value = true; const r = await runOp('remove_tag', { effort: eid(), tag }); busy.value = false; if (!r.ok) error.value = r.error || 'That did not work.'; };
const history = close => { close(); emit('history'); };
</script>

<template>
  <span class="card-menu-root">
    <dt-dropdown navigation-type="arrow-keys" placement="bottom-end">
      <template #anchor="a">
        <dt-button class="card-menu__btn" :data-card-menu="card.id" importance="clear" kind="muted" size="100" :aria-label="`Actions: ${card.title}`" title="Move, tag, park, close, archive and History" :aria-expanded="a['aria-expanded']" :aria-controls="a['aria-controls']" :aria-haspopup="a['aria-haspopup']" @click.stop>
          <template #startIcon><dt-icon-more-horizontal size="200" /></template>
        </dt-button>
      </template>
      <template #list="{ close }">
        <dt-list-item-group v-if="!effortOnly" heading="This card" heading-class="d-py-50 d-px-100 d-c-default d-fc-tertiary d-label--sm">
          <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="move" @click="open('move', close)">Move to effort</dt-list-item>
          <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="history" @click="history(close)">History</dt-list-item>
        </dt-list-item-group>
        <template v-if="effort">
          <dt-dropdown-separator v-if="!effortOnly" />
          <dt-list-item-group :heading="effortOnly ? 'This effort' : 'Its effort'" heading-class="d-py-50 d-px-100 d-c-default d-fc-tertiary d-label--sm">
            <dt-list-item v-if="effortOnly" role="menuitem" navigation-type="arrow-keys" data-menu-item="history" @click="history(close)">Items and History</dt-list-item>
            <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="tags" @click="open('tags', close)">Tags</dt-list-item>
            <dt-list-item v-if="effort.state === 'open'" role="menuitem" navigation-type="arrow-keys" data-menu-item="park" @click="act('park_effort', { effort: eid() }, `${effort.title} parked.`, close)">Park</dt-list-item>
            <dt-list-item v-else-if="effort.state === 'parked'" role="menuitem" navigation-type="arrow-keys" data-menu-item="unpark" @click="act('unpark_effort', { effort: eid() }, `${effort.title} is open again.`, close)">Unpark</dt-list-item>
            <dt-list-item v-if="['open', 'parked'].includes(effort.state)" role="menuitem" navigation-type="arrow-keys" data-menu-item="close-effort" @click="act('close_effort', { effort: eid() }, `${effort.title} closed.`, close)">Close</dt-list-item>
            <dt-list-item v-if="effort.state === 'done'" role="menuitem" navigation-type="arrow-keys" data-menu-item="archive" @click="act('archive_effort', { effort: eid() }, `${effort.title} archived.`, close)">Archive</dt-list-item>
          </dt-list-item-group>
        </template>
      </template>
    </dt-dropdown>

    <pick-modal v-if="modal === 'move'" open title="Move to effort" label="Effort" :options="targets" :busy="busy" :error="error" @pick="move" @close="closeModal" />

    <text-modal v-if="modal === 'tags'" open title="Tags" label="New tag" description="Free-form, for example dialtone. Used to filter the board." action="Add tag" :busy="busy" :error="error" @submit="addTag" @close="closeModal">
      <ul v-if="effort && effort.tags.length" class="card-menu__chips" aria-label="Tags on this effort">
        <li v-for="t in effort.tags" :key="t"><dt-chip :data-tag-chip="t" show-close :aria-label="`Remove tag ${t}`" @close="removeTag(t)">{{ t }}</dt-chip></li>
      </ul>
      <div v-if="tagChoices.length" class="card-menu__chips" aria-label="Tags used elsewhere">
        <dt-button v-for="t in tagChoices" :key="t" size="100" importance="outlined" kind="muted" type="button" :disabled="busy" @click="addTag(t)">{{ t }}</dt-button>
      </div>
    </text-modal>

    <confirm-modal v-if="modal === 'confirm' && confirmOp" open title="Go on?" :message="confirmOp ? confirmOp.message : ''" action="Go on" :busy="busy" :error="error" @confirm="act(confirmOp.op, { ...confirmOp.args, confirm: true }, confirmOp.text)" @close="closeModal" />
  </span>
</template>
