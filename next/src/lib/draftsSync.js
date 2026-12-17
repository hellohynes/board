// Unsent drafts: the working copy the forms bind to, and its saving to localStorage (rules in ./drafts.js; same keys and records as the current page).
// Drafts are small and separate from the server's state, so one deep watch on them is cheap; the 740 KB board state is never watched.
// Written 300 ms after the last edit, and at once when the page is hidden or closed. Without storage the board works from memory.
import { computed, reactive, watch } from 'vue';
import { CHAT, compactDec, create, fitDec, isEmpty, key } from './drafts.js';

const store = create(() => window.localStorage);
export const DRAFT_SAVED = 'Draft saved', DRAFT_TAB = 'Draft kept in this tab only';

const blankDec = d => ({ pick: '', text: '', note: '', ...d, picks: d && d.picks ? d.picks.slice() : [] });
const fillDec = dec => Object.fromEntries(Object.entries(dec || {}).map(([id, d]) => [id, blankDec(d)]));
const blank = (m = {}) => ({ opt: m.opt || '', note: m.note || '', comment: m.comment || '', dec: fillDec(m.dec) });

// { cardId: { opt, note, comment, dec: { questionId: { pick, picks, text, note } } } }, and the chat text per recipient
export const drafts = reactive({});
export const chatDrafts = reactive({});
export const draftState = reactive({ saved: true, dirty: false });

const loaded = store.load();
Object.keys(loaded).forEach(card => { if (card === CHAT) Object.assign(chatDrafts, loaded[card]); else drafts[card] = blank(loaded[card]); });

// storage key -> { card, field, j }: what is stored now (j is the JSON of the value). held: storage key -> clientId of a send that is not confirmed yet.
const written = new Map(), held = new Map();
function current() {
  const out = new Map();
  Object.keys(drafts).forEach(id => {
    const d = drafts[id];
    ['comment', 'note', 'opt'].forEach(f => { if (!isEmpty(f, d[f])) out.set(key(id, f), [id, f, d[f]]); });
    const dec = compactDec(d.dec); if (!isEmpty('dec', dec)) out.set(key(id, 'dec'), [id, 'dec', dec]);
  });
  Object.keys(chatDrafts).forEach(to => { if (!isEmpty(to, chatDrafts[to])) out.set(key(CHAT, to), [CHAT, to, chatDrafts[to]]); });
  return out;
}
const slot = (id, f, v) => ({ card: id, field: f, j: JSON.stringify(v) });
(function seed() { const now = current(); now.forEach(([id, f, v], k) => written.set(k, slot(id, f, v))); }());

// what differs between the drafts in memory and what is stored: values to write, stored keys to remove
function diff() {
  const now = current(), writes = [], removes = [];
  now.forEach(([id, f, v], k) => { const s = slot(id, f, v), w = written.get(k); if (!w || w.j !== s.j) writes.push([k, s, v]); });
  written.forEach((w, k) => { if (!now.has(k) && !held.has(k)) removes.push([k, w]); }); // a held draft stays in storage until the server confirms the send
  return { writes, removes };
}
let timer = 0;
export function flushDrafts() {
  clearTimeout(timer); timer = 0;
  const { writes, removes } = diff(); let ok = true;
  writes.forEach(([k, s, v]) => { if (store.save(s.card, s.field, v)) { written.set(k, s); held.delete(k); } else ok = false; });
  removes.forEach(([k, w]) => { if (store.save(w.card, w.field, w.field === 'dec' ? null : '')) written.delete(k); else ok = false; });
  draftState.saved = ok; draftState.dirty = false;
}
// Rendering a form creates its blank draft; that is no edit, so only a real difference starts the wait.
watch([drafts, chatDrafts], () => {
  const d = diff(); if (!d.writes.length && !d.removes.length) return;
  draftState.dirty = true; clearTimeout(timer); timer = setTimeout(flushDrafts, 300);
}, { deep: true });
window.addEventListener('pagehide', flushDrafts);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDrafts(); });

// ---------- a send keeps its draft in storage until the server lists it ----------
// The form empties at once, but the stored draft stays until the entry comes back in the inbox, so a send that never reached the server is not lost on a reload.
const keysOf = e => (e.kind === 'comment' ? [key(e.cardId, 'comment')] : e.kind === 'chat' ? [key(CHAT, e.to.id)] : e.answers ? [key(e.cardId, 'dec')] : [key(e.cardId, 'opt'), key(e.cardId, 'note')]);
export function holdDrafts(entry) { keysOf(entry).forEach(k => { if (written.has(k)) held.set(k, entry.clientId); }); }
export function confirmSend(clientId) {
  const now = current();
  held.forEach((cid, k) => {
    if (cid !== clientId) return;
    held.delete(k);
    const w = written.get(k);
    if (w && !now.has(k) && store.save(w.card, w.field, w.field === 'dec' ? null : '')) written.delete(k); // typed again since: the next save overwrites it
  });
}

// ---------- after the board loads ----------
// Keep only what still fits each card: a pick whose option is gone is dropped. Runs on every board push; a card whose draft already fits is left alone.
export function fitDrafts(cardOf) {
  Object.keys(drafts).forEach(id => {
    const c = cardOf(id), d = drafts[id]; if (!c) return;
    if (d.opt && !((c.drawer && c.drawer.options) || []).some(o => o.id === d.opt)) d.opt = '';
    const have = compactDec(d.dec), fit = fitDec(have, (c.decision && c.decision.items) || []);
    if (JSON.stringify(have) !== JSON.stringify(fit)) d.dec = fillDec(fit);
  });
}
// Whose drafts are still wanted after a push: lane cards, and effort cards (their drawer's comment box is keyed 'effort:<id>', which is never a lane card id).
export function draftIsLive(cards, effortCards) {
  const ids = new Set((cards || []).map(c => c.id));
  (effortCards || []).forEach(e => ids.add('effort:' + e.id));
  return id => ids.has(id);
}
// A card that is gone takes its drafts with it. Call only after a clean board load, so a read error never wipes them.
export function pruneDrafts(isLive) {
  store.prune(isLive);
  Object.keys(drafts).forEach(id => { if (!isLive(id)) delete drafts[id]; });
  [...written.keys()].forEach(k => { const w = written.get(k); if (w.card !== CHAT && !isLive(w.card)) { written.delete(k); held.delete(k); } });
}

// ---------- reading drafts ----------
export function draftOf(id) { return drafts[id] || (drafts[id] = blank()); }
export const hasDecDraft = id => !!drafts[id] && !isEmpty('dec', drafts[id].dec);
export const hasOptDraft = id => !!drafts[id] && (!!drafts[id].opt || !!drafts[id].note.trim());

// The line next to a form: its own hint or warning first, else whether the draft it holds is saved. Shown once the save is done (not while the 300 ms wait runs).
export function draftLine(has, status, warn) {
  return computed(() => {
    if (status.value) return { text: status.value, warn: warn.value };
    return { text: has.value && !draftState.dirty ? (draftState.saved ? DRAFT_SAVED : DRAFT_TAB) : '', warn: false };
  });
}
