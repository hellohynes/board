// The board's state and the rules the page applies on top of what the server sends (see DATA-FLOW.md).
// Pure rules are ported unchanged from app/src/board.js; rendering lives in the components.
import { computed, nextTick, reactive, shallowRef, watch } from 'vue';
import { columnOpen, stageCols } from './lib/columns.js';
import { nowRows, queueCount } from './lib/items.js';
import { stamp, span } from './lib/clock.js';
import { confirmSend, draftIsLive, fitDrafts, pruneDrafts } from './lib/draftsSync.js';
import { isNoteOnly } from './lib/rounds.js';
import { canonicalId, sameEffort } from './lib/efforts.js';
import { AREAS, UNPLACED, areaMapFromOrganize, areaName, cardAreaId, cardEffortId, passesChipFilters } from './lib/areas.js';
import { normalizeCard } from './lib/stages.js';
import { AREA_COLS, areaColId, groupOrDefault } from './lib/areaview.js';

export const HDR = { 'x-board-request': '1' };

// ---------- saved layout (same key and shape as the current page: localStorage first, sessionStorage if that is blocked) ----------
function sget(k) { try { return window.sessionStorage.getItem(k); } catch { return null; } }
function sput(k, v) { try { window.sessionStorage.setItem(k, v); } catch { /* storage unavailable */ } }
function lget(k) { try { return window.localStorage.getItem(k); } catch { return sget(k); } }
function lput(k, v) { try { window.localStorage.setItem(k, v); } catch { sput(k, v); } }
const saved = (() => { try { return JSON.parse(lget('board.layout')) || {}; } catch { return {}; } })();
const seenMap = (() => { try { return JSON.parse(window.localStorage.getItem('board.seen')) || {}; } catch { return {}; } })();

