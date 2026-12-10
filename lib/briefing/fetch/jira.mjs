// Jira input for the briefing (org dialpad). Read-only REST calls with the same credentials the Jira CLI uses:
// the API token file (JIRA_API_TOKEN_FILE or ~/.config/jira/api-token) and the CLI's own config for the login
// and site. The token is read per run, sent only in the Authorization header, and never logged or written out.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { DAY, wait, nowMs, iso, dayKey, envelope, scrubber, cleanText, plural } from './common.mjs';

const DEFAULT_SERVER = 'https://dialpad.atlassian.net';
const MAX_PAGES = 8;

const toIso = v => { const t = Date.parse(v); return Number.isFinite(t) ? iso(t) : null; };

// Atlassian document format -> plain text: paragraphs and breaks become newlines, mentions become @name.
export function adfText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  const kids = n => (n.content || []).map(adfText).join('');
  switch (node.type) {
    case 'text': return node.text || '';
    case 'mention': return (node.attrs && node.attrs.text) || '@someone';
    case 'hardBreak': return '\n';
    case 'emoji': return (node.attrs && (node.attrs.text || node.attrs.shortName)) || '';
    case 'inlineCard': return (node.attrs && node.attrs.url) || '';
    case 'doc': return (node.content || []).map(adfText).join('\n').replace(/\n+$/, '');
    default: return kids(node);
  }
}
const mentionsAccount = (node, id) => !!node && typeof node === 'object' && ((node.type === 'mention' && node.attrs && node.attrs.id === id) || (Array.isArray(node.content) && node.content.some(c => mentionsAccount(c, id))));
const isBotUser = u => !u || u.accountType === 'app' || /\b(bot|automation)\b/i.test(String(u.displayName || ''));

