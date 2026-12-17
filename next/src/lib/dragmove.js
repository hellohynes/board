// Drag a card onto an effort to move it there (move_item, a person only). Pure: the drop rule, so the page and its test read one place.
// The same targets the "Move to effort" menu offers: an open or parked effort the card is not already on. An archived or done effort takes no new items.
export const MOVE_STATES = ['open', 'parked'];

// itemEffortId: the effort the dragged card is on now (empty when none). effort: the model effort under the pointer (undefined when unknown).
export const canMoveOnto = (itemEffortId, effort) => !!effort && MOVE_STATES.includes(effort.state) && effort.id !== (itemEffortId || null);
