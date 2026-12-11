import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOVES, planPlacement } from '../lib/effortlink.mjs';

const streams = [
  { id: 'tooltip', name: 'Tooltip review', description: 'Tooltip work, ticket DLT-4053', next: '', data: null },
  { id: 'combobox', name: 'Combobox refresh', description: '', next: '', data: null },
  { id: 'lint', name: 'Lint burndown', description: '', next: '', data: null },
];
const task = (id, o = {}) => ({ id, stream_id: null, effort_id: null, title: id, ref: null, data: JSON.stringify(o.card || {}), ...o });
const stored = (plan, id) => plan.placed.get(id) || null;
const sug = (plan, id) => plan.suggested.get(id) || null;

test('a card names its effort by its stream column, else by its own stream field, and that is stored', () => {
  const plan = planPlacement({ streams, tasks: [task('a', { stream_id: 'tooltip' }), task('b', { card: { stream: 'combobox' } })] });
  assert.deepEqual(stored(plan, 'a'), { effortId: 'tooltip', method: 'stream' });
  assert.deepEqual(stored(plan, 'b'), { effortId: 'combobox', method: 'stream-field' });
  assert.deepEqual(plan.unassigned, []);
});

test('a card whose stream is other is never stored, even when a PR points at an effort: it is unassigned with a suggestion', () => {
  const tasks = [task('t1', { stream_id: 'tooltip' }), task('o', { stream_id: 'other', card: { stream: 'other' } })];
  const plan = planPlacement({ streams: [...streams, { id: 'other', name: 'Other' }], tasks, prs: [{ task_id: 't1', repo: 'o/r', n: 7 }, { task_id: 'o', repo: 'o/r', n: 7 }] });
  assert.equal(stored(plan, 'o'), null);
  assert.deepEqual(plan.unassigned.map(t => t.id), ['o']);
  assert.equal(sug(plan, 'o').effortId, 'tooltip');
  assert.equal(sug(plan, 'o').method, 'pr');
});

