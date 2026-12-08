import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openQuestions, isOptionalQuestion, isOptionalTitle, CATCH_ALL_TITLES } from '../lib/questions.mjs';

const item = (id, title, extra = {}) => ({ id, title, type: 'choice', options: [{ id: 'a', label: 'A' }, { id: 'info', label: 'I need more information' }], ...extra });
const dec = (extra = {}) => ({ key: 'k', questionIds: ['q1', 'q2'], items: [item('q1', 'One?'), item('q2', 'Two?')], decidedIds: [], optionalIds: [], answered: { sends: [] }, ...extra });

test('optional questions are the notes id, the marked optional ids, and the catch-all titles', () => {
  assert.equal(isOptionalQuestion('notes', item('notes', 'anything'), []), true);
  assert.equal(isOptionalQuestion('q9', item('q9', 'Whatever'), ['q9']), true);
  for (const title of CATCH_ALL_TITLES) assert.equal(isOptionalQuestion('q', item('q', title.toUpperCase()), []), true, title);
  assert.equal(isOptionalQuestion('q1', item('q1', 'Which one?'), []), false);
});

test('a leading number is stripped before the catch-all match', () => {
  assert.equal(isOptionalTitle('5. Anything else?'), true);
  assert.equal(isOptionalTitle('5. Notes'), true);
  assert.equal(isOptionalTitle('12) Notes (optional)'), true);
  assert.equal(isOptionalTitle('  5.  Changes or notes '), true);
  assert.equal(isOptionalTitle('5. Which one?'), false);
});

test('open questions split required from optional, in question order, skipping decided ones', () => {
  const d = dec({ questionIds: ['q0', 'notes', 'q1', 'q2'], decidedIds: ['q0'], items: [item('notes', 'Notes'), item('q1', 'One?'), item('q2', 'Anything else?')] });
  assert.deepEqual(openQuestions(d), { required: ['q1'], optional: ['notes', 'q2'] });
});

test('a send with counts false or a failed send does not answer a question', () => {
  for (const send of [
    { at: '2026-12-01T10:00:00Z', key: 'k', counts: false, answers: [{ id: 'q1', option: 'a' }] },
    { at: '2026-12-01T10:00:00Z', key: 'k', delivery: { status: 'failed' }, answers: [{ id: 'q1', option: 'a' }] },
  ]) assert.deepEqual(openQuestions(dec({ answered: { sends: [send] } })).required, ['q1', 'q2'], JSON.stringify(send));
  assert.deepEqual(openQuestions(dec({ answered: { sends: [{ at: '2026-12-01T10:00:00Z', key: 'k', answers: [{ id: 'q1', option: 'a' }] }] } })).required, ['q2']);
});

test('a send for another page key still answers each question that exists unchanged, and a changed one opens again', () => {
  const old = (answers, items) => openQuestions(dec({ items: items || [item('q1', 'One?'), item('q2', 'Two?')], answered: { sends: [{ at: '2026-12-01T10:00:00Z', key: 'old', answers }] } })).required;
  assert.deepEqual(old([{ id: 'q1', option: 'a' }]), ['q2'], 'a still-valid answer counts');
  // a question whose options changed no longer matches the recorded answer
  assert.deepEqual(old([{ id: 'q1', option: 'a' }], [item('q1', 'One?', { options: [{ id: 'b', label: 'B' }] }), item('q2', 'Two?')]), ['q1', 'q2']);
  // a question that no longer exists (renamed) is not answered by the old id
  assert.deepEqual(old([{ id: 'gone', option: 'a' }]), ['q1', 'q2']);
});

test('another page key: toggle, text and multi answers count only while their value still fits', () => {
  const items = [
    { id: 't', title: 'T', type: 'toggle' },
    { id: 'x', title: 'X', type: 'text' },
    { id: 'm', title: 'M', type: 'multi', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] },
  ];
  const d = answers => dec({ questionIds: ['t', 'x', 'm'], items, answered: { sends: [{ at: '2026-12-01T10:00:00Z', key: 'old', answers }] } });
  assert.deepEqual(openQuestions(d([{ id: 't', value: true }, { id: 'x', text: 'hi' }, { id: 'm', options: ['a'] }])).required, []);
  assert.deepEqual(openQuestions(d([{ id: 't', value: 'yes' }, { id: 'x', text: '   ' }, { id: 'm', options: ['a', 'z'] }])).required, ['t', 'x', 'm']);
});

test('the newest answer wins: a later information request reopens the question', () => {
  const sends = [
    { at: '2026-12-01T09:00:00Z', key: 'k', answers: [{ id: 'q1', option: 'a' }, { id: 'q2', option: 'a' }] },
    { at: '2026-12-01T10:00:00Z', key: 'k', answers: [{ id: 'q2', option: 'info' }] },
  ];
  assert.deepEqual(openQuestions(dec({ answered: { sends } })).required, ['q2']);
});
