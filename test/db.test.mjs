import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, openReadOnly, runQuery, searchEvents, searchTasks, stats, DEFAULT_STAGES } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-db-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  mkdirSync(join(dir, 'cards')); mkdirSync(join(dir, 'inbox')); mkdirSync(streams); mkdirSync(sessions);
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }],
    cards: [{ id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', need: 'Pick one', updatedAt: '2026-12-01T10:00:00.000Z', drawer: { changed: 'x' } }],
  }));
  writeFileSync(join(dir, 'cards', 'pr-1.json'), JSON.stringify({
    id: 'pr-1', stream: 'other', col: 'review', status: 'Awaiting review', title: 'PR card', line: 'Waiting for review',
    prs: [{ repo: 'o/r', n: 7, state: 'open' }], updatedAt: '2026-12-02T10:00:00.000Z', drawer: { changed: 'y' },
  }));
  writeFileSync(join(dir, 'cards', 'dec-1.json'), JSON.stringify({
    id: 'dec-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Decision card', updatedAt: '2026-12-02T11:00:00.000Z',
    decision: { items: [{ id: 'q1', title: 'Which one?', type: 'choice' }], open: ['q1'], answered: null }, drawer: {},
  }));
  writeFileSync(join(dir, 'events.jsonl'), [
    { at: '2026-12-02T10:00:00.000Z', card: 'pr-1', kind: 'pr', facts: 'Opened the pull request for the widget' },
    { at: '2026-12-02T11:00:00.000Z', card: 'pr-1', kind: 'note', facts: 'Reviewer asked about error handling' },
  ].map(e => JSON.stringify(e)).join('\n') + '\n');
  writeFileSync(join(dir, 'replies.json'), JSON.stringify({ 'pr-1': [{ who: 'Chief of staff', at: '2026-12-02T12:00:00.000Z', text: 'Handled.' }] }));
  writeFileSync(join(dir, 'archive.json'), JSON.stringify({ version: 1, cards: { 'pr-1': { at: '2026-12-03T09:00:00.000Z', title: 'PR card' } } }));
  writeFileSync(join(dir, 'inbox', 'rec-1.json'), JSON.stringify({ clientId: 'c1', kind: 'comment', cardId: 'pr-1', text: 'Look at this', at: '2026-12-02T12:30:00.000Z', status: 'sent', files: [{ path: '/tmp/shot.png', mime: 'image/png', bytes: 10 }] }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\nnext: keep going\n---\n\n## Now\n- t1: building\n');
  return { dir, streams, sessions };
}
const run = (dir, streams, sessions, db = openDb(':memory:')) => ({ db, counts: importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }) });