export const COL_DEFAULT = 320, COL_MIN = 240, COL_MAX = 640; // px, as in the current page; the resize handle keeps these bounds
export const COL_MODES = ['auto', 'show', 'hide'];
// ---------- state ----------
export const server = shallowRef({
  board: { streams: [], cards: [], asOf: '' }, stages: null, items: [], efforts: [], effortCards: [], cardQueue: [], reviewSession: [], queue: [], otherSuggestions: [], unassigned: [], effortOptions: [], model: { efforts: [], tags: [] }, effortAliases: {}, look: null, seenAt: null, scribe: null, error: null, warnings: [], boardAt: null, chatReplies: {},
  live: { prs: {}, jira: {}, agents: {}, sources: {}, inbox: [] },
});
export const ui = reactive({
  loaded: false, online: false, q: '', streams: {}, page: 'board', sel: null, earlierOpen: false, now: Date.now(),
  nowOpen: saved.nowOpen === true, // the Now panel beside the board; its open state is part of board.layout
  nowW: saved.nowW || 0, // its width in px; 0 = the CSS default
  nowWeak: saved.nowWeak === true, // show the items under the weak-match cutoff (the "Show N weaker matches" toggle)
  mode: saved.mode === 'overlay' ? 'overlay' : 'push',
  drawerW: saved.drawerW || 0, // 0 = no width saved yet: the drawer opens at a third of the window (lib/drawer.js)
  colW: saved.colW || {},
  colDefault: saved.colDefault || 0, // 0 = the board CSS default (--board-column-width); a width applied to every column is saved here
  colAsk: saved.colAsk !== false, // ask after a column resize whether to use that width for every column
  colPrompt: null, // { width } while that question is showing
  // How each column is drawn, saved in board.layout: 'show' (the default: always open at full width, even with no cards), 'auto' (open at page load only if it has
  // cards; a card arriving never opens it) or 'hide' (not drawn; the header says how many are hidden). A stage added later starts as 'show'.
  colMode: Object.fromEntries(Object.entries(saved.colMode || {}).filter(([, v]) => COL_MODES.includes(v))),
  advance: saved.advance === true, // after you answer a card, open the next card that is waiting on you (Settings, off by default)
  colTouch: {}, // columns you opened or closed by clicking their header: true or false, this page only (a reload goes back to the mode)
  autoOpen: {}, // for 'auto' columns: whether each had cards when it was first seen, which is all 'auto' ever looks at
  pending: [], seen: seenMap, refreshNote: '', refreshWarn: false, refreshing: false,
  skew: 0, everFailed: false, // server clock minus this page's clock (ms), and whether the live stream has ever dropped: both feed the freshness indicator (lib/fresh.js)
  // drawer: what is open ({ type: 'card', id } | { type: 'chat' } | { type: 'settings' } | null), the chat recipient (kept like the current page does); drafts live in lib/draftsSync.js
  view: null, chatTo: lget('board.chat.to') || 'chief', toast: null, lightbox: null,
  cmdOpen: false, // the command box under the header
  opsRev: 0, tags: {}, // opsRev counts operations run from a menu (History lists re-read when it changes); tags is the board's tag filter
  // The two chip filters: click an effort chip or an area chip on a card and the board narrows in place. Each is an id, or null when off (area may be 'unplaced').
  fEffort: null, fArea: null,
  // How the board's columns are grouped: 'stage' (the five stages) or 'area' (one column per area). Kept in this browser (localStorage) and named in the address.
  groupBy: groupOrDefault(lget('board.groupBy')),
});
export function persist() { lput('board.layout', JSON.stringify({ mode: ui.mode, drawerW: ui.drawerW, colW: ui.colW, colDefault: ui.colDefault, colAsk: ui.colAsk, colMode: ui.colMode, advance: ui.advance, nowOpen: ui.nowOpen, nowW: ui.nowW, nowWeak: ui.nowWeak })); }
export function setGroupBy(v) { ui.groupBy = groupOrDefault(v); lput('board.groupBy', ui.groupBy); }
export function toggleNow() { ui.nowOpen = !ui.nowOpen; persist(); }
export function setColAsk(v) { ui.colAsk = !!v; persist(); }
export function setAdvance(v) { ui.advance = !!v; persist(); }
// The width every column starts from: the saved default, else the board CSS value (--board-column-width, 320 px).
export const colDefault = () => (ui.colDefault > 0 ? ui.colDefault : COL_DEFAULT);
// "Use for all columns" from a resize: save it and clear every per-column width, so all columns read the one value.
export function setColumnDefault(n) {
  ui.colDefault = Math.max(COL_MIN, Math.min(COL_MAX, Math.round(n)));
  ui.colW = {};
  document.documentElement.style.setProperty('--board-column-width', ui.colDefault + 'px');
  persist();
}
if (ui.colDefault > 0) document.documentElement.style.setProperty('--board-column-width', ui.colDefault + 'px');
export function saveChatTo(id) { ui.chatTo = id; lput('board.chat.to', id); }
setInterval(() => { ui.now = Date.now(); }, 15000); // ages and waiting timers tick every 15 s
document.addEventListener('visibilitychange', () => { if (!document.hidden) ui.now = Date.now(); }); // a backgrounded tab's timers are throttled: catch up when it returns

const board = computed(() => server.value.board);
// The board's columns: the server's stages when it sends them, else the hand list (COLS). Ordered by sort, Done closed by default.
export const stages = computed(() => stageCols(server.value.stages));
// What the board draws: no Done column. Finished work is archived, and search finds it (a done card stays in the data, just not on the board).
export const boardStages = computed(() => stages.value.filter(s => s.kind !== 'done'));
export const live = computed(() => server.value.live);
export const streamById = computed(() => Object.fromEntries(board.value.streams.map(s => [s.id, s])));
export const cardById = computed(() => Object.fromEntries(board.value.cards.map(c => [c.id, c])));
// Archived cards are hidden from every column, count and filter; they only show in the Archived view.
// Umbrella cards (one card for a whole effort) are hidden from the board too: the Efforts tab lists them.
// An older round folded into its effort's card (collapsedInto) is in none of them either: the head shows its questions and answers on its History.
export const activeCards = computed(() => board.value.cards.filter(c => !c.archived && !c.umbrella && !c.collapsedInto));
// The lanes draw tasks, one card each. An effort is not a card on the board: it is a chip on its tasks, and the Efforts tab rolls it up.
export const effortCards = computed(() => server.value.effortCards || []);
export const workerStatus = computed(() => server.value.workerStatus || {}); // { card id: { agents, lastEvent } } for the worker rows in the drawer (lib/workerstatus.js)
export const effortCardById = computed(() => Object.fromEntries(effortCards.value.map(e => [e.id, e])));
export const laneCards = activeCards;
// The lane card that stands for what the panel shows: the open card itself. Null when nothing on the board stands for it (an effort opened from the Efforts tab, a done card).
// Highlight, scroll-into-view and focus return all use this id.
export const atId = computed(() => {
  const id = ui.sel; if (!id) return null;
  return laneCards.value.some(c => c.id === id) ? id : null;
});
// The Now panel's rows, and the one queue number the Now tab badge, the header count and
// "N more need you" + 1 all read.
export const nowItems = computed(() => server.value.items || []);
export const nowQueue = computed(() => nowRows({
  queue: server.value.queue || [], items: nowItems.value, cardById: cardById.value, efforts: server.value.efforts || [],
}));
export const nowQueueCount = computed(() => queueCount(nowQueue.value));
// A paused card is drawn in its own group, closed by default; it is not a stage (Settings never lists it) and it is
// already out of every column total and the waiting count, because its col is not one of the stages.
export const PAUSED_COL = { id: 'paused', title: 'Paused', kind: 'paused', color: 'var(--dt-color-surface-bold)', closedByDefault: true };
// A held card (set aside until a time) sits in On hold right after Paused, closed by default, with the same exclusions.
export const HOLD_COL = { id: 'hold', title: 'On hold', kind: 'hold', color: 'var(--dt-color-surface-bold)', closedByDefault: true };
export const holdCount = computed(() => laneCards.value.filter(c => c.col === 'hold').length);
export const pausedCount = computed(() => laneCards.value.filter(c => c.col === 'paused').length);

