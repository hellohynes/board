// Linear input for the briefing (org ada). Read-only GraphQL queries with the board's keychain key.
//
// The key comes from the caller (lib/linear.mjs linearKey() reads the keychain); this module never creates,
// stores or prints one. No key means not_connected, not an error.
import { createLinearClient, LINEAR_TEAMS } from '../../linear.mjs';
import { DAY, wait, nowMs, iso, dayKey, envelope, scrubber, cleanText, plural } from './common.mjs';

const OPEN_ISSUES = { state: { type: { nin: ['completed', 'canceled'] } } };
const ISSUE = 'identifier title url state{name type} assignee{id name}';

export const QUERIES = {
  viewer: 'query BriefViewer { viewer { id name displayName } organization { urlKey } }',
  projects: `query BriefProjects($filter:ProjectFilter,$issueFilter:IssueFilter,$after:String){ projects(first:50,after:$after,filter:$filter){ pageInfo{hasNextPage endCursor} nodes{ id name url targetDate status{name type} teams(first:10){nodes{key}} issues(first:100,filter:$issueFilter){nodes{${ISSUE}}} } } }`,
  milestones: `query BriefMilestones($filter:ProjectMilestoneFilter,$issueFilter:IssueFilter,$after:String){ projectMilestones(first:50,after:$after,filter:$filter){ pageInfo{hasNextPage endCursor} nodes{ id name targetDate status project{ name url status{type} teams(first:10){nodes{key}} } issues(first:100,filter:$issueFilter){nodes{${ISSUE}}} } } }`,
  cycles: `query BriefCycles($filter:CycleFilter,$issueFilter:IssueFilter,$after:String){ cycles(first:50,after:$after,filter:$filter){ pageInfo{hasNextPage endCursor} nodes{ id number name endsAt team{key} issues(first:100,filter:$issueFilter){nodes{${ISSUE}}} } } }`,
  completed: 'query BriefCompleted($filter:IssueFilter,$after:String){ issues(first:100,after:$after,filter:$filter){ pageInfo{hasNextPage endCursor} nodes{ identifier title url completedAt } } }',
  comments: 'query BriefComments($filter:CommentFilter,$after:String){ comments(first:100,after:$after,filter:$filter){ pageInfo{hasNextPage endCursor} nodes{ id body createdAt url user{id name displayName avatarUrl app} botActor{name} issue{identifier title} } } }',
  assigned: 'query BriefAssigned($filter:IssueFilter,$after:String){ issues(first:100,after:$after,filter:$filter,orderBy:updatedAt){ pageInfo{hasNextPage endCursor} nodes{ identifier title url updatedAt state{name} } } }',
};

const MAX_PAGES = 3;

