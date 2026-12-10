import { ATLASSIAN } from './tools.mjs';
import { frame, daysAgoDate, isObj, isIso, str } from './common.mjs';

function task(now) {
  const d14 = daysAgoDate(Date.parse(now), 14);
  return `Find Confluence comments and @mentions addressed to the user, written in the last 14 days (since ${d14}), by people (not bots or automated notifications).
How: find the user's Atlassian account with atlassianUserInfo and the site with getAccessibleAtlassianResources. Search with searchConfluence using CQL such as: mention = currentUser() and lastmodified >= "${d14}"; and type = comment and mention = currentUser() and created >= "${d14}". Also check pages the user created or contributed to that changed in the window (contributor = currentUser() and lastmodified >= "${d14}") for new comments, using getConfluenceContent, or discover and executeRead for read operations that list a page's footer and inline comments. Keep at most 15 pages. Keep only comments that @mention the user or reply in the user's own comment thread.
Item of data.mentions: {"system":"confluence","title":"page title","by":"name of the commenter","byAvatar":null,"text":"the comment text, at most 400 characters","createdAt":"ISO 8601 UTC","url":"link to the page or comment"}
Set data to {"mentions":[...]}; an empty list is a valid answer when you really looked. "checked" is the number of pages and comments you opened or searched results you inspected.`;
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
  source: 'confluence', staleMs: 6 * 3600e3, intervalMs: 2 * 3600e3, model: 'sonnet', timeoutMs: 8 * 60e3,
  logins: [{ org: 'dialpad', label: 'Dialpad', configDir: null }],
  connectors: ['claude.ai Atlassian MCP'],
  tools: ATLASSIAN, arrays: ['mentions'], primary: ['mentions'],
  prompt: ({ now, login }) => frame({ source: 'confluence', org: login.org, orgLabel: login.label, now, task: task(now) }),
  check,
  summary: c => `${c.mentions || 0} comments or mentions (last 14 days)`,
};
