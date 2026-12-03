<script setup>
// The resize handle on the drawer's left edge. Dialtone's DtResizable splits one container among panels, which does not fit a drawer that keeps its own
// saved width, so this is custom: Dialtone's handle look (d-resizable-handle) and its separator keys (arrows, Shift for a big step, Ctrl or Meta for one pixel,
// Home, End, R to reset to the default width, double-click to reset). The drawer is on the right, so dragging left makes it wider.
import { computed } from 'vue';
import { persist, ui } from '../../store.js';
import { DRAWER_MIN, drawerWidth } from '../../lib/drawer.js';

const props = defineProps({ max: { type: Number, required: true } });
const w = computed(() => drawerWidth(props.max));
const set = n => { ui.drawerW = Math.max(DRAWER_MIN, Math.min(props.max, n)); };

function down(e) {
  if (e.button !== 0) return;
  const h = e.currentTarget, x0 = e.clientX, w0 = w.value;
  h.setPointerCapture(e.pointerId); h.classList.add('d-resizable-handle--active'); document.body.style.userSelect = 'none';
  const move = ev => set(w0 - (ev.clientX - x0));
  const up = () => {
    h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
    h.classList.remove('d-resizable-handle--active'); document.body.style.userSelect = ''; persist();
  };
  h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}
function key(e) {
  const step = e.ctrlKey || e.metaKey ? 1 : e.shiftKey ? 24 : 8;
  let n = null;
  if (e.key === 'ArrowRight') n = w.value - step; else if (e.key === 'ArrowLeft') n = w.value + step;
  else if (e.key === 'Home') n = DRAWER_MIN; else if (e.key === 'End') n = props.max; else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); reset(); return; }
  if (n === null) return;
  e.preventDefault(); set(n); persist();
}
function reset() { ui.drawerW = 0; persist(); } // back to the default: a third of the window, no saved width
</script>

<template>
  <div
    id="drawer-handle" class="d-resizable-handle d-resizable-handle--row drawer__handle" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize drawer"
    :aria-valuenow="w" :aria-valuemin="DRAWER_MIN" :aria-valuemax="max" :aria-valuetext="`${w} pixels`"
    @pointerdown.prevent="down" @keydown="key" @dblclick="reset"
  ><div class="d-resizable-handle__indicator" /></div>
</template>
