<script setup>
// The Now panel: a queue over the items the server derived, filed under topics and split by priority.
// Do now / Keep an eye on / Briefing each show their brief and why line; Parked stays closed until opened.
// Items of one topic in a section collapse into one group row; weak matches wait behind a toggle.
// A row with a task opens that card's drawer; the row actions set the item's own state (the card's Pause lives in the drawer).
// Its width is dragged from the right edge (saved in board.layout) like a column's.
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconCheck, DtIconChevronDown, DtIconClose } from '@dialpad/dialtone-icons/vue';
import { cardById, nowItems, persist, postJson, toggleNow, ui } from '../store.js';
import { groupItems, parkedCount, queuedCount, queuedItems, SECTIONS, sectionRows, splitWeak } from '../lib/items.js';
import { releaseItems } from '../lib/drawer.js';
import NowItemRow from './NowItemRow.vue';

const NOW_MIN = 240, NOW_MAX = 640;
const groups = computed(() => groupItems(nowItems.value));
const queue = computed(() => queuedItems(nowItems.value));
const parked = computed(() => parkedCount(nowItems.value));
const parkedOpen = ref(false);
const sectionCount = id => groups.value[id].length;
const cardTitle = id => (cardById.value[id] || {}).title || '';
const groupName = row => (row.taskId ? (cardTitle(row.taskId) || row.newest.title) : row.topic.name);

// One section: its item count, the rows (groups for a topic with 2+ items), and the weak matches held back.
// Parked stays a flat list and is never thresholded.
function view(id) {
  const all = groups.value[id];
  if (id === 'parked') return { rows: all.map(item => ({ kind: 'item', item })), weak: [], weakCount: 0 };
  const { shown, weak } = splitWeak(all);
  return { rows: sectionRows(shown), weak, weakCount: weak.length };
}
const sections = computed(() => [
  ...SECTIONS.map(([id, label]) => ({ id, label, count: sectionCount(id), ...view(id) })),
  { id: 'parked', label: 'Parked', count: sectionCount('parked'), ...view('parked') },
]);

// A group is open when the user said so, else when it opens by default (any item in it needs you).
const groupOpen = reactive({});
const gkey = (sid, g) => `${sid}:${g.topicId}`;
const gid = (sid, g) => `now-group-${sid}-${String(g.topicId).replace(/[^a-zA-Z0-9_-]+/g, '-')}`;
const isOpen = (sid, g) => (gkey(sid, g) in groupOpen ? groupOpen[gkey(sid, g)] : g.openByDefault);
const toggleGroup = (sid, g) => { groupOpen[gkey(sid, g)] = !isOpen(sid, g); };
const toggleWeak = () => { ui.nowWeak = !ui.nowWeak; persist(); };

const releaseOne = () => { const first = queue.value[0]; if (first) releaseItems([first.id]); };

// Width drag on the right edge: the same handle look and keys as a column's.
const w = computed(() => ui.nowW || 0);
const clamp = n => Math.max(NOW_MIN, Math.min(NOW_MAX, Math.round(n)));
function down(e) {
  if (e.button !== 0) return;
  const h = e.currentTarget, x0 = e.clientX, w0 = w.value || h.parentElement.getBoundingClientRect().width;
  h.setPointerCapture(e.pointerId); h.classList.add('d-resizable-handle--active'); document.body.style.userSelect = 'none';
  const move = ev => { ui.nowW = clamp(w0 + (ev.clientX - x0)); };
  const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); h.classList.remove('d-resizable-handle--active'); document.body.style.userSelect = ''; persist(); };
  h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}
function key(e) {
  const step = e.ctrlKey || e.metaKey ? 1 : e.shiftKey ? 24 : 8;
  let n = null;
  if (e.key === 'ArrowRight') n = (w.value || NOW_MIN) + step; else if (e.key === 'ArrowLeft') n = (w.value || NOW_MIN) - step;
  else if (e.key === 'Home') n = NOW_MIN; else if (e.key === 'End') n = NOW_MAX; else if (e.key === 'r' || e.key === 'R') n = 0;
  if (n === null) return;
  e.preventDefault(); ui.nowW = n ? clamp(n) : 0; persist();
}
const resetW = () => { ui.nowW = 0; persist(); };

// The server keeps when Now was last looked at: written on open and on close (a file-mode board
// answers 409 and nothing happens, so the panel works the same either way).
const look = open => postJson('/api/look', { open }).catch(() => {});
onMounted(() => look(true));
onBeforeUnmount(() => look(false));
</script>

