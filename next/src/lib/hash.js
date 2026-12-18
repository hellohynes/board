// The address bar names what is open and how the board is filtered, so a copied link or the browser's back button returns to it:
//   #card=<id>&tab=<page>&effort=<id>&area=<id>&by=area      each part is left out when it is the default (no card, the board tab, no filter, columns by stage).
// A plain #card=<id> link, which is all the page used to write, still works. Same rules as app/src/link.cjs for the card part.
const KEYS = ['card', 'tab', 'effort', 'area', 'by'];

// The parts of a hash: { card, tab, effort, area }, each '' when absent. A hash that is not ours reads as all empty.
export function parseNav(hash) {
  const out = { card: '', tab: '', effort: '', area: '', by: '' };
  const h = String(hash || '');
  if (!h.startsWith('#')) return out;
  let params;
  try { params = new URLSearchParams(h.slice(1)); } catch { return out; }
  for (const k of KEYS) out[k] = params.get(k) || '';
  return out;
}
export function formatNav(nav) {
  const n = nav || {};
  const parts = KEYS.filter(k => n[k] && !(k === 'tab' && n[k] === 'board') && !(k === 'by' && n[k] === 'stage')).map(k => `${k}=${encodeURIComponent(n[k])}`);
  return parts.length ? '#' + parts.join('&') : '';
}
export const sameNav = (a, b) => formatNav(a) === formatNav(b);

// The card id in a location hash, or '' when the hash names no card.
export const parse = hash => parseNav(hash).card;
export const format = id => '#card=' + encodeURIComponent(id);

// The card a link or typed ref names: an id first, then a short code (C-4F2A, any case). cards: the state's cards, each with a `code`.
export function findCard(cards, ref) {
  const r = String(ref || '').trim(); if (!r) return null;
  return cards.find(c => c.id === r) || cards.find(c => c.code && c.code.toLowerCase() === r.toLowerCase()) || null;
}
