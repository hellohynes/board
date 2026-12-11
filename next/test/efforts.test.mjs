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
