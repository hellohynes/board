// The Organize page's writes: only what can lose or misplace data. Each one is an op (logged, undoable, a person only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { migrateModel } from '../lib/modelschema.mjs';
import { runOp, runBatch } from '../lib/ops.mjs';
import { buildOrganize } from '../lib/organize.mjs';

const human = (db, op, args) => runOp(db, { op, args, actorKind: 'human', actor: 'user' });

function seed(db) {
  db.prepare('INSERT INTO streams (id, name) VALUES (?, ?)').run('beta', 'Beta');
  const eff = db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at, parent_id) VALUES (?, ?, '2026-12-01', 'test', 'open', '2026-12-01', ?)");
  eff.run('alpha', 'Alpha', null); eff.run('beta', 'Beta', null); eff.run('beta-1', 'Beta phase', 'beta');
  const task = db.prepare("INSERT INTO tasks (id, effort_id, stream_id, stage_id, title, source, data, item_kind, updated_at) VALUES (?, ?, ?, 'idle', ?, 'test', '{}', 'todo', '2026-12-10')");
  task.run('a1', 'alpha', null, 'Alpha one'); task.run('a2', 'alpha', null, 'Alpha two'); task.run('loose', null, 'beta', 'Loose card');
}
const where = (db, id) => db.prepare('SELECT effort_id FROM tasks WHERE id = ?').get(id).effort_id;

test('merging two efforts moves every card and retires the source; Undo puts both back', () => {
  const db = openDb(':memory:'); seed(db);
  db.prepare("INSERT INTO effort_tags (effort, tag) VALUES ('alpha', 'kits')").run();
  const m = human(db, 'merge_efforts', { effort: 'alpha', into: 'beta', reason: 'Merged into "Beta".', no_milestones: true });
  assert.equal(m.ok, true);
  assert.deepEqual([where(db, 'a1'), where(db, 'a2')], ['beta', 'beta']);
  const src = db.prepare("SELECT state, merged_into, state_reason FROM efforts WHERE id = 'alpha'").get();
  assert.deepEqual([src.state, src.merged_into, src.state_reason], ['merged', 'beta', 'Merged into "Beta".']);
  assert.deepEqual(db.prepare("SELECT effort FROM effort_tags WHERE tag = 'kits'").all().map(r => r.effort), ['beta']);
  assert.equal(buildOrganize(db).areas.flatMap(a => a.efforts).some(e => e.id === 'alpha'), false, 'a merged effort is not listed');

  const u = human(db, 'undo', { seq: m.seq });
  assert.equal(u.ok, true, u.error);
  assert.deepEqual([where(db, 'a1'), where(db, 'a2')], ['alpha', 'alpha']);
  assert.deepEqual({ ...db.prepare("SELECT state, merged_into FROM efforts WHERE id = 'alpha'").get() }, { state: 'open', merged_into: null });
  assert.deepEqual(db.prepare("SELECT effort FROM effort_tags WHERE tag = 'kits'").all().map(r => r.effort), ['alpha']);
});

test('the Organize merge refuses a milestone, or an effort that has milestones, and changes nothing', () => {
  const db = openDb(':memory:'); seed(db);
  const snap = () => JSON.stringify([db.prepare('SELECT * FROM efforts ORDER BY id').all(), db.prepare('SELECT * FROM tasks ORDER BY id').all()]);
  const before = snap();
  for (const args of [{ effort: 'beta-1', into: 'alpha' }, { effort: 'alpha', into: 'beta-1' }, { effort: 'beta', into: 'alpha' }]) {
    const r = human(db, 'merge_efforts', { ...args, no_milestones: true });
    assert.equal(r.ok, false); assert.equal(r.code, 'invalid');
  }
  assert.equal(snap(), before);
});

test('placing a loose card is one move op; Undo makes it loose again', () => {
  const db = openDb(':memory:'); seed(db);
  const r = human(db, 'move_item', { item: 'loose', to: 'beta' });
  assert.equal(r.ok, true);
  assert.equal(where(db, 'loose'), 'beta');
  assert.equal(human(db, 'undo', { seq: r.seq }).ok, true);
  assert.equal(where(db, 'loose'), null);
});

test('a saved area wins over the draft file, Undo returns to the suggestion, and an agent cannot set one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-organize-ops-'));
  try {
    const file = join(dir, 'areas.json');
    writeFileSync(file, JSON.stringify({ unsortedArea: 'unsorted', areas: [
      { id: 'dialtone', name: 'One', efforts: [{ id: 'alpha', tags: ['draft-tag'] }] }, { id: 'beacon', name: 'Two', efforts: [] }, { id: 'unsorted', name: 'Unsorted', efforts: [] },
    ] }));
    const db = openDb(':memory:'); seed(db);
    const placed = () => Object.fromEntries(buildOrganize(db, { file }).areas.flatMap(a => a.efforts.map(e => [e.id, [a.id, e.areaSaved, e.tags, e.tagsSaved]])));
    assert.deepEqual(placed().alpha, ['dialtone', false, ['draft-tag'], false]);
    assert.equal(runOp(db, { op: 'set_organize_area', args: { effort: 'alpha', area: 'beacon' }, actorKind: 'agent', actor: 't1' }).code, 'refused');
    assert.equal(human(db, 'set_organize_area', { effort: 'alpha', area: 'nowhere' }).code, 'invalid');
    assert.equal(human(db, 'set_organize_area', { effort: 'beta-1', area: 'beacon' }).code, 'invalid', 'a milestone follows its parent');
    const r = human(db, 'set_organize_area', { effort: 'alpha', area: 'beacon' });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(placed().alpha.slice(0, 2), ['beacon', true]);
    assert.equal(db.prepare("SELECT area FROM efforts WHERE id = 'alpha'").get().area, null, 'the login-org column is untouched');
    // Saving tags (the page sends one batch) replaces the suggested tags and undoes as one.
    const t = runBatch(db, { ops: [{ op: 'add_tag', args: { effort: 'alpha', tag: 'saved' } }], actorKind: 'human', actor: 'user' });
    assert.deepEqual(placed().alpha[2], ['saved']);
    assert.equal(human(db, 'undo', { batch: t.batch }).ok, true);
    assert.equal(human(db, 'undo', { seq: r.seq }).ok, true);
    assert.deepEqual(placed().alpha, ['dialtone', false, ['draft-tag'], false]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the migration adds its columns once, keeps saved values, and is safe to run again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-organize-mig-'));
  try {
    const file = join(dir, 'board.db');
    let db = openDb(file); seed(db);
    db.prepare("UPDATE efforts SET organize_area = 'beacon', quiet_until = '2027-01-01T00:00:00.000Z' WHERE id = 'alpha'").run();
    db.close();
    db = openDb(file); // a second start runs every migration again
    migrateModel(db); migrateModel(db);
    const cols = db.prepare('PRAGMA table_info(efforts)').all().map(c => c.name);
    assert.equal(cols.filter(c => c === 'organize_area').length, 1); assert.equal(cols.filter(c => c === 'quiet_until').length, 1);
    assert.deepEqual({ ...db.prepare("SELECT organize_area, quiet_until FROM efforts WHERE id = 'alpha'").get() }, { organize_area: 'beacon', quiet_until: '2027-01-01T00:00:00.000Z' });
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
