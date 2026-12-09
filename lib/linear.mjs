// Linear, in shadow mode: read issues from Linear's GraphQL API, map tickets to efforts, and plan the
// shadow events the store records. Pure helpers plus a small fetch client: no dependency, no key in
// the repo, and the key is only ever held in memory for the one request.
//
// Access: the API key lives in the macOS keychain under the service name `board-linear`
// (`security find-generic-password -s board-linear -w`). linearKey() reads it and returns null when it
// is not there: a board without a key simply has no Linear source, it never fails.
import { execFileSync } from 'node:child_process';

export const LINEAR_ENDPOINT = 'https://api.linear.app/graphql';
export const KEYCHAIN_SERVICE = 'board-linear';
// The two teams whose issues the board follows.
export const LINEAR_TEAMS = ['AGI', 'LOOP'];
// A Linear ticket id, e.g. AGI-12 or LOOP-3. The stale check only resolves these through Linear.
export const LINEAR_TICKET = /^(AGI|LOOP)-\d+$/;

export const isLinearTicket = id => LINEAR_TICKET.test(String(id || ''));
export const parseTicket = id => { const m = /^([A-Z][A-Z0-9]+)-(\d+)$/.exec(String(id || '')); return m ? { team: m[1], number: Number(m[2]) } : null; };

// The keychain lookup. Never logged, never stored: the caller keeps it for the client's lifetime only.
// `exec` is injectable so a test can run without touching the real keychain.
export function linearKey({ exec = execFileSync } = {}) {
  try {
    const out = exec('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const key = String(out || '').trim();
    return key || null;
  } catch { return null; }
}

// ---- the scope query ----
// Issues assigned to the user or created by the user in the AGI and LOOP teams, plus any issue the
// board already references (a card, a branch or a PR names its ticket id).
export function scopeFilter({ teams = LINEAR_TEAMS, ticketIds = [] } = {}) {
  const clauses = [{
    and: [
      { team: { key: { in: [...teams] } } },
      { or: [{ assignee: { isMe: { eq: true } } }, { creator: { isMe: { eq: true } } }] },
    ],
  }];
  const seen = new Set();
  for (const id of ticketIds) {
    const t = parseTicket(id);
    if (!t) continue;
    const k = `${t.team}-${t.number}`;
    if (seen.has(k)) continue;
    seen.add(k);
    clauses.push({ and: [{ team: { key: { eq: t.team } } }, { number: { eq: t.number } }] });
  }
  return { or: clauses };
}

// One paginated list per refresh. Comments ride along on each issue so a mention is a fact of the same call.
export const ISSUES_QUERY = `query BoardLinearIssues($filter: IssueFilter, $first: Int!, $after: String) {
  issues(filter: $filter, first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id identifier title updatedAt
      state { name type }
      assignee { name }
      creator { name }
      team { key name }
      project { id name }
      comments(first: 50) { nodes { id body createdAt user { name } } }
    }
  }
}`;

// ---- normalising an issue ----
const FINISHED_TYPE = new Set(['completed', 'canceled']);
const DONE_NAME = /\b(done|completed?|closed|resolved)\b/i;
const CANCELED_NAME = /\b(cancel+ed|won'?t do|duplicate)\b/i;

// Done or Canceled: Linear's completed/canceled state types, or a state name that says so.
export function isFinishedState(state = {}) {
  const type = String(state.type || '').toLowerCase(), name = String(state.name || '');
  return FINISHED_TYPE.has(type) || DONE_NAME.test(name) || CANCELED_NAME.test(name);
}

// The part of an issue the board keeps: the ticket id is the key, the state is what the stale check reads.
export function normalizeIssue(n = {}) {
  const state = n.state || {};
  return {
    id: n.identifier || n.id || null,
    identifier: n.identifier || null,
    title: n.title || '',
    status: state.name || null,
    state: state.type || null,
    finished: isFinishedState(state),
    assignee: n.assignee ? n.assignee.name || null : null,
    creator: n.creator ? n.creator.name || null : null,
    team: n.team ? n.team.key || null : null,
    project: n.project ? { id: n.project.id || null, name: n.project.name || null } : null,
    updatedAt: n.updatedAt || null,
    comments: ((n.comments && n.comments.nodes) || []).map(c => ({ id: c.id, body: c.body || '', at: c.createdAt || null, user: c.user ? c.user.name || null : null })),
  };
}

// A live Linear record finishes a ticket only when it is Done or Canceled. No record, or any other
// state, never finishes: an unknown ticket is not done.
export const linearFinished = (issue) => !!(issue && (issue.finished === true || isFinishedState({ name: issue.status, type: issue.state })));

// ---- the client ----
const wait = ms => new Promise(r => setTimeout(r, ms));

export function createLinearClient({ key, fetchImpl, now = Date.now, sleep = wait, timeoutMs = 20000, retries = 2, pageSize = 50, pageDelayMs = 250, endpoint = LINEAR_ENDPOINT } = {}) {
  const doFetch = fetchImpl || ((url, opts) => globalThis.fetch(url, opts));
  async function request(query, variables) {
    if (!key) return { error: 'no Linear API key' };
    let last = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (attempt) await sleep(Math.min(400 * 2 ** (attempt - 1), 4000) + Math.floor(Math.random() * 200));
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const res = await doFetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: key }, body: JSON.stringify({ query, variables }), signal: ac.signal });
        if (!res.ok) throw new Error(`Linear HTTP ${res.status}`);
        const body = await res.json();
        if (body.errors && body.errors.length) throw new Error('Linear: ' + body.errors.map(e => e.message).join('; '));
        return { data: body.data };
      } catch (e) {
        last = e && e.name === 'AbortError' ? 'Linear request timed out' : (e && e.message) || String(e);
      } finally { clearTimeout(timer); }
    }
    return { error: last || 'Linear request failed' };
  }
  // Walk every page of the scope. `sleep` runs between pages, never before the first.
  async function list({ ticketIds = [], teams = LINEAR_TEAMS } = {}) {
    const filter = scopeFilter({ teams, ticketIds }), issues = new Map();
    let after = null, pages = 0;
    do {
      if (pages) await sleep(pageDelayMs);
      const r = await request(ISSUES_QUERY, { filter, first: pageSize, after });
      if (r.error) return { ok: false, error: r.error, issues, total: issues.size };
      const conn = r.data && r.data.issues;
      if (!conn) return { ok: false, error: 'unreadable Linear response', issues, total: issues.size };
      for (const n of conn.nodes || []) { const v = normalizeIssue(n); if (v.id) issues.set(v.id, v); }
      after = conn.pageInfo && conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
      pages += 1;
    } while (after);
    return { ok: true, issues, total: issues.size };
  }
  return { list, request };
}

