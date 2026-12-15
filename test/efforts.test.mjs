import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { buildEfforts, cardQueue, combinedQueue, lastActivity, OLD_BATCH_ID, effortScore, rankOf, rankEfforts, reviewSession, tierOrder, effectiveTierOrder, configRoot, EFFORT_WINDOW_DAYS, OPEN_PR_STATES, EFFORT_TIERS, EFFORT_WINDOWS, AGENT_WAIT_HOURS } from '../lib/efforts.mjs';
import { dbStreams } from '../lib/dbsource.mjs';
import { startBoard } from '../server.mjs';

test('the first-pass score is events + 2 tasks + 3 PRs + 4 waiting', () => {
  assert.equal(effortScore(), 0);
  assert.equal(effortScore({ events: 2, openTasks: 1, openPrs: 1, waiting: 1 }), 2 + 2 + 3 + 4);
  assert.equal(effortScore({ waiting: 2 }), 8, 'waiting is the heaviest part');
  assert.equal(EFFORT_WINDOW_DAYS, 14);
  assert.deepEqual(OPEN_PR_STATES, ['open', 'approved', 'changes']);
});

test('efforts count the window, open work, open PRs and waiting, then rank by score', () => {
  const db = openDb(':memory:');
  const insS = db.prepare('INSERT INTO streams (id, name, status) VALUES (?, ?, ?)');
  insS.run('a', 'Alpha', 'active'); insS.run('b', 'Beta', 'paused'); insS.run('c', 'Gamma', 'active');
  const insT = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, status, owner, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insT.run('a1', 'a', 'building', 'Build it', 'Working', 'agent', '2026-12-06T10:00:00.000Z');
  insT.run('a2', 'a', 'waiting', 'Answer me', 'Awaiting you', 'you', '2026-12-05T10:00:00.000Z');
  insT.run('a3', 'a', 'done', 'Shipped', 'Done', null, '2026-12-07T10:00:00.000Z');
  insT.run('a4', 'a', 'idle', 'Old', null, null, '2026-12-01T10:00:00.000Z');
  insT.run('a5', 'a', 'review', 'Archived', null, null, '2026-12-06T10:00:00.000Z');
  insT.run('a6', 'a', 'building', 'Build it later', 'Working', 'agent', '2026-12-07T09:00:00.000Z');
  insT.run('b1', 'b', 'waiting', 'Beta wait', 'Awaiting you', 'you', '2026-12-06T10:00:00.000Z');
  db.prepare('UPDATE tasks SET archived_at = ? WHERE id = ?').run('2026-12-06T00:00:00.000Z', 'a5');
  const insP = db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)');
  insP.run('a1', 'o/r', 1, 'open'); insP.run('a1', 'o/r', 2, 'approved'); insP.run('a1', 'o/r', 3, 'merged');
  insP.run('a3', 'o/r', 4, 'open'); // a done task's PR is not open work
  const insE = db.prepare('INSERT INTO events (at, kind, task_id, stream_id, facts) VALUES (?, ?, ?, ?, ?)');
  insE.run('2026-12-06T10:00:00.000Z', 'note', 'a1', 'a', 'recent');
  insE.run('2026-12-05T10:00:00.000Z', 'note', null, 'a', 'recent');
  insE.run('2026-11-01T10:00:00.000Z', 'note', null, 'a', 'old, outside the window');
  insE.run('2026-12-06T10:00:00.000Z', 'note', 'b1', null, 'beta via its task');

  const efforts = buildEfforts(db, { now: new Date('2026-12-07T12:00:00.000Z') });
  assert.deepEqual(efforts.map(e => e.id), ['a', 'b', 'c'], 'ranked by score; the empty active stream is kept');
  assert.deepEqual(efforts.map(e => e.rank), [0, 1, 2]);

  const a = efforts[0];
  assert.deepEqual(a.counts, { events: 2, openTasks: 4, openPrs: 2, waiting: 1 });
  assert.equal(a.score, 2 + 8 + 6 + 4);
  assert.equal(a.name, 'Alpha'); assert.equal(a.status, 'active');
  assert.deepEqual(a.tasks.map(t => t.id), ['a6', 'a1', 'a2', 'a4', 'a3'], 'stage order, then recency inside a stage; archived left out');
  assert.deepEqual(Object.keys(a.tasks[0]).sort(), ['activityAt', 'carriedOver', 'done', 'hasDecision', 'id', 'laterAt', 'mine', 'owner', 'required', 'review', 'stage', 'stale', 'status', 'title', 'umbrella', 'updatedAt', 'waitingSince', 'waitsOnUser']);
  assert.equal(a.tasks[0].stage, 'Building');
  assert.equal(a.tasks[2].owner, 'you');

  const b = efforts[1];
  assert.deepEqual(b.counts, { events: 1, openTasks: 1, openPrs: 0, waiting: 1 });
  assert.equal(b.score, 1 + 2 + 4);
  assert.deepEqual(efforts[2].counts, { events: 0, openTasks: 0, openPrs: 0, waiting: 0 }, 'an active stream with nothing yet still shows');
  db.close();
});

