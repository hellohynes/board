// The town plat: every lot a town can ever have, in a fixed order. Same plat for every town.
// Coordinates are tiles: u runs along the street axis (+32,+16) px, v along the depth axis (-32,+16) px.
// Changing anything here moves buildings, so the plat is versioned like the schema.
export const PLAT_VERSION = '1.0.0';

export const BLOCK_TILES = 8;   // frontage per block side
export const CROSS_TILES = 2;   // cross street between blocks
export const U0 = 8;            // u 0..7 is the mine edge; block 0 starts here
export const MAX_BLOCKS = 64;   // per district; 64 blocks is about 270 lots per district

// Bands across the town, far (small v, upper right) to near (large v, lower left).
export const BANDS = [
  { name: 'forest-far', v: [-4, 2] },
  { name: 'residential-far-lots', v: [2, 4], district: 'residential', side: 'far' },
  { name: 'back-street', v: [4, 6], street: 'back-street' },
  { name: 'residential-near-lots', v: [6, 8], district: 'residential', side: 'near' },
  { name: 'main-far-lots', v: [8, 10], district: 'main-street', side: 'far' },
  { name: 'main-far-boardwalk', v: [10, 11], street: 'main-street' },
  { name: 'main-road', v: [11, 13], street: 'main-street' },
  { name: 'main-near-boardwalk', v: [13, 14], street: 'main-street' },
  { name: 'main-near-lots', v: [14, 16], district: 'main-street', side: 'near' },
  { name: 'civic-lots', v: [16, 18], district: 'civic-row', side: 'far' },
  { name: 'civic-walk', v: [18, 20], street: 'civic-row' },
  { name: 'rail-lots', v: [20, 22], district: 'rail-industry', side: 'far' },
  { name: 'platform', v: [22, 23], street: 'platform' },
  { name: 'track', v: [23, 24], rail: true },
  { name: 'river', v: [24, 27] },
  { name: 'forest-near', v: [27, 31] },
];

// Frontage patterns per block side (sum 8). Block b uses the pattern rotated left by b mod 4.
const PATTERNS = {
  'main-street': { far: [2, 3, 1, 2], near: [3, 2, 2, 1] },
  residential: { far: [2, 2, 1, 3], near: [2, 1, 2, 3] },
};
const bandOf = (district, side) => BANDS.find(b => b.district === district && b.side === side);

export const blockStartU = b => U0 + b * (BLOCK_TILES + CROSS_TILES);

// Lots of one effort district in one block, in allocation order: far side by u, then near side by u.
export function blockLots(district, b) {
  const out = [];
  for (const side of ['far', 'near']) {
    const pat = PATTERNS[district][side];
    const rot = b % pat.length;
    const widths = pat.map((_, i) => pat[(i + rot) % pat.length]);
    const [v0, v1] = bandOf(district, side).v;
    let u = blockStartU(b);
    widths.forEach((w, i) => {
      out.push({
        id: `${district}:${b}:${side}:${i}`,
        district, block: b, side,
        u: [u, u + w], v: [v0, v1], frontage: w, depth: v1 - v0,
        facing: side === 'far' ? 'front' : 'back',
        streetSide: side,
        // Where a walker stands to enter: on the street edge of the lot, middle of the frontage.
        entrance: [u + w / 2, side === 'far' ? v1 : v0],
      });
      u += w;
    });
  }
  return out;
}

// Every lot of a district in allocation order, blocks 0..MAX_BLOCKS-1.
export function* lotSequence(district) {
  for (let b = 0; b < MAX_BLOCKS; b++) yield* blockLots(district, b);
}

// Fixed institution lots (never given to an effort). Stage says when each first appears.
export const INSTITUTIONS = [
  { id: 'town-hall', district: 'civic-row', u: [U0, U0 + 3], v: [16, 18], stage: 'camp' },
  { id: 'courthouse', district: 'civic-row', u: [U0 + 3, U0 + 5], v: [16, 18], stage: 'camp' },
  { id: 'land-office', district: 'civic-row', u: [U0 + 5, U0 + 6], v: [16, 18], stage: 'camp' },
  { id: 'telegraph-office', district: 'civic-row', u: [U0 + 6, U0 + 8], v: [16, 18], stage: 'railroad-town' },
  { id: 'bandstand', district: 'park', u: [blockStartU(1) + 3, blockStartU(1) + 5], v: [16, 18], stage: 'camp' },
  { id: 'depot', district: 'rail-industry', u: [U0, U0 + 4], v: [20, 22], stage: 'railroad-town' },
  { id: 'water-tower', district: 'rail-industry', u: [U0 + 4, U0 + 5], v: [20, 22], stage: 'railroad-town' },
  { id: 'foundry', district: 'rail-industry', u: [U0 + 5, U0 + 8], v: [20, 22], stage: 'camp' },
  { id: 'freight-shed', district: 'rail-industry', u: [blockStartU(1), blockStartU(1) + 3], v: [20, 22], stage: 'railroad-town' },
  { id: 'mine-head', district: 'mine-edge', u: [1, 5], v: [2, 6], stage: 'camp' },
];
export const PARK_BLOCK = 1; // civic-row block 1 is the town green
export const PLATFORM = { u: [U0, U0 + 6], v: [22, 23] }; // at least six tiles along the track
