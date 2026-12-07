<script setup>
// The Now panel: a queue over the items the server derived, filed under topics and split by priority.
// Do now / Keep an eye on / Briefing each show their brief and why line; Parked stays closed until opened.
// A row with a task opens that card's drawer; the row actions set the item's own state (the card's Pause lives in the drawer).
// Its width is dragged from the right edge (saved in board.layout) like a column's.
import { computed, ref } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconArrowUpRight, DtIconBell, DtIconCheck, DtIconChevronDown, DtIconClose, DtIconEye, DtIconInbox, DtIconPause, DtIconSparkle } from '@dialpad/dialtone-icons/vue';
import { nowItems, persist, rel, toggleNow, ui } from '../store.js';
import { groupItems, parkedCount, queuedCount, queuedItems, SECTIONS, SOURCE_LABEL } from '../lib/items.js';
import { openCard, releaseItems, setItemState } from '../lib/drawer.js';

const NOW_MIN = 240, NOW_MAX = 640;
const groups = computed(() => groupItems(nowItems.value));
const queue = computed(() => queuedItems(nowItems.value));
const parked = computed(() => parkedCount(nowItems.value));
const parkedOpen = ref(false);
const when = at => { const t = Date.parse(at || ''); return isNaN(t) ? '' : rel(t); };
const MARKS = { decision: DtIconBell, inbox: DtIconInbox, event: DtIconSparkle };
const mark = source => MARKS[source] || DtIconSparkle;
const sectionCount = id => groups.value[id].length;
// The parked section is the same row list, closed by default.
const sections = computed(() => [
  ...SECTIONS.map(([id, label]) => ({ id, label, items: groups.value[id] })),
  { id: 'parked', label: 'Parked', items: groups.value.parked },
]);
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
      <span class="now__queued">{{ queuedCount(nowItems) }} queued</span>
      <div class="now__queue-actions">
        <dt-button importance="clear" kind="muted" size="100" :disabled="!queue.length" title="Release the first queued item" @click="releaseOne">
          <template #startIcon><dt-icon-check size="200" /></template>
          Release one
        </dt-button>
        <dt-button importance="clear" kind="muted" size="100" :disabled="!queue.length" title="Release every queued item" @click="releaseItems()">
          Release all
        </dt-button>
        <span class="now__parked-n">{{ parked }} parked</span>
      </div>
    </div>
    <div class="now__body">
      <section v-for="s in sections" :key="s.id" class="now__section" :class="{ 'now__section--parked': s.id === 'parked' }" :aria-label="s.label">
        <button v-if="s.id === 'parked'" type="button" class="now__h now__h--btn" :aria-expanded="String(parkedOpen)" @click="parkedOpen = !parkedOpen">
          <dt-icon-chevron-down size="200" :class="{ 'now__chev--closed': !parkedOpen }" /> {{ s.label }} <span class="now__n">{{ s.items.length }}</span>
        </button>
        <h3 v-else class="now__h">{{ s.label }} <span class="now__n">{{ s.items.length }}</span></h3>
        <template v-if="s.id !== 'parked' || parkedOpen">
          <ul v-if="s.items.length" class="now__list">
            <li v-for="it in s.items" :key="it.id" class="now__row" :data-state="it.state" :data-priority="it.priority">
              <span class="now__mark" :title="SOURCE_LABEL[it.source] || it.source" aria-hidden="true"><component :is="mark(it.source)" size="200" /></span>
              <div class="now__main">
                <button v-if="it.taskId" type="button" class="now__brief" @click="openCard(it.taskId)">{{ it.brief || it.title }}</button>
                <span v-else class="now__brief">{{ it.brief || it.title }}</span>
                <p class="now__why" :data-kind="it.topic && it.topic.kind">{{ it.why }}</p>
                <div class="now__foot">
                  <p class="now__meta">
                    <time v-if="when(it.at)" :datetime="it.at">{{ when(it.at) }}</time>
                    <span class="now__source">{{ SOURCE_LABEL[it.source] || it.source }}</span>
                  </p>
                  <div class="now__actions">
                    <dt-button v-if="it.taskId" importance="clear" kind="muted" size="100" :aria-label="'Open: ' + it.title" title="Open the card" @click="openCard(it.taskId)">
                      <template #startIcon><dt-icon-arrow-up-right size="200" /></template>
                    </dt-button>
                    <dt-button v-if="it.state === 'new'" importance="clear" kind="muted" size="100" :aria-label="'Release: ' + it.title" title="Release from the queue" @click="releaseItems([it.id])">
                      <template #startIcon><dt-icon-check size="200" /></template>
                    </dt-button>
                    <dt-button v-if="it.state !== 'parked' && it.state !== 'paused'" importance="clear" kind="muted" size="100" :aria-label="'Park: ' + it.title" title="Park" @click="setItemState(it.id, 'parked')">
                      <template #startIcon><dt-icon-pause size="200" /></template>
                    </dt-button>
                    <dt-button v-else importance="clear" kind="muted" size="100" :aria-label="'Unpark: ' + it.title" title="Unpark" @click="setItemState(it.id, 'new')">
                      <template #startIcon><dt-icon-eye size="200" /></template>
                    </dt-button>
                    <dt-button importance="clear" kind="muted" size="100" :aria-label="'Dismiss: ' + it.title" title="Dismiss" @click="setItemState(it.id, 'dismissed')">
                      <template #startIcon><dt-icon-close size="200" /></template>
                    </dt-button>
                  </div>
                </div>
              </div>
            </li>
          </ul>
          <p v-else class="now__empty">Nothing here.</p>
        </template>
      </section>
    </div>
  </aside>
</template>
