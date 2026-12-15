<script setup>
// The drawer of an effort card: what a person can do to the effort (park, unpark, close, archive), then its items by state, then its History.
// Every button runs an operation through the server as a person (lib/model.js runOp). A refusal or a "confirm" comes back as words and is shown here.
// An item opens its own drawer (the card the board always had); this one stays the effort's.
import { computed, ref } from 'vue';
import { DtButton, DtInput } from '@dialpad/dialtone-vue';
import { cardById, effortCardById, stages } from '../../store.js';
import { runOp } from '../../lib/model.js';
import { effortIdOf, groupItems } from '../../lib/effortcard.js';
import { openCard, toast } from '../../lib/drawer.js';
import DrawerHead from '../drawer/DrawerHead.vue';
import CardMenu from '../drawer/CardMenu.vue';
import HistorySection from '../drawer/HistorySection.vue';
import CopyButton from '../drawer/CopyButton.vue';
import StatusBadge from '../StatusBadge.vue';
import Hl from '../Hl.vue';

const props = defineProps({ id: { type: String, required: true } });
const ec = computed(() => effortCardById.value[effortIdOf(props.id)] || null);
const menuCard = computed(() => (ec.value ? { id: props.id, title: ec.value.title, effortId: ec.value.id, code: ec.value.code } : null));
const stageName = col => (stages.value.find(s => s.id === col) || {}).title || col;

const groups = computed(() => (ec.value ? groupItems(ec.value.itemIds, cardById.value) : []));
const sections = computed(() => (ec.value ? ec.value.sections.map(s => ({ ...s, groups: groupItems(s.itemIds, cardById.value) })) : []));
const doneOpen = ref(false);

// The lifecycle buttons. Park and Archive ask for a reason first (optional); Archive may ask once more when items are still open.
const step = ref(''); // '' | park | archive
const reason = ref(''), error = ref(''), busy = ref(false), confirm = ref(null);
const state = computed(() => (ec.value ? ec.value.state : ''));
async function run(op, extra = {}, done) {
  busy.value = true; error.value = ''; confirm.value = null;
  const r = await runOp(op, { effort: ec.value.id, ...(reason.value.trim() ? { reason: reason.value.trim() } : {}), ...extra });
  busy.value = false;
  if (r.ok) { step.value = ''; reason.value = ''; toast(done); return; }
  if (r.code === 'confirm') { confirm.value = { op, message: r.error }; return; }
  error.value = r.error || 'That did not work.';
}
const ask = which => { step.value = step.value === which ? '' : which; error.value = ''; confirm.value = null; };
</script>

