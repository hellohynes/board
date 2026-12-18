// "Responding": a card is Responding when the user's newest comment (or decision answer) on it is newer than the newest reply on it.
// Replies live in two places: a hand card's `comments` in board.json, and replies.json (keyed by card id) for every other card.
// Everything here is pure except loadReplies / appendReply, which are the only file access (atomic writes, validated, last good kept).
import { readFileSync, writeFileSync, renameSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseBoard, validateAgainst } from './validate.mjs';
import { fileNameFor } from './cardfiles.mjs';
import { STAGE, LABEL, ACTIVITY } from './placement.mjs';

export const CHIEF_WHO = 'Chief of staff';
export const MAX_REPLY = 20000;
const ms = iso => { const t = Date.parse(iso); return Number.isNaN(t) ? NaN : t; };

// ---- replies.json: { "version": 1, "replies": { "<card id>": [ { who, at, text } ] } }
export function parseReplies(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { return { error: `replies.json is not valid JSON (${String(e.message).slice(0, 80)})` }; }
  const errs = validateAgainst(j, 'repliesFile');
  if (errs.length) return { error: 'replies.json does not match board.schema.json: ' + errs.slice(0, 3).join('; ') };
  return { replies: j.replies };
}
// Missing file is fine (no replies yet). A malformed one is an error the caller shows; the caller keeps the last good map.
export function loadReplies(file) {
  if (!existsSync(file)) return { replies: {} };
  try { return parseReplies(readFileSync(file, 'utf8')); } catch (e) { return { error: 'replies.json cannot be read: ' + e.message }; }
}

// Cards' threads: the card's own comments (board.json) plus its replies.json entries.
export function mergeReplies(cards, replies) {
  return cards.map(c => (replies[c.id] && replies[c.id].length ? { ...c, comments: [...(c.comments || []), ...replies[c.id]] } : c));
}

// The newest reply on a card: any comment that is not the user's own, with a parseable time (hand-typed "Today 16:50" ones cannot be ordered, so they are ignored).
export function lastReply(card) {
  let best = NaN, who = '';
  for (const m of card.comments || []) { const t = ms(m.at); if (m.who !== 'You' && !Number.isNaN(t) && !(t <= best)) { best = t; who = m.who; } }
  return Number.isNaN(best) ? null : { at: new Date(best).toISOString(), ms: best, who };
}

// Everything the user sent about a card: comment records and decision answers that were not refused by the terminal, plus the answers on disk.
export function userSends(card, records) {
  const out = [];
  for (const r of records) {
    if (!r.card || r.card.id !== card.id || !(['comment', 'answer'].includes(r.kind) || (r.kind === 'chat' && r.effort))) continue; // a New effort chat carries its own card; a plain chat never counts
    if (r.delivery && r.delivery.status === 'failed') continue; // never reached the chief: the thread says "Not delivered", the card is not waiting on a reply
    const t = ms(r.at); if (Number.isNaN(t)) continue;
    out.push({ ms: t, at: r.at, kind: r.kind, id: r.id, text: r.kind === 'answer' && !r.text ? 'Answers sent' : r.text || '' });
  }
  const sends = card.decision && card.decision.answered ? card.decision.answered.sends : [];
  for (const s of sends) {
    if (s.delivery && s.delivery.status === 'failed') continue;
    const t = ms(s.at); if (!Number.isNaN(t) && !out.some(o => o.id === s.recordId)) out.push({ ms: t, at: s.at, kind: 'answer', id: s.recordId, text: 'Answers sent' });
  }
  return out.sort((a, b) => a.ms - b.ms);
}

// -> { at, kind, text, id } when the newest send is newer than the newest reply, else null.
export function deriveResponding(card, records) {
  const sends = userSends(card, records); if (!sends.length) return null;
  const last = sends[sends.length - 1], reply = lastReply(card);
  if (reply && reply.ms >= last.ms) return null;
  return { at: last.at, kind: last.kind, id: last.id, text: String(last.text).slice(0, 400) };
}

// Marks every card: `respond` (the chip and text), `lastReplyAt` (for the "new reply" dot) and, unless pinned, moves it to In Progress with the label Chief replying
// and the activity chief-replying. `was` keeps the column, label and reason it would have had, so the drawer can say where it goes back to.
export function applyResponding(cards, records) {
  return cards.map(c => {
    const rp = lastReply(c), r = deriveResponding(c, records);
    const base = rp ? { ...c, lastReplyAt: rp.at } : c;
    if (!r) return base;
    if (c.pin) return { ...base, respond: r };
    return { ...base, respond: r, col: STAGE.PROGRESS, status: LABEL.chief, activity: ACTIVITY.chief, was: { col: c.col, status: c.status, from: c.colFrom || '' },
      colFrom: `your ${r.kind === 'answer' ? 'answers' : 'comment'} on this card ${r.kind === 'answer' ? 'have' : 'has'} no reply yet` };
  });
}

