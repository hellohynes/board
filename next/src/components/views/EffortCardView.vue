<script setup>
// The drawer of an effort card: what a person can do to the effort (park, unpark, close, archive), then its items by state, then its History.
// Every button runs an operation through the server as a person (lib/model.js runOp). A refusal or a "confirm" comes back as words and is shown here.
// An item opens its own drawer (the card the board always had); this one stays the effort's.
import { computed, ref } from 'vue';
import { DtButton, DtKeyboardShortcut } from '@dialpad/dialtone-vue';
import { cardById, effortCardById, prsOf, stages, ui, workerStatus } from '../../store.js';
import { effortById, runWithUndo } from '../../lib/model.js';
import { effortIdOf, groupItems, groupsWithIdeas } from '../../lib/effortcard.js';
import { itemPrs } from '../../lib/effortcards.js';
import { COL_STATUS } from '../../lib/columns.js';
import { ACTIVITY_WORD } from '../../lib/stages.js';
import { openCard, toast } from '../../lib/drawer.js';
import DrawerHead from '../drawer/DrawerHead.vue';
import CardMenu from '../drawer/CardMenu.vue';
import HistorySection from '../drawer/HistorySection.vue';
import WorkerStrip from '../drawer/WorkerStrip.vue';
import CommentsSection from '../drawer/CommentsSection.vue';
import IdeasSection from '../drawer/IdeasSection.vue';
import IdeaRow from '../drawer/IdeaRow.vue';
import CopyButton from '../drawer/CopyButton.vue';
import StatusBadge from '../StatusBadge.vue';
import PrChip from '../PrChip.vue';
import Hl from '../Hl.vue';

const props = defineProps({ id: { type: String, required: true } });
const ec = computed(() => effortCardById.value[effortIdOf(props.id)] || null);
const menuCard = computed(() => (ec.value ? { id: props.id, title: ec.value.title, effortId: ec.value.id, code: ec.value.code } : null));
// The note box: the same comment form a card drawer has. It goes to the effort's lead, or its chief when no lead is live (the server sets route).
const commentCard = computed(() => (ec.value ? { id: props.id, title: ec.value.title, stream: ec.value.id, about: ec.value.title, route: ec.value.route || null } : null));
const stageName = col => (stages.value.find(s => s.id === col) || {}).title || col;

// Accepted, proceeding and researching ideas are rows of In Progress (lib/effortcard.js groupsWithIdeas); the header count includes them.
const groups = computed(() => (ec.value ? groupsWithIdeas(groupItems(ec.value.itemIds, cardById.value), ec.value.ideas) : []));
const sections = computed(() => (ec.value ? ec.value.sections.map(s => ({ ...s, groups: groupItems(s.itemIds, cardById.value) })) : []));
const doneOpen = ref(false);
// An item row names its PRs by number, as its card does: two chips, the rest as +N.
const ROW_PRS = 2;
const rowPrs = c => itemPrs(c, prsOf);
// One plain sentence on what the list below is: the items inside, and what answering one does to this effort.
const itemCount = computed(() => groups.value.reduce((n, g) => n + g.cards.length, 0) + sections.value.reduce((n, x) => n + x.groups.reduce((m, g) => m + g.cards.length, 0), 0));
const waitingN = computed(() => (ec.value && ec.value.counts && ec.value.counts.waiting) || 0);
const intro = computed(() => `${itemCount.value === 1 ? 'This effort holds 1 item' : `This effort holds ${itemCount.value} items`}, each with its own status. Open one to act on it.` + (waitingN.value ? ` Answering a question updates that item; when nothing here waits on you, this effort has nothing left that needs a decision.` : ''));

// The lifecycle buttons act at once and the toast carries an Undo (Archive too, even with items open: Undo puts it back).
const busy = ref(false), error = ref('');
const state = computed(() => (ec.value ? ec.value.state : ''));
const gone = computed(() => (ec.value ? null : effortById.value[effortIdOf(props.id)] || null)); // an effort with no card: archived, closed or merged
const restore = async () => { busy.value = true; const r = await runWithUndo('restore_effort', { effort: gone.value.id }, `${gone.value.title} restored.`); busy.value = false; if (!r.ok) toast(r.error || 'That did not work.'); };
async function run(op, text, extra = {}) {
  busy.value = true; error.value = '';
  const r = await runWithUndo(op, { effort: ec.value.id, ...extra }, text);
  busy.value = false;
  if (r.ok) return;
  toast(r.error || 'That did not work.');
}
</script>

