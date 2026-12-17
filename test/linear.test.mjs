import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, addEvent } from '../lib/db.mjs';
import { allLinkedFinished, applyColumns } from '../lib/placement.mjs';
import { createDeriver } from '../lib/derive.mjs';
import { readEvents } from '../lib/events.mjs';
import { exportBoard } from '../lib/exporter.mjs';
import {
  linearKey, scopeFilter, createLinearClient, normalizeIssue, isFinishedState, linearFinished,
  planShadow, projectEffortMap, ticketEffortMap, effortFor, mentionsUser, KEYCHAIN_SERVICE,
} from '../lib/linear.mjs';
import { applyShadow, shadowStats, ticketEffortMapFromStore } from '../lib/linearshadow.mjs';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const iso = t => new Date(t).toISOString();
const issue = (over = {}) => ({
  id: 'uuid-1', identifier: 'AGI-1', title: 'Fix the thing', updatedAt: '2026-12-09T10:00:00Z',
  state: { name: 'In Progress', type: 'started' }, assignee: { name: 'Josh' }, creator: { name: 'Josh' },
  team: { key: 'AGI', name: 'AGI' }, project: { id: 'p1', name: 'Alpha' }, comments: { nodes: [] }, ...over,
});

// ---- access ----
test('linearKey reads the keychain service board-linear and returns null when it is absent', () => {
  assert.equal(KEYCHAIN_SERVICE, 'board-linear');
  let seen;
  assert.equal(linearKey({ exec: (cmd, args) => { seen = [cmd, args]; return 'lin_api_secret\n'; } }), 'lin_api_secret');
  assert.deepEqual(seen, ['security', ['find-generic-password', '-s', 'board-linear', '-w']]);
  assert.equal(linearKey({ exec: () => '' }), null);
  assert.equal(linearKey({ exec: () => { throw new Error('The specified item could not be found in the keychain'); } }), null);
});

// ---- the scope query and the paginated client ----
test('the scope query is the AGI/LOOP assignment or creation of the user, plus every referenced ticket', () => {
  const f = scopeFilter({ ticketIds: ['AGI-12', 'LOOP-3', 'AGI-12', 'DDT-1', 'not-a-ticket'] });
  assert.deepEqual(f.or[0].and[0], { team: { key: { in: ['AGI', 'LOOP'] } } });
  assert.deepEqual(f.or[0].and[1], { or: [{ assignee: { isMe: { eq: true } } }, { creator: { isMe: { eq: true } } }] });
  // Every ticket-shaped reference becomes a clause, each id once; 'not-a-ticket' is not one.
  assert.deepEqual(f.or.slice(1), [
    { and: [{ team: { key: { eq: 'AGI' } } }, { number: { eq: 12 } }] },
    { and: [{ team: { key: { eq: 'LOOP' } } }, { number: { eq: 3 } }] },
    { and: [{ team: { key: { eq: 'DDT' } } }, { number: { eq: 1 } }] },
  ]);
});

function fakeFetch(pages, { failures = 0 } = {}) {
  const calls = [];
  let i = 0, left = failures;
  const fn = async (url, opts) => {
    calls.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    if (left > 0) { left -= 1; throw new Error('network down'); }
    const page = pages[Math.min(i, pages.length - 1)]; i += 1;
    return { ok: true, json: async () => page };
  };
  fn.calls = calls;
  return fn;
}
const page = (nodes, hasNextPage = false, endCursor = null) => ({ data: { issues: { pageInfo: { hasNextPage, endCursor }, nodes } } });

