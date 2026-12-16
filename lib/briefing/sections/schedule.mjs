// Schedule: what is still to come today; once the last meeting is over (and all weekend), the first meeting of the next working day instead.
// Each meeting has a "Potential agenda" of up to four bullets, each citing where it came from. Bullets come from (in this order): what waits on
// the user on the effort the meeting links to (the Needs-you groups of that effort), holding items for these people, action items and open questions
// from the last two meetings with the same people, what happened on that effort since that last meeting (cards, merged PRs, closed tickets),
// mentions by an attendee since then (Slack, Drive, Confluence), then the calendar description and attached docs.
// Every group gets one bullet before any group gets a second, so a long recap cannot push out the rest.
import { rowId, plural, localTime, normName, sameName, firstName, isBotName, LIMITS, ms, monthDay, localDate } from '../util.mjs';
import { shortPhrase, firstSentence, joinNames } from '../language.mjs';
import { needsGroups } from './needs.mjs';
import { topicActivity } from '../meetingtopics.mjs';

// A bullet's text is a whole sentence or a clause-cut phrase, never cut with an ellipsis.
const brief = (t, n) => firstSentence(t, n) || shortPhrase(t, n);
const hasName = (names, n) => (names || []).some(x => sameName(x, n));

// Recaps of earlier meetings with the same people: the title matches, or at least half of the other attendees were there.
function lastRecaps(ctx, m) {
  const recaps = (ctx.data('transcripts').recaps || []).filter(r => r && ms(r.date) != null && ms(r.date) < ms(m.start));
  const same = r => {
    if (normName(r.title) === normName(m.title)) return true;
    if (!m.attendees.length) return false;
    const there = m.attendees.filter(a => hasName(r.attendees, a)).length;
    return there >= Math.max(1, Math.ceil(m.attendees.length / 2));
  };
  return recaps.filter(same).sort((a, b) => ms(b.date) - ms(a.date)).slice(0, 2);
}

const GROUP_TURN = 1;
function agendaFor(ctx, m) {
  const groups = [], used = [];
  const group = () => { const g = []; groups.push(g); return (system, kind, text, url, rule, source) => { g.push({ text, url: url || null, kind, system, rule, source }); }; };
  const attendeeHit = name => hasName(m.attendees, name);

  // 1. the board's work on the effort this meeting is about: what waits on the user there, one bullet per piece of work
  const topic = ctx.meetingTopic(m);
  const waiting = group();
  if (topic) {
    for (const g of needsGroups(ctx)) if (g.topic && g.topic.id === topic.id && g.bullet) waiting('board', g.kind === 'comments' ? 'thread' : 'question', g.bullet.text, g.bullet.url, `The board links this meeting to ${topic.name} and has something waiting on you there`, g.kind === 'comments' ? 'PR thread' : 'Card');
  }
  // 2. holding items for these people
  const holding = group();
  for (const h of ctx.holding || []) {
    const rw = h.returnsWhen || {};
    if (h.status === 'done' || rw.type !== 'meeting' || !attendeeHit(rw.person)) continue;
    holding('holding', 'agenda', `You asked me to raise: ${brief(h.text, 100)}`, null, `You asked to raise this when you meet ${rw.person}`, 'Holding');
  }
  // 3. the last two meetings with these people
  const recapBullets = group();
  const recaps = lastRecaps(ctx, m);
  for (const r of recaps) {
    const day = monthDay(localDate(r.date, ctx.tz));
    for (const a of r.actionItems || []) if (!a.owner || ctx.isMeName(a.owner)) recapBullets('transcripts', 'agenda', `From ${day}: ${brief(a.text, 100)}`, r.url, `Action item from your meeting "${shortPhrase(r.title, 40)}" on ${day} with the same people`, `Recap ${day}`);
    for (const q of r.openQuestions || []) recapBullets('transcripts', 'question', `Still open from ${day}: ${brief(q, 100)}`, r.url, `Open question from your meeting "${shortPhrase(r.title, 40)}" on ${day} with the same people`, `Recap ${day}`);
  }
  // 4. what happened on this effort since the last of those meetings (or in the last week when there is none; the fetched data reaches back 14 days)
  const since = recaps.length ? ms(recaps[0].date) : ctx.now.getTime() - 7 * 864e5;
  const activity = group();
  if (topic) for (const a of topicActivity(ctx, topic, since).slice(0, LIMITS.agenda_per_meeting)) activity('board', a.kind, a.text, a.url, a.rule, a.source);
  // 5. an attendee tagged you since then
  const mentions = group();
  for (const s of ctx.data('slack').items || []) {
    if (!s || !s.addressedToMe || s.iReplied || s.iReacted || s.fromIsBot || isBotName(s.fromName) || !attendeeHit(s.fromName) || !(ms(s.ts) > since)) continue;
    mentions('slack', 'thread', `${s.fromName} in Slack ${s.channel || ''}: ${brief(s.text, 80)}`.replace(/\s+:/, ':'), s.permalink, 'An attendee tagged you in Slack since your last meeting with these people', 'Slack');
  }
  for (const [system, label] of [['drive', 'Drive'], ['confluence', 'Confluence']]) {
    for (const d of ctx.data(system).mentions || []) {
      if (!d || isBotName(d.by) || !attendeeHit(d.by) || !(ms(d.createdAt) > since)) continue;
      mentions(system, 'doc', `${d.by} in ${label} "${shortPhrase(d.title, 50)}": ${brief(d.text, 70)}`, d.url, `An attendee mentioned you in ${label} since your last meeting with these people`, label);
    }
  }
  // 6. what the invite itself says
  const invite = group();
  for (const line of String(m.description || '').split(/\r?\n/).map(l => l.trim()).filter(l => /^([-*•]|\d+[.)])\s+/.test(l)).slice(0, 2)) invite('calendar', 'agenda', brief(line.replace(/^([-*•]|\d+[.)])\s+/, ''), 110), m.url, 'Listed in the calendar invite description', 'Invite');
  for (const d of m.docs || []) invite('calendar', 'doc', `Doc: ${shortPhrase(d.title, 70)}`, d.url, 'Attached to the calendar invite', 'Invite');

  // Each group's first bullet comes first, then what is left fills the free places; the bullets keep the groups' order.
  const take = new Set();
  const room = () => LIMITS.agenda_per_meeting - take.size;
  for (const g of groups) for (const i of g.slice(0, GROUP_TURN)) if (room() > 0) take.add(i);
  for (const g of groups) for (const i of g) if (room() > 0) take.add(i);
  const top = groups.flat().filter(i => take.has(i));
  for (const i of top) if (!used.includes(i.system)) used.push(i.system);
  return { items: top, used, rules: top.map(i => ({ system: i.system, link: i.url, rule: i.rule })) };
}

