// Decision cards: every ~/notes/sessions/<date>/decisions/<folder>/ with an open decision becomes a card in "Waiting on you".
// Reads decisions.json and state.json (never writes them). Answers go to board-answers.json beside them.
import { readdirSync, readFileSync, writeFileSync, renameSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openQuestions, isOptionalTitle } from './questions.mjs';
import { snapshotLinks } from './plansnapshot.mjs';
import { handKind } from './placement.mjs';
import { writeFileAtomic } from './atomic.mjs';

export const CARD_PREFIX = 'decision:';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SUPPORTED = new Set(['choice', 'multi', 'toggle', 'text']); // the others are shown read-only
const MAX_NOTE = 4000;

function readJson(file) { return JSON.parse(readFileSync(file, 'utf8')); }
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const dirs = p => { try { return readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort(); } catch (e) { return []; } };

// decisions.json hint, then the board.json mapping (date/folder or folder), then a folder-name guess, else "other".
export function guessStream(date, folder, hint, streams, mapping = {}) {
  const ids = new Set(streams.map(s => s.id));
  for (const h of [hint, mapping[`${date}/${folder}`], mapping[folder]]) if (typeof h === 'string' && ids.has(h)) return h;
  const byLen = [...ids].sort((a, b) => b.length - a.length);
  for (const id of byLen) if (folder === id || folder.startsWith(id + '-')) return id;
  return 'other';
}

// Same value the decision page embeds as its content key (decision-surface render.mjs). It names the question set an answer was given for,
// so an answer to a question that was later asked again is never mistaken for the new one. Covers every decision in the file, decided or not.
export function contentKey(decisions) {
  const shape = decisions.map(d => [d.id, d.question, (d.options ?? []).map(o => [o.id, o.label]), ...(d.type && d.type !== 'choice' ? [d.type] : [])]);
  return createHash('sha256').update(JSON.stringify(['', shape])).digest('hex').slice(0, 12);
}

export function normalise(d) {
  const type = d.type || 'choice';
  const base = { id: d.id, title: d.title, question: d.question, type, supported: SUPPORTED.has(type) };
  if (d.options) base.options = d.options.map(o => ({ id: o.id, label: o.label, detail: o.detail || '', pros: o.pros || [], cons: o.cons || [] }));
  if (d.recommended) base.recommended = d.recommended;
  if (d.oneClick === true && type === 'choice') base.oneClick = true; // "here is a plan, go ahead?": the page shows the options as buttons that send at once (SPEC: One-click plans)
  if (type === 'multi') { base.min = d.min ?? 1; base.max = d.max ?? (d.options || []).length; }
  if (type === 'scale') { base.min = d.min ?? 1; base.max = d.max ?? 5; base.labels = d.labels || null; }
  if (type === 'toggle' && d.detail) base.detail = d.detail;
  if (type === 'text') { base.maxLength = d.maxLength ?? 4000; base.placeholder = d.placeholder || ''; }
  return base;
}

// The decision folder's files, read as they are: -> { dj, sj, docText, stateText, sends, mtime } | { skip } | { error }.
// `sends` is the raw `sends` list of board-answers.json (the entries the board wrote, one per send).
export function readFolderFiles(sessionsDir, date, folder) {
  const dir = join(sessionsDir, date, 'decisions', folder), where = `${date}/${folder}`;
  const file = join(dir, 'decisions.json');
  if (!existsSync(file)) return { skip: 'no decisions.json' };
  let docText, dj, sj = null, stateText = null;
  try { docText = readFileSync(file, 'utf8'); dj = JSON.parse(docText); } catch (e) { return { error: `${where}/decisions.json is not valid JSON (${String(e.message).slice(0, 80)})` }; }
  if (!isObj(dj) || !Array.isArray(dj.decisions) || typeof dj.title !== 'string') return { error: `${where}/decisions.json has no title and decisions list` };
  const sfile = join(dir, 'state.json');
  if (existsSync(sfile)) { try { stateText = readFileSync(sfile, 'utf8'); sj = JSON.parse(stateText); } catch (e) { return { error: `${where}/state.json is not valid JSON (${String(e.message).slice(0, 80)})` }; } }
  let sends = [];
  const afile = join(dir, 'board-answers.json');
  if (existsSync(afile)) { try { const a = readJson(afile); if (isObj(a) && Array.isArray(a.sends)) sends = a.sends.filter(isObj); } catch (e) { /* a broken answers file just means nothing shown as answered */ } }
  let mtime; try { mtime = statSync(file).mtime.toISOString(); } catch (e) { mtime = new Date().toISOString(); }
  return { dir, dj, sj, docText, stateText, sends, mtime };
}

