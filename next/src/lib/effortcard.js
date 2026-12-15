// Effort cards on the page. The server rolls each effort up from its items (lib/rollup.mjs) and sends `effortCards`; these helpers make one look like a lane card
// and sort an effort's items into the groups its drawer shows. Pure: no store import.

// The id a lane, a drawer and the address bar use for an effort card: the same string the card's short code was made from.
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
  { key: 'you', title: 'Waiting on you', cols: ['waiting'] },
  { key: 'agents', title: 'With the chief and agents', cols: ['local-review', 'blocked', 'needs', 'responding', 'chief', 'building'] },
  { key: 'review', title: 'Ready and in review', cols: ['ready', 'review'] },
  { key: 'parked', title: 'Parked', cols: ['idle', 'paused', 'hold'] },
  { key: 'done', title: 'Done', cols: ['done'] },
];
export const groupOf = card => {
  const col = card.ownCol || card.col;
  return (GROUPS.find(g => g.cols.includes(col)) || GROUPS[1]).key;
};

// The items of one effort card (or one of its sections) as drawer groups: [{ key, title, cards }], empty groups left out. `cards` are the page's item cards.
export function groupItems(itemIds, cardById) {
  const cards = itemIds.map(id => cardById[id]).filter(Boolean);
  return GROUPS.map(g => ({ ...g, cards: cards.filter(c => groupOf(c) === g.key) })).filter(g => g.cards.length);
}
