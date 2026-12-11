import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { deriveItems } from '../lib/items.mjs';
import { callTool } from '../lib/mcp.mjs';
import { applyHold, isHeld } from '../lib/hold.mjs';
import { setTaskHold } from '../lib/storewrites.mjs';
import { withCardTimes } from '../lib/cardtimes.mjs';
import { startBoard } from '../server.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-hold-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }],
    cards: [{ id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', updatedAt: '2026-12-01T10:00:00.000Z', drawer: {} }],
  }));
  const d = join(dir, 'sessions', '2026-12-02', 'decisions', 'open-q'); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'decisions.json'), JSON.stringify({ title: 'open-q', summary: 'Pick', decisions: [{ id: 'q1', title: 'Question q1', type: 'text' }] }));
  writeFileSync(join(dir, 'events.jsonl'), [{ at: '2026-12-02T10:00:00.000Z', card: 'hand-1', kind: 'note', facts: 'First event' }, { at: '2026-12-03T11:00:00.000Z', card: 'hand-1', kind: 'note', facts: 'Newest event' }].map(e => JSON.stringify(e)).join('\n') + '\n');
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\n---\n');
  return { dir, streams, sessions };
}
const post = (port, path, body) => new Promise((ok, no) => {
  const data = JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), origin: `http://127.0.0.1:${port}`, 'x-board-request': '1' } },
    res => { let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c; }); res.on('end', () => ok({ status: res.statusCode, body: JSON.parse(b) })); });
  req.on('error', no); req.end(data);
});
const DEC = 'decision:2026-12-02/open-q';
const run = (db, name, args) => { const r = callTool({ db, store: true }, name, args); return { error: !!r.isError, text: r.content[0].text }; };
const loaded = () => { const f = fixture(), db = openDb(':memory:'); importBoard(db, { dir: f.dir, streamsDir: f.streams, sessionsDir: f.sessions }); return { ...f, db }; };
const heldUntil = (db, id) => db.prepare('SELECT hold_until FROM tasks WHERE id = ?').get(id).hold_until;

test('a hold moves a card to On hold until its time passes, then it is back in its own column', () => {
  const card = { id: 'c', col: 'review', holdUntil: '2026-12-14T13:00:00.000Z', holdReason: 'Waiting for the vendor' };
  const before = applyHold(card, Date.parse('2026-12-14T12:59:59.000Z'));
  assert.equal(before.col, 'hold');
  assert.equal(before.holdFrom, 'review');
  assert.deepEqual(before.hold, { until: '2026-12-14T13:00:00.000Z', reason: 'Waiting for the vendor' });
  assert.equal(applyHold(card, Date.parse('2026-12-14T13:00:00.000Z')).col, 'review', 'at the until-time it is already back');
  assert.equal(applyHold(card, Date.parse('2026-12-15T00:00:00.000Z')), card, 'nothing to clear after it passes');
  assert.equal(isHeld({}, Date.now()), false);
  assert.equal(applyHold({ ...card, col: 'paused' }, Date.parse('2026-12-14T00:00:00.000Z')).col, 'paused', 'a paused card stays paused');
});

test('setting a hold refuses a past or unreadable time and clearing it removes the time', () => {
  const { db } = loaded(), now = new Date('2026-12-10T12:00:00.000Z');
  assert.match(setTaskHold(db, { id: 'hand-1', until: '2026-12-10T11:00:00.000Z', now }).error, /in the future/);
  assert.match(setTaskHold(db, { id: 'hand-1', until: 'soon', now }).error, /date and time/);
  assert.equal(heldUntil(db, 'hand-1'), null);
  assert.equal(setTaskHold(db, { id: 'hand-1', until: '2026-12-11T13:00:00-05:00', reason: '  Wait\nfor it ', now }).until, '2026-12-11T18:00:00.000Z');
  assert.equal(db.prepare('SELECT hold_reason FROM tasks WHERE id = ?').get('hand-1').hold_reason, 'Wait for it');
  setTaskHold(db, { id: 'hand-1', until: null });
  assert.equal(heldUntil(db, 'hand-1'), null);
});

