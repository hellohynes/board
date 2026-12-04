<script setup>
// The resize handle on a column's right edge. Dialtone's DtResizable splits one container among panels, which does not fit
// columns that keep their own width and scroll sideways, so this is custom: Dialtone's handle look (d-resizable-handle) and its
// separator keys (arrows, Shift for a big step, Ctrl or Meta for one pixel, Home, End, R to reset, double-click to reset).
import { computed } from 'vue';
import { COL_MAX, COL_MIN, colDefault, colWidth, persist, setColumnDefault, ui } from '../store.js';
import { hideToast, toast } from '../lib/drawer.js';

const props = defineProps({ col: { type: Object, required: true } });
const w = computed(() => colWidth(props.col.id));
const clamp = n => Math.max(COL_MIN, Math.min(COL_MAX, n));
const set = n => { ui.colW[props.col.id] = clamp(n); };

function down(e) {
  if (e.button !== 0) return;
  const h = e.currentTarget, x0 = e.clientX, w0 = w.value;
  h.setPointerCapture(e.pointerId); h.classList.add('d-resizable-handle--active'); document.body.style.userSelect = 'none';
  const move = ev => set(w0 + (ev.clientX - x0));
  const up = () => {
    h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
    h.classList.remove('d-resizable-handle--active'); document.body.style.userSelect = ''; persist();
    // the same width for every column is one click away, but only when this one differs from the current default
    if (w.value !== colDefault() && document.querySelectorAll('.col').length > 1) toast(`This column is ${w.value}px`, { label: 'Use for all columns', run: () => { setColumnDefault(w.value); hideToast(); } });
  };
  h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}
function key(e) {
  const step = e.ctrlKey || e.metaKey ? 1 : e.shiftKey ? 24 : 8;
  let n = null;
  if (e.key === 'ArrowRight') n = w.value + step; else if (e.key === 'ArrowLeft') n = w.value - step;
  else if (e.key === 'Home') n = COL_MIN; else if (e.key === 'End') n = COL_MAX; else if (e.key === 'r' || e.key === 'R') n = colDefault();
  if (n === null) return;
  e.preventDefault(); set(n); persist();
}
const reset = () => { set(colDefault()); persist(); };
</script>

<template>
  <div
    class="d-resizable-handle d-resizable-handle--row board-handle" role="separator" aria-orientation="vertical" tabindex="0"
    :aria-label="`Resize ${col.title} column`" :aria-valuenow="w" :aria-valuemin="COL_MIN" :aria-valuemax="COL_MAX" :aria-valuetext="`${w} pixels`"
    @pointerdown.prevent="down" @keydown="key" @dblclick="reset"
  ><div class="d-resizable-handle__indicator" /></div>
</template>
