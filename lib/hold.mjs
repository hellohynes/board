// On hold: a card the user or an agent set aside until a time. Pure functions; the server calls applyHold on every payload,
// so a hold that has run out simply stops matching and the card is back in its derived column (no timer, nothing to clear).
export const HOLD_COL = 'hold';

export const isHeld = (card, now = Date.now()) => {
  const t = Date.parse((card && card.holdUntil) || '');
  return !Number.isNaN(t) && t > now;
};

// A held card keeps its derived column in holdFrom, like pausedFrom. Paused wins: a paused card stays in Paused.
export function applyHold(card, now = Date.now()) {
  if (card.col === 'paused' || !isHeld(card, now)) return card;
  return { ...card, holdFrom: card.col, hold: { until: card.holdUntil, reason: card.holdReason || null }, col: HOLD_COL };
}
