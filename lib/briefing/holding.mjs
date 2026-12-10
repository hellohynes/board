// Holding: things the user tells the briefing to bring back later, stored at ~/notes/holding/holding.json.
// The file is written only in answer to the user typing in the input box (atomic: temp file, then rename).
// parseReturnsWhen reads "when I meet Ana", "on Friday" / a date, "after config agent decisions are answered".
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { resolveTopic } from './topicmap.mjs';
import { TZ, localDate, addDays, weekdayIndex, WEEKDAY_INDEX, daysBetween, sameName, ms } from './util.mjs';

export const defaultHoldingPath = () => join(homedir(), 'notes', 'holding', 'holding.json');

// -> { items, error }. A missing file is an empty list; an unreadable one is reported and read as empty (never thrown at a request).
export function readHolding(file) {
  if (!existsSync(file)) return { items: [], error: null };
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(v)) return { items: [], error: 'holding.json is not a list' };
    return { items: v.filter(x => x && x.id && x.text), error: null };
  } catch (e) { return { items: [], error: 'holding.json cannot be read: ' + e.message }; }
}
export function writeHolding(file, items) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(items, null, 2) + '\n'); renameSync(tmp, file);
}
export function addHolding(file, { text, returnsWhen }, now = new Date()) {
  const { items, error } = readHolding(file);
  if (error) return { error };
  let id = `h_${now.getTime()}`;
  for (let i = 2; items.some(x => x.id === id); i += 1) id = `h_${now.getTime()}_${i}`;
  const item = { id, text: String(text).trim(), createdAt: now.toISOString(), returnsWhen: returnsWhen || { type: 'none' }, status: 'holding', doneAt: null };
  writeHolding(file, [...items, item]);
  return { item };
}
export function markDone(file, id, now = new Date()) {
  const { items, error } = readHolding(file);
  if (error) return { error };
  const i = items.findIndex(x => x.id === id);
  if (i < 0) return { notFound: true };
  const item = { ...items[i], status: 'done', doneAt: items[i].doneAt || now.toISOString() };
  const next = items.slice(); next[i] = item;
  writeHolding(file, next);
  return { item };
}

