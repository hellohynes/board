// Small shared helpers for the briefing builder: stable ids, time zone dates, bot checks, text trimming.
// Everything here is pure and has no network or file access.
import { createHash } from 'node:crypto';

export const TZ = 'America/New_York';
// needs_you: rows the payload carries; needs_you_shown: rows the Queue shows before it folds the rest behind "Show more".
export const LIMITS = { needs_you: 40, needs_you_shown: 8, people: 6, pushing: 5, agenda_per_meeting: 4, noReplyNeeded: 2 };

// A row id is a hash of the system and the source's own id, so the same thing keeps its id across rebuilds.
export const rowId = (system, key) => `${system}_${createHash('sha1').update(`${system}\u0001${key}`).digest('hex').slice(0, 10)}`;

// ---- time zone dates (no libraries: Intl does the zone math) ----
const fmts = new Map();
function zoned(date, tz) {
  let f = fmts.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); fmts.set(tz, f); }
  const p = Object.fromEntries(f.formatToParts(date).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, h: Number(p.hour), m: Number(p.minute) };
}
const toDate = v => { const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
export const localDate = (v, tz = TZ) => { const d = toDate(v); return d ? zoned(d, tz).date : null; };
export function localTime(v, tz = TZ) {
  const d = toDate(v); if (!d) return '';
  const { h, m } = zoned(d, tz);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
const utc = ds => new Date(`${ds}T12:00:00Z`);
export const weekdayIndex = ds => utc(ds).getUTCDay();
export const addDays = (ds, n) => { const d = utc(ds); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
export function nextWorkingDay(ds) {
  let n = addDays(ds, 1);
  while ([0, 6].includes(weekdayIndex(n))) n = addDays(n, 1);
  return n;
}
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const weekdayName = ds => WEEKDAYS[weekdayIndex(ds)];
export const monthDay = ds => `${MONTHS[Number(ds.slice(5, 7)) - 1]} ${Number(ds.slice(8, 10))}`;
// "today", "tomorrow", a weekday inside the next week, else "Dec 15".
export function dayLabel(ds, today) {
  const n = daysBetween(today, ds);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n > 1 && n < 7) return weekdayName(ds);
  return monthDay(ds);
}
export const WEEKDAY_INDEX = Object.fromEntries(WEEKDAYS.map((w, i) => [w.toLowerCase(), i]));
// The first date on or after `ds` that falls on the weekday called `name` ("Monday").
export function onOrAfterWeekday(ds, name) {
  const want = WEEKDAY_INDEX[String(name).toLowerCase()];
  let d = ds;
  for (let i = 0; i < 7 && weekdayIndex(d) !== want; i += 1) d = addDays(d, 1);
  return d;
}

// ---- people and bots ----
const BOT_NAMES = new Set(['coderabbitai', 'dependabot', 'renovate', 'github-actions', 'copilot', 'sonarcloud', 'codecov', 'slackbot', 'jira', 'linear', 'github']);
export function isBotName(name) {
  const n = String(name || '').trim().toLowerCase();
  return !n || /\[bot\]$/.test(n) || /(^|[\s-])bot$/.test(n) || BOT_NAMES.has(n);
}
export const firstName = name => String(name || '').trim().split(/\s+/)[0] || '';
export const normName = name => String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
// Same person: equal names, or one side is only a first name and it is the other's first name.
export function sameName(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return (!/\s/.test(x) || !/\s/.test(y)) && normName(firstName(a)) === normName(firstName(b));
}

// ---- text ----
// Hidden html comments, link targets, ticks and markdown marks out; one line; cut at a word near max.
export function clip(text, max = 110) {
  const s = String(text || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^[>#\s]+/gm, '').replace(/[`*]+/g, '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1), sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s.,;:!?-]+$/, '') + '…';
}
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const numberWord = n => (n >= 0 && n <= 10 ? WORDS[n] : String(n));
export const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const ms = v => { const t = Date.parse(v || ''); return Number.isNaN(t) ? null : t; };
export const uniq = list => [...new Set(list.filter(x => x != null && x !== ''))];
export const orgLabel = org => (org === 'ada' ? 'Ada' : org === 'dialpad' ? 'Dialpad' : '');
