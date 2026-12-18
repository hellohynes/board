import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { register } from '../lib/agents.mjs';
import { callTool } from '../lib/mcp.mjs';
import { runBatch, runOp } from '../lib/ops.mjs';

// A registered chief archives work that is done, and nothing else of the person-only set. Built with SQL so the tests do not depend on the writers.
const CHIEF = { role: 'chief:dialpad', address: 't1' };
function seed(db = openDb(':memory:')) {
  const effort = (id, title) => db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES (?, ?, '2026-12-01', 'test', 'open', '2026-12-01')").run(id, title);
  const item = (id, effortId, title, kind, extra = {}) => db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at, done_at) VALUES (?, ?, ?, ?, 'test', '{}', ?, '2026-12-10', ?)")
    .run(id, effortId, extra.stage || 'todo', title, kind, extra.done || null);
  effort('shipped', 'Shipped work'); effort('busy', 'Busy work'); effort('empty', 'Nothing yet');
  item('s-pr', 'shipped', 'Fix the sidebar', 'pr', { done: '2026-12-10T10:00:00Z' });
  item('s-worker', 'shipped', 'Worker for the sidebar', 'worker', { stage: 'done' });
  item('b-worker', 'busy', 'Worker still going', 'worker');
  item('b-decision', 'busy', 'Pick a color', 'decision', { stage: 'blocked' });
  item('b-done', 'busy', 'Earlier step', 'todo', { done: '2026-12-09T10:00:00Z' });
  return db;
}
const chiefOp = (db, op, args, chief = CHIEF) => runOp(db, { op, args, actorKind: 'agent', actor: chief.address, chief });
const human = (db, op, args) => runOp(db, { op, args, actorKind: 'human', actor: 'user' });
const effort = (db, id) => db.prepare('SELECT * FROM efforts WHERE id = ?').get(id);
const task = (db, id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);

test('a registered chief archives a done effort with a reason; the record says chief, and nothing else changes', () => {
  const db = seed();
  const r = chiefOp(db, 'archive_effort', { effort: 'shipped', reason: 'Every PR merged and the worker finished.' });
  assert.equal(r.ok, true, r.error);
  const e = effort(db, 'shipped');
  assert.deepEqual([e.state, e.state_by, e.state_reason], ['archived', 'chief', 'Every PR merged and the worker finished.']);
  const ev = db.prepare("SELECT actor, actor_kind, reason, refs FROM events WHERE op = 'archive_effort'").get();
  assert.deepEqual([ev.actor, ev.actor_kind, ev.reason], ['t1', 'agent', 'Every PR merged and the worker finished.']);
  assert.equal(JSON.parse(ev.refs).by, 'chief');
  assert.equal(effort(db, 'busy').state, 'open');
});

test('a chief archives a done item: the Archived list row has by chief and the reason', () => {
  const db = seed();
  const r = chiefOp(db, 'archive_item', { item: 's-pr', reason: 'The PR merged.' });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual({ ...db.prepare('SELECT reason, by FROM archive WHERE task_id = ?').get('s-pr') }, { reason: 'The PR merged.', by: 'chief' });
  assert.ok(task(db, 's-pr').archived_at);
  // a PR card whose every PR is merged counts as done too, and so does a card the page last drew in Done
  db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES ('m-pr', 'busy', 'review', 'Merged PR', 'test', '{}', 'pr', '2026-12-10')").run();
  db.prepare("INSERT INTO prs (task_id, repo, n, state) VALUES ('m-pr', 'dialpad/design', 5, 'merged')").run();
  assert.equal(chiefOp(db, 'archive_item', { item: 'm-pr', reason: 'Merged.' }).ok, true);
  db.prepare("INSERT INTO card_cols (task_id, col, since) VALUES ('b-decision', 'done', '2026-12-10')").run();
  assert.equal(chiefOp(db, 'archive_item', { item: 'b-decision', reason: 'Answered.' }).ok, true);
});

test('a chief is refused on an effort or item that is not done, with one sentence naming what is open, and nothing is written', () => {
  const db = seed();
  const before = JSON.stringify([db.prepare('SELECT * FROM efforts ORDER BY id').all(), db.prepare('SELECT * FROM tasks ORDER BY id').all(), db.prepare('SELECT * FROM archive').all()]);
  const e = chiefOp(db, 'archive_effort', { effort: 'busy', reason: 'Looks finished.', confirm: true });
  assert.equal(e.ok, false); assert.equal(e.code, 'refused');
  assert.match(e.error, /"Busy work" is not done: 2 items are still open \(1 agent still working, 1 decision still open\)/);
  assert.match(e.error, /approved_by/);
  const i = chiefOp(db, 'archive_item', { item: 'b-worker', reason: 'Looks finished.' });
  assert.equal(i.ok, false); assert.match(i.error, /not done yet/);
  const empty = chiefOp(db, 'archive_effort', { effort: 'empty', reason: 'Unused.' });
  assert.equal(empty.ok, false); assert.match(empty.error, /no items/);
  assert.equal(JSON.stringify([db.prepare('SELECT * FROM efforts ORDER BY id').all(), db.prepare('SELECT * FROM tasks ORDER BY id').all(), db.prepare('SELECT * FROM archive').all()]), before);
});