test('an effort with no tasks and no events is only kept while it is active', () => {
  const db = openDb(':memory:');
  const insS = db.prepare('INSERT INTO streams (id, name, status) VALUES (?, ?, ?)');
  insS.run('live', 'Live', 'active'); insS.run('paused', 'Paused', 'paused'); insS.run('done', 'Done', 'done'); insS.run('blocked', 'Blocked', 'blocked');
  const efforts = buildEfforts(db, { now: new Date('2026-12-07T12:00:00.000Z') });
  assert.deepEqual(efforts.map(e => e.id), ['live']);
  db.close();
  assert.deepEqual(buildEfforts(null), [], 'no store, no efforts');
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-efforts-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  const day = d => new Date(Date.now() - d * 864e5).toISOString();
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, streams: [{ id: 's1', name: 'Stream One', group: 'Dialpad' }],
    cards: [
      { id: 'c1', stream: 's1', col: 'waiting', status: 'Awaiting you', title: 'Card one', updatedAt: day(1), prs: [{ n: 1, repo: 'o/r', state: 'open' }], drawer: {} },
      { id: 'c2', stream: 's1', col: 'building', status: 'Working', title: 'Card two', updatedAt: day(2), drawer: {} },
    ],
  }));
  writeFileSync(join(streams, 's1.md'), '---\ntype: stream\nname: s1\nstatus: active\n---\n');
  writeFileSync(join(dir, 'events.jsonl'), [
    { at: day(1), card: 'c1', kind: 'note', facts: 'Recent work' },
    { at: day(30), card: 'c1', kind: 'note', facts: 'Old work' },
  ].map(e => JSON.stringify(e)).join('\n') + '\n');
  return { dir, streams, sessions };
}

async function getEfforts(opts) {
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, ...opts });
  try {
    const state = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    const api = await (await fetch(`http://127.0.0.1:${board.port}/api/efforts`)).json();
    return { state, api };
  } finally { await board.close(); }
}

test('GET /api/state and GET /api/efforts carry the same effort shape, and file mode sends none', async () => {
  const { dir, streams, sessions } = fixture();
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); db.close();

  const { state, api } = await getEfforts({ dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile });
  assert.equal(state.efforts.length, 1);
  assert.deepEqual(api.efforts, state.efforts, 'the endpoint and the state agree');
  assert.deepEqual(state.reviewSession, [], 'no review card here, an empty session');
  assert.ok(state.board.cards.every(c => typeof c.review === 'boolean'), 'every card carries review');
  const e = state.efforts[0];
  assert.deepEqual(Object.keys(e).sort(), ['area', 'carriedOver', 'counts', 'id', 'moot', 'name', 'rank', 'score', 'serves', 'status', 'tasks', 'tier', 'window']);
  assert.equal(e.id, 's1'); assert.equal(e.name, 'Stream One'); assert.equal(e.status, 'active'); assert.equal(e.rank, 0);
  assert.equal(e.area, null); assert.equal(e.tier, null); assert.equal(e.serves, null);
  assert.deepEqual(e.counts, { events: 1, openTasks: 2, openPrs: 1, waiting: 1 }, 'the old event and the done PR do not count');
  assert.equal(e.score, 1 + 4 + 3 + 4);
  assert.deepEqual(e.tasks.map(t => t.id), ['c2', 'c1'], 'Building before Waiting on you');
  assert.deepEqual(Object.keys(e.tasks[0]).sort(), ['activityAt', 'carriedOver', 'done', 'hasDecision', 'id', 'laterAt', 'mine', 'owner', 'required', 'review', 'stage', 'stale', 'status', 'title', 'umbrella', 'updatedAt', 'waitingSince', 'waitsOnUser']);

  const files = await getEfforts({ dir, streamsDir: streams, sessions, store: 'files' });
  assert.deepEqual(files.state.efforts, [], 'no store: no efforts, no crash');
  assert.deepEqual(files.api, { efforts: [] });
});