// ---- reply.mjs core ------------------------------------------------------------------------------------------------
function readText(file) { try { return readFileSync(file, 'utf8'); } catch (e) { return null; } }
function writeAtomic(file, text) { const tmp = file + '.tmp-' + process.pid; writeFileSync(tmp, text); renameSync(tmp, file); }
function knownAuto(dir, sessions, id) {
  if (/^agent:t[0-9a-z]+$/i.test(id)) return 'agent card';
  if (/^chat:[a-z0-9][\w-]{0,63}$/i.test(id)) return 'chat'; // replies to "New chat" messages (chat:chief, chat:<stream id>)
  if (existsSync(join(dir, 'cards', fileNameFor(id)))) return 'card file';
  const m = /^decision:(\d{4}-\d{2}-\d{2})\/([^/\\]+)$/.exec(id);
  if (m && !m[2].startsWith('_') && existsSync(join(sessions, m[1], 'decisions', m[2]))) return 'decision card';
  if (existsSync(join(dir, 'inbox'))) for (const f of readdirSync(join(dir, 'inbox'))) { if (!f.endsWith('.json')) continue; const t = readText(join(dir, 'inbox', f)); if (t && t.includes(JSON.stringify(id).slice(1, -1))) { try { const j = JSON.parse(t); if (j.card && j.card.id === id) return 'card from the inbox'; } catch (e) { /* skip */ } } }
  return null;
}

// The text rules of a reply, shared by the file writer and the store writer: the same errors, word for word.
export function normalizeReply(id, text) {
  id = String(id || '').trim(); text = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!id) return { error: 'card id missing' };
  if (!text) return { error: 'reply text is empty' };
  if (text.length > MAX_REPLY) return { error: `reply is over ${MAX_REPLY} characters` };
  // A long reply with no paragraph break, list or heading reads as a wall of text on the board.
  if (text.length > 450 && !/\n[ \t]*\n/.test(text) && !/^[ \t]*([-*]|\d+[.)])[ \t]/m.test(text) && !/^#{1,6}[ \t]/m.test(text)) return { error: 'reply is one block of text: write it as structured markdown (a bold one-line answer first, then short bullets or numbered steps, a blank line between parts) and send it again' };
  return { id, text };
}

// Appends { who, at, text } for a card. Hand card (id in board.json) -> board.json comments; anything else -> replies.json.
// Never writes an invalid or unreadable file: a bad board.json or replies.json stops the reply with a message and is left as it is.
export function appendReply({ dir, sessions, id, text, who = CHIEF_WHO, now = new Date() }) {
  const v = normalizeReply(id, text); if (v.error) return v;
  id = v.id; text = v.text;
  const reply = { who, at: now.toISOString(), text };
  const boardFile = join(dir, 'board.json');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const orig = readText(boardFile);
    if (orig === null) return { error: 'board.json cannot be read' };
    const parsed = parseBoard(orig);
    if (parsed.error) return { error: `board.json is not valid, nothing written: ${parsed.error}` };
    const card = parsed.board.cards.find(c => c.id === id);
    if (card) {
      card.comments = [...(card.comments || []), reply];
      const out = JSON.stringify(parsed.board, null, 2) + (orig.endsWith('\n') ? '\n' : ''); // same layout as the chief's file: a reply adds only its own lines
      const check = parseBoard(out); if (check.error) return { error: 'the result would not validate, nothing written: ' + check.error };
      if (readText(boardFile) !== orig) continue; // the chief edited board.json while we worked: start again from the new text
      copyFileSync(boardFile, boardFile + '.bak'); // last good board
      writeAtomic(boardFile, out);
      return { where: 'board.json', reply, kind: 'hand card' };
    }
    const kind = knownAuto(dir, sessions, id);
    if (!kind) return { error: `no card "${id}": use the id shown in the drawer or in the inbox record` };
    const rfile = join(dir, 'replies.json'), rorig = readText(rfile);
    let cur = { version: 1, replies: {} };
    if (rorig !== null) { const p = parseReplies(rorig); if (p.error) return { error: `${p.error}; fix or remove it, nothing written` }; cur = { version: 1, replies: p.replies }; }
    cur.replies[id] = [...(cur.replies[id] || []), reply];
    const out = JSON.stringify(cur, null, 2) + '\n';
    if (parseReplies(out).error) return { error: 'the result would not validate, nothing written' };
    if (readText(rfile) !== rorig) continue;
    if (rorig !== null) copyFileSync(rfile, rfile + '.bak');
    writeAtomic(rfile, out);
    return { where: 'replies.json', reply, kind };
  }
  return { error: 'board.json kept changing; try again' };
}
