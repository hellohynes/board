// One card per effort, as the page sees it. The server flags an older round `collapsedInto: <head id>` and keeps it in the payload, so its id and short code still open;
// the lanes and counts leave it out, and opening it shows the head. Also the Decide / Do type of a card that waits on you.

// The card to show for an id: the head when the card is an older round that was folded into one. `round` is the id that was asked for (null when it is the card itself).
export function resolveCard(byId, id) {
  const c = byId[id];
  if (!c || !c.collapsedInto || !byId[c.collapsedInto]) return { id, round: null };
  return { id: c.collapsedInto, round: id };
}

import { isWaitingOnYou } from './stages.js';

export const isCollapsed = c => !!(c && c.collapsedInto);

// What a card that needs a decision asks of you: Decide (a decision with open questions) or Do (anything else: it is yours to do, even a hand card that lists options).
export function waitType(c) {
  if (!isWaitingOnYou(c)) return null;
  return c.decision && (c.decision.open || []).length ? 'decide' : 'do';
}
export const TYPE_LABEL = { decide: 'Decide', do: 'Do' };

// The chip shows on lane cards only when the lane holds both types (a lane of one type says it already). The drawer header always shows it.
export function laneShowsType(cards) {
  const types = new Set(cards.map(waitType).filter(Boolean));
  return types.size > 1;
}

// The PR chips an effort card shows: the open PRs among its items (and its sections' items), the PR of the item that drives the card's column first,
// then the rest in item order. A merged or closed PR is not shown; the same PR on two items shows once. `prsOf` is the store's (it adds the live state).
export const isOpenPr = p => !!p && !['merged', 'closed'].includes(p.state);
export function effortPrs(ec, cardById, prsOf) {
  const ids = [...(ec.itemIds || []), ...(ec.sections || []).flatMap(s => s.itemIds || [])];
  const ordered = ec.driverItemId && ids.includes(ec.driverItemId) ? [ec.driverItemId, ...ids.filter(id => id !== ec.driverItemId)] : ids;
  const seen = new Set(), out = [];
  for (const id of ordered) {
    const c = cardById[id];
    if (!c) continue;
    for (const p of prsOf(c)) {
      const key = `${p.repo || ''}#${p.n}`;
      if (!isOpenPr(p) || seen.has(key)) continue;
      seen.add(key); out.push(p);
    }
  }
  return out;
}
export const MAX_EFFORT_PRS = 3;

// The PRs on one item row in the effort drawer: open ones first (a Done item shows its merged PR so the row still names it).
export const itemPrs = (card, prsOf) => [...prsOf(card)].sort((a, b) => Number(!isOpenPr(a)) - Number(!isOpenPr(b)));

// The PR number a Now row stands for when its sentence does not name it: the card's first open PR. Empty when the title already has the number.
export function rowPrLabel(row, prsOf) {
  const prs = row && row.card ? prsOf(row.card).filter(isOpenPr) : [];
  if (!prs.length) return '';
  const text = String(row.title || '') + ' ' + String((row.card && row.card.title) || '');
  const label = `#${prs[0].n}`;
  return new RegExp(`${label}(?!\\d)`).test(text) ? '' : label + (prs.length > 1 ? ` +${prs.length - 1}` : '');
}
