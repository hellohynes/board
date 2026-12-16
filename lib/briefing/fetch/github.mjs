// GitHub input for the briefing: the work account (hynes-dialpad) reads both orgs. Read-only.
//
// The personal account is never used: its token is never asked for, `gh auth switch` is never run.
// The token is read once through the runner from a neutral folder (the gh shim picks a token from the
// current folder's git origin, and the board folder would hand us the personal one), passed to each gh call
// through the environment, and never logged, stored or written to the output.
import { tmpdir } from 'node:os';
import { DAY, wait, nowMs, iso, dayKey, envelope, scrubber, cleanText, isBotLogin, plural } from './common.mjs';

export { cleanText as cleanReviewText } from './common.mjs';

const GH_CWD = tmpdir();
const WORK_LOGIN = 'hynes-dialpad';
const PERSONAL_LOGIN = 'hellohynes';
const ORGS = [{ org: 'dialpad', gh: 'dialpad' }, { org: 'ada', gh: 'AdaSupport' }];
const orgOf = repo => { const owner = String(repo || '').split('/')[0].toLowerCase(); const hit = ORGS.find(o => o.gh.toLowerCase() === owner); return hit ? hit.org : null; };

const THREADS = 'reviewThreads(first:50){nodes{isResolved isOutdated comments(first:1){nodes{author{login __typename ... on User{name}} bodyText url createdAt path}}}}';
const talk = n => `comments(last:${n}){nodes{author{login __typename ... on User{name}} bodyText url createdAt}} reviews(last:${n}){nodes{author{login __typename ... on User{name}} bodyText url submittedAt state}}`;
// Three light calls per org instead of one heavy one: a single query over every PR with its bot-sized comment
// bodies timed out (HTTP 502) on the big org. Each call is its own partial result.
export const QUERIES = {
  // My open PRs: unresolved-thread facts plus recent talk.
  open: `query($open:String!){ open: search(query:$open,type:ISSUE,first:30){nodes{... on PullRequest{number title url createdAt headRefName commits(last:1){nodes{commit{committedDate}}} repository{nameWithOwner} ${THREADS} ${talk(15)}}}} }`,
  // The two-week merged list stays light and is paged; only the last week carries comment text.
  merged: 'query($merged:String!,$after:String){ merged: search(query:$merged,type:ISSUE,first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{... on PullRequest{number title url mergedAt headRefName repository{nameWithOwner}}}} }',
  recent: `query($recent:String!){ recent: search(query:$recent,type:ISSUE,first:30){nodes{... on PullRequest{number title url mergedAt repository{nameWithOwner} ${talk(10)}}}} }`,
  // The work account's contribution calendar for the past year (the token's own user), as one call. No variables.
  year: 'query{ viewer { contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } } } } }',
  requested: 'query($requested:String!){ requested: search(query:$requested,type:ISSUE,first:50){nodes{... on PullRequest{number title url createdAt repository{nameWithOwner} author{login __typename ... on User{name}} timelineItems(last:5,itemTypes:[REVIEW_REQUESTED_EVENT]){nodes{... on ReviewRequestedEvent{createdAt actor{login __typename ... on User{name}} requestedReviewer{... on User{login}}}}}}}} }',
};

// The calendar moves one cell a day, so one read a day is enough; a failed read is retried on the next poll.
export const YEAR_TTL_MS = DAY;

const byDesc = key => (a, b) => String(b[key] || '').localeCompare(String(a[key] || ''));
const login = a => (a && a.login) || 'ghost';

