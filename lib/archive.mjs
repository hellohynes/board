// Archive: cards the user is not moving forward with. archive.json is { "version": 1, "cards": { "<card id>": { at, title } } }.
// Hiding a card never touches the card's own file, decisions.json, state.json, stream files, Jira or GitHub: only archive.json is written.
// Pure helpers plus the one writer (atomic, validated, last good kept as archive.json.bak), same style as replies.json.
import { readFileSync, writeFileSync, renameSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateAgainst } from './validate.mjs';

export function parseArchive(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { return { error: `archive.json is not valid JSON (${String(e.message).slice(0, 80)})` }; }
  const errs = validateAgainst(j, 'archiveFile');
  if (errs.length) return { error: 'archive.json does not match board.schema.json: ' + errs.slice(0, 3).join('; ') };
  return { cards: j.cards };
}
// Missing file is fine (nothing archived). A malformed one is an error the caller shows; the caller keeps the last good map.
export function loadArchive(file) {
  if (!existsSync(file)) return { cards: {} };
  try { return parseArchive(readFileSync(file, 'utf8')); } catch (e) { return { error: 'archive.json cannot be read: ' + e.message }; }
}

const ms = iso => { const t = Date.parse(iso); return Number.isNaN(t) ? 0 : t; };
// The newest thing that happened on a card: its own update time, the newest reply, the user's newest send.
export function activityAt(card) { return Math.max(ms(card.updatedAt), ms(card.lastReplyAt), ms(card.respond && card.respond.at)); }

// Marks archived cards with `archived: { at, newActivity, reason, by }` (by is 'user' unless an agent archived it). They stay in the list (the page hides them from the board and counts);
// a new event or reply never un-archives one, it only sets newActivity. Entries for cards that no longer exist are ignored.
export function applyArchive(cards, archive) {
  return cards.map(c => {
    const e = archive[c.id]; if (!e) return c;
    return { ...c, archived: { at: e.at, newActivity: activityAt(c) > ms(e.at), reason: e.reason || null, by: e.by || 'user' } };
  });
}

function writeAtomic(file, text) { const tmp = file + '.tmp-' + process.pid; writeFileSync(tmp, text); renameSync(tmp, file); }
// Archive (archived = true) or restore (false) one card. Returns { archived, at } or { error } and writes nothing on an error.
export function setArchived({ dir, id, title = '', archived, now = new Date() }) {
  id = String(id || '').trim();
  if (!id) return { error: 'card id missing' };
  if (id.length > 200) return { error: 'card id is too long' };
  const file = join(dir, 'archive.json');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let orig = null; try { orig = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return { error: 'archive.json cannot be read: ' + e.message }; }
    let cur = { version: 1, cards: {} };
    if (orig !== null) { const p = parseArchive(orig); if (p.error) return { error: `${p.error}; fix or remove it, nothing written` }; cur = { version: 1, cards: p.cards }; }
    const at = now.toISOString();
    if (archived) cur.cards[id] = cur.cards[id] || { at, title: String(title).slice(0, 200) }; else delete cur.cards[id];
    const out = JSON.stringify(cur, null, 2) + '\n';
    if (parseArchive(out).error) return { error: 'the result would not validate, nothing written' };
    let now2 = null; try { now2 = readFileSync(file, 'utf8'); } catch (e) { /* still missing */ }
    if (now2 !== orig) continue; // changed while we worked: start again from the new text
    if (orig !== null) copyFileSync(file, file + '.bak');
    writeAtomic(file, out);
    return { archived, at: archived ? cur.cards[id].at : null };
  }
  return { error: 'archive.json kept changing; try again' };
}
