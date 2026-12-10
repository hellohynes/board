// The briefing's language rules as pure functions: a title or a stream's next step becomes a short plain phrase, a login becomes a
// person's name. Nothing here reads a file or the network. The one rule behind most of it: the main line of a row is never cut with
// an ellipsis; it is shortened at a clause or word boundary, and the full text goes behind the click.
import { dayLabel, daysBetween } from './util.mjs';
import { isProper } from './topicmap.mjs';

const MARKUP = text => String(text || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^[>#\s]+/gm, '').replace(/[`*]+/g, '').replace(/\s+/g, ' ').trim();
const STOP = new Set(['a', 'an', 'the', 'in', 'of', 'to', 'for', 'with', 'inside', 'and', 'or', 'on', 'at', 'by', 'from', 'into', 'than', 'that', 'is', 'are', 'as', 'so', 'but', 'then']);
const ABBR = /\b(?:Sr|Jr|Mr|Ms|Mrs|Dr|St|vs|etc|e\.g|i\.e|No)\.$/;
const lowerFirst = w => w.charAt(0).toLowerCase() + w.slice(1);

// ---- titles ----
const CONVENTIONAL = /^\s*(?:feat|fix|chore|docs|refactor|test|tests|perf|build|ci|style|revert|wip|deps)(?:\([^)]*\))?!?:\s*/i;
const KEY = /\b(?:NO-JIRA(?:-[\w-]*)?|[A-Z][A-Z0-9]{1,9}-\d{1,7})\b:?/g;
// The part in brackets after the type, "fix(combobox-multi-select): ..." -> "combobox-multi-select".
export const titleScope = title => { const m = /^\s*[a-z]+\(([^)]+)\)!?:/i.exec(String(title || '')); return m ? m[1] : ''; };

