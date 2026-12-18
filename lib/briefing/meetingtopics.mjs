// Which effort a meeting is about, and what happened on that effort since the user last met the same people.
// Pure: the keyword file is read by the server (readKeywordFile) and passed in; nothing here reads a file during a build.
import { readFileSync } from 'node:fs';
import { ms, localDate, monthDay } from './util.mjs';
import { plainTitle } from './language.mjs';
import { isWaitingOnYou } from '../placement.mjs';

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The keyword file is one plain object: a word or phrase from a meeting title -> an effort (its id or its name).
//   { "config agent": "ada-config-agent", "byron": "ada-byron-review" }
// Keys that start with an underscore are notes. Anything that is not a string pair is ignored.
export function parseKeywords(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return Object.entries(raw)
    .filter(([k, v]) => !k.startsWith('_') && typeof v === 'string' && k.trim() && v.trim())
    .map(([k, v]) => ({ keyword: k.trim().toLowerCase(), topic: v.trim(), re: new RegExp(`(?<![A-Za-z0-9])${esc(k.trim())}(?![A-Za-z0-9])`, 'i') }))
    .sort((a, b) => b.keyword.length - a.keyword.length); // the longest phrase wins
}
export function readKeywordFile(file) {
  try { return parseKeywords(JSON.parse(readFileSync(file, 'utf8'))); } catch { return []; }
}

// The effort a meeting belongs to: a keyword in its title first (the user's own list beats a guess), else the topic map by title, else by who is in it.
export function meetingTopicOf(ctx, m) {
  for (const k of ctx.meetingKeywords || []) {
    if (!k.re.test(m.title)) continue;
    const t = (ctx.topicMap.topics || []).find(x => x.id === k.topic) || ctx.topic({ text: k.topic });
    if (t) return t;
  }
  return ctx.topic({ text: m.title }) || ctx.topic({ text: m.attendees.join(' ') });
}

// What happened on an effort since `since` (ms): its cards that moved (the ones waiting on the user are the first bullet already), PRs the user
// merged, and tickets the user closed. Newest first; each item cites the card, PR or ticket it came from.
export function topicActivity(ctx, topic, since) {
  const out = [];
  const day = at => monthDay(localDate(at, ctx.tz));
  const mine = new Set(topic.cards || []);
  for (const c of ctx.cards) {
    if (!(mine.has(c.id) || (topic.streamId && c.stream === topic.streamId)) || isWaitingOnYou(c) || !(ms(c.updatedAt) > since)) continue;
    out.push({ at: ms(c.updatedAt), text: `Moved on the board ${day(c.updatedAt)}: ${plainTitle(c.title, 70)}`, url: ctx.cardHref(c.id), kind: 'issue', source: 'Card', rule: `A board card on ${topic.name} changed since your last meeting with these people` });
  }
  for (const p of ctx.data('github').mergedPrs || []) {
    if (!p || !(ms(p.mergedAt) > since) || ctx.prTopic(p.repo, p.number, p.title) !== topic) continue;
    out.push({ at: ms(p.mergedAt), text: `Merged ${day(p.mergedAt)}: ${plainTitle(p.title, 70)}`, url: p.url || null, kind: 'issue', source: `PR #${p.number}`, rule: `A PR of yours on ${topic.name} merged since your last meeting with these people` });
  }
  const tickets = [...(ctx.data('linear').completed || []).map(t => ({ key: t.id, at: t.completedAt, t })), ...(ctx.data('jira').resolved || []).map(t => ({ key: t.key, at: t.resolvedAt, t }))];
  for (const { key, at, t } of tickets) {
    if (!t || !(ms(at) > since) || (ctx.topic({ ticket: key }) || ctx.topic({ text: t.title })) !== topic) continue;
    out.push({ at: ms(at), text: `Closed ${day(at)}: ${plainTitle(t.title, 70)}`, url: t.url || null, kind: 'issue', source: key, rule: `A ticket you closed on ${topic.name} since your last meeting with these people` });
  }
  return out.sort((a, b) => b.at - a.at);
}
