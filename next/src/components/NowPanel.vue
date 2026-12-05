<script setup>
// The Now panel: the items that came from decisions, sends and events, grouped by what they ask of you.
// A row with a task opens that card's drawer; the row actions set the item's own state (the card's Pause lives in the drawer).
// Its width is dragged from the right edge (saved in board.layout) like a column's.
import { computed } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconArrowUpRight, DtIconBell, DtIconClose, DtIconEye, DtIconInbox, DtIconPause, DtIconSparkle } from '@dialpad/dialtone-icons/vue';
import { nowItems, persist, rel, toggleNow, ui } from '../store.js';
import { groupItems, SECTIONS, SOURCE_LABEL } from '../lib/items.js';
import { openCard, setItemState } from '../lib/drawer.js';

const NOW_MIN = 240, NOW_MAX = 640;
const groups = computed(() => groupItems(nowItems.value));
const when = at => { const t = Date.parse(at || ''); return isNaN(t) ? '' : rel(t); };
const MARKS = { decision: DtIconBell, inbox: DtIconInbox, event: DtIconSparkle };
const mark = source => MARKS[source] || DtIconSparkle;
const sectionCount = id => groups.value[id].length;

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
    <div class="now__body">
      <section v-for="[id, label] in SECTIONS" :key="id" class="now__section" :aria-label="label">
        <h3 class="now__h">{{ label }} <span class="now__n">{{ sectionCount(id) }}</span></h3>
        <ul v-if="groups[id].length" class="now__list">
          <li v-for="it in groups[id]" :key="it.id" class="now__row" :data-state="it.state">
            <span class="now__mark" :title="SOURCE_LABEL[it.source] || it.source" aria-hidden="true"><component :is="mark(it.source)" size="200" /></span>
            <div class="now__main">
              <button v-if="it.taskId" type="button" class="now__name" @click="openCard(it.taskId)">{{ it.title }}</button>
              <span v-else class="now__name">{{ it.title }}</span>
              <p v-if="it.snippet" class="now__snippet">{{ it.snippet }}</p>
              <div class="now__foot">
                <p class="now__meta"><template v-if="when(it.at)"><time :datetime="it.at">{{ when(it.at) }}</time></template><span class="sr-only"> · {{ SOURCE_LABEL[it.source] || it.source }}</span></p>
                <div class="now__actions">
                  <dt-button v-if="it.taskId" importance="clear" kind="muted" size="100" :aria-label="'Open ' + it.title" title="Open the card" @click="openCard(it.taskId)">
                    <template #startIcon><dt-icon-arrow-up-right size="200" /></template>
                  </dt-button>
                  <dt-button v-if="it.state === 'new'" importance="clear" kind="muted" size="100" :aria-label="'Mark seen: ' + it.title" title="Mark seen" @click="setItemState(it.id, 'seen')">
                    <template #startIcon><dt-icon-eye size="200" /></template>
                  </dt-button>
                  <dt-button v-if="it.state !== 'paused'" importance="clear" kind="muted" size="100" :aria-label="'Pause: ' + it.title" title="Pause" @click="setItemState(it.id, 'paused')">
                    <template #startIcon><dt-icon-pause size="200" /></template>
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
      </section>
    </div>
  </aside>
</template>
