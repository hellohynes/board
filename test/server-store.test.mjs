import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { TOOLS } from '../lib/mcp.mjs';
import { startBoard } from '../server.mjs';

// The same fixture the DB source parity test uses: a hand card, a card file that wins over a hand card,
// a file-only card, a decision card, a stream file, replies, archive and an inbox record.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-server-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions/2026-12-02/decisions/dec-a']) mkdirSync(join(dir, d), { recursive: true });
  const board = {
    version: 1, asOf: '2026-12-02T08:00:00.000Z', streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other', lead: { name: 'Other lead', terminal: 't1' } }],
    cards: [
      { id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', updatedAt: '2026-12-01T10:00:00.000Z', comments: [{ who: 'You', at: '2026-12-01T09:00:00.000Z', text: 'note' }], drawer: { changed: 'x' } },
      { id: 'shared', stream: 'other', col: 'idle', status: 'Idle', title: 'Hand copy', updatedAt: '2026-12-01T10:00:00.000Z', comments: [{ who: 'Chief of staff', at: '2026-12-01T09:30:00.000Z', text: 'from the hand card' }], drawer: { changed: 'x' } },
    ],
  };
  writeFileSync(join(dir, 'board.json'), JSON.stringify(board));
  writeFileSync(join(dir, 'cards', 'shared.json'), JSON.stringify({ id: 'shared', stream: 'other', col: 'idle', status: 'Idle', title: 'File copy', updatedAt: '2026-12-02T10:00:00.000Z', comments: [{ who: 'You', at: '2026-12-02T09:00:00.000Z', text: 'from the file' }], drawer: { changed: 'y' } }));
  writeFileSync(join(dir, 'cards', 'pr-1.json'), JSON.stringify({ id: 'pr-1', stream: 'other', col: 'review', status: 'Awaiting review', title: 'PR card', updatedAt: '2026-12-02T11:00:00.000Z', drawer: { changed: 'z' } }));
  writeFileSync(join(dir, 'sessions', '2026-12-02', 'decisions', 'dec-a', 'decisions.json'), JSON.stringify({ title: 'A decision', summary: 'Pick', decisions: [{ id: 'q1', title: 'Which?', type: 'choice' }] }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\nnext: keep going\n---\n\n## Now\n- t1: building\n');
  writeFileSync(join(dir, 'replies.json'), JSON.stringify({ version: 1, replies: { 'pr-1': [{ who: 'Chief of staff', at: '2026-12-02T12:00:00.000Z', text: 'Handled.' }] } }));
  writeFileSync(join(dir, 'archive.json'), JSON.stringify({ version: 1, cards: { 'pr-1': { at: '2026-12-03T09:00:00.000Z', title: 'PR card' } } }));
  writeFileSync(join(dir, 'inbox', 'rec-1.json'), JSON.stringify({ clientId: 'c1', kind: 'comment', cardId: 'pr-1', text: 'Look', at: '2026-12-02T12:30:00.000Z', status: 'sent' }));
  return { dir, streams, sessions };
}

async function stateOf(opts) {
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, ...opts });
  try {
    const r = await fetch(`http://127.0.0.1:${board.port}/api/state`);
    assert.equal(r.status, 200);
    return await r.json();
  } finally { await board.close(); }
}

const shape = st => ({
  cards: st.board.cards.map(c => [c.id, c.col]).sort(),
  streams: st.board.streams.map(s => s.id).sort(),
});

test('BOARD_STORE=sqlite serves the same board as the files, and the flag-off path is unchanged', async () => {
  const { dir, streams, sessions } = fixture();
  const files = shape(await stateOf({ dir, streamsDir: streams, sessions }));
  assert.ok(files.cards.length >= 4, 'the fixture has hand, file and decision cards');

  const dbFile = join(dir, 'board.db');
  const db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.close();

  const store = shape(await stateOf({ dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile }));
  assert.deepEqual(store, files);
});

function mcpPost(port, message, headers = {}) {
  return new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } },
      res => { let body = ''; res.setEncoding('utf8'); res.on('data', c => { body += c; }); res.on('end', () => ok({ status: res.statusCode, body })); });
    req.on('error', no); req.end(JSON.stringify(message));
  });
}
const rpcBody = (result, id) => {
  const line = result.body.split('\n').filter(l => l.startsWith('data: ')).pop();
  return JSON.parse(line ? line.slice(6) : result.body);
};

