import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { exportBoard } from '../lib/exporter.mjs';
import { createInboxRecord, updateInboxDelivery, setArchivedInStore, appendReplyToStore, appendEventToStore, upsertTask } from '../lib/storewrites.mjs';
import { searchEvents } from '../lib/db.mjs';
import { startBoard } from '../server.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-storewrites-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, asOf: '2026-12-02T08:00:00.000Z', streams: [{ id: 'other', group: 'Personal', name: 'Other', lead: { name: 'Other lead', terminal: 'tchief' } }],
    cards: [{ id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', updatedAt: '2026-12-01T10:00:00.000Z', drawer: { changed: 'x' } }],
  }));
  writeFileSync(join(dir, 'cards', 'pr-1.json'), JSON.stringify({ id: 'pr-1', stream: 'other', col: 'review', status: 'Awaiting review', title: 'PR card', updatedAt: '2026-12-02T11:00:00.000Z', drawer: { changed: 'z' } }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\nnext: keep going\n---\n\n## Now\n- tchief: building\n');
  writeFileSync(join(dir, 'replies.json'), JSON.stringify({ version: 1, replies: {} }));
  writeFileSync(join(dir, 'archive.json'), JSON.stringify({ version: 1, cards: {} }));
  writeFileSync(join(dir, 'events.jsonl'), '');
  return { dir, streams, sessions };
}

test('store writes: inbox record + delivery, archive/restore, reply and event are rows the readers see back', () => {
  const { dir, streams, sessions } = fixture();
  const db = openDb(join(dir, 'board.db'));
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });

  const { record } = createInboxRecord(db, { inboxDir: join(dir, 'inbox'), rec: { kind: 'comment', clientId: 'c-1', text: 'Look', card: { id: 'hand-1', title: 'Hand card' }, delivery: { status: 'pending', target: 'tchief' } } });
  assert.equal(db.prepare('SELECT data FROM inbox WHERE id = ?').get(record.id).data.includes('"Look"'), true);
  const sent = updateInboxDelivery(db, record.id, { status: 'sent', target: 'tchief' });
  assert.equal(sent.delivery.status, 'sent');
  assert.equal(JSON.parse(db.prepare('SELECT data FROM inbox WHERE id = ?').get(record.id).data).delivery.status, 'sent');

  assert.deepEqual(setArchivedInStore(db, { id: 'hand-1', title: 'Hand card', archived: true }), { archived: true, at: db.prepare("SELECT at FROM archive WHERE task_id = 'hand-1'").get().at });
  assert.ok(db.prepare("SELECT archived_at FROM tasks WHERE id = 'hand-1'").get().archived_at);
  assert.equal(setArchivedInStore(db, { id: 'hand-1', archived: false }).archived, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM archive WHERE task_id = 'hand-1'").get().n, 0);
  assert.equal(db.prepare("SELECT archived_at FROM tasks WHERE id = 'hand-1'").get().archived_at, null);

  const reply = appendReplyToStore(db, { id: 'hand-1', text: '**Done.**\n\n- checked the drawer', now: new Date('2026-12-05T10:00:00Z') });
  assert.equal(reply.where, 'store'); assert.equal(reply.kind, 'hand card');
  assert.equal(db.prepare("SELECT text FROM replies WHERE task_id = 'hand-1'").get().text, '**Done.**\n\n- checked the drawer');
  assert.match(appendReplyToStore(db, { id: 'nope', text: 'x' }).error, /no card "nope"/);
  assert.match(appendReplyToStore(db, { id: 'hand-1', text: '   ' }).error, /empty/);

  const seq = appendEventToStore(db, { at: '2026-12-05T11:00:00.000Z', card: 'hand-1', kind: 'note', facts: 'The drawer reply landed', refs: { stream: 'other' } }, 'test');
  assert.ok(seq); assert.equal(searchEvents(db, 'landed')[0].task_id, 'hand-1');
  db.close();
});

test('import --prune removes a card whose file is gone, but never a card the store wrote', () => {
  const { dir, streams, sessions } = fixture();
  const db = openDb(join(dir, 'board.db'));
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions, prune: true });
  assert.ok(db.prepare("SELECT 1 FROM tasks WHERE id = 'pr-1'").get());
  upsertTask(db, { id: 'store-card', col: 'idle', title: 'Store card', updatedAt: '2026-12-05T09:00:00.000Z', drawer: {} }, { source: 'scribe' });
  unlinkSync(join(dir, 'cards', 'pr-1.json'));
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions, prune: true });
  assert.equal(db.prepare("SELECT 1 FROM tasks WHERE id = 'pr-1'").get(), undefined, 'the deleted file is gone from the store');
  assert.ok(db.prepare("SELECT 1 FROM tasks WHERE id = 'store-card'").get(), 'a store-written card has no file to lose');
  db.close();
});