// ---------- live data ----------
export const agentOf = c => (c.terminal && live.value.agents ? live.value.agents[c.terminal] : null);
export const jiraOf = c => { const j = c.ref && live.value.jira ? live.value.jira[c.ref] : null; return j && !j.missing ? j : null; };
export function prsOf(c) {
  return (c.prs || []).map(p => {
    const l = p.repo ? (live.value.prs || {})[p.repo + '#' + p.n] : null;
    return { n: p.n, repo: p.repo, state: l ? l.state : p.state, url: l ? l.url : (p.repo ? `https://github.com/${p.repo}/pull/${p.n}` : null), checks: l ? l.checks : null, unresolvedThreads: l && l.unresolvedThreads != null ? l.unresolvedThreads : null, stale: !!(l && l.stale) };
  });
}
export function ageMs(c) {
  let t = c.updatedAt ? Date.parse(c.updatedAt) : NaN;
  if (isNaN(t) && c.age) { const m = /^(\d+)(m|h|d)$/.exec(c.age); if (m) t = Date.now() - m[1] * ({ m: 6e4, h: 36e5, d: 864e5 }[m[2]]); }
  const ag = agentOf(c); if (ag && ag.since && Date.parse(ag.since) > (t || 0)) t = Date.parse(ag.since);
  return t;
}
export function rel(ms) { const s = Math.max(0, (ui.now - ms) / 1000); return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; }

