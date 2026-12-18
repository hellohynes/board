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
    assert.deepEqual(cards.filter(c => c.stream === 'tooltip').map(c => [c.col, c.status, c.effortParked && c.effortParked.reason]), [['todo', 'Parked', 'waiting on design'], ['todo', 'Parked', 'waiting on design']]);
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

// The page's one-click verbs: Park, Close and Archive act at once with no reason, and the toast's Undo reverses exactly that operation.
test('park with no reason parks at once, and the answer carries the seq the toast undoes', async () => {
  const { board, op, state, base } = await boot();
  try {
    const r = await (await op({ op: 'park_effort', args: { effort: 'tooltip' } })).json();
    assert.equal(r.ok, true);
    assert.equal((await state()).model.efforts.find(e => e.id === 'tooltip').state, 'parked');
    const hist = await (await fetch(`${base}/api/ops?effort=tooltip`)).json();
    assert.deepEqual([hist.ops[0].seq, hist.ops[0].op, hist.ops[0].reason, hist.ops[0].undoable], [r.seq, 'park_effort', null, true]);
    assert.equal((await op({ op: 'undo', args: { seq: r.seq } })).status, 200);
    assert.equal((await state()).model.efforts.find(e => e.id === 'tooltip').state, 'open');
  } finally { await board.close(); }
});

// The efforts table's bulk bar: several operations, one transaction, one Undo for the whole batch.
test('a bulk batch is all or nothing, and one undo reverses every operation in it', async () => {
  const { board, op, state, base } = await boot();
  try {
    const batch = (ops) => fetch(`${base}/api/batch`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-board-request': '1' }, body: JSON.stringify({ ops }) });
    const states = async () => Object.fromEntries((await state()).model.efforts.map(e => [e.id, e.state]));
    const bad = await batch([{ op: 'park_effort', args: { effort: 'tooltip' } }, { op: 'park_effort', args: { effort: 'tooltip' } }]);
    assert.equal(bad.status, 400, 'the second park is refused, so the batch is');
    assert.deepEqual(await states(), { tooltip: 'open', board: 'open' }, 'a refused batch changes nothing');
    const ok = await (await batch([{ op: 'park_effort', args: { effort: 'tooltip' } }, { op: 'close_effort', args: { effort: 'board' } }])).json();
    assert.equal(ok.ok, true);
    assert.deepEqual(await states(), { tooltip: 'parked', board: 'done' });
    const undo = await (await op({ op: 'undo', args: { batch: ok.batch } })).json();
    assert.equal(undo.ok, true);
    assert.deepEqual(await states(), { tooltip: 'open', board: 'open' }, 'one undo reverses both');
    assert.equal((await op({ op: 'undo', args: { batch: ok.batch } })).status, 404, 'a batch is undone once');
  } finally { await board.close(); }
});

// Dropping a card on another merges them: the dragged item into the one it lands on, with the server's question when they sit on different efforts.
test('a drop merge asks once when the items sit on different efforts, then merges and undoes by seq', async () => {
  const { board, op, state } = await boot();
  try {
    const ids = async () => (await state()).board.cards.map(c => c.id).sort();
    const first = await op({ op: 'merge_items', args: { item: 'c', into: 'a' } });
    assert.equal(first.status, 409);
    assert.equal((await first.json()).code, 'confirm');
    assert.deepEqual(await ids(), ['a', 'b', 'c'], 'nothing merged before the answer');
    const ok = await (await op({ op: 'merge_items', args: { item: 'c', into: 'a', confirm: true } })).json();
    assert.equal(ok.ok, true);
    assert.deepEqual(await ids(), ['a', 'b']);
    assert.equal((await op({ op: 'undo', args: { seq: ok.seq } })).status, 200);
    assert.deepEqual(await ids(), ['a', 'b', 'c']);
    const same = await op({ op: 'merge_items', args: { item: 'b', into: 'a' } });
    assert.equal(same.status, 200, 'two items on one effort merge without a question');
  } finally { await board.close(); }
});

// One finishing verb: Archive. Search finds what is archived and Restore pulls it back; undo puts it away again.
test('restore pulls an archived effort and an archived item back, and undo archives them again', async () => {
  const { board, op, state, base } = await boot();
  try {
    const states = async () => Object.fromEntries((await state()).model.efforts.map(e => [e.id, e.state]));
    assert.equal((await op({ op: 'restore_effort', args: { effort: 'tooltip' } })).status, 400, 'an open effort is not archived, so there is nothing to restore');
    const arch = await op({ op: 'archive_effort', args: { effort: 'board', confirm: true } });
    assert.equal(arch.status, 200);
    assert.equal((await states()).board, 'archived');
    const back = await (await op({ op: 'restore_effort', args: { effort: 'board' } })).json();
    assert.equal(back.ok, true);
    assert.equal((await states()).board, 'open');
    assert.equal((await op({ op: 'undo', args: { seq: back.seq } })).status, 200);
    assert.equal((await states()).board, 'archived', 'undo of a restore archives it again');
    // an archived item
    assert.equal((await op({ op: 'archive_item', args: { item: 'b' } })).status, 200);
    const item = await (await op({ op: 'restore_item', args: { item: 'b' } })).json();
    assert.equal(item.ok, true);
    const hist = await (await fetch(`${base}/api/ops?item=b`)).json();
    assert.deepEqual(hist.ops.slice(0, 2).map(o => [o.op, o.undoable]), [['restore_item', true], ['archive_item', true]]);
    assert.equal((await op({ op: 'restore_item', args: { item: 'b' } })).status, 200, 'restoring an item that is already back is not an error');
  } finally { await board.close(); }
});
