// Whether a card asks the user to look at something: try a prototype or a build, review screens or
// stories, or do a visual check. One pure rule, shared by the board payload and the review session.
//
// An explicit boolean `review` on the card always wins: agents can set it when they know the answer.
// Until they do, this is a HEURISTIC over the card's title and the titles of its decision questions
// (not the whole drawer text, so a passing mention in the context does not mark a card). It looks for
// an ask (try, review, check, ...) next to a thing that is looked at (prototype, screens, stories,
// design, ...), or for a plainly visual word (visual, screenshot, Figma, mock-up). It is deliberately
// conservative: "Build the importer" is not a review, "Try the prototype" and "Review the settings
// screen" are.

const TRY = /\b(try|test|open|run|click through|play with)\b[^.!?]{0,60}\b(prototype|build|demo|preview|page|app|branch|deploy)\b/i;
const LOOK = /\b(review|look at|check|eyeball|inspect|proof)\b[^.!?]{0,60}\b(screens?|stor(?:y|ies)|designs?|visual|copy|layout|prototype|mock-?ups?|figma|preview|ui|pages?)\b/i;
const VISUAL = /\b(visual(?:ly)?|screenshots?|figma|mock-?ups?|storybook)\b/i;

// The text the heuristic reads: the card title plus each decision question's title and text.
function reviewText(card = {}) {
  const parts = [card.title];
  for (const q of (card.decision && card.decision.items) || []) parts.push(q && q.title, q && q.question);
  return parts.filter(Boolean).join(' \n ');
}

export function isReviewCard(card = {}) {
  if (typeof card.review === 'boolean') return card.review;
  const text = reviewText(card);
  return TRY.test(text) || LOOK.test(text) || VISUAL.test(text);
}
