import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

// One stream, one card on it, and one card on no stream that you will place. The efforts rows are added the way the backfill leaves them.
async function boot() {
  const dir = mkdtempSync(join(tmpdir(), 'board-assign-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  const card = (id, stream) => ({ id, ...(stream ? { stream } : {}), col: 'building', status: 'Working', title: `Card ${id}`, updatedAt: '2026-12-10T08:00:00.000Z', drawer: { summary: 'x' } });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'tooltip', slug: 'tooltip', group: 'Dialpad', name: 'Tooltip' }], cards: [card('placed', 'tooltip'), card('loose')] }));
  writeFileSync(join(streams, 'tooltip.md'), '---\ntype: stream\nname: tooltip\nstatus: active\nnext: go\n---\n\n## Now\n');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES ('tooltip', 'tooltip', 'Tooltip', '2026-12-11', 'test')").run();
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile });
  const base = `http://127.0.0.1:${board.port}`;
  const post = (body, headers = { origin: base, 'x-board-request': '1' }) =>
    fetch(`${base}/api/effort-assign`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const state = async () => (await fetch(`${base}/api/state`)).json();
  return { board, post, state, dbFile };
}

test('assign puts a card on an effort, writes a user event, and the payload shows the link and drops the card from Unassigned', async () => {
  const { board, post, state, dbFile } = await boot();
  try {
    let st = await state();
    assert.deepEqual(st.unassigned.map(u => u.cardId), ['loose']);
    assert.equal(st.board.cards.find(c => c.id === 'placed').effortId, 'tooltip', 'a card whose stream names an effort needs no link');
    assert.equal(st.board.cards.find(c => c.id === 'loose').effortId, null);
    assert.equal(st.board.cards.find(c => c.id === 'loose').stream, 'other', 'the stream field is untouched');
    assert.deepEqual(st.effortOptions.map(o => o.id), ['tooltip']);

    const r = await post({ cardId: 'loose', effortId: 'tooltip' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, cardId: 'loose', effortId: 'tooltip' });
    st = await state();
    assert.deepEqual(st.unassigned, []);
    assert.equal(st.board.cards.find(c => c.id === 'loose').effortId, 'tooltip');
    const db = openDb(dbFile);
    const ev = db.prepare("SELECT actor, task_id, facts FROM events WHERE task_id = 'loose' AND actor = 'user'").get();
    db.close();
    assert.match(ev.facts, /Tooltip/);
  } finally { await board.close(); }
});

test('assign refuses an unknown card, an unknown effort and a missing one', async () => {
  const { board, post } = await boot();
  try {
    const a = await post({ cardId: 'nope', effortId: 'tooltip' });
    assert.equal(a.status, 400); assert.equal((await a.json()).ok, false);
    const b = await post({ cardId: 'loose', effortId: 'nope' });
    assert.equal(b.status, 400); assert.match((await b.json()).error, /unknown effort/);
    const c = await post({ cardId: 'loose' });
    assert.equal(c.status, 400);
  } finally { await board.close(); }
});

test('assign is for the page only: no Origin or no X-Board-Request header is refused', async () => {
  const { board, post, state } = await boot();
  try {
    assert.equal((await post({ cardId: 'loose', effortId: 'tooltip' }, { 'x-board-request': '1' })).status, 403);
    assert.equal((await post({ cardId: 'loose', effortId: 'tooltip' }, { origin: `http://127.0.0.1:${board.port}` })).status, 403);
    assert.equal((await post({ cardId: 'loose', effortId: 'tooltip' }, { origin: 'http://evil.example', 'x-board-request': '1' })).status, 403);
    assert.equal((await state()).unassigned.length, 1);
  } finally { await board.close(); }
});

test('assign takes a short code like every other card route', async () => {
  const { board, post, state } = await boot();
  try {
    const code = (await state()).board.cards.find(c => c.id === 'loose').code;
    assert.match(code, /^C-/);
    assert.equal((await post({ cardId: code, effortId: 'tooltip' })).status, 200);
    assert.deepEqual((await state()).unassigned, []);
  } finally { await board.close(); }
});