test('an effort carries area, tier and serves from the store, and the streams payload has them too', () => {
  const db = openDb(':memory:');
  const ins = db.prepare('INSERT INTO streams (id, name, status, area, tier, serves) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run('a', 'Alpha', 'active', 'Platform', 'focus', null);
  ins.run('b', 'Beta', 'active', 'Platform', 'supporting', 'a');
  const efforts = buildEfforts(db);
  const a = efforts.find(e => e.id === 'a'), b = efforts.find(e => e.id === 'b');
  assert.equal(a.area, 'Platform'); assert.equal(a.tier, 'focus'); assert.equal(a.serves, null);
  assert.equal(b.tier, 'supporting'); assert.equal(b.serves, 'a');
  const streams = dbStreams(db);
  assert.equal(streams.find(s => s.id === 'a').tier, 'focus');
  assert.equal(streams.find(s => s.id === 'b').serves, 'a');
  assert.equal(streams.find(s => s.id === 'b').area, 'Platform');
  db.close();
});

test('rankOf orders window, then moot, agent-waiting, config agent, fewest questions, oldest, id', () => {
  const e = (id, o = {}) => ({ id, ...o });
  const order = arr => [...arr].sort(rankOf).map(x => x.id);
  assert.deepEqual(EFFORT_WINDOWS, ['live', 'today', 'paused']);
  // The tier is kept for older readers but no longer ranks: same tier, different windows.
  assert.deepEqual(EFFORT_TIERS, ['focus', 'supporting', 'spike', 'side', 'paused']);
  assert.equal(tierOrder({ tier: 'paused' }), 5);
  assert.equal(effectiveTierOrder({ tier: 'supporting', requiredQuestions: 1 }), 0);
  assert.deepEqual(order([e('none', { tier: 'focus' }), e('pause', { tier: 'focus', window: 'paused' }), e('today', { tier: 'focus', window: 'today' }), e('live', { tier: 'focus', window: 'live' })]),
    ['live', 'today', 'none', 'pause'], 'live first, then today, then not said, then paused');
  assert.deepEqual(order([e('carry', { window: 'today', carriedOver: true }), e('live', { window: 'live' })]), ['carry', 'live'], 'carried over ranks with live (tie broken by id)');
  assert.deepEqual(order([e('moot', { window: 'live', moot: true }), e('ok', { window: 'live' })]), ['ok', 'moot'], 'possibly moot goes last inside its window');
  assert.deepEqual(order([e('plain', { window: 'live' }), e('wait', { window: 'live', agentWaiting: true })]), ['wait', 'plain'], 'agent-waiting first');
  assert.deepEqual(order([e('sup', { window: 'live', serves: 'x' }), e('cfg', { window: 'live', serves: 'x', configAgent: true })]), ['cfg', 'sup'], 'a config agent before a supporting one');
  assert.deepEqual(order([e('two', { window: 'live', requiredQuestions: 2 }), e('one', { window: 'live', requiredQuestions: 1 })]), ['one', 'two'], 'fewest required questions first');
  assert.deepEqual(order([e('new', { window: 'live', since: '2026-12-02T00:00:00Z' }), e('old', { window: 'live', since: '2026-12-01T00:00:00Z' })]), ['old', 'new'], 'oldest first');
  // rankEfforts finds the root: hub serves itself, so hub and everything serving hub are config agents; leaf serves a non-root.
  const ranked = rankEfforts([e('leaf', { window: 'live', serves: 'sup' }), e('sup', { window: 'live', serves: 'hub' }), e('hub', { window: 'live', serves: 'hub' })]);
  assert.deepEqual(ranked.map(x => [x.id, x.rank]), [['hub', 0], ['sup', 1], ['leaf', 2]]);
  assert.equal(configRoot([e('a', { serves: 'b' }), e('b', { serves: 'b' }), e('c', { serves: 'b' })]), 'b');
});

test('a superseded round leaves its effort, the card queue and the review session', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name, status, window) VALUES ('s1', 'One', 'active', 'today')").run();
  const ins = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, updated_at, data) VALUES (?, ?, ?, ?, ?, ?)');
  const dec = at => JSON.stringify({ title: 'Onboarding', updatedAt: at, decision: { items: [{ id: 'q1', title: 'Which?' }], questionIds: ['q1'] } });
  ins.run('onboarding-rev1', 's1', 'waiting', 'Onboarding', '2026-12-08T10:00:00Z', dec('2026-12-08T10:00:00Z'));
  ins.run('onboarding-rev4', 's1', 'waiting', 'Onboarding', '2026-12-08T14:00:00Z', dec('2026-12-08T14:00:00Z'));
  const efforts = buildEfforts(db, { now: new Date('2026-12-08T15:00:00Z') });
  assert.deepEqual(efforts[0].tasks.map(t => t.id), ['onboarding-rev4']);
  assert.deepEqual(cardQueue(efforts).map(r => r.cardId), ['onboarding-rev4']);
  assert.deepEqual(reviewSession(efforts), []);
  db.close();
});

