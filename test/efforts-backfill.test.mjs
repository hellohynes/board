import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { applyBackfill, planBackfill, renderReport } from '../lib/effortbackfill.mjs';

// Three streams (board among them), one card placed by its stream, one by a shared PR, one by nothing, one archived and unplaceable.
function store(file = ':memory:') {
  const db = openDb(file);
  for (const [id, name] of [['board', 'Board'], ['tooltip', 'Tooltip'], ['lint', 'Lint']]) db.prepare("INSERT INTO streams (id, name, status) VALUES (?, ?, 'active')").run(id, name);
  const t = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, updated_at, archived_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)');
  t.run('a', 'tooltip', 'building', 'Tooltip card', '2026-12-10T10:00:00.000Z', null, '{}');
  t.run('b', null, 'review', 'A PR card', '2026-12-10T11:00:00.000Z', null, JSON.stringify({ stream: 'other' }));
  t.run('c', null, 'waiting', 'Nobody knows | where', '2026-12-10T12:00:00.000Z', null, '{}');
  t.run('d', null, 'done', 'Old and archived', '2026-11-01T12:00:00.000Z', '2026-11-02T00:00:00.000Z', '{}');
  db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)').run('a', 'o/r', 5, 'open');
  db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)').run('b', 'o/r', 5, 'open');
  return db;
}
const when = new Date('2026-12-11T12:00:00.000Z');

test('the plan promotes every stream, links by method and lists only live unplaced cards', () => {
  const db = store();
  const plan = planBackfill(db, { now: when });
  assert.deepEqual(plan.efforts.map(e => [e.id, e.stream_id, e.title]), [['board', 'board', 'Board'], ['lint', 'lint', 'Lint'], ['tooltip', 'tooltip', 'Tooltip']]);
  assert.deepEqual(plan.links.map(l => [l.taskId, l.effortId, l.method]), [['a', 'tooltip', 'stream'], ['b', 'tooltip', 'pr']]);
  assert.deepEqual(plan.unplaced.map(u => [u.id, u.column]), [['c', 'Waiting on you']], 'the archived card is counted, not listed');
  assert.equal(plan.hidden.archived, 1);
  assert.match(renderReport(plan), /\| c \| Nobody knows \\\| where \| Waiting on you \| 2026-12-10T12:00:00.000Z \|/, 'a pipe in a title cannot break the table');
  db.close();
});

test('a dry plan writes nothing', () => {
  const db = store();
  planBackfill(db, { now: when });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM efforts').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks WHERE effort_id IS NOT NULL').get().n, 0);
  db.close();
});

test('apply creates the efforts, the links and the tracking effort, and a second apply changes nothing', () => {
  const db = store();
  const first = applyBackfill(db, planBackfill(db, { now: when }), { now: when });
  assert.deepEqual(first, { efforts: 3, tracker: 10, linked: 2 });
  assert.deepEqual(db.prepare('SELECT id, effort_id FROM tasks WHERE effort_id IS NOT NULL ORDER BY id').all().map(r => [r.id, r.effort_id]), [['a', 'tooltip'], ['b', 'tooltip']]);
  const subs = db.prepare("SELECT id, status, parent_id, stream_id FROM efforts WHERE parent_id = 'board-rebuild' ORDER BY id").all();
  assert.equal(subs.length, 9);
  assert.deepEqual(subs.map(s => s.status).slice(0, 3), ['done', 'active', 'planned']);
  assert.ok(subs.every(s => s.stream_id === 'board'));
  const events = db.prepare("SELECT facts FROM events WHERE source = 'efforts-backfill'").all();
  assert.equal(events.length, 3, 'one event per bulk change');

  const before = db.prepare('SELECT COUNT(*) n FROM efforts').get().n;
  const again = applyBackfill(db, planBackfill(db, { now: new Date('2026-12-12T12:00:00.000Z') }), { now: new Date('2026-12-12T12:00:00.000Z') });
  assert.deepEqual(again, { efforts: 0, tracker: 0, linked: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM efforts').get().n, before, 'no duplicate efforts');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE source = 'efforts-backfill'").get().n, 3, 'no second set of events');
  db.close();
});

test('apply never overwrites a link a person set, and never touches a tracker status that moved on', () => {
  const db = store();
  applyBackfill(db, planBackfill(db, { now: when }), { now: when });
  db.prepare("UPDATE tasks SET effort_id = 'lint' WHERE id = 'a'").run();
  db.prepare("UPDATE efforts SET status = 'done' WHERE id = 'board-rebuild-2'").run();
  applyBackfill(db, planBackfill(db, { now: when }), { now: when });
  assert.equal(db.prepare("SELECT effort_id FROM tasks WHERE id = 'a'").get().effort_id, 'lint');
  assert.equal(db.prepare("SELECT status FROM efforts WHERE id = 'board-rebuild-2'").get().status, 'done');
  db.close();
});

test('the command is a dry run by default: it reads the store, writes the report and leaves the store alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'backfill-')), file = join(dir, 'board.db'), out = join(dir, 'report.md');
  store(file).close();
  execFileSync('node', ['bin/efforts-backfill.mjs', '--db', file, '--out', out], { stdio: 'pipe' });
  assert.match(readFileSync(out, 'utf8'), /Unplaced live cards/);
  const db = openDb(file);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM efforts').get().n, 0);
  db.close();
  execFileSync('node', ['bin/efforts-backfill.mjs', '--apply', '--db', file], { stdio: 'pipe' });
  const after = openDb(file);
  assert.equal(after.prepare("SELECT effort_id FROM tasks WHERE id = 'b'").get().effort_id, 'tooltip');
  after.close();
});
