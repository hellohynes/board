import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { findEfforts, findMatches } from '../lib/matches.mjs';
import { listOps, runBatch, runOp } from '../lib/ops.mjs';

// Two efforts with items, one archived effort, and the keys search looks up. Built with SQL so the tests do not depend on the writers.
function seed() {
  const db = openDb(':memory:');
  const effort = (id, title, state = 'open') => db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES (?, ?, '2026-12-01', 'test', ?, '2026-12-01')").run(id, title, state);
  effort('town', 'Town lighting'); effort('board', 'Board app'); effort('old-town', 'Town prototype', 'archived');
  const item = (id, effortId, title, kind, keys = []) => {
    db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES (?, ?, 'todo', ?, 'test', '{}', ?, '2026-12-10')").run(id, effortId, title, kind);
    for (const [k, key] of keys) db.prepare("INSERT INTO item_keys (kind, key, item_id, added_at) VALUES (?, ?, ?, '2026-12-10')").run(k, key, id);
  };
  item('pr-design-17299', 'town', 'Keep a repeated move in order', 'pr', [['pr', 'dialpad/design#17299'], ['ticket', 'DDT-100']]);
  item('todo-a', 'town', 'Send the note', 'todo');
  item('todo-b', 'board', 'Board columns cleanup', 'todo', [['ticket', 'DDT-100']]);
  item('dup', 'board', 'Board columns cleanup again', 'todo');
  return db;
}
const as = (db, kind, op, args, actor = kind === 'human' ? 'user' : 't2h9') => runOp(db, { op, args, actorKind: kind, actor });
const row = (db, table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);

test('an agent may never park, close, archive, merge, split or move; nothing changes and a person can', () => {
  const db = seed();
  const before = JSON.stringify([db.prepare('SELECT * FROM efforts ORDER BY id').all(), db.prepare('SELECT * FROM tasks ORDER BY id').all()]);
  const tries = [
    ['park_effort', { effort: 'town' }], ['close_effort', { effort: 'town' }], ['archive_effort', { effort: 'town', confirm: true }],
    ['merge_efforts', { effort: 'board', into: 'town' }], ['merge_items', { item: 'dup', into: 'todo-b' }],
    ['split_effort', { effort: 'town', title: 'Town signage', items: ['todo-a'] }], ['move_item', { item: 'todo-a', to: 'board' }],
  ];
  for (const [op, args] of tries) {
    const r = as(db, 'agent', op, args);
    assert.equal(r.ok, false, op); assert.equal(r.code, 'refused', op);
  }
  assert.equal(JSON.stringify([db.prepare('SELECT * FROM efforts ORDER BY id').all(), db.prepare('SELECT * FROM tasks ORDER BY id').all()]), before, 'every refusal wrote nothing');
  assert.equal(as(db, 'human', 'park_effort', { effort: 'town', reason: 'waiting' }).ok, true);
  assert.equal(row(db, 'efforts', 'town').state, 'parked');
  assert.equal(as(db, 'human', 'reopen_effort', { effort: 'old-town' }).code, 'invalid', 'there is no reopen');
});

test('a merge sets merged_into and never archived_at, and an archived effort stays archived', () => {
  const db = seed();
  const m = as(db, 'human', 'merge_items', { item: 'dup', into: 'todo-b', reason: 'same thing' });
  assert.equal(m.ok, true);
  const dup = row(db, 'tasks', 'dup');
  assert.equal(dup.merged_into, 'todo-b'); assert.equal(dup.archived_at, null);
  assert.equal(as(db, 'human', 'merge_efforts', { effort: 'board', into: 'town' }).ok, true);
  const e = row(db, 'efforts', 'board');
  assert.equal(e.state, 'merged'); assert.equal(e.merged_into, 'town');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM archive').get().n, 0, 'a merge writes no archive record');
  assert.equal(row(db, 'tasks', 'todo-b').effort_id, 'town', 'the items moved to the survivor');
  assert.equal(as(db, 'human', 'archive_effort', { effort: 'old-town' }).code, 'invalid', 'an archived effort is not archived again');
  assert.equal(as(db, 'human', 'move_item', { item: 'todo-a', to: 'old-town' }).code, 'invalid', 'nothing moves into an archived effort');
});