test('the hold API puts any card in On hold with its dates, and a hold that has run out returns the card by itself', async () => {
  const { dir, streams, sessions } = fixture();
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); deriveItems(db); db.close();
  const board = await startBoard({ port: 0, dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile, noBuild: true, noDerive: true, noScribe: true });
  const state = async () => (await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json()).board.cards.find(c => c.id === 'hand-1');
  try {
    const own = await state();
    assert.equal(own.createdAt, '2026-12-02T10:00:00.000Z', 'created is the first event');
    assert.ok(Date.parse(own.touchedAt) >= Date.parse('2026-12-03T11:00:00.000Z'), 'touched is at least the newest event');
    assert.equal((await post(board.port, '/api/hold', { cardId: 'hand-1', until: '2020-01-01T00:00:00Z' })).status, 400);
    assert.equal((await post(board.port, '/api/hold', { cardId: 'nope', until: new Date(Date.now() + 5e3).toISOString() })).status, 400);
    const until = new Date(Date.now() + 1500).toISOString();
    assert.equal((await post(board.port, '/api/hold', { cardId: 'hand-1', until })).body.held, true);
    const held = await state();
    assert.equal(held.col, 'hold'); assert.equal(held.holdFrom, own.col); assert.equal(held.hold.until, until);
    await new Promise(r => setTimeout(r, 1700));
    const back = await state();
    assert.equal(back.col, own.col, 'back in its derived column with nothing cleared');
    assert.equal(back.hold, undefined);
    assert.equal((await post(board.port, '/api/hold', { cardId: 'hand-1', until: new Date(Date.now() + 60e3).toISOString() })).status, 200);
    assert.equal((await state()).col, 'hold');
    assert.equal((await post(board.port, '/api/hold', { cardId: 'hand-1', until: null })).body.held, false);
    assert.equal((await state()).col, own.col, 'until null brings it back at once');
  } finally { await board.close(); }
});

test('an agent holds and resumes a card over MCP; a decision waiting on the user is refused both ways', () => {
  const { db } = loaded();
  const until = new Date(Date.now() + 3600e3).toISOString();
  const held = run(db, 'board_hold_card', { cardId: 'hand-1', until, reason: 'Waiting for the vendor' });
  assert.equal(held.error, false); assert.match(held.text, /hand-1 is on hold until /);
  assert.equal(heldUntil(db, 'hand-1'), until);
  assert.equal(run(db, 'board_hold_card', { cardId: 'hand-1', until: '2020-01-01T00:00:00Z' }).error, true, 'a past time is refused');
  assert.match(run(db, 'board_hold_card', { cardId: 'nope', until }).text, /no card with id nope/);
  assert.match(run(db, 'board_resume_card', { cardId: 'hand-1' }).text, /back in its column/);
  assert.equal(heldUntil(db, 'hand-1'), null);
  assert.match(run(db, 'board_resume_card', { cardId: 'hand-1' }).text, /not on hold; nothing changed/);

  const refused = run(db, 'board_hold_card', { cardId: DEC, until });
  assert.equal(refused.error, true); assert.match(refused.text, /decision still waiting on the user/);
  assert.equal(heldUntil(db, DEC), null);
  setTaskHold(db, { id: DEC, until });
  const noResume = run(db, 'board_resume_card', { cardId: DEC });
  assert.equal(noResume.error, true); assert.equal(heldUntil(db, DEC), until, 'an agent cannot undo the hold on a card waiting on the user');
});

test('created is the earliest of the first event and the decision folder date, and never moves later', () => {
  const card = { id: 'd', decision: { date: '2026-12-10', updatedAt: '2026-12-10T21:00:00.000Z' }, updatedAt: '2026-12-10T21:15:00.000Z' };
  assert.equal(withCardTimes(card, { first: '2026-12-10T14:00:00.000Z', last: '2026-12-10T20:00:00.000Z', updated: '2026-12-10T22:00:00.000Z' }).createdAt, '2026-12-10T14:00:00.000Z');
  assert.equal(withCardTimes(card, {}).createdAt, new Date('2026-12-10T12:00:00').toISOString(), 'with no event the folder date stands in');
  assert.equal(withCardTimes(card, { updated: '2026-12-10T22:00:00.000Z' }).touchedAt, '2026-12-10T22:00:00.000Z');
  assert.equal(withCardTimes({ id: 'x' }, {}).createdAt, undefined, 'nothing to derive from: no date is invented');
});
