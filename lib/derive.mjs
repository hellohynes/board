// Live fields, derived from the real tools and cached. Read-only: gh pr view, jira issue view, hc get.
// Every call has a timeout, failures back off (2 min doubling to 30 min) and the last good value stays with a "stale since" time.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { run, hcGet, hcLs } from './hc.mjs';
import { AGENT_NAME, cardTicketIds } from './columns.mjs';

const MIN = 60e3;
export const INTERVAL = 2 * MIN;
const backoff = fails => Math.min(INTERVAL * 2 ** Math.max(0, fails - 1), 6 * MIN); // capped at 6 min: GitHub's failures are often brief
const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const iso = t => new Date(t).toISOString();

export function prState(j) {
  if (j.state === 'MERGED') return 'merged';
  if (j.state === 'CLOSED') return 'closed';
  if (j.reviewDecision === 'CHANGES_REQUESTED') return 'changes';
  if (j.reviewDecision === 'APPROVED') return 'approved';
  return 'open';
}
const BOT = /\[bot\]|bot$|coderabbit|copilot|github-actions|automated/i;
// Who asked for changes: the newest CHANGES_REQUESTED review per author; automated when every such author is a bot.
export function changesBy(latestReviews) {
  const who = (latestReviews || []).filter(r => String(r.state).toUpperCase() === 'CHANGES_REQUESTED').map(r => String((r.author && r.author.login) || ''));
  if (!who.length) return null;
  return who.every(l => BOT.test(l)) ? 'automated review' : 'human';
}
export function checkCounts(rollup) {
  const c = { pass: 0, fail: 0, pending: 0 };
  for (const x of rollup || []) {
    const v = String(x.conclusion || x.state || '').toUpperCase(), done = x.status ? String(x.status).toUpperCase() === 'COMPLETED' : true;
    if (!done || v === 'PENDING' || v === 'EXPECTED' || v === '') c.pending += 1;
    else if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(v)) c.pass += 1;
    else c.fail += 1;
  }
  return c;
}
// hc says `not_found` (with an underscore) in its JSON error; older text said "not found". A dead terminal is a per-card fact, never a source failure.
export const isGone = err => /not[ _]found|no terminal|no such|unknown terminal/i.test(String(err || ''));
export function agentState(term) {
  if (!term || term.state !== 'live') return 'gone';
  const s = term.status && (term.status.state || term.status);
  return ['working', 'idle', 'blocked', 'done'].includes(s) ? s : 'idle';
}

const UNKNOWN_RETRY_MS = 2000;
const wait = ms => new Promise(r => setTimeout(r, ms));

