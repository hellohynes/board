// An agent opens a new round on an existing decision card (board_ask, bin/ask.mjs): new questions are appended to the card's decision document
// (the database's copy in store mode, written first; decisions.json and decisions.prev.json are regenerated from it; the file itself in file mode),
// the card summary can be replaced, and the card goes back to Needs you because it has open questions again. Answered questions stay answered
// and stay in History (lib/rounds.mjs). Round 1 is the first send; every ask is the next round, kept as `round` at the top of decisions.json.
import { readFileSync, writeFileSync, renameSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadArchive } from './archive.mjs';
import { appendEvent, makeEvent, validateEvent } from './events.mjs';
import { docRow, ingestFolder, refreshCard } from './decisiondocs.mjs';
import { flushMirrors } from './mirrors.mjs';
import { appendEventToStore, appendReplyToStore } from './storewrites.mjs';
import { addEvent } from './db.mjs';
import { normalise } from './decisions.mjs';
import { secretIn } from './guard.mjs';

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CARD = /^decision:(\d{4}-\d{2}-\d{2})\/([^/\\]+)$/;
const ASKABLE = ['choice', 'multi', 'toggle', 'text']; // scale and rank cannot be answered on the board yet
const MAX_TEXT = 4000, MAX_QUESTIONS = 20;
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max = MAX_TEXT) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

// Callers (the MCP tool table and bin/ask.mjs) turn a short card code into the long id before this runs.
export function resolveCardId(id) { return String(id || '').trim(); }

// The SPEC summary contract: one bold lead line, then bullets that each start with a bold label. A long prose-only summary is refused.
export function checkSummary(summary) {
  if (typeof summary !== 'string' || !summary.trim()) return 'summary is empty';
  const lines = summary.trim().split('\n').map(l => l.trim()).filter(Boolean);
  const rule = 'a summary is one bold lead line (**Like this.**), then bullets that each start with a bold label (- **Label:** text; 3 to 6 is the norm, 6 at most); see SPEC.md "Authoring the summary"';
  if (!/^\*\*[^*].*\*\*[.!?]?$/.test(lines[0])) return `the summary does not start with a bold lead line: ${rule}`;
  const bullets = lines.slice(1);
  if (!bullets.length || !bullets.every(l => /^[-*] \*\*[^*]+\*\*/.test(l))) return `the summary after its lead line is not bullets that start with a bold label: ${rule}`;
  if (bullets.length > 6) return `the summary has ${bullets.length} bullets: ${rule}`;
  if (summary.length > 1500) return `the summary is ${summary.length} characters: ${rule}`;
  return null;
}

function checkOptions(q, where) {
  if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 8) return `${where}.options: needs 2 to 8 options`;
  const seen = new Set();
  for (const [i, o] of q.options.entries()) {
    if (!isObj(o) || !ID.test(String(o.id)) || !text(o.label)) return `${where}.options[${i}]: needs an id (lowercase kebab-case, 40 characters at most) and a label`;
    if (seen.has(o.id)) return `${where}.options[${i}]: duplicate option id "${o.id}"`;
    seen.add(o.id);
  }
  if (q.recommended !== undefined && !seen.has(q.recommended)) return `${where}.recommended: "${q.recommended}" is not one of the options`;
  return null;
}

