import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { deriveItems, listItems, setItemState, setLook, getLook, getSeenAt } from '../lib/items.mjs';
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
  writeFileSync(join(dir, 'replies.json'), JSON.stringify({ version: 1, replies: { 'hand-1': [{ who: 'Chief of staff', at: '2026-12-02T13:00:00.000Z', text: 'Handled, please read.' }] } }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\n---\n');
  return { dir, streams, sessions };
}

const load = (dir, streams, sessions, db = openDb(':memory:')) => { importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); return db; };

test('items are one per card and only the moves that are yours: an open decision and an unread chief reply, never the events', () => {
  const { dir, streams, sessions } = fixture();
  const db = load(dir, streams, sessions);
  const n = deriveItems(db);
  assert.equal(n, 2, 'the decision card and the chief reply; the two events add nothing');
  assert.equal(deriveItems(db), n, 'a second pass adds nothing');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM items WHERE source = 'event'").get().n, 0, 'events are the log, not the panel');
  assert.equal(db.prepare('SELECT COUNT(DISTINCT task_id) AS n, COUNT(*) AS total FROM items').get().n, 2, 'one item per card');
  assert.equal(db.prepare("SELECT needs_you FROM items WHERE task_id LIKE 'decision:%'").get().needs_you, 1);
  assert.match(db.prepare("SELECT title FROM items WHERE task_id LIKE 'decision:%'").get().title, /^Answer 2 questions: /);
  const reply = db.prepare("SELECT id, title FROM items WHERE task_id = 'hand-1'").get();
  assert.match(reply.title, /^Read the chief's reply on Hand card/);

  assert.equal(setItemState(db, reply.id, 'seen').item.state, 'seen');
  deriveItems(db);
  assert.equal(db.prepare('SELECT state FROM items WHERE id = ?').get(reply.id).state, 'seen', 'a derivation never resets a user state');
  assert.equal(setItemState(db, reply.id, 'dismissed').item.state, 'dismissed');
  deriveItems(db);
  assert.equal(db.prepare('SELECT state FROM items WHERE id = ?').get(reply.id).state, 'dismissed');
  assert.equal(setItemState(db, reply.id, 'new').item.state, 'new', 'an item can always go back to new');
  assert.match(setItemState(db, reply.id, 'bogus').error, /unknown item state/);
  db.close();
});

test('rank puts consequence first: the decision before the reply, whatever the recency', () => {
  const { dir, streams, sessions } = fixture();
  const db = load(dir, streams, sessions);
  deriveItems(db);
  const rows = listItems(db);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].priority, 'now');
  assert.match(rows[0].title, /^Answer 2 questions/, 'the decision ranks above the reply');
  assert.match(rows[1].title, /^Read the chief's reply/);
  assert.deepEqual(rows.map(r => r.rank), rows.map((_, i) => i));
  setItemState(db, rows[1].id, 'seen');
  assert.equal(listItems(db).find(r => r.id === rows[1].id).priority, 'now', 'marking seen does not change the priority');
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

test('a snooze hides an item until its time and then returns it; the last look is stored', () => {
  const { dir, streams, sessions } = fixture();
  const db = load(dir, streams, sessions);
  deriveItems(db);
  const it = listItems(db)[0];
  const now = new Date('2026-12-05T10:00:00Z');
  const parked = setItemState(db, it.id, 'parked', { until: '2026-12-06T10:00:00Z', now }).item;
  assert.equal(parked.state, 'parked'); assert.equal(parked.snoozeUntil, '2026-12-06T10:00:00.000Z'); assert.equal(parked.group, 'parked');
  assert.equal(listItems(db, { now: new Date('2026-12-05T12:00:00Z').getTime() }).find(x => x.id === it.id).state, 'parked', 'still hidden before the time');
  const back = listItems(db, { now: new Date('2026-12-06T11:00:00Z').getTime() }).find(x => x.id === it.id);
  assert.equal(back.state, 'new'); assert.equal(back.snoozed, false); assert.notEqual(back.group, 'parked');
  deriveItems(db, { now: new Date('2026-12-06T11:00:00Z') });
  assert.equal(db.prepare('SELECT state, snooze_until FROM items WHERE id = ?').get(it.id).snooze_until, null, 'a derivation clears a due snooze');
  assert.match(setItemState(db, it.id, 'parked', { until: 'not a time' }).error, /until is not a time/);
  assert.equal(getLook(db), null);
  db.close();

  const file = join(mkdtempSync(join(tmpdir(), 'board-look-')), 'board.db');
  const a = openDb(file);
  assert.deepEqual(setLook(a, { open: true, now }), { open: true, at: '2026-12-05T10:00:00.000Z' });
  assert.equal(getSeenAt(a), null, 'opening is not a look yet');
  setLook(a, { open: false, now: new Date('2026-12-05T11:00:00Z') });
  assert.equal(getSeenAt(a), '2026-12-05T11:00:00.000Z', 'closing sets the since-line anchor');
  setLook(a, { open: true, now: new Date('2026-12-05T12:00:00Z') });
  assert.equal(getSeenAt(a), '2026-12-05T11:00:00.000Z', 'reopening never clears what is new');
  setLook(a, { open: true, seen: true, now: new Date('2026-12-05T13:00:00Z') });
  assert.equal(getSeenAt(a), '2026-12-05T13:00:00.000Z', 'Seen resets it now');
  a.close();
  const b = openDb(file);
  assert.deepEqual(getLook(b), { open: true, at: '2026-12-05T13:00:00.000Z' }, 'it survives a reopen');
  b.close();
});

test('changed_at moves only when an item changes, so an idle derivation is not "new"', () => {
  const { dir, streams, sessions } = fixture();
  const db = load(dir, streams, sessions);
  deriveItems(db, { now: new Date('2026-12-05T10:00:00Z') });
  const first = db.prepare('SELECT id, created_at, changed_at FROM items ORDER BY id').all();
  assert.ok(first.every(r => r.changed_at === r.created_at), 'a first pass is all new');
  deriveItems(db, { now: new Date('2026-12-05T11:00:00Z') });
  const second = db.prepare('SELECT id, changed_at FROM items ORDER BY id').all();
  assert.equal(JSON.stringify(second), JSON.stringify(first.map(r => ({ id: r.id, changed_at: r.changed_at }))), 'a pass with nothing new moves nothing');
  const decisionBefore = second.find(r => db.prepare('SELECT task_id FROM items WHERE id = ?').get(r.id).task_id.startsWith('decision:'));
  db.prepare("UPDATE tasks SET title = 'Renamed card' WHERE id = 'hand-1'").run();
  deriveItems(db, { now: new Date('2026-12-05T12:00:00Z') });
  assert.equal(db.prepare("SELECT changed_at FROM items WHERE task_id = 'hand-1'").get().changed_at, '2026-12-05T12:00:00.000Z', 'the changed item moves');
  assert.equal(db.prepare('SELECT changed_at FROM items WHERE id = ?').get(decisionBefore.id).changed_at, decisionBefore.changed_at, 'the untouched one does not');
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
    assert.ok(state.items.length >= 2, 'the state carries the items for the panel');
    const item = state.items[0];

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

    const snoozed = await post(board.port, '/api/items', { id: item.id, state: 'parked', until: '2030-01-01T00:00:00.000Z' });
    assert.equal(snoozed.status, 200);
    assert.equal(snoozed.body.item.state, 'parked');
    assert.equal(snoozed.body.item.snoozeUntil, '2030-01-01T00:00:00.000Z');
    const badUntil = await post(board.port, '/api/items', { id: item.id, state: 'parked', until: 'soon' });
    assert.equal(badUntil.status, 400);
    assert.match(badUntil.body.error, /until is not a time/);
    const look = await post(board.port, '/api/look', { open: true });
    assert.equal(look.status, 200); assert.equal(look.body.look.open, true); assert.ok(look.body.look.at);
    const lookForeign = await post(board.port, '/api/look', { open: false }, { origin: 'https://evil.example' });
    assert.equal(lookForeign.status, 403, 'the look endpoint keeps the request gate');
    const stateAfterLook = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    assert.equal(stateAfterLook.look.open, true, 'the last look is in the state');
    assert.equal(stateAfterLook.seenAt, null, 'opening does not move the since-line anchor');
    const sawSeen = await post(board.port, '/api/look', { open: true, seen: true });
    assert.equal(sawSeen.status, 200); assert.ok(sawSeen.body.seenAt);
    const reopened = await post(board.port, '/api/look', { open: true });
    assert.equal(reopened.body.seenAt, sawSeen.body.seenAt, 'reopening keeps the anchor');
    const badSeen = await post(board.port, '/api/look', { open: true, seen: 'yes' });
    assert.equal(badSeen.status, 400);
    assert.equal((await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json()).seenAt, sawSeen.body.seenAt);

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

    const laterForeign = await post(board.port, '/api/later', { cardId: 'hand-1', later: true }, { origin: 'https://evil.example' });
    assert.equal(laterForeign.status, 403, 'the later endpoint keeps the request gate');
    const laterBad = await post(board.port, '/api/later', { cardId: 'hand-1', later: 'yes' });
    assert.equal(laterBad.status, 400);
    const laterUnknown = await post(board.port, '/api/later', { cardId: 'nope', later: true });
    assert.equal(laterUnknown.status, 400);
    const later = await post(board.port, '/api/later', { cardId: 'hand-1', later: true });
    assert.equal(later.status, 200); assert.equal(later.body.later, true); assert.ok(later.body.at);
    const afterLater = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    assert.ok(afterLater.board.cards.find(c => c.id === 'hand-1').laterAt, 'later is stored on the card');
    const unlater = await post(board.port, '/api/later', { cardId: 'hand-1', later: false });
    assert.equal(unlater.status, 200); assert.equal(unlater.body.later, false); assert.equal(unlater.body.at, null);
  } finally { await board.close(); }
});

test('a card item leaves Now when its card stops asking: archived or answered cards do not linger', () => {
  const { dir, streams, sessions } = fixture();
  const db = load(dir, streams, sessions);
  deriveItems(db);
  const ids = () => db.prepare("SELECT source_id FROM items WHERE source = 'card' ORDER BY source_id").all().map(r => r.source_id);
  assert.ok(ids().includes('hand-1'), 'the unread chief reply is an item');
  db.prepare("UPDATE inbox SET at = '2026-12-02T14:00:00.000Z' WHERE task_id = 'hand-1'").run();
  db.prepare("INSERT INTO inbox (id, client_id, kind, task_id, text, status, at) VALUES ('rec-late', 'c9', 'comment', 'hand-1', 'Read it, thanks', 'sent', '2026-12-02T15:00:00.000Z')").run();
  deriveItems(db);
  assert.ok(!ids().includes('hand-1'), 'once you reply after the chief, the reply item is gone, not left behind');
  const kept = ids();
  assert.ok(kept.length >= 1, 'the open decision card is still an item');
  assert.deepEqual(kept.filter(id => id.startsWith('hand')), [], 'only cards that still ask something remain');
});

test('an archived card never makes an item, even with an open decision', () => {
  const { dir, streams, sessions } = fixture();
  const db = load(dir, streams, sessions);
  deriveItems(db);
  const open = db.prepare("SELECT source_id FROM items WHERE source = 'card' AND source_id LIKE 'decision:%'").all().map(r => r.source_id);
  assert.ok(open.length >= 1, 'the fixture has an open decision card');
  for (const id of open) db.prepare('UPDATE tasks SET archived_at = ? WHERE id = ?').run('2026-12-03T00:00:00.000Z', id);
  deriveItems(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM items WHERE source = 'card' AND source_id LIKE 'decision:%'").get().n, 0);
});
