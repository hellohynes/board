// One rule for "which questions on a decision card are still open", shared by the card reader, the
// answered/column derivation and the Now panel items. The stored decision data does not carry `open`
// (state.json can be stale and the card's `open` array is derived), so everything is recomputed from
// the questions themselves, what the chief decided, and the answers the board actually sent.
//
// A question is open when:
//   - it is one of the card's questions (questionIds, or the ids of items when that list is missing),
//   - the chief has not decided it (decidedIds),
//   - the newest answer sent for this version of the card is not a real answer to it
//     (a send with counts === false, a failed send, or an "I need more information"
//     request does not count; a send for another page key counts per question, only
//     where that question still exists unchanged and the recorded answer still fits it).
// Open questions are then split: optional ones never hold a card in Waiting.

export const CATCH_ALL_TITLES = ['anything else?', 'notes', 'notes (optional)', 'changes or notes'];
const INFO_IDS = new Set(['info', 'more-info']);
const INFO_LABEL = /^\s*i need more information/i;

// One normalization for a question title: surrounding space, a leading list number ("5. ", "12) "), case.
const normalTitle = title => String(title || '').trim().replace(/^\d+[.)]\s*/, '').toLowerCase();
export function isOptionalTitle(title) { return CATCH_ALL_TITLES.includes(normalTitle(title)); }
// The optional questions: the general notes box by id, anything the page marked optional, or a
// catch-all title ("Anything else?", "Notes", "Notes (optional)", "Changes or notes").
export function isOptionalQuestion(id, item, optionalIds = []) {
  return id === 'notes' || (optionalIds || []).includes(id) || isOptionalTitle(item && item.title);
}

function optionLabel(item, id) {
  return (((item && item.options) || []).find(o => o && o.id === id) || {}).label || '';
}
// "I need more information" by option id or by its label. Shared with the send handler (card events)
// and the answered/column derivation, so every reader agrees on what is not a real answer.
export function isInfoOption(id, options = []) {
  return INFO_IDS.has(id) || INFO_LABEL.test(((options || []).find(o => o && o.id === id) || {}).label || '');
}
// A note on a question with no answer picked: { id, note } and nothing else. It is delivered to the agent, but it is not an answer: the question stays open.
export function isNoteOnly(a) {
  return !!a && typeof a.note === 'string' && a.note !== '' && ['escape', 'option', 'options', 'value', 'text'].every(k => a[k] === undefined);
}
export function isInfoAnswer(a, item) {
  if (!a) return false;
  if (a.escape === 'none') return true; // "None of these / I don't get this" is a request for a clearer question, not an answer
  const picked = [a.option, ...(Array.isArray(a.options) ? a.options : [])].filter(x => typeof x === 'string');
  return picked.some(id => isInfoOption(id, item && item.options));
}
// A send whose every answer is an information request (and that has at least one answer). Notes on open questions do not count either way.
export function moreInfoOnly(answers = [], items = []) {
  const real = answers.filter(a => !isNoteOnly(a));
  if (!real.length) return false;
  const byId = new Map((items || []).map(i => [i.id, i]));
  return real.every(a => isInfoAnswer(a, byId.get(a && a.id)));
}
// Is this recorded answer still a real answer to the question as it is now? A send from another page
// key answers only the questions that still exist unchanged: a picked option that is still offered, a
// boolean for a toggle, text for a text question, every picked option still offered for a multi.
function answerFits(item, a) {
  if (!item || !a) return false;
  if (a.escape === 'other') return typeof a.text === 'string' && a.text.trim() !== ''; // free text names no option, so a changed option list cannot break it
  const type = item.type || 'choice';
  const hasOption = id => (item.options || []).some(o => o && o.id === id);
  if (type === 'multi') {
    const picked = Array.isArray(a.options) ? a.options : [];
    return picked.length > 0 && picked.every(hasOption);
  }
  if (type === 'toggle') return typeof a.value === 'boolean';
  if (type === 'text') return typeof a.text === 'string' && a.text.trim() !== '';
  return typeof a.option === 'string' && hasOption(a.option);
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
    if (s.counts === false) continue; // a send marked as not counting never answers
    if (s.delivery && s.delivery.status === 'failed') continue; // never reached the chief
    const otherPage = !!(s.key && decision.key && s.key !== decision.key); // answers for other page content
    for (const a of s.answers || []) {
      if (!a || typeof a.id !== 'string' || isNoteOnly(a)) continue; // a note on an open question answers nothing
      // Another page: keep the answer only while the question is unchanged and the answer still fits it.
      // A changed question drops it (even an older answer), so a genuine re-ask opens it again.
      if (otherPage && !(byId.has(a.id) && answerFits(byId.get(a.id), a))) { latest.delete(a.id); continue; }
      latest.set(a.id, a);
    }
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
