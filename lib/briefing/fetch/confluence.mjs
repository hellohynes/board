// Confluence input for the briefing (org dialpad), read directly (no model, no tokens). Read-only GET calls with the credentials the
// Jira fetcher uses: the API token file and the Jira CLI's own config for the login and site. The token goes only in the
// Authorization header and is never logged or written out.
//
// What counts as addressed to me (the same rule the connector run followed): a page or comment that @mentions me, and a reply in a
// comment thread I started, written in the last 14 days by a person other than me.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { DAY, wait, nowMs, iso, dayKey, envelope, scrubber, cleanText, plural, isBotLogin } from './common.mjs';

const DEFAULT_SERVER = 'https://dialpad.atlassian.net';
const MAX_PAGES_READ = 15;
const EXPAND = 'content.history,content.version,content.container';

const toIso = v => { const t = Date.parse(v); return Number.isFinite(t) ? iso(t) : null; };
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = t => t.replace(/&(#?\w+);/g, (m, e) => (e in ENT ? ENT[e] : /^#\d+$/.test(e) ? String.fromCodePoint(Number(e.slice(1))) : m));

// Confluence storage format -> plain text. A user link becomes @name (mine by name, others as @someone).
export function storageText(html, meId, meName) {
  return cleanText(decode(String(html == null ? '' : html)
    .replace(/<ri:user[^>]*ri:account-id="([^"]*)"[^>]*\/?>/gi, (_m, id) => ` @${id === meId ? meName : 'someone'} `)
    .replace(/<\s*br\s*\/?>|<\/(p|div|li|ul|ol|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '')), 400);
}
// The search excerpt marks hits with @@@hl@@@ ... @@@endhl@@@.
const excerptText = s => cleanText(decode(String(s || '').replace(/@@@(end)?hl@@@/g, '')), 400);
const isBot = u => !u || u.accountType === 'app' || isBotLogin(u.publicName || u.displayName, '') || /\b(bot|automation)\b/i.test(String(u.displayName || ''));

export async function fetchConfluence({ fetchImpl = globalThis.fetch, now = Date.now, sleep = wait, pauseMs = 150, readFile = p => readFileSync(p, 'utf8'), env = process.env } = {}) {
  const t0 = nowMs(now);
  const base = { source: 'confluence', orgs: ['dialpad'], now: t0 };
  const tokenFile = env.JIRA_API_TOKEN_FILE || homedir() + '/.config/jira/api-token';
  let token = '';
  try { token = String(readFile(tokenFile)).trim(); } catch { token = ''; }
  if (!token) return envelope({ ...base, status: 'not_connected', summary: 'no Atlassian token', errors: ['confluence: no Atlassian API token file; run the Jira CLI login'] });
  let cfg = '';
  try { cfg = String(readFile(env.JIRA_CONFIG_FILE || homedir() + '/.config/.jira/.config.yml')); } catch { cfg = ''; }
  const field = k => { const m = new RegExp(`^${k}:\\s*(\\S+)`, 'm').exec(cfg); return m ? m[1] : null; };
  const login = env.JIRA_LOGIN || field('login'), server = String(env.JIRA_SERVER || field('server') || DEFAULT_SERVER).replace(/\/+$/, '');
  if (!login) return envelope({ ...base, status: 'not_connected', summary: 'no Atlassian login', errors: ['confluence: no login in the Jira CLI config'] });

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

  const meRes = await get('/wiki/rest/api/user/current');
  if (meRes.error || !meRes.data || !meRes.data.accountId) {
    if (meRes.status === 401 || meRes.status === 403) return envelope({ ...base, status: 'not_connected', summary: 'Atlassian login rejected', errors: [`confluence: Atlassian rejected the login or token (${meRes.error}); run the Jira CLI login`] });
    return envelope({ ...base, status: 'error', summary: 'could not reach Confluence', errors: [`confluence user: ${scrub(meRes.error || 'unreadable response')}`] });
  }
  const me = meRes.data, meName = me.displayName || me.publicName || 'me';
  const cutoff = t0 - 14 * DAY, since = dayKey(cutoff); // CQL takes a date, so a run at a fixed `now` asks for the same window it filters
  const wiki = `${server}/wiki`;
  const link = rel => (rel ? (/^https?:/.test(rel) ? rel : wiki + rel) : null);

  const search = async (name, cql, limit = 25) => {
    const r = await get(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${limit}&expand=${EXPAND}`);
    if (r.error) { errors.push(`confluence ${name}: ${scrub(r.error)}`); return null; }
    return r.data.results || [];
  };

  const found = new Map(); // content id -> mention, so a comment both searches return counts once
  const add = m => { if (m && !found.has(m.id)) found.set(m.id, m); };
  // A search hit (page or comment) -> a mention, or null when it is mine, a bot's, or outside the window.
  const fromHit = h => {
    const c = h.content;
    if (!c || !c.id) return null;
    const isComment = c.type === 'comment';
    const by = isComment ? c.history && c.history.createdBy : c.version && c.version.by;
    const at = toIso(isComment ? c.history && c.history.createdDate : c.version && c.version.when) || toIso(h.lastModified);
    if (!by || by.accountId === me.accountId || isBot(by) || !at || Date.parse(at) < cutoff) return null;
    const title = (isComment && c.container && c.container.title) || c.title || h.title || '';
    const text = excerptText(h.excerpt);
    if (!title || !text) return null;
    return { id: c.id, org: 'dialpad', system: 'confluence', title, by: by.displayName || by.publicName, byAvatar: null, text, createdAt: at, url: link(h.url || (c._links && c._links.webui)) };
  };

  // 1) pages and comments that @mention me, 2) comments that do.
  const pagesAndComments = await search('mentions', `mention = currentUser() AND lastmodified >= "${since}"`);
  const comments = await search('comment mentions', `type = comment AND mention = currentUser() AND created >= "${since}"`);
  for (const h of [...(pagesAndComments || []), ...(comments || [])]) add(fromHit(h));

  // 3) replies in a thread I started: the pages I commented on or edited lately, their comments, those whose parent is mine.
  const mine = await search('my comments', `type = comment AND creator = currentUser() AND created >= "${since}"`);
  const edited = await search('my pages', `type = page AND contributor = currentUser() AND lastmodified >= "${since}"`);
  const pageIds = new Map();
  for (const h of mine || []) { const p = h.content && h.content.container; if (p && p.id) pageIds.set(p.id, p.title || ''); }
  for (const h of edited || []) { const c = h.content; if (c && c.id) pageIds.set(c.id, c.title || ''); }
  for (const [pageId, pageTitle] of [...pageIds].slice(0, MAX_PAGES_READ)) {
    const r = await get(`/wiki/rest/api/content/${encodeURIComponent(pageId)}/child/comment?expand=body.storage,history,ancestors&depth=all&limit=100`);
    if (r.error) { errors.push(`confluence page ${pageId} comments: ${scrub(r.error)}`); continue; }
    const list = r.data.results || [];
    const authorOf = new Map(list.map(c => [c.id, c.history && c.history.createdBy && c.history.createdBy.accountId]));
    for (const c of list) {
      const by = c.history && c.history.createdBy, at = toIso(c.history && c.history.createdDate);
      if (!by || by.accountId === me.accountId || isBot(by) || !at || Date.parse(at) < cutoff) continue;
      const storage = (c.body && c.body.storage && c.body.storage.value) || '';
      const parents = (c.ancestors || []).map(a => a.id);
      const inMyThread = parents.some(id => authorOf.get(id) === me.accountId);
      if (!inMyThread && !storage.includes(`ri:account-id="${me.accountId}"`)) continue;
      const text = storageText(storage, me.accountId, meName);
      if (!text) continue;
      const rel = c._links && c._links.webui;
      add({ id: c.id, org: 'dialpad', system: 'confluence', title: pageTitle || c.title || '', by: by.displayName || by.publicName, byAvatar: null, text, createdAt: at, url: rel ? link(rel) : null });
    }
  }

  // Every search failed: that is an error, not an empty inbox.
  if (pagesAndComments === null && comments === null && mine === null && edited === null) return envelope({ ...base, status: 'error', summary: 'could not search Confluence', errors });
  const mentions = [...found.values()].filter(m => m.title && m.by).map(({ id: _id, ...m }) => m).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return envelope({ ...base, status: 'connected', summary: `${plural(mentions.length, 'comment or mention')} (last 14 days)`, counts: { mentions: mentions.length }, errors, data: { mentions } });
}
