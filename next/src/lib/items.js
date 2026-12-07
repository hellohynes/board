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

// The queue: new items that are neither parked nor resolved. Released (seen) items stay in their section.
export const queuedItems = items => (items || []).filter(it => it && it.state === 'new' && !isResolved(it) && !isParked(it));
export const queuedCount = items => queuedItems(items).length;
export const parkedCount = items => (items || []).filter(it => isParked(it) && !isResolved(it)).length;

// The header count: the items that need you and are not resolved or parked.
export function nowCount(items) {
  return (items || []).filter(it => it && it.needsYou && !isResolved(it) && !isParked(it)).length;
}
