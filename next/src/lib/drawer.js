// The drawer's state machine: which view is open, where focus goes on open and close, the #card= address, toasts, archive and restore.
// Ported from app/src/board.js (openView, closeDrawer, syncHash, openFromHash, toast, setArchived).
import { computed, nextTick, ref } from 'vue';
import { atId, cardById, effortCards, laneCards, postJson, reloadState, ui } from '../store.js';
import { stepIndex } from './step.js';
import { findCard, parseNav } from './hash.js';
import { nav } from './history.js';
import { isEffortId } from './effortcard.js';
import { resolveCard } from './effortcards.js';
import { isWaitingOnYou } from './stages.js';

// Width of the drawer in px. Min 320; the most it can be dragged to is half the work area (DrawerShell). With no saved width (ui.drawerW is 0) it opens at
// --board-drawer-width (board.css: a third of the window by default), kept inside the same min and max. A width the user dragged and saved (localStorage board.layout) always wins.
export const DRAWER_MIN = 320, DRAWER_SHARE = 0.33;
export const winW = ref(window.innerWidth);
window.addEventListener('resize', () => { winW.value = window.innerWidth; });
const clampW = (n, max) => Math.max(DRAWER_MIN, Math.min(max, n));
// A custom property is not resolved by getComputedStyle, so measure it with a probe element. Reading winW makes every caller measure again when the window is resized
// (the default is a share of the window, so a width measured at 1440 must not be reused at 1100 or 2560).
function drawerCssDefault() {
  const w = winW.value;
  if (!document.body) return Math.round(w * DRAWER_SHARE);
  const probe = document.createElement('div');
  probe.style.cssText = `position: absolute; visibility: hidden; pointer-events: none; width: var(--board-drawer-width, ${DRAWER_SHARE * 100}vw)`;
  document.body.appendChild(probe);
  const px = probe.getBoundingClientRect().width;
  probe.remove();
  return px;
}
export const defaultWidth = max => clampW(Math.round(narrow.value ? winW.value * 0.5 : drawerCssDefault()), max); // floating over a narrow window it takes half of it, so a question still has room
export const drawerWidth = max => (ui.drawerW > 0 ? clampW(ui.drawerW, max) : defaultWidth(max));

// The phone layout (up to 760 px) shows the drawer full screen over the page, like Over.
const mq = window.matchMedia('(max-width: 760px)');
export const mobile = ref(mq.matches);
mq.addEventListener('change', e => { mobile.value = e.matches; });
// While an Over drawer (or the phone's full-screen drawer) covers the page, the page behind it is inert: no hover, clicks or focus.
// Up to 900 px the board is too narrow to share with a panel (one column would be left), so the panel floats over it, as Over does, whatever Settings says.
const mqNarrow = window.matchMedia('(max-width: 900px)');
const narrow = ref(mqNarrow.matches);
mqNarrow.addEventListener('change', e => { narrow.value = e.matches; });
export const panelMode = computed(() => (ui.mode === 'overlay' || narrow.value ? 'overlay' : 'push'));
export const overlayActive = computed(() => !!ui.view && (panelMode.value === 'overlay' || mobile.value));

let returnEl = null; // where focus goes back to when a view opened from a header button or a Streams row closes

// ---------- toast ----------
let toastTimer = null;
export function toast(text, undoIdOrAction) {
  clearTimeout(toastTimer);
  const undoId = typeof undoIdOrAction === 'string' ? undoIdOrAction : null;
  const action = undoIdOrAction && typeof undoIdOrAction === 'object' ? undoIdOrAction : null; // { label, run }
  ui.toast = { text, undoId, action };
  toastTimer = setTimeout(() => { ui.toast = null; }, action ? 8000 : undoId ? 10000 : 5000);
}
export function hideToast() { clearTimeout(toastTimer); ui.toast = null; }

// ---------- open and close ----------
// The address bar follows the open card, the tab and the chip filters: lib/history.js watches them and writes one history entry per change.
const focusEl = (el, opts) => { if (el && el.focus) el.focus({ preventScroll: true, ...opts }); };

export async function openView(view, from) {
  ui.view = view; ui.sel = view.type === 'card' || view.type === 'effortcard' ? view.id : null;
  returnEl = from || null;
  await nextTick();
  // The drawer itself takes focus (no ring, it is not a control); chat and new effort open on their text field.
  focusEl(document.getElementById(view.type === 'chat' ? 'chat-text' : view.type === 'effort' ? 'effort-text' : 'drawer'));
  await afterLayout();
  revealCard(atId.value);
}

