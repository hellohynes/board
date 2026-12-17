import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countChecks } from '../lib/checks.mjs';
import { classifyPr } from '../lib/placement.mjs';

const run = (name, conclusion, at, extra = {}) => ({ __typename: 'CheckRun', name, workflowName: 'ci', status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: conclusion || '', startedAt: at, completedAt: conclusion ? at : null, ...extra });

test('cancelled runs of a check with a successful run do not fail the PR (gate has several runs per head)', () => {
  const rollup = [
    run('gate', 'CANCELLED', '2026-12-15T10:00:00Z'),
    run('gate', 'CANCELLED', '2026-12-15T10:05:00Z'),
    run('gate', 'SUCCESS', '2026-12-15T10:10:00Z'),
    run('lint', 'SUCCESS', '2026-12-15T10:01:00Z'),
  ];
  assert.deepEqual(countChecks(rollup), { pass: 2, fail: 0, pending: 0 });
  assert.equal(classifyPr({ state: 'open', checks: countChecks(rollup), mergeState: 'BLOCKED' }).status, 'Awaiting review');
});

test('a check fails only when its latest decisive run failed or timed out', () => {
  assert.equal(countChecks([run('gate', 'FAILURE', '2026-12-15T10:00:00Z'), run('gate', 'CANCELLED', '2026-12-15T10:05:00Z')]).fail, 1, 'a later cancelled run does not hide the failure');
  assert.equal(countChecks([run('gate', 'FAILURE', '2026-12-15T10:00:00Z'), run('gate', 'SUCCESS', '2026-12-15T10:05:00Z')]).fail, 0, 'a newer pass clears an older failure');
  assert.equal(countChecks([run('gate', 'SUCCESS', '2026-12-15T10:00:00Z'), run('gate', 'TIMED_OUT', '2026-12-15T10:05:00Z')]).fail, 1);
  assert.equal(countChecks([run('gate', 'ACTION_REQUIRED', '2026-12-15T10:00:00Z')]).fail, 1);
  assert.deepEqual(countChecks([run('gate', 'CANCELLED', '2026-12-15T10:00:00Z')]), { pass: 1, fail: 0, pending: 0 }, 'only cancelled runs: not failing');
  assert.equal(countChecks([run('gate', 'FAILURE', '2026-12-15T10:00:00Z'), run('gate', null, '2026-12-15T10:05:00Z')]).pending, 1, 'a re-run still going is pending');
});