test('the queue counts a card assigned to me and a blocked card that asks me questions', () => {
  const db = openDb(':memory:');
  const insS = db.prepare('INSERT INTO streams (id, name, status, window) VALUES (?, ?, ?, ?)');
  insS.run('apps', 'Apps and connect', 'active', null);
  insS.run('lint', 'Dialtone lint burndown', 'active', 'today');
  const insT = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, status, owner, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  // The real GitHub test card: your text says it is yours to do, it sits in Waiting, two days old.
  insT.run('s8', 'apps', 'waiting', 'Real GitHub test of apps in Beacon (S8)', 'Awaiting you', null, '2026-12-06T00:00:00Z',
    JSON.stringify({ id: 's8', drawer: { summary: 'This one is yours to do.' }, updatedAt: '2026-12-06T00:00:00Z' }));
  // The real typography card: Blocked for 22 days, waiting on you to answer 8 questions.
  insT.run('typography-live-review', 'lint', 'idle', 'Typography live review', 'Blocked', null, '2026-11-16T00:00:00Z',
    JSON.stringify({ id: 'typography-live-review', drawer: { waitingOn: 'you', need: 'Review batch 1 and answer the 8 questions.' }, updatedAt: '2026-11-16T00:00:00Z' }));
  // A required open question joins whatever column the card is in.
  insT.run('qcard', 'lint', 'blocked', 'Question card', 'Blocked', null, '2026-12-08T00:00:00Z',
    JSON.stringify({ id: 'qcard', decision: { items: [{ id: 'q1', title: 'Which?' }], questionIds: ['q1'] }, updatedAt: '2026-12-08T00:00:00Z' }));
  const now = new Date('2026-12-09T00:00:00Z');
  const queue = cardQueue(buildEfforts(db, { now }), { now });
  assert.deepEqual(queue.map(r => r.cardId).sort(), ['qcard', 's8', 'typography-live-review']);
  const by = Object.fromEntries(queue.map(r => [r.cardId, r]));
  assert.equal(by.s8.carriedOver, true, 'a today card waiting more than 24 h carries over');
  assert.equal(by['typography-live-review'].carriedOver, true, '22 days carries over');
  assert.equal(by.qcard.carriedOver, false, 'a fresh question card is not carried over');
  db.close();
});

