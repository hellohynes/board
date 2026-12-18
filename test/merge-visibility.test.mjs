import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { runOp } from '../lib/ops.mjs';
import { dedupePrItems } from '../lib/writers.mjs';
import { applyModelToCards } from '../lib/modelstate.mjs';

// The case from the live board: a decision card and the sweep's PR card both carry dialpad/dialtone#1856 and neither is on an effort.
function seed() {
  const db = openDb(':memory:');
  const put = (id, stage, source) => db.prepare("INSERT INTO tasks (id, stage_id, title, source, data, updated_at) VALUES (?, ?, ?, ?, '{}', '2026-12-15')").run(id, stage, id, source);
  put('pr-dialpad-dialtone-1856', 'review', 'scribe');
  put('decision:2026-12-15/pr1856-push-and-reply', 'blocked', 'decision');
  put('pr-dialtone-1856', 'review', 'scribe'); // the old sweep id for the same PR
  for (const item of ['pr-dialpad-dialtone-1856', 'decision:2026-12-15/pr1856-push-and-reply', 'pr-dialtone-1856']) {
    const r = runOp(db, { op: 'attach_key', actorKind: 'agent', actor: 'test', args: { item, kind: 'pr', key: 'dialpad/dialtone#1856' } });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  return db;
}

test('the PR dedupe rule merges the old sweep id into the new one, never a decision card that waits on you', () => {
  const db = seed();
  const merged = dedupePrItems(db);
  assert.deepEqual(merged, [{ dup: 'pr-dialtone-1856', into: 'pr-dialpad-dialtone-1856' }]);
  assert.equal(db.prepare("SELECT merged_into FROM tasks WHERE id = 'decision:2026-12-15/pr1856-push-and-reply'").get().merged_into, null);
});

test('a merged card whose questions still wait on you stays on the board; other merged cards are hidden', () => {
  const db = seed();
  // As a person merging it by hand would: the decision into the PR card.
  assert.equal(runOp(db, { op: 'merge_items', actorKind: 'human', actor: 'user', args: { item: 'decision:2026-12-15/pr1856-push-and-reply', into: 'pr-dialpad-dialtone-1856' } }).ok, true);
  assert.equal(runOp(db, { op: 'merge_items', actorKind: 'human', actor: 'user', args: { item: 'pr-dialtone-1856', into: 'pr-dialpad-dialtone-1856' } }).ok, true);
  const cards = [
    { id: 'pr-dialpad-dialtone-1856', col: 'needs' },
    { id: 'decision:2026-12-15/pr1856-push-and-reply', col: 'waiting', decision: { open: ['a', 'b', 'c', 'd'] } },
    { id: 'pr-dialtone-1856', col: 'review' },
  ];
  assert.deepEqual(applyModelToCards(db, cards).map(c => c.id), ['pr-dialpad-dialtone-1856', 'decision:2026-12-15/pr1856-push-and-reply']);
  const answered = cards.map(c => (c.decision ? { ...c, decision: { open: [] } } : c));
  assert.deepEqual(applyModelToCards(db, answered).map(c => c.id), ['pr-dialpad-dialtone-1856'], 'once answered, the merge hides it again');
});
