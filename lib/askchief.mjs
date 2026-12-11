// "Ask the chief about this card": the one line the board types into the chief's terminal. It is not a comment on the card, so it
// carries no reply command; the conversation happens in the chief's terminal.
import { oneLine } from './hc.mjs';

const clip = (s, n) => { const t = oneLine(s, n + 1); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

// The first line of the card's own summary: the scribe's status line, else the drawer's summary or "what changed".
export function summaryLine(card) {
  const d = card.drawer || {};
  const text = [card.line, d.summary, d.changed].find(x => typeof x === 'string' && x.trim()) || '';
  return clip(text.replace(/^\s*TL;?DR:?\s*/i, '').split(/\r?\n/).find(l => l.trim()) || '', 200).replace(/[.\s]+$/, '');
}

// events: the card's newest events, newest last, each { at, kind, facts }.
export function buildAskMessage({ card, code, url, events = [] }) {
  const sum = summaryLine(card);
  const last = events.slice(-3).map(e => clip(`${String(e.at || '').slice(0, 10)} ${e.kind}: ${e.facts}`.trim(), 140));
  return oneLine(`re: card ${code} "${clip(card.title, 160)}" (${clip(card.status || card.col || 'no status', 60)}).`
    + (sum ? ` ${sum}.` : '')
    + (last.length ? ` Last ${last.length} timeline line${last.length === 1 ? '' : 's'}: ${last.join(' | ')}.` : '')
    + ` Link: ${url}. Joshua wants to ask about this card.`, 1500);
}
