import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { applyModelToCards } from '../lib/modelstate.mjs';
import { rollupCards, rollupEffort, rollupFromStore, saveEffortCols } from '../lib/rollup.mjs';

const open = { id: 'e', title: 'E', state: 'open' };
const item = (id, col, more = {}) => ({ id, effortId: 'e', col, ...more });

test('an effort card sits in the column of its item that needs the most attention: Building above In review', () => {
  assert.equal(rollupEffort(open, [item('a', 'review'), item('b', 'building')]).col, 'building');
  assert.equal(rollupEffort(open, [item('a', 'review'), item('b', 'building'), item('c', 'waiting')]).col, 'waiting');
  assert.equal(rollupEffort(open, [item('a', 'review'), item('b', 'building'), item('c', 'idle', { pausedAt: 'x' })]).col, 'building', 'a parked item counts only when nothing else is open');
  const r = rollupEffort(open, [item('a', 'waiting'), item('b', 'building'), item('c', 'review')]);
  assert.equal(r.badge, '1 waiting on you · 1 building · 1 in review');
});

test('a parked effort stays Parked whatever is inside, and a question inside still shows in Now', () => {
  const parked = { ...open, state: 'parked' };
  const r = rollupEffort(parked, [item('q', 'waiting'), item('w', 'building')]);
  assert.equal(r.col, 'idle');
  assert.deepEqual(r.nowItems, ['q']);
  // The columns agree: the page's card list keeps the waiting item where it is and moves the rest to Parked.
  const db = openDb(':memory:');
  db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES ('e', 'E', '2026-12-01', 'test', 'parked', '2026-12-01')").run();
  db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES ('q', 'e', 'waiting', 'q', 'test', '{}', 'question', '2026-12-10'), ('w', 'e', 'building', 'w', 'test', '{}', 'worker', '2026-12-10')").run();
  const cards = applyModelToCards(db, [{ id: 'q', col: 'waiting' }, { id: 'w', col: 'building', status: 'Working' }], () => 'e');
  assert.equal(cards.find(c => c.id === 'q').col, 'waiting');
  assert.equal(cards.find(c => c.id === 'w').col, 'idle');
  assert.equal(cards.find(c => c.id === 'w').ownCol, 'building', 'the roll-up still sees its own column');
});

test('an item in the stored Parked column that nobody paused needs a next step: With chief, not Parked', () => {
  const r = rollupEffort(open, [item('a', 'idle'), item('b', 'review')]);
  assert.equal(r.col, 'chief');
  assert.equal(r.status, 'Needs a next step');
  assert.equal(r.nextStep, true);
  assert.equal(r.driverItemId, 'a');
  assert.equal(r.badge, '1 need a next step · 1 in review');
  assert.equal(rollupEffort(open, [item('a', 'idle', { pausedAt: '2026-12-01' })]).col, 'idle', 'an item a person paused is Parked');
  assert.equal(rollupEffort(open, []).col, 'chief', 'an effort with no item yet needs a next step too');
  assert.equal(rollupEffort(open, [item('a', 'done')]).status, 'Nothing open');
});

test('a closed effort stays in the Done column; an archived or merged one has no card; a sub-effort is a section of its parent', () => {
  const efforts = [{ id: 'p', title: 'P', state: 'open' }, { id: 'k', title: 'K', state: 'open', parent_id: 'p' }, { id: 'd', title: 'D', state: 'done' }, { id: 'm', title: 'M', state: 'merged', merged_into: 'p' }];
  const cards = rollupCards(efforts, [{ id: 'x', effortId: 'k', col: 'waiting' }, { id: 'y', effortId: 'p', col: 'building' }, { id: 'z', effortId: 'd', col: 'waiting' }]);
  assert.deepEqual(cards.map(c => [c.id, c.col]), [['p', 'waiting'], ['d', 'done']], 'the closed effort is a card in Done, with its question not shown in Now');
  assert.deepEqual(cards[1].nowItems, []);
  assert.equal(cards[0].col, 'waiting', "the parent counts its section's items");
  assert.deepEqual(cards[0].sections.map(s => [s.id, s.col]), [['k', 'waiting']]);
});

test('effort_cols keeps since while the column holds and moves it when the column changes', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES ('e', 'E', '2026-12-01', 'test', 'open', '2026-12-01')").run();
  const put = (stage) => db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES ('t', 'e', ?, 't', 'test', '{}', 'todo', '2026-12-10') ON CONFLICT(id) DO UPDATE SET stage_id = excluded.stage_id").run(stage);
  put('building'); saveEffortCols(db, rollupFromStore(db), new Date('2026-12-02T10:00:00Z'));
  put('building'); saveEffortCols(db, rollupFromStore(db), new Date('2026-12-03T10:00:00Z'));
  assert.equal(db.prepare("SELECT since FROM effort_cols WHERE effort_id = 'e'").get().since, '2026-12-02T10:00:00.000Z');
  put('waiting'); saveEffortCols(db, rollupFromStore(db), new Date('2026-12-04T10:00:00Z'));
  const row = db.prepare("SELECT col, since, driver_item_id FROM effort_cols WHERE effort_id = 'e'").get();
  assert.deepEqual({ ...row }, { col: 'waiting', since: '2026-12-04T10:00:00.000Z', driver_item_id: 't' });
});

test('a finished worker item leaves the drawer a day after its terminal closed, and still counts', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  const hours = h => new Date(now - h * 3600e3).toISOString();
  const worker = (id, endedAt) => ({ id, effortId: 'e', col: 'done', kind: 'worker', endedAt });
  const [card] = rollupCards([open], [worker('old', hours(25)), worker('fresh', hours(23)), worker('live', null), { id: 'pr', effortId: 'e', col: 'review', kind: 'pr', endedAt: hours(48) }], { now });
  assert.deepEqual(card.itemIds, ['fresh', 'live', 'pr'], 'only a worker whose terminal closed over a day ago is hidden');
  assert.equal(card.hiddenItems, 1);
  assert.equal(card.counts.done, 3, 'a hidden item is still counted');
});