// ---------- inbox: what was sent (answers, comments, chat), kept by the server and shown back ----------
export function inboxAll(kind) {
  const seen = {}, out = [];
  (live.value.inbox || []).forEach(r => {
    if (r.kind !== kind) return;
    seen[r.clientId] = 1;
    out.push({ clientId: r.clientId, kind: r.kind, cardId: r.cardId, option: r.option, answers: r.answers, text: r.text, to: r.to, files: r.files || [], at: r.at, deliveredTo: r.delivery && r.delivery.label, status: r.delivery && ['failed', 'held', 'sent'].includes(r.delivery.status) ? r.delivery.status : 'sending', error: r.delivery && r.delivery.error });
  });
  ui.pending.forEach(p => { if (p.kind === kind && !seen[p.clientId]) out.push(p); });
  return out.sort((a, b) => (String(a.at) < String(b.at) ? -1 : 1));
}
// One conversation: the card's comments (chief replies, hand-written notes) and what you sent, in time order.
// Hand-written comments whose time is free text ("Today 16:50") cannot be ordered: they stay first, as written.
export function thread(id) {
  const legacy = [], timed = [];
  const own = cardById.value[id] || (String(id).startsWith('effort:') ? effortCardById.value[String(id).slice(7)] : null) || {}; // an effort drawer's thread rides on its effort card
  (own.comments || []).forEach(m => {
    const t = Date.parse(m.at), item = { who: m.who, at: isNaN(t) ? m.at : stamp(m.at), text: m.text, files: [], status: 'seed', reply: m.who !== 'You' };
    if (isNaN(t)) legacy.push(item); else { item.t = t; timed.push(item); }
  });
  inboxAll('comment').filter(r => r.cardId === id).forEach(r => { const t = Date.parse(r.at); timed.push({ t: isNaN(t) ? Date.now() : t, who: 'You', at: stamp(r.at), text: r.text, files: r.files, deliveredTo: r.deliveredTo, status: r.status, error: r.error, clientId: r.clientId, kind: 'comment' }); });
  timed.sort((a, b) => a.t - b.t);
  let lastYou = null; // a reply says how long it took after the comment it answers
  timed.forEach(m => { if (m.kind === 'comment' && m.status === 'sent') lastYou = m.t; else if (m.reply && lastYou !== null) { m.after = span(m.t - lastYou); lastYou = null; } });
  return legacy.concat(timed);
}
// Sends that cover the card as it is now: sent for this version of the page and not refused by the terminal (the server sets `counts`).
export const countedSends = c => ((c.decision && c.decision.answered && c.decision.answered.sends) || []).filter(s => s.counts !== false);
function lastAnswer(id) { const a = inboxAll('answer').filter(r => r.cardId === id && r.status !== 'failed'); return a.length ? a[a.length - 1] : null; }
// The Answered mark: every open question has an answer (decision cards), or an answer went out (other cards).
export const isAnswered = c => !!(c && (c.decision ? countedSends(c).length && !(c.decision.open || []).length : lastAnswer(c.id)));
// Same count the page header shows: decisions already decided, plus the open ones answered from the board.
export function decProgress(c) {
  const dec = c.decision, ids = {};
  let total = dec.total || dec.items.length;
  countedSends(c).forEach(s => { (s.answers || []).forEach(a => { if (!isNoteOnly(a)) ids[a.id] = 1; }); }); // a note on an open question is no answer
  total -= (dec.optionalIds || []).filter(id => !ids[id]).length; // the optional free-text "notes" question does not hold the count back
  return { n: Math.min(total, (dec.decided || 0) + dec.items.filter(it => ids[it.id]).length), total };
}
export const hasNewReply = c => !!(c && c.lastReplyAt && (ui.seen[c.id] || '') < c.lastReplyAt);
export function markSeen(c) {
  if (!c || !c.lastReplyAt || !hasNewReply(c)) return;
  ui.seen[c.id] = c.lastReplyAt;
  try { window.localStorage.setItem('board.seen', JSON.stringify(ui.seen)); } catch { /* storage unavailable: the dot just comes back after a reload */ }
}

