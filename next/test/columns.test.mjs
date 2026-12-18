import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, columnOpen, stageCols } from '../src/lib/columns.js';

test('the board falls back to the five stages when the server sends none', () => {
  assert.deepEqual(stageCols(null), COLS);
  assert.deepEqual(stageCols([]), COLS);
  assert.deepEqual(stageCols(undefined).map(c => c.id), ['todo', 'progress', 'blocked', 'review', 'done']);
});

test('server stages become columns ordered by sort, with the kind color and Done closed by default', () => {
  const out = stageCols([
    { id: 'done', name: 'Shipped', kind: 'done', sort: 30, color: 'bold', builtin: true },
    { id: 'review', name: 'Code review', kind: 'review', sort: 10, color: 'brand', builtin: true },
    { id: 'qa', name: 'QA', kind: 'review', sort: 20, color: 'warning', builtin: false }, // a stage added in Settings
  ]);
  assert.deepEqual(out.map(c => c.id), ['review', 'qa', 'done']);
  assert.deepEqual(out.map(c => c.title), ['Code review', 'QA', 'Shipped']);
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
