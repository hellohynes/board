// Per-lane view state that lives in this browser: the chosen sort for each lane, and which cards were opened (for the New marker).
// Same storage habit as the rest of the board: localStorage, and the page still works when it is blocked.
import { reactive } from 'vue';
import { DEFAULT_SORT, sortOrDefault } from './lanesort.js';

const SORT_KEY = 'board.lanes.sort', SEEN_KEY = 'board.lanes.seen', SINCE_KEY = 'board.lanes.since';
const read = (k, fallback) => { try { return JSON.parse(window.localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const write = (k, v) => { try { window.localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable: the choice lasts until reload */ } };

// Cards already there when the board was first opened are not "new": the baseline is that first moment.
const baseline = (() => { const t = read(SINCE_KEY, null); if (Number.isFinite(t)) return t; const now = Date.now(); write(SINCE_KEY, now); return now; })();

export const laneSort = reactive(Object.fromEntries(Object.entries(read(SORT_KEY, {})).map(([k, v]) => [k, sortOrDefault(v)])));
export const laneSeen = reactive(read(SEEN_KEY, {}));
export const sortOf = id => laneSort[id] || DEFAULT_SORT;
export function setSort(id, mode) {
  const m = sortOrDefault(mode);
  if (m === DEFAULT_SORT) delete laneSort[id]; else laneSort[id] = m;
  write(SORT_KEY, { ...laneSort });
}
export function resetSorts() { Object.keys(laneSort).forEach(k => delete laneSort[k]); write(SORT_KEY, {}); }
export const hasCustomSort = () => Object.keys(laneSort).length > 0;
export const newBaseline = () => baseline;
// Opening a card marks it seen as of the time it entered its lane.
export function markLaneSeen(id, entered) {
  if (entered == null || laneSeen[id] === entered) return;
  laneSeen[id] = entered; write(SEEN_KEY, { ...laneSeen });
}
