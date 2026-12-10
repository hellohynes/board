// What every section reads: the board state, the inputs, the topic map and "now", prepared once per build.
import { resolveTopic, isPersonalStream } from './topicmap.mjs';
import { dataOf } from './inputs.mjs';
import { localDate, nextWorkingDay, normName, uniq, ms, TZ } from './util.mjs';

export const cardHref = id => '#card=' + encodeURIComponent(id); // the page's card deep link (next/src/lib/hash.js)

export function makeContext({ state = {}, inputs = {}, holding = [], topicMap = { topics: [] }, now = new Date(), tz = TZ, events = [] }) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const today = localDate(nowDate, tz), nextDay = nextWorkingDay(today);
  const board = state.board || { streams: [], cards: [] };
  const streams = new Map((board.streams || []).map(s => [s.id, s]));
  const personal = new Set((board.streams || []).filter(isPersonalStream).map(s => s.id));
  const cards = (board.cards || []).filter(c => !personal.has(c.stream));
  const cardsById = new Map(cards.map(c => [c.id, c]));
  const topic = q => resolveTopic(topicMap, q);
  // A PR is known by its number, else by what its title says.
  const prTopic = (repo, number, title) => topic({ pr: `${repo}#${number}` }) || topic({ text: title });
  const cardRows = new Map((state.cardQueue || []).map(r => [r.cardId, r]));
  const github = dataOf(inputs, 'github'), linear = dataOf(inputs, 'linear');
  const meNames = new Set(['me', 'i', 'you', 'josh', 'joshua', 'hynes'].concat(
    String((linear.me && linear.me.name) || '').toLowerCase().split(/\s+/).filter(Boolean),
    String((github.me && github.me.login) || '').toLowerCase()).filter(Boolean));
  const isMeName = name => { const n = normName(name); return !!n && (meNames.has(n) || n.split(' ').every(w => meNames.has(w))); };
  const ctx = { state, inputs, holding, topicMap, now: nowDate, tz, today, nextDay, board, streams, cards, cardsById, personal, topic, prTopic, cardRows, events, isMeName, cardHref, data: s => dataOf(inputs, s) };
  ctx.meetings = meetingsOf(ctx);
  return ctx;
}

// Today's remaining meetings (ending after now) and the first meeting of the next working day, soonest first.
// A meeting's attendees are the other people: the calendar owner and the user's own names are left out.
function meetingsOf(ctx) {
  const events = (ctx.data('calendar').events || []).filter(e => e && e.start && !e.allDay);
  const mk = e => ({
    id: e.id, org: e.org || null, title: e.title || 'Meeting', start: e.start, end: e.end || e.start, url: e.url || null, meetingUrl: e.meetingUrl || null,
    description: e.description || '', docs: e.docs || [], organizer: e.organizer || null,
    attendees: uniq((e.attendees || []).filter(a => a && a.name && !(a.email && e.calendar && a.email.toLowerCase() === e.calendar.toLowerCase()) && !ctx.isMeName(a.name)).map(a => a.name)),
  });
  const byStart = (a, b) => (ms(a.start) - ms(b.start)) || String(a.id).localeCompare(String(b.id));
  const todayLeft = events.filter(e => localDate(e.start, ctx.tz) === ctx.today && ms(e.end || e.start) > ctx.now.getTime()).map(mk).sort(byStart);
  const nextDay = events.filter(e => localDate(e.start, ctx.tz) === ctx.nextDay).map(mk).sort(byStart), next = nextDay[0];
  // `all` is what the Schedule shows; `dueScope` is every meeting today and on the next working day, which is what makes a holding item due.
  return { today: todayLeft, next: next || null, all: next ? [...todayLeft, next] : todayLeft, dueScope: [...todayLeft, ...nextDay] };
}