test('only a card_opened in the last 12 hours counts as agent-waiting', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const db = openDb(':memory:');
  const insS = db.prepare('INSERT INTO streams (id, name, status) VALUES (?, ?, ?)');
  insS.run('recent', 'Recent', 'active'); insS.run('old', 'Old', 'active');
  const insE = db.prepare('INSERT INTO events (at, kind, task_id, stream_id, facts) VALUES (?, ?, ?, ?, ?)');
  insE.run('2026-12-07T11:00:00.000Z', 'card_opened', 'c1', 'recent', 'opened');
  insE.run('2026-12-06T23:00:00.000Z', 'card_opened', 'c2', 'old', 'opened');
  assert.equal(AGENT_WAIT_HOURS, 12);
  // If the 13-hour-old open counted too, both would be waiting and the id tie-break would put "old" first.
  assert.deepEqual([...buildEfforts(db, { now })].sort((a, b) => a.rank - b.rank).map(e => e.id), ['recent', 'old']);
  db.close();
});

// ---- the queue is reined in: answered decision cards leave it, and old open questions share one row ----
const DEC_OPEN = at => JSON.stringify({ updatedAt: at, decision: { items: [{ id: 'q1', title: 'Which?', options: [{ id: 'a', label: 'A' }] }], questionIds: ['q1'], updatedAt: at } });
const DEC_ANSWERED = at => JSON.stringify({ updatedAt: at, decision: { items: [{ id: 'q1', title: 'Which?', options: [{ id: 'a', label: 'A' }] }], questionIds: ['q1'], updatedAt: at, answered: { sends: [{ at, counts: true, answers: [{ id: 'q1', option: 'a' }] }] } } });
function reinDb() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name, status, window) VALUES ('s1', 'Alpha', 'active', 'today'), ('s2', 'Beta', 'active', 'live')").run();
  const ins = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, status, owner, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('answered', 's1', 'idle', 'Answered card', 'Idle', 'you', '2026-12-08T10:00:00Z', DEC_ANSWERED('2026-12-08T10:00:00Z')); // owner is you, nothing left to answer
  ins.run('fresh-q', 's1', 'waiting', 'Fresh question', 'Awaiting you', 'you', '2026-12-08T10:00:00Z', DEC_OPEN('2026-12-08T10:00:00Z'));
  ins.run('old-q1', 's1', 'waiting', 'Old question one', 'Awaiting you', 'you', '2026-11-20T10:00:00Z', DEC_OPEN('2026-11-20T10:00:00Z'));
  ins.run('old-q2', 's2', 'waiting', 'Old question two', 'Awaiting you', 'you', '2026-11-22T10:00:00Z', DEC_OPEN('2026-11-22T10:00:00Z'));
  ins.run('plain-mine', 's1', 'idle', 'No decision page', 'Idle', 'you', '2026-11-01T10:00:00Z', JSON.stringify({ updatedAt: '2026-11-01T10:00:00Z' })); // not a decision card: owner still counts
  return db;
}
const NOW9 = new Date('2026-12-09T12:00:00Z');

test('a decision card with nothing left to answer is not in the queue just because you own it', () => {
  const db = reinDb();
  const ids = cardQueue(buildEfforts(db, { now: NOW9 }), { now: NOW9 }).map(r => r.cardId).sort();
  assert.ok(!ids.includes('answered'));
  assert.ok(ids.includes('plain-mine'), 'a card with no decision page keeps the owner rule');
  assert.ok(ids.includes('fresh-q'));
  db.close();
});

test('old cards with open questions are one batch row in the today window; fresh ones stay in the ranked queue', () => {
  const db = reinDb();
  const q = combinedQueue(buildEfforts(db, { now: NOW9 }), [], { now: NOW9 });
  assert.deepEqual(q.filter(r => r.kind === 'card').map(r => r.cardId).sort(), ['fresh-q', 'plain-mine']);
  const batch = q.filter(r => r.kind === 'batch');
  assert.equal(batch.length, 1, 'one row, never one per card');
  assert.equal(batch[0].id, OLD_BATCH_ID); assert.equal(batch[0].effectiveWindow, 'today'); assert.equal(batch[0].count, 2);
  assert.equal(batch[0].title, '2 old cards with open questions: answer or close');
  assert.deepEqual(batch[0].cards.map(c => c.cardId), ['old-q1', 'old-q2'], 'stalest first');
  assert.equal(q.length, 3, 'the queue count is rows: two cards and one batch');
  db.close();
});

