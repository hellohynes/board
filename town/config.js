// Town view settings. One place to change held decisions.
export const SETTINGS = {
  // Decision 13 (2026-12-14): a few townsfolk. This many walk in each live railroad town or city and at the seat;
  // camps, cabins and ghost towns stay empty. 0 means every figure on screen is a board fact.
  townsfolkPerTown: 2,
  // Where facts come from: 'sample' (the JSON in data/) or 'live' (the board's read API and event stream; not connected in this phase).
  dataSource: 'sample',
  // At most one scheduled train per this many seconds (decision M2).
  scheduledTrainGapS: 90,
};

// Step 1 of the real town: these sample buildings open the panel from the board's real data instead of the sample.
// Key = the sample effort's id in the town; value = the real effort's id on the board (GET /api/town/effort/<id>).
export const REAL_EFFORTS = { 'tl-board': 'board' };
export const REAL_EFFORT_URL = '/api/town/effort/';

// The panel's header band grows with the building. Tier by task count: 0 none, 1 to 2, 3 to 5, 6 to 11, 12 or more.
export const TIER_AT = [1, 3, 6, 12];
export const tierFor = n => TIER_AT.filter(t => n >= t).length;
