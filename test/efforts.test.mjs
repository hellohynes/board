import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { buildEfforts, effortScore, EFFORT_WINDOW_DAYS, OPEN_PR_STATES } from '../lib/efforts.mjs';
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
  assert.deepEqual(Object.keys(a.tasks[0]).sort(), ['id', 'owner', 'stage', 'status', 'title', 'updatedAt']);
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
  const e = state.efforts[0];
  assert.deepEqual(Object.keys(e).sort(), ['counts', 'id', 'name', 'rank', 'score', 'status', 'tasks']);
  assert.equal(e.id, 's1'); assert.equal(e.name, 'Stream One'); assert.equal(e.status, 'active'); assert.equal(e.rank, 0);
  assert.deepEqual(e.counts, { events: 1, openTasks: 2, openPrs: 1, waiting: 1 }, 'the old event and the done PR do not count');
  assert.equal(e.score, 1 + 4 + 3 + 4);
  assert.deepEqual(e.tasks.map(t => t.id), ['c2', 'c1'], 'Building before Waiting on you');
  assert.deepEqual(Object.keys(e.tasks[0]).sort(), ['id', 'owner', 'stage', 'status', 'title', 'updatedAt']);

  const files = await getEfforts({ dir, streamsDir: streams, sessions, store: 'files' });
  assert.deepEqual(files.state.efforts, [], 'no store: no efforts, no crash');
  assert.deepEqual(files.api, { efforts: [] });
});