test('a second item for the same PR is refused for an agent; a person is asked, and an override works', () => {
  const db = seed();
  const ask = { effort: 'board', kind: 'pr', title: 'Same PR again', pr: 'dialpad/design#17299' };
  const agent = as(db, 'agent', 'add_item', ask);
  assert.equal(agent.code, 'refused');
  assert.match(agent.error, /This PR is already on card "Town lighting"/);
  assert.match(agent.error, /Extend it, or create new\?/);
  const asked = as(db, 'human', 'add_item', ask);
  assert.equal(asked.code, 'choose', 'a person must choose first');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE title = 'Same PR again'").get().n, 0);
  const forced = as(db, 'human', 'add_item', { ...ask, override: true });
  assert.equal(forced.ok, true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE title = 'Same PR again'").get().n, 1);
  // The same PR on the same effort is the same item: the agent is pointed at it, not refused.
  const same = as(db, 'agent', 'add_item', { effort: 'town', kind: 'pr', title: 'x', pr: 'https://github.com/dialpad/design/pull/17299', note: 'checks green' });
  assert.deepEqual([same.ok, same.existing, same.itemId], [true, true, 'pr-design-17299']);
});

test('a ticket match only warns: it may span cards, and either caller can still create the new one', () => {
  const db = seed();
  const ask = { effort: 'board', kind: 'todo', title: 'Write the rollout note', ticket: 'DDT-100' };
  const human = as(db, 'human', 'add_item', ask);
  assert.equal(human.code, 'choose'); assert.match(human.error, /same ticket/);
  assert.equal(as(db, 'human', 'add_item', { ...ask, create_new: true }).ok, true);
  assert.equal(as(db, 'agent', 'add_item', { ...ask, title: 'Another note' }).code, 'choose', 'an agent must also choose');
  const done = as(db, 'agent', 'add_item', { ...ask, title: 'Another note', new_because: 'a separate PR for the same ticket' });
  assert.equal(done.ok, true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM item_keys WHERE kind = 'ticket' AND key = 'DDT-100'").get().n, 4, 'one ticket, several items');
  assert.equal(listOps(db, { effort: 'board' }).find(o => o.op === 'add_item' && o.actorKind === 'agent').reason, 'a separate PR for the same ticket', 'the one-sentence reason is in the history');
});

test('a similar title only warns; an agent creates the effort with one sentence of reason', () => {
  const db = seed();
  assert.deepEqual(findMatches(db, { title: 'Town lighting plan' }).exact, [], 'similar is not exact');
  assert.ok(findMatches(db, { title: 'Town lighting plan' }).similar.some(h => h.id === 'town'));
  const warn = as(db, 'agent', 'create_effort', { title: 'Town lighting plan' });
  assert.equal(warn.code, 'choose'); assert.match(warn.error, /Extend it, or create new\?/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM efforts WHERE title = 'Town lighting plan'").get().n, 0);
  const made = as(db, 'agent', 'create_effort', { title: 'Town lighting plan', new_because: 'the plan is its own multi-week effort' });
  assert.equal(made.ok, true);
  assert.equal(listOps(db, { effort: made.effortId })[0].reason, 'the plan is its own multi-week effort');
  assert.equal(as(db, 'human', 'create_effort', { title: 'Town lighting rollout' }).code, 'choose');
  assert.equal(as(db, 'human', 'create_effort', { title: 'Town lighting rollout', create_new: true }).ok, true, 'a person can always create new');
});

test('archived efforts appear in search and can be linked as related; links and tags survive a merge', () => {
  const db = seed();
  assert.ok(findEfforts(db, 'town').some(e => e.id === 'old-town' && e.state === 'archived'), 'the picker lists archived efforts');
  assert.ok(findMatches(db, { title: 'Town prototype' }).exact.some(h => h.id === 'old-town' && h.state === 'archived'));
  const made = as(db, 'human', 'create_effort', { title: 'Town prototype two', related: ['old-town'], tags: ['Dialtone'], create_new: true });
  assert.equal(made.ok, true);
  const links = () => db.prepare('SELECT a, b FROM effort_links ORDER BY a, b').all().map(l => [l.a, l.b]);
  assert.deepEqual(links(), [['old-town', made.effortId]]);
  // Merging the new effort into Board moves its link and its tag to the survivor.
  assert.equal(as(db, 'human', 'merge_efforts', { effort: made.effortId, into: 'board' }).ok, true);
  assert.deepEqual(links(), [['board', 'old-town']]);
  assert.deepEqual(db.prepare("SELECT tag FROM effort_tags WHERE effort = 'board'").all().map(t => t.tag), ['dialtone']);
  assert.deepEqual(findEfforts(db, 'prototype two').map(e => e.id), ['board'], 'a merged effort is not offered; its survivor is');
});

test('undo reverses an operation from its history, and refuses when a later change touched the same field', () => {
  const db = seed();
  const m = as(db, 'human', 'merge_items', { item: 'dup', into: 'todo-b' });
  const merge = listOps(db, { item: 'dup' })[0];
  assert.equal(merge.undoable, true);
  assert.equal(as(db, 'human', 'undo', { seq: merge.seq }).ok, true);
  assert.equal(row(db, 'tasks', 'dup').merged_into, null);
  assert.equal(as(db, 'human', 'undo', { seq: merge.seq }).code, 'invalid', 'it was already undone');
  assert.equal(as(db, 'agent', 'undo', { seq: merge.seq }).code, 'refused');
  as(db, 'human', 'park_effort', { effort: 'town' });
  const park = listOps(db, { effort: 'town' })[0];
  as(db, 'human', 'unpark_effort', { effort: 'town' });
  assert.equal(as(db, 'human', 'undo', { seq: park.seq }).code, 'conflict');
  assert.equal(row(db, 'efforts', 'town').state, 'open');
  assert.ok(m.ok);
});

// "Merge into a new effort": the page sends create_effort then merge_efforts into "$1.effortId" as one batch.
const mergeNew = (db, title, sources = ['town', 'board'], kind = 'human') => runBatch(db, { actorKind: kind, actor: 'user', ops: [
  { op: 'create_effort', args: { title, create_new: true } },
  ...sources.map(effort => ({ op: 'merge_efforts', args: { effort, into: '$1.effortId' } })),
] });

test('create then merge ends with one live effort holding the items, and one undo takes it all back', () => {
  const db = seed();
  const r = mergeNew(db, 'Town and board');
  assert.equal(r.ok, true);
  const id = r.results[0].effortId;
  assert.deepEqual(db.prepare("SELECT id FROM efforts WHERE state = 'open'").all().map(e => e.id), [id]);
  for (const src of ['town', 'board']) assert.equal(row(db, 'efforts', src).merged_into, id);
  assert.deepEqual(db.prepare('SELECT DISTINCT effort_id FROM tasks').all().map(t => t.effort_id), [id]);
  assert.equal(runOp(db, { op: 'undo', args: { batch: r.batch }, actorKind: 'human', actor: 'user' }).ok, true);
  assert.equal(row(db, 'efforts', id), undefined, 'the new effort is gone');
  assert.equal(row(db, 'efforts', 'town').state, 'open');
  assert.equal(row(db, 'tasks', 'todo-a').effort_id, 'town');
});

test('an empty title is refused and nothing is created or merged', () => {
  const db = seed();
  const snap = () => JSON.stringify([db.prepare('SELECT * FROM efforts ORDER BY id').all(), db.prepare('SELECT * FROM tasks ORDER BY id').all()]);
  const before = snap();
  const r = mergeNew(db, '   ');
  assert.equal(r.ok, false); assert.equal(r.code, 'invalid');
  assert.equal(snap(), before);
});

test('an agent cannot run the create-then-merge batch, and nothing is created', () => {
  const db = seed();
  const r = mergeNew(db, 'Sneaky', ['town'], 'agent');
  assert.equal(r.ok, false); assert.equal(r.code, 'refused');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM efforts WHERE title = 'Sneaky'").get().n, 0);
});