// "fix(scope): DLT-4008 lay out chips (#12)" -> "lay out chips". A title cut by an ellipsis also loses its partial last word.
export function stripTitle(title) {
  let s = MARKUP(title);
  const cut = /[^\s…](?:…|\.{3})\s*$/.test(s);
  s = s.replace(/\s*(?:…|\.{3})\s*$/, '');
  if (cut) s = s.replace(/\s*\S+$/, '');
  s = s.replace(KEY, ' ').replace(CONVENTIONAL, '').replace(KEY, ' ').replace(/\(?#\d+\)?/g, ' ');
  return s.replace(/\s+/g, ' ').replace(/^[\s:;,.-]+/, '').trim();
}

// Cut at a clause mark or a word so the result is whole: no ellipsis, no dangling small word.
export function shortPhrase(text, max = 60) {
  const s = MARKUP(text).replace(/[\s.,;:!?-]+$/, '');
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const clause = Math.max(cut.lastIndexOf(','), cut.lastIndexOf(';'), cut.lastIndexOf(':'));
  const space = cut.lastIndexOf(' ');
  let out = clause >= max * 0.5 ? cut.slice(0, clause) : cut.slice(0, space > 0 ? space : max);
  out = out.replace(/[\s.,;:!?-]+$/, '');
  for (;;) {
    const m = /\s+(\S+)$/.exec(out);
    if (m && STOP.has(m[1].toLowerCase())) out = out.slice(0, m.index).replace(/[\s.,;:!?-]+$/, ''); else break;
  }
  return out;
}
export const plainTitle = (title, max = 60) => shortPhrase(stripTitle(title), max);

// The first sentence, or the first two when they fit, as long as it is whole; null when even one sentence is longer than `max`.
export function firstSentence(text, max = 100) {
  const s = MARKUP(text);
  if (!s) return null;
  const parts = [];
  let rest = s;
  while (rest) {
    const re = /([.?!])\s+(?=[A-Z#"'“(\[])/g;
    let end = rest.length, m;
    while ((m = re.exec(rest))) { if (m[1] === '.' && ABBR.test(rest.slice(0, m.index + 1))) continue; end = m.index + 1; break; }
    parts.push(rest.slice(0, end).trim()); rest = rest.slice(end).trim();
  }
  const strip = t => t.replace(/[.\s]+$/, '');
  let out = strip(parts[0]);
  if (out.length > max) return null;
  if (parts[1] && strip(`${out}. ${strip(parts[1])}`).length <= max) out = `${out}. ${strip(parts[1])}`;
  return out;
}

// ---- a stream's next step ----
const KEBAB = '[a-z][a-z0-9]*(?:-[a-z0-9]+)+';
const OWNER = /^(?:Next:\s*)?(?:(?:User|Me|Joshua|You|Reviewers?|Lead\s+t[0-9][0-9a-z]{2}|t[0-9][0-9a-z]{2})\b[^:]{0,40}:\s*)/i;
const DEADLINE = /\b(GA|launch|release|deadline|due)\s+(?:is|on|by)\s+(\d{4}-\d{2}-\d{2})/i;
// The first sentence: a full stop after a word and a space ends it, unless the word is an abbreviation ("e.g.", "vs.").
function firstOf(text) {
  const re = /(?<=\w)[.!?]\s+(?=\S)/g;
  let m;
  while ((m = re.exec(text))) if (!/\b(?:e\.g|i\.e|vs|etc|Sr|Jr|Dr|St|No)$/i.test(text.slice(0, m.index))) return text.slice(0, m.index);
  return text;
}
// "... GA is 2026-12-14." -> "GA is Monday" (empty when the date is past or nothing says one).
export function deadlineIn(text, today) {
  const d = DEADLINE.exec(String(text || ''));
  return d && today && daysBetween(today, d[2]) >= 0 ? `${d[1]} is ${dayLabel(d[2], today)}` : '';
}
// "User: answer cards onboarding-r9 (14 calls), chat-r7 (10 calls); review ... on :7300" -> "answer the open cards, since GA is Monday".
export function outcomeSentence(next, { today = null } = {}) {
  const raw = String(next || '').trim();
  if (/^(?:Next:\s*)?(?:Nobody|PAUSED|PARKED|DISMISSED)\b/i.test(raw)) return '';
  let t = raw.replace(OWNER, '');
  for (let i = 0; i < 5 && /\([^()]*\)/.test(t); i += 1) t = t.replace(/\s*\([^()]*\)/g, '');
  t = t.replace(/\s*\([^)]*$/, '').replace(/\s*(?:…|\.{3})/g, '');
  t = firstOf(t).split(/\s*;\s*/)[0];
  t = t.replace(new RegExp(`\\b(cards?|decision pages?|pages?)\\s+${KEBAB}(?:\\s*(?:,|and)\\s*${KEBAB})*`, 'gi'), 'the open $1')
    .replace(/#\d+(?:\s*(?:,|and|to|-|–)\s*#?\d+)*/g, m => (/\d\s*(?:,|and|to|-|–)\s*#?\d/.test(m) ? 'the PRs' : 'the PR'))
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g, '')
    .replace(/(?:\s+on)?\s+:\d{2,5}\b/g, '')
    .replace(/(?:~|\.{0,2})?\/[\w.~/-]+|\b[\w.-]+\/[\w.-]+\/[\w./-]+/g, '')
    .replace(/\b(?:lead|worker)\s+t[0-9][0-9a-z]{2}\b/gi, 'the lead').replace(/\bt[0-9][0-9a-z]{2}\b/g, '')
    .replace(/\b[A-Z][A-Z0-9]{1,9}-\d+\b/g, '')
    .replace(/\s+([,;.])/g, '$1').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').replace(/[\s,;:.-]+$/, '').trim();
  if (/^[A-Z][a-z]/.test(t) && !isProper(t.split(/\s/)[0])) t = lowerFirst(t); // "Say whether" -> "say whether"; proper nouns such as "NotifyKit" or "DP" keep their case
  t = shortPhrase(t, 110);
  if (t.length <= 3) return '';
  const dl = deadlineIn(raw, today);
  return dl ? `${t}, since ${dl}` : t;
}

// ---- milestones and cards ----
// "Release 1 · The variable editor" -> "The variable editor"; short: "Solutions consolidation P0: Contain" -> "Solutions consolidation".
export function milestoneName(name, { short = false } = {}) {
  let n = MARKUP(name).replace(/^\d+\.\s+/, '');
  const dot = n.split(/\s·\s/);
  if (dot.length > 1 && /^(?:release|phase|milestone|m|p|v)\s*\d+/i.test(dot[0])) n = dot.slice(1).join(' · ');
  if (short) n = n.split(/:\s/)[0].replace(/\s+P\d+$/, '');
  return n.trim() || String(name || '');
}
const SLUG_TAIL = new Set(['spike', 'review', 'plan', 'round', 'decision', 'options', 'survey']);
// "decision:2026-12-08/chat-organization-r7" -> "chat organization"
export function slugPhrase(id) {
  const words = String(id || '').split('/').pop().replace(/-r\d+$/, '').split(/[-_\s]+/).filter(Boolean);
  while (words.length > 1 && SLUG_TAIL.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.join(' ');
}

// ---- people ----
const COMPANY = new Set(['dialpad', 'ada', 'dp', 'hq', 'ux', 'support']);
const letters = s => s.toLowerCase().replace(/[^a-z]/g, '');
export const joinNames = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
// `names`: logins with a known real name (GitHub profile names). `known`: names seen elsewhere (Slack, calendar, Linear, Jira).
export function loginToName(login, { known = [], names = {} } = {}) {
  const raw = String(login || '').trim();
  if (names[raw]) return names[raw];
  let tokens = raw.replace(/([a-z])(Dialpad|Ada|Dp|DP)$/, '$1-$2').split(/[-_.\s]+/).filter(Boolean);
  tokens = tokens.filter(t => !COMPANY.has(t.toLowerCase()));
  tokens = tokens.map(t => t.replace(/(?<=.{3})dialpad$/i, ''));
  const key = letters(tokens.join(''));
  for (const name of known) {
    const w = String(name).trim().split(/\s+/);
    if (w.length < 2) continue;
    const first = letters(w[0]), last = letters(w[w.length - 1]);
    if (key === first + last || key === first[0] + last || (key.length >= 5 && key[0] === first[0] && last.startsWith(key.slice(1)))) return name;
  }
  const words = tokens.flatMap(t => t.replace(/([a-z])([A-Z])/g, '$1 $2').split(/\s+/)).filter(Boolean);
  return (words.length ? words : [raw]).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}