// ---------- search ----------
const blockText = b => [b.title, b.label, b.path, b.text].concat(b.items || []).filter(Boolean).join(' ');
function cardText(c) {
  const s = streamById.value[c.stream] || {};
  // The id and every way a PR is written (#1856, pr1856, pr-1856, PR 1856) so a pasted id or "pr1856" finds the card, inside an effort or not.
  return [c.title, s.name, c.ref, c.branch, c.status, c.need, c.code, c.id].concat((c.prs || []).map(p => `#${p.n} pr${p.n} pr-${p.n} pr ${p.n} ${p.repo || ''}#${p.n} ${p.state}`)).join(' \n ');
}
function drawerText(c) {
  const d = c.drawer || {};
  const dec = c.decision ? [c.decision.summary].concat(c.decision.blocks.map(blockText), c.decision.items.reduce((acc, it) => acc.concat([it.title, it.question], (it.options || []).map(o => o.label + ' ' + o.detail), it.blocks.map(blockText)), [])) : [];
  const parts = dec.concat([d.summary, d.changed, d.waitingOn, d.next, d.link && d.link.label], d.steps || [], (d.options || []).map(o => o.label + ' ' + o.detail));
  return parts.concat(thread(c.id).map(m => m.who + ' ' + m.text + ' ' + (m.files || []).map(f => f.name).join(' '))).join(' \n ');
}
export const terms = computed(() => (ui.q ? ui.q.split(/\s+/).filter(Boolean) : []));
const hasAll = (text, ts) => { const t = text.toLowerCase(); return ts.every(x => t.indexOf(x) !== -1); };
export function matchKind(c) { // 'card', 'detail' or ''
  const ts = terms.value; if (!ts.length) return 'card';
  const ct = cardText(c);
  if (hasAll(ct, ts)) return 'card';
  return hasAll(ct + ' \n ' + drawerText(c), ts) ? 'detail' : '';
}
// A stream id the board has since folded into another (an effort alias) still matches: both sides go through the alias map the server sends.
export const sameStream = (a, b) => sameEffort(server.value.effortAliases, a, b);
const streamOk = c => { const keys = Object.keys(ui.streams); return !keys.length || keys.some(k => sameStream(k, c.stream)); };
const tagOk = c => { const keys = Object.keys(ui.tags); return !keys.length || keys.some(k => (c.effortTags || []).includes(k)); };
// ---------- chips: effort and area ----------
// Each task shows the effort it belongs to and that effort's area. The area is the effort's (GET /api/organize: the one you saved on the Organize page, else the draft file's
// suggestion); the state payload does not carry it yet, so the page reads it from there and refreshes it now and then. A task whose own `area` the server sends wins.
export const areaByEffort = shallowRef({});
export function loadAreas() {
  return fetch('/api/organize').then(r => r.json()).then(j => { if (j && j.ok !== false) areaByEffort.value = areaMapFromOrganize(j); }).catch(() => { /* keep the last map: chips just show less */ });
}
watch(() => ui.opsRev, () => loadAreas()); // a change made from a menu (a merge, a move) can change an effort's area
const effortIds = computed(() => new Set([...(server.value.model.efforts || []).map(e => e.id), ...effortCards.value.map(e => e.id), ...(server.value.efforts || []).map(e => e.id)]));
const effortTitles = computed(() => {
  const m = {};
  (server.value.efforts || []).forEach(e => { m[e.id] = e.name || e.title || e.id; });
  (server.value.model.efforts || []).forEach(e => { m[e.id] = e.title || m[e.id] || e.id; });
  effortCards.value.forEach(e => { m[e.id] = e.title || m[e.id] || e.id; });
  return m;
});
export const effortTitle = id => (id && (effortTitles.value[id] || effortTitles.value[canonicalId(server.value.effortAliases, id)])) || '';
const chipCtx = computed(() => ({ effortIds: effortIds.value, aliases: server.value.effortAliases, areaByEffort: areaByEffort.value }));
// { effort: { id, title } | null, area: { id, name } | null } for one card face.
export function chipsOf(c) {
  const ctx = chipCtx.value, eid = cardEffortId(c, ctx.effortIds, ctx.aliases), aid = cardAreaId(c, eid, ctx.areaByEffort);
  return { effort: eid && effortTitle(eid) ? { id: eid, title: effortTitle(eid) } : null, area: aid ? { id: aid, name: areaName(aid) } : null };
}
export const areaOptions = computed(() => [...AREAS.map(a => ({ id: a.id, name: a.name })), { id: UNPLACED, name: areaName(UNPLACED) }]);
// The chips filter the board in place: no page change. Clicking the same value again leaves it on. The header lists the active ones, each removable.
export function setChipFilter(kind, id) { if (kind === 'effort') ui.fEffort = id || null; else if (kind === 'area') ui.fArea = id || null; }
export function clearChipFilter(kind) { setChipFilter(kind, null); }
export function clearChipFilters() { ui.fEffort = null; ui.fArea = null; }
export const chipFilters = computed(() => [
  ...(ui.fEffort ? [{ kind: 'effort', id: ui.fEffort, label: effortTitle(ui.fEffort) || ui.fEffort, title: 'Effort' }] : []),
  ...(ui.fArea ? [{ kind: 'area', id: ui.fArea, label: areaName(ui.fArea) || ui.fArea, title: 'Area' }] : []),
]);
const chipOk = c => passesChipFilters(c, { effort: ui.fEffort, area: ui.fArea }, chipCtx.value);

export const visible = c => streamOk(c) && tagOk(c) && chipOk(c) && matchKind(c) !== '';
export const filtering = computed(() => !!ui.q || Object.keys(ui.streams).length > 0 || Object.keys(ui.tags).length > 0 || !!ui.fEffort || !!ui.fArea);

