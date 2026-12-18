// New effort (4178's header button): a chat to a chief of staff that also opens its own card, so the chief's replies (reply.mjs <card id>) have somewhere to show.
// The card is an ordinary cards/<id>.json file; nothing else about the board changes. Pure helpers plus one file write.
import { existsSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileNameFor } from './cardfiles.mjs';
import { validateAgainst } from './validate.mjs';
import { upsertTask } from './storewrites.mjs';

export const EFFORT_STREAM = 'other';
export const EFFORT_STREAM_NAME = 'Other';
const MAX_TITLE = 80;

// The first non-empty line, markdown marks and runs of space removed, cut at a word boundary when it is over 80 characters.
export function effortTitle(text) {
  const line = String(text || '').split(/\r\n|\r|\n/).map(l => l.replace(/^[\s>#*_`-]+/, '').replace(/\s+/g, ' ').trim()).find(Boolean) || 'New effort';
  if (line.length <= MAX_TITLE) return line;
  const cut = line.slice(0, MAX_TITLE - 1), sp = cut.lastIndexOf(' ');
  return (sp > 40 ? cut.slice(0, sp) : cut).replace(/[\s.,;:!?-]+$/, '') + '…';
}

// effort-<date>-<time>-<words of the title>; an Ada effort starts "ada-effort-" so every later comment on the card routes to the Ada chief (route.mjs: an ada- id is Ada evidence).
// Unique against the card files on disk and the ids the caller already knows (board.json cards). Always a valid slug.
export function effortCardId({ title, ada, now = new Date(), cardsDir, taken = () => false }) {
  const d = now.toISOString().replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-'); // 20261203-153012
  const words = String(title).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
  const base = `${ada ? 'ada-' : ''}effort-${d}${words ? '-' + words : ''}`;
  let id = base;
  for (let i = 2; taken(id) || (cardsDir && existsSync(join(cardsDir, fileNameFor(id)))); i += 1) id = `${base}-${i}`;
  return id;
}

// The new card: Idle (the board shows it as Responding until the chief replies), stream Other, the user's message as the first comment.
// Attachments live in the inbox record; they are listed as links in that first comment, because a card comment is text only.
export function effortCard({ id, title, record, now = new Date() }) {
  const files = (record.files || []).map(f => `[${f.name}](/inbox/${encodeURIComponent(record.id)}/${encodeURIComponent(f.name)})`);
  const text = [String(record.text || '').trim(), files.length ? 'Attachments: ' + files.join(', ') : ''].filter(Boolean).join('\n\n') || title;
  return {
    id, col: 'todo', title, stream: EFFORT_STREAM, status: 'Parked', updatedAt: now.toISOString(),
    drawer: { waitingOn: `A reply from ${record.to && record.to.id === 'ada-chief' ? 'the Ada chief of staff' : 'the chief of staff'}.` },
    comments: [{ who: 'You', at: record.at, text }],
  };
}

// Writes the card once: cards/<id>.json normally, or a tasks row when the store is the write path (`db`).
// A retry after a failed delivery, or a restart, finds it and leaves it. Returns { created } or { error }; never throws,
// because the send itself is already saved and a card problem must not turn a delivered message into a failure.
export function writeEffortCard({ dir, id, title, record, now = new Date(), db = null }) {
  try {
    const file = join(dir, fileNameFor(id));
    if (db ? db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(id) : existsSync(file)) return { created: false };
    const card = effortCard({ id, title, record, now });
    const errs = validateAgainst(card, 'card');
    if (errs.length) return { error: 'the new card does not match the schema: ' + errs[0] };
    if (db) { upsertTask(db, card, { source: 'effort' }); return { created: true, stored: true }; }
    const tmp = file + '.tmp-' + process.pid;
    writeFileSync(tmp, JSON.stringify(card, null, 2) + '\n'); renameSync(tmp, file);
    return { created: true, file };
  } catch (e) { return { error: e.message }; }
}