// `names` collects login -> the GitHub profile name, so the builder can show a person's name and not a login.
function fromOrgData({ org, data, me, cutoff7, cutoff14, names = {} }) {
  const noteName = a => { if (a && a.login && a.name) names[a.login] = String(a.name).trim(); };
  // `activity` here is the PR-derived part (my opens, last commits, merges); the events feed adds the rest.
  const out = { reviewThreads: [], reviewRequests: [], myPrComments: [], mergedPrs: [], activity: [] };
  const comments = (p, repo) => {
    const add = (author, text, url, createdAt, kind, state) => {
      noteName(author);
      const l = login(author);
      if (l === me || isBotLogin(l, author && author.__typename) || !(Date.parse(createdAt) >= cutoff7)) return;
      out.myPrComments.push({ org, repo, number: p.number, prTitle: p.title, url: url || p.url, author: l, authorIsBot: false, text: cleanText(text), createdAt, kind, ...(kind === 'review' ? { state } : {}) });
    };
    for (const c of (p.comments && p.comments.nodes) || []) add(c.author, c.bodyText, c.url, c.createdAt, 'comment');
    for (const r of (p.reviews && p.reviews.nodes) || []) {
      // A review with no words still tells me someone approved or asked for changes.
      if (cleanText(r.bodyText) || ['APPROVED', 'CHANGES_REQUESTED'].includes(r.state)) add(r.author, r.bodyText, r.url, r.submittedAt, 'review', r.state);
    }
  };
  for (const p of (data.open && data.open.nodes) || []) {
    if (!p || !p.number) continue;
    const repo = p.repository.nameWithOwner;
    for (const t of (p.reviewThreads && p.reviewThreads.nodes) || []) {
      const c = t.comments && t.comments.nodes && t.comments.nodes[0];
      if (!c || t.isResolved) continue;
      noteName(c.author);
      const l = login(c.author);
      if (isBotLogin(l, c.author && c.author.__typename) || l === me) continue;
      out.reviewThreads.push({ org, repo, number: p.number, title: p.title, url: p.url, threadUrl: c.url, author: l, authorIsBot: false, text: cleanText(c.bodyText), createdAt: c.createdAt, path: c.path || null, isResolved: false, isOutdated: !!t.isOutdated });
    }
    comments(p, repo);
    if (Date.parse(p.createdAt) >= cutoff14) out.activity.push({ kind: 'open', org, repo, number: p.number, branch: p.headRefName || null, at: p.createdAt, url: p.url });
    const last = p.commits && p.commits.nodes && p.commits.nodes[0] && p.commits.nodes[0].commit;
    if (last && Date.parse(last.committedDate) >= cutoff14) out.activity.push({ kind: 'push', org, repo, number: p.number, branch: p.headRefName || null, at: last.committedDate, url: p.url });
  }
  for (const p of (data.merged && data.merged.nodes) || []) {
    if (!p || !p.number || !(Date.parse(p.mergedAt) >= cutoff14)) continue;
    out.mergedPrs.push({ org, repo: p.repository.nameWithOwner, number: p.number, title: p.title, mergedAt: p.mergedAt, url: p.url });
    out.activity.push({ kind: 'merge', org, repo: p.repository.nameWithOwner, number: p.number, branch: p.headRefName || null, at: p.mergedAt, url: p.url });
  }
  for (const p of (data.recent && data.recent.nodes) || []) if (p && p.number) comments(p, p.repository.nameWithOwner);
  for (const p of (data.requested && data.requested.nodes) || []) {
    if (!p || !p.number) continue;
    const events = ((p.timelineItems && p.timelineItems.nodes) || []).filter(Boolean);
    const direct = events.filter(e => e.requestedReviewer && e.requestedReviewer.login === me).pop() || null;
    const ev = direct || events.pop() || null;
    const who = (ev && ev.actor) || p.author;
    noteName(who);
    if (!who || isBotLogin(who.login, who.__typename)) continue;
    // viaTeam: the request named one of my teams, not me.
    out.reviewRequests.push({ org, repo: p.repository.nameWithOwner, number: p.number, title: p.title, url: p.url, requestedBy: who.login, requestedAt: (ev && ev.createdAt) || p.createdAt, viaTeam: !direct });
  }
  return out;
}

// One event from /users/<me>/events -> an activity row, or null. Work orgs only: personal repos never leave here.
export function mapActivity(e) {
  const repo = e && e.repo && e.repo.name, org = orgOf(repo), p = (e && e.payload) || {};
  if (!org) return null;
  const row = (kind, number, branch, url) => ({ kind, org, repo, number: number ?? null, branch: branch || null, at: e.created_at, url: url || null });
  switch (e.type) {
    case 'PushEvent': {
      const m = /^refs\/heads\/(.+)$/.exec(String(p.ref || ''));
      return m ? row('push', null, m[1], `https://github.com/${repo}/tree/${m[1]}`) : null;
    }
    case 'PullRequestEvent': {
      const pr = p.pull_request || {};
      if (p.action === 'opened' || p.action === 'reopened') return row('open', p.number ?? pr.number, pr.head && pr.head.ref, pr.html_url);
      if (p.action === 'closed' && pr.merged) return row('merge', p.number ?? pr.number, pr.head && pr.head.ref, pr.html_url);
      return null;
    }
    case 'PullRequestReviewEvent': return ['created', 'submitted'].includes(p.action) && p.pull_request ? row('review', p.pull_request.number, null, (p.review && p.review.html_url) || p.pull_request.html_url) : null;
    case 'PullRequestReviewCommentEvent': return p.action === 'created' && p.pull_request ? row('comment', p.pull_request.number, null, (p.comment && p.comment.html_url) || p.pull_request.html_url) : null;
    case 'IssueCommentEvent': return p.action === 'created' && p.issue && p.issue.pull_request ? row('comment', p.issue.number, null, p.comment && p.comment.html_url) : null;
    default: return null;
  }
}

