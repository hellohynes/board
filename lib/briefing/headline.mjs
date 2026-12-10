// The headline: one sentence from the top of Needs you, the nearest deadline and the next meeting.
// A deadline is a milestone date or a due date on a board card; with none, the sentence says nothing about one.
import { cap, numberWord, daysBetween, dayLabel, localTime, localDate, ms } from './util.mjs';

import { plainTitle } from './language.mjs';

const DUE_RE = /^\d{4}-\d{2}-\d{2}/;
// A due date written on a card (the board has no fixed field for it yet): due, dueDate, or inside the drawer or decision.
export function dueOf(card = {}) {
  const v = [card.due, card.dueDate, card.drawer && card.drawer.due, card.decision && card.decision.due].find(x => typeof x === 'string' && DUE_RE.test(x));
  return v ? v.slice(0, 10) : null;
}

function nearestDeadline(ctx, milestoneDates) {
  const list = [];
  for (const m of milestoneDates) if (daysBetween(ctx.today, m.date) >= 0) list.push({ date: m.date, name: m.name, system: m.system, link: m.link, rule: 'nearest milestone date' });
  for (const c of ctx.cards) {
    const d = dueOf(c);
    if (!d || c.archived || c.stale || c.col === 'done' || daysBetween(ctx.today, d) < 0) continue;
    const t = ctx.topic({ cardId: c.id });
    list.push({ date: d, name: t ? cap(t.name) : plainTitle(c.title, 50), system: 'board', link: ctx.cardHref(c.id), rule: 'nearest due date on a board card', card: true });
  }
  return list.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))[0] || null;
}

export function headline(ctx, { needs, meetings, milestoneDates }) {
  const rows = needs.rows, total = rows.length + (needs.more || 0);
  const deadline = nearestDeadline(ctx, milestoneDates);
  const sources = [];
  let dl = null, nd = null, mt = null;
  if (deadline) {
    dl = `${deadline.name} is due ${dayLabel(deadline.date, ctx.today)}`;
    sources.push({ system: deadline.system, link: deadline.link, rule: deadline.rule });
  }
  let dominant = null;
  if (total) {
    const subjects = rows.map(r => r.subject), top = subjects[0];
    const same = subjects.every(s => s === top) && !needs.more;
    dominant = same ? top : null;
    nd = total === 1 ? `one thing needs you, on ${top}` : same ? `${numberWord(total)} things need you, all on ${top}` : `${numberWord(total)} things need you, starting with ${top}`;
    sources.unshift({ system: rows[0].sources[0].system, link: rows[0].href, rule: 'top of needs_you' });
  }
  const upcoming = meetings.find(m => ms(m.start) > ctx.now.getTime()) || null;
  if (upcoming) {
    const day = localDate(upcoming.start, ctx.tz), label = dayLabel(day, ctx.today);
    const when = `${label === 'today' ? '' : label + ' '}at ${localTime(upcoming.start, ctx.tz)}`;
    const same = dominant && ctx.topic({ text: upcoming.title }) && ctx.topic({ text: upcoming.title }).name === dominant;
    mt = same ? `your ${upcoming.title} ${when} is the place to settle ${total === 1 ? 'it' : 'most of them'}` : `your ${upcoming.title} ${when} is next`;
    sources.push({ system: 'calendar', link: upcoming.url || null, rule: 'next meeting that has not started' });
  }
  let text;
  if (dl && nd) text = `${dl}; ${nd}${mt ? `, and ${mt}` : ''}`;
  else if (dl) text = `${dl}${mt ? `; ${mt}` : ''}`;
  else if (nd) text = `${cap(nd)}${mt ? `, and ${mt}` : ''}`;
  else if (mt) text = `Nothing needs you right now, and ${mt}`;
  else text = 'Nothing needs you right now';
  return { text: `${text}.`, rule: 'Top of Needs you, the nearest deadline (a milestone date or a card due date; none is not mentioned) and the next meeting that has not started', sources: sources.length ? sources : [{ system: 'board', link: null, rule: 'top of needs_you' }] };
}