// One new question -> { question } in the decisions.json shape (open), or { error }. Only known fields are kept.
export function checkQuestion(q, index, taken) {
  const where = `questions[${index}]`;
  if (!isObj(q)) return { error: `${where}: needs an object` };
  if (!ID.test(String(q.id))) return { error: `${where}.id: needs a lowercase kebab-case id of at most 40 characters` };
  if (taken.has(q.id)) return { error: `${where}.id: "${q.id}" is already used on this card; a new round needs new ids` };
  if (!text(q.title)) return { error: `${where}.title: needs text` };
  if (!text(q.question)) return { error: `${where}.question: needs text` };
  const type = q.type || 'choice';
  if (!ASKABLE.includes(type)) return { error: `${where}.type: "${String(type).slice(0, 20)}" cannot be answered on the board; use one of ${ASKABLE.join(', ')}` };
  const out = { id: q.id, title: q.title.trim(), question: q.question, type, status: 'open' };
  if (type === 'choice' || type === 'multi') {
    const bad = checkOptions(q, where); if (bad) return { error: bad };
    out.options = q.options.map(o => ({ id: o.id, label: o.label.trim(), ...(text(o.detail) ? { detail: o.detail } : {}), ...(Array.isArray(o.pros) && o.pros.length ? { pros: o.pros.map(String) } : {}), ...(Array.isArray(o.cons) && o.cons.length ? { cons: o.cons.map(String) } : {}) }));
    if (q.recommended !== undefined) out.recommended = q.recommended;
    if (type === 'multi') {
      const n = q.options.length, min = q.min ?? 1, max = q.max ?? n;
      if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > n || min > max) return { error: `${where}: min and max need whole numbers inside 1 to ${n}` };
      out.min = min; out.max = max;
    }
  } else if (q.options !== undefined) return { error: `${where}.options: not used by ${type} questions` };
  if (type === 'toggle' && q.detail !== undefined) { if (!text(q.detail)) return { error: `${where}.detail: needs text` }; out.detail = q.detail; }
  if (type === 'text') {
    if (q.maxLength !== undefined) { if (!Number.isInteger(q.maxLength) || q.maxLength < 1 || q.maxLength > MAX_TEXT) return { error: `${where}.maxLength: needs a whole number from 1 to ${MAX_TEXT}` }; out.maxLength = q.maxLength; }
    if (q.placeholder !== undefined) { if (!text(q.placeholder)) return { error: `${where}.placeholder: needs text` }; out.placeholder = q.placeholder; }
  }
  if (q.oneClick !== undefined) {
    if (typeof q.oneClick !== 'boolean') return { error: `${where}.oneClick: needs true or false` };
    if (q.oneClick && type !== 'choice') return { error: `${where}.oneClick: only a choice question can be answered with one click` };
    if (q.oneClick) out.oneClick = true;
  }
  if (type !== 'text' && q.note !== undefined && text(q.note)) out.note = q.note;
  normalise(out); // the same reader the board uses must accept it
  return { question: out };
}

const writeAtomic = (file, body) => { const tmp = file + '.tmp-' + process.pid; writeFileSync(tmp, body); renameSync(tmp, file); };
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

// The pure part of a new round: checks the card id and the questions against the parsed decisions.json and builds the next one.
// -> { error } or { next, round, added, superseded, stream, id, date, folder }. Nothing is read or written here.
export function planRound({ cardId, dj, summary, questions, replaceOpen = false, isArchived = () => false }) {
  const id = resolveCardId(cardId); // short-code call site
  const m = CARD.exec(id);
  if (!m || m[2].includes('..')) return { error: `${id || '(none)'} is not a decision card. board_ask opens a new round on a decision card (id like decision:2026-12-10/folder); other cards take a comment, or a new decision card.` };
  const [, date, folder] = m;
  if (folder.startsWith('_')) return { error: `${id} is in a closed or held folder, so it is not a card on the board` };
  if (isArchived(id)) return { error: `${id} is archived. The user restores a card on the board; ask them to if it should ask again.` };
  if (!isObj(dj) || !Array.isArray(dj.decisions)) return { error: `${date}/${folder}/decisions.json has no decisions list, so it is not a decision card` };
  if (!Array.isArray(questions) || !questions.length) return { error: 'questions is empty: a new round needs at least one question' };
  if (questions.length > MAX_QUESTIONS) return { error: `questions has ${questions.length} entries; a round holds at most ${MAX_QUESTIONS}` };
  if (summary !== undefined) { const bad = checkSummary(summary); if (bad) return { error: bad }; }

  const taken = new Set(dj.decisions.filter(isObj).map(d => d.id)), fresh = [];
  for (const [i, q] of questions.entries()) {
    const r = checkQuestion(q, i, taken);
    if (r.error) return r;
    taken.add(r.question.id); fresh.push(r.question);
  }
  const stillOpen = dj.decisions.filter(d => isObj(d) && d.status !== 'decided');
  if (fresh.some(q => q.oneClick) && (fresh.length > 1 || (stillOpen.length && !replaceOpen))) {
    return { error: 'a oneClick question must be the only open question on the card: send it alone, and set replaceOpen to true if other questions are still open' };
  }
  const secret = secretIn(JSON.stringify([summary, fresh])); if (secret) return { error: `the round contains ${secret}` };

  const next = { ...dj };
  let superseded = 0;
  next.decisions = dj.decisions.map(d => {
    if (!replaceOpen || !isObj(d) || d.status === 'decided') return d;
    superseded += 1; // marked decided with the answer "superseded"; History shows it under "Decided on the decision page"
    return { ...d, status: 'decided', answer: 'superseded' };
  }).concat(fresh);
  const round = (Number.isInteger(dj.round) && dj.round >= 1 ? dj.round : 1) + 1;
  next.round = round;
  if (summary !== undefined) next.summary = summary.trim();
  return { next, round, added: fresh.length, superseded, stream: typeof dj.stream === 'string' ? dj.stream : null, id, date, folder };
}