// `prevYear`: the `year` of the last stored snapshot ({ fetchedAt, total, days }), so a read less than a day old is not asked again.
export async function fetchGithub({ run, now = Date.now, tz = 'America/New_York', logins = [WORK_LOGIN], sleep = wait, pauseMs = 300, prevYear = null } = {}) {
  const t0 = nowMs(now);
  // The personal account is excluded by rule, whatever the caller passes.
  const me = (logins || []).filter(l => l && l.toLowerCase() !== PERSONAL_LOGIN)[0] || WORK_LOGIN;
  const base = { source: 'github', orgs: ['ada', 'dialpad'], now: t0 };

  const tok = await run('gh', ['auth', 'token', '-u', me], { timeout: 8000, cwd: GH_CWD });
  const token = tok && tok.ok ? String(tok.stdout || '').trim() : '';
  if (!token) return envelope({ ...base, status: 'not_connected', summary: 'no GitHub login', errors: [`github: no gh login for ${me}; run gh auth login (work account)`] });
  const scrub = scrubber([token]);
  const env = { GH_TOKEN: token };
  const errors = [];
  const cutoff7 = t0 - 7 * DAY, cutoff14 = t0 - 14 * DAY, since = dayKey(cutoff14, tz);

  const data = { me: { login: me }, mergedPrs: [], reviewThreads: [], reviewRequests: [], myPrComments: [], activity: [], eventsCoverFrom: null, users: {} };
  let answered = 0, calls = 0;

  const retryable = /HTTP 5\d\d|timed out|ETIMEDOUT|ECONN/i;
  // One GraphQL call; a gateway error or timeout is tried once more after a pause. Returns the answered data or null.
  const graphql = async (org, name, vars) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (calls++) await sleep(attempt ? pauseMs * 5 : pauseMs);
      const args = ['api', 'graphql', '-f', `query=${QUERIES[name]}`, ...Object.entries(vars).flatMap(([k, v]) => ['-f', `${k}=${v}`])];
      const r = await run('gh', args, { env, timeout: 60000, cwd: GH_CWD });
      // gh exits non-zero when GraphQL answers errors next to data; keep what came back and report the errors.
      let body = null;
      try { body = JSON.parse(r.stdout || ''); } catch { body = null; }
      const gqlErrors = body && Array.isArray(body.errors) ? body.errors.map(e => e && e.message).filter(Boolean) : [];
      if (body && body.data) {
        for (const m of [...new Set(gqlErrors)]) errors.push(`github ${org} ${name}: ${scrub(m)}`);
        return body.data;
      }
      const why = gqlErrors.join('; ') || r.error || 'GitHub request failed';
      if (attempt === 0 && retryable.test(why)) continue;
      errors.push(`github ${org} ${name}: ${scrub(why)}`);
      return null;
    }
    return null;
  };

  // GitHub's date qualifier reaches a day further back than asked, so ask a day wider and cut by the exact instant.
  const recent = dayKey(cutoff7 - DAY, tz), wide = dayKey(cutoff14 - DAY, tz);
  for (const { org, gh } of ORGS) {
    const data2 = {};
    const got = [await graphql(org, 'open', { open: `author:@me is:pr is:open org:${gh}` })];
    // The merged list can pass 100 on a busy fortnight: follow the cursor, up to three pages.
    let page = await graphql(org, 'merged', { merged: `author:@me is:pr is:merged merged:>=${wide} org:${gh}` });
    got.push(page);
    for (let i = 1; i < 3 && page && page.merged.pageInfo && page.merged.pageInfo.hasNextPage; i += 1) {
      page = await graphql(org, 'merged', { merged: `author:@me is:pr is:merged merged:>=${wide} org:${gh}`, after: page.merged.pageInfo.endCursor });
      got.push(page);
    }
    got.push(await graphql(org, 'recent', { recent: `author:@me is:pr is:merged merged:>=${recent} org:${gh}` }), await graphql(org, 'requested', { requested: `review-requested:@me is:pr is:open org:${gh}` }));
    // Pages of one list are concatenated; everything else lands under its own alias.
    for (const g of got) if (g) { answered += 1; for (const [k, v] of Object.entries(g)) data2[k] = k === 'merged' && data2.merged ? { nodes: [...data2.merged.nodes, ...v.nodes] } : v; }
    const part = fromOrgData({ org, data: data2, me, cutoff7, cutoff14, names: data.users });
    for (const k of Object.keys(part)) data[k].push(...part[k]);
  }

  // The events feed: a day's pushes can fill a page, so read up to three pages while they are still inside 14 days.
  let eventsOk = false;
  const rows = [], eventTimes = [];
  for (let page = 1; page <= 3; page += 1) {
    await sleep(pauseMs);
    const r = await run('gh', ['api', '-X', 'GET', `users/${me}/events`, '-f', 'per_page=100', '-f', `page=${page}`], { env, timeout: 30000, cwd: GH_CWD });
    let list = null;
    try { list = JSON.parse(r.stdout || ''); } catch { list = null; }
    if (!r.ok || !Array.isArray(list)) { errors.push(`github events: ${scrub(r.error || 'unreadable events response')}`); break; }
    eventsOk = true;
    for (const e of list) { const a = mapActivity(e); if (a && Date.parse(a.at) >= cutoff14) rows.push(a); }
    if (list.length) eventTimes.push(Date.parse(list[list.length - 1].created_at));
    const oldest = list.length ? Date.parse(list[list.length - 1].created_at) : 0;
    if (list.length < 100 || oldest < cutoff14) break;
  }
  // The feed is capped (300 events), so busy days push older ones out. PR facts fill the gaps; an event already
  // covering the same thing wins: same PR for opens and merges, same branch within a day for pushes.
  const have = new Set(rows.map(a => `${a.kind}|${a.repo}|${a.number ?? a.branch}`));
  const pushed = rows.filter(a => a.kind === 'push');
  for (const a of data.activity) {
    if (a.kind === 'push' ? pushed.some(x => x.repo === a.repo && x.branch === a.branch && Math.abs(Date.parse(x.at) - Date.parse(a.at)) < DAY) : have.has(`${a.kind}|${a.repo}|${a.number}`)) continue;
    rows.push(a);
  }
  const eventsFrom = eventTimes.length ? iso(Math.min(...eventTimes)) : null;
  data.activity = rows;
  data.eventsCoverFrom = eventsFrom;
  if (eventsOk) answered += 1;

  // The past-year chart: reuse a read under a day old; else ask once. A failed read keeps the last good one (older than a day, or none)
  // and says why in `yearError`, which the page shows as a notice next to the 14-day grid. It never counts as an answered call.
  const prevOk = prevYear && Array.isArray(prevYear.days) && Number.isFinite(Date.parse(prevYear.fetchedAt)) ? prevYear : null;
  if (prevOk && t0 - Date.parse(prevOk.fetchedAt) < YEAR_TTL_MS && t0 >= Date.parse(prevOk.fetchedAt)) data.year = prevOk;
  else {
    const before = errors.length;
    const y = await graphql('work', 'year', {});
    const cal = y && y.viewer && y.viewer.contributionsCollection && y.viewer.contributionsCollection.contributionCalendar;
    const weeks = cal && Array.isArray(cal.weeks) ? cal.weeks : null;
    if (weeks) {
      const days = weeks.flatMap(w => (w && w.contributionDays) || []).filter(d => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date)).map(d => [d.date, Number(d.contributionCount) || 0]);
      data.year = { fetchedAt: iso(t0), total: Number(cal.totalContributions) || days.reduce((n, d) => n + d[1], 0), days };
    } else {
      data.yearError = errors.slice(before).join('; ') || 'github work year: the contribution calendar could not be read';
      if (prevOk) data.year = prevOk;
    }
  }

  data.mergedPrs.sort(byDesc('mergedAt'));
  data.reviewThreads.sort(byDesc('createdAt'));
  data.reviewRequests.sort(byDesc('requestedAt'));
  data.myPrComments.sort(byDesc('createdAt'));
  data.activity.sort(byDesc('at'));

  const counts = { mergedPrs: data.mergedPrs.length, reviewThreads: data.reviewThreads.length, reviewRequests: data.reviewRequests.length, myPrComments: data.myPrComments.length, activity: data.activity.length };
  const prsWithThreads = new Set(data.reviewThreads.map(t => `${t.repo}#${t.number}`)).size;
  const summary = `${plural(counts.reviewThreads, 'unresolved thread')} on ${plural(prsWithThreads, 'PR')}, ${plural(counts.reviewRequests, 'review request')}, ${plural(counts.myPrComments, 'comment')} on my PRs, ${plural(counts.mergedPrs, 'merged PR')}, ${plural(counts.activity, 'activity row')} (${iso(cutoff14).slice(0, 10)} to ${iso(t0).slice(0, 10)}${eventsFrom && Date.parse(eventsFrom) > cutoff14 ? `; the events feed only reaches back to ${eventsFrom.slice(0, 10)}, older rows come from PR facts` : ''})`;
  return envelope({ ...base, status: answered ? 'connected' : 'error', summary, counts, errors, data: answered ? data : {} });
}