<template>
  <template v-if="ec">
    <drawer-head :title="ec.title" :sub="`${ec.area ? ec.area + ' · ' : ''}${state}`" close-label="Close effort">
      <template #tools><card-menu :card="menuCard" effort-only /></template>
      <template #meta>
        <div v-if="ec.code" class="effort-drawer__code"><span class="card-code__chip">{{ ec.code }}</span><copy-button :text="ec.code" label="Copy" /></div>
      </template>
    </drawer-head>

    <worker-strip :entry="workerStatus[id] || workerStatus[ec.id]" :now="ui.now" />

    <section class="effort-drawer__state" aria-label="This effort">
      <p class="effort-drawer__line"><status-badge :status="ec.status" /> <span v-if="ec.badge">{{ ec.badge }}</span></p>
      <div class="effort-drawer__buttons" role="group" aria-label="Effort actions">
        <dt-button v-if="state === 'open'" size="300" importance="outlined" kind="muted" data-effort-action="park" :disabled="busy" @click="run('park_effort', `${ec.title} parked.`)">Park</dt-button>
        <dt-button v-if="state === 'parked'" size="300" importance="outlined" kind="muted" data-effort-action="unpark" :disabled="busy" @click="run('unpark_effort', `${ec.title} is open again.`)">Unpark</dt-button>
        <dt-button v-if="['open', 'parked'].includes(state)" size="300" importance="outlined" kind="muted" data-effort-action="archive" :disabled="busy" @click="run('archive_effort', `${ec.title} archived.`, { confirm: true })">Archive <dt-keyboard-shortcut class="effort-drawer__key" shortcut="Del" /></dt-button>
      </div>
      <p v-if="error" class="card-menu__error" role="alert">{{ error }}</p>
    </section>

    <ideas-section :effort="ec" />

    <p v-if="itemCount" class="effort-drawer__intro" data-effort-intro>{{ intro }}</p>
    <section v-for="g in groups" :key="g.key" class="effort-drawer__group" :data-group="g.key" :aria-label="g.title">
      <h3 class="effort-drawer__h"><button v-if="g.key === 'done'" type="button" class="effort-drawer__fold" :aria-expanded="doneOpen" @click="doneOpen = !doneOpen">{{ g.title }} <span class="effort-drawer__n">{{ g.n }}</span></button><template v-else>{{ g.title }} <span class="effort-drawer__n">{{ g.n }}</span></template></h3>
      <ul v-if="g.key !== 'done' || doneOpen" class="effort-drawer__items">
        <idea-row v-for="i in g.ideas" :key="i.id" :idea="i" :card="commentCard" />
        <li v-for="c in g.cards" :key="c.id" class="effort-drawer__item" :data-item="c.id">
          <span class="effort-drawer__what">
            <button type="button" class="effort-drawer__open" :data-open-item="c.id" @click="openCard(c.id)"><hl :text="c.title" /></button>
            <span v-if="rowPrs(c).length" class="prs effort-drawer__prs"><pr-chip v-for="p in rowPrs(c).slice(0, ROW_PRS)" :key="`${p.repo}#${p.n}`" :pr="p" /><span v-if="rowPrs(c).length > ROW_PRS" class="prs__more">+{{ rowPrs(c).length - ROW_PRS }}</span></span>
          </span>
          <span class="effort-drawer__col">{{ c.ownCol && c.ownCol !== c.col ? stageName(c.ownCol) : stageName(c.col) }}</span>
          <span v-if="ACTIVITY_WORD[c.activity]" class="live effort-drawer__live" :data-activity="c.activity"><span class="live__dot" aria-hidden="true" /><span class="live__t">{{ ACTIVITY_WORD[c.activity] }}</span></span>
          <status-badge v-if="(c.ownStatus || c.status) && (c.ownStatus || c.status) !== COL_STATUS[c.ownCol || c.col]" :status="c.ownStatus || c.status" />
        </li>
      </ul>
    </section>
    <p v-if="!groups.length && !sections.length" class="muted effort-drawer__none">Nothing in this effort yet. It has no card on the board until an agent or you adds an item.</p>
    <p v-if="ec.hiddenItems" class="muted effort-drawer__hidden">{{ ec.hiddenItems }} finished {{ ec.hiddenItems === 1 ? 'worker' : 'workers' }} hidden (a day after the terminal closed). They are still found by search.</p>

    <section v-for="s in sections" :key="s.id" class="effort-drawer__section" :data-section="s.id" :aria-label="s.title">
      <h3 class="effort-drawer__h">{{ s.title }} <span v-if="s.badge" class="effort-drawer__sub">{{ s.badge }}</span></h3>
      <ul class="effort-drawer__items">
        <template v-for="g in s.groups" :key="g.key">
          <li v-for="c in g.cards" :key="c.id" class="effort-drawer__item" :data-item="c.id">
            <span class="effort-drawer__what">
              <button type="button" class="effort-drawer__open" :data-open-item="c.id" @click="openCard(c.id)"><hl :text="c.title" /></button>
              <span v-if="rowPrs(c).length" class="prs effort-drawer__prs"><pr-chip v-for="p in rowPrs(c).slice(0, ROW_PRS)" :key="`${p.repo}#${p.n}`" :pr="p" /><span v-if="rowPrs(c).length > ROW_PRS" class="prs__more">+{{ rowPrs(c).length - ROW_PRS }}</span></span>
            </span>
            <span class="effort-drawer__col">{{ stageName(c.ownCol || c.col) }}</span>
          </li>
        </template>
      </ul>
    </section>

    <comments-section :card="commentCard" />
    <history-section :card="menuCard" />
  </template>
  <template v-else>
    <drawer-head title="Effort" close-label="Close effort" />
    <p v-if="gone && ['archived', 'done'].includes(gone.state)" class="muted effort-drawer__none">{{ gone.title }} is archived. It is off the board; search finds it.</p>
    <p v-else class="muted effort-drawer__none">This effort has no card now: it was archived or merged. Search finds it.</p>
    <div v-if="gone && ['archived', 'done'].includes(gone.state)" class="effort-drawer__buttons"><dt-button size="300" importance="outlined" kind="muted" data-effort-action="restore" :disabled="busy" @click="restore">Restore</dt-button></div>
  </template>
</template>
