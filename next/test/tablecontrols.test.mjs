import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ariaSort, applyControls, filterOptions, filterRows, nextSort, sortRows } from '../src/lib/tablecontrols.js';

const rows = [
  { id: 'a', title: 'Beta', state: 'open', area: 'ada', tags: ['x', 'y'], open: 3 },
  { id: 'b', title: 'alpha', state: 'parked', area: 'dialpad', tags: [], open: 10 },
  { id: 'c', title: 'Gamma', state: 'open', area: '', tags: ['y'], open: 0 },
  { id: 'd', title: 'delta', state: 'archived', area: 'ada', tags: ['z'], open: 2 },
];
const ids = list => list.map(r => r.id);
const cols = {
  title: { type: 'text' },
  state: { type: 'text' },
  area: { type: 'text' },
  tags: { type: 'list' },
  open: { type: 'number' },
};

test('a header click cycles ascending, descending, off, and a new column starts ascending', () => {
  const asc = nextSort(null, 'title');
  assert.deepEqual(asc, { key: 'title', dir: 'asc' });
  const desc = nextSort(asc, 'title');
  assert.deepEqual(desc, { key: 'title', dir: 'desc' });
  assert.equal(nextSort(desc, 'title'), null);
  assert.deepEqual(nextSort(desc, 'area'), { key: 'area', dir: 'asc' });
});

test('aria-sort names the direction on the sorted column and none elsewhere', () => {
  const s = { key: 'area', dir: 'desc' };
  assert.equal(ariaSort(s, 'area'), 'descending');
  assert.equal(ariaSort({ key: 'area', dir: 'asc' }, 'area'), 'ascending');
  assert.equal(ariaSort(s, 'title'), 'none');
  assert.equal(ariaSort(null, 'title'), 'none');
});

test('text sorts ignore case, numbers sort as numbers, and a null sort keeps the given order', () => {
  assert.deepEqual(ids(sortRows(rows, { key: 'title', dir: 'asc' }, cols)), ['b', 'a', 'd', 'c']);
  assert.deepEqual(ids(sortRows(rows, { key: 'title', dir: 'desc' }, cols)), ['c', 'd', 'a', 'b']);
  assert.deepEqual(ids(sortRows(rows, { key: 'open', dir: 'asc' }, cols)), ['c', 'd', 'a', 'b'], '10 is after 3, not before it');
  assert.deepEqual(ids(sortRows(rows, null, cols)), ['a', 'b', 'c', 'd']);
});

test('an empty value goes last in both directions, and ties keep the given order', () => {
  assert.deepEqual(ids(sortRows(rows, { key: 'area', dir: 'asc' }, cols)), ['a', 'd', 'b', 'c']);
  assert.deepEqual(ids(sortRows(rows, { key: 'area', dir: 'desc' }, cols)), ['b', 'a', 'd', 'c']);
  assert.deepEqual(ids(sortRows(rows, { key: 'tags', dir: 'asc' }, cols)), ['a', 'c', 'd', 'b'], 'a list sorts by its joined text; no tags is empty');
});

test('sorting does not change the array it was given', () => {
  const before = ids(rows);
  sortRows(rows, { key: 'title', dir: 'asc' }, cols);
  assert.deepEqual(ids(rows), before);
});

test('a field filter matches the whole value, a list filter matches one of its entries, and an empty filter matches all', () => {
  assert.deepEqual(ids(filterRows(rows, { state: 'open' }, cols)), ['a', 'c']);
  assert.deepEqual(ids(filterRows(rows, { tags: 'y' }, cols)), ['a', 'c']);
  assert.deepEqual(ids(filterRows(rows, { state: '', area: '' }, cols)), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(filterRows(rows, { state: 'open', area: 'ada' }, cols)), ['a'], 'two field filters combine with and');
  assert.deepEqual(ids(filterRows(rows, { area: '(none)' }, cols)), ['c'], 'rows with no value can be asked for');
});

test('filter options are the distinct values in the rows, sorted, with a none entry only when some row is empty', () => {
  assert.deepEqual(filterOptions(rows, 'state', cols).map(o => o.value), ['archived', 'open', 'parked']);
  assert.deepEqual(filterOptions(rows, 'area', cols).map(o => o.value), ['ada', 'dialpad', '(none)']);
  assert.deepEqual(filterOptions(rows, 'tags', cols).map(o => o.value), ['x', 'y', 'z', '(none)']);
});

test('the controls run the field filters, then the sort, and a free-text filter result can be passed in first', () => {
  const out = applyControls(rows.filter(r => r.id !== 'd'), { filters: { state: 'open' }, sort: { key: 'open', dir: 'desc' }, cols });
  assert.deepEqual(ids(out), ['a', 'c']);
});
