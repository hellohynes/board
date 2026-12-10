// The headline, from the top of Needs you, the nearest deadline and the next meeting:
//   "Config agent GA is Monday. Four things need you, all on it, and your 10:30 is the place to settle most of them."
// It leads with the deadline (an effort's own "GA is Monday", a milestone date, a card due date), counts the Needs-you rows that belong to the
// effort that has it, and names the meeting only when its title or attendees link to that effort through the topic map.
import { cap, numberWord, dayLabel, localTime, localDate, ms } from './util.mjs';
import { nearestDeadline, dueOf } from './deadlines.mjs';

export { dueOf };

// "10:30" for the user's own day: the clock reads the same without the AM or PM.
const shortTime = (v, tz) => localTime(v, tz).replace(/ (?:AM|PM)$/, '');

export function headline(ctx, { needs, efforts = [], meetings }) {
  const rows = needs.rows, total = rows.length + (needs.more || 0);
  const deadline = nearestDeadline(ctx);
  const sources = [];
  let dl = null, nd = null, mt = null;
  if (deadline) {
    dl = deadline.word ? `${deadline.name} ${deadline.word} is ${dayLabel(deadline.date, ctx.today)}` : `${deadline.name} is due ${dayLabel(deadline.date, ctx.today)}`;
    sources.push({ system: deadline.system, link: deadline.link, rule: deadline.rule });
  }
  const onIt = deadline && deadline.topicId ? efforts.filter(e => e === deadline.topicId).length : 0;
  if (total) {
    const top = rows[0].subject;
    if (onIt && onIt === total) nd = total === 1 ? 'one thing needs you, and it is on it' : `${numberWord(total)} things need you, all on it`;
    else if (onIt) nd = `${numberWord(total)} things need you, ${numberWord(onIt)} of them on it`;
    else nd = total === 1 ? `one thing needs you, on ${top}` : `${numberWord(total)} things need you, starting with ${top}`;
    sources.unshift({ system: rows[0].sources[0].system, link: rows[0].href, rule: 'top of needs_you' });
  }
  const upcoming = meetings.find(m => ms(m.start) > ctx.now.getTime()) || null;
  if (upcoming) {
    const label = dayLabel(localDate(upcoming.start, ctx.tz), ctx.today);
    if (onIt) {
      const link = ctx.topic({ text: upcoming.title }) || ctx.topic({ text: upcoming.attendees.join(' ') });
      if (link && link.id === deadline.topicId) {
        const day = label === 'today' ? '' : label === 'tomorrow' ? "tomorrow's " : `${label} `;
        mt = `your ${day}${shortTime(upcoming.start, ctx.tz)} is the place to settle ${onIt === 1 ? 'it' : 'most of them'}`;
      }
    } else {
      mt = `your ${upcoming.title} ${label === 'today' ? '' : label + ' '}at ${localTime(upcoming.start, ctx.tz)} is next`;
    }
    if (mt) sources.push({ system: 'calendar', link: upcoming.url || null, rule: onIt ? 'next meeting that has not started, linked to the effort by the topic map' : 'next meeting that has not started' });
  }
  const tail = nd ? `${cap(nd)}${mt ? `, and ${mt}` : ''}` : mt ? `Nothing needs you right now, and ${mt}` : 'Nothing needs you right now';
  const text = dl ? `${dl}. ${tail}` : tail;
  return { text: `${text}.`, rule: "Top of Needs you, the nearest deadline (an effort's own words, a milestone date or a card due date; none is not mentioned) and the next meeting that has not started", sources: sources.length ? sources : [{ system: 'board', link: null, rule: 'top of needs_you' }] };
}