// The card for one decision folder, from its parts (the parsed decisions.json, the parsed state.json or null, the raw sends): -> { card } | { skip }.
// A file mode scan builds the parts from the files; the store keeps them in decision_docs and builds the same card from there.
export function cardFromParts({ date, folder, dir, dj, sj = null, sends = [], updatedAt: fallbackAt }, ctx = {}) {
  const where = `${date}/${folder}`;
  const open = dj.decisions.filter(d => isObj(d) && d.status !== 'decided' && typeof d.id === 'string');
  // The decisions themselves say what is open; state.json's counts are only used to skip a folder the
  // decision page already reports as fully decided (the card's own `open` is never trusted).
  if (!open.length || (isObj(sj) && isObj(sj.decisions) && sj.decisions.open === 0)) return { skip: 'nothing open' };
  const items = open.map(normalise);
  // What the agent already recorded as decided on the page: the history lists them, since they are no longer open questions.
  const decidedItems = dj.decisions.filter(d => isObj(d) && d.status === 'decided' && typeof d.id === 'string').map(d => ({ ...normalise(d), answer: d.answer ?? null, note: typeof d.note === 'string' ? d.note : '' }));
  const forId = new Map(); const general = [];
  for (const b of Array.isArray(dj.blocks) ? dj.blocks : []) {
    if (!isObj(b) || !b.type) continue;
    if (b.for) { if (!forId.has(b.for)) forId.set(b.for, []); forId.get(b.for).push(b); } else general.push(b);
  }
  for (const it of items) it.blocks = forId.get(it.id) || [];
  // ctx.prior(cardId) is the card as last stored: a plan copied then stays on the card after its file is deleted.
  const prior = ctx.prior ? ctx.prior(CARD_PREFIX + where) : null;
  const snap = (blocks, old) => snapshotLinks(blocks, { dir, roots: ctx.roots, prior: old });
  const blocks = snap(general, prior && prior.decision && prior.decision.blocks);
  for (const it of items) { const old = prior && prior.decision && (prior.decision.items || []).find(x => x.id === it.id); it.blocks = snap(it.blocks, old && old.blocks); }
  let updatedAt = isObj(sj) && sj.updatedAt;
  if (!updatedAt || Number.isNaN(Date.parse(updatedAt))) updatedAt = fallbackAt || new Date().toISOString();
  const answered = sends.length ? { sends: sends.map(x => ({ recordId: x.recordId, at: x.at, key: typeof x.key === 'string' ? x.key : null, answers: Array.isArray(x.answers) ? x.answers : [], delivery: x.delivery || null,
      asked: Array.isArray(x.asked) ? x.asked.filter(i => typeof i === 'string') : null, shown: isObj(x.shown) ? x.shown : null,
      files: (Array.isArray(x.files) ? x.files : []).map(f => ({ name: f.name, size: f.size, type: f.type, url: `/inbox/${encodeURIComponent(x.recordId)}/${encodeURIComponent(f.name)}` })) })) } : null;
  const stream = guessStream(date, folder, dj.stream, ctx.streams || [], ctx.mapping);
  const decision = {
    date, folder, dir, key: contentKey(dj.decisions.filter(isObj)),
    questionIds: dj.decisions.filter(d => isObj(d) && typeof d.id === 'string').map(d => d.id),
    decidedIds: dj.decisions.filter(d => isObj(d) && d.status === 'decided' && typeof d.id === 'string').map(d => d.id),
    optionalIds: dj.decisions.filter(d => isObj(d) && d.status !== 'decided' && typeof d.id === 'string' && ((d.id === 'notes' && (d.type || 'choice') === 'text') || isOptionalTitle(d.title))).map(d => d.id),
    total: dj.decisions.filter(isObj).length, decided: dj.decisions.filter(d => isObj(d) && d.status === 'decided').length,
    summary: dj.summary || '', blocks, items, decidedItems, answered,
  };
  // What is actually open (never the stored `open`), and the first required one is the card's ask.
  const oq = openQuestions(decision);
  decision.open = oq.required;
  const need = items.find(i => i.id === oq.required[0]);
  return {
    card: {
      id: CARD_PREFIX + where, auto: 'decision', col: 'blocked', status: 'Needs decision', title: dj.title, stream, ref: '', branch: '', prs: [],
      need: need ? need.title : '', updatedAt, terminal: null, comments: [], drawer: { summary: dj.summary || '' },
      decision,
    },
  };
}

