// The Now panel's grouping rules, kept pure so the page and the tests share them.
// Needs you: an item that asks something of you. Changed: a new item that is only news. Rest: everything you have seen,
// paused or otherwise moved out of the first two. Done, dismissed and promoted items leave the panel.
export const RESOLVED = new Set(['done', 'dismissed', 'promoted']);
export const SECTIONS = [['needs', 'Needs you'], ['changed', 'Changed'], ['rest', 'Rest']];
export const SOURCE_LABEL = { decision: 'Decision', inbox: 'Inbox', event: 'Event' };

export function itemGroup(it) {
  if (!it || RESOLVED.has(it.state)) return 'resolved';
  if (it.needsYou) return 'needs';
  if (it.state === 'new') return 'changed';
  return 'rest';
}

export function groupItems(items) {
  const out = { needs: [], changed: [], rest: [] };
  for (const it of items || []) { const g = itemGroup(it); if (g !== 'resolved') out[g].push(it); }
  return out;
}

export function nowCount(items) {
  return (items || []).filter(it => it && it.needsYou && !RESOLVED.has(it.state)).length;
}
