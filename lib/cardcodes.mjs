// Short card codes: "C-" plus 4 characters (5 or 6 when a shorter one is taken). A code comes from a hash of the card id, so the same id
// always gets the same code with no lookup, and the card_codes table keeps it forever: a code that was handed out never changes.
// resolveCardRef is the one place that turns "a card id or a code" into the card id; every entry point (CLI, MCP, HTTP) calls it.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';

// 31 characters: A-Z and 2-9 without 0, O, 1, I and L, which read as each other.
export const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const MIN_LEN = 4;
const MAX_LEN = 16; // a sha-256 digest has 32 bytes; 16 characters is far past any collision chain
const CODE_RE = /^C-[A-HJKMNP-Z2-9]{4,16}$/;

// The code for an id at a given length. Longer codes extend the shorter one, so a lengthened code still starts like the first try.
export function hashCode(id, len = MIN_LEN) {
  const digest = createHash('sha256').update(String(id)).digest();
  let out = '';
  for (let i = 0; i < len; i += 1) out += ALPHABET[digest[i] % ALPHABET.length];
  return 'C-' + out;
}

// Looks like a code (any case). Says nothing about whether the code exists.
export const looksLikeCode = ref => CODE_RE.test(String(ref || '').trim().toUpperCase());
const normalize = ref => String(ref || '').trim().toUpperCase();

// The stored code for a card, made on first sight: the hash at 4 characters, or longer for the later card when that one is taken.
export function codeFor(db, id) {
  const have = db.prepare('SELECT code FROM card_codes WHERE card_id = ?').get(String(id));
  if (have) return have.code;
  const taken = db.prepare('SELECT 1 FROM card_codes WHERE code = ?');
  for (let len = MIN_LEN; len <= MAX_LEN; len += 1) {
    const code = hashCode(id, len);
    if (taken.get(code)) continue;
    const r = db.prepare('INSERT OR IGNORE INTO card_codes (code, card_id, created_at) VALUES (?, ?, ?)').run(code, String(id), new Date().toISOString());
    if (r.changes) return code;
  }
  throw new Error('no free card code for ' + id);
}

// Codes for many ids in one transaction; unseen ids are given a code.
export function codesFor(db, ids) {
  const out = new Map();
  db.exec('BEGIN');
  try { for (const id of ids) out.set(id, codeFor(db, id)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  return out;
}

// A cache over codeFor for a long-running process: each id is looked up (or given a code) once. withCodes adds `code` to every card of a board.
export function codeBook(db) {
  const seen = new Map();
  const book = {
    code: id => { if (!seen.has(id)) seen.set(id, codeFor(db, id)); return seen.get(id); },
    withCodes(board) {
      if (!board || !Array.isArray(board.cards)) return board;
      const fresh = board.cards.map(c => c.id).filter(id => !seen.has(id));
      if (fresh.length) for (const [id, code] of codesFor(db, fresh)) seen.set(id, code);
      return { ...board, cards: board.cards.map(c => ({ ...c, code: seen.get(c.id) })) };
    },
  };
  return book;
}

// -> { id } for a card id or a known code, { error } for a code nobody has. A long id is passed through unchecked: whether
// the card exists is the caller's business (an event can name a card the board has not built yet). isId lets a caller say that a
// code-shaped string is in fact a real id, so an id always beats a code.
export function resolveCardRef(db, ref, { isId = null } = {}) {
  const raw = String(ref ?? '').trim();
  if (!raw) return { error: 'no card id or code given' };
  if (!looksLikeCode(raw) || (isId && isId(raw))) return { id: raw };
  let row = null;
  try { row = db && db.prepare('SELECT card_id FROM card_codes WHERE code = ?').get(normalize(raw)); } catch { /* an older store without the table: no code is known */ }
  return row ? { id: row.card_id, code: normalize(raw) } : { error: `no card has the code ${normalize(raw)}` };
}

// The same for a command line: opens the store read-only, only when the ref looks like a code.
export function resolveCardRefAt(dbFile, ref) {
  const raw = String(ref ?? '').trim();
  if (!looksLikeCode(raw)) return resolveCardRef(null, raw);
  if (!dbFile || !existsSync(dbFile)) return { error: `no card has the code ${normalize(raw)} (no board database at ${dbFile})` };
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try { return resolveCardRef(db, raw); } finally { db.close(); }
}

// The tool arguments that name a card, by tool. callTool resolves them all through resolveCardRef before the tool runs.
export const CARD_REF_ARGS = {
  board_task: 'id', board_events: 'task', board_event: 'card', board_reply: 'id',
  board_archive_card: 'cardId', board_restore_card: 'cardId', board_hold_card: 'cardId', board_resume_card: 'cardId', board_ask: 'cardId',
};
export function resolveToolArgs(db, tool, args) {
  const field = CARD_REF_ARGS[tool];
  if (!field || args[field] === undefined || args[field] === null || args[field] === '') return { args };
  const r = resolveCardRef(db, args[field]);
  return r.error ? { error: r.error } : { args: { ...args, [field]: r.id } };
}
