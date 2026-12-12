import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupWorktrees, linkText, rowFacts, rowName } from '../src/lib/worktrees.js';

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
