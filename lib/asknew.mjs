// One call to ask the user something: board_ask (MCP) and bin/ask-new.mjs. Without a card it creates a decision card (database first, decisions.json
// follows through the mirror, visible at once); with a card it opens a new round on it (lib/ask.mjs, replace-open by default).
// The input is forgiving where a guess is safe (ids from labels, a default detail, the first option recommended, a text question when there are no
// options) and strict, with the exact fix, where a guess would change what the user is asked.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { askOnCard, checkSummary } from './ask.mjs';
import { createDecisionDoc, docRow } from './decisiondocs.mjs';
import { CARD_PREFIX } from './decisions.mjs';
import { flushMirrors } from './mirrors.mjs';
import { addEvent } from './db.mjs';
import { runOp } from './ops.mjs';
import { resolveEffort, survivorOf } from './matches.mjs';
import { codeFor } from './cardcodes.mjs';
import { secretIn } from './guard.mjs';

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_QUESTIONS = 20, MAX_QUESTION = 4000, MAX_TITLE = 120;
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v.trim() : '');
const oneLine = (v, max) => str(v).replace(/\s+/g, ' ').slice(0, max);

export const slug = (s, fallback = 'item') => {
  const t = String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  return t || fallback;
};
// base, then base-2, base-3 ... (kept inside 40 characters), recorded in `used`.
function unique(base, used) {
  let id = base;
  for (let n = 2; used.has(id); n += 1) { const tail = `-${n}`; id = base.slice(0, 40 - tail.length).replace(/-+$/g, '') + tail; }
  used.add(id);
  return id;
}
// A title from the question: its first line without markdown marks, cut at a word at 80 characters.
function titleFrom(question) {
  const line = str(question).split('\n').find(l => l.trim()) || '';
  const plain = line.replace(/[*_`#>]/g, '').replace(/^\s*[-\d.]+\s+/, '').trim();
  if (plain.length <= 80) return plain;
  const cut = plain.slice(0, 80), at = cut.lastIndexOf(' ');
  return (at > 40 ? cut.slice(0, at) : cut) + '…';
}

// One option: a string is a label; an object has a label (id and detail optional).
function optionOf(o, i, where, used) {
  const raw = typeof o === 'string' ? { label: o } : o;
  if (!isObj(raw)) return { error: `${where}.options[${i}]: give a label as a string, or an object like {"label": "Keep it"}` };
  const label = str(raw.label ?? raw.title);
  if (!label) return { error: `${where}.options[${i}]: needs a label (the words on the button); write the option as "Label" or {"label": "Label", "detail": "what choosing it means"}` };
  const explicit = str(raw.id);
  const id = explicit && ID.test(explicit) ? (used.add(explicit), explicit) : unique(slug(explicit || label, `option-${i + 1}`), used); // a repeated explicit id is left for the card check to refuse
  const detail = str(raw.detail ?? raw.description) || `Choose ${label.length > 60 ? label.slice(0, 57) + '…' : label}.`;
  return { option: { id, label, detail, ...(Array.isArray(raw.pros) ? { pros: raw.pros } : {}), ...(Array.isArray(raw.cons) ? { cons: raw.cons } : {}) } };
}

// The question list -> { questions, notes } | { error }. `taken` holds ids already on the card (a round) so a derived id never collides.
export function normalizeQuestions(list, taken = new Set()) {
  if (!Array.isArray(list) || !list.length) return { error: 'questions: give at least one, as {"title": "...", "question": "context the user needs to answer", "options": ["A", "B"]}; leave options out for a free-text question' };
  if (list.length > MAX_QUESTIONS) return { error: `questions: ${list.length} given, at most ${MAX_QUESTIONS} per round; split them over two asks` };
  const notes = [], used = new Set(taken);
  // Explicit, valid ids are reserved first so a derived id never takes one the caller named later in the list.
  for (const q of list) if (isObj(q) && ID.test(str(q.id)) && !taken.has(str(q.id))) used.add(str(q.id));
  const out = [];
  for (const [i, item] of list.entries()) {
    const where = `questions[${i}]`;
    const q = typeof item === 'string' ? { question: item } : item;
    if (!isObj(q)) return { error: `${where}: give a question as a string, or an object like {"title": "...", "question": "..."}` };
    const question = str(q.question) || str(q.title);
    if (!question) return { error: `${where}: needs a "question": the text the user reads, with the context to answer it without opening anything else` };
    if (question.length > MAX_QUESTION) return { error: `${where}.question: ${question.length} characters, at most ${MAX_QUESTION}; shorten it, or link a file for the detail` };
    const title = oneLine(q.title, MAX_TITLE) || titleFrom(question);
    const hasOptions = Array.isArray(q.options) && q.options.length > 0;
    const type = str(q.type) || (hasOptions ? 'choice' : 'text');
    const out1 = { title, question, type };
    const given = str(q.id);
    let id;
    if (given && taken.has(given)) id = given; // checkQuestion refuses it with the card's own message: an explicit id that is already used is a mistake to fix, not to hide
    else if (given && ID.test(given)) id = given;
    else { id = unique(slug(given || title, `question-${i + 1}`), used); if (given) notes.push(`${where}.id "${given}" is not kebab-case; used "${id}"`); }
    out1.id = id;
    if (type === 'choice' || type === 'multi') {
      if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 8) return { error: `${where}.options: ${Array.isArray(q.options) ? q.options.length : 0} given; a ${type} question needs 2 to 8 options (["A", "B"]). For a free-text answer leave options out` };
      const seen = new Set(), options = [];
      for (const [j, o] of q.options.entries()) { const r = optionOf(o, j, where, seen); if (r.error) return r; options.push(r.option); }
      out1.options = options;
      if (q.recommended !== undefined && q.recommended !== null && q.recommended !== '') {
        const want = String(q.recommended).trim().toLowerCase();
        const hit = options.find(o => o.id === want) || options.find(o => o.label.toLowerCase() === want) || (/^\d+$/.test(want) ? options[Number(want) - 1] : null);
        if (!hit) return { error: `${where}.recommended: "${String(q.recommended).slice(0, 40)}" matches none of the options (${options.map(o => `"${o.label}"`).join(', ')}); give an option label, or leave it out to recommend the first` };
        out1.recommended = hit.id;
      } else if (type === 'choice') out1.recommended = options[0].id;
      if (type === 'multi') { if (q.min !== undefined) out1.min = q.min; if (q.max !== undefined) out1.max = q.max; }
    } else if (q.options !== undefined && !(Array.isArray(q.options) && !q.options.length)) {
      return { error: `${where}.options: a ${type} question takes no options; drop them, or set "type" to "choice"` };
    }
    for (const k of ['oneClick', 'detail', 'maxLength', 'placeholder', 'note']) if (q[k] !== undefined) out1[k] = q[k];
    out.push(out1);
  }
  return { questions: out, notes };
}

// The ids already on a card (a round must not reuse them).
function existingIds(rw, sessions, cardId) {
  let doc = null;
  try {
    const row = rw && docRow(rw, cardId);
    if (row) doc = JSON.parse(row.doc);
    else { const m = /^decision:(\d{4}-\d{2}-\d{2})\/([^/\\]+)$/.exec(cardId); if (m && sessions) doc = JSON.parse(readFileSync(join(sessions, m[1], 'decisions', m[2], 'decisions.json'), 'utf8')); }
  } catch { /* no readable document: askOnCard says so */ }
  return new Set(((doc && doc.decisions) || []).map(d => d && d.id).filter(Boolean));
}

// The effort a new card is placed on: an id, alias or short code -> { id, stream, title } | { error } listing the efforts that can take it.
function placeEffort(rw, ref) {
  const open = rw.prepare("SELECT id, title FROM efforts WHERE merged_into IS NULL AND state IN ('open', 'parked') ORDER BY title").all();
  const list = () => open.slice(0, 60).map(e => `${e.id} (${e.title.slice(0, 50)})`).join(', ') + (open.length > 60 ? `, and ${open.length - 60} more` : '');
  const raw = oneLine(ref, 120), found = resolveEffort(rw, raw);
  const id = found && survivorOf(rw, 'efforts', found), row = id && rw.prepare('SELECT id, title, stream_id, state FROM efforts WHERE id = ?').get(id);
  if (!row) return { error: `no effort "${raw.slice(0, 60)}"; use an effort id or code, or leave effort out. Efforts: ${list()}` };
  if (!['open', 'parked'].includes(row.state)) return { error: `effort ${row.id} is ${row.state}, so a new card there would not show; restore it first, or use one of: ${list()}` };
  return { id: row.id, stream: row.stream_id || null, title: row.title };
}

const SUMMARY_EXAMPLE = 'for example "**Two questions wait on you.**\\n- **Why now:** the reason.\\n- **Cost:** the effort."';
const link = id => `${(process.env.BOARD_URL || 'http://127.0.0.1:4177').replace(/\/+$/, '')}/#card=${encodeURIComponent(id)}`;

// The whole call. `args`: { title?, stream?, summary?, source?, questions, card?, replaceOpen? }.
// -> { ok: true, id, code, link, created, text } | { ok: false, error }.
export function askNew({ rw, dir = null, sessions, store = true, args = {}, now = new Date() }) {
  if (!isObj(args)) return { ok: false, error: 'give an object: { title, summary, questions: [...] }' };
  if (!sessions) return { ok: false, error: 'the sessions folder is not configured' };
  const cardId = str(args.card ?? args.cardId);
  const summary = typeof args.summary === 'string' ? args.summary.trim() : '';
  if (summary) { const bad = checkSummary(summary); if (bad) return { ok: false, error: `${bad}; ${SUMMARY_EXAMPLE}` }; }
  const secret = secretIn(JSON.stringify([args.title, summary, args.questions])); if (secret) return { ok: false, error: `the request contains ${secret}; remove it` };

  if (cardId) { // a new round on an existing card
    if (str(args.effort)) return { ok: false, error: 'effort is for a new card; this round goes on a card that already has its place. Leave effort out, or leave card out to create a new card' };
    const norm = normalizeQuestions(args.questions, existingIds(rw, sessions, cardId));
    if (norm.error) return { ok: false, error: norm.error };
    const r = askOnCard({ dir, sessions, rw, store, args: { cardId, summary: summary || undefined, questions: norm.questions, replaceOpen: args.replaceOpen === undefined ? !!str(args.card) : !!args.replaceOpen } });
    if (r.error) return { ok: false, error: r.error };
    const code = rw ? codeFor(rw, r.id) : null;
    return { ok: true, id: r.id, code, link: link(r.id), created: false, text: `${r.text}${norm.notes.length ? `\nAdjusted: ${norm.notes.join('; ')}.` : ''}\ncard ${r.id}${code ? ` (${code})` : ''}\n${link(r.id)}` };
  }

  if (!rw || !store) return { ok: false, error: 'a new card needs the SQLite store (this board is reading files); pass card to open a round on an existing one' };
  const norm = normalizeQuestions(args.questions);
  if (norm.error) return { ok: false, error: norm.error };
  const placed = str(args.effort) ? placeEffort(rw, args.effort) : null;
  if (placed && placed.error) return { ok: false, error: placed.error };
  const title = oneLine(args.title, MAX_TITLE) || norm.questions[0].title;
  const streams = rw.prepare('SELECT id FROM streams').all().map(s => s.id);
  const stream = oneLine(args.stream, 80) || (placed && placed.stream) || '';
  if (stream && !streams.includes(stream)) return { ok: false, error: `stream "${stream}" is not a board stream; use one of: ${streams.join(', ')}, or leave stream out` };
  const date = now.toISOString().slice(0, 10), base = slug(title, 'ask').slice(0, 48).replace(/-+$/g, '');
  let folder = base;
  for (let n = 2; rw.prepare('SELECT 1 FROM decision_docs WHERE task_id = ?').get(`${CARD_PREFIX}${date}/${folder}`) || rw.prepare('SELECT 1 FROM tasks WHERE id = ?').get(`${CARD_PREFIX}${date}/${folder}`); n += 1) folder = `${base}-${n}`;
  const noSummary = !summary;
  const doc = {
    version: 1, title, summary: summary || `**${title.replace(/\*/g, '')}**`, ...(stream ? { stream } : {}), ...(oneLine(args.source, 200) ? { source: oneLine(args.source, 200) } : {}), round: 1,
    decisions: norm.questions.map(q => ({ ...q, status: 'open' })),
  };
  const made = createDecisionDoc(rw, { sessions, date, folder, doc, now });
  if (made.error) return { ok: false, error: made.error };
  if (placed) { // the card joins the effort as a question item through the operations layer, like a proposal does
    const put = runOp(rw, { op: 'add_item', actorKind: 'agent', actor: 'agent', now, args: { effort: placed.id, kind: 'question', title, item: made.id } });
    if (!put.ok) return { ok: false, error: `the card ${made.id} was created but could not be placed on ${placed.id}: ${put.error}` };
  }
  addEvent(rw, { at: now.toISOString(), card: made.id, stream: stream || null, kind: 'agent', refs: placed ? { effort: placed.id } : {}, facts: `Asked: ${title}${doc.source ? ` (${doc.source})` : ''}` }, 'mcp');
  if (dir) flushMirrors(rw, { dir, kinds: ['decision:' + made.id], force: true });
  const code = codeFor(rw, made.id);
  const n = norm.questions.length;
  const notes = [...norm.notes, ...(placed ? [] : ['no effort given, so the card waits on the Unassigned list; pass effort to place it']), ...(noSummary ? ['no summary given, so the card shows only its title; add one next time (a bold lead line, then bullets)'] : [])];
  return { ok: true, id: made.id, code, link: link(made.id), created: true, text: `created ${made.id} (${code})${placed ? ` on effort ${placed.id}` : ''}: ${n} question${n === 1 ? '' : 's'} waiting on the user${notes.length ? `\nNote: ${notes.join('; ')}.` : ''}\n${link(made.id)}` };
}
