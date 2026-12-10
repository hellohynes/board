<script setup>
// The Now panel: the written briefing (BriefingBody: headline, Needs you, Schedule, People, ...) and, under "Everything waiting on you (N)", the
// old card queue. ?briefing=0 shows the old queue alone. The queue is the server's combined queue (cards and branch items in one rank order). Top to bottom:
//   - the since line (what changed since the last look, grouped by effort, with Seen),
//   - the pinned top item (one sentence, chips, how long it waited, Answer / Later / Archive),
//   - "N more need you" (the ranked list, tapping one makes it the top),
//   - the review session, only when it has cards.
// The top is pinned: a push never reorders what is being read; only acting on it or picking
// another changes it. Its width is dragged from the right edge (saved in board.layout).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { DtIconChevronDown, DtIconClose } from '@dialpad/dialtone-icons/vue';
import { briefingOn } from '../lib/briefingStore.js';
import { cardById, nowItems, nowQueue, nowQueueCount, persist, postJson, reloadState, saveChatTo, server, toggleNow, ui } from '../store.js';
import { pinTop, laterKind, rowCounts } from '../lib/items.js';
import { age, fitSentence, lastLook, moreLine, savedLine, SESSION_GAP_MS, sinceLine, topParts, windowLabel } from '../lib/brief.js';
import { clock, stamp } from '../lib/clock.js';
import { openCard, openView, setArchived, setItemState, setLater, toast } from '../lib/drawer.js';
import { chatDrafts } from '../lib/draftsSync.js';
import { sendComment, sendDecision } from '../lib/forms.js';
import { initialThreadStates, threadAction, threadsFromPayload } from '../lib/threads.js';
import DecisionItem from './drawer/DecisionItem.vue';
import NowItemRow from './NowItemRow.vue';
import BriefingBody from './briefing/BriefingBody.vue';

const NOW_MIN = 240, NOW_MAX = 800;

// ---------- the rows ----------
// The queue is shared with the header (store.js), so the panel and both badges count the same rows.
const rows = nowQueue;
const pinned = ref(null);
// Pinned across pushes: keep the id while it is still there, else take the first row.
watch(rows, rs => { pinned.value = pinTop(pinned.value, rs); }, { immediate: true });
const top = computed(() => rows.value.find(r => r.id === pinned.value) || rows.value[0] || null);
const topCard = computed(() => (top.value && top.value.card) || null);
const counts = computed(() => rowCounts(rows.value));
const more = computed(() => moreLine(counts.value));
const moreOpen = ref(false);
// With the briefing on, the old queue sits under one muted line; opening it also opens its ranked list.
const queueOpen = ref(!briefingOn);
function toggleQueue() { queueOpen.value = !queueOpen.value; if (queueOpen.value) moreOpen.value = true; }
const waitMs = computed(() => {
  const t = Date.parse((top.value && top.value.waitingSince) || '');
  return Number.isNaN(t) ? null : Math.max(0, ui.now - t);
});
// The old cards with open questions come as one row (kind 'batch'): it has no card or item, only a list of cards.
const isBatch = computed(() => !!top.value && top.value.kind === 'batch');
const batchCards = computed(() => (isBatch.value ? top.value.cards || [] : []));
const topEffort = computed(() => (isBatch.value ? 'Several efforts' : (top.value && top.value.effort && top.value.effort.name) || 'Other'));
const topWindow = computed(() => (top.value ? windowLabel(top.value.effectiveWindow, top.value.carriedOver) : ''));

// ---------- the top sentence: at most 3 lines, only the subject gives way ----------
const MAX_LINES = 3;
const parts = computed(() => (isBatch.value ? { subject: '', rest: top.value.title } : topParts({ item: top.value && top.value.item, card: topCard.value, effort: top.value && top.value.effort })));
const lineEl = ref(null);
const shown = ref('');
// Measure on a hidden copy of the line, so the visible one never flickers while the subject is shortened.
function lineCounter(el) {
  const probe = document.createElement('p');
  probe.className = el.className; probe.setAttribute('aria-hidden', 'true');
  Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', pointerEvents: 'none', insetInlineStart: '0', inlineSize: el.getBoundingClientRect().width + 'px' });
  el.parentElement.appendChild(probe);
  const cs = getComputedStyle(probe), lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
  return { lines: t => { probe.textContent = t; return Math.round(probe.getBoundingClientRect().height / lh); }, done: () => probe.remove() };
}
function fit() {
  const p = parts.value, full = (p.lead || '') + p.subject + p.rest;
  shown.value = full;
  const el = lineEl.value;
  if (!el || !el.getBoundingClientRect().width) return;
  const m = lineCounter(el);
  try { shown.value = fitSentence(p, t => m.lines(t) <= MAX_LINES); } finally { m.done(); }
}
let lineWatch = null;
watch(parts, () => nextTick(fit), { immediate: true });
watch(lineEl, el => { if (lineWatch) lineWatch.disconnect(); lineWatch = null; if (el && typeof ResizeObserver !== 'undefined') { lineWatch = new ResizeObserver(() => fit()); lineWatch.observe(el); } });

