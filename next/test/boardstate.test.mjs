// The board page's state, driven through the real store with a small payload: old-id cards, effort roll-ups out of the lanes, the chip filters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'vue'; // load Vue before the browser stubs: its DOM runtime checks for a document at import
const realSI = globalThis.setInterval; globalThis.setInterval = (f, ms) => { const t = realSI(f, ms); t.unref?.(); return t; };
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
globalThis.window = { localStorage: mem(), sessionStorage: mem(), addEventListener() {}, innerWidth: 1440, matchMedia: () => ({ matches: false, addEventListener() {} }) };
globalThis.document = { addEventListener() {}, documentElement: { style: { setProperty() {} } }, hidden: false };
const S = await import('../src/store.js');
const { orderByStage } = await import('../src/lib/areaview.js');

const FIVE = [['todo', 'To Do', 'todo', 10], ['progress', 'In Progress', 'progress', 20], ['blocked', 'Blocked', 'blocked', 30], ['review', 'Review', 'review', 40], ['done', 'Done', 'done', 50]]
  .map(([id, name, kind, sort]) => ({ id, name, kind, sort, color: 'bold', builtin: true }));
const card = (id, col, status, extra = {}) => ({ id, col, status, title: id, stream: '', prs: [], updatedAt: '2026-12-17T10:00:00Z', ...extra });
const payload = cards => ({
  board: { streams: [], cards, asOf: '' }, stages: FIVE, efforts: [{ id: 'e1', name: 'Resizable' }, { id: 'e2', name: 'Tooltip' }],
  model: { efforts: [{ id: 'e1', title: 'Resizable' }, { id: 'e2', title: 'Tooltip' }], tags: [] }, effortAliases: {},
  effortCards: [{ id: 'e1', title: 'Resizable', col: 'waiting', status: 'Awaiting you', itemIds: ['a', 'b'], sections: [] }],
});
const laneIds = () => S.laneCards.value.filter(S.visible).map(c => c.id).sort();

test('a payload from before the five stages does not crash and lands in the five stages with the new labels', () => {
  S.applyState(payload([
    card('wait', 'waiting', 'Awaiting you'), card('build', 'building', 'Working'), card('resp', 'responding', 'Responding'),
    card('chief', 'chief', 'With chief'), card('park', 'idle', 'Parked'), card('ready', 'ready', 'Mergeable'), card('odd', 'no-such-column', undefined), card('bare', undefined, undefined),
  ]));
  const by = Object.fromEntries(S.laneCards.value.map(c => [c.id, c]));
  assert.deepEqual([by.wait.col, by.wait.status], ['blocked', 'Needs decision']);
  assert.deepEqual([by.build.col, by.build.activity], ['progress', 'working']);
  assert.deepEqual([by.resp.col, by.resp.status, by.resp.activity], ['progress', 'Chief replying', 'chief-replying']);
  assert.deepEqual([by.chief.col, by.chief.status], ['progress', 'Chief replying']);
  assert.deepEqual([by.park.col, by.ready.col, by.ready.status], ['todo', 'review', 'Ready to merge']);
  assert.equal(by.odd.col, 'no-such-column', 'a column the page does not know is left as it came');
  assert.deepEqual(S.boardStages.value.map(c => c.id), ['todo', 'progress', 'blocked', 'review', 'done'], 'five stages, Done is the last (a strip until opened)');
});

test('a current payload comes back untouched', () => {
  const c = card('now', 'review', 'Ready to merge', { activity: 'working' });
  S.applyState(payload([c]));
  assert.equal(S.cardById.value.now, c, 'the same object: nothing to map');
});

test('effort roll-up cards are not in the lanes: every lane card is a task', () => {
  S.applyState(payload([card('a', 'progress', 'Working', { effortId: 'e1' }), card('b', 'blocked', 'Needs decision', { effortId: 'e1' }), card('c', 'todo', 'Parked')]));
  assert.ok(S.effortCards.value.length > 0, 'the server still sends the roll-up (the Efforts tab reads it)');
  assert.deepEqual(laneIds(), ['a', 'b', 'c'], 'the two tasks of the effort are drawn as cards of their own');
  assert.ok(S.laneCards.value.every(c => !c.isEffort && !String(c.id).startsWith('effort:')));
});

