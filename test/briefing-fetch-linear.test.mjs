import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchLinear } from '../lib/briefing/fetch/linear.mjs';

const NOW = Date.parse('2026-12-09T15:00:00Z');
const KEY = 'lin_api_FAKEFAKEFAKEFAKEFAKE0000';
const day = n => new Date(NOW + n * 864e5).toISOString();
const noSleep = async () => {};

const me = { id: 'u-me', name: 'Joshua Hynes', displayName: 'jhynes' };
const iss = (identifier, state, assignee, extra = {}) => ({ identifier, title: `Title ${identifier}`, url: `https://linear.app/ada/issue/${identifier}`, state: { name: state, type: extra.type || 'started' }, assignee: assignee ? { id: assignee === 'Joshua Hynes' ? 'u-me' : 'u-other', name: assignee } : null, ...(extra.rest || {}) });

function answers() {
  return {
    BriefViewer: { viewer: me, organization: { urlKey: 'ada' } },
    BriefProjects: { projects: { pageInfo: { hasNextPage: false }, nodes: [
      { id: 'p1', name: 'Config agent GA', url: 'https://linear.app/ada/project/config-agent', targetDate: '2026-12-15', status: { name: 'In Progress', type: 'started' }, teams: { nodes: [{ key: 'AGI' }] }, issues: { nodes: [iss('AGI-1', 'In Progress', 'Joshua Hynes'), iss('AGI-2', 'Todo', 'Sam Lee'), iss('AGI-3', 'Backlog', null)] } },
      { id: 'p2', name: 'Late thing', url: 'https://linear.app/ada/project/late', targetDate: '2026-12-01', status: { name: 'In Progress', type: 'started' }, teams: { nodes: [{ key: 'LOOP' }] }, issues: { nodes: [] } },
      { id: 'p3', name: 'Other team project', url: 'u', targetDate: '2026-12-12', status: { name: 'In Progress', type: 'started' }, teams: { nodes: [{ key: 'ZZZ' }] }, issues: { nodes: [] } },
      { id: 'p4', name: 'Shipped', url: 'u', targetDate: '2026-12-02', status: { name: 'Completed', type: 'completed' }, teams: { nodes: [{ key: 'AGI' }] }, issues: { nodes: [] } },
    ] } },
    BriefMilestones: { projectMilestones: { pageInfo: { hasNextPage: false }, nodes: [
      { id: 'm1', name: 'Beta', targetDate: '2026-12-11', status: 'next', project: { name: 'Config agent GA', url: 'https://linear.app/ada/project/config-agent', status: { type: 'started' }, teams: { nodes: [{ key: 'AGI' }] } }, issues: { nodes: [iss('AGI-4', 'In Review', 'Joshua Hynes')] } },
      { id: 'm2', name: 'Done one', targetDate: '2026-12-10', status: 'done', project: { name: 'Config agent GA', url: 'u', status: { type: 'started' }, teams: { nodes: [{ key: 'AGI' }] } }, issues: { nodes: [] } },
    ] } },
    BriefCycles: { cycles: { pageInfo: { hasNextPage: false }, nodes: [
      { id: 'c1', number: 42, name: null, endsAt: day(3), team: { key: 'AGI' }, issues: { nodes: [iss('AGI-5', 'Todo', 'Joshua Hynes')] } },
      { id: 'c2', number: 7, name: 'Loop 7', endsAt: day(5), team: { key: 'ZZZ' }, issues: { nodes: [] } },
    ] } },
    BriefCompleted: { issues: { pageInfo: { hasNextPage: false }, nodes: [{ identifier: 'AGI-9', title: 'Shipped it', url: 'https://linear.app/ada/issue/AGI-9', completedAt: day(-2) }] } },
    BriefComments: { comments: { pageInfo: { hasNextPage: false }, nodes: [
      { id: 'cm1', body: '**Hey** @jhynes can you look <!-- secret -->', createdAt: day(-1), url: 'https://linear.app/ada/issue/AGI-1#comment-cm1', user: { id: 'u-ana', name: 'Ana Lee', displayName: 'ana', avatarUrl: 'https://img/ana.png', app: false }, botActor: null, issue: { identifier: 'AGI-1', title: 'Title AGI-1' } },
      { id: 'cm2', body: 'bot noise', createdAt: day(-1), url: 'u', user: null, botActor: { name: 'GitHub' }, issue: { identifier: 'AGI-1' } },
      { id: 'cm3', body: 'app user', createdAt: day(-1), url: 'u', user: { id: 'u-app', name: 'Linear Bot', displayName: 'bot', avatarUrl: null, app: true }, botActor: null, issue: { identifier: 'AGI-1' } },
      { id: 'cm4', body: 'my own', createdAt: day(-1), url: 'u', user: { id: 'u-me', name: 'Joshua Hynes', displayName: 'jhynes', avatarUrl: null, app: false }, botActor: null, issue: { identifier: 'AGI-1' } },
      { id: 'cm5', body: 'older reply', createdAt: day(-3), url: 'u5', user: { id: 'u-sam', name: 'Sam Lee', displayName: 'sam', avatarUrl: null, app: false }, botActor: null, issue: { identifier: 'AGI-6' } },
    ] } },
    BriefAssigned: { issues: { pageInfo: { hasNextPage: false }, nodes: [{ identifier: 'AGI-1', title: 'Title AGI-1', url: 'https://linear.app/ada/issue/AGI-1', state: { name: 'In Progress', type: 'started' }, updatedAt: day(-1) }] } },
  };
}