test('a touch within 7 days keeps an open-question card out of the batch; a superseded round never joins it', () => {
  const db = reinDb();
  // an event on old-q1 five days ago: it was touched, so it is not old
  db.prepare("INSERT INTO events (at, kind, task_id, stream_id, facts) VALUES ('2026-12-04T10:00:00Z', 'note', 'old-q1', 's1', 'touched')").run();
  // an earlier round of the same work, with an open question and no activity for weeks: superseded, so it counts nowhere
  const ins = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, status, owner, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('round-rev1', 's1', 'waiting', 'Round', 'Awaiting you', 'you', '2026-10-01T10:00:00Z', DEC_OPEN('2026-10-01T10:00:00Z'));
  ins.run('round-rev2', 's1', 'idle', 'Round', 'Idle', 'you', '2026-12-08T10:00:00Z', DEC_ANSWERED('2026-12-08T10:00:00Z'));
  const q = combinedQueue(buildEfforts(db, { now: NOW9 }), [], { now: NOW9 });
  const batch = q.find(r => r.kind === 'batch');
  assert.deepEqual(batch.cards.map(c => c.cardId), ['old-q2'], 'old-q1 was touched; round-rev1 is superseded');
  assert.equal(batch.title, '1 old card with an open question: answer or close');
  assert.ok(q.some(r => r.cardId === 'old-q1'), 'the touched card is a normal row');
  assert.ok(!q.some(r => r.cardId === 'round-rev1' || r.cardId === 'round-rev2'));
  // no old card, no batch row
  db.prepare("UPDATE tasks SET data = ?, updated_at = '2026-12-08T10:00:00Z' WHERE id = 'old-q2'").run(DEC_OPEN('2026-12-08T10:00:00Z'));
  assert.equal(combinedQueue(buildEfforts(db, { now: NOW9 }), [], { now: NOW9 }).some(r => r.kind === 'batch'), false);
  db.close();
});

test('last activity is the newest of the card edits, answers, comments and outside touches', () => {
  const card = { updatedAt: '2026-12-01T00:00:00Z', comments: [{ at: '2026-12-03T00:00:00Z' }], decision: { updatedAt: '2026-12-02T00:00:00Z', answered: { sends: [{ at: '2026-12-05T00:00:00Z' }] } } };
  assert.equal(lastActivity(card, '2026-12-04T00:00:00Z', ['2026-12-06T00:00:00Z', undefined]), '2026-12-06T00:00:00.000Z');
  assert.equal(lastActivity({}, null, []), null);
});

test('a card the board now draws in Done shows as Done in its effort, not in the stage it was filed in', () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO streams (id, name, status) VALUES (?, ?, ?)').run('a', 'Alpha', 'active');
  const insT = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  insT.run('merged-pr', 'a', 'review', 'Merged PR', 'Awaiting review', '2026-12-06T10:00:00.000Z'); // filed In review, its PR has since merged
  insT.run('still-open', 'a', 'review', 'Open PR', 'Awaiting review', '2026-12-06T09:00:00.000Z');
  insT.run('paused-card', 'a', 'building', 'Paused', 'Working', '2026-12-06T08:00:00.000Z');
  const up = db.prepare('INSERT INTO card_cols (task_id, col, since) VALUES (?, ?, ?)');
  up.run('merged-pr', 'done', '2026-12-07T09:00:00.000Z'); up.run('still-open', 'review', '2026-12-06T09:00:00.000Z'); up.run('paused-card', 'paused', '2026-12-07T09:00:00.000Z');
  const tasks = Object.fromEntries(buildEfforts(db, { now: new Date('2026-12-07T12:00:00.000Z') })[0].tasks.map(t => [t.id, t]));
  assert.equal(tasks['merged-pr'].stage, 'Done'); assert.equal(tasks['merged-pr'].done, true);
  assert.equal(tasks['still-open'].stage, 'In review');
  assert.equal(tasks['paused-card'].stage, 'Building', 'a column that is not a stage (paused) falls back to the filed stage');
  db.close();
});
