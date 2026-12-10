import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { deriveItems } from '../lib/items.mjs';
import { callTool } from '../lib/mcp.mjs';
import { setArchivedInStore } from '../lib/storewrites.mjs';
import { dbArchive } from '../lib/dbsource.mjs';
import { applyArchive } from '../lib/archive.mjs';
import { startBoard } from '../server.mjs';

const decision = (dir, name, qs) => {
  const d = join(dir, 'sessions', '2026-12-02', 'decisions', name); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'decisions.json'), JSON.stringify({ title: name, summary: 'Pick', decisions: qs.map(id => ({ id, title: `Question ${id}`, type: 'text' })) }));
};

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-agentarchive-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }],
    cards: [{ id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', updatedAt: '2026-12-01T10:00:00.000Z', drawer: {} }],
  }));
  decision(dir, 'open-q', ['q1']);       // still waiting on the user
  decision(dir, 'plan-r1', ['q1']);      // replaced by round 2
  decision(dir, 'plan-r2', ['q1']);
  decision(dir, 'answered-q', ['q1']);   // the user answered it
  writeFileSync(join(dir, 'inbox', 'rec-a.json'), JSON.stringify({ id: 'rec-a', clientId: 'c1', kind: 'answer', cardId: 'decision:2026-12-02/answered-q', card: { id: 'decision:2026-12-02/answered-q', title: 'answered-q' }, answers: [{ id: 'q1', text: 'go' }], at: '2026-12-02T12:00:00.000Z', status: 'sent', delivery: { status: 'sent' } }));
  writeFileSync(join(dir, 'replies.json'), JSON.stringify({ version: 1, replies: { 'hand-1': [{ who: 'Chief of staff', at: '2026-12-02T13:00:00.000Z', text: 'Handled, please read.' }] } }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\n---\n');
  return { dir, streams, sessions };
}
const load = () => { const f = fixture(), db = openDb(':memory:'); importBoard(db, { dir: f.dir, streamsDir: f.streams, sessionsDir: f.sessions }); return { ...f, db }; };
const DEC = n => `decision:2026-12-02/${n}`;
const run = (db, name, args, extra = {}) => { const r = callTool({ db, store: true, ...extra }, name, args); return { error: !!r.isError, text: r.content[0].text }; };
const isArchived = (db, id) => !!db.prepare('SELECT archived_at FROM tasks WHERE id = ?').get(id).archived_at;
const nowItems = db => db.prepare("SELECT task_id FROM items WHERE source = 'card'").all().map(r => r.task_id);

test('an agent archives a card: who and why are stored, the card event is written, and it leaves Now', () => {
  const { db } = load(), lines = [];
  deriveItems(db);
  assert.ok(nowItems(db).includes('hand-1'), 'the unread chief reply is an item before');
  const r = run(db, 'board_archive_card', { cardId: 'hand-1', reason: 'The chief already handled this.', by: 'lead:other' }, { log: (...a) => lines.push(a.join(' ')) });
  assert.equal(r.error, false);
  assert.match(r.text, /hand-1 archived by lead:other: The chief already handled this\./);
  assert.match(r.text, /Archived view/);
  assert.deepEqual({ ...db.prepare('SELECT reason, by FROM archive WHERE task_id = ?').get('hand-1') }, { reason: 'The chief already handled this.', by: 'lead:other' });
  assert.ok(isArchived(db, 'hand-1'));
  const ev = db.prepare("SELECT kind, stream_id, facts FROM events WHERE task_id = 'hand-1' AND kind = 'card_resolved'").get();
  assert.equal(ev.stream_id, 'other');
  assert.equal(ev.facts, 'Card archived by the agent lead:other: The chief already handled this.');
  deriveItems(db);
  assert.ok(!nowItems(db).includes('hand-1'), 'an archived card never makes an item');
  assert.deepEqual(lines, ['archived by agent hand-1 lead:other The chief already handled this.']);
  const card = applyArchive([{ id: 'hand-1', updatedAt: '2026-12-01T10:00:00.000Z' }], dbArchive(db))[0];
  assert.deepEqual({ reason: card.archived.reason, by: card.archived.by, newActivity: card.archived.newActivity }, { reason: 'The chief already handled this.', by: 'lead:other', newActivity: false });
});

test('by defaults to agent; archiving twice changes nothing and says so; restore brings the card back', () => {
  const { db } = load();
  assert.equal(run(db, 'board_archive_card', { cardId: 'hand-1', reason: 'Wrong card.' }).error, false);
  assert.equal(db.prepare('SELECT by FROM archive WHERE task_id = ?').get('hand-1').by, 'agent');
  const again = run(db, 'board_archive_card', { cardId: 'hand-1', reason: 'A different reason.', by: 'chief:dialpad' });
  assert.equal(again.error, false);
  assert.match(again.text, /already archived \(.*, by agent: Wrong card\.\); nothing changed/);
  assert.deepEqual({ ...db.prepare('SELECT reason, by FROM archive WHERE task_id = ?').get('hand-1') }, { reason: 'Wrong card.', by: 'agent' }, 'the first reason stays');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE task_id = 'hand-1' AND kind = 'card_resolved'").get().n, 1, 'no second event');

  const back = run(db, 'board_restore_card', { cardId: 'hand-1' });
  assert.equal(back.error, false); assert.match(back.text, /restored \(it was archived by agent: Wrong card\.\)/);
  assert.ok(!isArchived(db, 'hand-1'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM archive WHERE task_id = ?').get('hand-1').n, 0);
  assert.match(run(db, 'board_restore_card', { cardId: 'hand-1' }).text, /not archived; nothing changed/);
});

test('bad calls are errors that write nothing: unknown card, no reason, a reason that is not one sentence-sized', () => {
  const { db } = load();
  assert.match(run(db, 'board_archive_card', { cardId: 'nope', reason: 'x' }).text, /error: no card with id nope/);
  assert.match(run(db, 'board_restore_card', { cardId: 'nope' }).text, /error: no card with id nope/);
  assert.match(run(db, 'board_archive_card', { cardId: 'hand-1', reason: '   ' }).text, /error: reason is required/);
  assert.match(run(db, 'board_archive_card', { cardId: 'hand-1', reason: 'x'.repeat(301) }).text, /error: reason is too long/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM archive').get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE kind = 'card_resolved'").get().n, 0);
});

test('a decision still waiting on the user cannot be archived by an agent; answered and superseded ones can', () => {
  const { db } = load();
  const refused = run(db, 'board_archive_card', { cardId: DEC('open-q'), reason: 'Looks stale.' });
  assert.equal(refused.error, true);
  assert.match(refused.text, /decision still waiting on the user/);
  assert.match(refused.text, /Tell the chief/); assert.match(refused.text, /new round/);
  assert.ok(!isArchived(db, DEC('open-q')));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE task_id = ? AND kind = 'card_resolved'").get(DEC('open-q')).n, 0);

  assert.equal(run(db, 'board_archive_card', { cardId: DEC('plan-r2'), reason: 'x' }).error, true, 'the newest round is still waiting');
  assert.equal(run(db, 'board_archive_card', { cardId: DEC('plan-r1'), reason: 'Replaced by round 2.' }).error, false, 'a superseded round is not waiting');
  assert.equal(run(db, 'board_archive_card', { cardId: DEC('answered-q'), reason: 'Answered and handled.' }).error, false, 'an answered decision is not waiting');
});

test('the user\'s own archive is unchanged: by user, no reason needed, and the card shows the same fields', () => {
  const { db } = load();
  setArchivedInStore(db, { id: 'hand-1', title: 'Hand card', archived: true });
  assert.deepEqual({ ...db.prepare('SELECT reason, by FROM archive WHERE task_id = ?').get('hand-1') }, { reason: null, by: 'user' });
  const card = applyArchive([{ id: 'hand-1' }], dbArchive(db))[0];
  assert.deepEqual({ reason: card.archived.reason, by: card.archived.by }, { reason: null, by: 'user' });
  assert.match(run(db, 'board_restore_card', { cardId: 'hand-1' }).text, /archived by user/, 'an agent can restore what the user archived');
});

test('a store made before reason and by existed gets the columns on open, and its old rows read as the user\'s', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'board-agentarchive-mig-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE archive (task_id TEXT PRIMARY KEY, at TEXT, title TEXT)');
  old.prepare("INSERT INTO archive VALUES ('c1', '2026-11-01T00:00:00.000Z', 'Old card')").run();
  old.close();
  const db = openDb(file);
  assert.deepEqual(dbArchive(db), { c1: { at: '2026-11-01T00:00:00.000Z', title: 'Old card' } });
  assert.equal(applyArchive([{ id: 'c1' }], dbArchive(db))[0].archived.by, 'user');
  db.close();
});

const rpc = (port, message) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
    res => { let body = ''; res.setEncoding('utf8'); res.on('data', c => { body += c; }); res.on('end', () => { const line = body.split('\n').filter(l => l.startsWith('data: ')).pop(); ok(JSON.parse(line ? line.slice(6) : body)); }); });
  req.on('error', no); req.end(JSON.stringify(message));
});

