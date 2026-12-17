// Live fields, derived from the real tools and cached. Read-only: gh pr view, jira issue view, hc get.
// Every call has a timeout, failures back off (2 min doubling to 30 min) and the last good value stays with a "stale since" time.
import { readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { run, hcGet, hcLs } from './hc.mjs';
import { AGENT_NAME } from './columns.mjs';
import { cardTicketIds } from './placement.mjs';
import { countChecks } from './checks.mjs';
import { createNotifications } from './github-events.mjs';
import { createUserEvents } from './github-user-events.mjs';
import { detectChanges, makeEntry, isWatched, DEFAULT_WATCH } from './gh-latency.mjs';

const MIN = 60e3;
export const INTERVAL = 2 * MIN;
// The paced full refresh is now a backstop, not the main source: GitHub events arrive by
// notification poll and only a changed PR is refetched. Reconcile on startup and every 30 min.
export const RECONCILE_INTERVAL = 30 * MIN;
const backoff = fails => Math.min(INTERVAL * 2 ** Math.max(0, fails - 1), 6 * MIN); // capped at 6 min: GitHub's failures are often brief
const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const iso = t => new Date(t).toISOString();
// gh prints an unset time as 0001-01-01T00:00:00Z.
const ts = v => (v && !String(v).startsWith('0001-') ? v : undefined);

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
export const checkCounts = countChecks;
// hc says `not_found` (with an underscore) in its JSON error; older text said "not found". A dead terminal is a per-card fact, never a source failure.
export const isGone = err => /not[ _]found|no terminal|no such|unknown terminal/i.test(String(err || ''));
export function agentState(term) {
  if (!term || term.state !== 'live') return 'gone';
  const s = term.status && (term.status.state || term.status);
  return ['working', 'idle', 'blocked', 'done'].includes(s) ? s : 'idle';
}

const UNKNOWN_RETRY_MS = 2000;
// ~/.local/bin/gh (a shim) swaps in the personal token whenever the current folder's git origin is a hellohynes repo, whatever --repo says.
// The board lives in such a folder, so a gh call that inherits its cwd cannot see any private work repo and GitHub answers "Could not resolve to a Repository".
// Every gh call runs from a folder with no git origin instead, so the globally active (work) account is used.
const GH_CWD = tmpdir();
// GitHub says this when the token cannot see the repo at all. It is about the repo, not the PR: retrying it, or trying the repo's other PRs, only repeats the answer.
const REPO_NOT_VISIBLE = /Could not resolve to a Repository/i;
const wait = ms => new Promise(r => setTimeout(r, ms));

export function createDeriver({ getBoard, runner = run, now = Date.now, sleep = wait, jiraTokenFile = process.env.JIRA_API_TOKEN_FILE || homedir() + '/.config/jira/api-token', linearClient = null, getBranchTicketIds = () => [], getBranchPrs = () => [], getLinkedPrs = () => [], getPriorityPrs = () => [], getRegisteredTerminals = () => new Map(), loadFinalPrs = () => [], saveFinalPr = null, fetchImpl = globalThis.fetch, notificationsToken = null, onPullRequest = null, onLatency = null, watch = DEFAULT_WATCH, userEventLogins = ['hynes-dialpad', 'hellohynes'] }) {
  const src = () => ({ ok: true, at: null, staleSince: null, error: null, nextTry: null, fails: 0 });
  const sources = { github: src(), jira: src(), hc: src(), linear: src(), notifications: src(), userEvents: src() };
  const notifier = createNotifications({ fetchImpl, now });
  const userEvents = new Map(userEventLogins.map(login => [login, { poller: createUserEvents({ login, fetchImpl, now }), token: null, status: { ok: true, unavailable: false, at: null, error: null, staleSince: null } }]));
  let ghToken = notificationsToken || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || null;
  const prs = new Map(), jira = new Map(), agents = new Map();
  const tracks = new Map(); // key -> the facts the latency log compares (head, counts, timestamps), kept out of the live payload
  let linearIssues = new Map(), linearEntry = null; // the last Linear page set, and its backoff state
  let parents = {}; // address -> parent address for every live terminal, so a card's owner can be traced up to a chief
  let terminals = []; // agent-named live terminals (see columns.mjs), refreshed with the rest
  let worktrees = []; // [{ path, branch }] the git worktrees working terminals sit in, so a PR card can tell an agent is on its branch
  let jiraDown = null; // set when the CLI cannot be used at all (no login, no binary)
  // PRs known merged or closed from an earlier run: live knows them at once, so their cards leave In review without waiting for a reconcile.
  try { for (const f of loadFinalPrs() || []) if (f && f.key && ['merged', 'closed'].includes(f.state)) prs.set(f.key, { value: { ...(f.value || {}), state: f.state }, at: now(), fails: 0 }); } catch (e) { /* a store that cannot be read leaves live empty, as before */ }

  function due(entry, force) { return !entry || (force ? !(entry.nextTry > now()) || true : now() - entry.at >= INTERVAL && !(entry.nextTry > now())); }

  // The notifications token is the active gh account's token, read once. Never logged, never stored.
  async function notificationsAuth() {
    if (ghToken) return ghToken;
    // From a neutral folder, like every other gh call: the shim must not swap in the personal token.
    const r = await runner('gh', ['auth', 'token'], { timeout: 8000, cwd: GH_CWD });
    ghToken = r.ok ? r.stdout.trim() : null;
    return ghToken;
  }
  async function personalToken() {
    const r = await runner('gh', ['auth', 'token', '-u', 'hellohynes'], { timeout: 8000 });
    return r.ok ? r.stdout.trim() : null; // never logged, never stored: used for the one call
  }
  // GitHub answers 404/502 in bursts; two more tries with jitter save most of them from becoming a backoff.
  const withRetry = async fn => {
    let r = await fn();
    for (let i = 0; i < 2 && !r.value && !REPO_NOT_VISIBLE.test(r.error || ''); i++) { await sleep(400 + Math.floor(Math.random() * 1200)); r = await fn(); }
    return r;
  };
  // The one place a fetched PR becomes live state. It also compares the fetched record with the stored one and
  // reports each change (once: the next refetch finds nothing new) with the path that noticed it.
  function commit(key, value, track, { source, hints = [], reason = null } = {}) {
    const prev = tracks.get(key);
    const next = { ...(prev || {}), ...Object.fromEntries(Object.entries(track || {}).filter(([, v]) => v !== undefined)), state: value.state };
    tracks.set(key, next);
    prs.set(key, { value, at: now(), fails: 0 });
    if (saveFinalPr && ['merged', 'closed'].includes(value.state)) { try { saveFinalPr(key, value); } catch (e) { /* the next commit tries again */ } }
    if (!onLatency || !prev) return;
    const [repo, num] = [key.slice(0, key.lastIndexOf('#')), Number(key.slice(key.lastIndexOf('#') + 1))];
    try {
      for (const c of detectChanges(prev, next, hints)) onLatency(makeEntry({ repo, number: num, kind: c.kind, eventAt: c.eventAt, seenAt: iso(now()), source, watch: isWatched(repo, num, watch) }), { reason, kind: c.kind });
    } catch (e) { /* the log never stops a refetch */ }
  }
  // The pieces `gh pr view` cannot give: unresolved review threads, the merge queue entry, and the counts
  // and newest times of comments, reviews and review comments (the latency log's evidence).
  // Best effort: a GraphQL failure leaves the PR record as it was instead of failing the refetch.
  async function fetchPrExtras(repo, n) {
    const [owner, name] = String(repo).split('/');
    if (!owner || !name) return null;
    const query = 'query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){isInMergeQueue mergeQueueEntry{state} comments(last:1){totalCount nodes{createdAt}} reviews(last:1,states:[APPROVED,CHANGES_REQUESTED,COMMENTED,DISMISSED]){totalCount nodes{submittedAt}} commits(last:1){nodes{commit{committedDate}}} reviewThreads(first:100){nodes{isResolved comments(last:1){totalCount nodes{createdAt}}}}}}}';
    const r = await runner('gh', ['api', 'graphql', '-f', `query=${query}`, '-F', `owner=${owner}`, '-F', `name=${name}`, '-F', `n=${n}`], { timeout: 20000, cwd: GH_CWD });
    if (!r.ok) return null;
    try {
      const pr = JSON.parse(r.stdout).data.repository.pullRequest;
      const threads = (pr.reviewThreads && pr.reviewThreads.nodes) || [];
      const count = c => (c && Number.isFinite(c.totalCount) ? c.totalCount : undefined);
      const last = (c, f) => (c && c.nodes && c.nodes[0] && c.nodes[0][f]) || undefined;
      const rc = threads.map(t => t.comments);
      const reviewCommentCount = rc.every(c => count(c) !== undefined) ? rc.reduce((a, c) => a + c.totalCount, 0) : undefined;
      const lastReviewCommentAt = rc.map(c => last(c, 'createdAt')).filter(Boolean).sort().pop();
      const commit = pr.commits && pr.commits.nodes && pr.commits.nodes[0] && pr.commits.nodes[0].commit;
      return {
        value: { unresolvedThreads: threads.filter(t => !t.isResolved).length, mergeQueue: pr.mergeQueueEntry ? pr.mergeQueueEntry.state : (pr.isInMergeQueue ? 'QUEUED' : null) },
        track: { commentCount: count(pr.comments), lastCommentAt: last(pr.comments, 'createdAt'), reviewCount: count(pr.reviews), lastReviewAt: last(pr.reviews, 'submittedAt'), reviewCommentCount, lastReviewCommentAt, headCommittedAt: commit && commit.committedDate },
      };
    } catch (e) { return null; }
  }
  async function fetchPr(repo, n, { extras = false } = {}) {
    const env = {};
    if (repo.startsWith('hellohynes/')) { const t = await personalToken(); if (!t) return { error: 'no personal GitHub login' }; env.GH_TOKEN = t; }
    const view = () => runner('gh', ['pr', 'view', String(n), '--repo', repo, '--json', 'state,reviewDecision,url,statusCheckRollup,title,mergeable,isDraft,mergeStateStatus,updatedAt,latestReviews,headRefName,headRefOid,mergedAt,closedAt'], { env, timeout: 25000, cwd: GH_CWD });
    let r = await view();
    // GitHub answers UNKNOWN while it computes the merge state (the first look after a push). An approved PR with every check passing would show "not mergeable yet" for a whole poll, so ask once more.
    if (r.ok && /"mergeStateStatus":\s*"UNKNOWN"/.test(r.stdout)) { await sleep(UNKNOWN_RETRY_MS); const again = await view(); if (again.ok) r = again; }
    if (!r.ok) return { error: r.error || 'gh failed' };
    try {
      const j = JSON.parse(r.stdout);
      const value = { state: prState(j), url: j.url, title: j.title, checks: checkCounts(j.statusCheckRollup), mergeable: j.mergeable === 'MERGEABLE' ? true : j.mergeable === 'CONFLICTING' ? false : null, draft: !!j.isDraft, mergeState: j.mergeStateStatus || null, updatedAt: j.updatedAt || null, changesBy: j.reviewDecision === 'CHANGES_REQUESTED' ? changesBy(j.latestReviews) : null, branch: j.headRefName || null, at: iso(now()) };
      const track = { state: value.state, updatedAt: value.updatedAt, head: j.headRefOid || undefined, mergedAt: ts(j.mergedAt), closedAt: ts(j.closedAt) };
      if (extras) { const x = await fetchPrExtras(repo, n); if (x) { Object.assign(value, x.value); Object.assign(track, x.track); } }
      return { value, track };
    } catch (e) { return { error: 'unreadable gh output' }; }
  }
  // One light list per repo instead of one heavy call per PR: a burst of hundreds of calls makes GitHub
  // answer "Could not resolve to a Repository". A merged or closed PR needs only that state from the
  // list; every other one (open, approved, changes requested: the few) is fetched in full, one at a time.
  async function fetchRepoPrs(repo) {
    const env = {};
    if (repo.startsWith('hellohynes/')) { const t = await personalToken(); if (!t) return { ok: false, error: 'no personal GitHub login' }; env.GH_TOKEN = t; }
    const r = await runner('gh', ['pr', 'list', '--repo', repo, '--state', 'all', '--limit', '500', '--json', 'number,state,title,url,reviewDecision,isDraft,mergeStateStatus,mergeable,updatedAt,mergedAt,closedAt,headRefName'], { env, timeout: 90000, cwd: GH_CWD });
    if (!r.ok) return { ok: false, error: r.error || 'gh failed' };
    try {
      return { ok: true, map: new Map(JSON.parse(r.stdout).map(j => [j.number, { value: { state: prState(j), url: j.url, title: j.title, checks: null, mergeable: j.mergeable === 'MERGEABLE' ? true : j.mergeable === 'CONFLICTING' ? false : null, draft: !!j.isDraft, mergeState: j.mergeStateStatus || null, updatedAt: j.updatedAt || null, changesBy: null, ...(j.headRefName ? { branch: j.headRefName } : {}), at: iso(now()) }, track: { state: prState(j), updatedAt: j.updatedAt || undefined, mergedAt: ts(j.mergedAt), closedAt: ts(j.closedAt) } }])) };
    } catch (e) { return { ok: false, error: 'unreadable gh output' }; }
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
    await scanHc();
    // PRs the branch ledger names (by url) are tracked too, so a queue item about one is checked against live state.
    for (const p of getBranchPrs()) if (p && p.repo && p.n && !prKeys.has(`${p.repo}#${p.n}`)) prKeys.set(`${p.repo}#${p.n}`, p);
    // PRs linked to a card by a `pr` event (a decision card has no chip list of its own) are tracked like a card's own PRs.
    for (const p of getLinkedPrs()) if (p && p.repo && p.n && !prKeys.has(`${p.repo}#${p.n}`)) prKeys.set(`${p.repo}#${p.n}`, p);
    // GitHub
    // A repo the token cannot see is not retried and not tried again for its other PRs in this refresh.
    const repoDown = new Map(); // repo -> error, for this refresh only
    // Order: PRs a queue item names first (they decide what you are asked), then the other open or not-yet-seen PRs,
    // then the ones already known merged or closed. A pass that dies early has then done the most useful part.
    const priority = new Set(getPriorityPrs() || []);
    // A card sitting in In review or Needs changes is exactly where a stale PR state hurts (a merged PR still shown as open): every PR it links is refreshed first.
    for (const c of board.cards) if (c.col === 'review' || c.col === 'needs') for (const p of c.prs || []) if (p.repo) priority.add(`${p.repo}#${p.n}`);
    const tierOf = k => priority.has(k) ? 0 : (prs.get(k) && prs.get(k).value && ['merged', 'closed'].includes(prs.get(k).value.state) ? 2 : 1);
    const tiers = [[], [], []];
    for (const [k, p] of prKeys) { if (force ? true : due(prs.get(k), false)) tiers[tierOf(k)].push([k, p]); }
    const record = (k, repo, r) => {
      const e = prs.get(k) || { fails: 0 };
      if (r.value) { commit(k, r.value, r.track, { source: 'reconcile', reason: 'reconcile' }); return; }
      const f = e.fails + 1;
      prs.set(k, { ...e, at: now(), fails: f, error: r.error, nextTry: now() + backoff(f) });
      if (REPO_NOT_VISIBLE.test(r.error || '')) repoDown.set(repo, r.error);
    };
    // One light list per repo (fetched once per pass, reused by every tier), then full calls only for the open PRs, one at a time with a pause: the burst is what GitHub refuses.
    const lists = new Map();
    const listFor = async repo => { if (!lists.has(repo)) lists.set(repo, await fetchRepoPrs(repo)); return lists.get(repo); };
    for (const tier of tiers) {
      const byRepo = new Map();
      for (const [k, p] of tier) { if (!byRepo.has(p.repo)) byRepo.set(p.repo, []); byRepo.get(p.repo).push([k, p]); }
      for (const [repo, list] of byRepo) {
        const down = repoDown.get(repo);
        if (down) { for (const [k] of list) record(k, repo, { error: down }); continue; }
        const batch = await listFor(repo);
        if (batch.ok) {
          for (const [k, p] of list) {
            const v = batch.map.get(p.n);
            if (v && ['merged', 'closed'].includes(v.value.state)) commit(k, v.value, v.track, { source: 'reconcile', reason: 'reconcile' }); // merged or closed: the list says all we need. Approved and changes-requested PRs are still live: only the full record has their checks and reviewer.
            else { record(k, repo, await withRetry(() => fetchPr(repo, p.n, { extras: true }))); await sleep(250); } // open (or older than the page): its full record, with the extras the latency log compares
          }
        } else if (REPO_NOT_VISIBLE.test(batch.error || '')) {
          repoDown.set(repo, batch.error);
          for (const [k] of list) record(k, repo, { error: batch.error });
        } else {
          for (const [k, p] of list) { record(k, repo, await withRetry(() => fetchPr(repo, p.n, { extras: true }))); await sleep(250); }
        }
        await sleep(400);
      }
    }
    // Health is judged on every PR the cards name, not on the PRs this poll happened to try: a poll where the failing ones are waiting out
    // their backoff must not read as success. A last good value stays in the snapshot (marked stale); the count says how many have no fresh one.
    if (prKeys.size) {
      const failed = [...prKeys.keys()].filter(k => prs.get(k) && prs.get(k).error);
      const perRepo = {}; for (const k of failed) { const r = k.split('#')[0]; perRepo[r] = (perRepo[r] || 0) + 1; }
      const repos = Object.entries(perRepo).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([r, n]) => `${r} ${n}`).join(', ');
      // Any failed PR call marks the source degraded, personal login included: the board says what it does not know.
      settle('github', failed.length > 0, failed.length ? `${failed.length} of ${prKeys.size} PRs have no fresh GitHub data (${repos}): ${prs.get(failed[0]).error}` : null);
      Object.assign(sources.github, { failed: failed.length, total: prKeys.size });
    }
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
    // Linear (shadow source): one paginated list per refresh over the AGI/LOOP scope plus every ticket
    // the board references. The last good page set stays while a call fails, marked stale by the source.
    if (!linearClient) {
      Object.assign(sources.linear, { ok: false, at: null, staleSince: null, error: 'no Linear API key', nextTry: null, failed: 0, total: 0 });
    } else if (due(linearEntry, force)) {
      const ticketIds = new Set();
      for (const c of board.cards) for (const id of cardTicketIds(c)) ticketIds.add(id);
      for (const id of getBranchTicketIds() || []) ticketIds.add(id);
      const r = await linearClient.list({ ticketIds: [...ticketIds] }).catch(e => ({ ok: false, error: (e && e.message) || String(e) }));
      if (r.ok) {
        linearIssues = r.issues instanceof Map ? r.issues : new Map(Object.entries(r.issues || {}));
        linearEntry = { at: now(), fails: 0 };
        settle('linear', false, null);
        Object.assign(sources.linear, { failed: 0, total: r.total ?? linearIssues.size });
      } else {
        const f = ((linearEntry && linearEntry.fails) || 0) + 1;
        linearEntry = { at: now(), fails: f, error: r.error, nextTry: now() + backoff(f) };
        settle('linear', true, r.error);
        Object.assign(sources.linear, { failed: ticketIds.size, total: ticketIds.size });
      }
    }
    // hc: a local, quick scan. It runs first (scanHc below, called at the top of refresh), so the long GitHub pass can never starve it.
    async function scanHc() {
      let hFail = null;
      const got = new Map(), get = a => { if (!got.has(a)) got.set(a, hcGet(a, runner)); return got.get(a); }; // one hc get per terminal per refresh
      const ls = await hcLs(runner);
      if (!ls.ok) hFail = ls.error;
      else {
        // A terminal named like an agent gets a card; so does one that registered with start_effort, whatever its name (address -> effort id).
        let reg = new Map(); try { reg = getRegisteredTerminals() || new Map(); } catch (e) { /* the naming rule alone then */ }
        const cands = ls.terminals.filter(t => t.state === 'live' && (AGENT_NAME.test(t.name || '') || reg.has(t.address) || (t.parent && !/^srv-/.test(t.name || ''))));
        const next = [], trees = new Map();
        // Only a working terminal needs its branch: an idle one never moves a PR card. The folder may be a subfolder, so ask git for the worktree root.
        const treeOf = async cwd => {
          const top = await runner('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { timeout: 8000 });
          if (!top.ok || !top.stdout.trim()) return;
          const b = await runner('git', ['-C', cwd, 'branch', '--show-current'], { timeout: 8000 });
          const branch = b.ok ? b.stdout.trim() : '';
          if (branch) trees.set(top.stdout.trim().replace(/^\/Users\/[^/]+/, '~'), branch);
        };
        await pool(cands, async t => { const r = await get(t.address); if (r.ok && r.term.cwd && (r.term.status && (r.term.status.state || r.term.status) || t.status) === 'working') await treeOf(r.term.cwd).catch(() => {}); if (r.ok) next.push({ ...(reg.has(t.address) ? { registered: true, effort: reg.get(t.address) } : {}), address: t.address, name: t.name, state: r.term.state, status: r.term.status && (r.term.status.state || r.term.status) || t.status || null, title: r.term.title || '', since: r.term.status_ms || null, cwd: (r.term.cwd || '').replace(/^\/Users\/[^/]+/, '~') }); else if (!isGone(r.error)) hFail = r.error; }); // a terminal that ended between ls and get is just left out
        if (!hFail) { terminals = next; worktrees = [...trees].map(([path, branch]) => ({ path, branch })); parents = Object.fromEntries(ls.terminals.filter(t => t.parent).map(t => [t.address, t.parent])); }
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

  // Event-driven GitHub sync: one conditional notifications poll, then a targeted refetch
  // of only the PRs whose notification thread changed. A 304 poll refetches nothing.
  // Each refetched PR updates the live map (the cards read it) and is handed to
  // onPullRequest, where the server updates the branch ledger (and its queue items).
  async function pollNotifications() {
    const token = await notificationsAuth();
    const r = await notifier.poll(token);
    const s = sources.notifications;
    if (r.unavailable) {
      Object.assign(s, { ok: false, unavailable: true, error: r.error, staleSince: s.staleSince || iso(now()) });
      return { ...r, refetched: 0, retryInMs: r.retryInMs || notifier.nextPollMs() };
    }
    if (!r.ok) {
      s.fails += 1; s.ok = false; s.error = r.error; s.staleSince = s.staleSince || iso(now()); s.nextTry = iso(now() + notifier.backoffMs());
      return { ...r, refetched: 0, retryInMs: notifier.backoffMs() };
    }
    Object.assign(s, { ok: true, unavailable: false, at: iso(now()), staleSince: null, error: null, nextTry: null, fails: 0 });
    const done = new Set();
    let refetched = 0;
    for (const c of r.changed) {
      const key = `${c.repo}#${c.number}`;
      if (done.has(key)) continue; // several notification threads can name the same PR: one refetch
      done.add(key);
      const v = await withRetry(() => fetchPr(c.repo, c.number, { extras: true }));
      if (!v.value) {
        const e = prs.get(key) || { fails: 0 };
        prs.set(key, { ...e, at: now(), fails: (e.fails || 0) + 1, error: v.error });
        continue;
      }
      commit(key, v.value, v.track, { source: 'notifications', reason: c.reason });
      refetched += 1;
      if (onPullRequest) { try { await onPullRequest({ repo: c.repo, number: c.number, branch: v.value.branch || null, value: v.value, source: 'notifications' }); } catch (e) { /* a ledger error never stops the poll */ } }
    }
    return { ...r, refetched, retryInMs: notifier.nextPollMs() };
  }
  // The user's own GitHub events, one account at a time (the work login and the personal one).
  // Each login's token comes from `gh auth token -u <login>` in a neutral folder, is kept in memory only, and is
  // read again after a 401/403. A missing token or a refusal makes that account unavailable, never a crash.
  // Returns what to refetch ({ prs, branches }); the server does the refetch, so it lands like every other one.
  async function pollUserEvents(login) {
    const acct = userEvents.get(login);
    if (!acct) return null;
    if (!acct.token) {
      const t = await runner('gh', ['auth', 'token', '-u', login], { timeout: 8000, cwd: GH_CWD });
      acct.token = t.ok && t.stdout.trim() ? t.stdout.trim() : null;
    }
    const r = await acct.poller.poll(acct.token);
    const st = acct.status;
    if (r.ok) Object.assign(st, { ok: true, unavailable: false, error: null, staleSince: null, at: iso(now()) });
    else Object.assign(st, { ok: false, unavailable: !!r.unavailable, error: r.error, staleSince: st.staleSince || iso(now()) });
    if (r.status === 401 || r.status === 403) acct.token = null;
    // The source line the board health reads: one entry for the feature, the per-account detail inside it.
    const all = [...userEvents.entries()], bad = all.filter(([, a]) => !a.status.ok);
    Object.assign(sources.userEvents, {
      ok: !bad.length, unavailable: bad.some(([, a]) => a.status.unavailable),
      at: all.map(([, a]) => a.status.at).filter(Boolean).sort().pop() || null,
      error: bad.length ? bad.map(([l, a]) => `${l}: ${a.status.error}`).join('; ') : null,
      staleSince: bad.length ? sources.userEvents.staleSince || iso(now()) : null,
      accounts: Object.fromEntries(all.map(([l, a]) => [l, { ...a.status }])),
    });
    return { ...r, login };
  }
  // One targeted refetch, for a local push (POST /api/repo-event) or a test: the same call the
  // notification poll makes, so a push and a notification land the same way.
  // `source` names the path that noticed (repo-event, refs, events); `hints` carry real event times for the latency log.
  async function refetchPr(repo, n, { source = 'repo-event', hints = [] } = {}) {
    const v = await withRetry(() => fetchPr(repo, n, { extras: true }));
    if (v.value) commit(`${repo}#${n}`, v.value, v.track, { source, hints });
    return { ...v, number: n, repo };
  }

  function snapshot() {
    const out = { generatedAt: iso(now()), sources: {}, prs: {}, jira: {}, agents: {}, linear: {}, terminals, worktrees, parents };
    for (const k of Object.keys(sources)) { const { fails, ...s } = sources[k]; out.sources[k] = s; }
    for (const [k, e] of prs) if (e.value) out.prs[k] = { ...e.value, stale: !!e.error }; 
    for (const [k, e] of jira) if (e.value) out.jira[k] = { ...e.value, stale: !!e.error };
    for (const [k, v] of linearIssues) out.linear[k] = { ...v, stale: !!(linearEntry && linearEntry.error) };
    for (const [k, v] of agents) out.agents[k] = v;
    if (jiraDown) out.sources.jira = { ...out.sources.jira, ok: false, error: jiraDown, staleSince: out.sources.jira.staleSince || iso(now()) };
    return out;
  }
  return { refresh, snapshot, pollNotifications, pollUserEvents, userEventLogins: () => [...userEvents.keys()], refetchPr, nextPollMs: () => notifier.nextPollMs(), nextUserEventsMs: login => (userEvents.get(login) ? userEvents.get(login).poller.nextPollMs() : 60e3) };
}