// "Sarah, Alex and Michele": first names, in full only when two people share one.
function who(m) {
  const first = m.attendees.map(firstName), dup = new Set(first.filter((f, i) => first.indexOf(f) !== i));
  const names = m.attendees.slice(0, 3).map(n => (dup.has(firstName(n)) ? n : firstName(n)));
  if (m.attendees.length > 3) names.push(`${m.attendees.length - 3} more`);
  return names.length ? ` with ${joinNames(names)}` : '';
}

// The page puts the day and time in front of the title, so the sentence does not say them again.
function meetingRow(ctx, m) {
  const day = localDate(m.start, ctx.tz);
  const ag = agendaFor(ctx, m);
  const topic = ctx.meetingTopic(m); // the effort a meeting belongs to says which org it is: Ada's sync lives on a Dialpad calendar
  const rest = `${who(m)}: ${ag.items.length ? `${plural(ag.items.length, 'thing')} to cover` : 'Nothing to prepare'}`;
  const href = m.url || m.meetingUrl || null;
  const seen = new Set();
  const sources = [{ system: 'calendar', link: href, rule: day === ctx.today ? 'Meeting on your calendar that ends after now today' : 'First meeting on your calendar on the next working day' },
    ...ag.rules.filter(r => { const k = r.system + r.rule; return seen.has(k) ? false : seen.add(k); })];
  return {
    id: rowId('calendar', m.id), org: (topic && topic.org) || m.org, subject: m.title, rest, href, refs: [], mine: true,
    detail: { summary: `${localTime(m.start, ctx.tz)} to ${localTime(m.end, ctx.tz)}${m.attendees.length ? ` with ${m.attendees.join(', ')}` : ''}`, items: ag.items.map(({ text, url, kind, source }) => ({ text, url, kind, source })) },
    sources, action: { kind: 'open', label: 'Open', draft: null },
    meeting: { start: m.start, end: m.end, attendees: m.attendees },
  };
}

export function schedule(ctx) {
  return { rows: ctx.meetings.all.map(m => meetingRow(ctx, m)), more: 0 };
}
