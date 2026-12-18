<script setup>
import { computed, onMounted, onUnmounted, watch } from 'vue';
import { ageMs, cardById, connect, effortCardById, markSeen, server, ui } from './store.js';
import { enteredAt } from './lib/lanesort.js';
import { markLaneSeen } from './lib/lanes.js';
import { clock } from './lib/clock.js';
import { healthItems } from './lib/health.js';
import { checkAdvance, closeDrawer, closeZoom, openCard, openChat, openFromHash, openView, overlayActive, panelMode, setArchived, stepCard } from './lib/drawer.js';
import { installAttachmentListeners } from './lib/attachments.js';
import { inTextOrMenu, onArchiveKey } from './lib/archiveKey.js';
import { stepDirection } from './lib/step.js';
import { bindNav, currentNav, nav } from './lib/history.js';
import { archiveEffort } from './lib/model.js';
import * as registry from './views-registry.js';
import './styles/drawer.css';
import './styles/cardmenu.css';
import './styles/effortcard.css';
import AppHeader from './components/AppHeader.vue';
import BoardView from './components/BoardView.vue';
import NowPanel from './components/NowPanel.vue';
import CommandBar from './components/CommandBar.vue';
import FilterBar from './components/FilterBar.vue';
import DrawerShell from './components/drawer/DrawerShell.vue';
import CardDrawer from './components/drawer/CardDrawer.vue';
import ToastHost from './components/drawer/ToastHost.vue';
import DropMergeModal from './components/menu/DropMergeModal.vue';
import NoticeHost from './components/NoticeHost.vue';
import Lightbox from './components/lightbox/Lightbox.vue';

const health = computed(() => {
  const items = healthItems(server.value.warnings, server.value.live && server.value.live.sync);
  return { items, warn: items.some(h => h.warn !== false) };
});
const fmtTok = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
const foot = computed(() => {
  const s = server.value.scribe; if (!s) return { text: '', warn: false };
  const state = !s.on ? 'OFF (scribe.off exists)' : s.running ? 'running' : 'not running';
  return {
    warn: !s.on || !s.running,
    text: `Card writer ${state} · ${s.model} (${s.effort}) · ${s.callsLastHour} of ${s.maxCallsPerHour} calls this hour · ${fmtTok(s.tokensLastHour)} tokens${s.costLastHour != null ? ' · $' + s.costLastHour.toFixed(4) : ''}${s.lastCallAt ? ' · last ' + clock(s.lastCallAt) : ''}`,
  };
});

// ---------- the page and the drawer ----------
const setPage = p => { ui.page = p; };
const pageView = computed(() => (registry.PAGE_VIEWS || {})[ui.page]);
const drawerViews = computed(() => registry.DRAWER_VIEWS || {}); // { settings, chat, effort }: each renders its own DrawerHead inside the shell
const card = computed(() => (ui.view && ui.view.type === 'card' ? cardById.value[ui.view.id] || null : null));
const other = computed(() => (ui.view && ui.view.type !== 'card' ? drawerViews.value[ui.view.type] || null : null));

// The open card follows every state push: it closes if the card is gone, and its replies count as seen.
watch(server, () => { if (ui.view && ui.view.type === 'card') { const c = cardById.value[ui.view.id]; if (!c) closeDrawer(); else markSeen(c); } checkAdvance(); });
// Opening a card clears its New marker (lib/lanes.js).
watch(card, c => { if (c) { markSeen(c); markLaneSeen(c.id, enteredAt(c, ageMs(c))); } });
// The first load applies the address (a copied link, a reload), then history starts recording: from here each change of card, tab or chip filter is one entry.
watch(() => ui.loaded, ok => { if (ok) { openFromHash(setPage, { initial: true }); nav.start(currentNav()); } });
bindNav();

