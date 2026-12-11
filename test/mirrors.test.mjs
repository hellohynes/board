import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { flushMirrors, touchAll } from '../lib/mirrors.mjs';
import { ingestDecisionFolders, recordSend } from '../lib/decisiondocs.mjs';
import { writeLiveCache, readLiveCache } from '../lib/livecache.mjs';
import { gatherContext } from '../lib/scribe.mjs';
import { startBoard } from '../server.mjs';
import { ingestStreamFiles } from '../lib/streamingest.mjs';
import { validateBoard } from '../lib/validate.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATE = '2026-12-02', CARD = `decision:${DATE}/dec-a`;
const readJson = f => JSON.parse(readFileSync(f, 'utf8'));
const DJ = { title: 'A decision', summary: 'Pick', decisions: [{ id: 'q1', title: 'Which?', type: 'choice', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }] };

// A board folder seeded once from files (the one-time import), then used as a store: the files in it are copies from then on.
function store() {
  const dir = mkdtempSync(join(tmpdir(), 'board-mirror-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  mkdirSync(join(sessions, DATE, 'decisions', 'dec-a'), { recursive: true }); mkdirSync(streams);
  writeFileSync(join(sessions, DATE, 'decisions', 'dec-a', 'decisions.json'), JSON.stringify(DJ));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', group: 'Dialpad', name: 'Other' }], cards: [{ id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', updatedAt: '2026-12-01T10:00:00.000Z' }] }));
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  flushMirrors(db, { dir });
  return { dir, sessions, streams, dbFile, db, decDir: join(sessions, DATE, 'decisions', 'dec-a') };
}
const env = s => ({ ...process.env, BOARD_DIR: s.dir, BOARD_DB: s.dbFile, BOARD_SESSIONS: s.sessions });
const run = (script, args, s, input) => spawnSync(process.execPath, [join(ROOT, 'bin', script), ...args], { env: env(s), encoding: 'utf8', input });

test('event.mjs and reply.mjs with no server write the database first and the copies follow', () => {
  const s = store();
  const e = run('event.mjs', ['hand-1', 'note', 'Reviewer asked about the sidebar'], s);
  assert.equal(e.status, 0, e.stderr);
  const r = run('reply.mjs', ['hand-1', 'Handled.'], s);
  assert.equal(r.status, 0, r.stderr);
  const db = openDb(s.dbFile);
  assert.equal(db.prepare("SELECT facts FROM events WHERE task_id = 'hand-1'").get().facts, 'Reviewer asked about the sidebar');
  assert.equal(db.prepare("SELECT text FROM replies WHERE task_id = 'hand-1'").get().text, 'Handled.');
  db.close();
  assert.match(readFileSync(join(s.dir, 'events.jsonl'), 'utf8'), /Reviewer asked about the sidebar/);
  const copy = readJson(join(s.dir, 'replies.json'));
  assert.equal((copy.replies || copy)['hand-1'][0].text, 'Handled.');
});

test('a follow-up round goes to the database first, then decisions.json and decisions.prev.json', () => {
  const s = store();
  const before = readFileSync(join(s.decDir, 'decisions.json'), 'utf8');
  const out = run('ask.mjs', [CARD, '--questions', '-', '--summary', '**Round two.**\n- **Why:** a follow-up'], s, JSON.stringify([{ id: 'q2', title: 'And then?', question: 'And then?', type: 'choice', options: [{ id: 'x', label: 'X' }, { id: 'z', label: 'Z' }] }]));
  assert.equal(out.status, 0, out.stderr);
  const db = openDb(s.dbFile), row = db.prepare('SELECT doc, prev FROM decision_docs WHERE task_id = ?').get(CARD);
  db.close();
  assert.deepEqual(JSON.parse(row.doc).decisions.map(d => d.id), ['q1', 'q2']);
  assert.equal(JSON.parse(row.prev).decisions.length, 1, 'the database kept the file before the round');
  assert.deepEqual(readJson(join(s.decDir, 'decisions.json')).decisions.map(d => d.id), ['q1', 'q2']);
  assert.equal(readFileSync(join(s.decDir, 'decisions.prev.json'), 'utf8').trim(), before.trim(), 'decisions.prev.json is the file as it was');
});

