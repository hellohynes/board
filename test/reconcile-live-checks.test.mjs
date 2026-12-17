import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeriver } from '../lib/derive.mjs';
import { classifyPr } from '../lib/placement.mjs';

// The list says what each PR's review state is; only the detailed view carries checks and who asked for changes.
const LIST = [
  { number: 1, state: 'OPEN', reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', isDraft: false, title: 'a', url: 'u1', updatedAt: '2026-12-09T10:00:00Z', headRefName: 'b1' },
  { number: 2, state: 'OPEN', reviewDecision: 'CHANGES_REQUESTED', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', isDraft: false, title: 'b', url: 'u2', updatedAt: '2026-12-09T10:00:00Z', headRefName: 'b2' },
  { number: 3, state: 'MERGED', reviewDecision: 'APPROVED', mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', isDraft: false, title: 'c', url: 'u3', updatedAt: '2026-12-09T10:00:00Z', mergedAt: '2026-12-09T10:00:00Z', headRefName: 'b3' },
];
const DETAIL = {
  1: { statusCheckRollup: [{ name: 'optional-lint', status: 'COMPLETED', conclusion: 'FAILURE' }], latestReviews: [] },
  2: { statusCheckRollup: [], latestReviews: [{ state: 'CHANGES_REQUESTED', author: { login: 'francis' } }] },
};
function fake() {
  const viewed = [];
  const fn = async (cmd, args) => {
    if (cmd !== 'gh') return { ok: false, error: 'no ' + cmd };
    if (args[0] === 'pr' && args[1] === 'list') return { ok: true, stdout: JSON.stringify(LIST) };
    if (args[0] === 'pr' && args[1] === 'view') {
      const n = Number(args[2]); viewed.push(n);
      return { ok: true, stdout: JSON.stringify({ ...LIST.find(p => p.number === n), headRefOid: 'a', ...DETAIL[n] }) };
    }
    if (args[0] === 'api') return { ok: false, error: 'no graphql' };
    return { ok: false, error: 'unexpected ' + args.join(' ') };
  };
  return { fn, viewed };
}

test('an approved PR keeps its live checks, so a failing optional check is not read as Mergeable', async () => {
  const g = fake();
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'c', prs: [1, 2, 3].map(n => ({ repo: 'o/r', n })) }] }), runner: g.fn, sleep: async () => {}, jiraTokenFile: '/nonexistent', notificationsToken: 'tok' });
  await d.refresh(true);
  const prs = d.snapshot().prs;
  assert.equal(prs['o/r#1'].state, 'approved');
  assert.deepEqual(prs['o/r#1'].checks, { pass: 0, fail: 1, pending: 0 });
  assert.equal(classifyPr(prs['o/r#1']).status, 'Approved, checks failing');
  assert.equal(prs['o/r#2'].state, 'changes');
  assert.equal(prs['o/r#2'].changesBy, 'human', 'the reviewer attribution survives');
  assert.equal(classifyPr(prs['o/r#2']).blockedBy, 'human');
  assert.equal(prs['o/r#3'].state, 'merged');
  assert.ok(!g.viewed.includes(3), 'a merged PR still needs only the list');
});
