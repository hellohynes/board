import { ESC, isEscape } from './escape.js';

// The "n of m answered" count of a decision form. Same rule as the 4177 page (app/src/progress.cjs).

// Same rule the submit uses (readDecision in forms.js): a question counts when the form would send an answer for it.
// draft is one question's { pick, picks, text } as the form holds it.
export function isAnswered(it, draft) {
  const d = draft || {};
  if (!it || !it.supported) return false; // the board cannot send an answer to this type
  if (it.type === 'choice' && d.pick === ESC.other) return typeof d.text === 'string' && d.text.trim() !== ''; // "Other" needs its text; "None of these" stands alone
  if (it.type === 'multi' && (d.picks || []).some(isEscape)) return (d.picks || []).includes(ESC.none) || (typeof d.text === 'string' && d.text.trim() !== '');
  if (it.type === 'choice' || it.type === 'toggle') return typeof d.pick === 'string' && d.pick !== '';
  if (it.type === 'multi') { const n = (d.picks || []).length; return n > 0 && n >= it.min && n <= it.max; } // an out-of-range pick is an error on send, not an answer
  if (it.type === 'text') return typeof d.text === 'string' && d.text.trim() !== '';
  return false;
}

// m counts every question of the form except the optional free text (the general notes); n counts those answered.
// A question is answered when the form would send an answer for it now, or when an answer for it was already sent for this version of the card (sentIds: { questionId: true }).
// A question the board cannot answer stays in m, so the numbers match the card's own "n/m answered". Optional questions are still marked in `done` for the jump links.
export function count(items, drafts, optionalIds, sentIds) {
  let n = 0, m = 0;
  const done = {};
  (items || []).forEach(it => {
    const ok = isAnswered(it, (drafts || {})[it.id]) || !!(sentIds || {})[it.id];
    done[it.id] = ok;
    if ((optionalIds || []).includes(it.id)) return;
    m += 1; if (ok) n += 1;
  });
  return { n, m, done };
}