// text split into plain and matched parts, for the highlight
export function highlightParts(text) {
  const ts = terms.value, s = String(text == null ? '' : text);
  if (!ts.length || !s) return [{ text: s, hit: false }];
  const re = new RegExp('(' + ts.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  return s.split(re).map((part, i) => ({ text: part, hit: i % 2 === 1 })).filter(p => p.text);
}

// ---------- columns ----------
// A card's column key in each mode: its stage id, or its area's column (Unplaced when its effort has none).
const areaColOf = c => areaColId((chipsOf(c).area || {}).id);
export const columnOf = c => (ui.groupBy === 'area' ? areaColOf(c) : c.col);
// Counts for both modes at once (the keys never collide), so switching mode never needs a recount.
const totals = computed(() => {
  const n = {};
  stages.value.forEach(c => { n[c.id] = 0; }); AREA_COLS.forEach(c => { n[c.id] = 0; });
  laneCards.value.forEach(c => { if (c.col in n) n[c.col] += 1; n[areaColOf(c)] += 1; });
  return n;
});
export const colTotal = id => totals.value[id];
export const colMode = id => ui.colMode[id] || 'show';
// Open or a narrow strip. Your click on a header wins for this page. Paused and On hold (closedByDefault) stay strips until you open them. Otherwise 'show' is open and
// 'auto' is open only if the column had cards when it was first seen: nothing here reads the live count, so a card arriving never changes the layout.
export const colOpen = col => columnOpen({ touched: ui.colTouch[col.id], mode: colMode(col.id), closedByDefault: col.closedByDefault, autoOpen: ui.autoOpen[col.id] });
export function toggleCol(col) { ui.colTouch[col.id] = !colOpen(col); }
// Your pick in the Columns menu. It is your move, so the layout may change now: the column goes back to following its mode (auto looks at its count at this moment).
export function setColMode(id, mode) {
  if (!COL_MODES.includes(mode)) return;
  if (mode === 'show') delete ui.colMode[id]; else ui.colMode[id] = mode;
  delete ui.colTouch[id];
  ui.autoOpen[id] = (colTotal(id) || 0) > 0;
  persist();
}
export const colHidden = id => colMode(id) === 'hide';
// The columns of the current mode: the stages without Done, or the areas. The Columns menu lists these, and Show, Auto and Hide apply to them.
export const boardCols = computed(() => (ui.groupBy === 'area' ? AREA_COLS : boardStages.value));
// The columns the board draws: every column of the mode except the ones you hid.
export const shownCols = computed(() => boardCols.value.filter(c => !colHidden(c.id)));
export const hiddenCols = computed(() => boardCols.value.filter(c => colHidden(c.id)));
export const colWidth = id => Math.max(COL_MIN, Math.min(COL_MAX, ui.colW[id] || colDefault()));
// An 'auto' column looks only at the cards it had the first time the board saw it (the first load, or a stage added later).
function seedAutoOpen() {
  if (!ui.loaded) return;
  [...stages.value, ...AREA_COLS].forEach(col => { if (!(col.id in ui.autoOpen)) ui.autoOpen[col.id] = (totals.value[col.id] || 0) > 0; });
}
// The stage a card is in, for its chip in the Area view: the stage's name and color. A card out of its stage (paused, on hold) says so.
export function stageChipOf(c) {
  const st = stages.value.find(s => s.id === c.col);
  if (st) return { id: st.id, kind: st.kind, title: st.title, color: st.color };
  if (c.col === PAUSED_COL.id) return { id: c.col, kind: 'paused', title: PAUSED_COL.title, color: PAUSED_COL.color };
  if (c.col === HOLD_COL.id) return { id: c.col, kind: 'hold', title: HOLD_COL.title, color: HOLD_COL.color };
  return { id: c.col, kind: c.col, title: String(c.col || ''), color: PAUSED_COL.color };
}
// cards that match the search and the stream filter, whether or not their column is open
// The cards the board draws. Stage view: the stages without Done and without the columns you hid, plus Paused and On hold. Area view: every card (Done last in its column) in a column you did not hide.
// The header counts these.
const drawnIds = computed(() => new Set([...shownCols.value.map(c => c.id), PAUSED_COL.id, HOLD_COL.id]));
const drawn = c => (ui.groupBy === 'area' ? !colHidden(areaColOf(c)) : drawnIds.value.has(c.col));
export const drawnCount = computed(() => laneCards.value.filter(drawn).length);
export const shownCount = computed(() => laneCards.value.filter(c => drawn(c) && visible(c)).length);
// There is no second "needs you" count: the header and the Now tab both read nowQueueCount.

// ---------- applying the server's state ----------
// A push can legitimately move a card or row (another column, a new position). Vue moves the DOM node, and the browser drops focus
// from a moved node to BODY. Remember which control had focus and put it back on the same control, only when focus fell to BODY.
const FOCUS_KEYS = ['data-open', 'data-archive', 'data-restore', 'data-sshow', 'data-smore', 'data-schat'];
function focusedControl() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const attr = FOCUS_KEYS.find(k => el.hasAttribute(k));
  return attr ? { attr, value: el.getAttribute(attr) } : null;
}
function restoreFocus(ctl) {
  if (!ctl || (document.activeElement && document.activeElement !== document.body)) return;
  const el = document.querySelector(`[${ctl.attr}="${CSS.escape(ctl.value)}"]`);
  if (el) el.focus({ preventScroll: true });
}
export function applyState(p) {
  const cur = server.value;
  const focused = focusedControl();
  if (p.serverTime) ui.skew = Date.parse(p.serverTime) - Date.now() || 0;
  const next = {
    scribe: p.scribe || null, chatReplies: p.chatReplies || {}, live: p.live || cur.live, error: p.error || null, warnings: p.warnings || [], boardAt: p.boardAt || cur.boardAt,
    stages: p.stages === undefined ? cur.stages : p.stages,
    items: p.items === undefined ? cur.items : p.items,
    efforts: p.efforts === undefined ? cur.efforts : p.efforts,
    effortCards: p.effortCards === undefined ? cur.effortCards : (p.effortCards || []).map(normalizeCard),
    workerStatus: p.workerStatus === undefined ? cur.workerStatus : p.workerStatus,
    cardQueue: p.cardQueue === undefined ? cur.cardQueue : p.cardQueue,
    reviewSession: p.reviewSession === undefined ? cur.reviewSession : p.reviewSession,
    queue: p.queue === undefined ? cur.queue : p.queue,
    otherSuggestions: p.otherSuggestions === undefined ? cur.otherSuggestions : p.otherSuggestions,
    unassigned: p.unassigned === undefined ? cur.unassigned : p.unassigned,
    effortOptions: p.effortOptions === undefined ? cur.effortOptions : p.effortOptions,
    model: p.model === undefined ? cur.model : p.model,
    look: p.look === undefined ? cur.look : p.look,
    seenAt: p.seenAt === undefined ? cur.seenAt : p.seenAt,
    board: cur.board,
  };
  if (p.board) {
    // A payload from before the five stages still names old columns and labels: read them as the five (lib/stages.js). A current payload comes back untouched.
    next.board = { ...p.board, cards: p.board.cards.map(normalizeCard) };
    ui.loaded = true;
    // drafts follow the card as it is now; a card that is gone takes its drafts with it, but only after a clean read
    const byId = Object.fromEntries(next.board.cards.map(c => [c.id, c]));
    fitDrafts(id => byId[id]);
    if (!next.error) pruneDrafts(draftIsLive(next.board.cards, next.effortCards));
  }
  server.value = next;
  if (focused) nextTick(() => restoreFocus(focused));
  // sends the server now lists are no longer pending
  const gone = ui.pending.filter(e => (next.live.inbox || []).some(r => r.clientId === e.clientId));
  gone.forEach(e => { confirmSend(e.clientId); (e.files || []).forEach(f => { if (f.url && /^blob:/.test(f.url)) URL.revokeObjectURL(f.url); }); });
  ui.pending = ui.pending.filter(e => !gone.includes(e));
  seedAutoOpen();
}
export const reloadState = () => fetch('/api/state').then(r => r.json()).then(applyState);
export function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...HDR }, body: JSON.stringify(body) })
    .then(r => r.json().catch(() => ({})).then(j => ({ ...j, ok: r.ok && j.ok !== false })));
}
// The live stream. reconnectNow (the notices' "Retry now") reads the state once and opens a fresh stream, like the first connect.
let es = null;
function open() {
  if (es) es.close();
  es = new EventSource('/api/events');
  es.addEventListener('state', e => { ui.online = true; applyState(JSON.parse(e.data)); });
  es.onerror = () => { ui.online = false; ui.everFailed = true; };
}
export function connect() {
  fetch('/api/state').then(r => r.json()).then(p => { ui.online = true; applyState(p); }).catch(() => { ui.online = false; ui.everFailed = true; }).then(open);
  loadAreas();
  setInterval(loadAreas, 60000); // an area you save on the Organize page reaches the chips within a minute
}
export function reconnectNow() {
  return fetch('/api/state').then(r => r.json()).then(p => { ui.online = true; applyState(p); open(); }).catch(() => { ui.online = false; ui.everFailed = true; open(); });
}
