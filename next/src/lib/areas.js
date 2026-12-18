// Areas and the board's two chip filters (effort, area). Pure: no store or Vue import.
// An area is a filtered view with no state of its own: Dialtone, Ada, Beacon and so on. Each effort belongs to one (the Organize page saves it, a draft file suggests it);
// the server puts the effort's area on each task as `area`, and a task with none is Unplaced.
import { canonicalId } from './efforts.js';

export const AREAS = Object.freeze([
  { id: 'dialtone', name: 'Dialtone' }, { id: 'ada', name: 'Ada' }, { id: 'beacon', name: 'Beacon' }, { id: 'studio', name: 'Studio' },
  { id: 'board', name: 'Board' }, { id: 'dialpad', name: 'Dialpad' }, { id: 'agent-skills', name: 'Agent Skills' }, { id: 'design-tools', name: 'Design Tools' },
]);
export const UNPLACED = 'unplaced';
export const UNPLACED_NAME = 'Unplaced';
export const isAreaId = id => AREAS.some(a => a.id === id);
export const areaName = id => (id === UNPLACED ? UNPLACED_NAME : (AREAS.find(a => a.id === id) || {}).name || '');

// The effort a task sits on: the stored link, else the stream when the stream names an effort (the page treats such a card as linked).
export function cardEffortId(card, effortIds, aliases) {
  if (card.effortId) return canonicalId(aliases, card.effortId);
  const s = card.stream && canonicalId(aliases, card.stream);
  return s && effortIds.has(s) ? s : null;
}
// A task's area: the `area` the server puts on every card (its effort's Organize area). A draft area the board does not list (Meetings, Unsorted) or none leaves it Unplaced.
export const cardAreaId = card => (isAreaId(card.area) ? card.area : null);

// The two chip filters. `f` is { effort, area }, each null when off; area may be UNPLACED. `ctx` is { effortIds, aliases }.
export function passesChipFilters(card, f, ctx) {
  if (!f.effort && !f.area) return true;
  const eff = cardEffortId(card, ctx.effortIds, ctx.aliases);
  if (f.effort && eff !== canonicalId(ctx.aliases, f.effort)) return false;
  if (f.area) {
    const a = cardAreaId(card);
    if (f.area === UNPLACED ? a !== null : a !== f.area) return false;
  }
  return true;
}
