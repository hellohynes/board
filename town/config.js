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