// ---------- since the last look ----------
const anchor = computed(() => lastLook({
  look: server.value.look, seenAt: server.value.seenAt,
  actions: nowItems.value.map(i => i.changedAt).filter(Boolean), now: ui.now,
}));
const since = computed(() => sinceLine({
  anchor: anchor.value, items: nowItems.value, efforts: server.value.efforts || [],
  clock: t => clock(new Date(t).toISOString()), now: ui.now,
}));
const sinceOpen = ref(false);
const seen = () => postJson('/api/look', { open: true, seen: true }).then(reloadState).catch(() => toast('Could not reach the board server.'));

// ---------- the review session ----------
const reviewRows = computed(() => (server.value.reviewSession || []));
const saved = computed(() => savedLine(reviewRows.value.length));

// ---------- actions ----------
const answerOpen = ref(false), answerLine = ref('');
const openQuestions = computed(() => {
  const c = topCard.value;
  if (!c || !c.decision) return [];
  const dec = c.decision;
  const open = dec.open && dec.open.length ? new Set(dec.open) : null;
  const optional = new Set(dec.optionalIds || []);
  return (dec.items || []).filter(i => !optional.has(i.id) && (!open || open.has(i.id)));
});
const threadList = computed(() => {
  const p = (top.value && top.value.item && top.value.item.payload) || {};
  if (p.kind !== 'threads') return [];
  return threadsFromPayload(p);
});
// The card an approved thread reply is sent on: the item's card, or the one the branch payload names.
const threadCard = computed(() => {
  if (topCard.value) return topCard.value;
  const id = top.value && top.value.item && top.value.item.payload && top.value.item.payload.cardId;
  return id ? cardById.value[id] || null : null;
});
// Per-thread state (pending / editing / approved / skipped and the reply text). It resets only when
// the top item changes, so a live push never loses an approval.
const threadStates = ref([]);
watch(() => top.value && top.value.id, () => { threadStates.value = initialThreadStates(threadList.value); });
threadStates.value = initialThreadStates(threadList.value);
// Approve is the only action that posts, and only the click does it: it sends the reply through the
// same comment path as the drawer. Edit changes the text first; Skip leaves the thread alone.
function actThread(i, action) {
  if (action === 'approve' && !threadCard.value) { toast('No card to send this reply on.'); return; }
  const r = threadAction(threadStates.value, i, action);
  threadStates.value = r.states;
  if (r.error) { toast(r.error); return; }
  if (!r.post) return;
  const warning = sendComment(threadCard.value, r.post);
  toast(warning || 'Reply approved and sent.');
}
function answer() {
  if (topCard.value && !topCard.value.decision) { openCard(topCard.value.id); return; }
  if (!top.value) return;
  answerOpen.value = !answerOpen.value;
}
function send() {
  const w = sendDecision(topCard.value);
  answerLine.value = w || 'Sent.';
  if (!w) answerOpen.value = false;
}
function later() {
  const r = top.value; if (!r) return;
  if (laterKind(r) === 'review' && r.card) { setLater(r.card.id, true); return; }
  if (r.item) setItemState(r.item.id, 'parked', new Date(ui.now + SESSION_GAP_MS).toISOString());
}
function archive() {
  const r = top.value; if (!r) return;
  if (r.card) setArchived(r.card.id, true);
  else if (r.item) setItemState(r.item.id, 'dismissed');
}