<template>
  <template v-if="ec">
    <drawer-head :title="ec.title" :sub="`${ec.area ? ec.area + ' · ' : ''}${state}`" close-label="Close effort">
      <template #tools><card-menu :card="menuCard" effort-only /></template>
      <template #meta>
        <div v-if="ec.code" class="effort-drawer__code"><span class="card-code__chip">{{ ec.code }}</span><copy-button :text="ec.code" label="Copy" /></div>
      </template>
    </drawer-head>

    <section class="effort-drawer__state" aria-label="This effort">
      <p class="effort-drawer__line"><status-badge :status="ec.status" /> <span v-if="ec.badge">{{ ec.badge }}</span></p>
      <div class="effort-drawer__buttons" role="group" aria-label="Effort actions">
        <dt-button v-if="state === 'open'" size="300" importance="outlined" kind="muted" data-effort-action="park" :disabled="busy" @click="ask('park')">Park…</dt-button>
        <dt-button v-if="state === 'parked'" size="300" importance="outlined" kind="muted" data-effort-action="unpark" :disabled="busy" @click="run('unpark_effort', {}, `${ec.title} is open again.`)">Unpark</dt-button>
        <dt-button v-if="['open', 'parked'].includes(state)" size="300" importance="outlined" kind="muted" data-effort-action="close" :disabled="busy" @click="run('close_effort', {}, `${ec.title} closed. Undo it from History.`)">Close</dt-button>
        <dt-button size="300" importance="outlined" kind="muted" data-effort-action="archive" :disabled="busy" @click="ask('archive')">Archive…</dt-button>
      </div>
      <form v-if="step" class="effort-drawer__form" @submit.prevent="run(step === 'park' ? 'park_effort' : 'archive_effort', {}, `${ec.title} ${step === 'park' ? 'parked' : 'archived'}. Undo it from History.`)">
        <dt-input v-model="reason" label="Reason (optional)" :description="step === 'park' ? 'Its items sit in Parked until you unpark it.' : 'Off the board for good. New work gets a new effort related to this one.'" />
        <div class="effort-drawer__buttons"><dt-button type="submit" size="300" :disabled="busy" :data-submit="step">{{ step === 'park' ? 'Park' : 'Archive' }}</dt-button><dt-button type="button" size="300" importance="clear" kind="muted" @click="ask(step)">Cancel</dt-button></div>
      </form>
      <div v-if="confirm" class="effort-drawer__confirm" role="alert">
        <p>{{ confirm.message }}</p>
        <dt-button size="300" :disabled="busy" data-confirm="archive" @click="run(confirm.op, { confirm: true }, `${ec.title} archived. Undo it from History.`)">Archive anyway</dt-button>
      </div>
      <p v-if="error" class="card-menu__error" role="alert">{{ error }}</p>
    </section>

    <section v-for="g in groups" :key="g.key" class="effort-drawer__group" :data-group="g.key" :aria-label="g.title">
      <h3 class="effort-drawer__h"><button v-if="g.key === 'done'" type="button" class="effort-drawer__fold" :aria-expanded="doneOpen" @click="doneOpen = !doneOpen">{{ g.title }} <span class="effort-drawer__n">{{ g.cards.length }}</span></button><template v-else>{{ g.title }} <span class="effort-drawer__n">{{ g.cards.length }}</span></template></h3>
      <ul v-if="g.key !== 'done' || doneOpen" class="effort-drawer__items">
        <li v-for="c in g.cards" :key="c.id" class="effort-drawer__item" :data-item="c.id">
          <button type="button" class="effort-drawer__open" :data-open-item="c.id" @click="openCard(c.id)"><hl :text="c.title" /></button>
          <span class="effort-drawer__col">{{ c.ownCol && c.ownCol !== c.col ? stageName(c.ownCol) : stageName(c.col) }}</span>
          <status-badge v-if="c.status" :status="c.ownStatus || c.status" />
        </li>
      </ul>
    </section>
    <p v-if="!groups.length && !sections.length" class="muted effort-drawer__none">No items yet. An agent or you adds the first one.</p>
    <p v-if="ec.hiddenItems" class="muted effort-drawer__hidden">{{ ec.hiddenItems }} finished {{ ec.hiddenItems === 1 ? 'worker' : 'workers' }} hidden (a day after the terminal closed). They are still found by search.</p>

    <section v-for="s in sections" :key="s.id" class="effort-drawer__section" :data-section="s.id" :aria-label="s.title">
      <h3 class="effort-drawer__h">{{ s.title }} <span v-if="s.badge" class="effort-drawer__sub">{{ s.badge }}</span></h3>
      <ul class="effort-drawer__items">
        <template v-for="g in s.groups" :key="g.key">
          <li v-for="c in g.cards" :key="c.id" class="effort-drawer__item" :data-item="c.id">
            <button type="button" class="effort-drawer__open" :data-open-item="c.id" @click="openCard(c.id)"><hl :text="c.title" /></button>
            <span class="effort-drawer__col">{{ stageName(c.ownCol || c.col) }}</span>
          </li>
        </template>
      </ul>
    </section>

    <history-section :card="menuCard" />
  </template>
  <template v-else>
    <drawer-head title="Effort" close-label="Close effort" />
    <p class="muted effort-drawer__none">This effort has no card now: it was closed, archived or merged. Search finds it.</p>
  </template>
</template>
