// Answered cards: a card leaves "Waiting on you" once every open question has a real answer from the board.
// While the chief still owes a reply to that answer it is In Progress with the label Chief replying (activity chief-replying): the answer-caused case of applyResponding,
// same condition (your newest send is newer than the newest reply), so the two never disagree. Once the chief has replied after the answer it is not with the chief any more:
// it goes where its evidence says (PR or terminal), else Done as Answered. Pure; the server runs it after applyResponding, which has already marked `respond`.
import { openQuestions as openFromDecision, moreInfoOnly } from './questions.mjs';
import { buildRounds } from './rounds.mjs';
import { STAGE, LABEL, ACTIVITY, PARKED_STATUS, deriveColumn, allLinkedFinished, handKind } from './placement.mjs';

export const ANSWERED_STATUS = 'Answered';

const ms = iso => { const t = Date.parse(iso); return Number.isNaN(t) ? NaN : t; };

// Every send that can answer this card: the ones written beside the decision page plus the answer
// records delivered through the inbox. The shared rule in questions.mjs decides what still counts.
export function answerSends(card, records = []) {
  const out = [];
  for (const s of (card.decision && card.decision.answered && card.decision.answered.sends) || []) out.push(s);
  for (const r of records) {
    if (!r || r.kind !== 'answer' || !r.card || r.card.id !== card.id) continue;
    out.push({ recordId: r.id, at: r.at, key: r.key, answers: r.answers, delivery: r.delivery });
  }
  return out;
}
const withSends = (card, records) => ({ ...card.decision, answered: { ...(card.decision.answered || {}), sends: answerSends(card, records) } });

// The required questions still open on a card (optional ones never hold it).
export function openQuestions(card, records) { return openFromDecision(withSends(card, records)).required; }
// The newest send that reached the chief, and whether every answer in it asked for more information.
// Such a send is not an answer: the questions stay open, but the next move is the chief's follow-up.
export function newestAnswerSend(card, records) {
  return answerSends(card, records).filter(s => s && !(s.delivery && s.delivery.status === 'failed'))
    .sort((a, b) => ((Date.parse(a.at) || 0) - (Date.parse(b.at) || 0))).pop() || null;
}
export function isMoreInfoSend(card, records) {
  if (!card || !card.decision) return false;
  const s = newestAnswerSend(card, records);
  return !!s && moreInfoOnly(s.answers || [], card.decision.items || []);
}
// true when nothing required is left open. Optional-only (or no) questions do not keep a card waiting;
// whether the chief has replied is a separate question (card.respond).
export function isAnswered(card, records) {
  if (!card.decision) return false;
  return openFromDecision(withSends(card, records)).required.length === 0;
}
// A hand card with options is answered by its newest non-failed answer record, unless that answer asks for more information.
// Hand cards carry no page key, so an answer without one is trusted (same as for decision cards).
const INFO_IDS = new Set(['info', 'more-info']);
const INFO_LABEL = /^\s*i need more information/i;
const infoPick = (id, options) => INFO_IDS.has(id) || INFO_LABEL.test((((options || []).find(o => o && o.id === id)) || {}).label || '');
function optionAnswered(card, records) {
  const mine = records.filter(r => r.kind === 'answer' && r.card && r.card.id === card.id && !(r.delivery && r.delivery.status === 'failed')).sort((a, b) => ms(a.at) - ms(b.at));
  const last = mine[mine.length - 1];
  return !!last && !infoPick(last.option, card.drawer.options);
}

// Marks each decision card's sends with `counts` (sent and not refused by the terminal) and lists `open` questions,
// so the page counts only answers that cover the card as it is now. A send for another page key still
// counts per question (questions.mjs decides which answers still fit). An answered card is:
//   - In Progress, Chief replying while its newest send is an answer with no reply after it (applyResponding's `respond`, kind 'answer');
//   - back out of Waiting once the chief has replied after the answer: its PR or terminal column, else Done as Answered (live is the derived live state, optional).
// A newer comment keeps it Responding. Pinned cards stay as they are.
export function applyAnswered(cards, records, live = {}) {
  return cards.map(c => {
    let out = c;
    if (c.decision) {
      const dec = c.decision, sends = dec.answered ? dec.answered.sends.map(s => ({ ...s, counts: !(s.delivery && s.delivery.status === 'failed') })) : null;
      out = { ...c, decision: { ...dec, answered: sends ? { ...dec.answered, sends } : dec.answered, open: openQuestions(c, records), rounds: buildRounds(withSends(c, records)) } };
    }
    if (c.pin) return out;
    const handCol = c.was ? c.was.col : c.col; // the column it held before Responding took it
    const answered = c.auto === 'decision' ? isAnswered(c, records) : !c.auto && handKind(c.was || c) === 'waiting' && c.drawer && c.drawer.options && c.drawer.options.length && optionAnswered(c, records);
    // Cross-check: all of a card's linked PRs are merged/closed and its tickets are done -> stale, not waiting.
    const finished = allLinkedFinished(c, live);
    if (!answered && !finished) {
      // A send that only asked for more information is not an answer, but it is still the chief's move:
      // the card is In Progress, Chief replying until the chief's follow-up reply, then it is
      // Waiting again for the next round. A re-asked page is a new card (the existing re-ask rule).
      if (c.respond && c.respond.kind === 'answer' && isMoreInfoSend(c, records)) {
        return { ...out, col: STAGE.PROGRESS, status: LABEL.chief, activity: ACTIVITY.chief, colFrom: 'you asked for more information and the chief has not replied yet', colHand: handCol };
      }
      return out;
    }
    // where it belongs once nothing is owed: evidence first, else Done as "Answered" (the question is closed; the effort's agent has the next move).
    // `nothingOwed` marks that bare case, which is what the answered-card archive rule looks for.
    const ev = deriveColumn(c, live);
    const d = ev || { col: 'done', status: finished ? 'Done' : ANSWERED_STATUS, from: finished ? 'every linked PR and ticket is finished' : 'nothing is owed on it' };
    const settled = { col: d.col, status: d.status || (d.col === STAGE.TODO ? PARKED_STATUS : c.status), from: d.from, nothingOwed: !ev && !finished };
    if (c.respond && !finished) {
      if (c.respond.kind !== 'answer') return out; // a newer comment: Responding stands
      return { ...out, col: STAGE.PROGRESS, status: LABEL.chief, activity: ACTIVITY.chief, colFrom: 'you answered and the chief has not replied yet', colHand: handCol, was: { col: settled.col, status: settled.status, from: `you answered and the chief replied; ${settled.from}` } };
    }
    const back = { ...out, ...(finished ? { stale: true } : {}), ...(settled.nothingOwed ? { nothingOwed: true } : {}), col: settled.col, status: settled.status, colFrom: `you answered and the chief replied; ${settled.from}`, colHand: handCol };
    delete back.activity; // the chief has replied: what is left is the evidence's own (an agent on its branch)
    if (d.activity) back.activity = d.activity;
    return back;
  });
}
