// Per-card links: "#card=<id>". Same rules as app/src/link.cjs.
// The card id in a location hash, or '' when the hash is not a card link. Accepts encoded and plain ids.
export function parse(hash) {
  const m = /^#card=(.+)$/.exec(String(hash || '')); if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}
export const format = id => '#card=' + encodeURIComponent(id);

// The card a link or typed ref names: an id first, then a short code (C-4F2A, any case). cards: the state's cards, each with a `code`.
export function findCard(cards, ref) {
  const r = String(ref || '').trim(); if (!r) return null;
  return cards.find(c => c.id === r) || cards.find(c => c.code && c.code.toLowerCase() === r.toLowerCase()) || null;
}
