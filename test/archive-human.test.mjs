import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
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

test('the user\'s own archive is unchanged: by user, no reason needed, and the card shows the same fields', () => {
  const { db } = load();
  setArchivedInStore(db, { id: 'hand-1', title: 'Hand card', archived: true });
  assert.deepEqual({ ...db.prepare('SELECT reason, by FROM archive WHERE task_id = ?').get('hand-1') }, { reason: null, by: 'user' });
  const card = applyArchive([{ id: 'hand-1' }], dbArchive(db))[0];
  assert.deepEqual({ reason: card.archived.reason, by: card.archived.by }, { reason: null, by: 'user' });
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

test('through the real server: a retired archive tool is refused with the reason, and the page\'s own archive and restore still work', async () => {
  const { dir, streams, sessions, db } = load();
  const file = join(dir, 'board.db'); db.close();
  const seed = openDb(file); importBoard(seed, { dir, streamsDir: streams, sessionsDir: sessions }); seed.close();
  const board = await startBoard({ port: 0, dir, sessions, streamsDir: streams, store: 'sqlite', db: file, noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const state = () => fetch(base + '/api/state').then(r => r.json());
  const call = (name, args) => rpc(board.port, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).then(r => r.result);
  try {
    const refused = await call('board_archive_card', { cardId: 'hand-1', reason: 'Superseded by the new card.' });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /belong to the board's rules and the user/);
    assert.equal((await state()).board.cards.find(c => c.id === 'hand-1').archived, undefined, 'the card was not archived');
    const gone = await fetch(base + '/api/archive', { method: 'POST', headers: H, body: JSON.stringify({ cardId: 'hand-1', archived: true, reason: 'Handled.' }) }).then(r2 => r2.json());
    assert.equal(gone.archived, true);
    assert.equal((await state()).board.cards.find(c => c.id === 'hand-1').archived.reason, 'Handled.');
    const back = await fetch(base + '/api/archive', { method: 'POST', headers: H, body: JSON.stringify({ cardId: 'hand-1', archived: false }) }).then(r2 => r2.json());
    assert.equal(back.archived, false);
    assert.equal((await state()).board.cards.find(c => c.id === 'hand-1').archived, undefined);
  } finally { await board.close(); }
});
