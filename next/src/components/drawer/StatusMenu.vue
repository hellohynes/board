<script setup>
// One Status menu per card: hold, pause, archive and their undo. The card's derived status (In review, Needs changes, Done ...) is
// shown at the top as read-only text and is never a choice: it comes from live evidence, not from a click.
// Two small steps stay inside the menu: a date for "Hold until a date" and an optional reason for Pause.
import { computed, ref } from 'vue';
import { DtButton, DtDropdown, DtDropdownSeparator, DtInput, DtListItem, DtText } from '@dialpad/dialtone-vue';
import { DtIconChevronDown } from '@dialpad/dialtone-icons/vue';
import { dateToHold, statusMenu } from '../../lib/cardstatus.js';
import { dateTime } from '../../lib/clock.js';
import { setArchived, setHold, setPaused } from '../../lib/drawer.js';

const props = defineProps({ card: { type: Object, required: true } });
const menu = computed(() => statusMenu(props.card));
const step = ref('menu'); // menu | date | pause
const date = ref(''), reason = ref('');
const dateUntil = computed(() => dateToHold(date.value));

function choose(item, close) {
  const id = props.card.id;
  if (item.id === 'hold-date') { step.value = 'date'; return; }
  if (item.id === 'pause') { step.value = 'pause'; return; }
  close();
  if (item.id.startsWith('hold-')) setHold(id, item.until, dateTime(item.until));
  else if (item.id === 'bring-back') setHold(id, null);
  else if (item.id === 'resume') setPaused(id, false);
  else if (item.id === 'archive') setArchived(id, true);
}
function holdDate(close) { if (!dateUntil.value) return; const until = dateUntil.value; close(); setHold(props.card.id, until, dateTime(until)); }
function pause(close) { const why = reason.value.trim(); close(); setPaused(props.card.id, true, why || undefined); }
function reset() { step.value = 'menu'; date.value = ''; reason.value = ''; }
</script>

<template>
  <dt-dropdown :navigation-type="step === 'menu' ? 'arrow-keys' : 'tab'" placement="bottom-end" @opened="open => { if (!open) reset(); }">
    <template #anchor="a">
      <dt-button class="status-menu__btn" :data-status-menu="card.id" importance="outlined" kind="muted" size="400" :aria-expanded="a['aria-expanded']" :aria-controls="a['aria-controls']" :aria-haspopup="a['aria-haspopup']">
        Status
        <template #endIcon="{ iconSize }"><dt-icon-chevron-down :size="iconSize" /></template>
      </dt-button>
    </template>
    <template #list="{ close }">
      <div class="status-menu__now">
        <dt-text as="span" variant="body-sm" tone="secondary">Current status</dt-text>
        <dt-text as="span" variant="label-md" data-status-derived>{{ menu.derived || 'No status yet' }}</dt-text>
        <dt-text v-if="menu.note" as="span" variant="body-sm" tone="secondary">{{ menu.note }}</dt-text>
      </div>
      <dt-dropdown-separator />
      <template v-if="step === 'menu'">
        <dt-list-item v-for="item in menu.items" :key="item.id" role="menuitem" navigation-type="arrow-keys" :data-status-item="item.id" @click="choose(item, close)">{{ item.label }}</dt-list-item>
      </template>
      <form v-else-if="step === 'date'" class="status-menu__step" @submit.prevent="holdDate(close)">
        <dt-input v-model="date" type="date" label="Hold until" description="It comes back at 8 AM that day." />
        <div class="status-menu__row">
          <dt-button type="submit" size="300" :disabled="!dateUntil">Hold</dt-button>
          <dt-button type="button" importance="clear" kind="muted" size="300" @click="step = 'menu'">Back</dt-button>
        </div>
      </form>
      <form v-else class="status-menu__step" @submit.prevent="pause(close)">
        <dt-input v-model="reason" label="Reason (optional)" description="The card stays out of its column until you resume it." />
        <div class="status-menu__row">
          <dt-button type="submit" size="300">Pause</dt-button>
          <dt-button type="button" importance="clear" kind="muted" size="300" @click="step = 'menu'">Back</dt-button>
        </div>
      </form>
    </template>
  </dt-dropdown>
</template>