test('through the real server: the MCP tool archives, /api/state shows reason and by at once, the user restores via the API', async () => {
  const { dir, streams, sessions, db } = load();
  const file = join(dir, 'board.db'); db.close();
  const seed = openDb(file); importBoard(seed, { dir, streamsDir: streams, sessionsDir: sessions }); seed.close();
  const board = await startBoard({ port: 0, dir, sessions, streamsDir: streams, store: 'sqlite', db: file, noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const state = () => fetch(base + '/api/state').then(r => r.json());
  const call = (name, args) => rpc(board.port, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).then(r => r.result);
  try {
    const r = await call('board_archive_card', { cardId: 'hand-1', reason: 'Superseded by the new card.', by: 'chief:dialpad' });
    assert.ok(!r.isError, r.content[0].text);
    let st = await state();
    assert.deepEqual({ ...st.board.cards.find(c => c.id === 'hand-1').archived, at: undefined }, { at: undefined, newActivity: false, reason: 'Superseded by the new card.', by: 'chief:dialpad' });
    assert.ok(!st.items.some(i => i.taskId === 'hand-1'), 'it is gone from Now without waiting for a poll');
    const refused = await call('board_archive_card', { cardId: DEC('open-q'), reason: 'x' });
    assert.equal(refused.isError, true);
    const back = await fetch(base + '/api/archive', { method: 'POST', headers: H, body: JSON.stringify({ cardId: 'hand-1', archived: false }) }).then(r2 => r2.json());
    assert.equal(back.archived, false);
    st = await state();
    assert.equal(st.board.cards.find(c => c.id === 'hand-1').archived, undefined);
  } finally { await board.close(); }
});
