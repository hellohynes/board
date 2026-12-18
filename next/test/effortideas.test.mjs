import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupsWithIdeas, ideaRows, needsDecision, upcomingIdeas } from '../src/lib/effortcard.js';

const idea = (id, status) => ({ id, title: id, status });
const group = (key, n) => ({ key, title: key, cards: Array.from({ length: n }, (_, i) => ({ id: `${key}${i}` })) });

test('accepted, proceeding and researching ideas are rows of In Progress and counted there; archived ones show nowhere', () => {
  const ideas = [idea('a', 'accepted'), idea('p', 'proceeding'), idea('r', 'researching'), idea('x', 'archived'), idea('d', 'dropped'), idea('n', 'potential')];
  const groups = groupsWithIdeas([group('progress', 2), group('todo', 1)], ideas);
  const progress = groups.find(g => g.key === 'progress');
  assert.deepEqual(progress.ideas.map(i => i.id), ['a', 'p', 'r']);
  assert.equal(progress.n, 5, 'two items and three ideas');
  assert.equal(groups.find(g => g.key === 'todo').n, 1);
  assert.deepEqual(upcomingIdeas(ideas).map(i => i.id), ['d', 'n'], 'the rest stay under Upcoming ideas; archived are hidden');
});

test('an effort with active ideas but no item in progress gets an In Progress group, placed before Blocked and To Do', () => {
  const groups = groupsWithIdeas([group('you', 1), group('todo', 1)], [idea('a', 'accepted')]);
  assert.deepEqual(groups.map(g => g.key), ['you', 'progress', 'todo']);
  assert.equal(groups[1].n, 1);
  assert.deepEqual(groupsWithIdeas([group('todo', 1)], [idea('x', 'archived')]).map(g => g.key), ['todo'], 'an archived idea makes no group');
});

test('Upcoming ideas list at most three rows, the one waiting on a decision first, and all of them on request', () => {
  const ideas = [idea('a', 'potential'), idea('b', 'evaluating'), idea('c', 'potential'), idea('d', 'evaluated'), idea('e', 'potential')];
  assert.deepEqual(ideaRows(ideas).map(i => i.id), ['d', 'a', 'b'], 'the evaluated idea leads; the rest keep their order');
  assert.deepEqual(ideaRows(ideas, true).map(i => i.id), ['d', 'a', 'b', 'c', 'e']);
  assert.deepEqual(ideas.filter(needsDecision).map(i => i.id), ['d']);
  assert.equal(ideaRows(ideas.slice(0, 2)).length, 2);
});
