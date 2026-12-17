import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

process.env.HC_BIN = '/usr/bin/false'; // no test send may reach a real terminal

// 'tooltip' has one parked card (so it needs a next step); 'phone-format' has no items at all.
async function boot() {
  const dir = mkdtempSync(join(tmpdir(), 'board-ideas-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'tooltip', slug: 'tooltip', group: 'Dialpad', name: 'Tooltip' }], cards: [{ id: 'tip-card', stream: 'tooltip', col: 'idle', status: 'Parked', title: 'Tip card', updatedAt: '2026-12-10T08:00:00.000Z', drawer: { summary: 'x' } }] }));
  writeFileSync(join(streams, 'tooltip.md'), '---\ntype: stream\nname: tooltip\nstatus: active\nnext: go\n---\n\n## Now\n');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES ('tooltip', 'tooltip', 'Tooltip', '2026-12-11', 'test'), ('phone-format', NULL, 'Phone format', '2026-12-11', 'test'), ('ada-config', NULL, 'Config agent', '2026-12-11', 'test')").run();
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile, chief: 't-test-chief', adaChief: 't-test-ada' });
  const base = `http://127.0.0.1:${board.port}`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-board-request': '1' }, body: JSON.stringify(body) });
  const state = async () => (await fetch(`${base}/api/state`)).json();
  return { board, post, state, dbFile };
}

test('the add-idea endpoint creates the idea and queues exactly one message for the chief; the drawer lists it apart from the items', async () => {
  const { board, post, state, dbFile } = await boot();
  try {
    const before = (await state()).effortCards.find(e => e.id === 'tooltip');
    assert.equal(before.counts.nextstep, 1);
    const r = await (await post('/api/idea', { effort: 'tooltip', title: 'Slide the tip in', note: 'only on hover' })).json();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.to, 'chief:dialpad');
    const db = openDb(dbFile);
    const msgs = db.prepare("SELECT role, data FROM inbox WHERE kind = 'message'").all();
    db.close();
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].role, 'chief:dialpad');
    assert.match(JSON.parse(msgs[0].data).text, /^Idea on Tooltip: Slide the tip in\. Evaluate how it could be done and reply on the idea\./);

    const after = (await state()).effortCards.find(e => e.id === 'tooltip');
    assert.deepEqual(after.ideas.map(i => [i.title, i.note, i.status, i.delivery]), [['Slide the tip in', 'only on hover', 'potential', 'held']]);
    assert.deepEqual(after.itemIds, before.itemIds, 'the idea is not one of the effort items');
    assert.deepEqual(after.counts, before.counts, 'and it does not count toward a next step');
    assert.equal(after.status, before.status);
  } finally { await board.close(); }
});

test('an effort with only ideas is still empty, an Ada effort asks the Ada chief, and a person sets accepted or dropped through /api/op', async () => {
  const { board, post, state } = await boot();
  try {
    const dp = await (await post('/api/idea', { effort: 'phone-format', title: 'Format on paste' })).json();
    assert.equal(dp.ok, true, JSON.stringify(dp));
    const ada = await (await post('/api/idea', { effort: 'ada-config', title: 'Show the score' })).json();
    assert.equal(ada.to, 'chief:ada');
    const empty = (await state()).effortCards.find(e => e.id === 'phone-format');
    assert.deepEqual([empty.empty, empty.col, empty.ideas.length], [true, 'empty', 1]);

    const set = status => post('/api/op', { op: 'set_idea_status', args: { item: dp.ideaId, status } }).then(x => x.json());
    assert.equal((await set('accepted')).ok, true);
    assert.equal((await state()).effortCards.find(e => e.id === 'phone-format').ideas[0].status, 'accepted');
    assert.equal((await post('/api/idea', { effort: 'phone-format', title: '' })).status, 400);
    assert.equal((await post('/api/idea', { effort: 'no-such-effort', title: 'x' })).status, 404);
  } finally { await board.close(); }
});
