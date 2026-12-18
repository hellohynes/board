import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, addEvent } from '../lib/db.mjs';
import { codeFor } from '../lib/cardcodes.mjs';
import { callTool } from '../lib/mcp.mjs';
import { setAgentStatus, workerStatusByCard } from '../lib/workerstatus.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const run = (dir, script, ...args) => spawnSync(process.execPath, [join(ROOT, 'bin', script), ...args], { env: { ...process.env, BOARD_DIR: dir, BOARD_DB: join(dir, 'board.db'), HC_BIN: '/nonexistent/hc' }, encoding: 'utf8' });
const rows = dir => { const db = openDb(join(dir, 'board.db')); try { return db.prepare('SELECT * FROM agent_status ORDER BY name').all(); } finally { db.close(); } };

function seed(cardId = 'decision:2026-12-10/footer') {
  const dir = mkdtempSync(join(tmpdir(), 'board-worker-')), db = openDb(join(dir, 'board.db'));
  db.prepare("INSERT INTO tasks (id, stage_id, title) VALUES (?, 'blocked', 'Footer')").run(cardId);
  const code = codeFor(db, cardId);
  db.close();
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [], cards: [] }));
  return { dir, cardId, code };
}

test('agent-status.mjs links a worker to a card by short code, and a second write updates the same row', () => {
  const { dir, cardId, code } = seed();
  const a = run(dir, 'agent-status.mjs', '--card', code.toLowerCase(), '--agent', 'footer-worker', '--state', 'working', '--note', 'writing   the\nfooter');
  assert.equal(a.status, 0, a.stderr);
  assert.deepEqual(rows(dir).map(r => [r.name, r.card, r.state, r.note]), [['footer-worker', cardId, 'working', 'writing the footer']]);
  const b = run(dir, 'agent-status.mjs', '--card', cardId, '--agent', 'footer-worker', '--state', 'waiting');
  assert.equal(b.status, 0, b.stderr);
  assert.deepEqual(rows(dir).map(r => [r.name, r.state, r.note]), [['footer-worker', 'waiting', null]], 'one row per agent name');
});

test('agent-status.mjs prints usage on bad input and writes nothing for an unknown card code', () => {
  const { dir } = seed();
  const bad = run(dir, 'agent-status.mjs', '--card', 'C-ZZZZ', '--agent', 'w', '--state', 'sleeping');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--state must be one of working, idle, waiting, done[\s\S]*usage: agent-status\.mjs/);
  assert.equal(run(dir, 'agent-status.mjs', '--agent', 'w').status, 2);
  const none = run(dir, 'agent-status.mjs', '--card', 'C-ZZZZ', '--agent', 'w', '--state', 'working');
  assert.equal(none.status, 1);
  assert.match(none.stderr, /no card has the code C-ZZZZ/);
  assert.deepEqual(rows(dir), []);
});

test('state_since moves only when the state changes; last_seen_at moves on every write; the strip data carries the card\'s newest event', () => {
  const { dir, cardId } = seed();
  const db = openDb(join(dir, 'board.db'));
  try {
    const at = m => new Date(Date.UTC(2026, 11, 17, 12, m));
    assert.equal(setAgentStatus(db, { card: cardId, agent: 'w', state: 'working', now: at(0) }).changed, true);
    assert.equal(setAgentStatus(db, { card: cardId, agent: 'w', state: 'working', note: 'still going', now: at(7) }).changed, false);
    const row = db.prepare('SELECT * FROM agent_status WHERE name = ?').get('w');
    assert.equal(row.state_since, at(0).toISOString());
    assert.equal(row.last_seen_at, at(7).toISOString());
    setAgentStatus(db, { card: cardId, agent: 'other', state: 'done', now: at(8) });
    addEvent(db, { at: at(9).toISOString(), kind: 'note', card: cardId, facts: 'First line of the fact' }, 'test');
    addEvent(db, { at: at(10).toISOString(), kind: 'op', card: cardId, facts: 'an operation, not shown' }, 'test');
    const s = workerStatusByCard(db, { now: at(11) });
    assert.deepEqual(Object.keys(s), [cardId]);
    assert.deepEqual(s[cardId].agents.map(a => [a.name, a.state, a.since, a.note]), [['other', 'done', at(8).toISOString(), null], ['w', 'working', at(0).toISOString(), 'still going']]);
    assert.deepEqual(s[cardId].lastEvent, { kind: 'note', facts: 'First line of the fact', at: at(9).toISOString() });
    assert.deepEqual(workerStatusByCard(db, { now: new Date(at(0).getTime() + 25 * 3600 * 1000) }), {}, 'a worker nobody wrote about for a day is not shown');
  } finally { db.close(); }
});