test('an older items table gains the E2 columns and the topics tables on open, idempotently', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'board-migrate-')), 'board.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, source_id TEXT NOT NULL, task_id TEXT, stream_id TEXT,
    title TEXT, snippet TEXT, url TEXT, at TEXT, needs_you INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'new',
    rank REAL, payload TEXT, created_at TEXT, updated_at TEXT, UNIQUE(source, source_id));`);
  old.close();
  for (let pass = 0; pass < 2; pass += 1) {
    const db = openDb(file);
    const cols = db.prepare('PRAGMA table_info(items)').all().map(c => c.name);
    for (const c of ['priority', 'raw', 'brief', 'topic_id', 'queued_at']) assert.ok(cols.includes(c), `items.${c} exists`);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'topics'").get());
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'item_topics'").get());
    db.close();
  }
});

test('schema: the default stages are seeded once, with kinds', () => {
  const db = openDb(':memory:');
  const rows = db.prepare('SELECT id, kind FROM stages ORDER BY sort').all();
  assert.equal(rows.length, DEFAULT_STAGES.length);
  assert.deepEqual(rows.map(r => r.kind), DEFAULT_STAGES.map(s => s.kind));
  db.close();
});

test('import: streams, tasks, prs, decisions, events, inbox, replies, archive and attachments land in the store', () => {
  const { dir, streams, sessions } = fixture();
  const { db, counts } = run(dir, streams, sessions);
  const s = stats(db);
  assert.equal(s.streams, 1); assert.equal(s.tasks, 3); assert.equal(s.events, 2); assert.equal(s.inbox, 1); assert.equal(s.replies, 1); assert.equal(s.archive, 1); assert.equal(s.attachments, 1);
  assert.equal(counts.prs, 1); assert.equal(counts.decisions, 1);
  assert.equal(db.prepare("SELECT stage_id FROM tasks WHERE id = 'pr-1'").get().stage_id, 'review');
  assert.equal(db.prepare("SELECT owner FROM tasks WHERE id = 'hand-1'").get().owner, 'you', 'a waiting card is yours');
  assert.equal(db.prepare("SELECT owner FROM tasks WHERE id = 'pr-1'").get().owner, 'reviewer', 'an open PR is the reviewer\'s');
  assert.equal(db.prepare("SELECT owner FROM tasks WHERE id = 'dec-1'").get().owner, 'you', 'an open decision is yours');
  assert.equal(db.prepare("SELECT archived_at FROM tasks WHERE id = 'pr-1'").get().archived_at, '2026-12-03T09:00:00.000Z');
  assert.equal(db.prepare("SELECT next FROM streams WHERE id = 'other'").get().next, 'keep going');
  assert.equal(db.prepare("SELECT DISTINCT stream_id FROM events").get().stream_id, 'other', 'an event with no stream ref takes its card stream');
  db.close();
});

test('import is idempotent: a second run adds no duplicate events or replies', () => {
  const { dir, streams, sessions } = fixture();
  const { db } = run(dir, streams, sessions);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  const s = stats(db);
  assert.equal(s.events, 2); assert.equal(s.replies, 1); assert.equal(s.tasks, 3);
  db.close();
});

test('search: FTS5 finds events and tasks by their text', () => {
  const { dir, streams, sessions } = fixture();
  const { db } = run(dir, streams, sessions);
  assert.equal(searchEvents(db, 'reviewer')[0].task_id, 'pr-1');
  assert.equal(searchTasks(db, 'Decision')[0].id, 'dec-1');
  db.close();
});

test('query: read-only SQL runs, writes are refused, and a read-only connection cannot write', () => {
  const { dir, streams, sessions } = fixture();
  const file = join(dir, 'board.db');
  const w = openDb(file); importBoard(w, { dir, streamsDir: streams, sessionsDir: sessions }); w.close();
  const db = openReadOnly(file);
  assert.equal(runQuery(db, 'SELECT COUNT(*) AS n FROM tasks')[0].n, 3);
  assert.throws(() => runQuery(db, "INSERT INTO archive (task_id) VALUES ('x')"), /only SELECT/);
  assert.throws(() => db.prepare("INSERT INTO archive (task_id) VALUES ('x')").run(), /readonly|read-only|attempt to write/i);
  db.close();
});

test('an older streams table gains area, tier and serves on open, idempotently', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'board-stream-migrate-')), 'board.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE streams (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT, grp TEXT, description TEXT, next TEXT,
    lead_terminal TEXT, updated_at TEXT, source TEXT, data TEXT);`);
  old.exec("INSERT INTO streams (id, name, status) VALUES ('keep', 'Keep me', 'active')");
  old.close();
  for (let pass = 0; pass < 2; pass += 1) {
    const db = openDb(file);
    const cols = db.prepare('PRAGMA table_info(streams)').all().map(c => c.name);
    for (const c of ['area', 'tier', 'serves']) assert.ok(cols.includes(c), `streams.${c} exists`);
    assert.equal(db.prepare("SELECT status FROM streams WHERE id = 'keep'").get().status, 'active', 'existing rows survive');
    db.close();
  }
});
