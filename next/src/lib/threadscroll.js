// How far a scroll container must move to show an element (all numbers in the same coordinate space, e.g. getBoundingClientRect).
// view* is the part of the container not covered by the pinned head and footer. Taller than the view: show its start. Otherwise the least movement.
export function revealDelta({ top, bottom, viewTop, viewBottom }) {
  if (bottom - top > viewBottom - viewTop) return top - viewTop;
  if (bottom > viewBottom) return bottom - viewBottom;
  if (top < viewTop) return top - viewTop;
  return 0;
}

// True when the user is still looking at (or past) the newest message, so a new one should be brought into view.
// If the newest message is below the view, they scrolled up to read older text: leave them there. slack forgives a few pixels.
export function followsNewest({ bottom, viewBottom }, slack = 24) { return bottom <= viewBottom + slack; }
