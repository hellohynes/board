// Per-card links: "#card=<id>". Same rules as app/src/link.cjs.
// The card id in a location hash, or '' when the hash is not a card link. Accepts encoded and plain ids.
export function parse(hash) {
  const m = /^#card=(.+)$/.exec(String(hash || '')); if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}
export const format = id => '#card=' + encodeURIComponent(id);
