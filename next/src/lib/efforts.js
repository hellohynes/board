// Pure rules for the Efforts view: the detail ids, the expansion state and the plain count marks.
// Kept out of the component so a test can import them without the page.

export const effortDetailId = id => `edet-${id}`;

export const isExpanded = (expanded, id) => !!expanded[id];

// Rows are collapsed by default; this returns the next map, never mutating the one it is given.
export function toggleExpanded(expanded, id) {
  return { ...expanded, [id]: !expanded[id] };
}

const NOUNS = {
  events: ['event', 'events'],
  openTasks: ['task', 'tasks'],
  openPrs: ['PR', 'PRs'],
  waiting: ['waiting', 'waiting'],
};

// The counts as small plain marks (never badges): [{ key, value, text }], zeros included so a
// reader can tell "0 waiting" from a field that is missing.
export function countMarks(counts = {}) {
  return Object.keys(NOUNS).map(key => {
    const value = Number(counts[key]) || 0;
    const [one, many] = NOUNS[key];
    return { key, value, text: `${value} ${value === 1 ? one : many}` };
  });
}

// What "Ask for an update" puts in the composer. It is never sent from here.
export const askUpdateText = name => `Give me an update on ${name}`;

// "3 sub-efforts", or nothing when there are none.
export const subEffortText = n => (n > 0 ? `${n} ${n === 1 ? 'sub-effort' : 'sub-efforts'}` : '');

// The Assign select's options from the server's effort list: a sub-effort reads "Parent: Child", and the list is in name order.
export function assignOptions(options = []) {
  const name = new Map(options.map(o => [o.id, o.name]));
  return options.map(o => ({ value: o.id, label: o.parentId && name.has(o.parentId) ? `${name.get(o.parentId)}: ${o.name}` : o.name }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
}

// ---- Unassigned, in three groups (the server sets each row's `group`: suggested, done or other) ----

export const groupRows = (rows = [], group) => rows.filter(r => r.group === group);

// The rows of a group the person ticked, and whether every one is ticked.
export const tickedRows = (rows, sel) => rows.filter(r => sel[r.cardId]);
export const allTicked = (rows, sel) => rows.length > 0 && rows.every(r => sel[r.cardId]);

// Tick or untick a whole group (select all); returns the map it was given.
export function tickAll(sel, rows, on) {
  for (const r of rows) { if (on) sel[r.cardId] = true; else delete sel[r.cardId]; }
  return sel;
}

// What Accept selected sends: each ticked card with the effort the board suggested for it.
export const acceptItems = rows => rows.filter(r => r.suggestion).map(r => ({ cardId: r.cardId, effortId: r.suggestion.effortId }));

// What Archive selected sends: one request per reason, so each archive record says why that card was finished.
export function archiveBatches(rows) {
  const by = new Map();
  for (const r of rows) { const reason = r.finished || 'finished'; if (!by.has(reason)) by.set(reason, []); by.get(reason).push(r.cardId); }
  return [...by].map(([reason, cardIds]) => ({ reason, cardIds }));
}

// Which path made the card: the store's source value and who opened it ("source scribe, opened by chief").
export const pathText = r => [r.source ? `source ${r.source}` : '', r.openedBy ? `opened by ${r.openedBy}` : ''].filter(Boolean).join(', ');

// An old or duplicate effort id resolves to its canonical id (the server sends the map), so a saved stream filter or a card that still names the
// old id keeps matching.
export const canonicalId = (aliases, id) => (aliases && aliases[id]) || id;
export const sameEffort = (aliases, a, b) => !!a && !!b && canonicalId(aliases, a) === canonicalId(aliases, b);