test('the client sends the key, pages with a pause between pages, and normalises every issue', async () => {
  const fetchImpl = fakeFetch([
    page([issue({ identifier: 'AGI-1' })], true, 'cursor-1'),
    page([issue({ identifier: 'AGI-2', state: { name: 'Done', type: 'completed' } })]),
  ]);
  const sleeps = [];
  const client = createLinearClient({ key: 'k', fetchImpl, sleep: async ms => sleeps.push(ms), pageDelayMs: 10 });
  const r = await client.list({ ticketIds: ['AGI-12'] });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.issues.keys()], ['AGI-1', 'AGI-2']);
  assert.equal(r.issues.get('AGI-2').finished, true);
  assert.equal(fetchImpl.calls[0].url, 'https://api.linear.app/graphql');
  assert.equal(fetchImpl.calls[0].headers.authorization, 'k');
  assert.deepEqual(fetchImpl.calls[0].body.variables.filter, scopeFilter({ ticketIds: ['AGI-12'] }));
  assert.equal(fetchImpl.calls[0].body.variables.after, null);
  assert.equal(fetchImpl.calls[1].body.variables.after, 'cursor-1');
  assert.deepEqual(sleeps, [10], 'one pause, between the two pages');
});

test('a failed request is retried with backoff; a request that never succeeds reports an error, not a throw', async () => {
  const retryFetch = fakeFetch([page([issue()])], { failures: 1 });
  const sleeps = [];
  const r = await createLinearClient({ key: 'k', fetchImpl: retryFetch, sleep: async ms => sleeps.push(ms), retries: 2 }).list();
  assert.equal(r.ok, true); assert.equal(retryFetch.calls.length, 2); assert.equal(sleeps.length, 1);

  const down = createLinearClient({ key: 'k', fetchImpl: async () => { throw new Error('offline'); }, sleep: async () => {}, retries: 1 });
  const bad = await down.list();
  assert.equal(bad.ok, false); assert.match(bad.error, /offline/); assert.equal(bad.total, 0);

  const graphql = createLinearClient({ key: 'k', fetchImpl: async () => ({ ok: true, json: async () => ({ errors: [{ message: 'Field not found' }] }) }), sleep: async () => {}, retries: 0 });
  assert.match((await graphql.list()).error, /Field not found/);
});

test('no key: the client does not call the network and says the source is unavailable', async () => {
  let called = false;
  const client = createLinearClient({ key: null, fetchImpl: async () => { called = true; } });
  const r = await client.list();
  assert.equal(r.ok, false); assert.match(r.error, /no Linear API key/); assert.equal(called, false);
});

// ---- the stale check ----
test('AGI/LOOP tickets on a card resolve through live.linear: all Done or Canceled finishes it, unknown never does', () => {
  const card = { id: 'c', col: 'waiting', title: 'AGI-12 and LOOP-3', prs: [], drawer: {}, comments: [] };
  const live = linear => ({ prs: {}, jira: {}, agents: {}, linear });
  assert.equal(allLinkedFinished(card, live({ 'AGI-12': { status: 'Done', state: 'completed' }, 'LOOP-3': { status: 'Canceled', state: 'canceled' } })), true);
  assert.equal(allLinkedFinished(card, live({ 'AGI-12': { status: 'Done', state: 'completed' }, 'LOOP-3': { status: 'In Progress', state: 'started' } })), false);
  assert.equal(allLinkedFinished(card, live({ 'AGI-12': { status: 'Done', state: 'completed' } })), false, 'an unknown ticket is not finished');
  assert.equal(allLinkedFinished({ ...card, title: 'DT-1 and AGI-12' }, { prs: {}, jira: { 'DT-1': { status: 'Done' } }, agents: {}, linear: { 'AGI-12': { status: 'Done', state: 'completed' } } }), true);
  // A Waiting card with options is closed as stale once its Linear tickets are finished.
  const out = applyColumns([{ ...card, drawer: { options: [{ id: 'a', label: 'A' }] } }], live({ 'AGI-12': { status: 'Done', state: 'completed' }, 'LOOP-3': { status: 'Canceled', state: 'canceled' } }), NOW)[0];
  assert.equal(out.col, 'done'); assert.equal(out.stale, true);
});

