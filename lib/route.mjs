// Which chief of staff a card's answers and comments go to. Two chiefs: the Dialpad chief (the default) and the Ada chief.
// Pure: the caller passes the streams, the hc parent map (address -> parent address) and both chief addresses.
export const DIALPAD_LABEL = 'the chief of staff';
export const ADA_LABEL = 'the Ada chief of staff';

const isAdaStream = s => !!s && [s.id, s.slug].some(k => typeof k === 'string' && k.startsWith('ada-'));

// True when the terminal, or any terminal above it, is the Ada chief. The walk is bounded so a parent loop cannot hang it.
export function underChief(address, parents, chiefAddress) {
  const seen = new Set();
  for (let a = address; a && !seen.has(a) && seen.size < 20; a = parents && parents[a]) { if (a === chiefAddress) return true; seen.add(a); }
  return false;
}

// Other evidence for cards in no stream (PR sweep cards, hand cards): an ada- name, an Ada repo or Ada ticket means Ada; any other repo or ticket key means Dialpad.
const adaEvidence = c => /^(decision:[\d-]+\/)?ada-/.test(String(c.id)) || /^LOOP-/.test(c.ref || '') || (c.prs || []).some(p => /^AdaSupport\//i.test(p.repo || ''));
const dialpadEvidence = c => /^[A-Z]+-\d+/.test(c.ref || '') || (c.prs || []).some(p => /^(dialpad|hellohynes)\//i.test(p.repo || ''));

// -> { owner: 'ada' | 'dialpad' | 'unknown', target, label, note }
// Order: an ada-* stream, then the card's own terminal under the Ada chief (agent and lead cards), then any other known stream means Dialpad.
// A card with no stream and no terminal evidence is "unknown": it goes to the Dialpad chief as before and says so.
export function routeFor(card, { streams = [], parents = {}, chief, adaChief }) {
  const stream = streams.find(s => s.id === card.stream);
  const ada = { owner: 'ada', target: adaChief, label: ADA_LABEL, note: 'Goes to the Ada chief of staff.' };
  if (isAdaStream(stream) || (typeof card.stream === 'string' && card.stream.startsWith('ada-'))) return ada;
  if (card.terminal && underChief(card.terminal, parents, adaChief)) return ada;
  if (adaEvidence(card)) return ada;
  if ((stream && stream.id !== 'other') || dialpadEvidence(card)) return { owner: 'dialpad', target: chief, label: DIALPAD_LABEL, note: 'Goes to the chief of staff.' };
  return { owner: 'unknown', target: chief, label: DIALPAD_LABEL, note: 'Owner unknown, so this goes to the chief of staff.' };
}

// A terminal is at its prompt when it is live and its app is not mid-turn or waiting on a dialog. A terminal that reports no status (a plain shell) counts as at its prompt; hc send still refuses one holding a draft.
export function atPrompt(term) {
  if (!term || term.state !== 'live') return false;
  const st = term.status && (term.status.state || term.status);
  return !['working', 'blocked'].includes(st);
}
