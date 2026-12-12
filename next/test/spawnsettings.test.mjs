// The agent settings form: what it shows, and that it sends only what the user changed.
// Run with: npm test (from next/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formFromSettings, patchFromForm } from '../src/lib/spawnsettings.js';

const saved = { worktreeRoot: '/h/.board/worktrees', worktreeRootSource: 'default', allowedFolders: ['/h/a', '/h/b'], maxRuns: 4, runMinutes: 90, path: '/usr/bin:/bin', claudeBin: 'claude', claudeBinSource: 'default' };

test('the form shows allowed folders one per line and numbers as text; saving an untouched form sends nothing', () => {
  const form = formFromSettings(saved);
  assert.equal(form.allowedFolders, '/h/a\n/h/b'); assert.equal(form.maxRuns, '4');
  assert.deepEqual(patchFromForm(form, saved), { patch: {} });
});

test('only changed fields are sent: folders back to a list (blank lines dropped), numbers as numbers', () => {
  const form = { ...formFromSettings(saved), allowedFolders: '/h/a\n\n  /h/c  \n', maxRuns: '2', runMinutes: ' 30 ' };
  assert.deepEqual(patchFromForm(form, saved), { patch: { allowed_folders: ['/h/a', '/h/c'], max_runs: 2, run_minutes: 30 } });
  assert.deepEqual(patchFromForm({ ...formFromSettings(saved), allowedFolders: '' }, saved), { patch: { allowed_folders: [] } });
});

test('a number field that is not a whole number is refused in plain words, and a field set by the environment is never sent', () => {
  assert.equal(patchFromForm({ ...formFromSettings(saved), maxRuns: 'many' }, saved).error, 'Most agents at once must be a whole number.');
  assert.equal(patchFromForm({ ...formFromSettings(saved), runMinutes: '1.5' }, saved).error, 'Time limit must be a whole number.');
  const env = { ...saved, worktreeRootSource: 'env', claudeBinSource: 'env' };
  assert.deepEqual(patchFromForm({ ...formFromSettings(env), worktreeRoot: '/elsewhere', claudeBin: '/x/claude', path: '/opt/bin' }, env), { patch: { path: '/opt/bin' } });
});