test('export writes the store back to board.json, cards/, inbox/, replies.json, archive.json and events.jsonl', () => {
  const { dir, streams, sessions } = fixture();
  const db = openDb(join(dir, 'board.db'));
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  const { record } = createInboxRecord(db, { inboxDir: join(dir, 'inbox'), rec: { kind: 'comment', clientId: 'c-2', text: 'Exported', card: { id: 'hand-1', title: 'Hand card' }, delivery: { status: 'sent', target: 'tchief' } } });
  setArchivedInStore(db, { id: 'pr-1', title: 'PR card', archived: true });
  appendReplyToStore(db, { id: 'hand-1', text: '**Exported.**\n\n- one reply' });
  appendEventToStore(db, { at: '2026-12-05T12:00:00.000Z', card: 'hand-1', kind: 'note', facts: 'Exported event' }, 'test');
  upsertTask(db, { id: 'effort-1', col: 'idle', title: 'An effort', stream: 'other', updatedAt: '2026-12-05T12:00:00.000Z', drawer: {} }, { source: 'effort' });
  const out = mkdtempSync(join(tmpdir(), 'board-export-'));
  const counts = exportBoard(db, { dir: out });
  db.close();

  const board = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8'));
  assert.deepEqual(board.cards.map(c => c.id), ['hand-1']);
  assert.ok(board.streams.some(s => s.id === 'other'));
  assert.ok(existsSync(join(out, 'cards', 'pr-1.json')));
  assert.ok(existsSync(join(out, 'cards', 'effort-1.json')));
  assert.equal(JSON.parse(readFileSync(join(out, 'inbox', record.id + '.json'), 'utf8')).text, 'Exported');
  assert.equal(JSON.parse(readFileSync(join(out, 'replies.json'), 'utf8')).replies['hand-1'][0].text, '**Exported.**\n\n- one reply');
  assert.ok(JSON.parse(readFileSync(join(out, 'archive.json'), 'utf8')).cards['pr-1']);
  assert.match(readFileSync(join(out, 'events.jsonl'), 'utf8'), /Exported event/);
  assert.deepEqual(counts, { streams: 1, cards: 1, inbox: 1, replies: 1, archive: 1, events: 1 });
});

function fakeHc(dir) {
  const bin = join(dir, 'bin'); mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'hc'), '#!/bin/sh\nif [ "$1" = get ]; then echo \'{"state":"live"}\'; else echo ok; fi\n');
  chmodSync(join(bin, 'hc'), 0o755);
  return join(bin, 'hc');
}

test('server in store mode: a send and an archive are written to the store and read back by /api/state', async () => {
  const { dir, streams, sessions } = fixture();
  const dbFile = join(dir, 'board.db');
  const db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.close();
  const old = process.env.HC_BIN; process.env.HC_BIN = fakeHc(dir);
  const board = await startBoard({ port: 0, dir, sessions, streamsDir: streams, chief: 'tchief', store: 'sqlite', db: dbFile, noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
  const state = () => fetch(base + '/api/state').then(r => r.json());
  try {
    const send = await post('/api/comment', { clientId: 'comment-1', cardId: 'hand-1', text: 'A stored comment' });
    assert.equal(send.ok, true); assert.equal(send.delivery.status, 'sent');
    let st = await state();
    assert.ok(st.live.inbox.some(r => r.text === 'A stored comment'), 'the page reads the inbox record back');
    assert.ok(!existsSync(join(dir, 'inbox', send.record.id + '.json')), 'no inbox file is written in store mode');

    assert.equal((await post('/api/archive', { cardId: 'hand-1', archived: true })).ok, true);
    st = await state();
    assert.ok(st.board.cards.find(c => c.id === 'hand-1').archived, 'the archived flag comes from the store');
    assert.equal((await post('/api/archive', { cardId: 'hand-1', archived: false })).ok, true);

    // A reply and an event written by another process, then picked up by the board's refresh.
    const rw = openDb(dbFile);
    appendReplyToStore(rw, { id: 'hand-1', text: '**Stored reply.**\n\n- seen in the drawer' });
    appendEventToStore(rw, { at: '2026-12-05T13:00:00.000Z', card: 'hand-1', kind: 'note', facts: 'A stored event' }, 'test');
    assert.equal(rw.prepare("SELECT COUNT(*) AS n FROM inbox WHERE id = ?").get(send.record.id).n, 1);
    rw.close();
    await post('/api/refresh', {});
    st = await state();
    assert.ok(st.board.cards.find(c => c.id === 'hand-1').comments.some(m => m.text.includes('Stored reply')), 'the drawer thread merges store replies');
  } finally { await board.close(); if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old; }
});
