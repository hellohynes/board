import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { applyModelToCards } from '../lib/modelstate.mjs';
import { rollupCards, rollupFromStore, saveEffortCols } from '../lib/rollup.mjs';
import { rollupEffort } from '../lib/placement.mjs';

const open = { id: 'e', title: 'E', state: 'open' };
const item = (id, col, more = {}) => ({ id, effortId: 'e', col, ...more });

test('an effort card sits in the column of its item that needs the most attention: Working above In review', () => {
  assert.equal(rollupEffort(open, [item('a', 'review'), item('b', 'building')]).col, 'progress');
  assert.equal(rollupEffort(open, [item('a', 'review'), item('b', 'building'), item('c', 'waiting')]).col, 'blocked');
  assert.equal(rollupEffort(open, [item('a', 'review'), item('b', 'building'), item('c', 'idle', { pausedAt: 'x' })]).col, 'progress', 'a parked item counts only when nothing else is open');
  const r = rollupEffort(open, [item('a', 'waiting'), item('b', 'building'), item('c', 'review')]);
  assert.equal(r.badge, '1 waiting on you · 1 working · 1 in review');
});

test('a parked effort stays Parked whatever is inside, and a question inside still shows in Now', () => {
  const parked = { ...open, state: 'parked' };
  const r = rollupEffort(parked, [item('q', 'waiting'), item('w', 'building')]);
  assert.equal(r.col, 'todo');
  assert.deepEqual(r.nowItems, ['q']);
  // The columns agree: the page's card list keeps the waiting item where it is and moves the rest to Parked.
  const db = openDb(':memory:');
  db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES ('e', 'E', '2026-12-01', 'test', 'parked', '2026-12-01')").run();
  db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES ('q', 'e', 'blocked', 'q', 'test', '{}', 'question', '2026-12-10'), ('w', 'e', 'progress', 'w', 'test', '{}', 'worker', '2026-12-10')").run();
  const cards = applyModelToCards(db, [{ id: 'q', col: 'waiting' }, { id: 'w', col: 'building', status: 'Working' }], () => 'e');
  assert.equal(cards.find(c => c.id === 'q').col, 'waiting');
  assert.equal(cards.find(c => c.id === 'w').col, 'todo');
  assert.equal(cards.find(c => c.id === 'w').ownCol, 'building', 'the roll-up still sees its own column');
});

test('an item in the stored Parked column that nobody paused needs a next step: To Do with the label Needs a next step, not Parked', () => {
  const r = rollupEffort(open, [item('a', 'idle'), item('b', 'review')]);
  assert.equal(r.col, 'todo');
  assert.equal(r.status, 'Needs a next step');
  assert.equal(r.nextStep, true);
  assert.equal(r.driverItemId, 'a');
  assert.equal(r.badge, '1 need a next step · 1 in review');
  assert.equal(rollupEffort(open, [item('a', 'idle', { pausedAt: '2026-12-01' })]).col, 'todo', 'an item a person paused is Parked');
  assert.equal(rollupEffort(open, [item('a', 'done')]).status, 'Nothing open');
});

test('an effort with nothing live in it is empty: out of the columns, and it says so instead of asking for a next step', () => {
  const none = rollupEffort(open, []);
  assert.deepEqual([none.empty, none.col, none.status, none.nextStep], [true, 'empty', 'Nothing in this effort yet', false]);
  for (const items of [[item('a', 'done')], [item('a', 'review', { archived: true })], [item('a', 'waiting', { mergedInto: 'b' })]]) assert.equal(rollupEffort(open, items).empty, true, JSON.stringify(items));
  assert.equal(rollupEffort({ id: 'p', state: 'parked' }, []).col, 'empty', 'a parked effort with nothing in it is empty too');
  assert.equal(rollupEffort(open, [item('a', 'idle', { pausedAt: 'x' })]).empty, false, 'a paused item is still live');
  const cards = rollupCards([{ id: 'p', title: 'P', state: 'open' }, { id: 'k', title: 'K', state: 'open', parent_id: 'p' }, { id: 'e', title: 'E', state: 'open' }], [{ id: 'x', effortId: 'k', col: 'review' }]);
  assert.deepEqual(cards.map(c => [c.id, c.empty, c.col]), [['p', false, 'review'], ['e', true, 'empty']], "a parent whose only items are in a section is not empty");
});

