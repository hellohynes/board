// The send side of a one-click plan card: the click goes out at once through the same queue as Send answers (upload, post, delivery status, Retry).
// The server delivers a send in the same request, so there is nothing left to retract after a click: the notice offers "Change this answer" instead of Undo,
// for UNDO_MS, which moves the question back into the form like the History link does.
import { reactive } from 'vue';
import { queue, reopenQuestion, uid } from './forms.js';
import { UNDO_MS } from './oneclick.js';

export const oneClickUi = reactive({ sent: {} }); // card id -> { id: question id, label, at }
const timers = {};

export function sendOneClick(card, item, answer, label) {
  queue({ clientId: uid(), kind: 'answer', cardId: card.id, option: null, answers: [answer], text: '', files: [], at: new Date().toISOString(), status: 'sending' });
  oneClickUi.sent[card.id] = { id: item.id, label, at: Date.now() };
  clearTimeout(timers[card.id]);
  timers[card.id] = setTimeout(() => { delete oneClickUi.sent[card.id]; delete timers[card.id]; }, UNDO_MS);
}
// "Change this answer" in the notice: the question comes back with its buttons and the notice goes.
export function changeSentAnswer(card) {
  const s = oneClickUi.sent[card.id];
  clearTimeout(timers[card.id]); delete timers[card.id]; delete oneClickUi.sent[card.id];
  if (s) reopenQuestion(card, s.id);
}