// The same state.json counts the decision page keeps: a stale "open: 0" would hide the card, so a new round keeps them true.
function nextState(stateText, next) {
  if (stateText == null) return null;
  try {
    const sj = JSON.parse(stateText), decided = next.decisions.filter(d => isObj(d) && d.status === 'decided').length;
    if (isObj(sj)) return JSON.stringify({ ...sj, decisions: { open: next.decisions.length - decided, decided, total: next.decisions.length }, updatedAt: new Date().toISOString() }, null, 2) + '\n';
  } catch (e) { /* the decisions list is the truth the board reads; an unreadable state.json is left as it is */ }
  return stateText;
}

// File mode (no store): validate, then write decisions.json (the previous file is kept beside it as decisions.prev.json).
// -> { error } and nothing written, or { round, added, superseded, stream, folder }.
export function openRound({ sessions, cardId, summary, questions, replaceOpen = false, isArchived = () => false }) {
  const id = resolveCardId(cardId), m = CARD.exec(id);
  if (!m || m[2].includes('..') || m[2].startsWith('_') || isArchived(id)) return planRound({ cardId, dj: null, summary, questions, replaceOpen, isArchived });
  const [, date, folder] = m;
  const dir = join(sessions, date, 'decisions', folder), file = join(dir, 'decisions.json');
  if (!existsSync(file)) return { error: `the decision folder for ${id} is missing (${date}/decisions/${folder}/decisions.json)` };
  let dj;
  try { dj = readJson(file); } catch (e) { return { error: `${date}/${folder}/decisions.json is not valid JSON, so nothing was written (${String(e.message).slice(0, 80)})` }; }
  const p = planRound({ cardId, dj, summary, questions, replaceOpen, isArchived });
  if (p.error) return p;
  copyFileSync(file, join(dir, 'decisions.prev.json'));
  writeAtomic(file, JSON.stringify(p.next, null, 2) + '\n');
  const sfile = join(dir, 'state.json');
  if (existsSync(sfile)) { const t = nextState(readFileSync(sfile, 'utf8'), p.next); if (t) writeAtomic(sfile, t); }
  return { round: p.round, added: p.added, superseded: p.superseded, stream: p.stream, id: p.id };
}