test('a decision folder an outside tool writes becomes a card once; an outside edit is taken as input and keeps the stored answers', () => {
  const s = store();
  const folder = join(s.sessions, DATE, 'decisions', 'dec-b');
  mkdirSync(folder);
  writeFileSync(join(folder, 'decisions.json'), JSON.stringify({ ...DJ, title: 'B decision' }));
  assert.equal(ingestDecisionFolders(s.db, s.sessions).added, 1);
  assert.equal(ingestDecisionFolders(s.db, s.sessions).added, 0, 'the second pass finds nothing new');
  assert.equal(s.db.prepare("SELECT title FROM tasks WHERE id = ?").get(`decision:${DATE}/dec-b`).title, 'B decision');

  recordSend(s.db, CARD, { recordId: 'rec-1', at: '2026-12-02T10:00:00.000Z', key: 'k', answers: [{ id: 'q1', option: 'a' }], delivery: { status: 'sent' } });
  flushMirrors(s.db, { dir: s.dir });
  writeFileSync(join(s.decDir, 'decisions.json'), JSON.stringify({ ...DJ, decisions: [...DJ.decisions, { id: 'q9', title: 'Added by hand', type: 'choice', options: [{ id: 'y', label: 'Y' }] }] }));
  const again = ingestDecisionFolders(s.db, s.sessions);
  assert.equal(again.changed, 1);
  const row = s.db.prepare('SELECT doc, sends FROM decision_docs WHERE task_id = ?').get(CARD);
  assert.deepEqual(JSON.parse(row.doc).decisions.map(d => d.id), ['q1', 'q9'], 'the outside edit is the new input');
  assert.equal(JSON.parse(row.sends)[0].recordId, 'rec-1', 'the answer already in the database is kept');
  flushMirrors(s.db, { dir: s.dir });
  assert.equal(readJson(join(s.decDir, 'board-answers.json')).sends[0].recordId, 'rec-1', 'and the copy is regenerated with it');
  assert.equal(ingestDecisionFolders(s.db, s.sessions).changed, 0, 'the file the mirror wrote is not read back as a change');
});

test('flushing twice writes nothing the second time, and nothing it does not know is ever deleted', () => {
  const s = store();
  mkdirSync(join(s.dir, 'cards'), { recursive: true });
  writeFileSync(join(s.dir, 'cards', 'mine.txt'), 'keep');
  writeFileSync(join(s.dir, 'cards', 'old-card.json'), '{"id":"old-card"}');
  touchAll(s.db);
  const first = flushMirrors(s.db, { dir: s.dir, force: true });
  assert.ok(first.written.length > 0);
  const second = flushMirrors(s.db, { dir: s.dir });
  assert.deepEqual(second.written, []);
  s.db.exec("UPDATE tasks SET title = title");
  assert.deepEqual(flushMirrors(s.db, { dir: s.dir }).written, [], 'a write that changes no content rewrites no file');
  assert.equal(readFileSync(join(s.dir, 'cards', 'mine.txt'), 'utf8'), 'keep');
  assert.ok(existsSync(join(s.dir, 'cards', 'old-card.json')), 'a file for a card the store does not have stays');
});

test('a hand edit to a copy is not picked up: the board serves the database and rewrites the file', async () => {
  const s = store();
  s.db.close();
  const board = JSON.parse(readFileSync(join(s.dir, 'board.json'), 'utf8'));
  board.cards.push({ id: 'sneaky', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Added by hand', updatedAt: '2026-12-01T10:00:00.000Z' });
  board.cards = board.cards.filter(c => c.id !== 'hand-1');
  writeFileSync(join(s.dir, 'board.json'), JSON.stringify(board));
  const b = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir: s.dir, sessions: s.sessions, streamsDir: s.streams });
  try {
    const st = await fetch(`http://127.0.0.1:${b.port}/api/state`).then(r => r.json());
    const ids = st.board.cards.map(c => c.id);
    assert.ok(ids.includes('hand-1'), 'the card the database has is still there');
    assert.ok(!ids.includes('sneaky'), 'the card only the hand-edited copy has is not');
    assert.deepEqual(readJson(join(s.dir, 'board.json')).cards.map(c => c.id), ['hand-1'], 'the copy is the database again');
  } finally { await b.close(); }
});