export async function fetchJira({ fetchImpl = globalThis.fetch, now = Date.now, tz = 'America/New_York', sleep = wait, pauseMs = 150, readFile = p => readFileSync(p, 'utf8'), env = process.env } = {}) {
  const t0 = nowMs(now);
  const base = { source: 'jira', orgs: ['dialpad'], now: t0 };
  const tokenFile = env.JIRA_API_TOKEN_FILE || homedir() + '/.config/jira/api-token';
  let token = '';
  try { token = String(readFile(tokenFile)).trim(); } catch { token = ''; }
  if (!token) return envelope({ ...base, status: 'not_connected', summary: 'no Jira token', errors: ['jira: no Jira API token file; run the Jira CLI login'] });
  // The CLI's config names the login and the site; env wins if set.
  let cfg = '';
  try { cfg = String(readFile(env.JIRA_CONFIG_FILE || homedir() + '/.config/.jira/.config.yml')); } catch { cfg = ''; }
  const field = k => { const m = new RegExp(`^${k}:\\s*(\\S+)`, 'm').exec(cfg); return m ? m[1] : null; };
  const login = env.JIRA_LOGIN || field('login'), server = String(env.JIRA_SERVER || field('server') || DEFAULT_SERVER).replace(/\/+$/, '');
  if (!login) return envelope({ ...base, status: 'not_connected', summary: 'no Jira login', errors: ['jira: no login in the Jira CLI config'] });

  const scrub = scrubber([token, Buffer.from(`${login}:${token}`).toString('base64')]);
  const authorization = 'Basic ' + Buffer.from(`${login}:${token}`).toString('base64');
  const errors = [];
  let calls = 0;
  const get = async path => {
    if (calls++) await sleep(pauseMs);
    let res;
    try { res = await fetchImpl(server + path, { method: 'GET', headers: { authorization, accept: 'application/json' } }); } catch (e) { return { error: `request failed: ${(e && e.message) || e}` }; }
    if (!res.ok) return { error: `HTTP ${res.status}`, status: res.status };
    try { return { data: await res.json() }; } catch { return { error: 'unreadable response' }; }
  };
  const part = name => async (path) => { const r = await get(path); if (r.error) { errors.push(`jira ${name}: ${scrub(r.error)}`); return null; } return r.data; };
  // JQL search, following nextPageToken, capped. Returns every issue read, or null when the first page failed.
  const search = async (name, jql, fields, { pages = MAX_PAGES, size = 50 } = {}) => {
    const out = [];
    let next = null;
    for (let i = 0; i < pages; i += 1) {
      const d = await part(name)(`/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=${fields}&maxResults=${size}${next ? `&nextPageToken=${encodeURIComponent(next)}` : ''}`);
      if (!d) return out.length ? out : null;
      out.push(...(d.issues || []));
      next = d.nextPageToken || null;
      if (!next) break;
    }
    return out;
  };

  const meRes = await get('/rest/api/3/myself');
  if (meRes.error || !meRes.data || !meRes.data.accountId) {
    const why = meRes.status === 401 || meRes.status === 403 ? `Jira rejected the login or token (${meRes.error}); run the Jira CLI login` : (meRes.error || 'unreadable response');
    return envelope({ ...base, status: 'error', summary: 'could not reach Jira', errors: [`jira myself: ${scrub(why)}`] });
  }
  const me = meRes.data;
  const browse = key => `${server}/browse/${key}`;
  const cutoff = t0 - 14 * DAY;
  const row = i => ({ key: i.key, title: (i.fields && i.fields.summary) || '', status: (i.fields && i.fields.status && i.fields.status.name) || null, url: browse(i.key) });

  const resolvedIssues = await search('resolved', 'assignee = currentUser() AND resolved >= -14d ORDER BY resolved DESC', 'summary,resolutiondate', { pages: 2 });
  const resolved = (resolvedIssues || []).map(i => ({ key: i.key, title: i.fields.summary || '', resolvedAt: toIso(i.fields.resolutiondate), url: browse(i.key) })).filter(r => r.resolvedAt).sort((a, b) => b.resolvedAt.localeCompare(a.resolvedAt));

  const assignedIssues = await search('assigned', 'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC', 'summary,status,updated', { pages: 2, size: 50 });
  const assigned = (assignedIssues || []).map(i => ({ key: i.key, title: i.fields.summary || '', status: i.fields.status ? i.fields.status.name : null, url: browse(i.key), updatedAt: toIso(i.fields.updated) }));

  // Comments: tickets I own or reported, plus any ticket whose comments name me, touched in the last 14 days.
  const touched = await search('mentions', 'updated >= -14d AND (assignee = currentUser() OR reporter = currentUser() OR comment ~ currentUser()) ORDER BY updated DESC', 'summary,assignee,reporter,comment');
  const mentions = [];
  for (const i of touched || []) {
    const f = i.fields || {}, c = f.comment || {};
    const mine = [f.assignee, f.reporter].some(p => p && p.accountId === me.accountId);
    let list = c.comments || [];
    if ((c.total || 0) > list.length) { const full = await part('comments')(`/rest/api/3/issue/${i.key}/comment?orderBy=-created&maxResults=100`); if (full) list = full.comments || []; }
    for (const cm of list) {
      const at = toIso(cm.created);
      if (!at || Date.parse(at) < cutoff || !cm.author || cm.author.accountId === me.accountId || isBotUser(cm.author)) continue;
      if (!mine && !mentionsAccount(cm.body, me.accountId)) continue;
      mentions.push({ key: i.key, title: f.summary || '', url: `${browse(i.key)}?focusedCommentId=${cm.id}`, by: cm.author.displayName, byAvatar: (cm.author.avatarUrls && cm.author.avatarUrls['48x48']) || null, text: cleanText(adfText(cm.body)), createdAt: at });
    }
  }
  mentions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // Releases dated in the next 14 days that hold a ticket of mine, with the tickets still open in each.
  const horizon = dayKey(t0 + 14 * DAY, tz), today = dayKey(t0, tz);
  const mineWithVersions = await search('versions', 'assignee = currentUser() AND fixVersion in unreleasedVersions()', 'fixVersions', { pages: 2 });
  const found = new Map();
  for (const i of mineWithVersions || []) for (const v of (i.fields.fixVersions || [])) {
    if (v.released || !v.releaseDate || v.releaseDate < today || v.releaseDate > horizon || found.has(v.id)) continue;
    found.set(v.id, { v, project: String(i.key).replace(/-\d+$/, '') });
  }
  const versions = [];
  for (const { v, project } of found.values()) {
    const open = await search(`version ${v.name}`, `fixVersion = ${v.id} AND resolution = Unresolved ORDER BY key`, 'summary,status,assignee', { pages: 2 });
    versions.push({ name: v.name, releaseDate: v.releaseDate, url: `${server}/projects/${project}/versions/${v.id}`, issues: (open || []).map(i => ({ key: i.key, title: i.fields.summary || '', status: i.fields.status ? i.fields.status.name : null, assignee: i.fields.assignee ? i.fields.assignee.displayName : null, mine: !!(i.fields.assignee && i.fields.assignee.accountId === me.accountId), url: browse(i.key) })) });
  }
  versions.sort((a, b) => a.releaseDate.localeCompare(b.releaseDate) || a.name.localeCompare(b.name));

  const counts = { resolved: resolved.length, mentions: mentions.length, versions: versions.length, assigned: assigned.length };
  const summary = `${plural(resolved.length, 'ticket')} resolved, ${plural(mentions.length, 'comment')}, ${plural(versions.length, 'release')} in 14 days, ${plural(assigned.length, 'assigned ticket')}${assigned.length >= 100 ? ' (first 100 by update)' : ''}`;
  return envelope({ ...base, status: 'connected', summary, counts, errors, data: { resolved, mentions, versions, assigned } });
}
