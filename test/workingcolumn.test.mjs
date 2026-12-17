import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveColumn, applyColumns } from '../lib/placement.mjs';
import { openDb, migrate } from '../lib/db.mjs';

const NOW = Date.parse('2026-12-17T12:00:00Z'), fresh = new Date(NOW - 864e5).toISOString();
const open = branch => ({ state: 'open', mergeable: null, checks: { pass: 5, fail: 0, pending: 0 }, updatedAt: fresh, branch });
const prCard = (id, n, branch) => ({ id, col: 'review', status: 'Awaiting review', prs: [{ n, repo: 'o/r', state: 'open' }], branch });
const term = (address, status, cwd) => ({ address, name: 'worker-' + address, state: 'live', status, cwd });
const live = (terminals, worktrees) => ({
  prs: { 'o/r#1': open('feat/x'), 'o/r#2': open('feat/y'), 'o/r#3': open('feat/z'), 'o/r#4': open('feat/w'), 'o/r#5': open('feat/v') },
  agents: {}, terminals, worktrees,
});
const trees = [{ path: '~/wt/x', branch: 'feat/x' }, { path: '~/wt/y', branch: 'feat/y' }, { path: '~/wt/w', branch: 'feat/other' }, { path: '~/wt/v', branch: 'feat/v' }];

test('an open PR goes to Working while an agent works in a worktree on its branch', () => {
  const l = live([
    term('a', 'working', '~/wt/x'),         // the worktree folder itself
    term('b', 'working', '~/wt/y/src/lib'), // a subfolder of it
    term('c', 'working', '~/wt/w'),         // a worktree on a different branch than PR 4's
    term('d', 'idle', '~/wt/v'),            // right branch, but the agent is idle
  ], trees);
  const out = Object.fromEntries(applyColumns([prCard('x', 1, 'feat/x'), prCard('y', 2, 'feat/y'), prCard('z', 3, 'feat/z'), prCard('w', 4, 'feat/w'), prCard('v', 5, 'feat/v')], l, NOW).map(c => [c.id, c]));
  for (const id of ['x', 'y']) { assert.equal(out[id].col, 'building', id); assert.equal(out[id].status, 'Working'); assert.match(out[id].colFrom, /agent working on its branch/); }
  for (const id of ['z', 'w', 'v']) { assert.equal(out[id].col, 'review', id + ' stays in review'); assert.equal(out[id].status, 'Awaiting review'); }
});

test('the card falls back to the PR rules once the agent stops, and a sibling folder name does not match', () => {
  const card = prCard('x', 1, 'feat/x');
  assert.equal(deriveColumn(card, live([term('a', 'working', '~/wt/x')], trees), NOW).col, 'building');
  assert.equal(deriveColumn(card, live([term('a', 'idle', '~/wt/x')], trees), NOW).col, 'review');
  assert.equal(deriveColumn(card, live([term('a', 'working', '~/wt/x-other')], trees), NOW).col, 'review', '~/wt/x-other is not inside ~/wt/x');
});

test('an approved or draft PR with an agent on its branch is Working too; a merged PR is not touched', () => {
  const l = live([term('a', 'working', '~/wt/x')], trees);
  l.prs['o/r#1'] = { ...open('feat/x'), state: 'approved', mergeState: 'CLEAN', mergeable: true };
  assert.equal(deriveColumn(prCard('x', 1, 'feat/x'), l, NOW).col, 'building');
  l.prs['o/r#1'] = { ...open('feat/x'), state: 'merged' };
  assert.equal(deriveColumn(prCard('x', 1, 'feat/x'), l, NOW).col, 'done');
});

test('the migration renames the Building column only while it still has its old name', () => {
  const db = openDb(':memory:');
  assert.equal(db.prepare("SELECT name FROM stages WHERE id = 'building'").get().name, 'Working');
  db.prepare("UPDATE stages SET name = 'Building' WHERE id = 'building'").run();
  migrate(db);
  assert.equal(db.prepare("SELECT name FROM stages WHERE id = 'building'").get().name, 'Working');
  db.prepare("UPDATE stages SET name = 'In progress' WHERE id = 'building'").run();
  migrate(db);
  assert.equal(db.prepare("SELECT name FROM stages WHERE id = 'building'").get().name, 'In progress', 'a name the user chose is left alone');
  assert.equal(db.prepare("SELECT kind FROM stages WHERE id = 'building'").get().kind, 'building');
});
