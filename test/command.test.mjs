import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { planCommand, runCommand } from '../lib/command.mjs';

function fixture() {
  const db = openDb(':memory:');
  const ins = db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES (?, ?, '2026-12-01', 'test', 'open', '2026-12-01')");
  ins.run('dialtone-resizable', 'Dialtone resizable');
  ins.run('dialtone-tooltip', 'Dialtone tooltip');
  ins.run('board', 'Board');
  return db;
}

test('restore brings an archived effort back, and close is the same as archive', () => {
  const db = fixture();
  assert.equal(runCommand(db, 'close board', {}).ok, true);
  const state = () => db.prepare("SELECT state FROM efforts WHERE id = 'board'").get().state;
  assert.equal(state(), 'archived', 'there is one finishing verb: Archive');
  const p = planCommand(db, 'restore board');
  assert.deepEqual([p.kind, p.op], ['op', 'restore_effort']);
  assert.equal(state(), 'archived', 'a preview changes nothing');
  assert.equal(runCommand(db, 'reopen board', {}).ok, true);
  assert.equal(state(), 'open');
});

test('a name that matches several efforts asks which; text the box does not know goes to the chief', () => {
  const db = fixture();
  const p = planCommand(db, 'park dialtone');
  assert.equal(p.kind, 'choose');
  assert.equal(p.choices.length, 2);
  assert.equal(planCommand(db, 'what is blocking the release?').kind, 'chief');
  assert.equal(planCommand(db, 'ask is the tooltip ready').kind, 'chief');
});

test('a command the box runs is a human op: it changes state only after the person runs it, and archiving an effort with open items needs confirm', () => {
  const db = fixture();
  db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES ('t', 'board', 'building', 't', 'test', '{}', 'todo', '2026-12-10')").run();
  const state = () => db.prepare("SELECT state FROM efforts WHERE id = 'board'").get().state;
  planCommand(db, 'archive board');
  assert.equal(state(), 'open', 'a preview changes nothing');
  const first = runCommand(db, 'archive board', {});
  assert.equal(first.code, 'confirm');
  assert.equal(state(), 'open');
  const ok = runCommand(db, 'archive board', { confirm: true });
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(state(), 'archived');
});
