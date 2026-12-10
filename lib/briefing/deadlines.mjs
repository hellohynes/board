// What each effort is working toward, and the nearest of all of it: the one source for the headline, the order of Needs you and the "since GA is Monday" reasons.
// Three places say a date: the effort's stream text ("GA is Monday"), a milestone or release in the stored signals (Linear, Jira) that holds one of the
// effort's tickets or names it, and a due date written on a board card. Only dates that have not passed count.
import { daysBetween, cap } from './util.mjs';
import { deadlineOf, milestoneName, plainTitle } from './language.mjs';
import { milestoneEntries } from './sections/milestones.mjs';

const DUE_RE = /^\d{4}-\d{2}-\d{2}/;
// A due date written on a card (the board has no fixed field for it yet): due, dueDate, or inside the drawer or decision.
export function dueOf(card = {}) {
  const v = [card.due, card.dueDate, card.drawer && card.drawer.due, card.decision && card.decision.due].find(x => typeof x === 'string' && DUE_RE.test(x));
  return v ? v.slice(0, 10) : null;
}

const cache = new WeakMap();
// -> [{ date, name, word, topicId, streamId, system, link, rule }], nearest first. `word` is "GA" for a stream's own words, null for a milestone or a card.
export function deadlinesOf(ctx) {
  if (cache.has(ctx)) return cache.get(ctx);
  const list = [];
  for (const t of ctx.topicMap.topics || []) {
    const s = t.streamId && ctx.streams.get(t.streamId);
    if (!s || ctx.personal.has(s.id) || ['paused', 'done'].includes(s.status)) continue;
    const d = deadlineOf(`${s.next || ''} ${s.description || ''}`, ctx.today);
    if (d) list.push({ date: d.date, name: cap(t.name), word: d.word, topicId: t.id, streamId: t.streamId, system: 'board', link: null, rule: `The ${t.name} stream says ${d.word} is on ${d.date}` });
  }
  for (const m of milestoneEntries(ctx)) {
    if (daysBetween(ctx.today, m.date) < 0) continue;
    const viaIssue = m.issues.map(i => ctx.topic({ ticket: i.id })).find(Boolean);
    const t = viaIssue || ctx.topic({ text: m.name });
    list.push({ date: m.date, name: milestoneName(m.name, { short: true }), word: null, topicId: t ? t.id : null, streamId: t ? t.streamId : null, system: m.system, link: m.url, rule: 'Nearest milestone date in the stored signals' });
  }
  for (const c of ctx.cards) {
    const d = dueOf(c);
    if (!d || c.archived || c.stale || c.col === 'done' || daysBetween(ctx.today, d) < 0) continue;
    const t = ctx.topic({ cardId: c.id });
    list.push({ date: d, name: t ? cap(t.name) : plainTitle(c.title, 50), word: null, topicId: t ? t.id : null, streamId: t ? t.streamId : null, system: 'board', link: ctx.cardHref(c.id), rule: 'Due date on a board card' });
  }
  list.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  cache.set(ctx, list);
  return list;
}
export const nearestDeadline = ctx => deadlinesOf(ctx)[0] || null;
// The nearest deadline that belongs to one effort (by topic id), or null.
export const effortDeadline = (ctx, topicId) => (topicId ? deadlinesOf(ctx).find(d => d.topicId === topicId) || null : null);
