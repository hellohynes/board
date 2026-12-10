import { DRIVE } from './tools.mjs';
import { frame, daysAgoDate, isObj, isIso, str } from './common.mjs';

function task(now) {
  const d14 = daysAgoDate(Date.parse(now), 14);
  return `Find comments, @mentions and assigned action items addressed to the user in Google Drive files, written in the last 14 days (since ${d14}), by people (not bots or automated notifications).
How: (1) search_files with includeRichMetadata true and the query "followUp = 'any'" to list files with open follow-ups for the user; (2) search_files with "sharedWithMe = true and modifiedTime > '${d14}T00:00:00Z'" and list_recent_files, both with excludeContentSnippets true, and keep files whose last_commented_time is inside the window; (3) for each candidate (at most 15 files), call read_file_content with includeComments true and read the comment threads. Keep only comments that @mention the user, are assigned to the user, or reply in a thread the user started.
Item of data.mentions: {"system":"drive","title":"file title","by":"name of the commenter","byAvatar":null,"text":"the comment text, at most 400 characters","createdAt":"ISO 8601 UTC","url":"link to the file"}
Set data to {"mentions":[...]}; an empty list is a valid answer when you really looked. "checked" is the number of files whose comments you opened or whose metadata you inspected.`;
}

function check(data) {
  const problems = [];
  if (!Array.isArray(data.mentions)) problems.push('data.mentions is missing');
  (Array.isArray(data.mentions) ? data.mentions : []).forEach((m, i) => {
    if (!isObj(m) || !str(m.title) || !str(m.by) || !str(m.text) || !isIso(m.createdAt)) problems.push(`mentions[${i}] needs title, by, text and createdAt`);
  });
  return { problems, notes: [] };
}

export default {
  source: 'drive', staleMs: 6 * 3600e3, intervalMs: 2 * 3600e3, model: 'sonnet', timeoutMs: 8 * 60e3,
  logins: [{ org: 'dialpad', label: 'Dialpad', configDir: null }],
  connectors: ['claude.ai Google Drive'],
  tools: DRIVE, arrays: ['mentions'], primary: ['mentions'],
  prompt: ({ now, login }) => frame({ source: 'drive', org: login.org, orgLabel: login.label, now, task: task(now) }),
  check,
  summary: c => `${c.mentions || 0} comments or mentions (last 14 days)`,
};
