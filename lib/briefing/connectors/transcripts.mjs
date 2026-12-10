import { GMAIL } from './tools.mjs';
import { frame, daysAgoDate, isObj, isIso, str } from './common.mjs';

const KINDS = ['dialpad_meetings', 'wispr', 'other'];

function task(now) {
  const d21 = daysAgoDate(Date.parse(now), 21);
  return `Collect recaps of the user's meetings from the last 3 weeks. The recaps arrive as Dialpad AI Recap emails in the user's Gmail. Use search_threads with a query such as: "Recap" (from:dialpad OR subject:"AI Recap") after:${d21}, then open each thread (at most 15, newest first) with get_thread to read the recap body: the summary, action items and open questions. If a body cannot be read, still list the meeting with empty actionItems and openQuestions and say so in "note".
Item of data.recaps: {"title":"meeting title","date":"ISO 8601 UTC of the meeting or the email","attendees":["names, the user included"],"actionItems":[{"text":"...","owner":"name or null"}],"openQuestions":["..."],"url":"link to the email thread","kind":"dialpad_meetings","note":null}
Only list what the email says; never infer action items. Keep text short (each at most 300 characters).
Set data to {"recaps":[...]}. "checked" is the number of email threads you found or opened.`;
}

function check(data) {
  const problems = [];
  if (!Array.isArray(data.recaps)) problems.push('data.recaps is missing');
  (Array.isArray(data.recaps) ? data.recaps : []).forEach((r, i) => {
    if (!isObj(r) || !str(r.title) || !isIso(r.date)) { problems.push(`recaps[${i}] needs title and date`); return; }
    if (!Array.isArray(r.attendees) || !Array.isArray(r.actionItems) || !Array.isArray(r.openQuestions)) problems.push(`recaps[${i}] needs attendees, actionItems and openQuestions arrays`);
    if (r.kind !== undefined && !KINDS.includes(r.kind)) problems.push(`recaps[${i}] has kind ${JSON.stringify(r.kind)}`);
  });
  return { problems, notes: [] };
}

export default {
  source: 'transcripts', staleMs: 6 * 3600e3, intervalMs: 2 * 3600e3, model: 'haiku', timeoutMs: 8 * 60e3,
  logins: [{ org: 'dialpad', label: 'Dialpad', configDir: null }],
  connectors: ['claude.ai Gmail'],
  tools: GMAIL, arrays: ['recaps'], primary: ['recaps'],
  prompt: ({ now, login }) => frame({ source: 'transcripts', org: login.org, orgLabel: login.label, now, task: task(now) }),
  check,
  summary: c => `${c.recaps || 0} meeting recaps (last 3 weeks)`,
};