test('an answer is in the database and in board-answers.json before it is typed into the terminal', async () => {
  const s = store();
  s.db.close();
  const bin = mkdtempSync(join(tmpdir(), 'board-hc-')), seen = join(bin, 'seen.json');
  writeFileSync(join(bin, 'hc'), `#!/bin/sh\nif [ "$1" = get ]; then echo '{"state":"live"}'; fi\nif [ "$1" = send ]; then cp "${join(s.decDir, 'board-answers.json')}" "${seen}"; fi\n`);
  chmodSync(join(bin, 'hc'), 0o755);
  const old = process.env.HC_BIN; process.env.HC_BIN = join(bin, 'hc');
  const b = await startBoard({ port: 0, chief: 'tchief', adaChief: 'tada', noBuild: true, noDerive: true, noScribe: true, dir: s.dir, sessions: s.sessions, streamsDir: s.streams });
  try {
    const base = `http://127.0.0.1:${b.port}`;
    const res = await fetch(base + '/api/answer', { method: 'POST', headers: { origin: base, 'x-board-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'send-mirror-1', cardId: CARD, answers: [{ id: 'q1', option: 'a' }] }) }).then(r => r.json());
    assert.equal(res.ok, true, res.error);
    const typed = readJson(seen);
    assert.equal(typed.sends[0].recordId, res.record.id, 'the file the agent reads already had the send when it was typed');
    assert.equal(typed.sends[0].delivery.status, 'pending');
    const db = openDb(s.dbFile);
    assert.equal(JSON.parse(db.prepare('SELECT sends FROM decision_docs WHERE task_id = ?').get(CARD).sends)[0].delivery.status, 'sent', 'the database has the delivery result');
    db.close();
    assert.equal(readJson(join(s.decDir, 'board-answers.json')).sends[0].delivery.status, 'sent', 'and the copy follows it');
  } finally {
    await b.close();
    if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old;
  }
});

test('live state is a cache row in store mode: the scribe reads it there and no live.json is written', async () => {
  const s = store();
  writeLiveCache(s.db, { prs: { 'o/r#7': { state: 'open' } }, jira: {}, agents: {} });
  assert.equal(gatherContext({ dir: s.dir, streamsDir: s.streams, db: s.db }).live.prs['o/r#7'].state, 'open');
  assert.equal(readLiveCache(s.db).prs['o/r#7'].state, 'open');
  s.db.close();
  const b = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir: s.dir, sessions: s.sessions, streamsDir: s.streams });
  try { assert.equal(existsSync(join(s.dir, 'live.json')), false, 'the server wrote the table, not the file'); } finally { await b.close(); }
  const db = openDb(s.dbFile);
  assert.ok(readLiveCache(db).sources, 'the server stored its derived state');
  db.close();
  assert.ok(!readdirSync(s.dir).includes('live.json'));
});

test('a reply written by bin/reply.mjs while the server runs shows up in the board without a restart', async () => {
  const s = store();
  s.db.close();
  const b = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir: s.dir, sessions: s.sessions, streamsDir: s.streams });
  try {
    const r = run('reply.mjs', ['hand-1', 'Seen from another process.'], s);
    assert.equal(r.status, 0, r.stderr);
    let seen = false;
    for (let i = 0; i < 30 && !seen; i += 1) {
      await new Promise(ok => setTimeout(ok, 200));
      seen = JSON.stringify(await fetch(`http://127.0.0.1:${b.port}/api/state`).then(x => x.json())).includes('Seen from another process.');
    }
    assert.ok(seen, 'the server noticed the write made by the other process');
  } finally { await b.close(); }
});

test('board.json keeps its schema when a listed stream gains stream-file fields and another stream has no group', () => {
  const s = store();
  writeFileSync(join(s.streams, 'other.md'), '---\nname: other\ndescription: A stream\ntype: stream\nproject: board\ndate: 2026-12-11\nstatus: active\nnext: Do it\n---\n\n## Where it stands\nBuilding.\n');
  ingestStreamFiles(s.db, { streamsDir: s.streams });
  s.db.prepare("INSERT INTO streams (id, name, source, data) VALUES ('nogroup', 'nogroup', 'board.json', ?)").run(JSON.stringify({ id: 'nogroup', name: 'nogroup' }));
  touchAll(s.db); flushMirrors(s.db, { dir: s.dir });
  const board = readJson(join(s.dir, 'board.json'));
  assert.ok(board.streams.some(x => x.id === 'nogroup' && x.group === 'Dialpad'));
  assert.deepEqual(validateBoard(board).filter(e => e.startsWith('$.streams')), []); // the fixture's own hand card is not what this checks
});
