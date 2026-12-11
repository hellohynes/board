// Unsent drafts (text and choices only), kept in localStorage as board.draft.<card>.<field>.
// An ES-module copy of app/src/drafts.cjs: the key format, the record { card, field, v, t } and the rules must stay identical so both boards share drafts.
// Keep the two in step (see the Drafts rows in PARITY.md).
import { ESC } from './escape.js';
const PREFIX = 'board.draft.', DAYS = 14;
export const CHAT = '@chat'; // chat drafts use the card slot, keyed per recipient
export const key = (card, field) => PREFIX + card + '.' + field;

// Only what a person typed or picked: empty answers and empty notes are not drafts.
export function compactDec(dec) {
  const out = {};
  Object.keys(dec || {}).forEach(id => {
    const d = dec[id] || {}, o = {};
    if (typeof d.pick === 'string' && d.pick) o.pick = d.pick;
    if (Array.isArray(d.picks) && d.picks.length) o.picks = d.picks.filter(x => typeof x === 'string');
    if (typeof d.text === 'string' && d.text.trim()) o.text = d.text;
    if (typeof d.note === 'string' && d.note.trim()) o.note = d.note;
    if (Object.keys(o).length) out[id] = o;
  });
  return out;
}
export const isEmpty = (field, v) => (field === 'dec' ? !Object.keys(compactDec(v)).length : typeof v !== 'string' || !v.trim());
const isValid = (field, v) => (field === 'dec' ? !!v && typeof v === 'object' && !Array.isArray(v) : typeof v === 'string');

// The saved decision answers that still fit the card as it is now: a pick or tick whose option is gone is dropped.
export function fitDec(dec, items) {
  const esc = id => id === ESC.none || id === ESC.other; // the board's own "None of these" and "Other" are always offered
  const out = {};
  (items || []).forEach(it => {
    const d = (dec || {})[it.id]; if (!d) return;
    const ids = (it.options || []).map(o => o.id), o = {};
    if (it.type === 'choice' && (ids.includes(d.pick) || esc(d.pick))) { o.pick = d.pick; if (d.pick === ESC.other && d.text) o.text = d.text; }
    else if (it.type === 'toggle' && (d.pick === 'true' || d.pick === 'false')) o.pick = d.pick;
    else if (it.type === 'multi' && d.picks) { o.picks = d.picks.filter(x => ids.includes(x) || esc(x)); if (o.picks.includes(ESC.other) && d.text) o.text = d.text; }
    else if (it.type === 'text' && d.text) o.text = d.text;
    if (it.type !== 'text' && d.note) o.note = d.note;
    if (Object.keys(o).length) out[it.id] = o;
  });
  return out;
}

// getStorage returns a Storage or throws (blocked). Every call below survives that and reports false or {}.
export function create(getStorage, now = Date.now) {
  const run = fn => { try { const s = getStorage(); if (!s) return false; fn(s); return true; } catch { return false; } };
  const records = s => { // [key, record] for every draft key; a key that does not parse is returned with record null
    const keys = [], out = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.indexOf(PREFIX) === 0) keys.push(k); }
    keys.forEach(k => { let r = null; try { r = JSON.parse(s.getItem(k)); } catch { r = null; } out.push([k, r]); });
    return out;
  };
  const live = r => r && typeof r.card === 'string' && typeof r.field === 'string' && typeof r.t === 'number' && isValid(r.field, r.v);
  return {
    // true when the draft is stored (or removed, for an empty value); false when storage is blocked
    save: (card, field, v) => run(s => {
      if (isEmpty(field, v)) s.removeItem(key(card, field));
      else s.setItem(key(card, field), JSON.stringify({ card, field, v: field === 'dec' ? compactDec(v) : v, t: now() }));
    }),
    // { card: { field: value } } for every draft that is valid and not older than 14 days; anything else is removed
    load() {
      const out = {};
      run(s => {
        records(s).forEach(([k, r]) => {
          if (!live(r) || now() - r.t >= DAYS * 864e5 || isEmpty(r.field, r.v)) { s.removeItem(k); return; }
          (out[r.card] = out[r.card] || {})[r.field] = r.v;
        });
      });
      return out;
    },
    // remove every stored draft of cards for which isLive(card) is false; returns those card ids. Chat drafts stay.
    prune(isLive) {
      const gone = {};
      run(s => { records(s).forEach(([k, r]) => { if (live(r) && r.card !== CHAT && !isLive(r.card)) { s.removeItem(k); gone[r.card] = 1; } }); });
      return Object.keys(gone);
    },
  };
}
