import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, columnOpen, stageCols } from '../src/lib/columns.js';

test('the board falls back to the hand columns when the server sends no stages', () => {
  assert.deepEqual(stageCols(null), COLS);
  assert.deepEqual(stageCols([]), COLS);
  assert.equal(stageCols(undefined).length, 11);
});

test('server stages become columns ordered by sort, with the kind color and Done closed by default', () => {
  const out = stageCols([
    { id: 'done', name: 'Shipped', kind: 'done', sort: 30, color: 'bold', builtin: true },
    { id: 'review', name: 'Code review', kind: 'review', sort: 10, color: 'brand', builtin: true },
    { id: 'waiting', name: 'Needs you', kind: 'waiting', sort: 20, color: 'warning', builtin: true },
  ]);
  assert.deepEqual(out.map(c => c.id), ['review', 'waiting', 'done']);
  assert.deepEqual(out.map(c => c.title), ['Code review', 'Needs you', 'Shipped']);
  assert.equal(out[0].color, 'var(--dt-color-surface-brand-strong)');
  assert.equal(out[0].closedByDefault, false);
  assert.equal(out[2].closedByDefault, true, 'a stage of kind done starts closed');
});

test('a column is open by its mode and your click, never by a card arriving', () => {
  const col = o => columnOpen({ touched: undefined, mode: 'show', closedByDefault: false, autoOpen: false, ...o });
  assert.equal(col({}), true, 'show is open even with no cards');
  assert.equal(col({ mode: 'auto', autoOpen: false }), false, 'auto with no cards at load is a strip, and stays one when cards arrive');
  assert.equal(col({ mode: 'auto', autoOpen: true }), true);
  assert.equal(col({ mode: 'show', touched: false }), false, 'your click on the header wins');
  assert.equal(col({ mode: 'auto', touched: true }), true);
  assert.equal(col({ closedByDefault: true }), false, 'Paused and On hold stay strips until you open them');
});