test('a Linear state finishes only when it is Done or Canceled', () => {
  assert.equal(isFinishedState({ name: 'Done', type: 'completed' }), true);
  assert.equal(isFinishedState({ name: 'Canceled', type: 'canceled' }), true);
  assert.equal(isFinishedState({ name: 'Duplicate', type: 'canceled' }), true);
  assert.equal(isFinishedState({ name: 'In Progress', type: 'started' }), false);
  assert.equal(isFinishedState({ name: 'Backlog', type: 'backlog' }), false);
  assert.equal(linearFinished({ status: 'Done' }), true);
  assert.equal(linearFinished({ status: 'Todo' }), false);
  assert.equal(linearFinished(null), false);
});

// ---- shadow events ----
test('shadow plan: the first sighting is a baseline; then one event per change, none for a repeat', () => {
  const first = normalizeIssue(issue());
  let p = planShadow({ issues: { 'AGI-1': first }, previous: {} });
  assert.equal(p.events.length, 0); assert.equal(p.state['AGI-1'].status, 'In Progress');

  const moved = normalizeIssue(issue({ state: { name: 'Done', type: 'completed' } }));
  p = planShadow({ issues: { 'AGI-1': moved }, previous: p.state });
  assert.deepEqual(p.events.map(e => e.kind), ['issue_status']);
  assert.match(p.events[0].facts, /AGI-1 moved to Done/);

  const again = planShadow({ issues: { 'AGI-1': moved }, previous: p.state });
  assert.equal(again.events.length, 0);

  const reassigned = normalizeIssue(issue({ state: { name: 'Done', type: 'completed' }, assignee: { name: 'Ada' } }));
  assert.deepEqual(planShadow({ issues: { 'AGI-1': reassigned }, previous: p.state }).events.map(e => e.kind), ['issue_assigned']);
});

test('a mention is a new comment that names the user; other comments are recorded but not logged', () => {
  assert.equal(mentionsUser('@josh can you look?'), true);
  assert.equal(mentionsUser('cc @hynes'), true);
  assert.equal(mentionsUser('@someone else'), false);
  const base = normalizeIssue(issue({ comments: { nodes: [{ id: 'c1', body: 'started', user: { name: 'Ada' } }] } }));
  const p0 = planShadow({ issues: { 'AGI-1': base }, previous: {} });
  const withComments = nodes => normalizeIssue(issue({ comments: { nodes } }));
  const c1 = { id: 'c1', body: 'started', user: { name: 'Ada' } };
  const c2 = { id: 'c2', body: '@josh can you look?', user: { name: 'Ada' } };
  const c3 = { id: 'c3', body: 'no mention here', user: { name: 'Ada' } };
  const p1 = planShadow({ issues: { 'AGI-1': withComments([c1, c2]) }, previous: p0.state });
  assert.deepEqual(p1.events.map(e => e.kind), ['issue_comment_mention']);
  const p2 = planShadow({ issues: { 'AGI-1': withComments([c1, c2, c3]) }, previous: p1.state });
  assert.equal(p2.events.length, 0);
  const p3 = planShadow({ issues: { 'AGI-1': withComments([c1, c2, c3]) }, previous: p1.state });
  assert.equal(p3.events.length, 0, 'the same mention is never written twice');
});

test('shadow events are written once per change, with source linear and shadow = 1', () => {
  const db = openDb(':memory:');
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM events WHERE shadow = 1').get().n;
  const base = { 'AGI-1': normalizeIssue(issue()) };
  assert.deepEqual(applyShadow(db, { issues: base, now: new Date(NOW) }), { planned: 0, written: 0, joined: 0, unjoined: 0 });
  assert.equal(count(), 0, 'a baseline writes nothing');
  const moved = { 'AGI-1': normalizeIssue(issue({ state: { name: 'Done', type: 'completed' } })) };
  assert.equal(applyShadow(db, { issues: moved, now: new Date(NOW + 1000) }).written, 1);
  assert.equal(applyShadow(db, { issues: moved, now: new Date(NOW + 2000) }).written, 0, 'no change, no event');
  assert.equal(count(), 1);
  const row = db.prepare('SELECT source, shadow, kind FROM events WHERE shadow = 1').get();
  assert.deepEqual({ ...row }, { source: 'linear', shadow: 1, kind: 'issue_status' });
  db.close();
});

