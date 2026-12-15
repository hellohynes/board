import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

// Two efforts, three cards. The page asks for operations through POST /api/op as a person.
async function boot() {
  const dir = mkdtempSync(join(tmpdir(), 'board-op-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  const card = (id, stream) => ({ id, stream, col: 'building', status: 'Working', title: `Card ${id}`, updatedAt: '2026-12-10T08:00:00.000Z', drawer: { summary: 'x' } });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'tooltip', slug: 'tooltip', group: 'Dialpad', name: 'Tooltip' }, { id: 'board', slug: 'board', group: 'Dialpad', name: 'Board' }], cards: [card('a', 'tooltip'), card('b', 'tooltip'), card('c', 'board')] }));
  for (const s of ['tooltip', 'board']) writeFileSync(join(streams, s + '.md'), `---\ntype: stream\nname: ${s}\nstatus: active\nnext: go\n---\n\n## Now\n`);
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  for (const [id, t] of [['tooltip', 'Tooltip'], ['board', 'Board']]) db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES (?, ?, ?, '2026-12-11', 'test')").run(id, id, t);
  db.prepare("UPDATE tasks SET effort_id = stream_id WHERE stream_id IN ('tooltip', 'board')").run(); // the links the efforts backfill stores
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile });
  const base = `http://127.0.0.1:${board.port}`;
  const op = (body, headers = { origin: base, 'x-board-request': '1' }) => fetch(`${base}/api/op`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const state = async () => (await fetch(`${base}/api/state`)).json();
  return { board, op, state, base };
}

test('the page merges an item: it leaves the columns, its code opens the survivor, and History says who and why', async () => {
  const { board, op, state, base } = await boot();
  try {
    const before = await state();
    const code = before.board.cards.find(c => c.id === 'b').code;
    const r = await op({ op: 'merge_items', args: { item: 'b', into: 'a', reason: 'same card twice' } });
    assert.equal(r.status, 200);
    const after = await state();
    assert.deepEqual(after.board.cards.map(c => c.id).sort(), ['a', 'c'], 'the merged item is off the board');
    const hist = await (await fetch(`${base}/api/ops?item=${encodeURIComponent(code)}`)).json();
    assert.deepEqual([hist.ops[0].op, hist.ops[0].actor, hist.ops[0].actorKind, hist.ops[0].reason, hist.ops[0].undoable], ['merge_items', 'user', 'human', 'same card twice', true]);
    assert.equal((await op({ op: 'undo', args: { seq: hist.ops[0].seq } })).status, 200);
    assert.deepEqual((await state()).board.cards.map(c => c.id).sort(), ['a', 'b', 'c'], 'undo brings it back');
  } finally { await board.close(); }
});

test('parking an effort puts its cards in Parked; archiving needs a confirm while work is open and takes them off the columns', async () => {
  const { board, op, state } = await boot();
  try {
    assert.equal((await op({ op: 'park_effort', args: { effort: 'tooltip', reason: 'waiting on design' } })).status, 200);
    let cards = (await state()).board.cards;
    assert.deepEqual(cards.filter(c => c.stream === 'tooltip').map(c => [c.col, c.status, c.effortParked && c.effortParked.reason]), [['idle', 'Parked', 'waiting on design'], ['idle', 'Parked', 'waiting on design']]);
    assert.equal(cards.find(c => c.id === 'c').effortParked, undefined, 'other efforts are untouched');
    const ask = await op({ op: 'archive_effort', args: { effort: 'tooltip' } });
    assert.equal(ask.status, 409); assert.equal((await ask.json()).code, 'confirm');
    assert.equal((await op({ op: 'archive_effort', args: { effort: 'tooltip', confirm: true } })).status, 200);
    const st = await state();
    assert.deepEqual(st.board.cards.map(c => c.id), ['c']);
    assert.equal(st.model.efforts.find(e => e.id === 'tooltip').state, 'archived');
    assert.equal((await op({ op: 'move_item', args: { item: 'c', to: 'tooltip' } })).status, 400, 'nothing moves into an archived effort');
  } finally { await board.close(); }
});

test('operations are for the page only: no Origin or X-Board-Request header is refused', async () => {
  const { board, op, state } = await boot();
  try {
    assert.equal((await op({ op: 'park_effort', args: { effort: 'tooltip' } }, { 'x-board-request': '1' })).status, 403);
    assert.equal((await op({ op: 'park_effort', args: { effort: 'tooltip' } }, { origin: 'http://evil.example', 'x-board-request': '1' })).status, 403);
    assert.equal((await state()).model.efforts.find(e => e.id === 'tooltip').state, 'open');
  } finally { await board.close(); }
});
