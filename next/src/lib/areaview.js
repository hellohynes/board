// "Columns: Area": one column per area, with every task in it carrying its stage as a chip. Pure: no store or Vue import.
import { AREAS, UNPLACED, UNPLACED_NAME } from './areas.js';

export const GROUP_STAGE = 'stage', GROUP_AREA = 'area';
export const groupOrDefault = v => (v === GROUP_AREA ? GROUP_AREA : GROUP_STAGE);

// An area column's id. It never equals a stage id, so each mode keeps its own widths and Show, Auto or Hide choices.
export const AREA_COL_PREFIX = 'area-';
export const areaColId = areaId => AREA_COL_PREFIX + (areaId || UNPLACED);

// The eight areas in their order, then Unplaced: the tasks whose effort has no area.
export const AREA_COLS = Object.freeze([...AREAS.map(a => ({ id: areaColId(a.id), areaId: a.id, title: a.name, name: a.name, kind: 'area', color: 'var(--dt-color-surface-bold)' })),
  { id: areaColId(UNPLACED), areaId: UNPLACED, title: UNPLACED_NAME, name: UNPLACED_NAME, kind: 'area', color: 'var(--dt-color-surface-bold)' }]);

// Inside an area column the cards run by stage, then newest first: Blocked, In Progress, Review, To Do, then paused or held, Done last.
const RANK = { blocked: 0, progress: 1, review: 2, todo: 3, done: 5 };
export const stageRank = kind => (kind in RANK ? RANK[kind] : 4);
// `kindOf(card)` is the card's stage kind; `at(card)` is the time its age shows. Ties break by id so a push that changes nothing moves nothing.
export function orderByStage(cards, kindOf, at) {
  const t = c => { const x = at(c); return Number.isFinite(x) ? x : -Infinity; };
  return cards.slice().sort((a, b) => stageRank(kindOf(a)) - stageRank(kindOf(b)) || t(b) - t(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