// One folder -> { card } | { skip } | { error }.
export function readFolder(sessionsDir, date, folder, ctx = {}) {
  const f = readFolderFiles(sessionsDir, date, folder);
  if (f.skip || f.error) return f;
  return cardFromParts({ date, folder, dir: f.dir, dj: f.dj, sj: f.sj, sends: f.sends, updatedAt: f.mtime }, ctx);
}

// Scans every date folder. Folders starting with "_" (_closed, _held) are ignored.
export function scanDecisions(sessionsDir, ctx = {}) {
  const cards = [], errors = [];
  for (const date of dirs(sessionsDir)) {
    if (!DATE.test(date)) continue;
    for (const folder of dirs(join(sessionsDir, date, 'decisions'))) {
      if (folder.startsWith('_')) continue;
      const r = readFolder(sessionsDir, date, folder, ctx);
      if (r.card) cards.push(r.card); else if (r.error) errors.push(r.error);
    }
  }
  cards.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return { cards, errors };
}

// The board adds two answers to every choice and multi-select at display time (never stored in decisions.json): "None of these / I don't get this" and "Other".
// The agent gets { id, escape: 'none' | 'other', text } with no option or options, and text is always `None of these` (with `: <note>` when the user wrote one) or `Other: <text>`.
export const ESCAPE = { none: 'None of these', other: 'Other' };
export const escapeText = (kind, free) => (kind === 'none' ? ESCAPE.none + (free ? ': ' + free : '') : `${ESCAPE.other}: ${free}`);