function fakeFetch({ fail = {}, data = answers() } = {}) {
  const seen = [];
  const impl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    const op = /query\s+(\w+)/.exec(body.query)[1];
    seen.push({ op, variables: body.variables, headers: opts.headers, url });
    if (fail[op]) return { ok: true, status: 200, json: async () => ({ errors: [{ message: `${fail[op]} ${KEY}` }] }) };
    return { ok: true, status: 200, json: async () => ({ data: data[op] }) };
  };
  return { impl, seen };
}
const run = (extra = {}) => { const f = fakeFetch(extra.fetch); return fetchLinear({ key: KEY, fetchImpl: f.impl, now: () => NOW, sleep: noSleep, ...extra.opts }).then(out => ({ out, seen: f.seen })); };

test('no key is not_connected with the reason and nothing is fetched', async () => {
  const f = fakeFetch();
  const out = await fetchLinear({ key: null, fetchImpl: f.impl, now: () => NOW, sleep: noSleep });
  assert.equal(out.source, 'linear'); assert.deepEqual(out.orgs, ['ada']);
  assert.equal(out.status, 'not_connected'); assert.deepEqual(out.data, {});
  assert.match(out.errors[0], /key/i);
  assert.equal(f.seen.length, 0);
});

test('envelope and shape', async () => {
  const { out } = await run();
  assert.equal(out.status, 'connected'); assert.deepEqual(out.errors, []);
  assert.equal(out.fetchedAt, new Date(NOW).toISOString());
  assert.deepEqual(out.data.me, { id: 'u-me', name: 'Joshua Hynes' });
  assert.ok(out.fetched.summary); assert.equal(out.fetched.counts.completed, 1);
});

test('projects: due in 14 days or overdue and open, in my teams; issues carry the mine flag', async () => {
  const { out } = await run();
  const proj = out.data.milestones.filter(m => m.kind === 'project');
  assert.deepEqual(proj.map(m => m.name), ['Late thing', 'Config agent GA']);
  const p = proj.find(m => m.name === 'Config agent GA');
  assert.equal(p.targetDate, '2026-12-15'); assert.equal(p.team, 'AGI'); assert.equal(p.url, 'https://linear.app/ada/project/config-agent');
  assert.deepEqual(p.issues.map(i => [i.id, i.mine, i.assignee]), [['AGI-1', true, 'Joshua Hynes'], ['AGI-2', false, 'Sam Lee'], ['AGI-3', false, null]]);
  assert.deepEqual(Object.keys(p.issues[0]).sort(), ['assignee', 'id', 'mine', 'state', 'title', 'url']);
});

