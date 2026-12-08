import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, migrate } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { dbStreams } from '../lib/dbsource.mjs';
import { buildEfforts, reviewSession, waitingSince, CARRY_OVER_HOURS } from '../lib/efforts.mjs';
import { isReviewCard } from '../lib/review.mjs';

test('window is a stream column, added by an idempotent migration', () => {
  // An old store: a streams table from before window existed.
  const dir = mkdtempSync(join(tmpdir(), 'board-window-')), file = join(dir, 'board.db');
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE streams (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT, grp TEXT, description TEXT, next TEXT, lead_terminal TEXT, updated_at TEXT, source TEXT, data TEXT, area TEXT, tier TEXT, serves TEXT)");
  old.exec("INSERT INTO streams (id, name, status) VALUES ('s1', 'One', 'active')");
  old.close();
  const db = openDb(file);
  const cols = () => db.prepare('PRAGMA table_info(streams)').all().map(c => c.name);
  assert.ok(cols().includes('window'), 'the migration adds window');
  assert.ok(cols().includes('tier') && cols().includes('serves'), 'tier and serves are kept');
  migrate(db); migrate(db); // idempotent: running it again changes nothing
  assert.equal(cols().filter(n => n === 'window').length, 1);
  db.prepare("UPDATE streams SET window = 'today' WHERE id = 's1'").run();
  assert.equal(dbStreams(db).find(s => s.id === 's1').window, 'today', 'the streams payload carries the window');
  db.close();
  // Opening the same file again keeps the value.
  const again = openDb(file);
  assert.equal(again.prepare("SELECT window FROM streams WHERE id = 's1'").get().window, 'today');
  again.close();
});

test('an import never clears a window the store already has', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-window-import-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 's1', name: 'One', group: 'Dialpad', window: 'live' }], cards: [] }));
  const db = openDb(join(dir, 'board.db'));
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  assert.equal(dbStreams(db).find(s => s.id === 's1').window, 'live');
  // The file no longer says it: the stored value stays.
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 's1', name: 'One', group: 'Dialpad' }], cards: [] }));
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  assert.equal(dbStreams(db).find(s => s.id === 's1').window, 'live');
  db.close();
});

// One waiting decision card, its decision last changed `hoursAgo` before now.
function effortWithCard(db, { window, hoursAgo, review = false, id = 'c1', stream = 's1' }) {
  db.prepare('INSERT INTO streams (id, name, status, window) VALUES (?, ?, ?, ?)').run(stream, stream, 'active', window);
  const at = new Date(Date.now() - hoursAgo * 3600e3).toISOString();
  const decision = { items: [{ id: 'q1', title: review ? 'Try the prototype?' : 'Which one?' }], questionIds: ['q1'], updatedAt: at };
  db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, status, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, stream, 'waiting', 'A card', 'Awaiting you', at, JSON.stringify({ id, title: 'A card', decision }));
}

test('a today card waiting more than 24 hours is carried over', () => {
  const now = new Date();
  assert.equal(CARRY_OVER_HOURS, 24);
  const db = openDb(':memory:');
  effortWithCard(db, { window: 'today', hoursAgo: 25 });
  const e = buildEfforts(db, { now })[0];
  assert.equal(e.window, 'today');
  assert.equal(e.carriedOver, true);
  assert.equal(e.tasks[0].carriedOver, true);
  assert.ok(e.tasks[0].waitingSince);
  db.close();

  const fresh = openDb(':memory:');
  effortWithCard(fresh, { window: 'today', hoursAgo: 23 });
  assert.equal(buildEfforts(fresh, { now })[0].carriedOver, false, 'under 24 hours is not carried over');
  fresh.close();

  const live = openDb(':memory:');
  effortWithCard(live, { window: 'live', hoursAgo: 25 });
  assert.equal(buildEfforts(live, { now })[0].carriedOver, false, 'only a today effort carries over');
  live.close();
});

test('waiting since is the earliest stable timestamp, so a later edit never resets it', () => {
  const t = (s) => Date.parse(s);
  assert.equal(waitingSince({ decision: { updatedAt: '2026-12-01T00:00:00Z' }, updatedAt: '2026-12-05T00:00:00Z' }, '2026-12-03T00:00:00Z'), t('2026-12-01T00:00:00Z'));
  assert.equal(waitingSince({ updatedAt: '2026-12-05T00:00:00Z' }, '2026-12-03T00:00:00Z'), t('2026-12-03T00:00:00Z'));
  assert.equal(waitingSince({}), null);
});

test('the review rule: an explicit field wins, else title and questions are read as a heuristic', () => {
  assert.equal(isReviewCard({ title: 'Try the prototype' }), true);
  assert.equal(isReviewCard({ title: 'Review the settings screens' }), true);
  assert.equal(isReviewCard({ title: 'Visual check of the invoice layout' }), true);
  assert.equal(isReviewCard({ title: 'Decision needed', decision: { items: [{ id: 'q', title: 'Try the new build?' }] } }), true);
  assert.equal(isReviewCard({ title: 'Build the importer' }), false, 'plain build work is not a review');
  assert.equal(isReviewCard({ title: 'Merge PR #12' }), false);
  assert.equal(isReviewCard({ title: 'Try the prototype', review: false }), false, 'the explicit field wins');
  assert.equal(isReviewCard({ title: 'Anything', review: true }), true);
});

test('the review session: today review cards not carried over, plus later ones, never paused', () => {
  const card = (id, o = {}) => ({ id, title: id, review: true, carriedOver: false, waitingSince: '2026-12-07T00:00:00Z', ...o });
  const efforts = [
    { id: 'a', name: 'A', window: 'today', rank: 0, tasks: [card('a1'), card('a2', { carriedOver: true }), card('a3', { review: false })] },
    { id: 'b', name: 'B', window: 'live', rank: 1, tasks: [card('b1', { waitingSince: '2026-12-06T00:00:00Z' })] },
    { id: 'c', name: 'C', window: 'paused', rank: 2, tasks: [card('c1')] },
    { id: 'd', name: 'D', window: null, rank: 3, tasks: [card('d1')] },
  ];
  assert.deepEqual(reviewSession(efforts).map(r => r.cardId), ['a1', 'b1', 'd1']);
  assert.deepEqual(reviewSession(efforts).map(r => r.rank), [0, 1, 2]);
  assert.deepEqual(reviewSession([]), []);
});