const onHash = () => openFromHash(setPage);
const onPop = () => { nav.popped(); openFromHash(setPage); }; // the browser's Back and Forward, and the header's buttons
// Esc closes the topmost layer: the image preview, then the stream filter (which closes itself and returns focus), then the drawer.
// Esc does nothing while a field has focus: a person typing a comment or an answer must not lose the panel by reaching for Esc.
const inField = el => !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
function onEscape(e) {
  if (e.key !== 'Escape' || inField(e.target)) return;
  if (closeZoom()) { e.stopPropagation(); return; }
  if (document.querySelector('.d-popover__dialog:is([aria-label="Streams"], [aria-label="Columns"]):not([aria-hidden="true"])')) return; // the stream filter or the Columns menu is open: it closes itself on this Esc, the drawer stays
  closeDrawer();
}
const slash = e => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
  if (e.key === '/' && !typing) { e.preventDefault(); document.getElementById('search')?.focus(); }
  // ":" opens the command box (the search box keeps "/")
  else if (e.key === ':' && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); ui.cmdOpen = true; document.getElementById('command-text')?.focus(); }
};
// Cmd (or Ctrl) + Shift + K starts a new effort from anywhere; if it is already open, it just goes to its text field.
const newEffort = e => {
  if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || String(e.key).toLowerCase() !== 'k' || !drawerViews.value.effort) return;
  e.preventDefault();
  if (ui.view && ui.view.type === 'effort') document.getElementById('effort-text')?.focus();
  else openView({ type: 'effort' }, null);
};
// Delete or Backspace archives the board card that has focus, never the open panel's card (lib/archiveKey.js has the rules).
const archiveKey = e => onArchiveKey(e, {
  cardById: cardById.value, effortCardById: effortCardById.value,
  archiveCard: id => setArchived(id, true), archiveEffort,
});
// J or Down opens the next card, K or Up the previous one (lib/drawer.js stepCard), while a card is open beside the board. Only from the board, the panel itself or the page:
// with focus on a control inside the panel the arrows belong to that control (a choice group), and typing never steps.
const stepKey = e => {
  const dir = stepDirection(e);
  if (!dir || e.repeat || e.defaultPrevented || !ui.view || !['card', 'effortcard'].includes(ui.view.type) || overlayActive.value) return;
  const t = e.target;
  if (inTextOrMenu(t) || !(t === document.body || t === document.getElementById('drawer') || (t.closest && t.closest('#board')))) return;
  e.preventDefault(); // the arrows would also scroll the page
  stepCard(dir);
};
let stopAtt = null;
onMounted(() => {
  connect(); stopAtt = installAttachmentListeners();
  document.addEventListener('keydown', slash); document.addEventListener('keydown', newEffort); document.addEventListener('keydown', archiveKey); document.addEventListener('keydown', stepKey); document.addEventListener('keydown', onEscape, true); window.addEventListener('hashchange', onHash); window.addEventListener('popstate', onPop);
});
onUnmounted(() => {
  if (stopAtt) stopAtt();
  document.removeEventListener('keydown', slash); document.removeEventListener('keydown', newEffort); document.removeEventListener('keydown', archiveKey); document.removeEventListener('keydown', stepKey); document.removeEventListener('keydown', onEscape, true); window.removeEventListener('hashchange', onHash); window.removeEventListener('popstate', onPop);
});
const toggleView = (type, el) => { if (ui.view && ui.view.type === type) closeDrawer(); else openView({ type }, el); };
</script>

<template>
  <div id="app-shell" class="app">
    <app-header :settings-ready="!!drawerViews.settings" :effort-ready="!!drawerViews.effort" @page="setPage" @settings="toggleView('settings', $event)" @effort="toggleView('effort', $event)" @command="ui.cmdOpen = !ui.cmdOpen" />
    <filter-bar />
    <command-bar />
    <div id="work" class="work" :data-mode="panelMode" :style="ui.nowOpen && ui.nowW ? { '--now-w': ui.nowW + 'px' } : null">
      <now-panel v-if="ui.nowOpen" />
      <div :id="`dt-panel-${ui.page}`" class="pages" role="tabpanel" :aria-labelledby="`dt-tab-${ui.page}`" :inert="overlayActive" :aria-hidden="overlayActive ? 'true' : null"> <!-- ids are the ones DtTab points at (aria-controls) -->
        <board-view v-if="ui.page === 'board'" @open="openCard" />
        <component :is="pageView" v-else-if="pageView" @open="openCard" @restore="id => setArchived(id, false)" @chat="openChat" />
        <main v-else class="pending-view" :aria-label="ui.page"><p>The {{ ui.page }} view is not ported yet. Open the current board at 127.0.0.1:4177 for it.</p></main>
      </div>
      <drawer-shell v-if="ui.view" :chat="ui.view.type === 'chat'">
        <card-drawer v-if="card" :key="card.id" :card="card" />
        <component :is="other" v-else-if="other" :id="ui.view.type === 'effortcard' ? ui.view.id : undefined" />
      </drawer-shell>
      <div class="corner-host">
        <notice-host />
        <toast-host />
        <drop-merge-modal />
      </div>
    </div>
    <footer v-if="foot.text || health.items.length" id="foot" class="foot" :class="{ 'foot--warn': foot.warn || health.warn }" aria-label="Board health">
      <span v-if="foot.text">{{ foot.text }}</span>
      <span v-for="h in health.items" :key="h.key" class="foot__problem" :title="h.details.join('\n')"><template v-if="foot.text"> · </template>{{ h.text }}</span>
    </footer>
    <lightbox />
  </div>
</template>
