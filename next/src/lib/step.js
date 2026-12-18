// Stepping through the cards with the keyboard while the panel is open. Pure: no store or Vue import, so a test can drive it with plain values.
// J and Down go to the next card, K and Up to the previous one, in the order the board draws them (columns left to right, cards top to bottom).
export const STEP_KEYS = Object.freeze({ j: 1, J: 1, ArrowDown: 1, k: -1, K: -1, ArrowUp: -1 });
export const stepDirection = e => (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey ? 0 : STEP_KEYS[e.key] || 0);

// The index to open: `cur` is the index of the open card in the drawn order, or -1 when it is not one of them (then J starts at the first card and K at the last).
// Past either end there is nowhere to go: -1.
export function stepIndex(count, cur, dir) {
  if (!count || !dir) return -1;
  const i = cur < 0 ? (dir > 0 ? 0 : count - 1) : cur + dir;
  return i < 0 || i >= count ? -1 : i;
}