export function createDeriver({ getBoard, runner = run, now = Date.now, sleep = wait, jiraTokenFile = process.env.JIRA_API_TOKEN_FILE || homedir() + '/.config/jira/api-token' }) {
  const src = () => ({ ok: true, at: null, staleSince: null, error: null, nextTry: null, fails: 0 });
  const sources = { github: src(), jira: src(), hc: src() };
  const prs = new Map(), jira = new Map(), agents = new Map();
  let parents = {}; // address -> parent address for every live terminal, so a card's owner can be traced up to a chief
  let terminals = []; // agent-named live terminals (see columns.mjs), refreshed with the rest
  let jiraDown = null; // set when the CLI cannot be used at all (no login, no binary)

  function due(entry, force) { return !entry || (force ? !(entry.nextTry > now()) || true : now() - entry.at >= INTERVAL && !(entry.nextTry > now())); }

  async function personalToken() {
    const r = await runner('gh', ['auth', 'token', '-u', 'hellohynes'], { timeout: 8000 });
    return r.ok ? r.stdout.trim() : null; // never logged, never stored: used for the one call
  }
  async function fetchPr(repo, n) {
    const env = {};
    if (repo.startsWith('hellohynes/')) { const t = await personalToken(); if (!t) return { error: 'no personal GitHub login' }; env.GH_TOKEN = t; }
    const view = () => runner('gh', ['pr', 'view', String(n), '--repo', repo, '--json', 'state,reviewDecision,url,statusCheckRollup,title,mergeable,isDraft,mergeStateStatus,updatedAt,latestReviews'], { env, timeout: 25000 });
    let r = await view();
    // GitHub answers UNKNOWN while it computes the merge state (the first look after a push). An approved PR with every check passing would show "not mergeable yet" for a whole poll, so ask once more.
    if (r.ok && /"mergeStateStatus":\s*"UNKNOWN"/.test(r.stdout)) { await sleep(UNKNOWN_RETRY_MS); const again = await view(); if (again.ok) r = again; }
    if (!r.ok) return { error: r.error || 'gh failed' };
    try { const j = JSON.parse(r.stdout); return { value: { state: prState(j), url: j.url, title: j.title, checks: checkCounts(j.statusCheckRollup), mergeable: j.mergeable === 'MERGEABLE' ? true : j.mergeable === 'CONFLICTING' ? false : null, draft: !!j.isDraft, mergeState: j.mergeStateStatus || null, updatedAt: j.updatedAt || null, changesBy: j.reviewDecision === 'CHANGES_REQUESTED' ? changesBy(j.latestReviews) : null, at: iso(now()) } }; } catch (e) { return { error: 'unreadable gh output' }; }
  }
  async function fetchJira(key) {
    let token = null;
    try { token = readFileSync(jiraTokenFile, 'utf8').trim(); } catch (e) { return { fatal: 'no Jira token file; run the Jira CLI login' }; }
    const r = await runner(process.env.JIRA_BIN || 'jira', ['issue', 'view', key, '--raw'], { env: { JIRA_API_TOKEN: token }, timeout: 25000 });
    if (!r.ok && /does not exist|permission to see/i.test(r.error || '')) return { value: { missing: true, at: iso(now()) } };
    if (!r.ok) return /ENOENT/.test(r.error || '') ? { fatal: 'Jira CLI not installed' } : /40[13]|unauthor|forbidden|login/i.test(r.error || '') ? { fatal: 'Jira CLI is not logged in' } : { error: r.error || 'jira failed' };
    try { const j = JSON.parse(r.stdout); const origin = String(j.self || '').replace(/\/rest\/.*/, ''); return { value: { status: j.fields.status.name, assignee: j.fields.assignee ? j.fields.assignee.displayName : null, url: origin ? `${origin}/browse/${key}` : null, at: iso(now()) } }; } catch (e) { return { error: 'unreadable jira output' }; }
  }

  async function pool(items, fn, size = 4) { const q = items.slice(); await Promise.all(Array.from({ length: Math.min(size, q.length) }, async () => { while (q.length) await fn(q.shift()); })); }

  function settle(source, failedAny, error) {
    const s = sources[source];
    if (!failedAny) { s.ok = true; s.staleSince = null; s.error = null; s.fails = 0; s.nextTry = null; s.at = iso(now()); return; }
    s.fails += 1; s.ok = false; s.error = error; s.staleSince = s.staleSince || iso(now()); s.nextTry = iso(now() + backoff(s.fails));
  }

  async function refresh(force = false) {
    const board = getBoard(); if (!board) return;
    const prKeys = new Map(), jiraKeys = new Set(), addrs = new Set();
    for (const c of board.cards) {
      for (const p of c.prs || []) if (p.repo) prKeys.set(`${p.repo}#${p.n}`, p);
      for (const id of cardTicketIds(c)) if (JIRA_KEY.test(id)) jiraKeys.add(id);
      if (c.terminal) addrs.add(c.terminal);
    }
    // GitHub
    let ghFail = null;
    // GitHub answers 404/502 in bursts; two more tries with jitter save most of them from becoming a backoff.
    const withRetry = async fn => {
      let r = await fn();
      for (let i = 0; i < 2 && !r.value; i++) { await sleep(400 + Math.floor(Math.random() * 1200)); r = await fn(); }
      return r;
    };
    // Refresh retries everything, even a PR that failed several times.
    await pool([...prKeys.entries()].filter(([k]) => { const e = prs.get(k); return force ? true : due(e, false); }), async ([k, p]) => {
      const e = prs.get(k) || { fails: 0 };
      const r = await withRetry(() => fetchPr(p.repo, p.n));
      if (r.value) prs.set(k, { value: r.value, at: now(), fails: 0 });
      else { const f = e.fails + 1; prs.set(k, { ...e, at: now(), fails: f, error: r.error, nextTry: now() + backoff(f) }); if (!p.repo.startsWith('hellohynes/')) ghFail = r.error; }
    });
    if (prKeys.size) settle('github', !!ghFail, ghFail);
    // Jira
    if (jiraKeys.size) {
      let jFail = null;
      jiraDown = null;
      await pool([...jiraKeys].filter(k => { const e = jira.get(k); return force ? true : due(e, false); }), async key => {
        if (jiraDown) return;
        const e = jira.get(key) || { fails: 0 };
        const r = await fetchJira(key);
        if (r.value) jira.set(key, { value: r.value, at: now(), fails: 0 });
        else if (r.fatal) { jiraDown = r.fatal; }
        else { const f = e.fails + 1; jira.set(key, { ...e, at: now(), fails: f, error: r.error, nextTry: now() + backoff(f) }); jFail = r.error; }
      }, 3);
      settle('jira', !!(jiraDown || jFail), jiraDown || jFail);
    }
    // hc
    {
      let hFail = null;
      const got = new Map(), get = a => { if (!got.has(a)) got.set(a, hcGet(a, runner)); return got.get(a); }; // one hc get per terminal per refresh
      const ls = await hcLs(runner);
      if (!ls.ok) hFail = ls.error;
      else {
        const cands = ls.terminals.filter(t => AGENT_NAME.test(t.name || '') && t.state === 'live');
        const next = [];
        await pool(cands, async t => { const r = await get(t.address); if (r.ok) next.push({ address: t.address, name: t.name, state: r.term.state, status: r.term.status && (r.term.status.state || r.term.status) || t.status || null, title: r.term.title || '', since: r.term.status_ms || null, cwd: (r.term.cwd || '').replace(/^\/Users\/[^/]+/, '~') }); else if (!isGone(r.error)) hFail = r.error; }); // a terminal that ended between ls and get is just left out
        if (!hFail) { terminals = next; parents = Object.fromEntries(ls.terminals.filter(t => t.parent).map(t => [t.address, t.parent])); }
      }
      await pool([...addrs], async a => {
        const r = await get(a);
        if (r.ok) agents.set(a, { state: agentState(r.term), since: r.term.status_ms ? iso(r.term.status_ms) : null, name: r.term.name || null });
        else if (isGone(r.error)) agents.set(a, { state: 'gone', since: null, name: null });
        else hFail = r.error;
      });
      settle('hc', !!hFail, hFail);
    }
  }

  function snapshot() {
    const out = { generatedAt: iso(now()), sources: {}, prs: {}, jira: {}, agents: {}, terminals, parents };
    for (const k of Object.keys(sources)) { const { fails, ...s } = sources[k]; out.sources[k] = s; }
    for (const [k, e] of prs) if (e.value) out.prs[k] = { ...e.value, stale: !!e.error }; 
    for (const [k, e] of jira) if (e.value) out.jira[k] = { ...e.value, stale: !!e.error };
    for (const [k, v] of agents) out.agents[k] = v;
    if (jiraDown) out.sources.jira = { ...out.sources.jira, ok: false, error: jiraDown, staleSince: out.sources.jira.staleSince || iso(now()) };
    return out;
  }
  return { refresh, snapshot };
}
