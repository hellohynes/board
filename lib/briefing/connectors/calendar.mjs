import { CALENDAR } from './tools.mjs';
import { frame, nyMidnight, isObj, isIso, str } from './common.mjs';

const RESPONSES = ['accepted', 'declined', 'tentative', 'needsAction'];

function task(now) {
  const ms = Date.parse(now);
  const from = nyMidnight(ms, 0), to = nyMidnight(ms, 3);
  return `Read the user's own primary Google Calendar. Window: ${from} up to ${to} (the start of today through the end of the second day after today, New York time). Use list_events on the primary calendar with that window as local New York times (no offset, no trailing Z), orderBy startTime, and page until nextPageToken is empty. Use get_event only when a listing lacks the attendees or the response status.

For each event decide:
- Work events go in data.events. Leave out clearly personal events (family, medical, errands, haircut, personal reminders, birthdays) and focus-time or working-location blocks.
- All-day out-of-office, holiday and time-off entries go in data.ooo, not in data.events.
- Keep events the user declined; mark them with responded "declined" (a later step drops them).

data.events item:
{"id":"event id","calendar":"the user's own email address on this event (the attendee flagged self, else the calendar id)","title":"...","start":"ISO 8601 UTC","end":"ISO 8601 UTC","allDay":false,
 "attendees":[{"name":"...","email":"...","responded":"accepted|declined|tentative|needsAction"}],"organizer":{"name":"...","email":"..."},
 "description":"plain text, at most 400 characters, empty string if none","docs":[{"title":"...","url":"..."}],"meetingUrl":"video link or null","url":"the event's own calendar link or null"}
Rules for attendees: at most 15, and the user's own entry (the one flagged self) is always one of them, with the user's own response in "responded". The item's "calendar" must equal that own entry's email. An event with no attendee list at all (only the user) has "attendees":[]. docs are Drive or Docs links attached to the event.
data.ooo item: {"title":"...","start":"ISO","end":"ISO","who":"name"}
Set data to {"events":[...],"ooo":[...]}. "checked" is the number of events the listing returned, personal and declined ones included.`;
}

// Hard problems make the run malformed (nothing is stored). Soft ones go to the envelope's errors and the event stays.
function check(data) {
  const problems = [], notes = [];
  if (!Array.isArray(data.events)) problems.push('data.events is missing');
  if (data.ooo !== undefined && !Array.isArray(data.ooo)) problems.push('data.ooo is not an array');
  (Array.isArray(data.events) ? data.events : []).forEach((e, i) => {
    const at = `events[${i}]`;
    if (!isObj(e)) { problems.push(`${at} is not an object`); return; }
    if (!str(e.id)) problems.push(`${at} has no id`);
    if (!str(e.title)) problems.push(`${at} has no title`);
    if (!isIso(e.start) || !isIso(e.end)) problems.push(`${at} (${e.title}) has no valid start and end`);
    if (typeof e.allDay !== 'boolean') problems.push(`${at} allDay is not a boolean`);
    if (!str(e.calendar)) problems.push(`${at} has no calendar owner email`);
    if (!Array.isArray(e.attendees)) { problems.push(`${at} has no attendees array`); return; }
    for (const a of e.attendees) if (!isObj(a) || !RESPONSES.includes(a.responded)) problems.push(`${at} (${e.title}) has an attendee with responded ${JSON.stringify(isObj(a) ? a.responded : a)}`);
    if (e.attendees.length && str(e.calendar) && !e.attendees.some(a => isObj(a) && String(a.email || '').toLowerCase() === e.calendar.toLowerCase())) {
      notes.push(`calendar: "${e.title}" lists no attendee for ${e.calendar}, so a decline of it cannot be seen`);
    }
  });
  return { problems, notes };
}

export default {
  source: 'calendar', staleMs: 30 * 60e3, intervalMs: 30 * 60e3, model: 'haiku', timeoutMs: 4 * 60e3,
  logins: [{ org: 'dialpad', label: 'Dialpad', configDir: null }, { org: 'ada', label: 'Ada', configDir: '~/.claude-ada' }],
  connectors: ['claude.ai Google Calendar'],
  tools: CALENDAR, arrays: ['events', 'ooo'], primary: ['events'],
  prompt: ({ now, login }) => frame({ source: 'calendar', org: login.org, orgLabel: login.label, now, task: task(now) }),
  check,
  summary: c => `${c.events || 0} work events`,
};