// Store mode: the database first. A folder an outside tool just wrote is ingested as input, then the round is added to the stored doc
// (the old doc becomes prev), the card is rebuilt and the files follow through the mirror. -> { error } or the same result as openRound.
export function openRoundInStore({ db, sessions, cardId, summary, questions, replaceOpen = false }) {
  const id = resolveCardId(cardId), m = CARD.exec(id);
  const isArchived = x => { const r = db.prepare('SELECT archived_at FROM tasks WHERE id = ?').get(x); return !!(r && r.archived_at); };
  if (!m || m[2].includes('..') || m[2].startsWith('_') || isArchived(id)) return planRound({ cardId, dj: null, summary, questions, replaceOpen, isArchived });
  const [, date, folder] = m;
  if (sessions) { const r = ingestFolder(db, sessions, date, folder); if (r.status === 'error') return { error: `${r.error}, so nothing was written` }; }
  const row = docRow(db, id);
  if (!row) return { error: `the decision folder for ${id} is missing (${date}/decisions/${folder}/decisions.json)` };
  const p = planRound({ cardId, dj: JSON.parse(row.doc), summary, questions, replaceOpen, isArchived });
  if (p.error) return p;
  const doc = JSON.stringify(p.next, null, 2) + '\n';
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE decision_docs SET prev = ?, doc = ?, state = ?, updated_at = ? WHERE task_id = ?').run(row.doc, doc, nextState(row.state, p.next), new Date().toISOString(), id);
    refreshCard(db, id);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* nothing open */ } throw e; }
  return { round: p.round, added: p.added, superseded: p.superseded, stream: p.stream, id: p.id };
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const roundFacts = r => `Agent opened round ${r.round}: ${plural(r.added, 'question')}${r.superseded ? `, replacing ${plural(r.superseded, 'open question')}` : ''}`;

// The tool behind board_ask and bin/ask.mjs: the write above plus one `card_round` event. -> { error } | { text }
// `rw` is the store connection (store mode) or null; `dir` is the board folder (events.jsonl and archive.json in file mode; the mirrors in store mode).
export function askOnCard({ dir, sessions, rw = null, store = false, args }) {
  const isArchived = id => {
    if (store) { const row = rw && rw.prepare('SELECT archived_at FROM tasks WHERE id = ?').get(id); return !!(row && row.archived_at); }
    const a = dir ? loadArchive(join(dir, 'archive.json')) : { cards: {} };
    return !!(a.cards && a.cards[id]);
  };
  const round = { sessions, cardId: args.cardId, summary: args.summary, questions: args.questions, replaceOpen: !!args.replaceOpen };
  const r = store && rw ? openRoundInStore({ db: rw, ...round }) : openRound({ ...round, isArchived });
  if (r.error) return r;
  const stream = r.stream || (store && rw ? ((rw.prepare('SELECT stream_id FROM tasks WHERE id = ?').get(r.id) || {}).stream_id || null) : null);
  const ev = makeEvent(r.id, 'card_round', roundFacts(r), stream ? { stream } : {});
  const errs = validateEvent(ev);
  let eventNote = '';
  if (errs.length) eventNote = ` (the timeline event was not written: ${errs.join('; ')})`;
  else if (store && rw) appendEventToStore(rw, ev, 'mcp');
  else if (dir) { const w = appendEvent(join(dir, 'events.jsonl'), ev); if (w.error) eventNote = ` (the timeline event was not written: ${w.error})`; else if (rw) addEvent(rw, { ...w.event, stream }, 'mcp'); }
  // A new round is the chief's answer to whatever the user sent last, so it counts as a reply: otherwise the card stays in Responding until a separate reply is written.
  if (store && rw) appendReplyToStore(rw, { id: r.id, text: `Opened a new round: ${roundFacts(r)}.`, sessions, source: 'ask.mjs' });
  if (store && rw && dir) flushMirrors(rw, { dir }); // the database has the round; decisions.json, decisions.prev.json and events.jsonl follow now
  return { ...r, text: `${r.id}: ${roundFacts(r)}. The card is back in Needs you with the new question${r.added === 1 ? '' : 's'} on top; earlier answers stay in History. The previous file is decisions.prev.json.${eventNote}` };
}