test('a PR, a ticket or a folder name only suggests: nothing is stored for a card with no stream', () => {
  const tasks = [task('t1', { stream_id: 'combobox', ref: 'DDT-2623' }), task('viaPr'), task('viaTicket', { ref: 'DDT-2623' }), task('viaStream', { title: 'Follow up on DLT-4053' }),
    task('decision:2026-12-09/tooltip-r3'), task('lint-extra')];
  const plan = planPlacement({ streams, tasks, prs: [{ task_id: 't1', repo: 'o/r', n: 7 }, { task_id: 'viaPr', repo: 'o/r', n: 7 }] });
  assert.equal(stored(plan, 'viaPr'), null);
  assert.deepEqual([...plan.placed.keys()], ['t1'], 'only the card with its own stream is stored');
  assert.deepEqual(['viaPr', 'viaTicket', 'viaStream', 'decision:2026-12-09/tooltip-r3', 'lint-extra'].map(id => [sug(plan, id).effortId, sug(plan, id).method]),
    [['combobox', 'pr'], ['combobox', 'ticket'], ['tooltip', 'ticket'], ['tooltip', 'folder'], ['lint', 'folder']]);
  assert.match(sug(plan, 'viaPr').reason, /PR o\/r#7/);
});

test('a fact that names two efforts, a PR with no repo, and a folder prefix shared by two efforts are all ambiguous: no suggestion', () => {
  const two = [...streams, { id: 'tooltip-docs', name: 'Tooltip docs' }];
  const tasks = [task('t1', { stream_id: 'tooltip' }), task('c1', { stream_id: 'combobox' }), task('y'), task('norepo'), task('both', { title: 'DLT-4053 and DDT-9', ref: 'DDT-9' }),
    task('c2', { stream_id: 'combobox', ref: 'DDT-9' }), task('decision:2026-12-09/tooltip-docs-review')];
  const prs = [{ task_id: 't1', repo: 'o/r', n: 8 }, { task_id: 'c1', repo: 'o/r', n: 9 }, { task_id: 'y', repo: 'o/r', n: 8 }, { task_id: 'y', repo: 'o/r', n: 9 },
    { task_id: 't1', repo: null, n: 7 }, { task_id: 'norepo', repo: null, n: 7 }];
  const plan = planPlacement({ streams: two, tasks, prs });
  assert.equal(sug(plan, 'y'), null, 'its PRs sit in two efforts');
  assert.equal(sug(plan, 'norepo'), null, 'a PR number alone matches nothing');
  assert.equal(sug(plan, 'both'), null, 'its tickets name two efforts');
  assert.equal(sug(plan, 'decision:2026-12-09/tooltip-docs-review'), null);
});

test('a card whose stream disagrees with a PR or ticket match to a different effort is a conflict: not stored, not picked, both candidates kept', () => {
  const tasks = [task('t1', { stream_id: 'tooltip' }), task('byPr', { stream_id: 'combobox' }), task('byTicket', { stream_id: 'lint', ref: 'DLT-4053' }), task('agree', { stream_id: 'tooltip' })];
  const prs = [{ task_id: 't1', repo: 'o/r', n: 7 }, { task_id: 'byPr', repo: 'o/r', n: 7 }, { task_id: 'agree', repo: 'o/r', n: 7 }];
  const plan = planPlacement({ streams, tasks, prs });
  assert.equal(stored(plan, 'byPr'), null);
  assert.equal(stored(plan, 'byTicket'), null);
  assert.deepEqual(plan.unassigned.map(t => t.id), ['byPr', 'byTicket']);
  const c = plan.conflicts.get('byPr');
  assert.deepEqual([c.own.effortId, c.suggestion.effortId, c.suggestion.method], ['combobox', 'tooltip', 'pr']);
  assert.deepEqual([plan.conflicts.get('byTicket').own.effortId, plan.conflicts.get('byTicket').suggestion.effortId], ['lint', 'tooltip']);
  assert.equal(stored(plan, 'agree').effortId, 'tooltip', 'a fact that names the same effort is no conflict');
  assert.equal(sug(plan, 'byPr'), null, 'a conflict is not also a suggestion');
});

test('a card one fact ties to two efforts at once is stored by its own stream: nothing is picked against it', () => {
  const tasks = [task('t1', { stream_id: 'tooltip' }), task('c1', { stream_id: 'combobox' }), task('mine', { stream_id: 'lint' })];
  const prs = [{ task_id: 't1', repo: 'o/r', n: 7 }, { task_id: 'c1', repo: 'o/r', n: 7 }, { task_id: 'mine', repo: 'o/r', n: 7 }];
  const plan = planPlacement({ streams, tasks, prs });
  assert.equal(stored(plan, 'mine').effortId, 'lint');
  assert.equal(plan.conflicts.size, 0);
});

test('only cards that name their effort are evidence, so a suggestion never feeds another suggestion', () => {
  const tasks = [task('t1', { stream_id: 'tooltip' }), task('x'), task('y')];
  const prs = [{ task_id: 't1', repo: 'o/r', n: 1 }, { task_id: 'x', repo: 'o/r', n: 1 }, { task_id: 'x', repo: 'o/r', n: 2 }, { task_id: 'y', repo: 'o/r', n: 2 }];
  const plan = planPlacement({ streams, tasks, prs });
  assert.equal(sug(plan, 'x').method, 'pr');
  assert.equal(sug(plan, 'y'), null);
});

test('a card that already has a link keeps it and counts as evidence for the rest; a stored link to an unknown effort is ignored', () => {
  const tasks = [task('kept', { stream_id: 'tooltip', effort_id: 'combobox' }), task('x', { ref: 'DDT-1' }), task('hand', { effort_id: 'lint', ref: 'DDT-1' }), task('stale', { effort_id: 'gone', stream_id: 'tooltip' })];
  const plan = planPlacement({ streams, tasks, prs: [] });
  assert.equal(stored(plan, 'kept').method, 'stored');
  assert.deepEqual(sug(plan, 'x'), { effortId: 'lint', method: 'ticket', fact: 'DDT-1', reason: 'ticket DDT-1 is named by this effort' });
  assert.deepEqual(stored(plan, 'stale'), { effortId: 'tooltip', method: 'stream' });
});

test('an alias resolves to its canonical effort everywhere: stream column, card field, stored link, folder name', () => {
  const aliases = new Map([['skills-and-plugins', 'skills']]);
  const withSkills = [...streams, { id: 'skills', name: 'Skills' }];
  const tasks = [task('a', { stream_id: 'skills-and-plugins' }), task('b', { card: { stream: 'skills-and-plugins' } }), task('c', { effort_id: 'skills-and-plugins' }),
    task('decision:2026-12-09/skills-and-plugins-review')];
  const plan = planPlacement({ streams: withSkills, tasks, prs: [], aliases });
  assert.deepEqual(['a', 'b', 'c'].map(id => stored(plan, id).effortId), ['skills', 'skills', 'skills']);
  assert.equal(sug(plan, 'decision:2026-12-09/skills-and-plugins-review').effortId, 'skills');
});

test('the canonical id can differ from the stream id: the effort keeps the stream, and both ids resolve to it', () => {
  const efforts = [{ id: 'skills-and-plugins', stream_id: 'skills' }, { id: 'tooltip', stream_id: 'tooltip' }];
  const plan = planPlacement({ streams: [{ id: 'skills' }, ...streams], tasks: [task('a', { stream_id: 'skills' }), task('b', { stream_id: 'skills-and-plugins' })], efforts, aliases: new Map([['skills', 'skills-and-plugins']]) });
  assert.deepEqual(['a', 'b'].map(id => stored(plan, id).effortId), ['skills-and-plugins', 'skills-and-plugins']);
});

test('a card named by an explicit move is stored on that effort even when its own stream says another', () => {
  const eff = [...streams, { id: 'ask-ada-surface', name: 'Ask Ada surface' }];
  const tasks = [task('decision:2026-12-03/ask-ada-surface-proposal', { stream_id: 'tooltip' }), task('decision:2026-12-09/unrelated', { stream_id: 'tooltip' })];
  const plan = planPlacement({ streams: eff, tasks, moves: MOVES });
  assert.deepEqual(stored(plan, 'decision:2026-12-03/ask-ada-surface-proposal'), { effortId: 'ask-ada-surface', method: 'moved' });
  assert.equal(stored(plan, 'decision:2026-12-09/unrelated').method, 'stream');
});
