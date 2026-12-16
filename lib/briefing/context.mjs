// What every section reads: the board state, the inputs, the topic map and "now", prepared once per build.
import { resolveTopic, isPersonalStream, DEFAULT_AGENT_LOGINS } from './topicmap.mjs';
import { dataOf } from './inputs.mjs';
import { localDate, nextWorkingDay, normName, uniq, ms, isBotName, TZ } from './util.mjs';
import { loginToName, plainTitle } from './language.mjs';
import { meetingTopicOf } from './meetingtopics.mjs';

const firstNameOf = n => { const f = String(n || '').trim().split(/\s+/)[0]; return f || null; };
export const cardHref = id => '#card=' + encodeURIComponent(id); // the page's card deep link (next/src/lib/hash.js)

// Every real person name the inputs mention: Slack senders, calendar people, and whoever Linear, Jira, Drive or Confluence name.
function ctx0Names(inputs) {
  const d = s => dataOf(inputs, s);
  const names = [];
  for (const x of d('slack').items || []) if (x && !x.fromIsBot && !isBotName(x.fromName)) names.push(x.fromName);
  for (const e of d('calendar').events || []) { for (const a of (e && e.attendees) || []) names.push(a && a.name); if (e && e.organizer) names.push(e.organizer.name); }
  for (const s of ['linear', 'jira', 'drive', 'confluence']) for (const m of d(s).mentions || []) if (m && !isBotName(m.by)) names.push(m.by);
  for (const m of d('linear').milestones || []) for (const i of m.issues || []) names.push(i.assignee);
  for (const m of d('jira').versions || []) for (const i of m.issues || []) names.push(i.assignee);
  return names.filter(n => n && /\s/.test(String(n).trim()));
}

export function makeContext({ state = {}, inputs = {}, holding = [], topicMap = { topics: [] }, now = new Date(), tz = TZ, events = [], meetingKeywords = [] }) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const today = localDate(nowDate, tz), nextDay = nextWorkingDay(today);
  const board = state.board || { streams: [], cards: [] };
  const streams = new Map((board.streams || []).map(s => [s.id, s]));
  const personal = new Set((board.streams || []).filter(isPersonalStream).map(s => s.id));
  const cards = (board.cards || []).filter(c => !personal.has(c.stream));
  const cardsById = new Map(cards.map(c => [c.id, c]));
  const topic = q => resolveTopic(topicMap, q);
  // A PR is known by its number, else by what its title says.
  const prTopic = (repo, number, title) => topic({ pr: `${repo}#${number}` }) || topic({ text: title }) || topic({ title });
  // A PR the board knows is merged or closed (live state, which also holds the states kept across restarts).
  const doneStates = new Map(Object.entries((state.live && state.live.prs) || {}).filter(([, v]) => v && ['merged', 'closed'].includes(v.state)).map(([k, v]) => [k.toLowerCase(), v.state]));
  const prIsDone = (repo, number) => doneStates.has(`${repo}#${number}`.toLowerCase());
  const cardRows = new Map((state.cardQueue || []).map(r => [r.cardId, r]));
  const github = dataOf(inputs, 'github'), linear = dataOf(inputs, 'linear');
  const meNames = new Set(['me', 'i', 'you', 'josh', 'joshua', 'hynes'].concat(
    String((linear.me && linear.me.name) || '').toLowerCase().split(/\s+/).filter(Boolean),
    String((github.me && github.me.login) || '').toLowerCase()).filter(Boolean));
  const isMeName = name => { const n = normName(name); return !!n && (meNames.has(n) || n.split(' ').every(w => meNames.has(w))); };
  // The user's own agent accounts (overrides key agentLogins) are never a person and never need the user.
  const agents = new Set((Array.isArray(topicMap.agentLogins) ? topicMap.agentLogins : DEFAULT_AGENT_LOGINS).map(l => String(l).toLowerCase()));
  const isAgent = login => agents.has(String(login || '').toLowerCase());
  // A GitHub login as a person's name: the profile name when fetched, else the name Slack, the calendar or Linear/Jira know the same person by.
  const known = uniq([...(ctx0Names(inputs))]).filter(n => !isMeName(n));
  const ghNames = (github.users && typeof github.users === 'object') ? github.users : {};
  const personName = login => loginToName(login, { known, names: ghNames });
  // What to call a piece of work on a line: its effort, else the title in plain words (no commit prefix, ticket key or PR number).
  const subjectFor = (topicOrNull, title, max = 48) => (topicOrNull ? topicOrNull.name : plainTitle(title, max) || 'a pull request');
  // The name to greet: the first name of whoever the board's Linear key belongs to, else the user name setting in the topic-map overrides, else none.
  const userFirstName = firstNameOf((linear.me && linear.me.name) || topicMap.userName);
  const ctx = { userFirstName, state, inputs, holding, topicMap, meetingKeywords, now: nowDate, tz, today, nextDay, board, streams, cards, cardsById, personal, topic, prTopic, prIsDone, cardRows, events, isMeName, isAgent, personName, subjectFor, cardHref, data: s => dataOf(inputs, s) };
  ctx.meetingTopic = m => meetingTopicOf(ctx, m);
  ctx.meetings = meetingsOf(ctx);
  return ctx;
}

// Today's remaining meetings (ending after now) and the next working day's meetings, soonest first.
// A meeting's attendees are the other people: the calendar owner and the user's own names are left out.
// A mailing list invited to a meeting (android@dialpad.com named "Android") is not a person.
const isGroup = a => !/\s/.test(String(a.name).trim()) && !!a.email && a.email.split('@')[0].toLowerCase() === String(a.name).trim().toLowerCase();
function meetingsOf(ctx) {
  // A meeting the user has declined is not on their day: the calendar owner's own answer is "declined".
  const declined = e => (e.attendees || []).some(a => a && a.email && e.calendar && a.email.toLowerCase() === e.calendar.toLowerCase() && a.responded === 'declined');
  const events = (ctx.data('calendar').events || []).filter(e => e && e.start && !e.allDay && !declined(e));
  const mk = e => ({
    id: e.id, org: e.org || null, title: e.title || 'Meeting', start: e.start, end: e.end || e.start, url: e.url || null, meetingUrl: e.meetingUrl || null,
    description: e.description || '', docs: e.docs || [], organizer: e.organizer || null,
    attendees: uniq((e.attendees || []).filter(a => a && a.name && !(a.email && e.calendar && a.email.toLowerCase() === e.calendar.toLowerCase()) && !isGroup(a) && !ctx.isMeName(a.name)).map(a => a.name)),
  });
  const byStart = (a, b) => (ms(a.start) - ms(b.start)) || String(a.id).localeCompare(String(b.id));
  const todayLeft = events.filter(e => localDate(e.start, ctx.tz) === ctx.today && ms(e.end || e.start) > ctx.now.getTime()).map(mk).sort(byStart);
  const nextDay = events.filter(e => localDate(e.start, ctx.tz) === ctx.nextDay).map(mk).sort(byStart), next = nextDay[0];
  // `all` is what the Schedule shows: what is still to come today; once the last meeting of the day is over (or there was none, as on a weekend),
  // the first meeting of the next working day instead (Saturday and Sunday look at Monday).
  // `dueScope` is wider (every meeting of the next working day too): it is what makes a holding item due.
  return { today: todayLeft, next: next || null, all: todayLeft.length ? todayLeft : next ? [next] : [], dueScope: [...todayLeft, ...nextDay] };
}
