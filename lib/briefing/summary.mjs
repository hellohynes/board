// The facts the written summary may use, the prompt, and what an answer must pass before it is stored (CONTRACT: cards drive everything).
// Code supplies every number, name, day and card; the model only proposes words. Nothing here calls a model, a network or the database
// (a callback says whether a card exists), so each rule runs in a plain test.
import { createHash } from 'node:crypto';
import { JIRA_KEY } from '../guard.mjs';
import { dayLabel, localDate, localTime, ms, weekdayName } from './util.mjs';
import { plainTitle } from './language.mjs';

export const MAX_WAITING = 8, MAX_EVENTS = 5;
export const LIMITS = { headline: 110, summary: 260, variants: 3 };

const DAY = 864e5;
const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
// A ticket key never reaches the model, so it cannot copy one into a sentence (the card scribe does the same).
const clean = (title, max) => oneLine(plainTitle(String(title || '').replace(new RegExp(JIRA_KEY.source, 'g'), ''), max).replace(/[()]\s*[()]/g, '').replace(/\s*[:,-]\s*$/, ''));
const kindOfTask = t => (String(t.id).startsWith('decision:') ? 'decision' : t.review ? 'review' : 'task');
// An event kind in plain words, so the model reads what happened and does not guess at a bare "pr" or "agent".
export const EVENT_WORDS = { pr: 'pull request update', note: 'note added', agent: 'agent update', ticket: 'ticket update', done: 'marked done', blocked: 'marked blocked', decision: 'decision noted', card_round: 'new round', card_opened: 'opened', card_resolved: 'resolved', card_answered: 'answered', card_needs_info: 'needs more information', branch_stage: 'branch moved' };
const whenOf = (at, now) => { const d = now - ms(at); return d < DAY ? 'today' : d < 2 * DAY ? 'yesterday' : 'earlier'; };

// ctx: the briefing context (lib/briefing/context.mjs). cardEvents: [{ at, kind, card }] newest first, from the events table.
// -> { hash, facts, handles, text } (inputFromFacts below).
export function summaryInput(ctx, { cardEvents = [] } = {}) {
  const efforts = (ctx.state && ctx.state.efforts) || [];
  const all = new Map(), waiting = [];
  for (const e of efforts) for (const t of e.tasks || []) {
    if (!t || !t.id || t.archived) continue;
    all.set(t.id, { title: clean(t.title, 70), effort: e.name || '' });
    if (t.stage === 'Blocked' && t.status !== 'Blocked' && !waiting.some(w => w.id === t.id)) waiting.push({ id: t.id, title: clean(t.title, 70), effort: e.name || '', kind: kindOfTask(t) });
  }
  const total = waiting.length;
  const shown = waiting.slice(0, MAX_WAITING);
  const handles = new Map(); // card id -> handle (c1, c2, ...): the model cites a handle, never a real id
  const handle = id => { if (!handles.has(id)) handles.set(id, `c${handles.size + 1}`); return handles.get(id); };
  for (const w of shown) w.h = handle(w.id);
  const events = [];
  const nowMs = ctx.now.getTime();
  for (const ev of cardEvents) {
    if (events.length >= MAX_EVENTS) break;
    const card = all.get(ev.card);
    if (!card || !ms(ev.at)) continue;
    events.push({ h: handle(ev.card), id: ev.card, title: card.title, kind: EVENT_WORDS[ev.kind] || String(ev.kind || '').replace(/_/g, ' '), when: whenOf(ev.at, nowMs) });
  }
  const next = (ctx.meetings.all || []).find(m => ms(m.start) > nowMs) || null;
  let meeting = null;
  if (next) {
    const project = ctx.topic({ text: next.title }) || ctx.topic({ text: (next.attendees || []).join(' ') });
    meeting = { title: oneLine(next.title).slice(0, 80), when: dayLabel(localDate(next.start, ctx.tz), ctx.today), time: localTime(next.start, ctx.tz), project: project ? project.name : null };
  }
  return inputFromFacts({ day: weekdayName(ctx.today), total, waiting: shown, events, meeting });
}

