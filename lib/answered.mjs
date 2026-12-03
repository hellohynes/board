// Answered cards: a card leaves "Waiting on you" once every open question has a real answer from the board.
// While the chief still owes a reply to that answer it shows as "With chief" (WITH_CHIEF_STATUS in WITH_CHIEF_COL): the answer-caused case of Responding, same condition
// (your newest send is newer than the newest reply), so the two never disagree. Once the chief has replied after the answer it is not with the chief any more:
// it goes where its evidence says (PR or terminal), else Idle. Pure; the server runs it after applyResponding, which has already marked `respond`.
import { userSends } from './responding.mjs';
import { WITH_CHIEF_COL, WITH_CHIEF_STATUS, deriveColumn } from './columns.mjs';

const ms = iso => { const t = Date.parse(iso); return Number.isNaN(t) ? NaN : t; };
const INFO_IDS = new Set(['info', 'more-info']);
const INFO_LABEL = /^\s*i need more information/i;

// "I need more information" is a request to the chief, not an answer.
function isInfoRequest(a, item) {
  const picked = [a.option, ...(Array.isArray(a.options) ? a.options : [])].filter(x => typeof x === 'string');
  return picked.some(id => INFO_IDS.has(id) || INFO_LABEL.test(((item && item.options) || []).find(o => o.id === id)?.label || ''));
}

// Every answer the user sent for this card, newest per question id, ignoring failed sends and answers given for other page content.
// Sources: board-answers.json (card.decision.answered) and delivered inbox records. A record without a key is trusted.
export function latestAnswers(card, records) {
  const dec = card.decision, all = [];
  const add = (at, key, answers) => {
    const t = ms(at); if (Number.isNaN(t) || (key && key !== dec.key)) return;
    for (const a of answers || []) if (a && typeof a.id === 'string') all.push({ ...a, _t: t });
  };
  for (const s of (dec.answered && dec.answered.sends) || []) if (!(s.delivery && s.delivery.status === 'failed')) add(s.at, s.key, s.answers);
  for (const r of records) if (r.kind === 'answer' && r.card && r.card.id === card.id && !(r.delivery && r.delivery.status === 'failed')) add(r.at, r.key, r.answers);
  const best = new Map();
  for (const a of all) { const cur = best.get(a.id); if (!cur || a._t >= cur._t) best.set(a.id, a); }
  return best;
}

// The questions that still need an answer: not decided by the chief, not the optional notes box, and without a real (non-information-request) answer to this page.
const neededIds = dec => { const skip = new Set([...(dec.decidedIds || []), ...(dec.optionalIds || [])]); return (dec.questionIds || dec.items.map(i => i.id)).filter(id => !skip.has(id)); };
export function openQuestions(card, records) {
  const dec = card.decision, have = latestAnswers(card, records), items = new Map(dec.items.map(i => [i.id, i]));
  return neededIds(dec).filter(id => !(have.has(id) && !isInfoRequest(have.get(id), items.get(id))));
}
// true when all open questions are answered (not as an information request) by a send that went out. Whether the chief has replied is a separate question (card.respond).
export function isAnswered(card, records) {
  const dec = card.decision; if (!dec || !neededIds(dec).length || openQuestions(card, records).length) return false;
  return userSends(card, records).length > 0;
}
// A hand card with options is answered by its newest non-failed answer record, unless that answer asks for more information.
// Hand cards carry no page key, so an answer without one is trusted (same as for decision cards).
function optionAnswered(card, records) {
  const mine = records.filter(r => r.kind === 'answer' && r.card && r.card.id === card.id && !(r.delivery && r.delivery.status === 'failed')).sort((a, b) => ms(a.at) - ms(b.at));
  const last = mine[mine.length - 1];
  return !!last && !isInfoRequest({ option: last.option }, { options: card.drawer.options });
}

// Marks each decision card's sends with `counts` (sent for this version of the page and not refused by the terminal) and lists `open` questions,
// so the page counts only answers that cover the card as it is now. An answered card is:
//   - With chief (WITH_CHIEF_COL) while its newest send is an answer with no reply after it (applyResponding's `respond`, kind 'answer');
//   - back out of Waiting once the chief has replied after the answer: its PR or terminal column, else Idle (live is the derived live state, optional).
// A newer comment keeps it Responding. Pinned cards stay as they are.
export function applyAnswered(cards, records, live = {}) {
  return cards.map(c => {
    let out = c;
    if (c.decision) {
      const dec = c.decision, sends = dec.answered ? dec.answered.sends.map(s => ({ ...s, counts: !(s.delivery && s.delivery.status === 'failed') && (!s.key || s.key === dec.key) })) : null;
      out = { ...c, decision: { ...dec, answered: sends ? { ...dec.answered, sends } : dec.answered, open: openQuestions(c, records) } };
    }
    if (c.pin) return out;
    const handCol = c.was ? c.was.col : c.col; // the column it held before Responding took it
    const answered = c.auto === 'decision' ? isAnswered(c, records) : !c.auto && handCol === 'waiting' && c.drawer && c.drawer.options && c.drawer.options.length && optionAnswered(c, records);
    if (!answered) return out;
    // where it belongs once nothing is owed: evidence first, else Idle
    const d = deriveColumn(c, live) || { col: 'idle', status: 'Idle', from: 'nothing is owed on it' };
    const settled = { col: d.col, status: d.status || (d.col === 'idle' ? 'Idle' : c.status), from: d.from };
    if (c.respond) {
      if (c.respond.kind !== 'answer') return out; // a newer comment: Responding stands
      return { ...out, col: WITH_CHIEF_COL, status: WITH_CHIEF_STATUS, colFrom: 'you answered and the chief has not replied yet', colHand: handCol, was: { col: settled.col, from: `you answered and the chief replied; ${settled.from}` } };
    }
    return { ...out, col: settled.col, status: settled.status, colFrom: `you answered and the chief replied; ${settled.from}`, colHand: handCol };
  });
}
