import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startBoard } from '../server.mjs';
import { readEvents, CARD_EVENT_KINDS } from '../lib/events.mjs';
import { appendReply } from '../lib/responding.mjs';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'board-cardev-'));
const DATE = '2026-12-02';

// One decision card with two required choice questions, one of which offers "I need more information".
function fixture() {
  const dir = tmp(), sessions = tmp(), streams = tmp(), bin = tmp();
  writeFileSync(join(bin, 'hc'), '#!/bin/sh\nif [ "$1" = get ]; then echo \'{"state":"live"}\'; fi\n');
  chmodSync(join(bin, 'hc'), 0o755);
  mkdirSync(join(sessions, DATE, 'decisions', 'dec-a'), { recursive: true });
  writeFileSync(join(sessions, DATE, 'decisions', 'dec-a', 'decisions.json'), JSON.stringify({
    title: 'A decision', summary: 'Pick', decisions: [
      { id: 'q1', title: 'Which one?', type: 'choice', options: [{ id: 'a', label: 'Option A' }, { id: 'info', label: 'I need more information' }] },
      { id: 'q2', title: 'And which?', type: 'choice', options: [{ id: 'a', label: 'Option A' }] },
    ],
  }));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', group: 'Dialpad', name: 'Other' }], cards: [] }));
  return { dir, sessions, streams, bin };
}

async function withBoard(opts, fn) {
  const old = process.env.HC_BIN; process.env.HC_BIN = join(opts.bin, 'hc');
  const board = await startBoard({ port: 0, chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true, ...opts });
  const base = `http://127.0.0.1:${board.port}`;
  const H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const api = {
    base, board,
    post: (path, body) => fetch(base + path, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(r => r.json()),
    state: () => fetch(base + '/api/state').then(r => r.json()),
  };
  try { return await fn(api); } finally {
    await board.close();
    if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old;
  }
}

const cardEvents = dir => readEvents(join(dir, 'events.jsonl')).events.filter(e => CARD_EVENT_KINDS.includes(e.kind));
const count = (list, kind) => list.filter(e => e.kind === kind).length;

test('file mode: opening writes card_opened once, a send writes card_answered/card_needs_info, resolving and archiving write card_resolved', async () => {
  const { dir, sessions, streams, bin } = fixture();
  await withBoard({ dir, sessions, streamsDir: streams, bin }, async ({ post, state }) => {
    const cardId = (await state()).board.cards.find(c => c.decision).id;
    assert.equal(cardId, `decision:${DATE}/dec-a`);

    // Opening: one card_opened even when the drawer reports twice for the same open.
    assert.equal((await post('/api/card-event', { cardId, kind: 'card_opened' })).written, true);
    assert.equal((await post('/api/card-event', { cardId, kind: 'card_opened' })).written, false);
    let ev = cardEvents(dir);
    assert.equal(count(ev, 'card_opened'), 1);
    assert.equal(ev[0].card, cardId); assert.equal(ev[0].refs.stream, 'other', 'the event carries the card and its stream');

    // Only card_opened comes from the page.
    assert.equal((await post('/api/card-event', { cardId, kind: 'card_answered' })).ok, false);
    assert.equal((await post('/api/card-event', { cardId: 'nope', kind: 'card_opened' })).ok, false);

    // A send whose every answer asks for more information: card_needs_info, and the card waits With chief (not Waiting).
    const info = await post('/api/answer', { clientId: 'send-info-1', cardId, answers: [{ id: 'q1', option: 'info' }] });
    assert.equal(info.ok, true);
    ev = cardEvents(dir);
    assert.equal(count(ev, 'card_needs_info'), 1);
    assert.equal(count(ev, 'card_answered'), 0);
    const withChief = (await state()).board.cards.find(c => c.id === cardId);
    assert.equal(withChief.col, 'progress'); assert.equal(withChief.status, 'Chief replying');

    // The chief's follow-up reply brings it back to Waiting for the next round.
    assert.equal(appendReply({ dir, sessions, id: cardId, text: 'Pick A, it is the only option.' }).where, 'replies.json');
    let back = null;
    for (let i = 0; i < 60; i += 1) {
      back = (await state()).board.cards.find(c => c.id === cardId);
      if (back.col === 'blocked') break;
      await new Promise(ok => setTimeout(ok, 150));
    }
    assert.equal(back.col, 'blocked');

    // A send with a real answer: card_answered, and card_resolved once every required question is answered.
    const real = await post('/api/answer', { clientId: 'send-real-1', cardId, answers: [{ id: 'q1', option: 'a' }, { id: 'q2', option: 'a' }] });
    assert.equal(real.ok, true);
    ev = cardEvents(dir);
    assert.equal(count(ev, 'card_answered'), 1);
    assert.equal(count(ev, 'card_resolved'), 1);

    // Archiving resolves it again.
    assert.equal((await post('/api/archive', { cardId, archived: true })).ok, true);
    ev = cardEvents(dir);
    assert.equal(count(ev, 'card_resolved'), 2);
    assert.match(ev.filter(e => e.kind === 'card_resolved').at(-1).facts, /archived/i);
    for (const e of ev) { assert.equal(e.card, cardId); assert.equal(e.refs.stream, 'other'); }
  });
});

test('store mode: every card kind lands in the store, more-info waits With chief, and archiving resolves', async () => {
  const { dir, sessions, streams, bin } = fixture();
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); db.close();
  const cardId = `decision:${DATE}/dec-a`;
  await withBoard({ dir, sessions, streamsDir: streams, bin, store: 'sqlite', db: dbFile }, async ({ post, state }) => {
    assert.equal((await post('/api/card-event', { cardId, kind: 'card_opened' })).written, true);
    assert.equal((await post('/api/card-event', { cardId, kind: 'card_opened' })).written, false);
    assert.equal((await post('/api/answer', { clientId: 'send-info-1', cardId, answers: [{ id: 'q1', option: 'info' }] })).ok, true);
    const withChief = (await state()).board.cards.find(c => c.id === cardId);
    assert.equal(withChief.col, 'progress'); assert.equal(withChief.status, 'Chief replying');
    assert.equal((await post('/api/answer', { clientId: 'send-real-1', cardId, answers: [{ id: 'q1', option: 'a' }, { id: 'q2', option: 'a' }] })).ok, true);
    assert.equal((await post('/api/archive', { cardId, archived: true })).ok, true);
  });
  const after = openDb(dbFile);
  const rows = after.prepare("SELECT kind, task_id, stream_id FROM events WHERE kind LIKE 'card_%' ORDER BY seq").all();
  assert.deepEqual(rows.map(r => r.kind), ['card_opened', 'card_needs_info', 'card_answered', 'card_resolved', 'card_resolved']);
  for (const r of rows) { assert.equal(r.task_id, cardId); assert.equal(r.stream_id, 'other'); }
  after.close();
});