// A batch that changes the repo asks first. The board never merges by itself: confirming hands
// the exact list to the chief in Chat, where the merge is done and reported back.
const confirming = ref(null);
// Acting on a row (or the row leaving) closes its inline answer and merge confirmation.
watch(() => top.value && top.value.id, () => { answerOpen.value = false; answerLine.value = ''; confirming.value = null; });
const batchKind = computed(() => (top.value && top.value.item && top.value.item.payload && top.value.item.payload.kind) || '');
const batchBranches = computed(() => ((top.value && top.value.item && top.value.item.payload && top.value.item.payload.branches) || []));
const batchCount = computed(() => ((top.value && top.value.item && top.value.item.payload && top.value.item.payload.count) || batchBranches.value.length));
function askMerge() { confirming.value = top.value ? top.value.id : null; }
function cancelMerge() { confirming.value = null; }
function confirmMerge() {
  const list = batchBranches.value.map(b => `${b.repo} ${b.branch}${b.pr ? ' (#' + b.pr + ')' : ''}`).join('\n');
  chatDrafts.chief = `Please merge these ${batchCount.value} approved PR${batchCount.value === 1 ? '' : 's'}:\n${list}`;
  saveChatTo('chief');
  confirming.value = null;
  openView({ type: 'chat' });
}
// ---------- width drag on the right edge (same handle look and keys as a column's) ----------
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
// answers 409 and nothing happens, so the panel works the same either way). Closing is the since-line's
// anchor; opening never clears it.
const look = open => postJson('/api/look', { open }).catch(() => {});
onMounted(() => look(true));
onBeforeUnmount(() => { look(false); if (lineWatch) lineWatch.disconnect(); });
</script>

