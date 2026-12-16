import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentNote, groupWorktrees, linkText, rowFacts, rowName } from '../src/lib/worktrees.js';

const item = (o = {}) => ({ id: o.id || 'x', kind: 'worktree', repo: 'o/r', path: '/Users/me/wt/one', branch: 'one', class: 'safe', dirty: 0, unpushed: 0, aheadOfBase: 0, merged: false, pr: null, terminal: 'none', terminals: [], ageDays: 2, head: 'abc1234', link: { state: 'orphaned', efforts: [] }, ...o });

test('orphaned items come first, and inside a group the safe ones come before the ones that need a look', () => {
  const rows = [
    item({ id: 'linked-safe', link: { state: 'linked', efforts: [{ id: 'e', name: 'E', via: 'v' }] } }),
    item({ id: 'orphan-look', class: 'needs a look', branch: 'a' }),
    item({ id: 'orphan-safe', branch: 'z' }),
    item({ id: 'conflict', link: { state: 'conflict', efforts: [{ id: 'a', name: 'A', via: 'x' }, { id: 'b', name: 'B', via: 'y' }] } }),
  ];
  const groups = groupWorktrees(rows);
  assert.deepEqual(groups.map(g => g.key), ['orphaned', 'conflict', 'linked']);
  assert.deepEqual(groups[0].rows.map(r => r.id), ['orphan-safe', 'orphan-look']);
  assert.equal(linkText(groups[1].rows[0].link), 'Conflict: A or B');
});

test('the kind filter keeps worktrees and branches apart', () => {
  const rows = [item({ id: 'w' }), item({ id: 'b', kind: 'branch', path: null })];
  assert.deepEqual(groupWorktrees(rows, 'branch')[0].rows.map(r => r.id), ['b']);
  assert.deepEqual(groupWorktrees(rows, 'worktree')[0].rows.map(r => r.id), ['w']);
});

test('a row says plainly what is uncommitted, unpushed or unknown, and a live terminal by address', () => {
  assert.deepEqual(rowFacts(item({ dirty: 2, unpushed: 1, terminal: 'live', terminals: ['t9'] })).slice(0, 3), ['2 changed paths', '1 commit on no remote', 'live terminal t9']);
  assert.ok(rowFacts(item({ dirty: null, unpushed: null, terminal: 'unknown' })).includes('status unknown'));
  assert.equal(rowName(item()), 'one');
});

test('a name match shows as Suggested in its own group, a stored link as Linked, and a conflict marks which candidate is only a suggestion', () => {
  const stored = item({ id: 'stored', link: { state: 'linked', suggested: false, efforts: [{ id: 'e', name: 'Effort E', via: 'v', source: 'stored' }] } });
  const guess = item({ id: 'guess', link: { state: 'linked', suggested: true, efforts: [{ id: 'f', name: 'Effort F', via: 'ticket X-1', source: 'suggested' }] } });
  const both = item({ id: 'both', link: { state: 'conflict', suggested: false, efforts: [{ id: 'e', name: 'E', via: 'v', source: 'stored' }, { id: 'f', name: 'F', via: 'w', source: 'suggested' }] } });
  const groups = groupWorktrees([stored, guess, both]);
  assert.deepEqual(groups.map(g => [g.key, g.rows.map(r => r.id)]), [['conflict', ['both']], ['suggested', ['guess']], ['linked', ['stored']]]);
  assert.equal(linkText(guess.link), 'Suggested: Effort F');
  assert.equal(linkText(stored.link), 'Effort E');
  assert.equal(linkText(both.link), 'Conflict: E or F (suggested)');
});

test('the content-in-main label shows for yes and unknown and stays quiet for no or none', () => {
  assert.match(contentNote(item({ base: 'origin/main', contentInMain: { state: 'yes', evidence: 'all 2 changed files identical to origin/main' } })), /^Content already in origin\/main: all 2/);
  assert.match(contentNote(item({ contentInMain: { state: 'unknown', evidence: 'merge would conflict' } })), /unknown \(merge would conflict\)/);
  assert.equal(contentNote(item({ contentInMain: { state: 'no', evidence: 'x' } })), '');
  assert.equal(contentNote(item({ contentInMain: null })), '');
});

test('a row says how many commits are in merged PRs, and which', () => {
  assert.ok(rowFacts(item({ unpushed: 0, mergedCommits: { count: 2, prs: [7, 9] } })).includes('2 commits in merged PRs #7, #9'));
  assert.ok(rowFacts(item({ unpushed: 1, mergedCommits: { count: 1, prs: [7] } })).includes('1 commit in merged PR #7'));
  assert.ok(!rowFacts(item({ unpushed: 0 })).some(f => /merged PR/.test(f)));
});