test('the board_agent_status tool takes a card code and refuses a state outside the vocabulary', () => {
  const { dir, cardId, code } = seed();
  const rw = openDb(join(dir, 'board.db'));
  try {
    const call = args => callTool({ db: rw, rw, store: true, dir, sessions: join(dir, 's'), onWrite() {} }, 'board_agent_status', args);
    const ok = call({ card: code, agent: 'mcp-worker', state: 'idle', note: 'between steps' });
    assert.ok(!ok.isError, JSON.stringify(ok));
    assert.deepEqual(workerStatusByCard(rw)[cardId].agents.map(a => [a.name, a.state, a.note]), [['mcp-worker', 'idle', 'between steps']]);
    assert.equal(call({ card: code, agent: 'mcp-worker', state: 'asleep' }).isError, true);
  } finally { rw.close(); }
});

test('the herdr adapter writes only terminals it can match to a card, from a fixture ls file', () => {
  const { dir, cardId } = seed();
  const db = openDb(join(dir, 'board.db'));
  db.prepare("UPDATE tasks SET terminal = 't9' WHERE id = ?").run(cardId);
  db.close();
  const ls = join(dir, 'ls.json');
  writeFileSync(ls, JSON.stringify({ terminals: [
    { address: 't9', agent: 'claude-code', state: 'live', status: 'working', name: 'footer-worker' },
    { address: 't10', agent: 'claude-code', state: 'live', status: 'working' }, // no card
    { address: 't11', agent: 'zsh', state: 'live' }, // a shell: no status
  ] }));
  const r = run(dir, 'adapters/herdr-sync.mjs', '--ls-json', ls);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(rows(dir).map(x => [x.name, x.card, x.state]), [['footer-worker', cardId, 'working']]);
});

test('an outside write reaches the page on the existing state push, and the payload carries the strip data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-worker-srv-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'board', slug: 'board', group: 'Dialpad', name: 'Board' }], cards: [{ id: 'hand-1', stream: 'board', col: 'building', title: 'Hand card', status: 'Working', need: 'n', summary: 's' }] }));
  writeFileSync(join(streams, 'board.md'), '---\ntype: stream\nname: board\nstatus: active\nnext: go\n---\n\n## Now\n');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile });
  let req;
  try {
    const url = p => `http://127.0.0.1:${board.port}${p}`;
    assert.deepEqual((await (await fetch(url('/api/state'))).json()).workerStatus, {});
    const pushed = new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error('no state push with the worker within 6 s')), 6000);
      req = http.get(url('/api/events'), res => {
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', c => { buf += c; for (const m of buf.matchAll(/event: state\ndata: (.*)\n\n/g)) { const p = JSON.parse(m[1]); if (p.workerStatus && p.workerStatus['hand-1']) { clearTimeout(timer); ok(p); } } });
        // the stream is open once headers arrive: write from another process now
        const w = run(dir, 'agent-status.mjs', '--card', 'hand-1', '--agent', 'outside', '--state', 'working', '--note', 'from a script');
        if (w.status !== 0) no(new Error(w.stderr));
      });
      req.on('error', no);
    });
    const p = await pushed;
    assert.deepEqual(p.workerStatus['hand-1'].agents.map(a => [a.name, a.state, a.note]), [['outside', 'working', 'from a script']]);
  } finally { if (req) req.destroy(); await board.close(); }
});
