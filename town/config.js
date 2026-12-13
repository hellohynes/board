// Town view settings. One place to change held decisions.
export const SETTINGS = {
  // Decision M1 (held): false means every figure on screen is a board fact and streets are empty when nothing runs.
  ambientPeople: false,
  // Where facts come from: 'sample' (the JSON in data/) or 'live' (the board's read API and event stream; not connected in this phase).
  dataSource: 'sample',
  // Mail and passenger trains coalesce deliveries in this window (decision M3), seconds.
  mailWindowS: 20,
  // At most one scheduled train per this many seconds (decision M2).
  scheduledTrainGapS: 90,
};