// ---- reading the "when" out of a note ----
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = n => String(n).padStart(2, '0');
// The next date for a "Mon dd" or "mm/dd" in the zone: this year, or next year when it already passed.
function monthDayDate(month, day, today) {
  const y = Number(today.slice(0, 4));
  let d = `${y}-${pad(month)}-${pad(day)}`;
  if (d < today) d = `${y + 1}-${pad(month)}-${pad(day)}`;
  return d;
}
export function parseDate(text, now = new Date(), tz = TZ) {
  const today = localDate(now, tz), s = String(text);
  let m = /\b(\d{4}-\d{2}-\d{2})\b/.exec(s);
  if (m) return m[1];
  if (/\btomorrow\b/i.test(s)) return addDays(today, 1);
  m = /\b(next|on|by|this)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.exec(s);
  if (m) {
    let n = (WEEKDAY_INDEX[m[2].toLowerCase()] - weekdayIndex(today) + 7) % 7;
    if (/^next$/i.test(m[1]) && n === 0) n = 7; // "next Friday" said on a Friday is a week out; "on Friday" said on a Friday is today
    return addDays(today, n);
  }
  m = /\b(?:on\s+|by\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(s);
  if (m) return monthDayDate(MONTHS[m[1].toLowerCase()], Number(m[2]), today);
  m = /\b(?:on\s+|by\s+)?(\d{1,2})\/(\d{1,2})\b/.exec(s);
  if (m && Number(m[1]) <= 12 && Number(m[2]) <= 31) return monthDayDate(Number(m[1]), Number(m[2]), today);
  return null;
}

const MEET_RE = /\bwhen\s+(?:i|we)\s+(?:meet|see|talk\s+to|speak\s+(?:to|with)|catch\s+up\s+with|have\s+(?:a\s+|my\s+)?(?:call|meeting|sync|1:1|one-on-one)\s+with)\s+([A-Z][\w'’.-]*(?:\s+[A-Z][\w'’.-]*)?|[a-z][\w'’.-]*)/i;
const EVENT_PATTERNS = [
  [/\bdecisions?\s+(?:are\s+|is\s+|were\s+|get\s+)?answered\b/i, 'decisions answered'],
  [/\b(?:is\s+|are\s+|gets?\s+)?merged\b/i, 'merged'],
  [/\b(?:is\s+|are\s+)?(?:shipped|ships?|released?)\b/i, 'shipped'],
  [/\b(?:is\s+|are\s+)?(?:approved|signed off)\b/i, 'approved'],
];
const AFTER_RE = /\bafter\s+(?:the\s+)?(.+?)(?:[,.;]|$)/i;

// text -> { type: 'meeting' | 'date' | 'effort' | 'none', ... } following the contract's returnsWhen shapes.
// `people` (optional) are known full names; a first name in the note is widened to the full name when one matches.
export function parseReturnsWhen(text, topicMap, now = new Date(), { tz = TZ, people = [] } = {}) {
  const s = String(text || '');
  const meet = MEET_RE.exec(s);
  if (meet) {
    let person = meet[1].trim();
    const hit = people.find(p => sameName(p, person));
    return { type: 'meeting', person: hit || person };
  }
  const after = AFTER_RE.exec(s);
  if (after) {
    const phrase = after[1];
    const ev = EVENT_PATTERNS.find(([re]) => re.test(phrase));
    const topic = ev && resolveTopic(topicMap, { text: phrase });
    if (ev && topic) return { type: 'effort', effortId: topic.streamId || topic.id, event: ev[1] };
  }
  const date = parseDate(s, now, tz);
  if (date) return { type: 'date', date };
  return { type: 'none' };
}

const REMINDER_RE = /^\s*(?:remind\s+me|remember\s+to|don'?t\s+forget|follow\s+up|ask\b|raise\b|bring\s+up|tell\b|mention\b|check\s+(?:in|back)|reminder)/i;
// A note goes to Holding when it says when it should come back or reads as a reminder; otherwise a note that names an
// effort goes to that effort. -> { target: 'holding', returnsWhen } | { target: 'effort', topic }
export function routeInput(text, topicMap, now = new Date(), opts = {}) {
  const returnsWhen = parseReturnsWhen(text, topicMap, now, opts);
  if (returnsWhen.type !== 'none' || REMINDER_RE.test(text)) return { target: 'holding', returnsWhen };
  const topic = resolveTopic(topicMap, { text });
  return topic ? { target: 'effort', topic } : { target: 'holding', returnsWhen };
}

// ---- when an item is due ----
// ctx: { now, tz, meetings: [{ start, end, attendees: [names] }] (today's remaining + the next working day's first),
//        effortEvent: (effortId, event, since) => boolean }
// -> { status: 'holding' | 'due' | 'done', reason }
export function holdingStatus(item, { now = new Date(), tz = TZ, meetings = [], effortEvent = () => false } = {}) {
  if (item.status === 'done') return { status: 'done', reason: null };
  const rw = item.returnsWhen || { type: 'none' };
  if (rw.type === 'date' && rw.date && daysBetween(localDate(now, tz), rw.date) <= 0) return { status: 'due', reason: 'the date has arrived' };
  if (rw.type === 'meeting' && rw.person) {
    const m = meetings.find(x => (x.attendees || []).some(a => sameName(a, rw.person)));
    if (m) return { status: 'due', reason: `you meet ${rw.person}`, meeting: m };
  }
  if (rw.type === 'effort' && rw.effortId && effortEvent(rw.effortId, rw.event, ms(item.createdAt))) return { status: 'due', reason: `${rw.event} on that work` };
  return { status: 'holding', reason: null };
}

// The label shown with a holding item, in plain words.
export function whenLabel(rw = {}, topicMap = null) {
  if (rw.type === 'meeting') return `when you meet ${rw.person}`;
  if (rw.type === 'date') return `on ${rw.date}`;
  if (rw.type === 'effort') {
    const t = topicMap && (topicMap.topics || []).find(x => x.streamId === rw.effortId || x.id === rw.effortId);
    return `after ${t ? t.name : rw.effortId} ${rw.event || 'moves'}`;
  }
  return 'whenever you ask';
}