export async function fetchLinear({ key, fetchImpl, now = Date.now, tz = 'America/New_York', sleep = wait, teams = LINEAR_TEAMS } = {}) {
  const t0 = nowMs(now);
  const base = { source: 'linear', orgs: ['ada'], now: t0 };
  if (!key) return envelope({ ...base, status: 'not_connected', summary: 'no Linear key', errors: ['linear: no API key in the keychain (service board-linear); the user creates it'] });

  const scrub = scrubber([key]);
  const client = createLinearClient({ key, fetchImpl, now: () => t0, sleep, retries: 1 });
  const errors = [];
  const ask = async (name, query, variables, pick) => {
    const nodes = [];
    let after = null, more = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const r = await client.request(query, { ...variables, after });
      if (r.error) { errors.push(`linear ${name}: ${scrub(r.error)}`); return nodes.length ? { nodes, more } : null; }
      const conn = pick(r.data);
      if (!conn) { errors.push(`linear ${name}: unreadable response`); return null; }
      nodes.push(...(conn.nodes || []));
      more = !!(conn.pageInfo && conn.pageInfo.hasNextPage);
      after = more ? conn.pageInfo.endCursor : null;
      if (!more) break;
    }
    return { nodes, more };
  };

  const v = await client.request(QUERIES.viewer, {});
  const viewer = v.data && v.data.viewer;
  if (v.error || !viewer) return envelope({ ...base, status: 'error', summary: 'could not read the Linear viewer', errors: [`linear viewer: ${scrub(v.error || 'unreadable response')}`] });
  const urlKey = (v.data.organization && v.data.organization.urlKey) || null;
  const me = { id: viewer.id, name: viewer.name };
  const handle = viewer.displayName || '';

  const horizonMs = t0 + 14 * DAY, since = iso(t0 - 14 * DAY);
  const horizonDay = dayKey(horizonMs, tz);
  const inTeams = list => (list || []).some(k => teams.includes(k));
  const issueRow = i => ({ id: i.identifier, title: i.title, state: i.state ? i.state.name : null, assignee: i.assignee ? i.assignee.name : null, mine: !!(i.assignee && i.assignee.id === me.id), url: i.url || null });
  const milestones = [];
  const teamKeys = p => ((p.teams && p.teams.nodes) || []).map(t => t.key);

  const proj = await ask('projects', QUERIES.projects, { filter: { targetDate: { lte: horizonDay }, status: { type: { nin: ['completed', 'canceled'] } } }, issueFilter: OPEN_ISSUES }, d => d.projects);
  for (const p of (proj && proj.nodes) || []) {
    if (!p.targetDate || ['completed', 'canceled'].includes(p.status && p.status.type) || !inTeams(teamKeys(p))) continue;
    milestones.push({ kind: 'project', name: p.name, targetDate: p.targetDate, url: p.url || null, team: teamKeys(p).find(k => teams.includes(k)), issues: ((p.issues && p.issues.nodes) || []).map(issueRow) });
  }

  const ms = await ask('milestones', QUERIES.milestones, { filter: { targetDate: { lte: horizonDay } }, issueFilter: OPEN_ISSUES }, d => d.projectMilestones);
  for (const m of (ms && ms.nodes) || []) {
    const p = m.project || {};
    if (!m.targetDate || m.status === 'done' || ['completed', 'canceled'].includes(p.status && p.status.type) || !inTeams(teamKeys(p))) continue;
    milestones.push({ kind: 'milestone', name: m.name, project: p.name || null, targetDate: m.targetDate, url: p.url || null, team: teamKeys(p).find(k => teams.includes(k)), issues: ((m.issues && m.issues.nodes) || []).map(issueRow) });
  }

  const cy = await ask('cycles', QUERIES.cycles, { filter: { endsAt: { gte: iso(t0), lte: iso(horizonMs) } }, issueFilter: OPEN_ISSUES }, d => d.cycles);
  for (const c of (cy && cy.nodes) || []) {
    const team = c.team && c.team.key;
    if (!team || !teams.includes(team)) continue;
    milestones.push({ kind: 'cycle', name: c.name || `Cycle ${c.number}`, targetDate: dayKey(Date.parse(c.endsAt), tz), url: urlKey ? `https://linear.app/${urlKey}/team/${team}/cycle/${c.number}` : null, team, issues: ((c.issues && c.issues.nodes) || []).map(issueRow) });
  }
  milestones.sort((a, b) => a.targetDate.localeCompare(b.targetDate) || a.name.localeCompare(b.name));

  const done = await ask('completed', QUERIES.completed, { filter: { assignee: { isMe: { eq: true } }, completedAt: { gte: since } } }, d => d.issues);
  const completed = ((done && done.nodes) || []).map(i => ({ id: i.identifier, title: i.title, completedAt: i.completedAt, url: i.url || null })).sort((a, b) => b.completedAt.localeCompare(a.completedAt));

  // Comments that name me, plus every comment on an issue I own or created. Mentions are stored as @handle or a profile link.
  const orClauses = [{ issue: { assignee: { isMe: { eq: true } } } }, { issue: { creator: { isMe: { eq: true } } } }];
  if (handle) orClauses.push({ body: { contains: `@${handle}` } }, { body: { contains: `/profile/${handle}` } });
  const cm = await ask('comments', QUERIES.comments, { filter: { createdAt: { gte: since }, or: orClauses } }, d => d.comments);
  const mentions = ((cm && cm.nodes) || [])
    .filter(c => c.user && !c.botActor && !c.user.app && c.user.id !== me.id)
    .map(c => ({ id: (c.issue && c.issue.identifier) || null, title: (c.issue && c.issue.title) || null, url: c.url || null, by: c.user.name, byAvatar: c.user.avatarUrl || null, text: cleanText(c.body), createdAt: c.createdAt }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const as = await ask('assigned', QUERIES.assigned, { filter: { assignee: { isMe: { eq: true } }, ...OPEN_ISSUES } }, d => d.issues);
  const assigned = ((as && as.nodes) || []).map(i => ({ id: i.identifier, title: i.title, state: i.state ? i.state.name : null, url: i.url || null, updatedAt: i.updatedAt }));

  const counts = { milestones: milestones.length, milestoneIssues: milestones.reduce((n, m) => n + m.issues.length, 0), completed: completed.length, mentions: mentions.length, assigned: assigned.length };
  const summary = `${plural(milestones.length, 'milestone')} due by ${horizonDay}, ${plural(completed.length, 'issue')} completed, ${plural(mentions.length, 'comment')}, ${plural(assigned.length, 'assigned issue')}${as && as.more ? ' (first pages only)' : ''}`;
  return envelope({ ...base, status: 'connected', summary, counts, errors, data: { me, milestones, completed, mentions, assigned } });
}
