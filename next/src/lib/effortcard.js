// Effort cards on the page. The server rolls each effort up from its items (lib/rollup.mjs) and sends `effortCards`; these helpers make one look like a lane card
// and sort an effort's items into the groups its drawer shows. Pure: no store import.

import { isWaitingOnYou, normalizeCol } from './stages.js';

// The id a drawer and the address bar use for an effort card: the same string the card's short code was made from.
export const EFFORT_PREFIX = 'effort:';
export const isEffortId = id => String(id || '').startsWith(EFFORT_PREFIX);
export const effortIdOf = id => String(id).slice(EFFORT_PREFIX.length);

// A lane card for an effort card: the fields a lane sorts and filters on (col, status, an age from `since`), plus what the face draws.
export function asLaneCard(ec) {
  return {
    ...ec, id: EFFORT_PREFIX + ec.id, effortId: ec.id, isEffort: true, stream: '', updatedAt: ec.since || null,
    effortTags: ec.tags || [], menuCard: { id: EFFORT_PREFIX + ec.id, title: ec.title, effortId: ec.id, code: ec.code },
  };
}

export const effortMatchText = ec => [ec.title, ec.code, ec.area, ec.status, ec.badge, ...(ec.tags || [])].filter(Boolean).join(' \n ');

// The groups an effort's drawer lists its items in, most attention first. `groupOf` says which group an item card belongs to; Done is last and folded.
export const GROUPS = [
  { key: 'you', title: 'Needs decision', cols: [] },
  { key: 'progress', title: 'In Progress', cols: ['progress'] },
  { key: 'blocked', title: 'Blocked', cols: ['blocked'] },
  { key: 'review', title: 'Review', cols: ['review'] },
  { key: 'todo', title: 'To Do', cols: ['todo', 'paused', 'hold'] },
  { key: 'done', title: 'Done', cols: ['done'] },
];
export const groupOf = card => {
  if (isWaitingOnYou({ col: card.ownCol || card.col, status: card.ownStatus || card.status })) return 'you';
  const col = normalizeCol(card.ownCol || card.col);
  return (GROUPS.find(g => g.cols.includes(col)) || GROUPS[1]).key;
};

// The items of one effort card (or one of its sections) as drawer groups: [{ key, title, cards }], empty groups left out. `cards` are the page's item cards.
export function groupItems(itemIds, cardById) {
  const cards = itemIds.map(id => cardById[id]).filter(Boolean);
  return GROUPS.map(g => ({ ...g, cards: cards.filter(c => groupOf(c) === g.key) })).filter(g => g.cards.length);
}

// Ideas the user has taken up (accepted, proceeding, researching) are active work: the drawer lists them as rows in In Progress, with Proceed, Research and
// Archive. The rest wait under Upcoming ideas (dropped ones stay there with their badge); an archived idea is gone from the drawer.
export const ACTIVE_IDEA_STATUSES = ['accepted', 'proceeding', 'researching'];
export const isActiveIdea = i => ACTIVE_IDEA_STATUSES.includes(i.status);
export const upcomingIdeas = ideas => (ideas || []).filter(i => !isActiveIdea(i) && i.status !== 'archived');

// The Upcoming ideas list stays short: an evaluated idea (one that waits on the user's Accept or Drop) comes first, and at most MAX_IDEA_ROWS show until "Show N more".
export const MAX_IDEA_ROWS = 3;
export const needsDecision = i => i.status === 'evaluated';
export const ideaRows = (ideas, all = false) => {
  const sorted = [...ideas].sort((a, b) => Number(needsDecision(b)) - Number(needsDecision(a))); // stable: the rest keep their order
  return all ? sorted : sorted.slice(0, MAX_IDEA_ROWS);
};

// The drawer groups with the active ideas added to In Progress (made if there is no item there). Each group gets `ideas` and `n`, the count its header shows.
export function groupsWithIdeas(groups, ideas) {
  const active = (ideas || []).filter(isActiveIdea);
  const out = groups.map(g => ({ ...g, ideas: g.key === 'progress' ? active : [], n: g.cards.length + (g.key === 'progress' ? active.length : 0) }));
  if (active.length && !out.some(g => g.key === 'progress')) {
    const at = GROUPS.findIndex(g => g.key === 'progress');
    const before = out.filter(g => GROUPS.findIndex(x => x.key === g.key) < at).length;
    out.splice(before, 0, { ...GROUPS[at], cards: [], ideas: active, n: active.length });
  }
  return out;
}
