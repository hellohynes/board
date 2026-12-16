<script setup>
// One Status menu per card: hold, pause, archive and their undo, as a plain Dialtone menu (DtDropdown, DtListItemGroup, DtListItem). The card's derived
// status (In review, Needs changes, Done ...) is the group heading, read-only: it comes from live evidence, not from a click.
// Pause and the quick holds act at once. "Hold until a date" needs a date, so it opens a modal; nothing is swapped inside the menu.
import { computed, ref } from 'vue';
import { DtButton, DtDropdown, DtInput, DtKeyboardShortcut, DtListItem, DtListItemGroup, DtModal } from '@dialpad/dialtone-vue';
import { DtIconChevronDown } from '@dialpad/dialtone-icons/vue';
import { dateToHold, statusMenu } from '../../lib/cardstatus.js';
import { dateTime } from '../../lib/clock.js';
import { setArchived, setHold, setPaused } from '../../lib/drawer.js';

const props = defineProps({ card: { type: Object, required: true } });
const menu = computed(() => statusMenu(props.card));
const heading = computed(() => `Status: ${menu.value.derived || 'none yet'}${menu.value.note ? ' · ' + menu.value.note : ''}`);
const dateOpen = ref(false), date = ref('');
const dateUntil = computed(() => dateToHold(date.value));

function choose(item, close) {
  const id = props.card.id;
  close();
  if (item.id === 'hold-date') { date.value = ''; dateOpen.value = true; return; }
  if (item.id === 'pause') setPaused(id, true);
  else if (item.id.startsWith('hold-')) setHold(id, item.until, dateTime(item.until));
  else if (item.id === 'bring-back') setHold(id, null);
  else if (item.id === 'resume') setPaused(id, false);
  else if (item.id === 'archive') setArchived(id, true);
}
function holdDate() { if (!dateUntil.value) return; const until = dateUntil.value; dateOpen.value = false; setHold(props.card.id, until, dateTime(until)); }
</script>

<template>
  <span class="status-menu-root">
    <dt-dropdown navigation-type="arrow-keys" placement="bottom-end">
      <template #anchor="a">
        <dt-button class="status-menu__btn" :data-status-menu="card.id" importance="outlined" kind="muted" size="400" :aria-expanded="a['aria-expanded']" :aria-controls="a['aria-controls']" :aria-haspopup="a['aria-haspopup']">
          Status
          <template #endIcon="{ iconSize }"><dt-icon-chevron-down :size="iconSize" /></template>
        </dt-button>
      </template>
      <template #list="{ close }">
        <dt-list-item-group :heading="heading" heading-class="d-py-50 d-px-100 d-c-default d-fc-tertiary d-label--sm" data-status-derived>
          <dt-list-item v-for="item in menu.items" :key="item.id" role="menuitem" navigation-type="arrow-keys" :data-status-item="item.id" @click="choose(item, close)">{{ item.label }}<template v-if="item.id === 'archive'" #right><dt-keyboard-shortcut shortcut="Del" /></template></dt-list-item>
        </dt-list-item-group>
      </template>
    </dt-dropdown>
    <dt-modal v-if="dateOpen" open header-text="Hold until a date" @update:open="o => { dateOpen = o; }">
      <form @submit.prevent="holdDate"><dt-input v-model="date" type="date" label="Hold until" description="It comes back at 8 AM that day." /></form>
      <template #footer>
        <dt-button importance="clear" kind="muted" @click="dateOpen = false">Cancel</dt-button>
        <dt-button :disabled="!dateUntil" data-submit="hold-date" @click="holdDate">Hold</dt-button>
      </template>
    </dt-modal>
  </span>
</template>
