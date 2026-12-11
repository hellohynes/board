// Which card a pull request belongs to. A PR joins the card of its effort when its branch or title names the same ticket
// key as the card (ref, title, or the key leading the card id), or when the card already lists it. One match joins; no match
// leaves the PR to the stream rule; two cards with the key is ambiguous and the PR gets its own card (never a guess).
// A card folded into an effort head (lib/collapse.mjs) counts as its head. Pure.
import { JIRA_KEY } from './guard.mjs';
import { collapsedMap } from './collapse.mjs';

const KEYS = new RegExp(JIRA_KEY.source, 'g');
export const keysIn = (...texts) => [...new Set(texts.flatMap(t => String(t || '').match(KEYS) || []))];
// A card id whose last segment starts with a ticket key (a decision folder named for its ticket) carries that key.
const idKey = id => { const m = /^([a-z][a-z0-9]{1,9}-\d+)(?:-|$)/.exec(String(id || '').split('/').pop()); return m ? m[1].toUpperCase() : ''; };
export const cardKeys = c => keysIn(c.ref, c.title, idKey(c.id));
const lists = (c, pr) => (c.prs || []).some(p => p.n === pr.number && (!p.repo || p.repo === pr.repo));

// pr: { repo, number, title, headRefName }. cards: [{ id, ref, title, prs, auto, stream, archived, updatedAt, decision }].
// -> { id, how } with how: 'listed' (the card already has the PR) | 'key' | 'ambiguous' (ids lists the cards) | 'none'.
export function matchPr(pr, cards, { archived = new Set() } = {}) {
  const live = cards.filter(c => c && c.id && !c.archived && !archived.has(c.id));
  const head = collapsedMap(cards.filter(c => c && c.auto === 'decision').map(c => ({ id: c.id, stream: c.stream, at: (c.decision && c.decision.updatedAt) || c.updatedAt, archived: !!c.archived || archived.has(c.id) })));
  const toHead = c => head.get(c.id) || c.collapsedInto || c.id;
  const one = list => { const ids = [...new Set(list.map(toHead))]; return ids.length === 1 ? { id: ids[0] } : ids.length ? { ambiguous: ids } : null; };
  const listed = one(live.filter(c => lists(c, pr)));
  if (listed) return listed.id ? { id: listed.id, how: 'listed' } : { id: null, how: 'ambiguous', ids: listed.ambiguous };
  const keys = keysIn(pr.title, pr.headRefName);
  if (!keys.length) return { id: null, how: 'none' };
  const hit = one(live.filter(c => cardKeys(c).some(k => keys.includes(k))));
  if (!hit) return { id: null, how: 'none' };
  return hit.id ? { id: hit.id, how: 'key' } : { id: null, how: 'ambiguous', ids: hit.ambiguous };
}