test('a closed, archived or merged effort has no card; a sub-effort is a section of its parent', () => {
  const efforts = [{ id: 'p', title: 'P', state: 'open' }, { id: 'k', title: 'K', state: 'open', parent_id: 'p' }, { id: 'd', title: 'D', state: 'done' }, { id: 'm', title: 'M', state: 'merged', merged_into: 'p' }];
  const cards = rollupCards(efforts, [{ id: 'x', effortId: 'k', col: 'waiting' }, { id: 'y', effortId: 'p', col: 'building' }, { id: 'z', effortId: 'd', col: 'waiting' }]);
  assert.deepEqual(cards.map(c => c.id), ['p'], 'a closed effort is treated as archived: no card');
  assert.equal(cards[0].col, 'blocked', "the parent counts its section's items");
  assert.deepEqual(cards[0].sections.map(s => [s.id, s.col]), [['k', 'blocked']]);
});

test('effort_cols keeps since while the column holds and moves it when the column changes', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES ('e', 'E', '2026-12-01', 'test', 'open', '2026-12-01')").run();
  const put = (stage) => db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES ('t', 'e', ?, 't', 'test', '{}', 'todo', '2026-12-10') ON CONFLICT(id) DO UPDATE SET stage_id = excluded.stage_id").run(stage);
  put('progress'); saveEffortCols(db, rollupFromStore(db), new Date('2026-12-02T10:00:00Z'));
  put('progress'); saveEffortCols(db, rollupFromStore(db), new Date('2026-12-03T10:00:00Z'));
  assert.equal(db.prepare("SELECT since FROM effort_cols WHERE effort_id = 'e'").get().since, '2026-12-02T10:00:00.000Z');
  put('blocked'); saveEffortCols(db, rollupFromStore(db), new Date('2026-12-04T10:00:00Z'));
  const row = db.prepare("SELECT col, since, driver_item_id FROM effort_cols WHERE effort_id = 'e'").get();
  assert.deepEqual({ ...row }, { col: 'blocked', since: '2026-12-04T10:00:00.000Z', driver_item_id: 't' });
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

test('a Done item that only repeats its effort (same id or name) is left out of the effort; a live one or a differently named one stays', () => {
  const e = { id: 'ada-react19', title: 'Ada react19', state: 'open' };
  const q = { id: 'q', effortId: 'ada-react19', col: 'waiting', title: 'Start the upgrade?' };
  const [card] = rollupCards([e], [{ id: 'ada-react19', effortId: 'ada-react19', col: 'done', title: 'Ada react19' }, q]);
  assert.deepEqual([card.itemIds, card.counts], [['q'], { waiting: 1 }]);
  const [byName] = rollupCards([e], [{ id: 'x', effortId: 'ada-react19', col: 'done', title: 'Ada React 19' }, q]);
  assert.deepEqual(byName.itemIds, ['q'], 'the same name with other case and spacing');
  const [live] = rollupCards([e], [{ id: 'ada-react19', effortId: 'ada-react19', col: 'building', title: 'Ada react19' }, q]);
  assert.deepEqual(live.itemIds, ['ada-react19', 'q'], 'a placeholder that is still open stays');
  const [other] = rollupCards([e], [{ id: 'y', effortId: 'ada-react19', col: 'done', title: 'Byron on React 19' }, q]);
  assert.deepEqual(other.itemIds, ['y', 'q'], 'a finished real item stays in the drawer under Done');
});