// ---- ticket ids and the effort join ----
// Every ticket id named in a value, by the same walk cardTicketIds uses (strings, arrays, object values).
export function ticketIdsIn(value) {
  const texts = [];
  const walk = v => {
    if (typeof v === 'string') texts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(value);
  const ids = new Set();
  for (const t of texts) for (const m of String(t || '').match(/[A-Z][A-Z0-9]+-\d+/g) || []) ids.add(m);
  return [...ids];
}

// ticket -> effort. Cards carry their stream, a branch row its effort, a PR the effort of the card that names it.
// The first answer wins, so an explicit card link beats a mention in some other text.
export function ticketEffortMap({ cards = [], branches = [], prs = [] } = {}) {
  const map = new Map();
  const put = (ticket, effort) => { if (effort && !map.has(ticket)) map.set(ticket, effort); };
  for (const c of cards) for (const t of ticketIdsIn(c)) put(t, c.stream || c.effort);
  for (const b of branches) for (const t of ticketIdsIn([b.branch, b.data])) put(t, b.effort);
  for (const p of prs) for (const t of ticketIdsIn([p.title, p.url, p.branch])) put(t, p.effort);
  return map;
}

// project -> effort. board.json carries `"linearProjects": { "<project id or name>": "<stream id>" }`.
export function projectEffortMap(board = {}) {
  const raw = (board && board.linearProjects) || {};
  const map = new Map();
  for (const [k, v] of Object.entries(raw)) {
    const effort = typeof v === 'string' ? v : v && (v.effort || v.stream);
    if (effort) map.set(String(k), effort);
  }
  return map;
}

// The effort an event belongs to: the ticket first, then its Linear project. Null when neither is known.
export function effortFor({ ticket, project } = {}, { ticketEffort = new Map(), projectEffort = new Map() } = {}) {
  if (ticket && ticketEffort.has(ticket)) return ticketEffort.get(ticket);
  if (project) for (const k of [project.id, project.name]) if (k && projectEffort.has(String(k))) return projectEffort.get(String(k));
  return null;
}

// ---- shadow events ----
export const SHADOW_KINDS = ['issue_assigned', 'issue_status', 'issue_comment_mention'];
export const USER_HANDLES = ['josh', 'josh-hynes', 'hynes', 'hellohynes'];
export function mentionsUser(body, handles = USER_HANDLES) {
  for (const m of String(body || '').matchAll(/@([\w.-]+)/g)) if (handles.includes(m[1].toLowerCase())) return true;
  return false;
}
const clip = (s, n = 300) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

// Compare this refresh's issues with the last one and plan one event per real change:
//   issue_assigned         the assignee changed to someone
//   issue_status           the state changed
//   issue_comment_mention  a comment the board has not seen mentions the user
// The first sighting of an issue is a baseline: it records state but writes nothing, so a new key
// does not replay Linear's history into the log.
export function planShadow({ issues = {}, previous = {}, handles = USER_HANDLES } = {}) {
  const entries = issues instanceof Map ? [...issues] : Object.entries(issues);
  const events = [], state = {};
  for (const [id, issue] of entries) {
    if (!issue || !id) continue;
    const prev = previous[id] || null;
    const comments = (issue.comments || []).map(c => c.id).filter(Boolean);
    if (prev) {
      if (issue.assignee && issue.assignee !== prev.assignee) events.push({ kind: 'issue_assigned', ticket: id, issue, facts: `${id} assigned to ${issue.assignee}` });
      if (issue.status && issue.status !== prev.status) events.push({ kind: 'issue_status', ticket: id, issue, facts: `${id} moved to ${issue.status}` });
      const seen = new Set(prev.comments || []);
      for (const c of issue.comments || []) if (c.id && !seen.has(c.id) && mentionsUser(c.body, handles)) events.push({ kind: 'issue_comment_mention', ticket: id, issue, commentId: c.id, facts: `${id}: ${c.user || 'someone'} mentioned you: ${clip(c.body)}` });
    }
    state[id] = { assignee: issue.assignee || null, status: issue.status || null, comments: [...new Set([...(prev && prev.comments) || [], ...comments])].slice(-200) };
  }
  return { events, state };
}
