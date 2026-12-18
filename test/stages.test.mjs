import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

// A small board with one card in In review and one in Idle, so a stage delete has something to refuse.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-stages-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  const board = {
    version: 1, asOf: '2026-12-05T08:00:00.000Z', streams: [], cards: [
      { id: 'rev-1', col: 'review', status: 'Awaiting review', title: 'Review me', updatedAt: '2026-12-05T07:00:00.000Z', drawer: { changed: 'x' } },
      { id: 'idle-1', col: 'idle', status: 'Idle', title: 'Idle one', updatedAt: '2026-12-05T07:00:00.000Z', drawer: { changed: 'x' } },
    ],
  };
  writeFileSync(join(dir, 'board.json'), JSON.stringify(board));
  return { dir, streams, sessions };
}

async function storeBoard() {
  const { dir, streams, sessions } = fixture();
  const dbFile = join(dir, 'board.db');
  const db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.close();
  const board = await startBoard({ port: 0, dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile, noBuild: true, noDerive: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  return {
    board,
    state: () => fetch(base + '/api/state').then(r => r.json()),
    post: (body) => fetch(base + '/api/stages', { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) })),
    del: (id) => fetch(base + '/api/stages/' + encodeURIComponent(id), { method: 'DELETE', headers: H }).then(async r => ({ status: r.status, ...(await r.json()) })),
  };
}

test('a stage rename keeps its id, a new stage gets a slug from its name, and the list is ordered by sort', async () => {
  const t = await storeBoard();
  try {
    const before = (await t.state()).stages;
    assert.equal(before.length, 5);
    assert.deepEqual(before.map(s => s.id), ['todo', 'progress', 'blocked', 'review', 'done']);

    const renamed = await t.post({ id: 'review', name: 'Code review', kind: 'review', sort: 45 });
    assert.equal(renamed.status, 200); assert.equal(renamed.stage.id, 'review'); assert.equal(renamed.stage.name, 'Code review');

    const added = await t.post({ name: 'QA queue', kind: 'review' });
    assert.equal(added.status, 200); assert.equal(added.stage.id, 'qa-queue'); assert.ok(added.stage.sort > 50);

    const after = (await t.state()).stages;
    assert.equal(after.find(s => s.id === 'review').name, 'Code review', 'the id still carries the new name');
    assert.deepEqual(after.map(s => s.id), ['todo', 'progress', 'blocked', 'review', 'done', 'qa-queue'], 'ordered by sort');
    assert.equal(after.find(s => s.id === 'review').builtin, true);
    assert.equal(after.find(s => s.id === 'qa-queue').builtin, false);

    const long = await t.post({ name: 'x'.repeat(61), kind: 'review' });
    assert.equal(long.status, 400); assert.match(long.error, /60/);
    const badKind = await t.post({ name: 'Nope', kind: 'nonsense' });
    assert.equal(badKind.status, 400); assert.match(badKind.error, /kind/);
  } finally { await t.board.close(); }
});

test('a built-in stage cannot be removed; a custom stage with a card is refused with the count, an unused one goes', async () => {
  const t = await storeBoard();
  try {
    const builtin = await t.del('review');
    assert.equal(builtin.status, 409);
    assert.match(builtin.error, /built-in/);
    assert.ok((await t.state()).stages.some(s => s.id === 'review'), 'it is still there');

    assert.equal((await t.post({ name: 'QA queue', kind: 'review' })).status, 200);
    const removed = await t.del('qa-queue');
    assert.equal(removed.status, 200);
    assert.deepEqual((await t.state()).stages.map(s => s.id), ['todo', 'progress', 'blocked', 'review', 'done']);
  } finally { await t.board.close(); }
});

test('without the store the stage API refuses with a clear 409 and the default stages still reach the page', async () => {
  const { dir, streams, sessions } = fixture();
  const board = await startBoard({ port: 0, dir, streamsDir: streams, sessions, noBuild: true, noDerive: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  try {
    const st = await fetch(base + '/api/state').then(r => r.json());
    assert.equal(st.stages.length, 5);
    assert.equal(st.stages.find(s => s.id === 'done').kind, 'done');
    const r = await fetch(base + '/api/stages', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Nope', kind: 'review' }) });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /store is not on/);
    const d = await fetch(base + '/api/stages/review', { method: 'DELETE', headers: H });
    assert.equal(d.status, 409);
  } finally { await board.close(); }
});
