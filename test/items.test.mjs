import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { deriveItems, listItems, setItemState } from '../lib/items.mjs';
import { setTaskPaused } from '../lib/storewrites.mjs';
import { startBoard } from '../server.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-items-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions/2026-12-02/decisions/dec-a']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }],
    cards: [{ id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', updatedAt: '2026-12-01T10:00:00.000Z', drawer: {} }],
  }));
  writeFileSync(join(dir, 'sessions', '2026-12-02', 'decisions', 'dec-a', 'decisions.json'), JSON.stringify({ title: 'A decision', summary: 'Pick one', decisions: [{ id: 'q1', title: 'Which?', type: 'choice' }, { id: 'q2', title: 'Why?', type: 'text' }] }));
  writeFileSync(join(dir, 'events.jsonl'), [
    { at: '2026-12-02T10:00:00.000Z', card: 'hand-1', kind: 'note', facts: 'Older event' },
    { at: '2026-12-02T11:00:00.000Z', card: 'hand-1', kind: 'note', facts: 'Newest event' },
  ].map(e => JSON.stringify(e)).join('\n') + '\n');
  writeFileSync(join(dir, 'inbox', 'rec-1.json'), JSON.stringify({ id: 'rec-1', clientId: 'c1', kind: 'comment', cardId: 'hand-1', text: 'Please look', at: '2026-12-02T12:00:00.000Z', status: 'sent' }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\n---\n');
  return { dir, streams, sessions };
}

const load = (dir, streams, sessions, db = openDb(':memory:')) => { importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); return db; };

test('items derive from decisions, sends and events, idempotently, and keep a state the user set', () => {
  const { dir, streams, sessions } = fixture();
  const db = load(dir, streams, sessions);
  const n = deriveItems(db);
  assert.equal(n, 3, 'one decision item, one send item and the newest event');
  assert.equal(deriveItems(db), n, 'a second pass adds nothing');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM items').get().n, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM items WHERE source = 'event'").get().n, 1, 'only the newest event per task');
  assert.match(db.prepare("SELECT snippet FROM items WHERE source = 'event'").get().snippet, /Newest event/);
  assert.equal(db.prepare("SELECT needs_you FROM items WHERE source = 'decision'").get().needs_you, 1);
  assert.match(db.prepare("SELECT title FROM items WHERE source = 'decision'").get().title, /^Answer 2 questions: /);

  const seen = db.prepare("SELECT id FROM items WHERE source = 'event'").get().id;
  assert.equal(setItemState(db, seen, 'seen').item.state, 'seen');
  deriveItems(db);
  assert.equal(db.prepare('SELECT state FROM items WHERE id = ?').get(seen).state, 'seen', 'a derivation never resets a user state');
  assert.equal(setItemState(db, seen, 'dismissed').item.state, 'dismissed');
  deriveItems(db);
  assert.equal(db.prepare('SELECT state FROM items WHERE id = ?').get(seen).state, 'dismissed');
  assert.equal(setItemState(db, seen, 'new').item.state, 'new', 'an item can always go back to new');
  assert.match(setItemState(db, seen, 'bogus').error, /unknown item state/);
  db.close();
});

test('rank puts the priority group first, then needs you, then the most recent', () => {
  const { dir, streams, sessions } = fixture();
  const db = load(dir, streams, sessions);
  deriveItems(db);
  const rows = listItems(db);
  assert.equal(rows[0].priority, 'now');
  assert.equal(rows[0].needsYou, true, 'the decision asks something, so it is first');
  assert.equal(rows[rows.length - 1].source, 'event');
  assert.equal(rows[rows.length - 1].priority, 'watch', 'the event matches its stream topic');
  const firstWatch = rows.findIndex(r => r.priority === 'watch');
  assert.ok(rows.slice(0, firstWatch).every(r => r.priority === 'now'), 'every now item comes before the watch items');
  assert.deepEqual(rows.map(r => r.rank), rows.map((_, i) => i));
  const decision = rows.find(r => r.source === 'decision'), inbox = rows.find(r => r.source === 'inbox');
  assert.ok(decision.rank < inbox.rank, 'needs you breaks a tie inside the same priority');
  setItemState(db, inbox.id, 'seen');
  const after = listItems(db);
  assert.equal(after.find(r => r.id === inbox.id).priority, 'now', 'releasing does not change the priority');
  assert.ok(after.find(r => r.id === inbox.id).rank < after.find(r => r.source === 'event').rank, 'a now item stays above a briefing one');
  db.close();
});