test('approved_by lets a chief archive what is not done, and is recorded in the reason and the event; the role check still applies', () => {
  const db = seed();
  const i = chiefOp(db, 'archive_item', { item: 'b-worker', reason: 'Dropped.', approved_by: 'Joshua, in chat' });
  assert.equal(i.ok, true, i.error);
  assert.equal(db.prepare('SELECT reason FROM archive WHERE task_id = ?').get('b-worker').reason, 'Dropped. (approved by Joshua, in chat)');
  const e = chiefOp(db, 'archive_effort', { effort: 'busy', reason: 'Dropped.', approved_by: 'Joshua, in chat' });
  assert.equal(e.ok, true, e.error);
  assert.equal(effort(db, 'busy').state_reason, 'Dropped. (approved by Joshua, in chat)');
  assert.equal(JSON.parse(db.prepare("SELECT refs FROM events WHERE op = 'archive_effort'").get().refs).approvedBy, 'Joshua, in chat');
  // the same words from a caller that is not a registered chief open nothing
  const w = runOp(seed(), { op: 'archive_effort', actorKind: 'agent', actor: 't9', args: { effort: 'busy', reason: 'x', approved_by: 'Joshua' } });
  assert.equal(w.ok, false); assert.equal(w.code, 'refused');
});

test('a worker, a lead, an unregistered agent and a role or address mismatch are all refused; a bare human claim is not a chief', () => {
  const db = seed();
  register(db, { role: 'lead:shipped', address: 't7' });
  const args = { effort: 'shipped', reason: 'Done.' };
  const refused = r => { assert.equal(r.ok, false); assert.equal(r.code, 'refused'); return r.error; };
  assert.match(refused(runOp(db, { op: 'archive_effort', actorKind: 'agent', actor: 't9', args })), /may not run archive_effort.*chief of staff/);
  refused(chiefOp(db, 'archive_effort', args, { role: 'lead:shipped', address: 't7' }));
  assert.match(refused(chiefOp(db, 'archive_effort', args, { role: 'chief:dialpad', address: 't9' })), /not held by t9.*board-register/);
  assert.match(refused(chiefOp(db, 'archive_effort', args, { role: 'chief:ada', address: 't1' })), /not held by t1/);
  assert.match(refused(chiefOp(db, 'archive_effort', args, { role: 'worker', address: 't1' })), /chief:dialpad or chief:ada/);
  refused(chiefOp(db, 'archive_effort', args, { role: 'chief:dialpad' }));
  refused(runOp(db, { op: 'archive_item', actorKind: 'rule', actor: 'board', args: { item: 'b-decision', reason: 'x' }, chief: CHIEF }));
  assert.equal(effort(db, 'shipped').state, 'open');
  // a chief that stepped down is no longer one
  db.prepare("UPDATE agents SET status = 'gone' WHERE role = 'chief:dialpad'").run();
  refused(chiefOp(db, 'archive_effort', args));
  assert.equal(effort(db, 'shipped').state, 'open');
});

test('a chief cannot park, close, move, merge or undo, and a batch never carries a chief', () => {
  const db = seed();
  const tries = [['park_effort', { effort: 'shipped' }], ['close_effort', { effort: 'shipped' }], ['move_item', { item: 's-pr', to: 'busy' }], ['merge_efforts', { effort: 'shipped', into: 'busy' }],
    ['rename_effort', { effort: 'shipped', title: 'Other' }], ['split_effort', { effort: 'busy', title: 'Half', items: ['b-done'] }], ['set_area', { effort: 'shipped', area: 'ada' }], ['restore_item', { item: 's-pr' }], ['undo', { seq: 1 }]];
  for (const [op, args] of tries) { const r = chiefOp(db, op, args); assert.equal(r.ok, false, op); assert.equal(r.code, 'refused', op); }
  assert.equal(runBatch(db, { ops: [{ op: 'archive_effort', args: { effort: 'shipped', reason: 'Done.' } }], actorKind: 'agent', actor: 't1', chief: CHIEF }).code, 'refused');
  assert.equal(effort(db, 'shipped').state, 'open');
});

