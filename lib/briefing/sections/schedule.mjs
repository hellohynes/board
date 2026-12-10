// Schedule: today's remaining meetings and the first meeting of the next working day, each with a mini agenda of up to four
// linked bullets. Bullets come from (in this order): holding items for these people, the board's open decisions on the linked
// effort, action items and open questions from the last two meetings with the same people, mentions by an attendee since
// that last meeting (Slack, Drive, Confluence), then the calendar description and attached docs.
import { rowId, plural, localTime, normName, sameName, firstName, isBotName, LIMITS, ms, monthDay, localDate } from '../util.mjs';
import { shortPhrase, firstSentence, joinNames } from '../language.mjs';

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

function agendaFor(ctx, m) {
  const items = [], used = [];
  const add = (system, kind, text, url, rule) => { items.push({ text, url: url || null, kind, system, rule }); };
  const attendeeHit = name => hasName(m.attendees, name);

  // 1. holding items for these people
  for (const h of ctx.holding || []) {
    const rw = h.returnsWhen || {};
    if (h.status === 'done' || rw.type !== 'meeting' || !attendeeHit(rw.person)) continue;
    add('holding', 'agenda', `Raise: ${brief(h.text, 100)}`, null, `You asked to raise this when you meet ${rw.person}`);
  }
  // 2. the board's open decisions on the effort this meeting is about
  const topic = ctx.topic({ text: m.title }) || ctx.topic({ text: m.attendees.join(' ') });
  if (topic) {
    const open = (ctx.state.queue || []).filter(q => q.kind === 'card' && q.effortId === topic.streamId && !q.later && Number(q.requiredQuestions) > 0 && ctx.cardsById.has(q.cardId));
    if (open.length) {
      const n = open.reduce((s, q) => s + Number(q.requiredQuestions), 0);
      add('board', 'question', `${plural(n, 'open decision')} on ${topic.name}, across ${plural(open.length, 'card')}`, ctx.cardHref(open[0].cardId), `The board links this meeting to ${topic.name} and has decisions waiting on you`);
    }
  }
  // 3. the last two meetings with these people
  const recaps = lastRecaps(ctx, m);
  for (const r of recaps) {
    const day = monthDay(localDate(r.date, ctx.tz));
    for (const a of r.actionItems || []) if (!a.owner || ctx.isMeName(a.owner)) add('transcripts', 'agenda', `From ${day}: ${brief(a.text, 100)}`, r.url, `Action item from your meeting "${shortPhrase(r.title, 40)}" on ${day} with the same people`);
    for (const q of r.openQuestions || []) add('transcripts', 'question', `Still open from ${day}: ${brief(q, 100)}`, r.url, `Open question from your meeting "${shortPhrase(r.title, 40)}" on ${day} with the same people`);
  }
  // 4. an attendee tagged you since the last of those meetings (or in the last week when there is none)
  const since = recaps.length ? ms(recaps[0].date) : ctx.now.getTime() - 7 * 864e5;
  for (const s of ctx.data('slack').items || []) {
    if (!s || !s.addressedToMe || s.iReplied || s.iReacted || s.fromIsBot || isBotName(s.fromName) || !attendeeHit(s.fromName) || !(ms(s.ts) > since)) continue;
    add('slack', 'thread', `${s.fromName} in Slack ${s.channel || ''}: ${brief(s.text, 80)}`.replace(/\s+:/, ':'), s.permalink, 'An attendee tagged you in Slack since your last meeting with these people');
  }
  for (const [system, label] of [['drive', 'Drive'], ['confluence', 'Confluence']]) {
    for (const d of ctx.data(system).mentions || []) {
      if (!d || isBotName(d.by) || !attendeeHit(d.by) || !(ms(d.createdAt) > since)) continue;
      add(system, 'doc', `${d.by} in ${label} "${shortPhrase(d.title, 50)}": ${brief(d.text, 70)}`, d.url, `An attendee mentioned you in ${label} since your last meeting with these people`);
    }
  }
  // 5. what the invite itself says
  for (const line of String(m.description || '').split(/\r?\n/).map(l => l.trim()).filter(l => /^([-*•]|\d+[.)])\s+/.test(l)).slice(0, 2)) add('calendar', 'agenda', brief(line.replace(/^([-*•]|\d+[.)])\s+/, ''), 110), m.url, 'Listed in the calendar invite description');
  for (const d of m.docs || []) add('calendar', 'doc', `Doc: ${shortPhrase(d.title, 70)}`, d.url, 'Attached to the calendar invite');

  const top = items.slice(0, LIMITS.agenda_per_meeting);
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
  const topic = ctx.topic({ text: m.title }); // the effort a meeting belongs to says which org it is: Ada's sync lives on a Dialpad calendar
  const rest = `${who(m)}: ${ag.items.length ? `${plural(ag.items.length, 'thing')} to cover` : 'Nothing to prepare'}`;
  const href = m.url || m.meetingUrl || null;
  const seen = new Set();
  const sources = [{ system: 'calendar', link: href, rule: day === ctx.today ? 'Meeting on your calendar that ends after now today' : 'First meeting on your calendar on the next working day' },
    ...ag.rules.filter(r => { const k = r.system + r.rule; return seen.has(k) ? false : seen.add(k); })];
  return {
    id: rowId('calendar', m.id), org: (topic && topic.org) || m.org, subject: m.title, rest, href, refs: [], mine: true,
    detail: { summary: `${localTime(m.start, ctx.tz)} to ${localTime(m.end, ctx.tz)}${m.attendees.length ? ` with ${m.attendees.join(', ')}` : ''}`, items: ag.items.map(({ text, url, kind }) => ({ text, url, kind })) },
    sources, action: { kind: 'open', label: 'Open', draft: null },
    meeting: { start: m.start, end: m.end, attendees: m.attendees },
  };
}

export function schedule(ctx) {
  return { rows: ctx.meetings.all.map(m => meetingRow(ctx, m)), more: 0 };
}