// ---------- keep the open card in sight ----------
// The panel narrows the board, so the card you clicked can end up under it. Two animation frames after the open the new width is laid out
// (the panel measures its work area once mounted): then the card's column is scrolled into the board, and the card into its list.
const afterLayout = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
const REVEAL_PAD = 16; // px of air kept around the card
export function revealCard(id) {
  const btn = id && document.querySelector(`#board [data-open="${CSS.escape(id)}"]`);
  const card = btn && btn.closest('.card'), col = card && card.closest('.col'), board = document.getElementById('board');
  if (!card || !col || !board) return;
  // sideways: the whole column, so the card is not cut by the board's edge or by the panel (a column wider than the board lines up with its left edge)
  const b = board.getBoundingClientRect(), c = col.getBoundingClientRect();
  if (c.width + 2 * REVEAL_PAD > b.width || c.left < b.left + REVEAL_PAD) board.scrollLeft += c.left - (b.left + REVEAL_PAD);
  else if (c.right > b.right - REVEAL_PAD) board.scrollLeft += c.right - (b.right - REVEAL_PAD);
  // up or down: the card inside its own list (a card taller than the list lines up with the list's top)
  const list = card.closest('.col__cards');
  if (list) {
    const l = list.getBoundingClientRect(), k = card.getBoundingClientRect();
    if (k.height > l.height || k.top < l.top) list.scrollTop += k.top - l.top;
    else if (k.bottom > l.bottom) list.scrollTop += k.bottom - l.bottom;
  }
}
// ---------- step through the cards, and move on after an answer ----------
// The cards in the order the board draws them: columns left to right, cards top to bottom. A closed or hidden column draws none, so its cards are skipped.
const drawnButtons = () => [...document.querySelectorAll('#board .card [data-open]')];
// Opens the next (dir 1) or previous (dir -1) card and keeps focus on the list, so the next press carries on; the card is scrolled into view (revealCard, run by the open).
// Returns false when there is no such card.
export async function stepCard(dir) {
  const btns = drawnButtons(), ids = btns.map(b => b.getAttribute('data-open'));
  const i = stepIndex(btns.length, atId.value ? ids.indexOf(atId.value) : -1, dir);
  if (i < 0) return false;
  nav.replaceNext(); // stepping through the cards is one place in history, not one entry per card
  await openCard(ids[i]);
  const back = document.querySelector(`#board [data-open="${CSS.escape(ids[i])}"]`);
  if (back) focusEl(back);
  return true;
}
// Settings, "Open the next card that needs a decision after I answer": when an answer to the open card has gone out, remember the cards that need a decision in the order they are drawn;
// once the board's next update moves the answered card out of Needs decision, open the first one after it that still needs one (else the nearest one before it).
// It does nothing if you opened another card meanwhile, or if the card still waits on you (more questions to answer).
let advance = null; // { id: the card on the board, sel: the open card, order: waiting card ids, at }
export function armAdvance(cardId) {
  if (!ui.advance || ui.sel !== cardId) return;
  const drawn = [...document.querySelectorAll('#col-blocked .card [data-open]')].map(b => b.getAttribute('data-open'));
  advance = { id: atId.value || cardId, sel: cardId, order: drawn.length ? drawn : laneCards.value.filter(isWaitingOnYou).map(c => c.id), at: Date.now() };
}
export function checkAdvance() {
  const a = advance; if (!a) return;
  if (ui.sel !== a.sel || Date.now() - a.at > 120000) { advance = null; return; }
  const lane = id => laneCards.value.find(c => c.id === id);
  const here = lane(a.id);
  if (here && isWaitingOnYou(here)) return;
  advance = null;
  const i = a.order.indexOf(a.id);
  const next = [...a.order.slice(i + 1), ...a.order.slice(0, Math.max(i, 0)).reverse()].find(id => { const c = lane(id); return c && isWaitingOnYou(c); });
  if (next) openCard(next);
}

// An older round that was folded into its effort opens the effort's card, with that round named so its History group opens.
// An effort whose only open item is one question waiting on you opens straight to that question (its header links back to the effort).
export function soleQuestion(effortId) {
  const ec = effortCards.value.find(e => e.id === effortId);
  if (!ec || (ec.sections || []).some(x => (x.itemIds || []).length)) return null;
  const open = (ec.itemIds || []).map(i => cardById.value[i]).filter(c => c && (c.ownCol || c.col) !== 'done');
  return open.length === 1 && open[0].decision && isWaitingOnYou({ col: open[0].ownCol || open[0].col, status: open[0].ownStatus || open[0].status }) ? open[0].id : null;
}
// The effort's own drawer, never redirected: the back link in a card's header.
export const openEffort = effortId => openView({ type: 'effortcard', id: 'effort:' + effortId }, null);
export const openCard = id => {
  if (isEffortId(id)) { const q = soleQuestion(String(id).slice('effort:'.length)); return q ? openCard(q) : openView({ type: 'effortcard', id }, null); } // an effort card: its items are in its drawer
  const r = resolveCard(cardById.value, id); return openView({ type: 'card', id: r.id, round: r.round }, null);
};

