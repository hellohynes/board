// Pan limits for the frontier page, from the plan's real extents. The focus may travel from the old site-inset box out to
// every building's far edge plus a margin of the largest footprint's half diagonal, so the outermost building on any
// side can be centered with the whole of it on screen. Ground beyond the buildings is filler. A union with the old box
// means no side ever gets narrower than it was (the Denver layout frames as before).
export function buildingExtent(plan) {
  const rects = [...plan.buildings, ...plan.empty].map(b => b.rect).filter(Boolean);
  return { x: [Math.min(...rects.map(r => r[0])), Math.max(...rects.map(r => r[2]))], z: [Math.min(...rects.map(r => r[1])), Math.max(...rects.map(r => r[3]))],
    margin: Math.max(...rects.map(r => Math.hypot(r[2] - r[0], r[3] - r[1]) / 2)) };
}
// East end of the frontier town (Joshua: panned east, the last block stood 14 px inside the screen edge). Panning east slides
// the town toward the screen's upper left, so the block's room on screen shrinks as the limit grows: the frontier's east limit is
// the east-most building plus EAST_MARGIN, which keeps that block 12% of the viewport width inside the edge at 1440 and 2560
// (check-pan.mjs). Denver (plan.d3) keeps its old limits.
export const EAST_MARGIN = 6;
export function panLimits(plan, old) {
  const e = buildingExtent(plan), m = e.margin;
  return { x: [Math.min(old.x[0], e.x[0] - m), plan.d3 ? Math.max(old.x[1], e.x[1] + m) : e.x[1] + EAST_MARGIN], z: [Math.min(old.z[0], e.z[0] - m), Math.max(old.z[1], e.z[1] + m)] };
}