// ---- the join ----
test('ticket -> effort comes from cards, branches and PRs; project -> effort from board.json', () => {
  const tickets = ticketEffortMap({
    cards: [{ id: 'c1', stream: 's-card', title: 'works on AGI-1' }],
    branches: [{ branch: 'loop-2-fix', effort: 's-branch', data: '{"pr":{"title":"LOOP-2 review"}}' }],
    prs: [{ title: 'AGI-3: a PR', effort: 's-pr' }],
  });
  assert.equal(tickets.get('AGI-1'), 's-card');
  assert.equal(tickets.get('LOOP-2'), 's-branch');
  assert.equal(tickets.get('AGI-3'), 's-pr');

  const projects = projectEffortMap({ linearProjects: { p1: 's-project', Alpha: { effort: 's-alpha' } } });
  assert.equal(effortFor({ ticket: 'AGI-9', project: { id: 'p1', name: 'Alpha' } }, { ticketEffort: tickets, projectEffort: projects }), 's-project');
  assert.equal(effortFor({ ticket: 'AGI-9', project: { id: 'nope', name: 'Alpha' } }, { ticketEffort: tickets, projectEffort: projects }), 's-alpha');
  assert.equal(effortFor({ ticket: 'AGI-1', project: { id: 'p1' } }, { ticketEffort: tickets, projectEffort: projects }), 's-card', 'the ticket wins over the project');
  assert.equal(effortFor({ ticket: 'ZZZ-9', project: null }, { ticketEffort: tickets, projectEffort: projects }), null);
});

test('a shadow event joins by ticket, else by project, else keeps effort null', () => {
  const db = openDb(':memory:');
  const t = new Map([['AGI-1', 's-ticket']]);
  const p = new Map([['p1', 's-project']]);
  applyShadow(db, { issues: { 'AGI-1': normalizeIssue(issue()), 'AGI-9': normalizeIssue(issue({ identifier: 'AGI-9' })), 'AGI-8': normalizeIssue(issue({ identifier: 'AGI-8', project: { id: 'p9', name: 'Other' } })) }, now: new Date(NOW) });
  applyShadow(db, {
    issues: {
      'AGI-1': normalizeIssue(issue({ state: { name: 'Done', type: 'completed' } })),
      'AGI-9': normalizeIssue(issue({ identifier: 'AGI-9', state: { name: 'Done', type: 'completed' } })),
      'AGI-8': normalizeIssue(issue({ identifier: 'AGI-8', project: { id: 'p9', name: 'Other' }, state: { name: 'Done', type: 'completed' } })),
    },
    ticketEffort: t, projectEffort: p, now: new Date(NOW + 1000),
  });
  const rows = db.prepare('SELECT stream_id, refs FROM events WHERE shadow = 1 ORDER BY seq').all();
  assert.equal(rows.length, 3);
  assert.equal(rows[0].stream_id, 's-ticket');
  assert.equal(rows[1].stream_id, 's-project', 'AGI-9 joins through its project p1');
  assert.equal(rows[2].stream_id, null, 'an unknown project leaves the event unjoined');
  assert.equal(JSON.parse(rows[0].refs).ticket, 'AGI-1');
  assert.deepEqual(shadowStats(db), { byKind: { issue_status: 3 }, joined: 2, unjoined: 1, total: 3 });
  db.close();
});

test('the store ticket map reads card text, the branch ledger and live PR titles', () => {
  const db = openDb(':memory:');
  db.exec("INSERT INTO streams (id, name) VALUES ('s1', 'S1'), ('s2', 'S2')");
  db.exec("INSERT INTO tasks (id, stream_id, title, data) VALUES ('c1', 's1', 'card', '{\"prs\":[{\"repo\":\"o/r\",\"n\":7}]}')");
  db.exec("INSERT INTO branches (repo, branch, effort) VALUES ('o/r', 'AGI-2-work', 's2')");
  const map = ticketEffortMapFromStore(db, { live: { prs: { 'o/r#7': { title: 'AGI-3 in the PR', url: 'u' } } } });
  assert.equal(map.get('AGI-3'), 's1');
  assert.equal(map.get('AGI-2'), 's2');
  db.close();
});

