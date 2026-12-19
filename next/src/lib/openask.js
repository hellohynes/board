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

// What an idle card still needs from you, shown in its drawer only. To Do: Go or Archive. In Progress: Proceed, Research or Archive.
// A card is idle when no question is open on it and nobody is working on it or replying to it. Done, blocked and review cards, and archived cards, are left alone.
export function decisionKind(card) {
  if (!card || card.archived || openAsk(card) || card.activity || card.respond) return null;
  const col = card.ownCol || card.col;
  return col === 'todo' ? 'todo' : col === 'progress' ? 'progress' : null;
}
export const needsGoOrArchive = card => decisionKind(card) === 'todo';
