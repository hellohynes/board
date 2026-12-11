// "Ask the chief about this card": the board types one line into the owning chief's terminal; this is the one line the page shows back.
// The server answers { ok, status: 'sent' | 'held' | 'failed', role, target, error }.
export function askChiefLine(j) {
  if (!j || j.status === undefined) return (j && j.error) || 'Could not reach the board server.';
  const who = j.role === 'chief:ada' ? 'the Ada chief' : 'the chief';
  if (j.status === 'sent') return `Sent to ${who}${j.target ? ` (${j.target})` : ''}.`;
  if (j.status === 'held') return `Nobody is live as ${who} right now. Saved: it goes out when one registers.`;
  return `Not sent: ${j.error || 'the terminal did not take it'}.`;
}

// The full link to a card, for Copy link. base is the page's origin and path (location.origin + location.pathname).
export const cardLink = (base, id) => base + '#card=' + encodeURIComponent(id);
