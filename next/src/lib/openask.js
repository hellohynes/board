// The question a decision card is waiting on, for the card face: the first open question's own text and how many more are open.
// A card with no open question (answered, or not a decision) has none, and its face falls back to the summary.
export function openAsk(card) {
  const d = card && card.decision;
  if (!d || !Array.isArray(d.items) || !Array.isArray(d.open) || !d.open.length) return null;
  const open = new Set(d.open);
  const items = d.items.filter(it => open.has(it.id));
  if (!items.length) return null;
  const first = items[0];
  const text = String(first.question || first.title || '').replace(/\s+/g, ' ').trim();
  return text ? { text, title: first.title || '', more: items.length - 1 } : null;
}

// The decision a card still needs from you when no question is open on it. To Do: Go or Archive. In Progress: Proceed, Research or Archive.
// Cards that are done, blocked or in review are left alone, as are cards already waiting on a question and archived cards.
export function decisionKind(card) {
  if (!card || card.archived || openAsk(card)) return null;
  const col = card.ownCol || card.col;
  return col === 'todo' ? 'todo' : col === 'progress' ? 'progress' : null;
}
export const needsGoOrArchive = card => decisionKind(card) === 'todo';