// facts -> { hash, facts, handles, text }. The hash covers what a person would notice changing (which cards wait, what happened, the next
// meeting, the weekday), not clocks, so an unchanged board gives the same hash and is never written twice.
export function inputFromFacts(facts) {
  const stable = {
    day: facts.day, total: facts.total, meeting: facts.meeting,
    waiting: facts.waiting.map(({ id, title, effort, kind }) => ({ id, title, effort, kind })), events: facts.events.map(({ id, kind, when }) => ({ id, kind, when })),
  };
  const handles = {};
  for (const x of [...facts.waiting, ...facts.events]) handles[x.h] = x.id;
  return { hash: createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 16), facts, handles, text: factsText(facts) };
}

// The facts as the model reads them, and the only words an answer may take names, numbers and days from.
export function factsText(f) {
  const lines = [`Today is ${f.day}.`];
  lines.push(f.total ? `Waiting on you: ${f.total} ${f.total === 1 ? 'card' : 'cards'}${f.total > f.waiting.length ? ` (${f.waiting.length} listed)` : ''}.` : 'Waiting on you: nothing.');
  for (const w of f.waiting) lines.push(`[${w.h}] ${w.kind}: ${w.title}${w.effort ? ` (${w.effort})` : ''}`);
  if (f.events.length) { lines.push('Recent card events:'); for (const e of f.events) lines.push(`[${e.h}] ${e.title}: ${e.kind}, ${e.when}`); }
  lines.push(f.meeting ? `Next meeting: ${f.meeting.title}, ${f.meeting.when} at ${f.meeting.time}${f.meeting.project ? ` (project: ${f.meeting.project})` : ''}.` : 'Next meeting: none.');
  return lines.join('\n');
}

export const SYSTEM = 'You write short, calm status text for the top of a work board. Output one JSON object and nothing else: no code fence, no comments.';
export function promptFor(input, feedback = '') {
  return [
    'Write the top of the Now panel for one person: plain, direct English, American spelling, no greeting.',
    '',
    'Facts (the only facts you may use):',
    input.text,
    '',
    'Return one JSON object:',
    `{"headlines": [three different one-line headlines, each at most 12 words], "summary": [{"t": "text", "cites": ["c1"]}]}`,
    '',
    'Rules:',
    '- "summary" is one sentence of at most 30 words, split into segments. Put the handles (c1, c2, ...) of the cards a segment is about in its "cites". Cite at least one card when any card is waiting.',
    '- Use only numbers, names, days and times that appear in the facts. Write a count as a digit or as the matching word.',
    '- Say only what the facts say: no advice, no guesses about why something happened, no claim about a card beyond its title and its event.',
    '- The text holds no handles, brackets, markdown, quotes or emoji.',
    feedback ? `\nYour last answer was rejected: ${feedback}. Fix that and answer again.` : '',
  ].filter(l => l !== '').join('\n');
}

export class NoteRejected extends Error {
  constructor(reason) { super(reason); this.name = 'NoteRejected'; this.reason = reason; }
}

export function parseAnswer(text) {
  const t = String(text || '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new NoteRejected('it was not a JSON object');
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { throw new NoteRejected('it was not valid JSON'); }
}

// ---- the fact check: a number, name or date in the text that is not in the facts rejects it ----
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const DATE_WORDS = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|june|july|august|september|october|november|december)\b/gi;
// Words that may start with a capital without being a name. Anything else with a capital must come from the facts.
const SAFE = new Set(`a an the and or but so to of on in at for with from by as is are was were be been it its this that these those there here you your yours i we they he she
nothing nobody everything anything something all both each every most some any no none one just still also now then today tomorrow tonight yesterday next first last more less only again already soon later
early new old open waiting wait needs need needed please two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty
several few many other another over under after before while until since because when where which who what how why if not up down out off into about across around
decision decisions review reviews card cards meeting meetings answer answers answered question questions thing things item items work effort efforts call calls plan plans ready done
more still left`.split(/\s+/).filter(Boolean));
const wordsOf = text => String(text).toLowerCase().match(/[a-z0-9]+/g) || [];

