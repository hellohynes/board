// Denver, the first theme of the one town (round 8, answer 3). A theme is a seed (which street pattern, in the numbers the
// drawing round fixed) and a mapping from the building rule's steps to the model each step shows. Until the tower models
// land every step shows its graybox box at the step's size.
export const DENVER = {
  id: 'denver',
  name: 'Denver',
  // option A with the footbridge (round 10): the seam on the third cross street, the outer grid turned -45 degrees
  layout: { seamZ: 28, angle: -45, offset: [0, 5], squareX: -122, squareOn: 'north', footbridgeZ: -64 },
  // building-rule step -> model slot; `graybox` until the model exists
  steps: { house: 'graybox', shop: 'graybox', 'brick block': 'graybox', tower: 'graybox', skyscraper: 'graybox' },
};
