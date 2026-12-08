// One rule for "which questions on a decision card are still open", shared by the card reader, the
// answered/column derivation and the Now panel items. The stored decision data does not carry `open`
// (state.json can be stale and the card's `open` array is derived), so everything is recomputed from
// the questions themselves, what the chief decided, and the answers the board actually sent.
//
// A question is open when:
//   - it is one of the card's questions (questionIds, or the ids of items when that list is missing),
//   - the chief has not decided it (decidedIds),
//   - the newest answer sent for this version of the card is not a real answer to it
//     (a send with counts === false, a failed send, a send for another page key, or an
//     "I need more information" request does not count).
// Open questions are then split: optional ones never hold a card in Waiting.

export const CATCH_ALL_TITLES = ['anything else?', 'notes', 'notes (optional)', 'changes or notes'];
const INFO_IDS = new Set(['info', 'more-info']);
const INFO_LABEL = /^\s*i need more information/i;

const titleOf = item => String((item && item.title) || '').trim().toLowerCase();
export function isOptionalTitle(title) { return CATCH_ALL_TITLES.includes(String(title || '').trim().toLowerCase()); }
// The optional questions: the general notes box by id, anything the page marked optional, or a
// catch-all title ("Anything else?", "Notes", "Notes (optional)", "Changes or notes").
export function isOptionalQuestion(id, item, optionalIds = []) {
  return id === 'notes' || (optionalIds || []).includes(id) || isOptionalTitle(item && item.title);
}

function optionLabel(item, id) {
  return (((item && item.options) || []).find(o => o && o.id === id) || {}).label || '';
}
function isInfoAnswer(a, item) {
  if (!a) return false;
  const picked = [a.option, ...(Array.isArray(a.options) ? a.options : [])].filter(x => typeof x === 'string');
  return picked.some(id => INFO_IDS.has(id) || INFO_LABEL.test(optionLabel(item, id)));
}

// The newest answer per question, from the sends that count for this card as it is now.
// Oldest first so a later send (or a later answer inside one send) wins; ties keep file order.
export function latestAnswers(decision = {}) {
  const byId = new Map((decision.items || []).map(i => [i.id, i]));
  const sends = ((decision.answered && decision.answered.sends) || []).map((s, i) => ({ s, i }))
    .sort((a, b) => ((Date.parse(a.s.at) || 0) - (Date.parse(b.s.at) || 0)) || (a.i - b.i));
  const latest = new Map();
  for (const { s } of sends) {
    if (!s) continue;
    if (s.counts === false) continue; // the card was re-asked: answers to the earlier page do not count
    if (s.delivery && s.delivery.status === 'failed') continue; // never reached the chief
    if (s.key && decision.key && s.key !== decision.key) continue; // answers for other page content
    for (const a of s.answers || []) if (a && typeof a.id === 'string') latest.set(a.id, a);
  }
  for (const [id, a] of latest) if (isInfoAnswer(a, byId.get(id))) latest.delete(id);
  return latest;
}

// -> { required: [ids], optional: [ids] }, in the card's question order.
export function openQuestions(decision = {}) {
  const ids = decision.questionIds || (decision.items || []).map(i => i.id).filter(x => typeof x === 'string');
  const decided = new Set(decision.decidedIds || []);
  const optionalIds = decision.optionalIds || [];
  const byId = new Map((decision.items || []).map(i => [i.id, i]));
  const answered = latestAnswers(decision);
  const required = [], optional = [];
  for (const id of ids) {
    if (decided.has(id) || answered.has(id)) continue;
    (isOptionalQuestion(id, byId.get(id), optionalIds) ? optional : required).push(id);
  }
  return { required, optional };
}
