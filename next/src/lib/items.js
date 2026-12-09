// The Now panel's grouping rules, kept pure so the page and the tests share them.
// The priority the server filed an item under is the section it shows in: Do now, Keep an eye on, Briefing.
// Parked items are hidden from those sections until unparked; Done, dismissed and promoted leave the panel.
export const RESOLVED = new Set(['done', 'dismissed', 'promoted']);
export const SECTIONS = [['now', 'Do now'], ['watch', 'Keep an eye on'], ['brief', 'Briefing']];
export const SOURCE_LABEL = { decision: 'Decision', inbox: 'Inbox', event: 'Event' };

export const isParked = it => !!it && (it.state === 'parked' || it.state === 'paused');
export const isResolved = it => !!it && RESOLVED.has(it.state);
export const priorityOf = it => (it && it.priority) || (it && it.needsYou ? 'now' : 'brief');

export function itemGroup(it) {
  if (!it || isResolved(it)) return 'resolved';
  if (isParked(it)) return 'parked';
  return priorityOf(it);
}

export function groupItems(items) {
  const out = { now: [], watch: [], brief: [], parked: [] };
  for (const it of items || []) {
    const g = itemGroup(it);
    if (g !== 'resolved') out[g].push(it);
  }
  return out;
}

// ---------- topic groups ----------
// Group by the most specific thing known: the task (a card is one effort) when there is one, else a non-stream
// topic. A stream topic is too broad to group under: one stream covers many unrelated efforts.
// Items in one section that share that key collapse into one group row. A key with a single item stays a plain
// row. The group opens by default when any item in it needs you.
export const groupKey = it => {
  if (!it) return null;
  if (it.taskId) return 'task:' + it.taskId;
  if (it.topicId && it.topic && it.topic.kind !== 'stream') return 'topic:' + it.topicId;
  return null;
};
export const topicKey = it => (it && it.topicId) || null;
const atTime = it => { const t = Date.parse((it && (it.at || it.queuedAt)) || ''); return isNaN(t) ? 0 : t; };

export function sectionRows(items) {
  const byKey = new Map(), out = [];
  for (const it of items || []) {
    const key = groupKey(it);
    if (!key) { out.push({ kind: 'item', item: it }); continue; }
    let g = byKey.get(key);
    if (!g) { g = { kind: 'group', key, taskId: key.startsWith('task:') ? it.taskId : null, topicId: it.topicId || null, topic: (it && it.topic) || { id: key, name: key }, items: [] }; byKey.set(key, g); out.push(g); }
    g.items.push(it);
  }
  return out.map(e => {
    if (e.kind !== 'group') return e;
    if (e.items.length === 1) return { kind: 'item', item: e.items[0] };
    // Newest first for the group's one line; rank breaks a tie so the same store always reads the same.
    const newest = [...e.items].sort((a, b) => (atTime(b) - atTime(a)) || ((a.rank ?? 0) - (b.rank ?? 0)))[0] || e.items[0];
    return { ...e, newest, needsYou: e.items.some(i => i.needsYou), openByDefault: e.items.some(i => i.needsYou) };
  });
}

// ---------- the weak-match cutoff ----------
// WEAK_SCORE is the one cutoff: an item whose best topic score is below it is a weak match. A score is
// shared topic words times the topic's weight, so 1 is a single shared word and 2 is two words (or one at
// weight 2). The cutoff only ever hides watch and brief items: a now item, or a parked one, is never weak.
export const WEAK_SCORE = 2;
export const bestScore = it => Number(it && it.score) || 0;
export function isWeak(it) {
  if (!it || isResolved(it) || isParked(it)) return false;
  if (priorityOf(it) === 'now') return false;
  return bestScore(it) < WEAK_SCORE;
}
// One section split into what shows by default and what waits behind the toggle.
export function splitWeak(items) {
  const shown = [], weak = [];
  for (const it of items || []) (isWeak(it) ? weak : shown).push(it);
  return { shown, weak };
}

// The queue: new items that are neither parked nor resolved. Released (seen) items stay in their section.
export const queuedItems = items => (items || []).filter(it => it && it.state === 'new' && !isResolved(it) && !isParked(it));
export const queuedCount = items => queuedItems(items).length;
export const parkedCount = items => (items || []).filter(it => isParked(it) && !isResolved(it)).length;

// The header count: the items that need you and are not resolved or parked.
export function nowCount(items) {
  return (items || []).filter(it => it && it.needsYou && !isResolved(it) && !isParked(it)).length;
}

// ---------- the pinned top ----------
// The top item is pinned: it keeps its place across pushes and only changes when the user acts on
// it or picks another. New arrivals never reorder what is being read.
export function pinTop(prevId, rows) {
  const list = rows || [];
  if (!list.length) return null;
  if (prevId && list.some(r => r.id === prevId)) return prevId;
  return list[0].id;
}

// Later: a review item goes to the review session, anything else is snoozed until the next session.
export function laterKind(row) {
  return row && row.review ? 'review' : 'snooze';
}

// One queue row per piece of work, with its item, card and effort attached, minus what the user
// already parked or resolved. `queue` is the server's combined rank order.
export function nowRows({ queue = [], items = [], cardById = {}, efforts = [] } = {}) {
  const byItem = new Map((items || []).map(i => [i.id, i]));
  const byEffort = new Map((efforts || []).map(e => [e.id, e]));
  const itemFor = r => (r.kind === 'branch' ? byItem.get(r.itemId) : (items || []).find(i => i.taskId === r.cardId));
  return (queue || []).map(r => {
    const item = itemFor(r) || null;
    if (item && (isParked(item) || isResolved(item))) return null;
    const effort = byEffort.get(r.effortId) || null;
    return {
      ...r, item, card: r.cardId ? cardById[r.cardId] || null : null, effort,
      review: !!r.review, area: (effort && effort.area) || null,
    };
  }).filter(Boolean);
}

// One queue number everywhere: the Now tab badge, the header count and "N more need you" + 1 all read it.
export const queueCount = rows => (rows || []).length;

// The counts under the top item: how many more, split by window, and how many are still new.
export function rowCounts(rows) {
  const rest = (rows || []).slice(1);
  const live = rest.filter(r => r.effectiveWindow === 'live' && !r.carriedOver).length;
  const today = rest.length - live;
  const fresh = (rows || []).filter(r => r.item && r.item.state === 'new').length;
  return { more: rest.length, live, today, fresh };
}
