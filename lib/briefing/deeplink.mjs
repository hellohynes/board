// A source URL as the link that opens the desktop app, when that app exists. Pure: the Slack team ids come from the caller,
// because a permalink names the workspace by host and the app link needs its team id.
// GitHub, Jira, Drive and Confluence have no app worth opening, so they stay web links (null here).

// teams: { 'dialpad.slack.com': 'T0YS8AK7X' }
export function deepLink(url, { slackTeams = {} } = {}) {
  let u;
  try { u = new URL(String(url || '')); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (host.endsWith('.slack.com')) {
    const m = /^\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})$/.exec(u.pathname);
    const team = slackTeams[host] || null;
    if (!m || !team || !/^[A-Z0-9]+$/.test(team)) return null; // no team id: the web link is the honest fallback
    const q = new URLSearchParams({ team, id: m[1], message: `${m[2]}.${m[3]}` });
    const thread = u.searchParams.get('thread_ts');
    if (thread && /^\d{10}\.\d{6}$/.test(thread)) q.set('thread_ts', thread);
    return `slack://channel?${q}`;
  }
  if (host === 'linear.app') {
    const m = /^\/([^/]+)\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?:\/|$)/.exec(u.pathname);
    return m ? `linear://${m[1]}/issue/${m[2].toUpperCase()}` : null;
  }
  return null;
}

// The setting is JSON: host -> team id. Anything malformed reads as no teams.
export function parseSlackTeams(text) {
  let v;
  try { v = JSON.parse(String(text || '')); } catch { return {}; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter(([h, t]) => /\.slack\.com$/i.test(h) && /^[A-Z0-9]{6,15}$/.test(String(t))).map(([h, t]) => [h.toLowerCase(), String(t)]));
}
