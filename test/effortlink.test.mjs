import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPlacement } from '../lib/effortlink.mjs';

const streams = [
  { id: 'tooltip', name: 'Tooltip review', description: 'Tooltip work, ticket DLT-4053', next: '', data: null },
  { id: 'combobox', name: 'Combobox refresh', description: '', next: '', data: null },
  { id: 'lint', name: 'Lint burndown', description: '', next: '', data: null },
];
const task = (id, o = {}) => ({ id, stream_id: null, effort_id: null, title: id, ref: null, data: JSON.stringify(o.card || {}), ...o });
const how = (plan, id) => plan.placed.get(id) || null;

test('a card names its effort by its stream column, else by its own stream field', () => {
  const plan = planPlacement({ streams, tasks: [task('a', { stream_id: 'tooltip' }), task('b', { card: { stream: 'combobox' } })] });
  assert.deepEqual(how(plan, 'a'), { effortId: 'tooltip', method: 'stream' });
  assert.deepEqual(how(plan, 'b'), { effortId: 'combobox', method: 'stream-field' });
});

test('the catch-all other is not a real stream, so such a card is placed by facts or not at all', () => {
  const plan = planPlacement({ streams: [...streams, { id: 'other', name: 'Other' }], tasks: [task('a', { stream_id: 'other', card: { stream: 'other' } })] });
  assert.equal(how(plan, 'a'), null);
  assert.deepEqual(plan.unplaced.map(t => t.id), ['a']);
});

test('a PR shared with cards of exactly one effort places the card; two efforts is ambiguous', () => {
  const tasks = [task('t1', { stream_id: 'tooltip' }), task('c1', { stream_id: 'combobox' }), task('x'), task('y')];
  const prs = [{ task_id: 't1', repo: 'o/r', n: 7 }, { task_id: 'x', repo: 'o/r', n: 7 },
    { task_id: 't1', repo: 'o/r', n: 8 }, { task_id: 'c1', repo: 'o/r', n: 9 }, { task_id: 'y', repo: 'o/r', n: 8 }, { task_id: 'y', repo: 'o/r', n: 9 }];
  const plan = planPlacement({ streams, tasks, prs });
  assert.deepEqual(how(plan, 'x'), { effortId: 'tooltip', method: 'pr' });
  assert.equal(how(plan, 'y'), null, 'its PRs sit in two efforts');
});

test('a PR with no repo is never matched by number alone', () => {
  const plan = planPlacement({ streams, tasks: [task('t1', { stream_id: 'tooltip' }), task('x')], prs: [{ task_id: 't1', repo: null, n: 7 }, { task_id: 'x', repo: null, n: 7 }] });
  assert.equal(how(plan, 'x'), null);
});

test('a ticket key shared with one effort places the card, from its cards or its stream text; two efforts is ambiguous', () => {
  const tasks = [task('t1', { stream_id: 'combobox', ref: 'DDT-2623' }), task('fromCard', { ref: 'DDT-2623' }), task('fromStream', { title: 'Follow up on DLT-4053' }),
    task('both', { title: 'DDT-2623 and DLT-4053' })];
  const plan = planPlacement({ streams, tasks, prs: [] });
  assert.deepEqual(how(plan, 'fromCard'), { effortId: 'combobox', method: 'ticket' });
  assert.deepEqual(how(plan, 'fromStream'), { effortId: 'tooltip', method: 'ticket' });
  assert.equal(how(plan, 'both'), null);
});

test('a decision folder base name, round marker removed, or a card id prefix matching one effort id places the card', () => {
  const tasks = [task('decision:2026-12-09/tooltip-r3'), task('decision:2026-12-09/combobox-chip-props'), task('lint-extra'), task('decision:2026-12-09/unrelated')];
  const plan = planPlacement({ streams, tasks, prs: [] });
  assert.deepEqual(how(plan, 'decision:2026-12-09/tooltip-r3'), { effortId: 'tooltip', method: 'folder' });
  assert.deepEqual(how(plan, 'decision:2026-12-09/combobox-chip-props'), { effortId: 'combobox', method: 'folder' });
  assert.deepEqual(how(plan, 'lint-extra'), { effortId: 'lint', method: 'folder' });
  assert.equal(how(plan, 'decision:2026-12-09/unrelated'), null);
});

test('a name that two efforts share as a prefix is ambiguous', () => {
  const two = [...streams, { id: 'tooltip-docs', name: 'Tooltip docs' }];
  const plan = planPlacement({ streams: two, tasks: [task('decision:2026-12-09/tooltip-docs-review')], prs: [] });
  assert.equal(how(plan, 'decision:2026-12-09/tooltip-docs-review'), null);
});

test('only cards placed by their own stream are evidence, so one fact placement never feeds another', () => {
  const tasks = [task('t1', { stream_id: 'tooltip' }), task('x'), task('y')];
  const prs = [{ task_id: 't1', repo: 'o/r', n: 1 }, { task_id: 'x', repo: 'o/r', n: 1 }, { task_id: 'x', repo: 'o/r', n: 2 }, { task_id: 'y', repo: 'o/r', n: 2 }];
  const plan = planPlacement({ streams, tasks, prs });
  assert.equal(how(plan, 'x').method, 'pr');
  assert.equal(how(plan, 'y'), null);
});

test('a card that already has a link keeps it and counts as evidence for the rest', () => {
  const tasks = [task('kept', { stream_id: 'tooltip', effort_id: 'combobox' }), task('x', { ref: 'DDT-1' }), task('hand', { effort_id: 'lint', ref: 'DDT-1' })];
  const plan = planPlacement({ streams, tasks, prs: [] });
  assert.equal(how(plan, 'kept').method, 'stored');
  assert.deepEqual(how(plan, 'x'), { effortId: 'lint', method: 'ticket' });
});
