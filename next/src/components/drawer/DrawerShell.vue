<script setup>
// The drawer panel: it sits beside the board (Beside) or floats over it (Over; full screen on a phone), with a resize handle on its left edge,
// a scrolling body, and a sticky title bar (DrawerHead, which every view puts first in the body). Every view fills the default slot.
// The panel itself never changes with the view; the aside keeps the label "Card details" for every view, as the current page does.
// Props: chat (the body does not scroll as a whole, the chat thread does). Slot: default = DrawerHead + the view's sections.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { DRAWER_MIN, drawerWidth, overlayActive } from '../../lib/drawer.js';
import { atId } from '../../store.js';
import DrawerHandle from './DrawerHandle.vue';

defineProps({ chat: { type: Boolean, default: false } });

// The most the user can drag the drawer to is half the work area.
const workW = ref(0);
const max = computed(() => Math.max(DRAWER_MIN, Math.floor(workW.value * 0.5)));
const width = computed(() => drawerWidth(max.value));
const scrolled = ref(false);
const root = ref(null), bodyEl = ref(null);
let ro = null, work = null, sticky = null, mo = null, raf = 0;

// The pinned head and the decision footer cover part of the scroll area: tell the browser how much (scroll-padding in drawer.css),
// so Tab and the jump links never leave a control under either. The footer comes and goes, so the elements are looked up again on every change.
function syncSticky() {
  raf = 0;
  const body = bodyEl.value; if (!body) return;
  const head = body.querySelector('.drawer__head'), foot = body.querySelector('.dec-foot');
  body.style.setProperty('--drawer-head-h', (head ? head.offsetHeight : 0) + 'px');
  body.style.setProperty('--drawer-foot-h', (foot ? foot.offsetHeight : 0) + 'px');
  sticky.disconnect(); if (head) sticky.observe(head); if (foot) sticky.observe(foot);
}
// Shift+Tab from the panel's first stop (the panel itself, or its resize handle) goes back to the card it opened from, not to the last control on the board.
function onKeydown(e) {
  if (e.key !== 'Tab' || !e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || overlayActive.value) return;
  const first = root.value.querySelector('[role="separator"]');
  if (e.target !== root.value && e.target !== first) return;
  const back = atId.value && document.querySelector(`#board [data-open="${CSS.escape(atId.value)}"]`);
  if (!back) return;
  e.preventDefault();
  back.focus({ preventScroll: true });
}
const queueSync = () => { if (!raf) raf = requestAnimationFrame(syncSticky); };
onMounted(() => {
  work = root.value.parentElement;
  workW.value = work.clientWidth;
  // the notices read the width from the work area to stay left of the panel
  watch(width, w => work.style.setProperty('--drawer-w', w + 'px'), { immediate: true });
  ro = new ResizeObserver(() => { workW.value = work.clientWidth; });
  ro.observe(work);
  sticky = new ResizeObserver(queueSync);
  mo = new MutationObserver(queueSync);
  mo.observe(bodyEl.value, { childList: true, subtree: true });
  syncSticky();
});
onBeforeUnmount(() => { if (ro) ro.disconnect(); if (sticky) sticky.disconnect(); if (mo) mo.disconnect(); if (raf) cancelAnimationFrame(raf); if (work) work.style.removeProperty('--drawer-w'); });
</script>

<template>
  <aside id="drawer" ref="root" class="drawer" tabindex="-1" role="complementary" aria-label="Card details" :style="{ '--drawer-w': width + 'px' }" @keydown="onKeydown">
    <drawer-handle :max="max" />
    <div id="drawer-body" ref="bodyEl" class="drawer__body" :class="{ 'drawer__body--chat': chat, 'drawer__body--scrolled': scrolled }" @scroll.passive="scrolled = $event.target.scrollTop > 0">
      <slot />
    </div>
  </aside>
</template>