export async function closeDrawer() {
  if (!ui.view) return;
  const id = atId.value || ui.sel, ret = returnEl; // the board card that stands for the open view (an effort with one question: the effort card)
  ui.view = null; ui.sel = null; returnEl = null;
  await nextTick(); // the page must be live again (not inert) before focus goes back
  const back = id ? document.querySelector(`#board [data-open="${CSS.escape(id)}"]`) : ret;
  focusEl(back);
}

// The pages the tab part of a link may name.
const PAGES = ['board', 'efforts', 'organize', 'streams', 'archived'];
// Applies the address: the tab, the chip filters and the open card, so a copied link or the browser's Back and Forward return to it. Idempotent: what already matches is left alone.
// A card ref an unknown id only shows a notice; the board stays as it is. setPage is passed in by App (it owns the page switch).
export function openFromHash(setPage, { initial = false } = {}) {
  if (!ui.loaded) return;
  const n = parseNav(location.hash);
  // The Stage or Area choice rides in the address. The page's first load with none in it keeps the one saved in this browser; Back and Forward to an entry with none means Stage.
  if (n.by || !initial) ui.groupBy = n.by === 'area' ? 'area' : 'stage';
  const tab = PAGES.includes(n.tab) ? n.tab : '';
  ui.fEffort = n.effort || null; ui.fArea = n.area || null;
  if (!n.card) { if (ui.page !== (tab || 'board')) setPage(tab || 'board'); if (ui.view && (ui.view.type === 'card' || ui.view.type === 'effortcard')) closeDrawer(); return; }
  const want = tab; // a link that names a tab keeps it; an older #card= link goes to the board, or to Archived for an archived card
  const ref = n.card;
  const ec = effortCards.value.find(e => 'effort:' + e.id === ref || (e.code && e.code.toLowerCase() === ref.toLowerCase())); // an effort card, by its id or its short code
  if (ec) { setPage(want || 'board'); if (!(ui.view && ui.view.type === 'effortcard' && ui.view.id === 'effort:' + ec.id)) openCard('effort:' + ec.id); return; }
  const c = findCard(Object.values(cardById.value), ref); // the link may carry a short code (#card=C-4F2A)
  if (!c) { toast('No card with this id or code: ' + ref); return; }
  const r = resolveCard(cardById.value, c.id), shownCard = cardById.value[r.id] || c;
  const page = want || (shownCard.archived ? 'archived' : 'board');
  if (ui.page !== page) setPage(page);
  if (ui.sel === r.id && ui.view && ui.view.type === 'card') return;
  openCard(c.id);
}

// ---------- archive and restore ----------
export async function setArchived(id, on, reason) {
  const c = cardById.value[id], title = c ? c.title : id, col = c && c.col;
  const cardsIn = () => (col ? [...document.querySelectorAll(`#board [data-col="${col}"] .card`)] : []);
  const idx = cardsIn().findIndex(el => el.getAttribute('data-id') === id);
  let j;
  try { j = await postJson('/api/archive', { cardId: id, archived: on, ...(on && reason ? { reason } : {}) }); } catch { toast('Could not reach the board server.'); return; }
  if (!j.ok) { toast('Could not ' + (on ? 'archive' : 'restore') + ' the card. ' + (j.error || 'Try again.')); return; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); return; }
  if (!on) { toast('Restored "' + title + '"'); return; }
  if (ui.sel === id) await closeDrawer();
  toast('Archived "' + title + '"', id);
  await nextTick();
  if (ui.page === 'board') {
    const opens = col ? [...document.querySelectorAll(`#board [data-col="${col}"] .card__open`)] : [];
    focusEl(opens[Math.min(Math.max(idx, 0), opens.length - 1)] || document.getElementById('search'));
  }
}

