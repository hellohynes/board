// One card per effort, as the page sees it. The server flags an older round `collapsedInto: <head id>` and keeps it in the payload, so its id and short code still open;
// the lanes and counts leave it out, and opening it shows the head. Also the Decide / Do type of a card that waits on you.

// The card to show for an id: the head when the card is an older round that was folded into one. `round` is the id that was asked for (null when it is the card itself).
export function resolveCard(byId, id) {
  const c = byId[id];
  if (!c || !c.collapsedInto || !byId[c.collapsedInto]) return { id, round: null };
  return { id: c.collapsedInto, round: id };
}

export const isCollapsed = c => !!(c && c.collapsedInto);

// What a card in Waiting on you asks of you: Decide (a decision with open questions) or Do (anything else: it is yours to do, even a hand card that lists options).
export function waitType(c) {
  if (!c || c.col !== 'waiting') return null;
  return c.decision && (c.decision.open || []).length ? 'decide' : 'do';
}
export const TYPE_LABEL = { decide: 'Decide', do: 'Do' };

// The chip shows on lane cards only when the lane holds both types (a lane of one type says it already). The drawer header always shows it.
export function laneShowsType(cards) {
  const types = new Set(cards.map(waitType).filter(Boolean));
  return types.size > 1;
}
