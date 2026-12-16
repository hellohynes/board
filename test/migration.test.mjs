import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { runMigration } from '../lib/migration.mjs';
import { runOp } from '../lib/ops.mjs';

// Streams that are active, paused and done; the town's loose cards (no effort); a card and the decision it restates.
function seed() {
  const db = openDb(':memory:');
  for (const [id, status] of [['board', 'active'], ['sleepy', 'paused'], ['finished', 'done']]) {
    db.prepare("INSERT INTO streams (id, name, status, updated_at, source) VALUES (?, ?, ?, '2026-12-01', 'test')").run(id, id, status);
    db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source, state, state_at) VALUES (?, ?, ?, '2026-12-01', 'test', 'open', '2026-12-01')").run(id, id, id[0].toUpperCase() + id.slice(1));
  }
  const item = (id, effort, kind, title = id) => db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES (?, ?, 'idle', ?, 'test', '{}', ?, '2026-12-10')").run(id, effort, title, kind);
  item('town-build', null, 'todo'); item('board-skin-phase1', null, 'todo'); item('decision:2026-12-13/board-skin-phase1', null, 'decision'); item('board', null, 'todo');
  item('work', 'board', 'todo');
  return db;
}

test('the migration makes town its own top-level effort, parks paused streams and closes done ones, and a second run changes nothing', () => {
  const db = seed();
  const r = runMigration(db);
  assert.equal(r.ok, true, JSON.stringify(r.checks.filter(c => !c.ok)));
  const town = db.prepare("SELECT * FROM efforts WHERE id = 'town'").get();
  assert.equal(town.parent_id, null, 'town is not a section of the board');
  assert.equal(town.state, 'open');
  assert.equal(town.area, 'dialpad');
  const on = id => db.prepare('SELECT effort_id FROM tasks WHERE id = ?').get(id).effort_id;
  assert.equal(on('town-build'), 'town');
  assert.equal(on('work'), 'board', 'the board keeps its own work');
  const s = id => db.prepare('SELECT state, state_by, state_reason FROM efforts WHERE id = ?').get(id);
  assert.deepEqual({ ...s('sleepy') }, { state: 'parked', state_by: 'user', state_reason: 'paused in the stream file' });
  assert.equal(s('finished').state, 'done');
  assert.equal(s('board').state, 'open');
  // The restated card is hidden behind the decision it restates (a merge, not a delete); the card that stood for the whole effort is archived.
  assert.equal(db.prepare("SELECT merged_into FROM tasks WHERE id = 'board-skin-phase1'").get().merged_into, 'decision:2026-12-13/board-skin-phase1');
  assert.ok(db.prepare("SELECT archived_at FROM tasks WHERE id = 'board'").get().archived_at);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks').get().n, 5, 'nothing was deleted');
  const events = () => db.prepare("SELECT COUNT(*) n FROM events WHERE kind = 'op'").get().n;
  const n = events(), again = runMigration(db);
  assert.equal(again.steps.reduce((t, x) => t + x.did.length, 0), 0, 'a second run does nothing');
  assert.equal(events(), n);
});

test('archiving an item is a person only, and undo restores it', () => {
  const db = seed();
  const r = runOp(db, { op: 'archive_item', args: { item: 'work' }, actorKind: 'agent', actor: 't2h9' });
  assert.equal(r.code, 'refused');
  assert.equal(db.prepare("SELECT archived_at FROM tasks WHERE id = 'work'").get().archived_at, null);
  const h = runOp(db, { op: 'archive_item', args: { item: 'work', reason: 'done with it' }, actorKind: 'human' });
  assert.equal(h.ok, true);
  assert.equal(runOp(db, { op: 'undo', args: { seq: db.prepare("SELECT MAX(seq) s FROM events WHERE op = 'archive_item'").get().s }, actorKind: 'human' }).ok, true);
  assert.equal(db.prepare("SELECT archived_at FROM tasks WHERE id = 'work'").get().archived_at, null, 'undo restores it');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM archive WHERE task_id = 'work'").get().n, 0);
});

test('removing the item others were merged into shows them again instead of failing the scan', async () => {
  const { deleteTask } = await import('../lib/storewrites.mjs');
  const db = seed();
  assert.equal(runOp(db, { op: 'merge_items', args: { item: 'board-skin-phase1', into: 'decision:2026-12-13/board-skin-phase1', confirm: true }, actorKind: 'human' }).ok, true);
  assert.equal(deleteTask(db, 'decision:2026-12-13/board-skin-phase1'), 1, 'a folder that left the disk can still be removed');
  assert.equal(db.prepare("SELECT merged_into FROM tasks WHERE id = 'board-skin-phase1'").get().merged_into, null);
});