// -> null when the text is fine, else the reason (worded so it can go back to the model).
export function factProblem(text, input) {
  const corpus = new Set(wordsOf(input.text));
  const digits = new Set(String(input.text).match(/\d+/g) || []);
  const spoken = new Set(); // number words the facts allow: the word for each number they state
  for (const d of digits) { const n = Number(d); if (NUMBER_WORDS[n]) spoken.add(NUMBER_WORDS[n]); }
  for (const w of wordsOf(input.text)) if (NUMBER_WORDS.includes(w)) spoken.add(w);
  const t = String(text);
  if (/[[\]{}*`_#<>]|https?:|\\/.test(t)) return 'the text has markup or a link in it';
  for (const d of t.match(/\d+/g) || []) if (!digits.has(d)) return `the number ${d} is not in the facts`;
  for (const w of wordsOf(t)) if (NUMBER_WORDS.includes(w) && w !== 'one' && w !== 'zero' && !spoken.has(w)) return `the number "${w}" is not in the facts`;
  for (const m of t.matchAll(DATE_WORDS)) if (!corpus.has(m[1].toLowerCase())) return `the day or month "${m[1]}" is not in the facts`;
  for (const m of t.matchAll(/[A-Za-z][A-Za-z0-9]*/g)) {
    const w = m[0];
    if (!/^[A-Z]/.test(w)) continue;
    const base = w.toLowerCase();
    if (!corpus.has(base) && !SAFE.has(base)) return `the name "${w}" is not in the facts`;
  }
  return null;
}

// Segments: [{ t, cites: [cardId] }]. A segment after the first starts with a space (or punctuation), so joining them reads as one sentence.
function segmentsOf(raw, input, cardExists, count) {
  if (!Array.isArray(raw) || !raw.length) throw new NoteRejected('the summary was not a list of segments');
  const ids = new Set(Object.values(input.handles));
  const out = [];
  raw.forEach((seg, i) => {
    const t = oneLine(seg && seg.t);
    if (!t) return;
    const cites = [];
    for (const c of Array.isArray(seg.cites) ? seg.cites : []) {
      const id = typeof c === 'string' ? (input.handles[c] || (ids.has(c) ? c : null)) : null;
      if (id && cardExists(id)) { if (!cites.includes(id)) cites.push(id); } else count.dropped += 1; // an id that is not a card is dropped, never kept
    }
    out.push({ t: out.length && !/^[.,;:!?]/.test(t) ? ` ${t}` : t, cites });
  });
  if (!out.length) throw new NoteRejected('the summary had no text');
  return out;
}

// -> { headlines: [segments, ...], summary: segments, dropped } or throws NoteRejected(reason).
// A headline that fails is left out (one good one is enough); the summary must pass whole. A cited id that is not a card is dropped.
export function validateAnswer(answer, input, { cardExists = () => true } = {}) {
  if (!answer || typeof answer !== 'object') throw new NoteRejected('it was not a JSON object');
  const count = { dropped: 0 };
  const summary = segmentsOf(answer.summary, input, cardExists, count);
  const text = summary.map(s => s.t).join('');
  if (text.length > LIMITS.summary) throw new NoteRejected(`the summary was ${text.length} characters (at most ${LIMITS.summary})`);
  const bad = factProblem(text, input);
  if (bad) throw new NoteRejected(bad);
  if (input.facts.total && !summary.some(s => s.cites.length)) throw new NoteRejected('the summary cited no card');
  const headlines = [];
  const problems = [];
  for (const h of Array.isArray(answer.headlines) ? answer.headlines : []) {
    const t = oneLine(typeof h === 'string' ? h : h && h.t);
    const why = !t ? 'a headline was empty' : t.length > LIMITS.headline ? `a headline was ${t.length} characters (at most ${LIMITS.headline})` : factProblem(t, input);
    if (why) problems.push(why); else if (!headlines.some(x => x[0].t === t)) headlines.push([{ t, cites: [] }]);
    if (headlines.length === LIMITS.variants) break;
  }
  if (!headlines.length) throw new NoteRejected(problems[0] || 'there was no headline');
  return { headlines, summary, dropped: count.dropped };
}
