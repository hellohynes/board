// Delete or Backspace archives the card you are looking at. Pure: no store or Vue import, so a test can drive it with plain objects.
// Which card: the board card with keyboard focus, else the open drawer's card or effort. The page has no hover selection, so none is invented.
// The action is the page's own (setArchived for an item, the Archive button's archive_effort for an effort), so the toast and its Undo are the same.
import { effortIdOf, isEffortId } from './effortcard.js';

export const ARCHIVE_KEYS = ['Delete', 'Backspace'];

// Typing in a field, or a menu, dialog or popover that has its own keys, must never archive a card.
const SKIP_IN = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], .d-modal, .d-popover__dialog';
export function inTextOrMenu(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  return typeof el.closest === 'function' && !!el.closest(SKIP_IN);
}

// The id on the board card that holds `el`, or '' (the card's data-id is its drawer id: an item id, or "effort:<id>").
export const focusedCardId = el => {
  const card = el && typeof el.closest === 'function' ? el.closest('#board .card[data-id]') : null;
  return card ? card.getAttribute('data-id') : '';
};

// What the key would archive, or null. `ctx`: { view, cardById, effortCardById, focusedId }.
export function archiveTarget(ctx) {
  const id = ctx.focusedId || (ctx.view && (ctx.view.type === 'card' || ctx.view.type === 'effortcard') ? ctx.view.id : '');
  if (!id) return null;
  if (isEffortId(id)) {
    const ec = ctx.effortCardById[effortIdOf(id)];
    return ec && ['open', 'parked'].includes(ec.state) ? { kind: 'effort', effort: ec } : null; // the button shows only for these states
  }
  const card = ctx.cardById[id];
  return card && !card.archived ? { kind: 'card', id } : null;
}

// The keydown handler. `deps`: { view, cardById, effortCardById, archiveCard(id), archiveEffort(effort) }. Returns true when it archived (or started to).
// A held key repeats, and after one archive focus moves to the next card, so a repeat would clear the lane: it is ignored, and so is a second press while one runs.
let running = false;
export async function onArchiveKey(e, deps) {
  if (!ARCHIVE_KEYS.includes(e.key) || e.repeat || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || running) return false;
  if (inTextOrMenu(e.target)) return false;
  const t = archiveTarget({ ...deps, focusedId: focusedCardId(e.target) });
  if (!t) return false;
  e.preventDefault(); // Backspace would otherwise go back a page in some browsers
  running = true;
  try { await (t.kind === 'effort' ? deps.archiveEffort(t.effort) : deps.archiveCard(t.id)); } finally { running = false; }
  return true;
}
