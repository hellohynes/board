// Drag a card onto another card to merge them. Two items merge (the dragged one into the one it is dropped on, merge_items); two efforts merge the same way (merge_efforts),
// always after a question that names both, because a whole effort moves. An item dropped on an effort moves there (move_item, the same as the card menu's Move to effort) at once,
// with an Undo toast. Anything else (an effort on an item, a drop on empty space) does nothing. Escape cancels the drag (the browser ends it with no drop). The server may ask to confirm (two items on different efforts): that is a small modal naming both cards. An Undo toast follows every merge.
// The keyboard way to merge is the Efforts table (tick rows, Merge into one).
import { reactive } from 'vue';
import { effortById, runOp, runWithUndo, undoOp } from './model.js';
import { canMoveOnto } from './dragmove.js';
import { toast } from './drawer.js';
import { effortIdOf, isEffortId } from './effortcard.js';

export const drag = reactive({ id: null, title: '', effortId: null, over: null, ask: null, busy: false, error: '' });

const kindOf = id => (isEffortId(id) ? 'effort' : 'item');
// An effort card under an item being dragged is a place to move it to; the effort's own card says so with a drop outline while the drag lasts.
export const canMove = id => !!drag.id && kindOf(drag.id) === 'item' && kindOf(id) === 'effort' && canMoveOnto(drag.effortId, effortById.value[effortIdOf(id)]);
// A card can take the dragged one when it is a different card of the same kind (merge), or an effort that can take the dragged item (move).
export const canDrop = id => !!drag.id && drag.id !== id && (kindOf(drag.id) === kindOf(id) || canMove(id));

export function dragStart(card, e) {
  drag.id = card.id; drag.title = card.title; drag.effortId = card.effortId || null; drag.over = null; drag.ask = null; drag.error = '';
  if (e && e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', card.title); }
}
export function dragEnd() { drag.id = null; drag.over = null; }
export function dragOver(card, e) {
  if (!canDrop(card.id)) return;
  e.preventDefault(); // marks this card as a place to drop
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  drag.over = card.id;
}
export function dragLeave(card) { if (drag.over === card.id) drag.over = null; }

export function drop(target, e) {
  if (!canDrop(target.id)) return;
  e.preventDefault();
  const from = { id: drag.id, title: drag.title }, into = { id: target.id, title: target.title };
  const moving = canMove(target.id);
  dragEnd();
  if (moving) { void moveTo(from, into); return; }
  if (kindOf(into.id) === 'effort') { drag.ask = { kind: 'effort', from, into, message: `Merge the effort "${from.title}" into "${into.title}"? Its items move to "${into.title}" and its code opens "${into.title}".` }; return; }
  void merge({ kind: 'item', from, into });
}

// Moves a dragged item to the effort it was dropped on. A refusal from the server (an effort archived since) shows as a toast.
async function moveTo(from, into) {
  const r = await runWithUndo('move_item', { item: from.id, to: effortIdOf(into.id) }, `"${from.title}" moved to ${into.title}.`);
  if (!r.ok) toast(r.error || 'That did not move.');
}

// Runs the merge. `confirm` answers a question the server asked.
export async function merge(ask, confirm = false) {
  drag.busy = true; drag.error = '';
  const effort = ask.kind === 'effort';
  const args = effort ? { effort: effortIdOf(ask.from.id), into: effortIdOf(ask.into.id) } : { item: ask.from.id, into: ask.into.id };
  const r = await runOp(effort ? 'merge_efforts' : 'merge_items', { ...args, ...(confirm ? { confirm: true } : {}) });
  drag.busy = false;
  if (r.ok) { drag.ask = null; toast(`"${ask.from.title}" merged into "${ask.into.title}".`, { label: 'Undo', run: () => undoOp({ seq: r.seq }) }); return; }
  if (r.code === 'confirm') { drag.ask = { ...ask, confirm: true, message: `${r.error} Merge "${ask.from.title}" into "${ask.into.title}"?` }; return; }
  drag.ask = null;
  toast(r.error || 'That did not merge.');
}
export const cancelAsk = () => { drag.ask = null; drag.error = ''; };
