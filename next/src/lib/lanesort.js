// How a lane orders its cards. Pure: no store, no clock, so the rules are testable with real card objects.
// Default is newest first by the time the card got into this lane; the other modes are the user's per-lane choice.
export const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'stream', label: 'By stream' },
  { value: 'mine', label: 'Needs me first' },
];
export const DEFAULT_SORT = 'newest';
export const sortOrDefault = v => (SORTS.some(s => s.value === v) ? v : DEFAULT_SORT);

const ms = v => { const t = Date.parse(v || ''); return Number.isNaN(t) ? null : t; };
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// When the card got into its lane: the server's colSince, else first seen, else last touched, else the caller's fallback (its age).
// null when nothing says.
export function enteredAt(card, fallback) {
  for (const v of [card.colSince, card.createdAt, card.touchedAt]) { const t = ms(v); if (t != null) return t; }
  return Number.isFinite(fallback) ? fallback : null;
}

// Ties break by id so the order is the same on every push when nothing changed (a DOM move would drop keyboard focus).
// A card with no time goes last in both directions: an unknown wait is not the longest wait.
const byTime = (dir, at) => (a, b) => {
  const x = at(a), y = at(b);
  if (x === y) return cmp(a.id, b.id);
  if (x == null) return 1;
  if (y == null) return -1;
  return dir * (x - y);
};

// -> [{ key, title, cards }]. title is null for a flat list; by stream, each group is headed by its stream name, groups A to Z, cards without a stream last.
export function sortLane(cards, mode, { at, needsMe = () => false, streamName = id => id } = {}) {
  const newest = byTime(-1, at);
  if (mode === 'oldest') return [{ key: '', title: null, cards: cards.slice().sort(byTime(1, at)) }];
  if (mode === 'mine') return [{ key: '', title: null, cards: cards.slice().sort((a, b) => (needsMe(b) ? 1 : 0) - (needsMe(a) ? 1 : 0) || newest(a, b)) }];
  if (mode === 'stream') {
    const groups = new Map();
    for (const c of cards) { const k = c.stream || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
    const title = k => (k ? streamName(k) || k : 'No stream');
    return [...groups.entries()]
      .map(([key, list]) => ({ key, title: title(key), cards: list.sort(newest) }))
      .sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : a.title.localeCompare(b.title) || cmp(a.key, b.key)));
  }
  return [{ key: '', title: null, cards: cards.slice().sort(newest) }];
}

// "waiting 3d", "waiting 5h", "waiting under 1h". Empty when the time is unknown.
export function waitingText(since, now) {
  if (since == null || !Number.isFinite(now)) return '';
  const h = Math.max(0, now - since) / 36e5;
  return 'waiting ' + (h >= 48 ? Math.floor(h / 24) + 'd' : h >= 1 ? Math.floor(h) + 'h' : 'under 1h');
}

// The New marker: the card got into this lane after the last time it was opened here, or after the board was first looked at
// (baseline) when it was never opened. `seen` maps card id to the lane-entry time it was opened at, so a later move shows New again.
export function isNewInLane(card, entered, seen, baseline) {
  if (entered == null) return false;
  const s = seen && seen[card.id];
  return entered > (Number.isFinite(s) ? s : baseline);
}
