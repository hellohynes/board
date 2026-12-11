// Rounds of a decision card, client side: which questions the form shows now, the "n of m answered" count over them, and the answers it sends.
// The server decides what is open and lists the history (lib/rounds.mjs, card.decision.rounds); this adds what only the page knows: questions the user
// reopened with "Change this answer", and drafts typed for a question that is otherwise answered (kept through a reload).
import { count } from './progress.js';
import { escapeOf, isEscape, offersEscape } from './escape.js';

// reopened / drafted: { questionId: true }. A reopened question goes first, then the server's order (a question asked after your last send comes first).
export function formItems(decision, { reopened = {}, drafted = {} } = {}) {
  const items = decision.items || [], byId = new Map(items.map(i => [i.id, i]));
  const open = (decision.rounds && decision.rounds.open) || decision.open || [];
  const back = items.filter(it => it.supported && (reopened[it.id] || drafted[it.id]) && !open.includes(it.id)).map(it => it.id);
  return [...back, ...open].map(id => byId.get(id)).filter(Boolean);
}

// "n of m answered" over the questions in the form only; an answered question that left for History is not counted.
export const countOpen = (items, drafts, optionalIds) => count(items, drafts, optionalIds, {});

// A note on a question with nothing picked: { id, note } and nothing else. Delivered to the agent; the question stays open (same rule as lib/questions.mjs).
export const isNoteOnly = a => !!a && typeof a.note === 'string' && a.note !== '' && ['escape', 'option', 'options', 'value', 'text'].every(k => a[k] === undefined);

// What a send holds, whatever is filled in. `draftOf(id)` reads one question's { pick, picks, text, note }. Nothing is required: a question with a pick sends its answer,
// one with only a note sends { id, note }, one with neither sends nothing. A half-finished pick (a multi outside its range, "Other" without its text) is not sent:
// it stays in the form and is listed in `unfinished`. The order is the order of the form.
export function readAnswers(items, draftOf) {
  const answers = [], unfinished = [];
  items.forEach(it => {
    if (!it.supported) return;
    const d = draftOf(it.id), a = { id: it.id };
    const note = (it.type === 'text' ? '' : d.note || '').trim();
    const esc = escapeOf(it.type === 'choice' ? d.pick : it.type === 'multi' ? (d.picks || []).find(isEscape) : null);
    if (esc && offersEscape(it)) {
      if (esc === 'none') { a.escape = 'none'; if (note) a.note = note; answers.push(a); }
      else if (d.text.trim()) { a.escape = 'other'; a.text = d.text.trim(); answers.push(a); }
      else unfinished.push(it.id);
      return;
    }
    if (it.type === 'choice' || it.type === 'toggle') { if (d.pick) { if (it.type === 'choice') a.option = d.pick; else a.value = d.pick === 'true'; } }
    else if (it.type === 'multi') { const picks = it.options.map(o => o.id).filter(id => d.picks.includes(id)); if (picks.length) a.options = picks; }
    else if (it.type === 'text') { if (d.text.trim()) a.text = d.text.trim(); }
    const has = a.option != null || a.value != null || a.options || a.text;
    if (it.type === 'multi' && a.options && (a.options.length < it.min || a.options.length > it.max)) { unfinished.push(it.id); if (note) answers.push({ id: it.id, note }); }
    else if (has) { if (note) a.note = note; answers.push(a); }
    else if (note) answers.push({ id: it.id, note });
  });
  return { answers, unfinished };
}

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
// The line beside Send answers: what the send holds right now. A note on an open question and the card-level notes box count as notes; "None of these" counts as an answer
// but leaves its question open. openIds: the card's open question ids; optionalIds: the notes question.
export function describeSend(rd, openIds, optionalIds = []) {
  let nAnswers = 0, nNotes = 0;
  const covered = new Set();
  rd.answers.forEach(a => {
    if (isNoteOnly(a) || (optionalIds.includes(a.id) && a.text !== undefined && !a.escape)) { nNotes += 1; return; }
    nAnswers += 1;
    if (a.escape !== 'none') covered.add(a.id);
  });
  const open = (openIds || []).filter(id => !optionalIds.includes(id) && !covered.has(id)).length;
  const sends = [nAnswers && plural(nAnswers, 'answer'), nNotes && plural(nNotes, 'note')].filter(Boolean).join(' and ');
  const tail = [open && `${plural(open, 'question')} ${open === 1 ? 'stays' : 'stay'} open`, rd.unfinished.length && `${plural(rd.unfinished.length, 'unfinished pick')} not sent`].filter(Boolean);
  return { empty: !sends, text: [sends || 'Nothing to send yet', ...(sends ? tail : [])].join('; ') };
}