test('milestones skip done ones and name their project; cycles ending soon in my teams only', async () => {
  const { out } = await run();
  const ms = out.data.milestones.filter(m => m.kind === 'milestone');
  assert.deepEqual(ms.map(m => m.name), ['Beta']);
  assert.equal(ms[0].project, 'Config agent GA'); assert.equal(ms[0].team, 'AGI'); assert.equal(ms[0].issues[0].mine, true);
  const cy = out.data.milestones.filter(m => m.kind === 'cycle');
  assert.deepEqual(cy.map(m => m.name), ['Cycle 42']);
  assert.equal(cy[0].targetDate, day(3).slice(0, 10));
  assert.equal(cy[0].url, 'https://linear.app/ada/team/AGI/cycle/42');
  assert.equal(cy[0].team, 'AGI');
});

test('milestones come back ordered by target date', async () => {
  const { out } = await run();
  const dates = out.data.milestones.map(m => m.targetDate);
  assert.deepEqual(dates, [...dates].sort());
});

test('completed and assigned', async () => {
  const { out } = await run();
  assert.deepEqual(out.data.completed, [{ id: 'AGI-9', title: 'Shipped it', completedAt: day(-2), url: 'https://linear.app/ada/issue/AGI-9' }]);
  assert.deepEqual(out.data.assigned, [{ id: 'AGI-1', title: 'Title AGI-1', state: 'In Progress', url: 'https://linear.app/ada/issue/AGI-1', updatedAt: day(-1) }]);
});

test('mentions: no bots, no app users, not me; text cleaned; author avatar kept', async () => {
  const { out } = await run();
  assert.deepEqual(out.data.mentions.map(m => m.url), ['https://linear.app/ada/issue/AGI-1#comment-cm1', 'u5']);
  const m = out.data.mentions[0];
  assert.deepEqual(m, { id: 'AGI-1', title: 'Title AGI-1', url: 'https://linear.app/ada/issue/AGI-1#comment-cm1', by: 'Ana Lee', byAvatar: 'https://img/ana.png', text: 'Hey @jhynes can you look', createdAt: day(-1) });
  assert.ok(!JSON.stringify(out).includes('secret'));
});

test('queries ask for me, the right window and the team scope', async () => {
  const { seen } = await run();
  const by = Object.fromEntries(seen.map(s => [s.op, s]));
  assert.equal(by.BriefProjects.variables.filter.targetDate.lte, '2026-12-23');
  assert.deepEqual(by.BriefProjects.variables.filter.status.type.nin, ['completed', 'canceled']);
  assert.equal(by.BriefCompleted.variables.filter.completedAt.gte, new Date(NOW - 14 * 864e5).toISOString());
  assert.equal(by.BriefCompleted.variables.filter.assignee.isMe.eq, true);
  assert.equal(by.BriefCycles.variables.filter.endsAt.lte, new Date(NOW + 14 * 864e5).toISOString());
  const orBodies = JSON.stringify(by.BriefComments.variables.filter.or);
  assert.ok(orBodies.includes('@jhynes') && orBodies.includes('/profile/jhynes'));
  assert.equal(by.BriefComments.variables.filter.createdAt.gte, new Date(NOW - 14 * 864e5).toISOString());
  for (const s of seen) assert.equal(s.headers.authorization, KEY);
});

test('a failing part is a partial error; the key never reaches the output', async () => {
  const { out } = await run({ fetch: { fail: { BriefCycles: 'boom' } }, opts: { } });
  assert.equal(out.status, 'connected');
  assert.equal(out.errors.length, 1);
  assert.match(out.errors[0], /cycles/i);
  assert.ok(!JSON.stringify(out).includes(KEY));
  assert.ok(out.data.milestones.some(m => m.kind === 'project'));
});

test('the viewer call failing is status error', async () => {
  const { out } = await run({ fetch: { fail: { BriefViewer: 'unauthorized' } } });
  assert.equal(out.status, 'error'); assert.deepEqual(out.data, {});
  assert.ok(!JSON.stringify(out).includes(KEY));
});
