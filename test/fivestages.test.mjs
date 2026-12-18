import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, DEFAULT_STAGES } from '../lib/db.mjs';
import { migrateStages } from '../lib/stagemigration.mjs';
import { runDoneArchive, doneArchiveDue } from '../lib/donearchive.mjs';
import { applyColumns } from '../lib/placement.mjs';

const OLD = ['idle', 'building', 'responding', 'chief', 'local-review', 'needs', 'waiting', 'ready', 'blocked', 'review', 'done'];

// A store as it was before the five stages: the eleven old stage rows, a card on each, and the page's cached columns.
function oldStore(file) {
  const db = openDb(file);
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec("DELETE FROM meta WHERE key = 'stages_five'");
  const ins = db.prepare('INSERT OR IGNORE INTO stages (id, name, kind, sort, color, builtin) VALUES (?, ?, ?, ?, ?, 1)');
  OLD.forEach((id, i) => ins.run(id, id, id === 'local-review' || id === 'chief' ? 'review' : id, 100 + i, 'bold'));
  const task = db.prepare("INSERT INTO tasks (id, stream_id, stage_id, title) VALUES (?, 'chat', ?, ?)");
  const cols = db.prepare("INSERT INTO card_cols (task_id, col, since) VALUES (?, ?, '2026-12-01T00:00:00.000Z')");
  for (const id of OLD) { task.run('c-' + id, id, 'Card ' + id); cols.run('c-' + id, id); }
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

test('the stage migration loses no card, re-maps every column, takes a backup of a file store, and a second run changes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-five-')), file = join(dir, 'board.db');
  const db = oldStore(file);
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  const before = count();
  const first = migrateStages(db, DEFAULT_STAGES);
  assert.equal(first.migrated, true);
  assert.ok(first.backup && readdirSync(join(dir, 'backups')).length >= 1, 'a copy of the file was made first');
  assert.equal(count(), before);
  assert.deepEqual(db.prepare('SELECT id FROM stages ORDER BY sort').all().map(r => r.id), ['todo', 'progress', 'blocked', 'review', 'done']);
  const stage = id => db.prepare('SELECT stage_id AS s FROM tasks WHERE id = ?').get('c-' + id).s;
  assert.deepEqual(['idle', 'building', 'responding', 'chief', 'local-review', 'needs', 'waiting', 'ready', 'blocked', 'review', 'done'].map(stage),
    ['todo', 'progress', 'progress', 'progress', 'progress', 'progress', 'blocked', 'review', 'blocked', 'review', 'done']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM card_cols WHERE col NOT IN ('todo','progress','blocked','review','done')").get().n, 0);

  const snap = JSON.stringify(db.prepare('SELECT id, stage_id FROM tasks ORDER BY id').all());
  const second = migrateStages(db, DEFAULT_STAGES);
  assert.equal(second.migrated, false);
  assert.equal(JSON.stringify(db.prepare('SELECT id, stage_id FROM tasks ORDER BY id').all()), snap);
  db.close();
});

test('a card waiting on the user lands in Blocked with the label Needs decision', () => {
  const [c] = applyColumns([{ id: 'q', col: 'waiting', status: 'Awaiting you', title: 'Pick one', need: 'a choice' }], { live: { terminals: [], prs: [] } });
  assert.equal(c.col, 'blocked');
  assert.equal(c.status, 'Needs decision');
});

test('Done auto-archive archives a card that has been Done longer than the setting and keeps a fresh one; a second run does nothing', () => {
  const db = openDb(':memory:');
  const now = new Date('2026-12-18T12:00:00.000Z');
  const task = db.prepare("INSERT INTO tasks (id, stage_id, title) VALUES (?, 'done', ?)");
  const cols = db.prepare("INSERT INTO card_cols (task_id, col, since) VALUES (?, 'done', ?)");
  task.run('old', 'Old done'); cols.run('old', '2026-12-10T12:00:00.000Z');
  task.run('fresh', 'Fresh done'); cols.run('fresh', '2026-12-18T11:00:00.000Z');
  assert.deepEqual(doneArchiveDue(db, { now }).map(r => r.id), ['old']);
  const run = runDoneArchive(db, { now });
  assert.equal(run.setting, '24h');
  assert.deepEqual(run.archived.map(r => r.id), ['old']);
  assert.ok(db.prepare("SELECT archived_at FROM tasks WHERE id = 'old'").get().archived_at);
  assert.equal(db.prepare("SELECT archived_at FROM tasks WHERE id = 'fresh'").get().archived_at, null);
  assert.deepEqual(runDoneArchive(db, { now }).archived, []);
  assert.equal(runDoneArchive(db, { now, setting: 'never' }).archived.length, 0);
  db.close();
});
