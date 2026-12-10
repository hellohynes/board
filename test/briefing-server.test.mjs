import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, copyFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startBoard } from '../server.mjs';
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
  mkdirSync(join(dir, 'briefing-inputs'));
  for (const f of ['github', 'calendar', 'linear']) copyFileSync(join(FIX, 'inputs', f + '.json'), join(dir, 'briefing-inputs', f + '.json'));
  const old = process.env.HC_BIN; process.env.HC_BIN = join(bin, 'hc');
  const srv = await startBoard({ port: 0, dir, sessions: sess, streamsDir: streams, chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true, holding: hold, briefingNow: () => NOW, ...extra });
  const base = `http://127.0.0.1:${srv.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const api = {
    dir, hold, log, base, srv,
    get: path => fetch(base + path).then(async r => ({ status: r.status, body: await r.json() })),
    post: (path, body, headers = H) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) })),
    holding: () => (existsSync(hold) ? JSON.parse(readFileSync(hold, 'utf8')) : []),
  };
  try { return await fn(api); } finally { await srv.close(); if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old; }
}

test('GET /api/briefing builds from live state and the input files; a missing input file reads as not connected; GET never writes the holding file', async () => {
  await withBoard(async ({ get, dir, hold }) => {
    const r = await get('/api/briefing');
    assert.equal(r.status, 200);
    assert.deepEqual(validateBriefing(r.body), []);
    assert.equal(r.body.generatedAt, NOW.toISOString());
    const sec = id => r.body.sections.find(s => s.id === id);
    assert.equal(sec('schedule').status, 'ok');
    assert.equal(sec('schedule').rows[0].subject, 'Config Agent Sync');
    assert.equal(sec('milestones').rows[0].subject, 'Cycle 41', 'Linear milestones came from briefing-inputs/linear.json');
    assert.deepEqual(r.body.sourceTable.filter(t => t.status === 'not_connected').map(t => `${t.source}/${t.org}`).sort(), ['calendar/ada', 'confluence/dialpad', 'drive/dialpad', 'jira/dialpad', 'slack/ada', 'slack/dialpad', 'transcripts/dialpad']);
    assert.equal(sec('needs_you').rows[0].subject, 'config agent', 'the human review thread is first and named by its topic');
    assert.equal(existsSync(hold), false);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'briefing-topic-map.json'), 'utf8')).topics.map(t => t.id), ['ada-config-agent', 'notification-kit'], 'the generated topic map is written next to the board');
    const sources = await get('/api/briefing/sources');
    assert.equal(sources.status, 200); assert.equal(sources.body.length, 11);
  });
});

test('the briefing is cached for a short time and rebuilt when a state or input file changes', async () => {
  await withBoard(async ({ get, dir }) => {
    const first = (await get('/api/briefing')).body;
    assert.equal((await get('/api/briefing')).body.generatedAt, first.generatedAt);
    const file = join(dir, 'briefing-inputs', 'calendar.json'), cal = JSON.parse(readFileSync(file, 'utf8'));
    cal.data.events = []; writeFileSync(file, JSON.stringify(cal));
    const t = new Date(Date.now() + 5000); utimesSync(file, t, t);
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
  await withBoard(async () => { for (let i = 0; i < 60 && calls < 3; i += 1) await new Promise(ok => setTimeout(ok, 25)); assert.ok(calls >= 3, `ran ${calls} times`); }, { briefingRefresh: async ({ dir }) => { assert.ok(dir); calls += 1; }, briefingRefreshMs: 20 });
  const stopped = calls; await new Promise(ok => setTimeout(ok, 120));
  assert.equal(calls, stopped, 'closing the server stops it');
  await withBoard(async () => { await new Promise(ok => setTimeout(ok, 60)); });
  assert.equal(calls, stopped, 'a server started without the option never calls it');
});