test('an effort chip narrows the lanes in place and clearing restores them', () => {
  S.applyState(payload([card('a', 'progress', 'Working', { effortId: 'e1' }), card('b', 'review', 'Awaiting review', { effortId: 'e2' }), card('c', 'todo', 'Parked')]));
  assert.deepEqual(S.chipsOf(S.cardById.value.a).effort, { id: 'e1', title: 'Resizable' });
  S.setChipFilter('effort', 'e2');
  assert.deepEqual(laneIds(), ['b']);
  assert.deepEqual(S.chipFilters.value.map(f => [f.kind, f.label]), [['effort', 'Tooltip']]);
  S.clearChipFilter('effort');
  assert.deepEqual(laneIds(), ['a', 'b', 'c']);
  assert.equal(S.chipFilters.value.length, 0);
});

test('an area chip filters by the effort\'s area, and Unplaced finds tasks whose effort has none', () => {
  S.areaByEffort.value = { e1: 'dialtone' };
  S.applyState(payload([card('a', 'progress', 'Working', { effortId: 'e1' }), card('b', 'review', 'Awaiting review', { effortId: 'e2' }), card('c', 'todo', 'Parked')]));
  assert.equal(S.chipsOf(S.cardById.value.a).area.name, 'Dialtone');
  assert.equal(S.chipsOf(S.cardById.value.b).area, null, 'no area, no chip');
  S.setChipFilter('area', 'dialtone');
  assert.deepEqual(laneIds(), ['a']);
  S.setChipFilter('area', 'unplaced');
  assert.deepEqual(laneIds(), ['b', 'c']);
  S.setChipFilter('effort', 'e2'); // both filters on: they narrow together
  assert.deepEqual(laneIds(), ['b']);
  S.clearChipFilters();
  assert.deepEqual(laneIds(), ['a', 'b', 'c']);
  S.areaByEffort.value = {};
});

test('Columns: Area regroups the same tasks by area, Unplaced holds the area-less ones, each card says its stage, and the order is stage then recency', () => {
  S.areaByEffort.value = { e1: 'dialtone', e2: 'ada' };
  const t = (id, col, status, hours, extra = {}) => card(id, col, status, { updatedAt: new Date(Date.UTC(2026, 11, 17, 12) - hours * 36e5).toISOString(), ...extra });
  S.applyState(payload([
    t('todo-new', 'todo', 'Parked', 1, { effortId: 'e1' }), t('done-old', 'done', 'Done', 9, { effortId: 'e1' }), t('rev', 'review', 'Awaiting review', 5, { effortId: 'e1' }),
    t('blk', 'blocked', 'Needs decision', 8, { effortId: 'e1' }), t('prog', 'progress', 'Working', 2, { effortId: 'e1' }), t('prog-older', 'progress', 'Working', 6, { effortId: 'e1' }),
    t('ada', 'progress', 'Working', 3, { effortId: 'e2' }), t('loose', 'todo', 'Parked', 4),
  ]));
  S.setGroupBy('stage');
  assert.equal(S.columnOf(S.cardById.value.ada), 'progress', 'Stage is the default view: the column is the stage');
  assert.deepEqual(S.shownCols.value.map(c => c.id), ['todo', 'progress', 'blocked', 'review', 'done']);

  S.setGroupBy('area');
  assert.equal(S.ui.groupBy, 'area');
  assert.deepEqual(S.shownCols.value.map(c => c.title), ['Dialtone', 'Ada', 'Beacon', 'Studio', 'Board', 'Dialpad', 'Agent Skills', 'Design Tools', 'Unplaced']);
  const inCol = id => S.laneCards.value.filter(c => S.columnOf(c) === id);
  assert.deepEqual(inCol('area-ada').map(c => c.id), ['ada']);
  assert.deepEqual(inCol('area-unplaced').map(c => c.id), ['loose'], 'a task whose effort has no area is in Unplaced');
  assert.equal(S.colTotal('area-dialtone'), 6);
  assert.equal(S.drawnCount.value, 8, 'every task is drawn once, Done included');
  assert.deepEqual(S.stageChipOf(S.cardById.value.blk), { id: 'blocked', kind: 'blocked', title: 'Blocked', color: S.stages.value.find(s => s.id === 'blocked').color });
  assert.equal(S.stageChipOf(S.cardById.value['done-old']).title, 'Done');

  const at = c => Date.parse(c.updatedAt);
  assert.deepEqual(orderByStage(inCol('area-dialtone'), c => S.stageChipOf(c).kind, at).map(c => c.id), ['blk', 'prog', 'prog-older', 'rev', 'todo-new', 'done-old'],
    'Blocked, In Progress, Review, To Do, Done last; newest first inside a stage');

  S.setChipFilter('effort', 'e2'); // the chip filters work in this view too
  assert.deepEqual(S.laneCards.value.filter(S.visible).map(c => c.id), ['ada']);
  S.clearChipFilters();
  S.setGroupBy('stage');
  assert.equal(S.ui.groupBy, 'stage');
  S.areaByEffort.value = {};
});