<template>
  <aside id="now-panel" class="now" :class="{ 'now--briefing': briefingOn }" :style="ui.nowW ? { '--now-w': ui.nowW + 'px' } : null" aria-label="Now">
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
      <briefing-body v-if="briefingOn" @open="openCard" />
      <section v-if="briefingOn" class="now__all" aria-label="The old queue">
        <button type="button" class="now__all-h" :aria-expanded="String(queueOpen)" aria-controls="now-queue" @click="toggleQueue">
          <dt-icon-chevron-down size="200" class="now__chev" :class="{ 'now__chev--closed': !queueOpen }" />
          <span>Everything waiting on you ({{ nowQueueCount }})</span>
        </button>
      </section>
      <div v-if="queueOpen" id="now-queue" class="now__queue-old">
      <!-- since the last look -->
      <div class="now__since">
        <button type="button" class="now__since-h" :aria-expanded="String(sinceOpen)" aria-controls="now-updates" :class="{ 'is-quiet': since.none }" @click="sinceOpen = !sinceOpen">
          <dt-icon-chevron-down size="200" class="now__chev" :class="{ 'now__chev--closed': !sinceOpen }" />
          <span>{{ since.text }}</span>
        </button>
        <div v-show="sinceOpen" id="now-updates" class="now__updates">
          <div v-for="g in since.groups" :key="g.effortId || 'other'" class="now__upd-group">
            <p class="now__upd-effort">{{ g.effort }} <span class="now__n">{{ g.count }}</span></p>
            <ul class="now__upd-list">
              <li v-for="u in g.items" :key="u.id" class="now__upd">{{ u.brief || u.title }}</li>
            </ul>
          </div>
          <p v-if="since.none" class="now__empty">Nothing changed.</p>
          <dt-button class="now__seen" importance="outlined" kind="muted" size="100" title="Everything since this moment is no longer new" @click="seen">Seen</dt-button>
        </div>
      </div>

      <!-- the pinned top -->
      <section v-if="top" class="now__top" aria-label="Top item">
        <p ref="lineEl" class="now__top-line">{{ shown }}</p>
        <div class="now__chips now__chips--top">
          <span class="now__chip now__chip--window" :data-window="top.effectiveWindow">{{ topWindow }}</span>
          <span v-if="top.review" class="now__chip now__chip--review">Review</span>
          <span class="now__top-effort">{{ topEffort }} · <time v-if="waitMs != null" :datetime="top.waitingSince">{{ age(waitMs) }}</time><span v-else>just arrived</span><span v-if="top.asOf"> · as of {{ clock(top.asOf) }}</span></span>
        </div>
        <div class="now__actions now__actions--top">
          <dt-button v-if="batchKind === 'merge'" importance="primary" size="100" @click="askMerge">Merge {{ batchCount }}…</dt-button>
          <dt-button v-else importance="primary" size="100" @click="answer">{{ isBatch ? 'Go through them' : (topCard && topCard.decision ? 'Answer' : batchBranches.length ? 'Branches' : 'Answer') }}</dt-button>
          <template v-if="!isBatch">
            <dt-button importance="outlined" kind="muted" size="100" @click="later">Later</dt-button>
            <dt-button importance="clear" kind="muted" size="100" @click="archive">Archive</dt-button>
          </template>
        </div>

        <!-- merge confirmation: nothing merges until this is confirmed -->
        <div v-if="confirming === top.id" class="now__confirm" role="group" aria-label="Confirm merge">
          <p class="now__confirm-q">Merge {{ batchCount }} approved PR{{ batchCount === 1 ? '' : 's' }}? The board does not merge by itself: it hands the list to the chief.</p>
          <ul class="now__confirm-list">
            <li v-for="b in batchBranches" :key="b.repo + b.branch">{{ b.repo }} {{ b.branch }}<span v-if="b.pr"> #{{ b.pr }}</span></li>
          </ul>
          <div class="now__actions">
            <dt-button importance="primary" size="100" @click="confirmMerge">Ask the chief to merge</dt-button>
            <dt-button importance="clear" kind="muted" size="100" @click="cancelMerge">Cancel</dt-button>
          </div>
        </div>

        <!-- answering inline: the open required questions, sent through the same form path as the drawer -->
        <div v-if="answerOpen" class="now__answer">
          <ul v-if="isBatch" class="now__old">
            <li v-for="c in batchCards" :key="c.cardId" class="now__old-row">
              <button type="button" class="now__old-open" @click="openCard(c.cardId)">
                <span class="now__old-title">{{ c.title }}</span>
                <span class="now__meta">{{ c.effort }} · quiet for {{ c.activityAt ? age(Math.max(0, ui.now - Date.parse(c.activityAt))) : 'a long time' }}</span>
              </button>
              <dt-button importance="clear" kind="muted" size="100" @click="setArchived(c.cardId, true)">Close</dt-button>
            </li>
          </ul>
          <template v-else-if="topCard && topCard.decision">
            <decision-item v-for="q in openQuestions" :key="q.id" :card="topCard" :item="q" />
            <div class="now__actions">
              <dt-button importance="primary" size="100" :disabled="!openQuestions.length" @click="send">Send answers</dt-button>
              <span class="now__muted" role="status">{{ answerLine }}</span>
            </div>
          </template>
          <template v-else-if="threadList.length">
            <div v-for="(t, i) in threadList" :key="i" class="now__thread">
              <p class="now__thread-by">{{ t.author ? `Thread by ${t.author}` : 'A review thread' }}</p>
              <p class="now__thread-q">{{ t.text || 'The ledger has no text for this thread.' }}</p>
              <template v-if="threadStates[i]">
                <textarea
                  v-if="threadStates[i].status === 'editing'" v-model="threadStates[i].text" class="now__thread-edit" rows="3"
                  aria-label="Reply to the thread"
                />
                <p v-else class="now__thread-a">{{ threadStates[i].text || 'No drafted reply yet.' }}</p>
                <div class="now__actions">
                  <template v-if="threadStates[i].status !== 'approved' && threadStates[i].status !== 'skipped'">
                    <dt-button importance="primary" size="100" @click="actThread(i, 'approve')">Approve</dt-button>
                    <dt-button importance="outlined" kind="muted" size="100" @click="actThread(i, 'edit')">Edit</dt-button>
                    <dt-button importance="clear" kind="muted" size="100" @click="actThread(i, 'skip')">Skip</dt-button>
                  </template>
                  <span v-else class="now__muted">{{ threadStates[i].status === 'approved' ? 'Approved' : 'Skipped' }}</span>
                </div>
              </template>
            </div>
          </template>
          <ul v-else-if="batchBranches.length" class="now__confirm-list">
            <li v-for="b in batchBranches" :key="b.repo + b.branch">{{ b.repo }} {{ b.branch }}<span v-if="b.pr"> #{{ b.pr }}</span></li>
          </ul>
          <p v-else class="now__empty">Nothing to answer here: open the item for its full text.</p>
        </div>
      </section>
      <p v-else class="now__empty now__empty--top">Nothing needs you right now.</p>

      <!-- the rest of the queue -->
      <div v-if="counts.more" class="now__more">
        <button type="button" class="now__more-h" :aria-expanded="String(moreOpen)" aria-controls="now-ranked" @click="moreOpen = !moreOpen">
          <dt-icon-chevron-down size="200" class="now__chev" :class="{ 'now__chev--closed': !moreOpen }" />
          <span>{{ more }}</span>
        </button>
        <ul v-show="moreOpen" id="now-ranked" class="now__ranked">
          <now-item-row v-for="r in rows.filter(x => x.id !== (top && top.id))" :key="r.id" :row="r" @pick="pinned = $event" />
        </ul>
      </div>

      <!-- the review session, only when it has something -->
      <section v-if="reviewRows.length" class="now__review" aria-label="Review session">
        <h3 class="now__h">{{ saved }}</h3>
        <ul class="now__list">
          <li v-for="r in reviewRows" :key="r.cardId" class="now__review-row">
            <button type="button" class="now__review-open" @click="openCard(r.cardId)">
              <span class="now__review-title">{{ r.title }}</span>
              <span class="now__meta">{{ r.effort }} · {{ r.waitingSince ? stamp(r.waitingSince) : 'no wait' }}</span>
            </button>
          </li>
        </ul>
      </section>
      </div>
    </div>
  </aside>
</template>
