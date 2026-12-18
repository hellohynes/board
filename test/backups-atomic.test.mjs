import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { backupDb, backupIfDue, rotateBackups, listBackups } from '../lib/backup.mjs';
import { writeFileAtomic } from '../lib/atomic.mjs';
import { runOp, runBatch } from '../lib/ops.mjs';
import { startBoard } from '../server.mjs';

const tmp = p => mkdtempSync(join(tmpdir(), p));
const day = n => new Date(Date.UTC(2026, 11, 17, 12) - n * 86400e3);
const names = dir => readdirSync(dir).sort();

test('rotation removes the board\'s own copies older than 14 days, keeps the newest 3 whatever their age, and never touches a copy named by hand', () => {
  const dir = tmp('rot-'), now = day(0), file = join(dir, 'x.db');
  openDb(file).close();
  for (const age of [0, 1, 13, 15, 20, 40]) backupDb(file, dir, day(age));
  writeFileSync(join(dir, 'board-pre-ideas-20261201.db'), 'hand copy'); writeFileSync(join(dir, 'claude.json.before'), '{}');
  assert.deepEqual(rotateBackups(dir, { now }).sort(), ['board-20261107T120000000Z.db', 'board-20261127T120000000Z.db', 'board-20261202T120000000Z.db']); // 15, 20 and 40 days old
  assert.deepEqual(listBackups(dir).map(b => b.name.slice(6, 14)), ['20261217', '20261216', '20261204']); // 0, 1 and 13 days old stay
  assert.ok(names(dir).includes('board-pre-ideas-20261201.db') && names(dir).includes('claude.json.before'));
  // only 3 copies left, all old: the newest 3 stay
  const old = tmp('rot-old-'); const f2 = join(old, 'x.db'); openDb(f2).close();
  for (const age of [30, 31, 32, 33]) backupDb(f2, old, day(age));
  assert.equal(rotateBackups(old, { now }).length, 1); assert.equal(listBackups(old).length, 3);
});

test('a copy is taken only when none under the minimum age exists, then rotation runs', () => {
  const dir = tmp('due-'), file = join(dir, 'board.db'), bdir = join(dir, 'backups');
  openDb(file).close();
  const first = backupIfDue(file, bdir, { now: day(0) });
  assert.ok(first.file);
  assert.equal(backupIfDue(file, bdir, { now: new Date(day(0).getTime() + 3600e3) }).skipped, true, 'one hour later: still recent');
  const next = backupIfDue(file, bdir, { now: new Date(day(0).getTime() + 24 * 3600e3) });
  assert.ok(next.file, 'a day later: due');
});

function fileStore() {
  const dir = tmp('bulk-'), file = join(dir, 'board.db'), db = openDb(file);
  for (const [id, t] of [['town', 'Town'], ['board', 'Board']]) db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES (?, ?, '2026-12-01', 'test', 'open', '2026-12-01')").run(id, t);
  db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES ('a', 'town', 'idle', 'A', 'test', '{}', 'todo', '2026-12-10')").run();
  return { dir, file, db };
}

test('an operation that rewrites many rows takes a restore point first (one per 30 minutes); a failed copy stops it with nothing written; a plain operation takes none', () => {
  const { dir, db } = fileStore(), bdir = join(dir, 'backups');
  const human = (op, args, now) => runOp(db, { op, args, actorKind: 'human', actor: 'user', now });
  assert.equal(human('rename_effort', { effort: 'board', title: 'Board app' }).ok, true);
  assert.equal(existsSync(bdir), false, 'a rename is not a bulk operation');
  const merged = human('merge_efforts', { effort: 'board', into: 'town' }, new Date());
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.equal(listBackups(bdir).length, 1);
  assert.equal(human('archive_effort', { effort: 'town', confirm: true }, new Date()).ok, true);
  assert.equal(listBackups(bdir).length, 1, 'the second operation shares the first one\'s restore point');
  const back = openDb(listBackups(bdir)[0].file);
  assert.equal(back.prepare("SELECT state FROM efforts WHERE id = 'town'").get().state, 'open', 'the copy is from before the operation');
  back.close();
});

test('a batch takes a restore point, and when no copy can be made the batch is refused and changes nothing', () => {
  const { dir, db } = fileStore();
  writeFileSync(join(dir, 'backups'), 'a file where the folder should be'); // the copy cannot be made
  const r = runBatch(db, { ops: [{ op: 'rename_effort', args: { effort: 'town', title: 'Town 2' } }], actorKind: 'human', actor: 'user' });
  assert.equal(r.ok, false); assert.equal(r.code, 'backup_failed'); assert.match(r.error, /nothing was changed/);
  assert.equal(db.prepare("SELECT title FROM efforts WHERE id = 'town'").get().title, 'Town');
  const mem = openDb(':memory:'); mem.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES ('t', 'T', '2026-12-01', 'test', 'open', '2026-12-01')").run();
  assert.equal(runBatch(mem, { ops: [{ op: 'rename_effort', args: { effort: 't', title: 'T2' } }], actorKind: 'human', actor: 'user' }).ok, true, 'an in-memory store has no file to copy');
});

test('writeFileAtomic replaces the file whole, leaves no temp file, and a failed write leaves the old file and no temp', () => {
  const dir = tmp('atomic-'), f = join(dir, 'state.json');
  writeFileAtomic(f, 'one'); writeFileAtomic(f, 'two');
  assert.equal(readFileSync(f, 'utf8'), 'two'); assert.deepEqual(names(dir), ['state.json']);
  assert.throws(() => writeFileAtomic(join(dir, 'missing', 'x.json'), 'x'));
  mkdirSync(join(dir, 'asdir')); // a rename of a file over a folder fails
  assert.throws(() => writeFileAtomic(join(dir, 'asdir'), 'x'));
  assert.deepEqual(names(dir), ['asdir', 'state.json']);
});

test('the server takes the daily copy shortly after start, not again on a restart the same day, and rotates', async () => {
  const dir = tmp('daily-'), sessions = join(dir, 's'), streams = join(dir, 'st'); mkdirSync(sessions); mkdirSync(streams);
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T09:00:00.000Z', streams: [], cards: [] }));
  const dbFile = join(dir, 'board.db'); openDb(dbFile).close();
  const start = () => startBoard({ port: 0, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile, noDerive: true, noBuild: true, noScribe: true, backupDelayMs: 50 });
  const waitFor = async fn => { for (let i = 0; i < 60 && !fn(); i += 1) await new Promise(ok => setTimeout(ok, 50)); };
  let board = await start();
  try { await waitFor(() => listBackups(join(dir, 'backups')).length === 1); assert.equal(listBackups(join(dir, 'backups')).length, 1); } finally { await board.close(); }
  board = await start();
  try { await new Promise(ok => setTimeout(ok, 400)); assert.equal(listBackups(join(dir, 'backups')).length, 1, 'a restart the same day makes no second copy'); } finally { await board.close(); }
});
