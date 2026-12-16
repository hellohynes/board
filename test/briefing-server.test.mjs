import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startBoard } from '../server.mjs';
import { openDb } from '../lib/db.mjs';
import { ingestEnvelope, recordConnectorRun } from '../lib/briefing/store.mjs';
import { readMarks } from '../lib/briefing/read.mjs';
import { seedTopics } from '../lib/briefing/rules.mjs';
import { validateBriefing } from '../lib/briefing/shape.mjs';
import { FIX, NOW } from './briefing-helpers.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'brief-srv-'));
const T = '2026-12-09T09:00:00.000Z';

// The real server on port 0 with a temp board dir, a temp holding file and a fake hc: `get` says the terminal is live, `send` records the message.
async function withBoard(fn, extra = {}) {
  const dir = tmp(), sess = tmp(), streams = tmp(), bin = tmp(), hold = join(tmp(), 'holding.json'), log = join(bin, 'sent.log');
  writeFileSync(join(bin, 'hc'), `#!/bin/sh\nif [ "$1" = get ]; then echo '{"state":"live"}'; else printf '%s\\n' "$@" >> '${log}'; fi\n`); chmodSync(join(bin, 'hc'), 0o755);
  // board.json names the streams; their status and next step come from the stream files, as in the live board.
  const stream = (name, next) => `---\nname: ${name}\ndescription: test stream\ntype: stream\nproject: x\ndate: 2026-12-09\nstatus: active\n${next ? `next: "${next}"\n` : ''}---\n\n## Now\n- x\n`;
  writeFileSync(join(streams, 'ada-config-agent.md'), stream('ada-config-agent', 'User: answer the open calls'));
  writeFileSync(join(streams, 'notification-kit.md'), stream('notification-kit', 'User: pick the adapter'));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: T, streams: [
    { id: 'ada-config-agent', group: 'Dialpad', name: 'Ada config agent' },
    { id: 'notification-kit', group: 'Dialpad', name: 'Notification kit' },
    { id: 'other', group: 'Dialpad', name: 'Other' }], cards: [
    { id: 'ada-config-agent', col: 'idle', status: 'Idle', title: 'Config agent effort', stream: 'ada-config-agent', updatedAt: T, drawer: { waitingOn: 'Nothing.' } }] }));
  // The briefing's inputs live in the store: ingest three fixture envelopes the way the ingest script does, through a second connection.
  const dbFile = join(tmp(), 'board.db');
  const ingest = env => { const c = openDb(dbFile); try { return ingestEnvelope(c, env); } finally { c.close(); } };
  for (const f of ['github', 'calendar', 'linear']) ingest(JSON.parse(readFileSync(join(FIX, 'inputs', f + '.json'), 'utf8')));
  const old = process.env.HC_BIN; process.env.HC_BIN = join(bin, 'hc');
  const srv = await startBoard({ port: 0, dir, sessions: sess, streamsDir: streams, chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true, db: dbFile, holding: hold, briefingNow: () => NOW, ...extra });
  const base = `http://127.0.0.1:${srv.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const api = {
    dir, hold, log, base, srv, ingest, dbFile,
    get: path => fetch(base + path).then(async r => ({ status: r.status, body: await r.json() })),
    post: (path, body, headers = H) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) })),
    holding: () => (existsSync(hold) ? JSON.parse(readFileSync(hold, 'utf8')) : []),
  };
  try { return await fn(api); } finally { await srv.close(); if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old; }
}

test('GET /api/briefing builds from live state and the stored inputs; a source never ingested reads as not connected; GET never writes the holding file', async () => {
  await withBoard(async ({ get, dir, hold }) => {
    const r = await get('/api/briefing');
    assert.equal(r.status, 200);
    assert.deepEqual(validateBriefing(r.body), []);
    assert.equal(r.body.generatedAt, NOW.toISOString());
    const sec = id => r.body.sections.find(s => s.id === id);
    assert.equal(sec('schedule').status, 'ok');
    assert.equal(sec('schedule').rows[0].subject, 'Config Agent Sync');
    assert.equal(sec('milestones').rows[0].subject, 'Cycle 41', 'Linear milestones came from the stored linear envelope');
    assert.deepEqual(r.body.sourceTable.filter(t => t.status === 'not_connected').map(t => `${t.source}/${t.org}`).sort(), ['calendar/ada', 'confluence/dialpad', 'drive/dialpad', 'jira/dialpad', 'slack/ada', 'slack/dialpad', 'transcripts/dialpad']);
    assert.equal(sec('needs_you').rows[0].subject, 'config agent', 'the human review thread is first and named by its topic');
    assert.equal(existsSync(hold), false);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'briefing-topic-map.json'), 'utf8')).topics.map(t => t.id), ['ada-config-agent', 'notification-kit'], 'the generated topic map is written next to the board');
    const sources = await get('/api/briefing/sources');
    assert.equal(sources.status, 200); assert.equal(sources.body.length, 11);
  }, { briefingSections: null });
});

test('the briefing is cached for a short time and rebuilt when an input is ingested', async () => {
  await withBoard(async ({ get, ingest }) => {
    const first = (await get('/api/briefing')).body;
    assert.equal((await get('/api/briefing')).body.generatedAt, first.generatedAt);
    const cal = JSON.parse(readFileSync(join(FIX, 'inputs', 'calendar.json'), 'utf8'));
    cal.data.events = []; cal.fetchedAt = '2026-12-09T15:00:00.000Z'; ingest(cal);
    const second = (await get('/api/briefing')).body;
    assert.equal(second.sections.find(s => s.id === 'schedule').status, 'empty', 'the changed input was read');
  }, { briefingNow: () => new Date(NOW.getTime() + Math.floor(Math.random() * 1000)) });
});

test('the input box: a state-changing call needs the board origin; a thought goes to Holding with its time parsed', async () => {
  await withBoard(async ({ post, base, holding, get }) => {
    assert.equal((await post('/api/briefing/input', { text: 'x' }, { 'content-type': 'application/json' })).status, 403, 'no Origin');
    assert.equal((await post('/api/briefing/input', { text: 'x' }, { origin: base, 'content-type': 'application/json' })).status, 403, 'no X-Board-Request');
    assert.equal((await post('/api/briefing/input', { text: '   ' })).status, 400);
    const r = await post('/api/briefing/input', { text: 'ask about the layout when I meet Ana' });
    assert.equal(r.status, 200); assert.equal(r.body.routedTo, 'holding'); assert.match(r.body.holdingId, /^h_\d+/);
    assert.deepEqual(holding().map(h => [h.id, h.text, h.returnsWhen, h.status]), [[r.body.holdingId, 'ask about the layout when I meet Ana', { type: 'meeting', person: 'Ana' }, 'holding']]);
    const b = (await get('/api/briefing')).body;
    assert.deepEqual(b.holding.map(h => h.id), [r.body.holdingId], 'the next briefing shows it at once');
    assert.equal((await post('/api/briefing/input', { text: 'buy a new keyboard' })).body.routedTo, 'holding');
    assert.equal(holding().length, 2);
  });
});

test('a note about an effort is posted as a comment on that effort card through the board comment path; without an effort card it goes to Holding', async () => {
  await withBoard(async ({ post, holding, log, get }) => {
    const r = await post('/api/briefing/input', { text: 'the config agent grouping should default to topic' });
    assert.equal(r.status, 200); assert.deepEqual([r.body.routedTo, r.body.effortId, r.body.cardId], ['effort', 'ada-config-agent', 'ada-config-agent']);
    assert.deepEqual(holding(), []);
    const sent = readFileSync(log, 'utf8');
    assert.match(sent, /BOARD COMMENT card=ada-config-agent title=Config agent effort .*text=the config agent grouping should default to topic/);
    assert.match(sent, /^tada$/m, 'routed like any comment on an Ada card');
    const state = (await get('/api/state')).body;
    assert.ok(state.live.inbox.some(x => x.kind === 'comment' && x.cardId === 'ada-config-agent' && x.text.startsWith('the config agent grouping')), 'it is in the inbox like a typed comment');
    // notification kit has no effort card: the note is kept in Holding instead of lost.
    const h = await post('/api/briefing/input', { text: 'the notification kit adapter should wait' });
    assert.equal(h.status, 200); assert.equal(h.body.routedTo, 'holding'); assert.equal(holding().length, 1);
  });
});

test('a note whose delivery fails is still saved and reported as failed, not lost', async () => {
  await withBoard(async ({ post }) => {
    process.env.HC_BIN = '/nonexistent/hc'; // withBoard puts the old value back
    const r = await post('/api/briefing/input', { text: 'the config agent grouping should default to topic' });
    assert.equal(r.status, 502); assert.equal(r.body.ok, false); assert.equal(r.body.saved, true); assert.equal(r.body.routedTo, 'effort');
  });
});

test('marking a holding item done keeps it out of the briefing; an unknown id is a 404', async () => {
  await withBoard(async ({ post, get, holding }) => {
    const { body: { holdingId } } = await post('/api/briefing/input', { text: 'remind me to book the room' });
    assert.equal((await post(`/api/briefing/holding/${holdingId}/done`, {})).body.status, 'done');
    assert.equal(holding()[0].status, 'done'); assert.ok(holding()[0].doneAt);
    assert.deepEqual((await get('/api/briefing')).body.holding, []);
    assert.equal((await post('/api/briefing/holding/h_nope/done', {})).status, 404);
  });
});

test('the refresh hook runs the fetchers on an interval and is off by default', async () => {
  let calls = 0;
  await withBoard(async () => { for (let i = 0; i < 60 && calls < 3; i += 1) await new Promise(ok => setTimeout(ok, 25)); assert.ok(calls >= 3, `ran ${calls} times`); }, { briefingRefresh: async ({ dir, db }) => { assert.ok(dir); assert.ok(db, 'the store is handed over, or no fetch ever lands'); calls += 1; }, briefingRefreshMs: 20 });
  const stopped = calls; await new Promise(ok => setTimeout(ok, 120));
  assert.equal(calls, stopped, 'closing the server stops it');
  await withBoard(async () => { await new Promise(ok => setTimeout(ok, 60)); });
  assert.equal(calls, stopped, 'a server started without the option never calls it');
});

test('the connector refresh has its own timer: it gets the store, never overlaps itself, never delays the 15-minute path, and is off unless given', async () => {
  let running = 0, overlaps = 0, calls = 0, fast = 0;
  await withBoard(async () => { for (let i = 0; i < 80 && calls < 2; i += 1) await new Promise(ok => setTimeout(ok, 25)); },
    { briefingRefresh: async () => { fast += 1; }, briefingRefreshMs: 15, connectorRefreshFirstMs: 5, connectorRefreshMs: 10,
      connectorRefresh: async ({ db, dir }) => { assert.ok(db && dir); running += 1; calls += 1; if (running > 1) overlaps += 1; await new Promise(ok => setTimeout(ok, 60)); running -= 1; } });
  assert.ok(calls >= 2, `ran ${calls} times`); assert.equal(overlaps, 0, 'a slow run is never started twice'); assert.ok(fast >= 3, `the fast path still ran ${fast} times while a connector run was in progress`);
  const stopped = calls; await new Promise(ok => setTimeout(ok, 120)); assert.equal(calls, stopped, 'closing the server stops it');
  await withBoard(async () => { await new Promise(ok => setTimeout(ok, 60)); });
  assert.equal(calls, stopped, 'off when not given');
});

// A fake connector runner that blocks until released, reporting progress the way runConnectors does.
function fakeRunner() {
  const calls = []; let release; let gate = new Promise(ok => { release = ok; });
  return { calls, release: () => { release(); gate = Promise.resolve(); },
    run: async ({ db, only, onProgress }) => { assert.ok(db); calls.push([...only]); for (const source of only) { onProgress({ source, phase: 'start' }); await gate; onProgress({ source, phase: 'end', ok: true }); } return { results: [] }; } };
}
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

test('opening Now starts a background refresh of the stale connector sources only: fresh ones and a failure under 5 minutes old are skipped, and a second open while it runs does nothing', async () => {
  const fr = fakeRunner();
  await withBoard(async ({ get, post, dbFile }) => {
    const c = openDb(dbFile), min = n => new Date(NOW.getTime() - n * 60e3).toISOString();
    try {
      recordConnectorRun(c, 'calendar', { at: min(5), ok: true });                     // fresh (threshold 30 min)
      recordConnectorRun(c, 'slack', { at: min(40), ok: true }); recordConnectorRun(c, 'slack', { at: min(2), ok: false, error: 'timed out' }); // failed 2 min ago: wait
      recordConnectorRun(c, 'confluence', { at: min(7 * 60), ok: true });               // older than 6 h
      recordConnectorRun(c, 'transcripts', { at: min(10), ok: true }); recordConnectorRun(c, 'transcripts', { at: min(6), ok: false, error: 'x' }); // failed 6 min ago: retried
    } finally { c.close(); }                                                            // drive: never tried
    const t0 = Date.now();
    assert.equal((await post('/api/look', { open: true })).status, 200);
    assert.ok(Date.now() - t0 < 1500, 'the open does not wait for the refresh');
    await sleep(30);
    assert.deepEqual(fr.calls, [['drive', 'confluence', 'transcripts']], 'in fastest-first order, stale ones only');
    assert.deepEqual((await get('/api/briefing')).body.refreshing, [{ source: 'drive', state: 'running' }, { source: 'confluence', state: 'queued' }, { source: 'transcripts', state: 'queued' }]);
    await post('/api/look', { open: false }); await post('/api/look', { open: true });
    await sleep(30);
    assert.equal(fr.calls.length, 1, 'a second open while a refresh runs starts nothing');
    fr.release(); await sleep(60);
    assert.deepEqual((await get('/api/briefing')).body.refreshing, [], 'nothing is refreshing once it finished');
  }, { connectorRun: fr.run, store: 'sqlite' });
});

test('POST /api/briefing/refresh: refreshes what is stale, ?force=1 refreshes the named sources anyway, and it answers 503 when the refresh is off', async () => {
  const fr = fakeRunner(); fr.release();
  await withBoard(async ({ post, dbFile }) => {
    const c = openDb(dbFile);
    try { for (const s of ['calendar', 'slack', 'drive', 'confluence', 'transcripts']) recordConnectorRun(c, s, { at: new Date(NOW.getTime() - 60e3).toISOString(), ok: true }); } finally { c.close(); }
    let r = await post('/api/briefing/refresh', {});
    assert.deepEqual([r.status, r.body.started, r.body.reason], [200, false, 'fresh']);
    r = await post('/api/briefing/refresh?only=slack,calendar&force=1', {});
    assert.deepEqual([r.body.started, r.body.sources], [true, ['calendar', 'slack']], 'named sources, fastest first');
    await sleep(30); assert.deepEqual(fr.calls, [['calendar', 'slack']]);
    assert.equal((await post('/api/briefing/refresh', {}, { 'content-type': 'application/json' })).status, 403, 'the same Origin gate as every other POST');
  }, { connectorRun: fr.run });
  await withBoard(async ({ post }) => { assert.equal((await post('/api/briefing/refresh', {})).status, 503); });
});

test('a failing connector refresh shows in /api/briefing/sources and in the briefing as stale since the first failure, with the last good fetch time', async () => {
  await withBoard(async ({ get, dbFile }) => {
    const c = openDb(dbFile);
    try {
      recordConnectorRun(c, 'calendar', { at: '2026-12-09T14:00:00Z', ok: false, error: 'timed out after 240 s' });
      recordConnectorRun(c, 'calendar', { at: '2026-12-09T14:30:00Z', ok: false, error: 'timed out after 240 s' });
    } finally { c.close(); }
    const rows = (await get('/api/briefing/sources')).body.filter(r => r.source === 'calendar' && r.org === 'dialpad');
    assert.equal(rows[0].staleSince, '2026-12-09T14:00:00.000Z'); assert.equal(rows[0].refreshError, 'timed out after 240 s');
    assert.ok(rows[0].fetchedAt, 'the last good snapshot is still what is shown');
    const b = (await get('/api/briefing')).body;
    assert.equal(b.sourceTable.find(r => r.source === 'calendar' && r.org === 'dialpad').staleSince, '2026-12-09T14:00:00.000Z', 'recording a run busts the briefing cache');
    assert.equal(b.sourceTable.find(r => r.source === 'github').staleSince, undefined, 'a source no connector runs carries no refresh fields');
  });
});

test('the ref filter of /api/signals/search, GET /api/topics and POST /api/topics/rule (which refiles) work behind the board gate', async () => {
  await withBoard(async ({ get, post, base, ingest, dbFile }) => {
    const seed = { areas: [{ id: 'dialtone', name: 'Dialtone', repos: [], jiraProjects: [], aliases: [], streams: [] }, { id: 'beacon', name: 'Beacon', repos: [], jiraProjects: [], aliases: [], streams: [] }],
      projects: [{ id: 'resizable', name: 'Dialtone resizable', area: 'dialtone', streams: [], tickets: [], prs: [], branches: [], aliases: [] }] };
    const c = openDb(dbFile); try { seedTopics(c, seed); } finally { c.close(); }
    ingest({ source: 'github', status: 'connected', fetchedAt: '2026-12-09T16:00:00.000Z', orgs: ['dialpad'], data: { mergedPrs: [{ org: 'dialpad', repo: 'dialpad/dialtone', number: 1900, title: 'fix: DLT-4050 trade space', author: 'Sam Lee' }] } });
    const hit = (await get('/api/signals/search?ref=' + encodeURIComponent('ticket:dlt-4050'))).body.results;
    assert.deepEqual(hit.map(r => r.title), ['fix: DLT-4050 trade space']);
    assert.ok(hit[0].refs.some(r => r.kind === 'repo' && r.value === 'dialpad/dialtone'));
    assert.deepEqual((await get('/api/signals/search?ref=ticket:DLT-4050&ref=person:nobody')).body.results, [], 'every ref must hold');
    assert.equal((await get('/api/signals/search?ref=color:red')).status, 400);
    assert.equal((await get('/api/signals/search?ref=ticket:')).status, 400);
    const before = (await get('/api/topics')).body.topics;
    assert.deepEqual(before.map(t => [t.id, t.kind, t.parent, t.signals]), [['area:dialtone', 'area', null, 0], ['area:beacon', 'area', null, 0], ['project:resizable', 'project', 'area:dialtone', 0]]);
    const add = await post('/api/topics/rule', { topic: 'project:resizable', kind: 'ticket', value: 'dlt-4050' });
    assert.equal(add.status, 200, JSON.stringify(add.body)); assert.equal(add.body.changed, true); assert.equal(add.body.value, 'DLT-4050');
    assert.ok(add.body.refiled.filed >= 1);
    const after = (await get('/api/topics')).body.topics;
    assert.equal(after.find(t => t.id === 'project:resizable').signals, 1); assert.equal(after.find(t => t.id === 'area:dialtone').signals, 1);
    assert.deepEqual(after.find(t => t.id === 'project:resizable').counts, { ticket: 1 });
    assert.deepEqual((await get('/api/signals/search?ref=ticket:DLT-4050')).body.results[0].topics.map(t => [t.id, t.why]), [['project:resizable', 'project-ref'], ['area:dialtone', 'area-via-project']]);
    const gone = await post('/api/topics/rule', { topic: 'project:resizable', kind: 'ticket', value: 'DLT-4050', remove: true });
    assert.equal(gone.status, 200); assert.equal(gone.body.refiled.filed, 0);
    assert.equal((await post('/api/topics/rule', { topic: 'area:dialtone', kind: 'ticket', value: 'DLT-1' })).status, 400);
    assert.equal((await post('/api/topics/rule', { topic: 'project:nope', kind: 'alias', value: 'a b' })).status, 400);
    assert.equal((await post('/api/topics/rule', { topic: 'project:resizable', kind: 'alias', value: 'a b' }, { 'content-type': 'application/json' })).status, 403, 'no board origin, no change');
    assert.equal((await fetch(base + '/api/topics', { headers: { origin: 'http://evil.example' } })).status, 403);
  });
});

test('GET /api/signals/search finds signals across sources, marks what is no longer in the newest snapshot, and needs the board origin', async () => {
  await withBoard(async ({ get, base, ingest }) => {
    const hit = await get('/api/signals/search?q=' + encodeURIComponent('config agent') + '&kind=events');
    assert.equal(hit.status, 200); assert.equal(hit.body.query, 'config agent');
    assert.ok(hit.body.results.some(r => r.source === 'calendar' && r.title === 'Config Agent Sync' && r.current === true));
    for (const r of hit.body.results) assert.deepEqual(Object.keys(r).sort(), ['at', 'current', 'id', 'kind', 'org', 'person', 'refs', 'seen_at', 'snippet', 'source', 'title', 'topics', 'url']);
    const gh = (await get('/api/signals/search?q=' + encodeURIComponent('config agent') + '&source=github&limit=1')).body.results;
    assert.deepEqual(gh.map(r => r.source), ['github'], 'the source filter and the limit apply');
    assert.deepEqual((await get('/api/signals/search?q=*')).body.results, [], 'a hostile query is only text');
    const cal = JSON.parse(readFileSync(join(FIX, 'inputs', 'calendar.json'), 'utf8'));
    cal.data.events = []; cal.fetchedAt = '2026-12-09T15:00:00.000Z'; ingest(cal);
    const after = (await get('/api/signals/search?q=' + encodeURIComponent('Config Agent Sync') + '&kind=events')).body.results;
    assert.ok(after.length && after.every(r => r.current === false), 'kept as history, not current');
    assert.equal((await fetch(base + '/api/signals/search?q=x', { headers: { origin: 'http://evil.example' } })).status, 403);
  });
});

test('GET /api/briefing: a PR kept as merged in the store is not asked of the user, and Slack rows open the app once the team id is stored', async () => {
  await withBoard(async ({ get, ingest, dbFile }) => {
    const slack = JSON.parse(readFileSync(join(FIX, 'inputs', 'slack.json'), 'utf8'));
    slack.data.items[0].permalink = 'https://dialpad.slack.com/archives/D0C48MLEGKS/p1796845305496249';
    ingest(slack);
    const c = openDb(dbFile);
    try {
      c.prepare("INSERT INTO pr_final (key, state, value, at) VALUES ('dialpad/dialtone#1795', 'merged', '{}', ?)").run(T);
      c.prepare("INSERT INTO meta (key, value) VALUES ('slack_teams', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run('{"dialpad.slack.com":"T0YS8AK7X"}');
    } finally { c.close(); }
    const rows = (await get('/api/briefing')).body.sections.find(s => s.id === 'people').rows;
    assert.ok(!JSON.stringify(rows).includes('Fix tooltip focus'), 'the review request on merged 1795 is gone');
    assert.equal(rows.find(r => r.subject === 'Ana Lee').appHref, 'slack://channel?team=T0YS8AK7X&id=D0C48MLEGKS&message=1796845305.496249');
  });
});

test('the panel gets only Schedule, Queue and Needs your response, in that order; the other sections are built but not sent', async () => {
  await withBoard(async ({ get }) => {
    const r = await get('/api/briefing');
    assert.deepEqual(r.body.sections.map(s => s.id), ['schedule', 'needs_you', 'people']);
    assert.ok(r.body.limits.needs_you_shown === 8);
  });
  await withBoard(async ({ get }) => {
    assert.deepEqual((await get('/api/briefing')).body.sections.map(s => s.id), ['needs_you', 'schedule', 'people', 'milestones', 'pushing', 'holding', 'last_two_weeks'], 'a section comes back by listing it (null: all)');
  }, { briefingSections: null });
});

test('Mark as read: the row leaves, the mark is kept in the database, and the row returns when a newer message arrives; only person rows can be marked, and the call needs the board origin', async () => {
  await withBoard(async ({ get, post, ingest, dbFile }) => {
    const row = async () => (await get('/api/briefing')).body.sections.find(s => s.id === 'people').rows;
    const first = (await row())[0];
    assert.ok(first && first.latestAt, 'the stored GitHub items give at least one person row with a time');
    assert.equal((await post('/api/briefing/read', { id: first.id, latestAt: first.latestAt }, { 'content-type': 'application/json' })).status, 403, 'no board origin, no write');
    assert.equal((await post('/api/briefing/read', { id: 'github_0123456789', latestAt: first.latestAt })).status, 400, 'only person rows');
    assert.equal((await post('/api/briefing/read', { id: first.id, latestAt: '2099-01-01T00:00:00Z' })).status, 400, 'not a time in the future');
    const ok = await post('/api/briefing/read', { id: first.id, latestAt: first.latestAt });
    assert.equal(ok.status, 200); assert.equal(ok.body.ok, true);
    assert.ok(!(await row()).some(r => r.id === first.id), 'the row is gone at once (the cache is not served)');
    // the mark is in the database file, so a restart (a new connection) still sees it
    const reopened = openDb(dbFile);
    try { assert.equal(readMarks(reopened)[first.id], Date.parse(first.latestAt)); } finally { reopened.close(); }
    // a newer message: every GitHub item at or before the one marked moves later, so the row returns with the new time
    const gh = JSON.parse(readFileSync(join(FIX, 'inputs', 'github.json'), 'utf8'));
    const later = (list, key) => list.forEach(x => { if (Date.parse(x[key]) <= Date.parse(first.latestAt)) x[key] = '2026-12-09T14:30:00Z'; });
    later(gh.data.myPrComments || [], 'createdAt'); later(gh.data.reviewRequests || [], 'requestedAt');
    gh.fetchedAt = '2026-12-09T15:00:00.000Z'; ingest(gh);
    const again = (await row()).find(r => r.latestAt === '2026-12-09T14:30:00.000Z');
    assert.ok(again, 'a newer message brings a row back');
  });
});

test('POST /api/briefing/refresh?force=1 rechecks every source: the connector sources and the GitHub, Linear and Jira fetchers; without force the fetchers are left to their timer', async () => {
  const fr = fakeRunner(); fr.release();
  const fetched = [];
  await withBoard(async ({ post }) => {
    await sleep(40); fetched.length = 0; // the timer's first run at start
    await post('/api/briefing/refresh', {}); await sleep(30);
    assert.deepEqual(fetched, [], 'a plain refresh does not run the fetchers');
    const r = await post('/api/briefing/refresh?force=1', {}); await sleep(60);
    assert.deepEqual(r.body.fetchers, { started: true, sources: ['github', 'linear', 'jira'] });
    assert.deepEqual(r.body.sources, ['calendar', 'slack', 'drive', 'confluence', 'transcripts']);
    assert.deepEqual(fr.calls.at(-1), ['calendar', 'slack', 'drive', 'confluence', 'transcripts']);
    assert.equal(fetched.length, 1, 'the fetchers ran once');
    await post('/api/briefing/refresh?force=1&only=github', {}); await sleep(60);
    assert.deepEqual(fetched.at(-1), ['github'], 'a named source is rechecked alone');
  }, { connectorRun: fr.run, briefingRefreshMs: 3600e3, briefingRefresh: async ({ only }) => { fetched.push(only); } });
});

test('a failing source shows in the briefing as failing with its first failed time and a scrubbed reason; its rows stay; no token reaches the page', async () => {
  await withBoard(async ({ get, dbFile }) => {
    const c = openDb(dbFile);
    try {
      recordConnectorRun(c, 'github', { at: '2026-12-09T14:00:00.000Z', ok: false, error: 'request failed with token ghp_abcdefghijklmnop1234567890 and Bearer abcdefghijklmnop12345' });
      recordConnectorRun(c, 'github', { at: '2026-12-09T14:30:00.000Z', ok: false, error: 'request failed again' });
    } finally { c.close(); }
    const b = (await get('/api/briefing')).body;
    const h = b.health.find(x => x.source === 'github');
    assert.deepEqual([h.state, h.since], ['failing', '2026-12-09T14:00:00.000Z']);
    assert.ok(b.sections.find(s => s.id === 'people').rows.some(r => r.fresh && r.fresh.source === 'github' && r.fresh.state === 'failing'), 'the GitHub rows stay, marked');
    const text = JSON.stringify(b);
    assert.doesNotMatch(text, /ghp_[A-Za-z0-9]{10}|Bearer [A-Za-z0-9]{12}/, 'no token shape in the page payload');
  });
});

test('the written summary: a failed run leaves the template headline and says so; a good run is stored once and served with its citations', async () => {
  const facts = JSON.stringify({ headlines: ['Config Agent Sync is today at 10:30 AM'], summary: [{ t: 'Nothing waits on you, and Config Agent Sync is today at 10:30 AM.', cites: [] }] });
  let calls = 0, fail = true;
  const summaryCall = async () => { calls++; if (fail) throw new Error('model unreachable'); return { text: facts }; };
  await withBoard(async ({ get, post }) => {
    const wait = async ok => { for (let i = 0; i < 100; i++) { const r = await get('/api/briefing'); if (ok(r.body)) return r.body; await new Promise(x => setTimeout(x, 30)); } throw new Error('the summary never settled'); };
    assert.equal((await post('/api/look', { open: true })).status, 200);
    const failed = await wait(b => b.failed);
    assert.equal(failed.written, null);
    assert.match(failed.headline.text, /Config Agent GA is due Monday/, 'the template headline is still there');
    assert.deepEqual(failed.writing, []);
    assert.equal(calls, 1, 'one run; an unreachable model is not asked twice');
    await post('/api/look', { open: true });
    assert.equal(calls, 1, 'a failed hash is not retried by another open');
    fail = false;
    assert.equal((await post('/api/briefing/summary', {})).status, 200); // the notice's Retry
    const done = await wait(b => b.written);
    assert.equal(done.failed, null);
    assert.equal(done.written.current, true);
    assert.match(done.written.headline, /Config Agent Sync is today/);
    await post('/api/look', { open: true });
    assert.equal(calls, 2, 'the same facts are never written twice');
  }, { summaryCall, store: 'sqlite' });
});