test('a paused card leaves its column and comes back on resume, without losing its stage', () => {
  const db = openDb(':memory:');
  importBoard(db, { dir: mkdtempSync(join(tmpdir(), 'board-pause-')), streamsDir: null, sessionsDir: null });
  db.prepare("INSERT INTO tasks (id, stage_id, title) VALUES ('c1', 'review', 'Card one')").run();
  assert.deepEqual(setTaskPaused(db, { id: 'c1', paused: true, reason: 'waiting on a deploy' }).paused, true);
  const row = db.prepare('SELECT stage_id, paused_at, paused_reason FROM tasks WHERE id = ?').get('c1');
  assert.equal(row.stage_id, 'review', 'the stage is kept for the resume');
  assert.equal(row.paused_reason, 'waiting on a deploy');
  assert.ok(row.paused_at);
  setTaskPaused(db, { id: 'c1', paused: false });
  const after = db.prepare('SELECT stage_id, paused_at, paused_reason FROM tasks WHERE id = ?').get('c1');
  assert.equal(after.stage_id, 'review'); assert.equal(after.paused_at, null); assert.equal(after.paused_reason, null);
  assert.match(setTaskPaused(db, { id: 'nope', paused: true }).error, /unknown card/);
  db.close();
});

function post(port, path, body, headers = {}) {
  return new Promise((ok, no) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), origin: `http://127.0.0.1:${port}`, 'x-board-request': '1', ...headers } },
      res => { let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c; }); res.on('end', () => ok({ status: res.statusCode, body: b && b.startsWith('{') ? JSON.parse(b) : b })); });
    req.on('error', no); req.end(data);
  });
}

test('the items and pause API: a foreign origin and a bad state are refused, and a pause survives a reload', async () => {
  const { dir, streams, sessions } = fixture();
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); deriveItems(db); db.close();
  const board = await startBoard({ port: 0, dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile, noBuild: true, noDerive: true, noScribe: true });
  try {
    const state = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    assert.ok(state.items.length >= 3, 'the state carries the items for the panel');
    const item = state.items.find(i => i.source === 'event');

    const foreign = await post(board.port, '/api/items', { id: item.id, state: 'seen' }, { origin: 'https://evil.example' });
    assert.equal(foreign.status, 403);
    const bad = await post(board.port, '/api/items', { id: item.id, state: 'bogus' });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /unknown item state/);
    const good = await post(board.port, '/api/items', { id: item.id, state: 'seen' });
    assert.equal(good.status, 200);
    assert.equal(good.body.item.state, 'seen');
    const items = await (await fetch(`http://127.0.0.1:${board.port}/api/items`)).json();
    assert.equal(items.items.find(i => i.id === item.id).state, 'seen', 'it survives a reload');

    const parked = await post(board.port, '/api/items', { id: item.id, state: 'parked' });
    assert.equal(parked.status, 200);
    assert.equal(parked.body.item.state, 'parked', 'parked is an accepted state');
    const unparked = await post(board.port, '/api/items', { id: item.id, state: 'new' });
    assert.equal(unparked.body.item.state, 'new');
    const one = await post(board.port, '/api/items/release', { ids: [item.id] });
    assert.equal(one.status, 200);
    assert.equal(one.body.released, 1, 'release one');
    const queuedBefore = (await (await fetch(`http://127.0.0.1:${board.port}/api/items`)).json()).items.filter(i => i.state === 'new').length;
    const all = await post(board.port, '/api/items/release', {});
    assert.equal(all.status, 200);
    assert.equal(all.body.released, queuedBefore, 'release all takes the rest of the queue');
    assert.equal((await (await fetch(`http://127.0.0.1:${board.port}/api/items`)).json()).items.filter(i => i.state === 'new').length, 0, 'nothing is left queued');
    const badIds = await post(board.port, '/api/items/release', { ids: 'nope' });
    assert.equal(badIds.status, 400);

    const card = state.board.cards.find(c => c.id === 'hand-1');
    const before = card.col;
    const paused = await post(board.port, '/api/pause', { cardId: 'hand-1', paused: true, reason: 'later' });
    assert.equal(paused.status, 200);
    const afterPause = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    const p = afterPause.board.cards.find(c => c.id === 'hand-1');
    assert.equal(p.col, 'paused', 'a paused card leaves its column');
    assert.equal(p.paused.reason, 'later');
    assert.ok(!afterPause.stages.some(s => s.id === 'paused'), 'Paused is a group, not a stage');
    assert.equal(afterPause.board.cards.filter(c => c.col === before && c.id === 'hand-1').length, 0);

    const resumed = await post(board.port, '/api/pause', { cardId: 'hand-1', paused: false });
    assert.equal(resumed.status, 200);
    const afterResume = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    assert.equal(afterResume.board.cards.find(c => c.id === 'hand-1').col, before);
  } finally { await board.close(); }
});