// ---- migration, derivation source, export ----
test('an older events table gains shadow on open, idempotently, and addEvent keeps it', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'board-shadow-migrate-')), 'board.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT, kind TEXT NOT NULL,
    task_id TEXT, stream_id TEXT, refs TEXT, facts TEXT NOT NULL, source TEXT);`);
  old.close();
  for (let pass = 0; pass < 2; pass += 1) {
    const db = openDb(file);
    assert.ok(db.prepare('PRAGMA table_info(events)').all().some(c => c.name === 'shadow'), `shadow exists on pass ${pass}`);
    addEvent(db, { at: iso(NOW + pass), kind: 'issue_status', facts: `AGI-1 moved (${pass})`, shadow: true }, 'linear');
    const row = db.prepare('SELECT shadow FROM events ORDER BY seq DESC LIMIT 1').get();
    assert.equal(row.shadow, 1);
    db.close();
  }
});

test('the deriver records a linear source and the issues the stale check reads', async () => {
  const runner = async (cmd, args) => (args[0] === 'ls' ? { ok: true, stdout: '{"terminals":[]}' } : { ok: false, error: 'x' });
  let asked = null;
  const linearClient = { list: async ({ ticketIds }) => { asked = ticketIds; return { ok: true, issues: new Map([['AGI-1', normalizeIssue(issue())]]), total: 1 }; } };
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'c', title: 'AGI-1', prs: [] }] }), runner, now: () => NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent', linearClient, getBranchTicketIds: () => ['LOOP-2'] });
  await d.refresh(true);
  const snap = d.snapshot();
  assert.deepEqual(asked.sort(), ['AGI-1', 'LOOP-2']);
  assert.equal(snap.sources.linear.ok, true);
  assert.equal(snap.sources.linear.total, 1);
  assert.equal(snap.linear['AGI-1'].status, 'In Progress');
});

test('no key: the linear source is unavailable and the refresh does not crash', async () => {
  const runner = async (cmd, args) => (args[0] === 'ls' ? { ok: true, stdout: '{"terminals":[]}' } : { ok: false, error: 'x' });
  const d = createDeriver({ getBoard: () => ({ cards: [] }), runner, now: () => NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent', linearClient: null });
  await d.refresh(true);
  const snap = d.snapshot();
  assert.equal(snap.sources.linear.ok, false);
  assert.match(snap.sources.linear.error, /Linear/);
  assert.deepEqual(snap.linear, {});
});

test('export leaves shadow events out unless --shadow is asked for, and the shadow file still validates', () => {
  const db = openDb(':memory:');
  addEvent(db, { at: iso(NOW), card: 'c1', kind: 'note', facts: 'a normal fact' }, 'event.mjs');
  addEvent(db, { at: iso(NOW + 1000), kind: 'issue_status', facts: 'AGI-1 moved to Done', shadow: true, refs: { ticket: 'AGI-1', project: 'p1' } }, 'linear');
  const normal = mkdtempSync(join(tmpdir(), 'board-export-'));
  exportBoard(db, { dir: normal, now: new Date(NOW) });
  assert.deepEqual(readEvents(join(normal, 'events.jsonl')).events.map(e => e.facts), ['a normal fact']);
  const sample = mkdtempSync(join(tmpdir(), 'board-export-shadow-'));
  exportBoard(db, { dir: sample, now: new Date(NOW), shadow: true });
  const lines = readFileSync(join(sample, 'events.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(lines.map(e => e.facts), ['a normal fact', 'AGI-1 moved to Done']);
  assert.equal(lines[1].shadow, true);
  assert.deepEqual(readEvents(join(sample, 'events.jsonl')).errors, [], 'the shadow line passes the event schema');
  db.close();
});