test('a chief archive needs a reason', () => {
  const db = seed();
  for (const reason of [undefined, '', '   ']) {
    assert.equal(chiefOp(db, 'archive_effort', { effort: 'shipped', reason }).code, 'invalid');
    assert.equal(chiefOp(db, 'archive_item', { item: 's-pr', reason }).code, 'invalid');
  }
  assert.equal(effort(db, 'shipped').state, 'open');
});

test('the person can Undo a chief archive and Restore it', () => {
  const db = seed();
  const e = chiefOp(db, 'archive_effort', { effort: 'shipped', reason: 'Done.' });
  assert.equal(human(db, 'undo', { seq: e.seq }).ok, true);
  assert.deepEqual([effort(db, 'shipped').state, effort(db, 'shipped').state_by], ['open', null]);
  assert.equal(chiefOp(db, 'archive_effort', { effort: 'shipped', reason: 'Done.' }).ok, true);
  assert.equal(human(db, 'restore_effort', { effort: 'shipped' }).ok, true);
  assert.equal(effort(db, 'shipped').state, 'open');
  const i = chiefOp(db, 'archive_item', { item: 's-pr', reason: 'Done.' });
  assert.equal(human(db, 'undo', { seq: i.seq }).ok, true);
  assert.equal(task(db, 's-pr').archived_at, null); assert.equal(db.prepare('SELECT COUNT(*) n FROM archive').get().n, 0);
  assert.equal(chiefOp(db, 'archive_item', { item: 's-pr', reason: 'Done.' }).ok, true);
  assert.equal(human(db, 'restore_item', { item: 's-pr' }).ok, true);
  assert.equal(task(db, 's-pr').archived_at, null);
});

test('MCP: archive_effort and archive_item work for the registered chief only, and the retired tools stay retired', () => {
  const db = seed();
  const deps = { db, rw: db, store: true };
  const text = r => r.content[0].text;
  const ok = callTool(deps, 'archive_effort', { effort: 'shipped', reason: 'Done.', role: 'chief:dialpad', address: 't1' });
  assert.equal(ok.isError, undefined, text(ok)); assert.match(text(ok), /archived by chief: shipped/);
  assert.equal(effort(db, 'shipped').state_by, 'chief');
  const no = callTool(deps, 'archive_item', { item: 's-pr', reason: 'Done.', role: 'lead:shipped', address: 't7' });
  assert.equal(no.isError, true); assert.match(text(no), /chief:dialpad or chief:ada/);
  const spoof = callTool(deps, 'archive_item', { item: 's-pr', reason: 'Done.', role: 'chief:dialpad', address: 't9', actorKind: 'human' });
  assert.equal(spoof.isError, true); assert.match(text(spoof), /not held by t9/);
  assert.equal(task(db, 's-pr').archived_at, null);
  const open = callTool(deps, 'archive_effort', { effort: 'busy', reason: 'Done.', role: 'chief:dialpad', address: 't1' });
  assert.equal(open.isError, true); assert.match(text(open), /not done/);
  const item = callTool(deps, 'archive_item', { item: 's-pr', reason: 'The PR merged.', role: 'chief:dialpad', address: 't1' });
  assert.match(text(item), /archived by chief: s-pr/);
  assert.equal(callTool(deps, 'board_archive_card', { id: 's-pr' }).isError, true);
});

test('CLI: bin/op.mjs archives with --role and --address, checks the registration, and takes --approved-by', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-chief-')), dbFile = join(dir, 'board.db');
  const db = openDb(dbFile); seed(db); db.close();
  const run = (op, args, ...flags) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/op.mjs', import.meta.url)), op, JSON.stringify(args), ...flags], { env: { ...process.env, BOARD_DIR: dir, BOARD_DB: dbFile, BOARD_ACTOR: 'human' }, encoding: 'utf8' });
  const bad = run('archive_effort', { effort: 'shipped', reason: 'Done.' }, '--role', 'chief:dialpad', '--address', 't9');
  assert.equal(bad.status, 1); assert.match(bad.stdout, /not held by t9/);
  const notDone = run('archive_effort', { effort: 'busy', reason: 'Done.' }, '--role', 'chief:dialpad', '--address', 't1');
  assert.equal(notDone.status, 1, 'with --role the caller is an agent even when BOARD_ACTOR=human'); assert.match(notDone.stdout, /not done/);
  const approved = run('archive_effort', { effort: 'busy', reason: 'Dropped.' }, '--role', 'chief:dialpad', '--address', 't1', '--approved-by', 'Joshua, in chat');
  assert.equal(approved.status, 0, approved.stdout + approved.stderr);
  const db3 = openDb(dbFile);
  try { assert.deepEqual({ ...db3.prepare("SELECT state, state_by, state_reason FROM efforts WHERE id = 'busy'").get() }, { state: 'archived', state_by: 'chief', state_reason: 'Dropped. (approved by Joshua, in chat)' }); } finally { db3.close(); }
});