// Checks the answers the page sent against the card's open decisions. Returns { answers } with clean values, or { error }.
export function validateAnswers(card, raw) {
  if (!Array.isArray(raw) || !raw.length) return { error: 'no answers' };
  const byId = new Map(card.decision.items.map(i => [i.id, i])), seen = new Set(), out = [];
  for (const a of raw) {
    if (!isObj(a)) return { error: 'bad answer' };
    const d = byId.get(a.id);
    if (!d) return { error: `unknown decision "${String(a.id).slice(0, 40)}"` };
    if (seen.has(d.id)) return { error: `two answers for "${d.id}"` };
    seen.add(d.id);
    if (!d.supported) return { error: `"${d.id}" is a ${d.type} decision; answer it in a comment` };
    const note = a.note == null ? '' : String(a.note).trim();
    if (note.length > MAX_NOTE) return { error: `note for "${d.id}" is over ${MAX_NOTE} characters` };
    const one = { id: d.id };
    if (a.escape !== undefined) { // the board's own "None of these" and "Other" (see escapeText); only choices and multi-selects offer them
      if (!['none', 'other'].includes(a.escape) || !['choice', 'multi'].includes(d.type)) return { error: `"${d.id}" has no "${String(a.escape).slice(0, 20)}" answer` };
      const free = a.escape === 'other' ? (typeof a.text === 'string' ? a.text.trim() : '') : note;
      if (a.escape === 'other' && !free) return { error: `write your answer for "${d.id}"` };
      if (free.length > MAX_NOTE) return { error: `answer for "${d.id}" is over ${MAX_NOTE} characters` };
      out.push({ id: d.id, escape: a.escape, text: escapeText(a.escape, free) });
      continue;
    }
    // A note with nothing picked: delivered as { id, note }, and the question stays open. Text questions have no note, so they still need their text.
    if (note && d.type !== 'text' && ['option', 'options', 'value', 'text'].every(k => a[k] === undefined)) { out.push({ id: d.id, note }); continue; }
    if (d.type === 'choice') {
      if (typeof a.option !== 'string' || !d.options.some(o => o.id === a.option)) return { error: `pick one of the options for "${d.id}"` };
      one.option = a.option;
    } else if (d.type === 'multi') {
      const list = Array.isArray(a.options) ? [...new Set(a.options.map(String))] : null;
      if (!list || list.some(x => !d.options.some(o => o.id === x))) return { error: `unknown option for "${d.id}"` };
      if (list.length < d.min || list.length > d.max) return { error: `pick ${d.min} to ${d.max} for "${d.id}"` };
      one.options = d.options.map(o => o.id).filter(x => list.includes(x));
    } else if (d.type === 'toggle') {
      if (typeof a.value !== 'boolean') return { error: `choose on or off for "${d.id}"` };
      one.value = a.value;
    } else if (d.type === 'text') {
      const t = typeof a.text === 'string' ? a.text.trim() : '';
      if (!t) return { error: `write an answer for "${d.id}"` };
      if (t.length > d.maxLength) return { error: `answer for "${d.id}" is over ${d.maxLength} characters` };
      one.text = t;
    }
    if (note && d.type !== 'text') one.note = note;
    out.push(one);
  }
  return { answers: out };
}

// What the user saw when sending: the question ids on the card, and each answered question's title and answer text. History reads it when a later render of
// decisions.json dropped or replaced the question, so an old answer and its note never lose their question.
export function sendContext(card, answers) {
  const byId = new Map(card.decision.items.map(i => [i.id, i])), shown = {};
  for (const a of answers) { const it = byId.get(a.id); shown[a.id] = { title: it ? it.title : a.id, text: answerText(it, a) }; }
  return { asked: card.decision.questionIds || card.decision.items.map(i => i.id), shown };
}
// The readable form of one answer: an option label, the labels of a multi, Yes/No, or the text.
export function answerText(item, a) {
  if (!a) return '';
  if (a.escape) return a.text || ESCAPE[a.escape] || '';
  const lab = id => { const o = ((item && item.options) || []).find(x => x.id === id); return o ? o.label : id; };
  if (a.option != null) return lab(a.option);
  if (Array.isArray(a.options)) return a.options.map(lab).join(', ');
  if (typeof a.value === 'boolean') return a.value ? 'Yes' : 'No';
  return typeof a.text === 'string' ? a.text : '';
}

// board-answers.json beside decisions.json: one entry per send, oldest first. Never touches decisions.json or state.json.
export function writeBoardAnswers(card, send) {
  const file = join(card.decision.dir, 'board-answers.json');
  let cur = { version: 1, card: `${card.decision.date}/${card.decision.folder}`, title: card.title, sends: [] };
  if (existsSync(file)) { try { const j = readJson(file); if (isObj(j) && Array.isArray(j.sends)) cur = { ...cur, ...j, sends: j.sends }; } catch (e) { /* start a fresh file; the inbox keeps every send */ } }
  const i = cur.sends.findIndex(s => s.recordId === send.recordId);
  if (i >= 0) cur.sends[i] = { ...cur.sends[i], ...send }; else cur.sends.push(send);
  writeFileAtomic(file, JSON.stringify(cur, null, 1) + '\n');
  return file;
}

// A hand-written Waiting card that clearly is the same thing as an auto decision card is hidden: its id is the folder name, or the folder name starts with it.
export function hiddenHandCards(handCards, autoCards) {
  const folders = autoCards.map(c => c.decision.folder);
  return new Set(handCards.filter(c => handKind(c) === 'waiting' && !c.pin && folders.some(f => f === c.id || f.startsWith(c.id + '-'))).map(c => c.id));
}
