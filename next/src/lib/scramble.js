// The Now panel's written summary: the frames of the scramble effect and the citation numbers. Pure (the random source is a parameter), so the page
// component only drives the clock. No library.

// Glyphs of about the width of the letters they replace: a lowercase letter becomes a narrow lowercase one (no i, l, j, f, t, m, w, y), a capital
// a capital, a digit a digit, so a cycling line keeps about the length of the real one.
const POOLS = { lower: 'abcdeghknopqrsuvxz', upper: 'ABCDEGHKNOPQRSUVXZ', digit: '0123456789' };
const pick = (pool, rand) => pool[Math.floor(rand() * pool.length)];
const glyph = (ch, rand) => (/\p{Lu}/u.test(ch) ? pick(POOLS.upper, rand) : /\p{Nd}/u.test(ch) ? pick(POOLS.digit, rand) : pick(POOLS.lower, rand));
const isWord = ch => /[\p{L}\p{N}]/u.test(ch);

// `text` with every letter and digit replaced by a random glyph. Spaces and punctuation stay, so words and line breaks stay where they are.
export function noise(text, rand = Math.random) {
  let out = '';
  for (const ch of String(text)) out += isWord(ch) ? glyph(ch, rand) : ch;
  return out;
}

// The frame while the new text resolves left to right. `p` runs 0 to 1 across the whole sentence of `total` characters; this piece starts
// `offset` characters in. The characters before the front are final, the rest is noise.
export function resolveFrame(target, p, { offset = 0, total = 0 } = {}, rand = Math.random) {
  const text = String(target), span = total || text.length;
  const settled = Math.max(0, Math.min(text.length, Math.floor(p * span) - offset));
  return p >= 1 || settled >= text.length ? text : text.slice(0, settled) + noise(text.slice(settled), rand);
}

// Citation numbers in order of appearance: card id -> 1, 2, 3. A card cited twice keeps its first number.
export function citationNumbers(segments) {
  const n = new Map();
  for (const s of segments || []) for (const id of s.cites || []) if (!n.has(id)) n.set(id, n.size + 1);
  return n;
}

export const RESOLVE_MS = 1000, FRAME_MS = 70;
