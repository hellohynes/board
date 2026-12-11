// Rounds of a decision card. The open questions are the main form (a question that arrived after the user's last send goes first);
// everything already sent is a read-only history, one group per send, newest first. Pure: the server attaches the result as decision.rounds.
//
// A new round arrives one of two ways. The agent re-renders decisions.json: new ids show up as open questions on top, answered ones stay in
// History (their title and answer come from the send itself when the file no longer has them). Or the agent opens a separate round card (r2):
// supersede.mjs resolves the older card, and the new card starts with its own questions and an empty history.
import { isNoteOnly, latestAnswers, openQuestions } from './questions.mjs';
import { answerText } from './decisions.mjs';

const at = s => Date.parse(s && s.at) || 0;
const failed = s => !!(s && s.delivery && s.delivery.status === 'failed');

// The same send can reach us twice: the answers file written beside the decision page, and the inbox record. The file entry (it has the files) wins.
function dedupe(sends) {
  const seen = new Set(), out = [];
  for (const s of sends) {
    const k = s.recordId || `${s.at}|${JSON.stringify(s.answers)}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(s);
  }
  return out;
}

// -> { open: [ids, fresh first, optional last], fresh: [ids asked after the newest send that listed what it asked], current: {id: {text, note, at}}, history: [group] }
export function buildRounds(decision = {}) {
  const items = decision.items || [], decided = decision.decidedItems || [];
  const itemOf = id => items.find(i => i.id === id) || decided.find(i => i.id === id) || null;
  const oq = openQuestions(decision);
  const sends = dedupe((((decision.answered && decision.answered.sends) || []).filter(s => s && !failed(s) && s.counts !== false))
    .map((s, i) => ({ s, i })).sort((a, b) => (at(b.s) - at(a.s)) || (a.i - b.i)).map(x => x.s));

  // fresh: open questions the newest "asked"-carrying send did not know about. Sends from before that field existed give no signal.
  const asked = (sends.find(s => Array.isArray(s.asked)) || {}).asked;
  const fresh = asked ? oq.required.filter(id => !asked.includes(id)) : [];
  const open = [...fresh, ...oq.required.filter(id => !fresh.includes(id)), ...oq.optional];

  // latestAnswers may hold the inbox copy of a send rather than the file copy, so match by value, newest send first.
  const latest = latestAnswers(decision), current = {}, same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const history = sends.map((s, n) => ({
    id: s.recordId || `send-${n}`, at: s.at || null, files: s.files || [],
    answers: (s.answers || []).filter(a => a && typeof a.id === 'string').map(a => {
      const it = itemOf(a.id), snap = (s.shown && s.shown[a.id]) || {};
      const row = { id: a.id, title: (it && it.title) || snap.title || a.id, type: (it && it.type) || (a.text != null && !a.escape ? 'text' : 'choice'), text: it ? answerText(it, a) : (snap.text || answerText(null, a)), note: a.escape ? '' : (a.note || ''), escape: a.escape || null,
        askable: !!items.find(i => i.id === a.id && i.supported) };
      row.noteOnly = isNoteOnly(a); // a note on a question that stayed open: neither the current answer nor a replaced one
      row.current = !row.noteOnly && !current[a.id] && same(latest.get(a.id), a);
      row.replaced = !row.noteOnly && !row.current && latest.has(a.id);
      if (row.current) current[a.id] = { text: row.text, note: row.note, at: s.at || null };
      return row;
    }),
  }));
  // What the page already decided and no send covers (the agent merged answers into decisions.json, or the answer predates the board).
  const sentIds = new Set(history.flatMap(g => g.answers.map(a => a.id)));
  const page = decided.filter(d => !sentIds.has(d.id)).map(d => ({ id: d.id, title: d.title, type: d.type, text: answerText(d, pageAnswer(d)), note: d.note || '', escape: null, askable: false, current: false, replaced: false }));
  if (page.length) history.push({ id: 'page', at: null, files: [], page: true, answers: page });
  return { open, fresh, current, history };
}

// decisions.json stores the answer in its own shape: an option id, a list, a boolean or text.
function pageAnswer(d) {
  const v = d.answer;
  return Array.isArray(v) ? { options: v } : typeof v === 'boolean' ? { value: v } : d.type === 'text' ? { text: v } : { option: v };
}
