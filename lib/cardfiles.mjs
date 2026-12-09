// cards/<slug>.json: one card per file, same shape as a board.json card. A file wins over a board.json card with the same id.
// A malformed file never removes its card: the last good version stays and the error goes to the banner. A deleted file removes the card.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { validateAgainst } from './validate.mjs';

export const fileNameFor = id => String(id).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) + '.json';
// The card schema's id is a slug, so only slug ids can live in cards/. Derived cards (decision:<date>/<folder>, agent:t1jm) cannot.
// A non-string is never an id: String(null) is "null", a valid slug, and an event with no card used to reach the scribe as a card called null.
export const isCardFileId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(id);

function checkCard(c) {
  const errs = validateAgainst(c, 'card');
  if (!errs.length && !c.updatedAt && !c.age) errs.push('needs updatedAt or age');
  return errs;
}
// prev: Map(file -> last good card). Returns { cards: Map(file -> card), errors: [] }.
export function loadCardFiles(dir, prev = new Map()) {
  const cards = new Map(), errors = [], seen = new Map();
  if (!existsSync(dir)) return { cards, errors };
  let names = []; try { names = readdirSync(dir).filter(f => f.endsWith('.json')).sort(); } catch (e) { return { cards: prev, errors: ['cards/ cannot be read: ' + e.message] }; }
  for (const f of names) {
    let c, bad = null;
    try { c = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch (e) { bad = 'is not valid JSON'; }
    if (!bad) { const errs = checkCard(c); if (errs.length) bad = 'does not match the card schema: ' + errs[0]; }
    if (bad) { errors.push(`cards/${f} ${bad}${prev.has(f) ? ' (showing the last good version)' : ''}`); if (prev.has(f)) cards.set(f, prev.get(f)); continue; }
    if (seen.has(c.id)) { errors.push(`cards/${f} repeats the id "${c.id}" of cards/${seen.get(c.id)} (ignored)`); continue; }
    seen.set(c.id, f); cards.set(f, c);
  }
  return { cards, errors };
}
const sameMsg = (a, b) => a.who === b.who && a.at === b.at && a.text === b.text;
// File cards replace hand cards with the same id (the hand card's own comments are kept); file-only cards are added at the end.
export function mergeCardFiles(handCards, fileCards) {
  const byId = new Map(fileCards.map(c => [c.id, c])), used = new Set();
  const out = handCards.map(h => {
    const f = byId.get(h.id); if (!f) return h;
    used.add(h.id);
    const extra = (h.comments || []).filter(m => !(f.comments || []).some(x => sameMsg(x, m)));
    return extra.length ? { ...f, comments: [...(f.comments || []), ...extra] } : f;
  });
  for (const f of fileCards) if (!used.has(f.id)) out.push(f);
  return out;
}
