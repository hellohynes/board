// Where a rail head sits relative to its line. One source for the renderer (buildings.js) and the checks, so a gauge
// check measures what is drawn and not a constant beside it.
export const RAIL_HEAD_OFFSET = 0.72; // meters from the line to each rail head: 1.44 m between heads
export const RAIL_OFFSETS = [-RAIL_HEAD_OFFSET, RAIL_HEAD_OFFSET];
// the head's x, z for a line point (x, z) with unit tangent (tx, tz), offset `off` to the side
export const railHeadXZ = (x, z, tx, tz, off) => [x - tz * off, z + tx * off];