// ---------- assign a card to an effort ----------
// The Unassigned list on the Efforts tab: you place a card on an effort (agents never do). The server answers with the new state.
export async function assignEffort(id, effortId) {
  let j;
  try { j = await postJson('/api/effort-assign', { cardId: id, effortId }); } catch { toast('Could not reach the board server.'); return false; }
  if (!j.ok) { toast('Could not assign the card. ' + (j.error || 'Try again.')); return false; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); }
  return true;
}

// Accept selected: items is [{ cardId, effortId }]. One request; the server checks every item first, so a bad one places nothing. Returns true when all were placed.
export async function assignEffortBulk(items) {
  let j;
  try { j = await postJson('/api/effort-assign-bulk', { items }); } catch { toast('Could not reach the board server.'); return false; }
  if (!j.ok) { toast('Could not place the cards. ' + (j.error || 'Try again.')); return false; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); }
  toast(`Placed ${j.assigned.length} ${j.assigned.length === 1 ? 'card' : 'cards'}`);
  return true;
}

// Archive selected: one request per reason (see archiveBatches). Returns true when every batch went through.
export async function archiveCardsBulk(batches) {
  let n = 0;
  for (const b of batches) {
    let j;
    try { j = await postJson('/api/archive-bulk', { cardIds: b.cardIds, reason: b.reason }); } catch { toast('Could not reach the board server.'); return false; }
    if (!j.ok) { toast('Could not archive the cards. ' + (j.error || 'Try again.')); return false; }
    n += j.archived.length;
  }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); }
  toast(`Archived ${n} ${n === 1 ? 'card' : 'cards'}`);
  return true;
}

// ---------- lightbox ----------
// Closes the image preview and puts focus back on the thumbnail that opened it. Returns false when none was open (Esc then goes on to the next layer).
export function closeZoom() {
  const z = ui.lightbox; if (!z) return false;
  ui.lightbox = null;
  nextTick(() => { if (z.from && document.contains(z.from)) focusEl(z.from); });
  return true;
}
export function openChat(streamId, from) { if (streamId) ui.chatTo = streamId; return openView({ type: 'chat' }, from); }

// ---------- items and pause ----------
// The Now panel's actions: a user state on an item (seen, parked, done, dismissed, or back to new).
// `until` (ISO time) with parked snoozes it: hidden until then, back on its own after.
export async function setItemState(id, state, until) {
  let j;
  try { j = await postJson('/api/items', until ? { id, state, until } : { id, state }); } catch { toast('Could not reach the board server.'); return; }
  if (!j.ok) { toast('Could not update the item. ' + (j.error || 'Try again.')); return; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); }
}

// Release the queue: the named items, or every queued item when ids is left out.
export async function releaseItems(ids) {
  let j;
  try { j = await postJson('/api/items/release', ids ? { ids } : {}); } catch { toast('Could not reach the board server.'); return; }
  if (!j.ok) { toast('Could not release the queue. ' + (j.error || 'Try again.')); return; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); }
}

// Pause holds a card out of its column without archiving it; resume puts it back in its stage.
export async function setPaused(id, on, reason) {
  const c = cardById.value[id], title = c ? c.title : id;
  let j;
  try { j = await postJson('/api/pause', reason ? { cardId: id, paused: on, reason } : { cardId: id, paused: on }); } catch { toast('Could not reach the board server.'); return; }
  if (!j.ok) { toast('Could not ' + (on ? 'pause' : 'resume') + ' the card. ' + (j.error || 'Try again.')); return; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); return; }
  toast((on ? 'Paused "' : 'Resumed "') + title + '"');
}

// Hold sets a card aside until a time (an ISO string); it comes back to its own column by itself. until = null brings it back now.
export async function setHold(id, until, label) {
  const c = cardById.value[id], title = c ? c.title : id;
  let j;
  try { j = await postJson('/api/hold', { cardId: id, until }); } catch { toast('Could not reach the board server.'); return; }
  if (!j.ok) { toast('Could not ' + (until ? 'hold' : 'bring back') + ' the card. ' + (j.error || 'Try again.')); return; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); return; }
  toast(until ? `On hold until ${label}: "${title}"` : `Brought back: "${title}"`);
}

// Later sets a review card aside for the next review sitting (it joins the review session); again clears it.
export async function setLater(id, on) {
  const c = cardById.value[id], title = c ? c.title : id;
  let j;
  try { j = await postJson('/api/later', { cardId: id, later: on }); } catch { toast('Could not reach the board server.'); return; }
  if (!j.ok) { toast('Could not ' + (on ? 'set aside' : 'bring back') + ' the card. ' + (j.error || 'Try again.')); return; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); return; }
  toast((on ? 'Later: "' : 'Back in review: "') + title + '"');
}
