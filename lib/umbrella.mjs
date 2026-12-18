// Umbrella cards: one card that stands for a whole effort and carries many of its PRs.
//
// A card is an umbrella when either:
//   - the ledger marks it explicitly (`umbrella: true` on the card), or
//   - it carries at least UMBRELLA_MIN_PRS PRs and its id names the effort it belongs to: the effort
//     id itself, or the slug of the effort's name ("Dialtone lint burndown" -> dialtone-lint-burndown).
//     Today an effort is a stream, so the caller passes the stream id and name.
//
// An umbrella is not a piece of work to review: it is the effort's index. It never goes in the
// Review column, never joins the Now queue or the review session, and it is shown on the Efforts
// tab instead (where every task of the effort, umbrella included, is listed).

import { STAGE, PARKED_STATUS } from './placement.mjs';

export const UMBRELLA_MIN_PRS = 5;

export function prCountOf(card = {}) {
  return Array.isArray(card.prs) ? card.prs.length : 0;
}

// The effort's keys: its id and the slug of its name ("Dialtone lint burndown" -> dialtone-lint-burndown).
export function effortKey(name = '') {
  return String(name).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function isUmbrellaCard(card = {}, prCount = prCountOf(card), effortId = card.stream || null, effortName = null) {
  if (card.umbrella === true) return true;
  if (Number(prCount) < UMBRELLA_MIN_PRS || card.id == null) return false;
  const id = String(card.id);
  const keys = [effortId, effortName ? effortKey(effortName) : null].filter(Boolean).map(String);
  return keys.some(k => id === k);
}

// An umbrella that the column rules put in Review goes to To Do, Parked: it is the effort's index, listed on the Efforts tab.
// Any other column it is in is left alone.
export function umbrellaOutOfReview(card, umbrella) {
  if (!umbrella || card.col !== STAGE.REVIEW) return card;
  return { ...card, col: STAGE.TODO, status: PARKED_STATUS, colFrom: 'an effort umbrella is listed on the Efforts tab, not in Review', colHand: card.colHand || card.col };
}