test('/mcp serves MCP without the board header, and still refuses a foreign Host or Origin', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-mcp-http-'));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [], cards: [] }));
  const board = await startBoard({ port: 0, dir, noBuild: true, noDerive: true, noScribe: true });
  try {
    const init = await mcpPost(board.port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    assert.equal(init.status, 200, 'no X-Board-Request header is needed');
    assert.equal(rpcBody(init).result.serverInfo.name, 'board');
    const list = await mcpPost(board.port, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(list.status, 200);
    assert.deepEqual(rpcBody(list).result.tools.map(t => t.name).sort(), TOOLS.map(t => t.name).sort());
    const foreignOrigin = await mcpPost(board.port, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, { origin: 'https://evil.example' });
    assert.equal(foreignOrigin.status, 403);
    const foreignHost = await mcpPost(board.port, { jsonrpc: '2.0', id: 4, method: 'tools/list' }, { host: 'evil.example:' + board.port });
    assert.equal(foreignHost.status, 403);
  } finally { await board.close(); }
});

test('/api/search finds events in the log, from the files and from the store', async () => {
  const { dir, streams, sessions } = fixture();
  writeFileSync(join(dir, 'events.jsonl'), JSON.stringify({ at: '2026-12-02T10:00:00.000Z', card: 'pr-1', kind: 'note', facts: 'The reviewer asked about the sidebar width' }) + '\n');
  const get = async (opts, q) => {
    const b = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, ...opts });
    try { return await (await fetch(`http://127.0.0.1:${b.port}/api/search?q=${encodeURIComponent(q)}`)).json(); } finally { await b.close(); }
  };
  const files = await get({ dir, streamsDir: streams, sessions }, 'reviewer');
  assert.equal(files.events.length, 1); assert.match(files.events[0].snippet, /reviewer/);
  assert.equal(files.events[0].taskId, 'pr-1');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); db.close();
  const store = await get({ dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile }, 'reviewer');
  assert.equal(store.events.length, 1); assert.match(store.events[0].snippet, /\[reviewer\]|reviewer/);
  assert.equal((await get({ dir, streamsDir: streams, sessions }, 'zzzznothing')).events.length, 0);
});

test('the Now panel opening and closing writes now_last_look, and closing moves the seen anchor', async () => {
  const { dir, streams, sessions } = fixture();
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile });
  const post = open => fetch(`http://127.0.0.1:${board.port}/api/look`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${board.port}`, 'x-board-request': '1' },
    body: JSON.stringify({ open }),
  }).then(r => r.json());
  try {
    const opened = await post(true);
    assert.equal(opened.ok, true); assert.equal(opened.look.open, true, 'opening is stored');
    await new Promise(r => setTimeout(r, 5));
    const closed = await post(false);
    assert.equal(closed.ok, true); assert.equal(closed.look.open, false, 'closing is stored');
    assert.notEqual(closed.look.at, opened.look.at);
    assert.equal(closed.seenAt, closed.look.at, 'closing is the since-line anchor');
  } finally { await board.close(); }
  const check = openDb(dbFile);
  assert.equal(JSON.parse(check.prepare("SELECT value FROM meta WHERE key = 'now_last_look'").get().value).open, false, 'the row survives the panel');
  assert.ok(check.prepare("SELECT value FROM meta WHERE key = 'now_seen_at'").get(), 'and so does the anchor');
  check.close();
});

test('BOARD_NO_SCRIBE=1 turns the in-server scribe loop off', async () => {  const dir = mkdtempSync(join(tmpdir(), 'board-no-scribe-')), before = process.env.BOARD_NO_SCRIBE;
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [], cards: [] }));
  process.env.BOARD_NO_SCRIBE = '1';
  try {
    const board = await startBoard({ port: 0, dir, noBuild: true, noDerive: true });
    try { assert.equal(board.scribe, null); } finally { await board.close(); }
  } finally {
    if (before === undefined) delete process.env.BOARD_NO_SCRIBE; else process.env.BOARD_NO_SCRIBE = before;
  }
});
