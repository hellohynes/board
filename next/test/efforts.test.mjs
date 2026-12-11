import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askUpdateText, assignOptions, countMarks, effortDetailId, isExpanded, subEffortText, toggleExpanded } from '../src/lib/efforts.js';

test('effort rows start collapsed and toggle without mutating the old map', () => {
  const start = {};
  assert.equal(isExpanded(start, 's1'), false);
  const opened = toggleExpanded(start, 's1');
  assert.equal(isExpanded(opened, 's1'), true);
  assert.equal(isExpanded(start, 's1'), false, 'the map passed in is untouched');
  assert.equal(isExpanded(toggleExpanded(opened, 's1'), 's1'), false);
  assert.equal(effortDetailId('s1'), 'edet-s1');
});

test('the counts are plain text marks, singular where it matters', () => {
  const marks = countMarks({ events: 1, openTasks: 2, openPrs: 0, waiting: 1 });
  assert.deepEqual(marks.map(m => m.text), ['1 event', '2 tasks', '0 PRs', '1 waiting']);
  assert.deepEqual(marks.map(m => m.key), ['events', 'openTasks', 'openPrs', 'waiting']);
  assert.deepEqual(countMarks().map(m => m.value), [0, 0, 0, 0]);
});

test('the update ask names the stream and is only text to prefill', () => {
  assert.equal(askUpdateText('Callbar Kit'), 'Give me an update on Callbar Kit');
});

test('sub-efforts read as a plain count, and the assign choices name a sub-effort under its parent', () => {
  assert.equal(subEffortText(0), '');
  assert.equal(subEffortText(1), '1 sub-effort');
  assert.equal(subEffortText(9), '9 sub-efforts');
  const choices = assignOptions([{ id: 'b-2', name: 'Step two', parentId: 'b' }, { id: 'b', name: 'Board rebuild', parentId: null }, { id: 'a', name: 'Alpha', parentId: null }]);
  assert.deepEqual(choices.map(c => [c.value, c.label]), [['a', 'Alpha'], ['b', 'Board rebuild'], ['b-2', 'Board rebuild: Step two']]);
});

test('Unassigned: select all, Accept selected and Archive selected send what the rows say', async () => {
  const { acceptItems, allTicked, archiveBatches, groupRows, pathText, tickAll, tickedRows } = await import('../src/lib/efforts.js');
  const rows = [
    { cardId: 's1', group: 'suggested', suggestion: { effortId: 'tooltip' }, source: 'scribe', openedBy: 'chief' },
    { cardId: 's2', group: 'suggested', suggestion: { effortId: 'lint' }, source: 'decision' },
    { cardId: 'd1', group: 'done', finished: 'finished: every linked PR is merged' },
    { cardId: 'd2', group: 'done', finished: 'finished: the card is in Done' },
    { cardId: 'd3', group: 'done', finished: 'finished: every linked PR is merged' },
    { cardId: 'o1', group: 'other' }];
  const sug = groupRows(rows, 'suggested'), done = groupRows(rows, 'done');
  assert.deepEqual([sug.length, done.length, groupRows(rows, 'other').length], [2, 3, 1]);
  const ticks = {};
  assert.equal(allTicked(sug, ticks), false);
  tickAll(ticks, sug, true);
  assert.equal(allTicked(sug, ticks), true);
  assert.equal(allTicked(done, ticks), false, 'ticking one group leaves the other alone');
  assert.deepEqual(acceptItems(tickedRows(sug, ticks)), [{ cardId: 's1', effortId: 'tooltip' }, { cardId: 's2', effortId: 'lint' }]);
  tickAll(ticks, sug, false);
  assert.deepEqual(tickedRows(sug, ticks), []);
  tickAll(ticks, done, true);
  assert.deepEqual(archiveBatches(tickedRows(done, ticks)), [
    { reason: 'finished: every linked PR is merged', cardIds: ['d1', 'd3'] }, { reason: 'finished: the card is in Done', cardIds: ['d2'] }]);
  assert.equal(pathText(rows[0]), 'source scribe, opened by chief');
  assert.equal(pathText(rows[2]), '');
});

test('an old effort id matches its canonical id, so a saved stream filter keeps working', async () => {
  const { canonicalId, sameEffort } = await import('../src/lib/efforts.js');
  const aliases = { 'skills-and-plugins': 'skills' };
  assert.equal(canonicalId(aliases, 'skills-and-plugins'), 'skills');
  assert.equal(canonicalId(aliases, 'lint'), 'lint');
  assert.equal(sameEffort(aliases, 'skills-and-plugins', 'skills'), true);
  assert.equal(sameEffort(aliases, 'skills', 'lint'), false);
  assert.equal(sameEffort(aliases, undefined, undefined), false);
  assert.equal(sameEffort(undefined, 'a', 'a'), true, 'no alias map: ids compare as they are');
});
