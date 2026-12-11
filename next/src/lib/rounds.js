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

// The answers the server expects, in the order of the form. `draftOf(id)` reads one question's { pick, picks, text, note }.
export function readAnswers(items, draftOf) {
  const errors = [], answers = [];
  items.forEach(it => {
    if (!it.supported) return;
    const d = draftOf(it.id), a = { id: it.id };
    const note = it.type === 'text' ? '' : d.note || '';
    const esc = escapeOf(it.type === 'choice' ? d.pick : it.type === 'multi' ? (d.picks || []).find(isEscape) : null);
    if (esc && offersEscape(it)) {
      if (esc === 'other') { if (d.text.trim()) { a.escape = 'other'; a.text = d.text.trim(); } else { errors.push('Write your answer for "' + it.title + '" or pick another option.'); return; } }
      else { a.escape = 'none'; if (note.trim()) a.note = note.trim(); }
      answers.push(a); return;
    }
    if (it.type === 'choice' || it.type === 'toggle') { if (d.pick) { if (it.type === 'choice') a.option = d.pick; else a.value = d.pick === 'true'; } }
    else if (it.type === 'multi') { const picks = it.options.map(o => o.id).filter(id => d.picks.includes(id)); if (picks.length) a.options = picks; }
    else if (it.type === 'text') { if (d.text.trim()) a.text = d.text.trim(); }
    const has = a.option != null || a.value != null || a.options || a.text;
    if (it.type === 'multi' && a.options && (a.options.length < it.min || a.options.length > it.max)) errors.push('Pick ' + (it.min === it.max ? it.min : it.min + ' to ' + it.max) + ' for "' + it.title + '".');
    else if (!has && note.trim()) errors.push('Pick an answer for "' + it.title + '" or clear its note.');
    else if (has) { if (note.trim() && it.type !== 'text') a.note = note.trim(); answers.push(a); }
  });
  return { errors, answers };
}
