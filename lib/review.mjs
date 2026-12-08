// Whether a card asks the user to look at something: try a build or a prototype, review screens or stories,
// or do a visual review. One pure rule, shared by the board payload and the review session.
//
// An explicit boolean `review` on the card always wins: agents can set it when they know the answer.
// Agents writing a decision card SHOULD set `review: true` themselves when they ask for a build or prototype
// try, screens or stories, or a visual check. The fallback below is only a narrow safety net.
//
// The fallback matches ONLY these phrases (case-insensitive), in the card title or the titles of its
// decision questions:
//   try it, try the prototype, try the page, review the screens, review the stories, visual review
// Everything else is not a review. In particular a plain question such as "rebase and open the PR?" is never
// a review: merging, rebasing or building is work, not a look. It reads titles only (not the whole drawer
// text), so a passing mention in the context does not mark a card.

const PHRASES = [
  /\btry it\b/i,
  /\btry the prototype\b/i,
  /\btry the page\b/i,
  /\breview the screens\b/i,
  /\breview the stories\b/i,
  /\bvisual review\b/i,
];

// The text the fallback reads: the card title plus each decision question's title.
function reviewText(card = {}) {
  const parts = [card.title];
  for (const q of (card.decision && card.decision.items) || []) parts.push(q && q.title);
  return parts.filter(Boolean).join(' \n ');
}

export function isReviewCard(card = {}) {
  if (typeof card.review === 'boolean') return card.review;
  const text = reviewText(card);
  return PHRASES.some(re => re.test(text));
}
