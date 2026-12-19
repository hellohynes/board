import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decisionKind, needsGoOrArchive, openAsk } from '../src/lib/openask.js';

const items = [
  { id: 'a', title: '1. Size', question: 'Keep the  figure\nat true size?' },
  { id: 'b', title: '2. Next', question: 'Ship it?' },
];

test('shows the first open question and how many more are open', () => {
  assert.deepEqual(openAsk({ decision: { items, open: ['a', 'b'] } }), { text: 'Keep the figure at true size?', title: '1. Size', more: 1 });
});

test('skips answered questions: the first open one leads', () => {
  assert.equal(openAsk({ decision: { items, open: ['b'] } }).text, 'Ship it?');
});

test('has nothing for an answered or non-decision card', () => {
  assert.equal(openAsk({ decision: { items, open: [] } }), null);
  assert.equal(openAsk({}), null);
});

test('a To Do card with no open question needs Go or Archive; others do not', () => {
  assert.equal(needsGoOrArchive({ col: 'todo' }), true);
  assert.equal(needsGoOrArchive({ col: 'todo', decision: { items, open: ['a'] } }), false);
  assert.equal(needsGoOrArchive({ col: 'progress' }), false);
  assert.equal(needsGoOrArchive({ col: 'done' }), false);
  assert.equal(needsGoOrArchive({ col: 'todo', archived: true }), false);
});

test('an In Progress card with no open question needs Proceed, Research or Archive', () => {
  assert.equal(decisionKind({ col: 'progress' }), 'progress');
  assert.equal(decisionKind({ col: 'progress', decision: { items, open: ['a'] } }), null);
  assert.equal(decisionKind({ col: 'progress', activity: 'working' }), null);
  assert.equal(decisionKind({ col: 'todo', respond: { kind: 'comment' } }), null);
  assert.equal(decisionKind({ col: 'progress', activity: 'working' }), null);
  assert.equal(decisionKind({ col: 'todo', respond: { kind: 'comment' } }), null);
  assert.equal(decisionKind({ col: 'review' }), null);
  assert.equal(decisionKind({ col: 'blocked' }), null);
});