<template>
  <aside id="now-panel" class="now" :style="ui.nowW ? { '--now-w': ui.nowW + 'px' } : null" aria-label="Now">
    <div
      class="now__handle d-resizable-handle d-resizable-handle--row" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize Now panel"
      :aria-valuenow="w || undefined" :aria-valuemin="NOW_MIN" :aria-valuemax="NOW_MAX" @pointerdown.prevent="down" @keydown="key" @dblclick="resetW"
    ><div class="d-resizable-handle__indicator" /></div>
    <div class="now__head">
      <h2 class="now__title">Now</h2>
      <dt-button class="now__close" importance="clear" kind="muted" size="200" aria-label="Close Now" title="Close Now" @click="toggleNow">
        <template #startIcon><dt-icon-close size="200" /></template>
      </dt-button>
    </div>
    <div class="now__queue">
      <span class="now__queued">{{ queuedCount(nowItems) }} new</span>
      <div class="now__queue-actions">
        <dt-button importance="clear" kind="muted" size="100" :disabled="!queue.length" title="Mark the first new item seen" @click="releaseOne">
          <template #startIcon><dt-icon-check size="200" /></template>
          Mark one seen
        </dt-button>
        <dt-button importance="clear" kind="muted" size="100" :disabled="!queue.length" title="Mark every new item seen" @click="releaseItems()">
          Mark all seen
        </dt-button>
        <span class="now__parked-n">{{ parked }} parked</span>
      </div>
    </div>
    <div class="now__body">
      <section v-for="s in sections" :key="s.id" class="now__section" :class="{ 'now__section--parked': s.id === 'parked' }" :aria-label="s.label">
        <button v-if="s.id === 'parked'" type="button" class="now__h now__h--btn" :aria-expanded="String(parkedOpen)" @click="parkedOpen = !parkedOpen">
          <dt-icon-chevron-down size="200" :class="{ 'now__chev--closed': !parkedOpen }" /> {{ s.label }} <span class="now__n">{{ s.count }}</span>
        </button>
        <h3 v-else class="now__h">{{ s.label }} <span class="now__n">{{ s.count }}</span></h3>
        <template v-if="s.id !== 'parked' || parkedOpen">
          <ul v-if="s.rows.length" class="now__list">
            <template v-for="row in s.rows" :key="row.kind === 'group' ? 'g-' + row.topicId : 'i-' + row.item.id">
              <li v-if="row.kind === 'group'" class="now__group">
                <button type="button" class="now__group-h" :aria-expanded="String(isOpen(s.id, row))" :aria-controls="gid(s.id, row)" @click="toggleGroup(s.id, row)">
                  <span class="now__group-top">
                    <dt-icon-chevron-down size="200" class="now__group-chev" :class="{ 'now__chev--closed': !isOpen(s.id, row) }" />
                    <span class="now__group-name">{{ groupName(row) }}</span>
                  </span>
                  <span class="now__group-meta">
                    <span class="now__group-n">{{ row.items.length }} updates</span>
                    <span v-if="row.needsYou" class="now__group-need">needs you</span>
                  </span>
                  <span class="now__brief now__brief--group">{{ row.newest.brief || row.newest.title }}</span>
                  <span class="now__why now__why--group" :data-kind="row.newest.topic && row.newest.topic.kind">{{ row.newest.why }}</span>
                </button>
                <ul :id="gid(s.id, row)" v-show="isOpen(s.id, row)" class="now__list now__list--group">
                  <now-item-row v-for="it in row.items" :key="it.id" :item="it" />
                </ul>
              </li>
              <now-item-row v-else :item="row.item" />
            </template>
          </ul>
          <p v-else class="now__empty">Nothing here.</p>
          <template v-if="s.weakCount">
            <button type="button" class="now__weak" :aria-expanded="String(ui.nowWeak)" :aria-controls="`now-weak-${s.id}`" @click="toggleWeak">
              <dt-icon-chevron-down size="200" :class="{ 'now__chev--closed': !ui.nowWeak }" />
              {{ ui.nowWeak ? 'Hide' : 'Show' }} {{ s.weakCount }} weaker {{ s.weakCount === 1 ? 'match' : 'matches' }}
            </button>
            <ul :id="`now-weak-${s.id}`" v-show="ui.nowWeak" class="now__list now__list--weak">
              <now-item-row v-for="it in s.weak" :key="'w-' + it.id" :item="it" />
            </ul>
          </template>
        </template>
      </section>
    </div>
  </aside>
</template>
