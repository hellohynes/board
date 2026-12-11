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
